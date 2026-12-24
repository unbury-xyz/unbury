import { getCorePrices } from "@/lib/prices";
import type { CosmosAddressScan } from "@/lib/types";

interface CosmosChainDef {
  key: string;
  name: string;
  symbol: string;
  denom: string;
  decimals: number;
  coingeckoId: string;
  lcdUrls: string[];
}

const COSMOS_CHAINS: Record<string, CosmosChainDef> = {
  cosmoshub: {
    key: "cosmoshub",
    name: "Cosmos Hub",
    symbol: "ATOM",
    denom: "uatom",
    decimals: 6,
    coingeckoId: "cosmos",
    lcdUrls: [
      "https://cosmos-rest.publicnode.com",
      "https://rest.cosmos.directory/cosmoshub",
    ],
  },
  celestia: {
    key: "celestia",
    name: "Celestia",
    symbol: "TIA",
    denom: "utia",
    decimals: 6,
    coingeckoId: "celestia",
    lcdUrls: [
      "https://celestia-rest.publicnode.com",
      "https://rest.cosmos.directory/celestia",
    ],
  },
  osmosis: {
    key: "osmosis",
    name: "Osmosis",
    symbol: "OSMO",
    denom: "uosmo",
    decimals: 6,
    coingeckoId: "osmosis",
    lcdUrls: [
      "https://osmosis-rest.publicnode.com",
      "https://rest.cosmos.directory/osmosis",
    ],
  },
  injective: {
    key: "injective",
    name: "Injective",
    symbol: "INJ",
    denom: "inj",
    decimals: 18,
    coingeckoId: "injective-protocol",
    lcdUrls: [
      "https://injective-rest.publicnode.com",
      "https://rest.cosmos.directory/injective",
    ],
  },
  sei: {
    key: "sei",
    name: "Sei",
    symbol: "SEI",
    denom: "usei",
    decimals: 6,
    coingeckoId: "sei-network",
    lcdUrls: [
      "https://sei-rest.publicnode.com",
      "https://rest.cosmos.directory/sei",
    ],
  },
  neutron: {
    key: "neutron",
    name: "Neutron",
    symbol: "NTRN",
    denom: "untrn",
    decimals: 6,
    coingeckoId: "neutron-3",
    lcdUrls: [
      "https://neutron-rest.publicnode.com",
      "https://rest.cosmos.directory/neutron",
    ],
  },
};

async function fetchLcd<T>(urls: string[], path: string): Promise<T | null> {
  for (const base of urls) {
    try {
      const res = await fetch(`${base}${path}`, {
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      if (res.ok) return (await res.json()) as T;
    } catch {
      // try fallback LCD
    }
  }
  return null;
}

export async function scanCosmosAddress(
  address: string,
  chainKey = "cosmoshub"
): Promise<CosmosAddressScan> {
  const cfg = COSMOS_CHAINS[chainKey] || COSMOS_CHAINS.cosmoshub;
  const prices = await getCorePrices();
  const priceUsd = prices[cfg.coingeckoId] || 0;
  const div = 10 ** cfg.decimals;
  const errors: string[] = [];

  const [balRes, delRes, rewRes, unbRes] = await Promise.all([
    (async () => {
      type BankPage = {
        balances?: { denom: string; amount: string }[];
        pagination?: { next_key?: string | null };
      };
      const balances = new Map<string, { denom: string; amount: string }>();
      let key = "";
      for (let page = 0; page < 5; page++) {
        const cursor = key ? `&pagination.key=${encodeURIComponent(key)}` : "";
        const result = await fetchLcd<BankPage>(cfg.lcdUrls,
          `/cosmos/bank/v1beta1/balances/${address}?pagination.limit=100${cursor}`);
        if (!Array.isArray(result?.balances)) {
          if (!page) return null;
          break;
        }
        for (const entry of result.balances) {
          if (entry.denom && /^\d+$/.test(entry.amount) && BigInt(entry.amount) > 0n) {
            balances.set(entry.denom, entry);
          }
        }
        const next = result.pagination?.next_key;
        if (!next) return { balances: [...balances.values()] };
        if (next === key) break;
        key = next;
      }
      errors.push("Bank balance list incomplete.");
      return { balances: [...balances.values()] };
    })(),
    fetchLcd<{ delegation_responses?: Array<{ balance?: { amount?: string } }> }>(
      cfg.lcdUrls,
      `/cosmos/staking/v1beta1/delegations/${address}`
    ),
    fetchLcd<{ total?: Array<{ denom: string; amount: string }> }>(
      cfg.lcdUrls,
      `/cosmos/distribution/v1beta1/delegators/${address}/rewards`
    ),
    fetchLcd<{
      unbonding_responses?: Array<{
        entries?: Array<{ balance?: string; completion_time?: string }>;
      }>;
    }>(cfg.lcdUrls, `/cosmos/staking/v1beta1/delegators/${address}/unbonding_delegations`),
  ]);

  if (!balRes?.balances) errors.push("Bank balances unavailable");
  if (!delRes?.delegation_responses) errors.push("Delegations unavailable");
  if (!rewRes?.total) errors.push("Rewards unavailable");
  if (!unbRes?.unbonding_responses) errors.push("Unbonding schedule unavailable");
  const liquidRaw =
    balRes?.balances?.find((b) => b.denom === cfg.denom)?.amount || "0";
  const liquidAmount = Number(liquidRaw) / div;

  const stakedAmount =
    (delRes?.delegation_responses || []).reduce(
      (sum, d) => sum + Number(d.balance?.amount || 0),
      0
    ) / div;

  const rewardsRaw =
    rewRes?.total?.find((r) => r.denom === cfg.denom)?.amount || "0";
  const unclaimedRewardsAmount = Number(rewardsRaw) / div;

  let unbondingAmount = 0;
  let nextUnbondCompletionIso: string | null = null;
  for (const u of unbRes?.unbonding_responses || []) {
    for (const e of u.entries || []) {
      unbondingAmount += Number(e.balance || 0) / div;
      if (
        e.completion_time &&
        (!nextUnbondCompletionIso || e.completion_time < nextUnbondCompletionIso)
      ) {
        nextUnbondCompletionIso = e.completion_time;
      }
    }
  }

  const totalTokens =
    liquidAmount + stakedAmount + unclaimedRewardsAmount + unbondingAmount;
  const totalUsd = totalTokens * priceUsd;
  const needsGasToClaim =
    (stakedAmount > 0 || unclaimedRewardsAmount > 0) && liquidAmount < 0.02;

  return {
    address,
    chainKey: cfg.key,
    chainName: cfg.name,
    symbol: cfg.symbol,
    liquidAmount,
    stakedAmount,
    unclaimedRewardsAmount,
    unbondingAmount,
    nextUnbondCompletionIso,
    priceUsd,
    totalUsd,
    needsGasToClaim,
    otherBalances: balRes?.balances.filter((b) => b.denom !== cfg.denom) || [],
    errors,
  };
}

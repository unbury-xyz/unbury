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
  noble: {
    key: "noble",
    name: "Noble",
    symbol: "USDC",
    denom: "uusdc",
    decimals: 6,
    coingeckoId: "usd-coin",
    lcdUrls: [
      "https://noble-api.polkachu.com",
      "https://rest.cosmos.directory/noble",
    ],
  },
  stride: {
    key: "stride",
    name: "Stride",
    symbol: "STRD",
    denom: "ustrd",
    decimals: 6,
    coingeckoId: "stride",
    lcdUrls: [
      "https://api-stride.cosmos-spaces.cloud",
      "https://rest.cosmos.directory/stride",
    ],
  },
  akash: {
    key: "akash",
    name: "Akash",
    symbol: "AKT",
    denom: "uakt",
    decimals: 6,
    coingeckoId: "akash-network",
    lcdUrls: [
      "https://akash-rest.publicnode.com",
      "https://rest.cosmos.directory/akash",
    ],
  },
  kava: {
    key: "kava",
    name: "Kava",
    symbol: "KAVA",
    denom: "ukava",
    decimals: 6,
    coingeckoId: "kava",
    lcdUrls: [
      "https://api.data.kava.io",
      "https://kava-rest.publicnode.com",
      "https://rest.cosmos.directory/kava",
    ],
  },
  axelar: {
    key: "axelar",
    name: "Axelar",
    symbol: "AXL",
    denom: "uaxl",
    decimals: 6,
    coingeckoId: "axelar",
    lcdUrls: [
      "https://axelar-rest.publicnode.com",
      "https://rest.cosmos.directory/axelar",
    ],
  },
  dymension: {
    key: "dymension",
    name: "Dymension",
    symbol: "DYM",
    denom: "adym",
    decimals: 18,
    coingeckoId: "dymension",
    lcdUrls: [
      "https://rest.cosmos.directory/dymension",
      "https://api.dymension.nodestake.org",
      "https://rest.lavenderfive.com:443/dymension",
    ],
  },
};

const KNOWN_COSMOS_BASE_DENOMS: Record<
  string,
  { symbol: string; decimals: number; coingeckoId: string }
> = {
  uusdc: { symbol: "USDC", decimals: 6, coingeckoId: "usd-coin" },
  uusdt: { symbol: "USDT", decimals: 6, coingeckoId: "tether" },
  uatom: { symbol: "ATOM", decimals: 6, coingeckoId: "cosmos" },
  utia: { symbol: "TIA", decimals: 6, coingeckoId: "celestia" },
  uosmo: { symbol: "OSMO", decimals: 6, coingeckoId: "osmosis" },
  wosmo: { symbol: "WOSMO", decimals: 6, coingeckoId: "osmosis" },
  usei: { symbol: "SEI", decimals: 6, coingeckoId: "sei-network" },
  untrn: { symbol: "NTRN", decimals: 6, coingeckoId: "neutron-3" },
  ustrd: { symbol: "STRD", decimals: 6, coingeckoId: "stride" },
  uakt: { symbol: "AKT", decimals: 6, coingeckoId: "akash-network" },
  ukava: { symbol: "KAVA", decimals: 6, coingeckoId: "kava" },
  uaxl: { symbol: "AXL", decimals: 6, coingeckoId: "axelar" },
  adym: { symbol: "DYM", decimals: 18, coingeckoId: "dymension" },
  inj: { symbol: "INJ", decimals: 18, coingeckoId: "injective-protocol" },
  "weth-wei": { symbol: "WETH", decimals: 18, coingeckoId: "ethereum" },
  "wbtc-satoshi": { symbol: "WBTC", decimals: 8, coingeckoId: "bitcoin" },
};

async function fetchExtraCosmosPrice(cgId: string): Promise<number> {
  try {
    const res = await fetch(`https://coins.llama.fi/prices/current/coingecko:${encodeURIComponent(cgId)}`, {
      signal: AbortSignal.timeout(3500),
      cache: "no-store",
    });
    if (!res.ok) return 0;
    const json = (await res.json()) as { coins?: Record<string, { price?: number }> };
    const px = Number(json?.coins?.[`coingecko:${cgId}`]?.price || 0);
    return Number.isFinite(px) && px > 0 ? px : 0;
  } catch {
    return 0;
  }
}

function matchKnownDenom(rawDenom: string): { symbol: string; decimals: number; coingeckoId: string } | null {
  const lower = rawDenom.toLowerCase();
  if (KNOWN_COSMOS_BASE_DENOMS[lower]) return KNOWN_COSMOS_BASE_DENOMS[lower];
  if (lower.startsWith("factory/")) {
    const tail = lower.split("/").pop() || "";
    if (KNOWN_COSMOS_BASE_DENOMS[tail]) return KNOWN_COSMOS_BASE_DENOMS[tail];
    if (tail === "usdc") return KNOWN_COSMOS_BASE_DENOMS.uusdc;
    if (tail === "usdt") return KNOWN_COSMOS_BASE_DENOMS.uusdt;
  }
  return null;
}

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
  let priceUsd = prices[cfg.coingeckoId] || 0;
  if (priceUsd <= 0) {
    priceUsd = await fetchExtraCosmosPrice(cfg.coingeckoId);
  }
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

  const rawOthers = balRes?.balances.filter((b) => b.denom !== cfg.denom) || [];

  // Resolve top 8 ibc/<hash> denoms via denom_traces and recognize common factory/base denoms
  const resolveTargets = rawOthers.slice(0, 8);
  const resolvedMap = new Map<string, { label: string; usdValue: number }>();

  await Promise.all(
    resolveTargets.map(async (entry) => {
      let baseDenom = entry.denom;
      let isSingleHopIbc = false;
      const ibcMatch = entry.denom.match(/^ibc\/([A-Fa-f0-9]{64})$/);
      if (ibcMatch) {
        const trace = await fetchLcd<{
          denom_trace?: { path?: string; base_denom?: string };
        }>(cfg.lcdUrls, `/ibc/apps/transfer/v1/denom_traces/${ibcMatch[1]}`);
        const tracedBase = trace?.denom_trace?.base_denom;
        const tracedPath = trace?.denom_trace?.path || "";
        if (typeof tracedBase === "string" && tracedBase) {
          baseDenom = tracedBase;
          isSingleHopIbc = /^transfer\/channel-\d+$/.test(tracedPath);
        }
      }

      const known = matchKnownDenom(baseDenom);
      if (known) {
        let px = prices[known.coingeckoId] || 0;
        if (px <= 0) px = await fetchExtraCosmosPrice(known.coingeckoId);
        const ui = Number(entry.amount) / 10 ** known.decimals;
        const usd = Number.isFinite(ui) && px > 0 ? ui * px : 0;
        const shortTag = ibcMatch
          ? `ibc/${ibcMatch[1].slice(0, 6)}`
          : entry.denom.startsWith("factory/")
            ? "factory"
            : baseDenom;
        const formattedAmt = ui < 0.0001 ? ui.toExponential(2) : ui.toFixed(4);
        const usdTag = usd >= 0.01 ? ` · ~$${usd.toFixed(2)}` : "";
        // Only count in totalUsd when verified direct/single-hop canonical asset and sane magnitude
        const trustedForTotal =
          (!ibcMatch || isSingleHopIbc) && usd > 0 && usd < 10_000_000;
        resolvedMap.set(entry.denom, {
          label: `${known.symbol} (~${formattedAmt} ${known.symbol}${usdTag} · ${shortTag})`,
          usdValue: trustedForTotal ? usd : 0,
        });
      } else if (ibcMatch && baseDenom !== entry.denom) {
        resolvedMap.set(entry.denom, {
          label: `${baseDenom} (ibc/${ibcMatch[1].slice(0, 8)})`,
          usdValue: 0,
        });
      }
    })
  );

  let otherBalancesUsd = 0;
  const otherBalances = rawOthers.map((entry) => {
    const resolved = resolvedMap.get(entry.denom);
    if (!resolved) return entry;
    otherBalancesUsd += resolved.usdValue;
    return { denom: resolved.label, amount: entry.amount };
  });

  const totalTokens =
    liquidAmount + stakedAmount + unclaimedRewardsAmount + unbondingAmount;
  const totalUsd = totalTokens * priceUsd + otherBalancesUsd;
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
    otherBalances,
    errors,
  };
}

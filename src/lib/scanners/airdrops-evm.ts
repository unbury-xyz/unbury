import { encodeFunctionData, parseAbi } from "viem";
import { ethRpcCallWithFailover, getEvmRpcUrls } from "@/config/chains";
import { getCorePrices } from "@/lib/prices";
import type { AirdropItem } from "@/lib/types";

const MERKL_DISTRIBUTOR = "0x3Ef3D8bA38EBe18DB133cEc108f4D14CE00Dd9Ae";
const SPLIT_MAIN = "0x2ed6c4B5dA6378c7897AC67Ba9e43102Feb694EE";
const SABLIER_ENVIO_GRAPHQL = "https://indexer.hyperindex.xyz/53b7e25/v1/graphql";

const SPLIT_CHAINS = [
  { chainId: 1, name: "Ethereum" },
  { chainId: 10, name: "Optimism" },
  { chainId: 8453, name: "Base" },
  { chainId: 42161, name: "Arbitrum" },
  { chainId: 137, name: "Polygon" },
  { chainId: 7777777, name: "Zora" },
];

const CHAIN_ID_TO_NAME: Record<number, { name: string; llamaPrefix: string }> = {
  1: { name: "Ethereum", llamaPrefix: "ethereum" },
  10: { name: "Optimism", llamaPrefix: "optimism" },
  14: { name: "Flare", llamaPrefix: "flare" },
  25: { name: "Cronos", llamaPrefix: "cronos" },
  56: { name: "BNB Chain", llamaPrefix: "bsc" },
  100: { name: "Gnosis", llamaPrefix: "xdai" },
  130: { name: "Unichain", llamaPrefix: "unichain" },
  137: { name: "Polygon", llamaPrefix: "polygon" },
  143: { name: "Monad", llamaPrefix: "monad" },
  146: { name: "Sonic", llamaPrefix: "sonic" },
  250: { name: "Fantom", llamaPrefix: "fantom" },
  324: { name: "zkSync Era", llamaPrefix: "era" },
  480: { name: "World Chain", llamaPrefix: "wc" },
  999: { name: "HyperEVM", llamaPrefix: "hyperliquid" },
  1088: { name: "Metis", llamaPrefix: "metis" },
  1101: { name: "Polygon zkEVM", llamaPrefix: "polygon_zkevm" },
  1329: { name: "Sei", llamaPrefix: "sei" },
  1868: { name: "Soneium", llamaPrefix: "soneium" },
  2741: { name: "Abstract", llamaPrefix: "abstract" },
  5000: { name: "Mantle", llamaPrefix: "mantle" },
  8453: { name: "Base", llamaPrefix: "base" },
  33139: { name: "ApeChain", llamaPrefix: "apechain" },
  34443: { name: "Mode", llamaPrefix: "mode" },
  42161: { name: "Arbitrum", llamaPrefix: "arbitrum" },
  42220: { name: "Celo", llamaPrefix: "celo" },
  43114: { name: "Avalanche", llamaPrefix: "avax" },
  57073: { name: "Ink", llamaPrefix: "ink" },
  59144: { name: "Linea", llamaPrefix: "linea" },
  80094: { name: "Berachain", llamaPrefix: "berachain" },
  81457: { name: "Blast", llamaPrefix: "blast" },
  534352: { name: "Scroll", llamaPrefix: "scroll" },
  7777777: { name: "Zora", llamaPrefix: "zora" },
};

const SABLIER_MAINNET_CHAIN_IDS = Object.keys(CHAIN_ID_TO_NAME).map(Number);

const SUPERFLUID_SUBGRAPHS = [
  { name: "Optimism", llama: "optimism", url: "https://subgraph-endpoints.superfluid.dev/optimism-mainnet/protocol-v1" },
  { name: "Arbitrum", llama: "arbitrum", url: "https://subgraph-endpoints.superfluid.dev/arbitrum-one/protocol-v1" },
  { name: "Base", llama: "base", url: "https://subgraph-endpoints.superfluid.dev/base-mainnet/protocol-v1" },
  { name: "Polygon", llama: "polygon", url: "https://subgraph-endpoints.superfluid.dev/polygon-mainnet/protocol-v1" },
];

const MAX_CACHE_ENTRIES = 500;
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, max = MAX_CACHE_ENTRIES) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

// Cache live Merkl EVM chain list for 1 hour + remember chains rejected with HTTP 400 "not supported"
let merklChainCache: { ts: number; ids: number[] } | null = null;
const deadMerklChainIds = new Map<number, number>(); // chainId -> expiresAt
const merklDistributorCodeCache = new Map<string, { ts: number; hasCode: boolean }>();
const evmAirdropCache = new Map<string, { ts: number; items: AirdropItem[] }>();
const sfMetaCache = new Map<string, { ts: number; priceUsd: number }>();
const CACHE_TTL_MS = 90_000;
const SF_PRICE_TTL_MS = 300_000;
const CODE_CACHE_TTL_MS = 6 * 3_600_000;

function isDeadMerklChain(chainId: number): boolean {
  const exp = deadMerklChainIds.get(chainId);
  if (!exp) return false;
  if (Date.now() > exp) {
    deadMerklChainIds.delete(chainId);
    return false;
  }
  return true;
}

function markDeadMerklChain(chainId: number) {
  setBoundedCache(deadMerklChainIds, chainId, Date.now() + 6 * 3_600_000, 200);
  if (merklChainCache) {
    merklChainCache = {
      ts: merklChainCache.ts,
      ids: merklChainCache.ids.filter((id) => id !== chainId),
    };
  }
}

async function verifyMerklDistributorDeployed(
  chainId: number,
  contractAddress: string
): Promise<boolean> {
  const cacheKey = `${chainId}:${contractAddress.toLowerCase()}`;
  const cached = merklDistributorCodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CODE_CACHE_TTL_MS) {
    return cached.hasCode;
  }
  if (getEvmRpcUrls(chainId).length === 0) {
    // Unknown chain without verifiable RPC: refuse to emit 1-click claim to an unverified contract address
    return false;
  }
  const res = await ethRpcCallWithFailover<{ result?: string }>(
    chainId,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getCode",
      params: [contractAddress, "latest"],
    },
    3500
  );
  if (typeof res?.result !== "string" || !/^0x[0-9a-f]*$/i.test(res.result)) {
    // RPC transiently unavailable: do not cache failure, fail closed on 1-click claim
    return false;
  }
  const hasCode = res.result.length > 2 && !/^0x0+$/.test(res.result);
  setBoundedCache(merklDistributorCodeCache, cacheKey, { ts: Date.now(), hasCode });
  return hasCode;
}

async function fetchJsonSafe<T>(
  url: string,
  timeoutMs = 5000,
  init?: RequestInit
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function getLiveMerklChainIds(issues: string[]): Promise<number[]> {
  if (merklChainCache && Date.now() - merklChainCache.ts < 3_600_000) {
    const active = merklChainCache.ids.filter((id) => !isDeadMerklChain(id));
    if (active.length) return active;
  }
  const chains = await fetchJsonSafe<Array<{ id?: number; name?: string; liveCampaigns?: number | string }>>(
    "https://api.merkl.xyz/v4/chains",
    4500
  );
  if (Array.isArray(chains) && chains.length > 0) {
    // Filter to active EVM chains with live campaigns (excludes non-EVM Stellar id 4 and dead/deprecated chains like 324)
    const ids = [...new Set(
      chains
        .filter(
          (c) =>
            typeof c.id === "number" &&
            c.id > 0 &&
            c.id !== 4 &&
            Number(c.liveCampaigns) > 0 &&
            !isDeadMerklChain(c.id)
        )
        .map((c) => c.id as number)
    )];
    if (ids.length) {
      merklChainCache = { ts: Date.now(), ids };
      return ids;
    }
  }
  issues.push("Merkl network list unavailable. Checked fallback networks only.");
  // Safe verified EVM fallback list (zero deprecated IDs like 324)
  return [1, 42161, 8453, 10, 137, 56, 43114, 59144, 534352, 5000, 100, 146, 80094, 57073, 130, 42220]
    .filter((id) => !isDeadMerklChain(id));
}

type MerklRewardRow = {
  amount?: string;
  claimed?: string;
  proofs?: string[];
  token?: { address?: string; symbol?: string; decimals?: number; price?: number };
};
type MerklChainGroup = {
  chain?: { id?: number; name?: string };
  rewards?: MerklRewardRow[];
};

async function fetchMerklRewardsChunk(
  lower: string,
  chunk: number[]
): Promise<{ groups: MerklChainGroup[] | null; checkedIds: number[] }> {
  let active = chunk.filter((id) => !isDeadMerklChain(id));
  for (let attempt = 0; attempt < 4 && active.length > 0; attempt++) {
    const qs = active.map((id) => `chainId=${id}`).join("&");
    try {
      const res = await fetch(
        `https://api.merkl.xyz/v4/users/${encodeURIComponent(lower)}/rewards?${qs}`,
        { signal: AbortSignal.timeout(5500), cache: "no-store" }
      );
      if (res.ok) {
        const json = (await res.json()) as MerklChainGroup[];
        return { groups: Array.isArray(json) ? json : null, checkedIds: active };
      }
      if (res.status === 400) {
        const text = await res.text().catch(() => "");
        const badIds = new Set<number>();
        for (const m of text.matchAll(/Chain\s+(\d+)\s+not\s+supported/gi)) {
          const id = Number(m[1]);
          if (Number.isInteger(id) && id > 0) badIds.add(id);
        }
        if (badIds.size > 0) {
          for (const id of badIds) markDeadMerklChain(id);
          active = active.filter((id) => !badIds.has(id));
          continue;
        }
      }
      return { groups: null, checkedIds: active };
    } catch {
      return { groups: null, checkedIds: active };
    }
  }
  return { groups: [], checkedIds: [] };
}

/**
 * 1. Merkl v4 Unclaimed Airdrops & DeFi Incentives across ALL live EVM chains!
 * Covers Morpho, Euler, Pendle, Uniswap, Aave, Aerodrome, Velodrome, Linea, Scroll, Berachain, etc.,
 * AND attaches 1-Click on-chain `Distributor.claim(...)` calldata ONLY when distributor bytecode is verified on-chain!
 */
export async function scanMerklAllChains(address: string, issues: string[]): Promise<AirdropItem[]> {
  const lower = address.toLowerCase();
  const chainIds = await getLiveMerklChainIds(issues);
  const chunks: number[][] = [];
  for (let i = 0; i < chainIds.length; i += 12) {
    chunks.push(chainIds.slice(i, i + 12));
  }

  const settled = await Promise.all(chunks.map((chunk) => fetchMerklRewardsChunk(lower, chunk)));

  // Collect all valid raw reward rows first so missing/NaN token prices can be batch-filled via DefiLlama
  interface RawMerklEntry {
    chainId: number;
    chainName: string;
    token: string;
    symbol: string;
    amount: number;
    rawPrice: number | null;
    total: string;
    proofs: string[];
  }
  const rawEntries: RawMerklEntry[] = [];
  const missingPriceLlamaKeys = new Set<string>();

  for (const { groups: res, checkedIds } of settled) {
    if (!Array.isArray(res)) {
      if (checkedIds.length > 0) {
        issues.push(`Merkl rewards unavailable for chain IDs ${checkedIds.join(", ")}.`);
      }
      continue;
    }
    for (const grp of res) {
      const chainId = Number(grp?.chain?.id);
      if (!checkedIds.includes(chainId) || !Array.isArray(grp.rewards)) {
        issues.push("Merkl returned incomplete network data.");
        continue;
      }
      const name = grp.chain?.name || CHAIN_ID_TO_NAME[chainId]?.name || `Chain ${chainId}`;
      for (const row of grp.rewards) {
        const token = row?.token?.address?.toLowerCase();
        const decimals = row?.token?.decimals;
        if (!token || !/^0x[0-9a-f]{40}$/.test(token) || /^0x0+$/.test(token) ||
            decimals == null || !Number.isInteger(decimals) || decimals < 0 || decimals > 255 ||
            !/^\d{1,78}$/.test(row.amount || "") || !/^\d{1,78}$/.test(row.claimed ?? "0")) {
          issues.push(`Merkl returned an invalid reward on ${name}.`);
          continue;
        }
        const total = BigInt(row.amount!);
        const remaining = total - BigInt(row.claimed ?? "0");
        if (remaining <= 0n || total >= 2n ** 256n) continue;
        const amount = Number(remaining) / 10 ** decimals;
        if (!Number.isFinite(amount) || amount <= 0) continue;
        const rawPx = Number(row.token?.price);
        const hasValidPx = Number.isFinite(rawPx) && rawPx >= 0;
        if (!hasValidPx || rawPx === 0) {
          const chMeta = CHAIN_ID_TO_NAME[chainId];
          if (chMeta) missingPriceLlamaKeys.add(`${chMeta.llamaPrefix}:${token}`);
        }
        const proofs = Array.isArray(row.proofs) && row.proofs.every((v) =>
          typeof v === "string" && /^0x[0-9a-f]{64}$/i.test(v)) ? row.proofs : [];
        rawEntries.push({
          chainId,
          chainName: name,
          token,
          symbol: row.token?.symbol || "TOKEN",
          amount,
          rawPrice: hasValidPx ? rawPx : null,
          total: total.toString(),
          proofs,
        });
      }
    }
  }

  let llamaFallbackPrices: Record<string, { price?: number }> = {};
  if (missingPriceLlamaKeys.size > 0) {
    const pRes = await fetchJsonSafe<{ coins?: Record<string, { price?: number }> }>(
      `https://coins.llama.fi/prices/current/${encodeURIComponent(Array.from(missingPriceLlamaKeys).slice(0, 60).join(","))}`,
      4000
    );
    llamaFallbackPrices = pRes?.coins || {};
  }

  type Reward = { token: string; symbol: string; amount: number; usd: number; total: string; proofs: string[] };
  const groups = new Map<number, { name: string; rewards: Map<string, Reward> }>();
  for (const entry of rawEntries) {
    const chMeta = CHAIN_ID_TO_NAME[entry.chainId];
    const llamaKey = chMeta ? `${chMeta.llamaPrefix}:${entry.token}` : "";
    const llamaPx = Number(llamaFallbackPrices[llamaKey]?.price);
    const price =
      entry.rawPrice !== null && entry.rawPrice > 0
        ? entry.rawPrice
        : Number.isFinite(llamaPx) && llamaPx > 0
          ? llamaPx
          : entry.rawPrice;
    if (price === null || !Number.isFinite(price) || price < 0) {
      issues.push(`Merkl reward pricing incomplete on ${entry.chainName}.`);
      continue;
    }
    const usd = entry.amount * price;
    if (!Number.isFinite(usd) || usd < 0.1) continue;

    const group = groups.get(entry.chainId) ?? { name: entry.chainName, rewards: new Map<string, Reward>() };
    groups.set(entry.chainId, group);
    const existing = group.rewards.get(entry.token);
    // Distributor amounts are cumulative per user and token, never additive.
    if (existing && (BigInt(existing.total) > BigInt(entry.total) ||
        (BigInt(existing.total) === BigInt(entry.total) && existing.proofs.length))) continue;
    group.rewards.set(entry.token, {
      token: entry.token,
      symbol: entry.symbol,
      amount: entry.amount,
      usd,
      total: entry.total,
      proofs: entry.proofs,
    });
  }

  // Verify Merkl Distributor bytecode on-chain per chain before attaching 1-click claimAction
  const chainsWithActionable = [...groups.entries()]
    .filter(([, g]) => [...g.rewards.values()].some((r) => r.proofs.length > 0))
    .map(([cid]) => cid);
  const distributorDeployedByChain = new Map<number, boolean>();
  await Promise.all(
    chainsWithActionable.map(async (cid) => {
      distributorDeployedByChain.set(cid, await verifyMerklDistributorDeployed(cid, MERKL_DISTRIBUTOR));
    })
  );

  const items: AirdropItem[] = [];
  for (const [chainId, { name: chainName, rewards }] of groups) {
    const canClaimOnChain = distributorDeployedByChain.get(chainId) === true;
    for (const hasProofs of [true, false]) {
      const rows = [...rewards.values()]
        .filter((row) => Boolean(row.proofs.length) === hasProofs)
        .sort((a, b) => b.usd - a.usd);
      if (!rows.length) continue;
      const actionable = hasProofs && canClaimOnChain;
      const usdValue = rows.reduce((sum, row) => sum + row.usd, 0);
      const amounts = rows.slice(0, 4).map((r) => `${r.amount.toPrecision(4)} ${r.symbol}`).join(" · ");
      const details = actionable
        ? amounts
        : hasProofs
          ? `${amounts} · Claim on app.merkl.xyz (custom distributor on ${chainName}).`
          : `${amounts} · Missing claim proof. Check Merkl.`;
      items.push({
        id: `merkl:${chainId}:${lower}${actionable ? "" : ":review"}`,
        ecosystem: "evm",
        project: `Merkl rewards (${chainName})`,
        tokenSymbol: rows[0].symbol,
        chainName,
        amount: rows[0].amount,
        usdValue,
        status: "claimable",
        details,
        url: "https://app.merkl.xyz/users/",
        claimAction: actionable ? {
          kind: "merkl_claim",
          chainId,
          chainName,
          contractAddress: MERKL_DISTRIBUTOR,
          buttonLabel: `Claim $${usdValue.toFixed(2)} Merkl on ${chainName}`,
          merklUsers: rows.map(() => address),
          merklTokens: rows.map((row) => row.token),
          merklAmounts: rows.map((row) => row.total),
          merklProofs: rows.map((row) => row.proofs),
        } : undefined,
      });
    }
  }

  return items;
}

/**
 * 2. Sablier Multichain Vesting & Airstreams via Envio HyperIndex (1 query covers 20+ EVM chains!)
 */
async function scanSablierMultichain(address: string, issues: string[]): Promise<AirdropItem[]> {
  const lower = address.toLowerCase();
  const chainFilter = `[${SABLIER_MAINNET_CHAIN_IDS.join(", ")}]`;
  const query = `{
    LockupStream(where: { recipient: { _eq: "${lower}" }, chainId: { _in: ${chainFilter} }, depleted: { _eq: false }, canceled: { _eq: false } }, limit: 20) {
      id
      chainId
      tokenId
      depositAmount
      withdrawnAmount
      startTime
      endTime
      asset { symbol decimals address }
    }
    FlowStream(where: { recipient: { _eq: "${lower}" }, chainId: { _in: ${chainFilter} }, paused: { _eq: false } }, limit: 10) {
      id
      chainId
      tokenId
      availableAmount
      withdrawnAmount
      asset { symbol decimals address }
    }
  }`;

  const res = await fetchJsonSafe<{
    data?: {
      LockupStream?: Array<{
        id: string;
        chainId: string;
        tokenId: string;
        depositAmount: string;
        withdrawnAmount: string;
        startTime: string;
        endTime: string;
        asset?: { symbol?: string; decimals?: string | number; address?: string };
      }>;
      FlowStream?: Array<{
        id: string;
        chainId: string;
        tokenId: string;
        availableAmount: string;
        withdrawnAmount: string;
        asset?: { symbol?: string; decimals?: string | number; address?: string };
      }>;
    };
  }>(SABLIER_ENVIO_GRAPHQL, 5000, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query }),
  });

  if (!Array.isArray(res?.data?.LockupStream) || !Array.isArray(res?.data?.FlowStream)) {
    issues.push("Sablier index incomplete or unavailable.");
  }
  const lockups = Array.isArray(res?.data?.LockupStream) ? res.data.LockupStream : [];
  const flows = Array.isArray(res?.data?.FlowStream) ? res.data.FlowStream : [];
  if (lockups.length >= 20 || flows.length >= 10) issues.push("Sablier hit the 20 lockup or 10 flow limit.");
  if (lockups.length === 0 && flows.length === 0) return [];

  // Batch price discovered assets via free DefiLlama coins API
  const llamaKeys = new Set<string>();
  for (const s of [...lockups, ...flows]) {
    const ch = CHAIN_ID_TO_NAME[Number(s.chainId)];
    if (ch && s.asset?.address) {
      llamaKeys.add(`${ch.llamaPrefix}:${s.asset.address.toLowerCase()}`);
    }
  }

  let llamaPrices: Record<string, { price?: number }> = {};
  if (llamaKeys.size > 0) {
    const pRes = await fetchJsonSafe<{ coins?: Record<string, { price?: number }> }>(
      `https://coins.llama.fi/prices/current/${encodeURIComponent(Array.from(llamaKeys).join(","))}`,
      4000
    );
    if (!pRes?.coins) issues.push("Sablier token pricing unavailable.");
    llamaPrices = pRes?.coins || {};
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const items: AirdropItem[] = [];

  for (const s of lockups) {
    try {
      const dec = Number(s.asset?.decimals ?? 18);
      const dep = BigInt(s.depositAmount || "0");
      const withd = BigInt(s.withdrawnAmount || "0");
      if (dep <= withd) continue;

      const remainingUi = Number(dep - withd) / 10 ** dec;
      // Cliff, tranche and dynamic streams cannot be interpolated linearly.
      const ended = Number(s.endTime) > 0 && nowSec >= Number(s.endTime);
      const chId = Number(s.chainId);
      const chInfo = CHAIN_ID_TO_NAME[chId];
      if (!chInfo) continue; // Ignore testnets (Sepolia 11155111, Holesky, etc.)
      const chainName = chInfo.name;
      const sym = s.asset?.symbol || "TOKEN";
      const key =
        chInfo && s.asset?.address
          ? `${chInfo.llamaPrefix}:${s.asset.address.toLowerCase()}`
          : "";
      const price = Number(llamaPrices[key]?.price || 0);
      const remainingUsd = remainingUi * price;
      if (price > 0 && remainingUsd < 0.25) continue;

      items.push({
        id: `sablier-lockup:${s.id}`,
        ecosystem: "evm",
        project: `Sablier Airstream / Vesting (${chainName})`,
        tokenSymbol: sym,
        chainName,
        amount: remainingUi,
        usdValue: remainingUsd,
        status: ended ? "claimable" : "vesting",
        details: `${remainingUi.toFixed(3)} ${sym} remaining. Check the unlock schedule on Sablier.`,
        url: `https://app.sablier.com/streams/`,
      });
    } catch {
      // ignore malformed stream
    }
  }

  for (const f of flows) {
    try {
      const dec = Number(f.asset?.decimals ?? 18);
      const avail = Number(BigInt(f.availableAmount || "0")) / 10 ** dec;
      if (avail <= 0) continue;
      const chId = Number(f.chainId);
      const chInfo = CHAIN_ID_TO_NAME[chId];
      if (!chInfo) continue; // Ignore testnets (Sepolia 11155111, Holesky, etc.)
      const chainName = chInfo.name;
      const sym = f.asset?.symbol || "TOKEN";
      const key =
        chInfo && f.asset?.address
          ? `${chInfo.llamaPrefix}:${f.asset.address.toLowerCase()}`
          : "";
      const price = Number(llamaPrices[key]?.price || 0);
      const usd = avail * price;
      if (price > 0 && usd < 0.25) continue;

      items.push({
        id: `sablier-flow:${f.id}`,
        ecosystem: "evm",
        project: `Sablier Flow Stream (${chainName})`,
        tokenSymbol: sym,
        chainName,
        amount: avail,
        usdValue: usd,
        status: "claimable",
        details: `${avail.toFixed(4)} ${sym} available to withdraw`,
        url: `https://app.sablier.com/streams/`,
      });
    } catch {
      // ignore
    }
  }

  return items;
}

/**
 * 3. 0xSplits SplitMain Unclaimed ETH Rewards (6 Chains + 1-Click On-Chain Claim!)
 */
async function scanZeroXSplits(
  address: string,
  ethPriceUsd: number,
  issues: string[]
): Promise<AirdropItem[]> {
  const data = encodeFunctionData({
    abi: parseAbi(["function getETHBalance(address account) view returns (uint256)"]),
    functionName: "getETHBalance",
    args: [address as `0x${string}`],
  });

  const hits = await Promise.all(
    SPLIT_CHAINS.map(async (c) => {
      const r = await ethRpcCallWithFailover<{ result?: string }>(
        c.chainId,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: SPLIT_MAIN, data }, "latest"],
        },
        4000
      );
      if (!r?.result || r.result === "0x") {
        issues.push(`Splits balance unavailable on ${c.name}.`);
        return null;
      }
      try {
        const wei = BigInt(r.result.slice(0, 66));
        // SplitMain stores balance + 1 wei gas-saving sentinel on initialized splits
        if (wei <= 1n) return null;
        const eth = Number(wei - 1n) / 1e18;
        const usd = eth * ethPriceUsd;
        if (usd < 0.05) return null;
        return { ...c, eth, usd };
      } catch {
        return null;
      }
    })
  );

  const items: AirdropItem[] = [];
  for (const h of hits) {
    if (!h) continue;
    items.push({
      id: `splits:${h.chainId}:${address.toLowerCase()}`,
      ecosystem: "evm",
      project: `0xSplits Unclaimed ETH (${h.name})`,
      tokenSymbol: "ETH",
      chainName: h.name,
      amount: h.eth,
      usdValue: h.usd,
      status: "claimable",
      details: `${h.eth.toFixed(5)} ETH waiting in SplitMain contract`,
      url: "https://app.splits.org/",
      claimAction: {
        kind: "splits_withdraw",
        chainId: h.chainId,
        chainName: h.name,
        contractAddress: SPLIT_MAIN,
        buttonLabel: `Claim ${h.eth.toFixed(5)} ETH (${h.name})`,
      },
    });
  }
  return items;
}

/**
 * 4. Superfluid Active Streams + Safe (SAFE) Mainnet Airdrop Allocation
 */
async function scanSuperfluidAndSafe(
  address: string,
  issues: string[]
): Promise<AirdropItem[]> {
  const lower = address.toLowerCase();
  const [sfHits, safeAlloc] = await Promise.all([
    Promise.all(
      SUPERFLUID_SUBGRAPHS.map(async (sg) => {
        const q = `{ account(id: "${lower}") { accountTokenSnapshots { balanceUntilUpdatedAt totalNetFlowRate updatedAtTimestamp token { id symbol decimals underlyingAddress } } } }`;
        const r = await fetchJsonSafe<{
          data?: {
            account?: {
              accountTokenSnapshots?: Array<{
                balanceUntilUpdatedAt?: string;
                totalNetFlowRate?: string;
                updatedAtTimestamp?: string;
                token?: { id?: string; symbol?: string; decimals?: number; underlyingAddress?: string };
              }>;
            };
          };
        }>(sg.url, 4000, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: q }),
        });
        if (!r?.data) issues.push(`Superfluid index unavailable on ${sg.name}.`);
        return { sg, snaps: r?.data?.account?.accountTokenSnapshots || [] };
      })
    ),
    fetchJsonSafe<Array<{ amount?: string; account?: string; contract?: string; tag?: string }>>(
      `https://safe-claiming-app-data.gnosis-safe.io/allocations/1/${address}.json`,
      3800
    ),
  ]);

  const items: AirdropItem[] = [];
  const nowSec = Math.floor(Date.now() / 1000);
  const nowMs = Date.now();

  interface SfCandidate {
    chainName: string;
    llama: string;
    tokenId: string;
    underlying: string;
    sym: string;
    amt: number;
    rate: bigint;
    llamaKey: string;
  }
  const sfCandidates: SfCandidate[] = [];
  const keysToFetch = new Set<string>();

  for (const { sg, snaps } of sfHits) {
    for (const sn of snaps) {
      try {
        const sym = String(sn.token?.symbol || "SUPER")
          .replace(/[^\x20-\x7E]/g, "")
          .trim()
          .slice(0, 20);
        if (!sym) continue;
        const dec = sn.token?.decimals ?? 18;
        const base = BigInt(sn.balanceUntilUpdatedAt || "0");
        const rate = BigInt(sn.totalNetFlowRate || "0");
        const elapsed = BigInt(Math.max(0, nowSec - Number(sn.updatedAtTimestamp || nowSec)));
        const curRaw = base + rate * elapsed;
        if (curRaw <= 0n) continue;
        const amt = Number(curRaw) / 10 ** dec;
        // Filter dust (< 1e-6)
        if (!Number.isFinite(amt) || amt < 1e-6) continue;

        const underlying = (sn.token?.underlyingAddress || "").toLowerCase();
        const tokenId = (sn.token?.id || "").toLowerCase();
        const validUnderlying =
          /^0x[0-9a-f]{40}$/.test(underlying) && !/^0x0+$/.test(underlying) ? underlying : "";
        const priceAddr = validUnderlying || (/^0x[0-9a-f]{40}$/.test(tokenId) ? tokenId : "");
        const llamaKey = priceAddr ? `${sg.llama}:${priceAddr}` : "";

        if (llamaKey) {
          const cached = sfMetaCache.get(llamaKey);
          if (!cached || nowMs - cached.ts >= SF_PRICE_TTL_MS) {
            keysToFetch.add(llamaKey);
          }
        }
        sfCandidates.push({
          chainName: sg.name,
          llama: sg.llama,
          tokenId: tokenId || sym,
          underlying: validUnderlying,
          sym,
          amt,
          rate,
          llamaKey,
        });
      } catch {
        // ignore
      }
    }
  }

  if (keysToFetch.size > 0) {
    const reqKeys = Array.from(keysToFetch).slice(0, 60);
    const pRes = await fetchJsonSafe<{ coins?: Record<string, { price?: number }> }>(
      `https://coins.llama.fi/prices/current/${encodeURIComponent(reqKeys.join(","))}`,
      3800
    );
    if (pRes?.coins) {
      for (const k of reqKeys) {
        const px = Number(pRes.coins[k]?.price || 0);
        setBoundedCache(sfMetaCache, k, { ts: nowMs, priceUsd: Number.isFinite(px) && px > 0 ? px : 0 });
      }
    }
  }

  for (const c of sfCandidates) {
    const px = c.llamaKey ? sfMetaCache.get(c.llamaKey)?.priceUsd || 0 : 0;
    const estUsd = c.amt * px;
    const hasActiveFlow = c.rate > 0n;
    // Require verified/priced underlying token (>= $0.01) or active incoming stream; never emit $0 spam as claimable
    if (estUsd < 0.01 && !hasActiveFlow) continue;
    const amtLabel = c.amt < 0.01 ? c.amt.toFixed(5) : c.amt.toFixed(3);
    const usdNote = estUsd >= 0.01 ? ` (~$${estUsd.toFixed(2)})` : "";
    items.push({
      id: `superfluid:${c.chainName}:${c.tokenId}`,
      ecosystem: "evm",
      project: `Superfluid Stream (${c.chainName})`,
      tokenSymbol: c.sym,
      chainName: c.chainName,
      amount: c.amt,
      // SuperTokens are wallet holdings; keep usdValue 0 so wallet value is never double-counted
      usdValue: 0,
      // Never emit $0 Superfluid rows as status: "claimable"
      status: "vesting",
      details: `${amtLabel} ${c.sym}${usdNote}${hasActiveFlow ? " · active incoming stream" : " · unwrapped SuperToken"}`,
      url: "https://app.superfluid.finance/",
    });
  }

  if (Array.isArray(safeAlloc) && safeAlloc.length > 0) {
    const totalSafe = safeAlloc.reduce((s, a) => s + Number(BigInt(a.amount || "0")) / 1e18, 0);
    if (totalSafe >= 1) {
      // Safe mainnet airdrop claim window closed in 2023 unless vested in Safe Airdrop contract; surface transparently as historical
      items.push({
        id: `safe-airdrop:${lower}`,
        ecosystem: "evm",
        project: "Safe (SAFE) User Allocation",
        tokenSymbol: "SAFE",
        chainName: "Ethereum",
        amount: totalSafe,
        usdValue: 0,
        status: "claimed",
        details: `${totalSafe.toFixed(2)} SAFE historical allocation — check vesting in Safe Claiming App`,
        url: "https://app.safe.global/",
      });
    }
  }

  return items;
}

/**
 * Unified 100% Free EVM Unclaimed Airdrops, Incentives & Vesting Streams Scanner
 * (Merkl 70+ chains + 1-click claim, Sablier multichain vesting/airstreams, 0xSplits + 1-click claim, Superfluid, Safe)
 */
export async function scanEvmAirdrops(address: string, issues: string[] = []): Promise<AirdropItem[]> {
  const key = address.toLowerCase();
  const hit = evmAirdropCache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return hit.items;
  }

  const prices = await getCorePrices();
  const ethPriceUsd = prices.ethereum || 1560;

  const warnings: string[] = [];
  const [merkl, sablier, splits, sfSafe] = await Promise.all([
    scanMerklAllChains(address, warnings),
    scanSablierMultichain(address, warnings),
    scanZeroXSplits(address, ethPriceUsd, warnings),
    scanSuperfluidAndSafe(address, warnings),
  ]);

  const statusOrder: Record<AirdropItem["status"], number> = {
    claimable: 0,
    vesting: 1,
    claimed: 2,
  };
  const items = [...merkl, ...sablier, ...splits, ...sfSafe].sort((a, b) => {
    if (statusOrder[a.status] !== statusOrder[b.status]) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    return b.usdValue - a.usdValue;
  });

  if (warnings.length) issues.push(...new Set(warnings));
  else setBoundedCache(evmAirdropCache, key, { ts: Date.now(), items });
  return items;
}

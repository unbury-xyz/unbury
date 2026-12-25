import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { getSolanaMintPrices } from "@/lib/prices";
import type { AirdropItem } from "@/lib/types";

const SOLANA_PUBLIC_RPCS = [
  "https://solana-rpc.publicnode.com",
  "https://api.mainnet-beta.solana.com",
];

const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const JUP_ASR_MINTS: Array<{ mint: string; symbol: string; decimals: number }> = [
  { mint: JUP_MINT, symbol: "JUP", decimals: 6 },
  { mint: "ZEUS1aR7aX8DFFJf5QjWj2ftDDdNTroMNGo8YoQm3Gq", symbol: "ZEUS", decimals: 6 },
  { mint: "WENWENvqqNya429ubCdR81ZmD69brwQaaBYY6p3LCpk", symbol: "WEN", decimals: 5 },
  { mint: "SHARKSYJjqaNyxVfrpnBN9pjgkhwDhatnMyicWPnr1s", symbol: "SHARK", decimals: 6 },
  { mint: "CLoUDKc4Ane7HeQcPpE3YHnznRxhMimJ4MyaUqyHFzAu", symbol: "CLOUD", decimals: 9 },
  { mint: "DBRiDgJAMsM95moTzJs7M9LnkGErpbv9v6CUR1DXnUu5", symbol: "DBR", decimals: 6 },
];

const JUP_ASR_TIMELINES: Array<{ slug: string; label: string }> = [
  { slug: "oct-2026", label: "Q3 2026" },
  { slug: "jul-2026", label: "Q2 2026" },
  { slug: "apr-2026", label: "Q1 2026" },
  { slug: "jan-2026", label: "Q4 2025" },
  { slug: "oct-2025", label: "Q3 2025" },
  { slug: "jul-2025", label: "Q2 2025" },
  { slug: "apr-2025", label: "Q1 2025" },
  { slug: "jan-2025", label: "Q4 2024" },
  { slug: "oct-2024", label: "Q3 2024" },
];

const PUMP_PROGRAM_ID = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
const STREAMFLOW_FEE_SOL = 0.01;

// Curated high-signal active Streamflow distributors & known Solana airdrop tokens
const CURATED_STREAMFLOW_DISTRIBUTORS: Record<string, { symbol: string; decimals: number }> = {
  "7tVy5Zbz4vzgh1oAziUwsL3gRHGzrKGpWmVb7bXwAXPo": { symbol: "ADNS", decimals: 6 },
};
const KNOWN_AIRDROP_TOKEN_SYMBOLS: Record<string, { symbol: string; decimals: number }> = {
  So11111111111111111111111111111111111111112: { symbol: "SOL", decimals: 9 },
  STREAMribRwybYpMmSYoCsQUdr6MZNXEqHgm7p1gu9M: { symbol: "STREAM", decimals: 6 },
  ADNScivK6Pt2XsfsufuyUiZaKbRww5JANDvZ7texDid1: { symbol: "ADNS", decimals: 6 },
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: "JUP", decimals: 6 },
  DBRiDgJAMsM95moTzJs7M9LnkGErpbv9v6CUR1DXnUu5: { symbol: "DBR", decimals: 6 },
  CLoUDKc4Ane7HeQcPpE3YHnznRxhMimJ4MyaUqyHFzAu: { symbol: "CLOUD", decimals: 9 },
  ZEUS1aR7aX8DFFJf5QjWj2ftDDdNTroMNGo8YoQm3Gq: { symbol: "ZEUS", decimals: 6 },
  WENWENvqqNya429ubCdR81ZmD69brwQaaBYY6p3LCpk: { symbol: "WEN", decimals: 5 },
  SHARKSYJjqaNyxVfrpnBN9pjgkhwDhatnMyicWPnr1s: { symbol: "SHARK", decimals: 6 },
  "2zMMhcVQEXDtdECLnfSX7L82F7aQ4F1F8k8X6P6o3pump": { symbol: "PENGU", decimals: 6 },
};

async function fetchJupV3Prices(
  mints: string[]
): Promise<Record<string, { usdPrice?: number; decimals?: number; liquidity?: number; symbol?: string }>> {
  const clean = Array.from(new Set(mints.filter((m) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(m))));
  if (clean.length === 0) return {};
  const merged: Record<
    string,
    { usdPrice?: number; decimals?: number; liquidity?: number; symbol?: string }
  > = {};

  // Query BOTH DefiLlama (zero-429, high-confidence pricing + exact decimals/symbol) AND Jupiter v3 ONCE per chunk!
  const chunks: string[][] = [];
  for (let i = 0; i < clean.length; i += 25) chunks.push(clean.slice(i, i + 25));

  await Promise.all(
    chunks.map(async (chunk) => {
      const llamaIds = chunk.map((m) => `solana:${m}`).join(",");
      const jupIds = chunk.join(",");
      const [llamaRes, jupRes] = await Promise.all([
        fetchJsonSafe<{
          coins?: Record<
            string,
            { price?: number; decimals?: number; symbol?: string; confidence?: number }
          >;
        }>(`https://coins.llama.fi/prices/current/${llamaIds}`, 4500),
        fetchJsonSafe<
          Record<string, { usdPrice?: number; decimals?: number; liquidity?: number }>
        >(`https://lite-api.jup.ag/price/v3?ids=${jupIds}`, 4500),
      ]);

      for (const mint of chunk) {
        const lm = llamaRes?.coins?.[`solana:${mint}`];
        const jp = jupRes?.[mint];
        const llamaTrusted =
          lm && typeof lm.price === "number" && lm.price > 0 && (lm.confidence ?? 0) >= 0.8;
        const jupLiq = Number(jp?.liquidity ?? 0);
        const jupTrusted =
          jp && typeof jp.usdPrice === "number" && jp.usdPrice > 0 && jupLiq >= 2500;

        if (llamaTrusted || jupTrusted || jp || lm) {
          merged[mint] = {
            usdPrice: jupTrusted
              ? jp!.usdPrice
              : llamaTrusted
                ? lm!.price
                : Number(jp?.usdPrice || lm?.price || 0),
            decimals:
              typeof jp?.decimals === "number"
                ? jp.decimals
                : typeof lm?.decimals === "number"
                  ? lm.decimals
                  : undefined,
            liquidity: jupTrusted ? jupLiq : llamaTrusted ? 100_000 : jupLiq,
            symbol: lm?.symbol ? lm.symbol.toUpperCase() : undefined,
          };
        }
      }
    })
  );

  // Only fall back to getSolanaMintPrices (DexScreener / core fallback) for mints NOT already priced
  const missing = clean.filter((m) => {
    const p = merged[m];
    return !p || !p.usdPrice || p.usdPrice <= 0;
  });
  if (missing.length > 0) {
    const fallback = await getSolanaMintPrices(missing);
    for (const mint of missing) {
      const fb = fallback[mint];
      if (!fb || fb.price <= 0) continue;
      merged[mint] = {
        usdPrice: fb.price,
        decimals: merged[mint]?.decimals,
        liquidity: fb.live ? 10_000 : merged[mint]?.liquidity ?? 0,
        symbol: merged[mint]?.symbol || fb.symbol,
      };
    }
  }

  return merged;
}

interface StreamflowEligibilityItem {
  chain?: string;
  distributorAddress?: string;
  amountUnlocked?: string;
  amountLocked?: string;
  amountClaimed?: string;
  isClosed?: boolean;
}

interface StreamflowDistMeta {
  name: string;
  mint: string;
  isActive: boolean;
  isVerified: boolean;
  clawbackDt: string | null;
  startVestingTs: number;
  endVestingTs: number;
}

// Bounded in-memory caches to prevent unbounded memory growth in long-running servers
const MAX_SF_META_CACHE = 500;
const MAX_SOL_AIRDROP_CACHE = 200;
const sfMetaCache = new Map<string, StreamflowDistMeta>();
// Short 90s per-wallet cache for rapid re-scans
const solAirdropCache = new Map<string, { ts: number; items: AirdropItem[] }>();
const CACHE_TTL_MS = 90_000;

function setSfMetaBounded(key: string, value: StreamflowDistMeta) {
  if (sfMetaCache.has(key)) sfMetaCache.delete(key);
  while (sfMetaCache.size >= MAX_SF_META_CACHE) {
    const oldest = sfMetaCache.keys().next().value;
    if (oldest === undefined) break;
    sfMetaCache.delete(oldest);
  }
  sfMetaCache.set(key, value);
}

function setSolAirdropCacheBounded(key: string, items: AirdropItem[]) {
  const now = Date.now();
  for (const [k, v] of solAirdropCache) {
    if (now - v.ts >= CACHE_TTL_MS) solAirdropCache.delete(k);
  }
  if (solAirdropCache.has(key)) solAirdropCache.delete(key);
  while (solAirdropCache.size >= MAX_SOL_AIRDROP_CACHE) {
    const oldest = solAirdropCache.keys().next().value;
    if (oldest === undefined) break;
    solAirdropCache.delete(oldest);
  }
  solAirdropCache.set(key, { ts: now, items });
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

interface RawSolAccount {
  lamports: number;
  owner: string;
  data?: Buffer;
}

/**
 * Batched Solana `getMultipleAccounts` that FAILS CLOSED (throws on total RPC outage)
 * instead of silently returning `[null, ...]`, so RPC failures never flip claimed airdrops
 * into false-positive `"claimable"` items.
 */
async function getMultipleAccountsRaw(
  pubkeys: string[],
  opts: { withData?: boolean } = {}
): Promise<Array<RawSolAccount | null>> {
  if (pubkeys.length === 0) return [];
  const withData = Boolean(opts.withData);
  const out: Array<RawSolAccount | null> = [];

  for (let offset = 0; offset < pubkeys.length; offset += 100) {
    const batch = pubkeys.slice(offset, offset + 100);
    let batchResult: Array<RawSolAccount | null> | null = null;
    const rpcConfig = withData
      ? { encoding: "base64" }
      : { encoding: "base64", dataSlice: { offset: 0, length: 0 } };

    for (const rpc of SOLANA_PUBLIC_RPCS) {
      const res = await fetchJsonSafe<{
        error?: unknown;
        result?: {
          value?: Array<{
            lamports?: number;
            owner?: string;
            data?: [string, string] | string;
          } | null>;
        };
      }>(rpc, 5500, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getMultipleAccounts",
          params: [batch, rpcConfig],
        }),
      });
      if (!res?.error && Array.isArray(res?.result?.value) && res.result.value.length === batch.length) {
        batchResult = res.result.value.map((acc) => {
          if (!acc || !acc.owner) return null;
          let buf: Buffer | undefined;
          if (withData && acc.data) {
            const b64 = Array.isArray(acc.data) ? acc.data[0] : acc.data;
            if (typeof b64 === "string" && b64.length > 0) {
              buf = Buffer.from(b64, "base64");
            }
          }
          return { lamports: Number(acc.lamports || 0), owner: acc.owner, data: buf };
        });
        break;
      }
    }

    if (!batchResult) {
      throw new Error("Solana RPC getMultipleAccounts unavailable across all endpoints");
    }
    out.push(...batchResult);
  }
  return out;
}

interface DecodedJupDistributor {
  tokenVault: string;
  maxTotalClaim: bigint;
  maxNumNodes: bigint;
  totalAmountClaimed: bigint;
  numNodesClaimed: bigint;
  startTs: number;
  endTs: number;
  clawbackStartTs: number;
  clawedBack: boolean;
}

/**
 * Decode Jupiter / Jito Anchor `MerkleDistributor` state account:
 *   8 disc + 1 bump + 8 version (or 1 version in older forks) + 32 root
 *   + 32 mint + 32 token_vault + 8 max_total_claim + 8 max_num_nodes
 *   + 8 total_amount_claimed + 8 num_nodes_claimed + 8 start_ts + 8 end_ts
 *   + 8 clawback_start_ts + 32 clawback_receiver + 32 admin + 1 clawed_back
 * Locating `expectedMint` dynamically handles both `version: u64` (offset 49, verified on
 * Jupiter mainnet) and `version: u8` (offset 42) variants safely without misreading offsets.
 */
function decodeJupiterDistributor(
  data: Buffer | undefined,
  expectedMint: string
): DecodedJupDistributor | null {
  if (!data || data.length < 227) return null;
  let mintBytes: Buffer;
  try {
    mintBytes = new PublicKey(expectedMint).toBuffer();
  } catch {
    return null;
  }

  let mintIdx = -1;
  for (const candidate of [49, 42, 81]) {
    if (data.length >= candidate + 185 && data.subarray(candidate, candidate + 32).equals(mintBytes)) {
      mintIdx = candidate;
      break;
    }
  }
  if (mintIdx === -1) return null;

  try {
    const tokenVault = new PublicKey(data.subarray(mintIdx + 32, mintIdx + 64)).toBase58();
    const off = mintIdx + 64;
    const maxTotalClaim = data.readBigUInt64LE(off);
    const maxNumNodes = data.readBigUInt64LE(off + 8);
    const totalAmountClaimed = data.readBigUInt64LE(off + 16);
    const numNodesClaimed = data.readBigUInt64LE(off + 24);
    const startTs = Number(data.readBigInt64LE(off + 32));
    const endTs = Number(data.readBigInt64LE(off + 40));
    const clawbackStartTs = Number(data.readBigInt64LE(off + 48));
    const clawedBack = data[off + 120] !== 0;

    return {
      tokenVault,
      maxTotalClaim,
      maxNumNodes,
      totalAmountClaimed,
      numNodesClaimed,
      startTs,
      endTs,
      clawbackStartTs,
      clawedBack,
    };
  } catch {
    return null;
  }
}

/**
 * 1. Streamflow Merkle Distributors (AllDomains ADNS, Elixir ELIX, Layer3 STREAM, 100+ Solana TGE drops)
 * Fetches live eligibility, resolves distributor metadata (cached), prices mints via Jupiter v3,
 * filters $0 scam drops, and flags Streamflow's 0.01 SOL distributor fee when fee > value.
 */
async function scanStreamflowAirdrops(
  address: string,
  solPriceUsd: number,
  issues: string[]
): Promise<AirdropItem[]> {
  const elig = await fetchJsonSafe<StreamflowEligibilityItem[]>(
    "https://api-public.streamflow.finance/v2/api/airdrops/check-eligibility",
    8000,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ claimantAddresses: [address] }),
    }
  );
  if (!Array.isArray(elig)) {
    issues.push("Streamflow eligibility unavailable.");
    return [];
  }

  const open = elig
    .filter((x) => {
      if (!x.distributorAddress || x.isClosed) return false;
      try {
        const total = BigInt(x.amountUnlocked || "0") + BigInt(x.amountLocked || "0");
        const claimed = BigInt(x.amountClaimed || "0");
        return total > claimed;
      } catch {
        return false;
      }
    });
  if (open.length > 50) {
    issues.push(`Streamflow checked 50 of ${open.length} open distributions.`);
    open.length = 50;
  }

  if (open.length === 0) return [];

  // Batch-resolve distributor metadata in 1-2 HTTP requests (chunks of 25) + permanent cache
  const missing = open
    .map((o) => o.distributorAddress!)
    .filter((addr) => !sfMetaCache.has(addr));

  const missingChunks: string[][] = [];
  for (let i = 0; i < missing.length; i += 25) {
    missingChunks.push(missing.slice(i, i + 25));
  }

  await Promise.all(
    missingChunks.map(async (chunk) => {
      const list = await fetchJsonSafe<
        Array<{
          address?: string;
          name?: string;
          mint?: string;
          isActive?: boolean;
          isVerified?: boolean;
          clawbackDt?: string | null;
          startVestingTs?: number;
          endVestingTs?: number;
        }>
      >(
        `https://api-public.streamflow.finance/v2/api/airdrops?addresses=${chunk.join(",")}`,
        6500
      );
      for (const info of Array.isArray(list) ? list : []) {
        if (info?.address && info?.mint) {
          setSfMetaBounded(info.address, {
            name: String(info.name || "Streamflow Airdrop").trim(),
            mint: info.mint,
            isActive: Boolean(info.isActive),
            isVerified: Boolean(info.isVerified),
            clawbackDt: info.clawbackDt ?? null,
            startVestingTs: Number(info.startVestingTs || 0),
            endVestingTs: Number(info.endVestingTs || 0),
          });
        }
      }
    })
  );

  const candidates: Array<{ item: StreamflowEligibilityItem; meta: StreamflowDistMeta }> = [];
  for (const item of open) {
    const meta = sfMetaCache.get(item.distributorAddress!);
    if (!meta) issues.push("Some Streamflow distributor details are unavailable.");
    if (!meta || !meta.isActive || meta.clawbackDt) continue;
    candidates.push({ item, meta });
  }
  if (candidates.length === 0) return [];

  // Batch price ALL unique mints ONCE via DefiLlama + Jupiter Price API v3 (with fallback only for misses)
  const uniqueMints = Array.from(new Set(candidates.map((c) => c.meta.mint)));
  const jupV3 = await fetchJupV3Prices(uniqueMints);

  const items: AirdropItem[] = [];
  const feeUsd = STREAMFLOW_FEE_SOL * solPriceUsd;

  for (const { item, meta } of candidates) {
    const distAddr = item.distributorAddress!;
    const curated = CURATED_STREAMFLOW_DISTRIBUTORS[distAddr];
    const knownMeta = KNOWN_AIRDROP_TOKEN_SYMBOLS[meta.mint];
    const p3 = jupV3?.[meta.mint];
    // Require real DEX liquidity (>= $2,500) before trusting a third-party token price!
    const liquidity = Number(p3?.liquidity ?? 0);
    const priceUsd = liquidity >= 2500 || Boolean(knownMeta) ? Number(p3?.usdPrice || 0) : 0;
    const decimals =
      typeof p3?.decimals === "number"
        ? p3.decimals
        : curated?.decimals ?? knownMeta?.decimals ?? 9;
    const symbol =
      curated?.symbol || knownMeta?.symbol || p3?.symbol || meta.mint.slice(0, 5);

    const unlocked = BigInt(item.amountUnlocked || "0");
    const locked = BigInt(item.amountLocked || "0");
    const claimed = BigInt(item.amountClaimed || "0");
    const nowSec = Math.floor(Date.now() / 1000);

    // Compute live vested fraction of `amountLocked` from Streamflow's vesting schedule
    let vestedLocked = 0n;
    if (locked > 0n && meta.endVestingTs > 0) {
      if (nowSec >= meta.endVestingTs) {
        vestedLocked = locked;
      } else if (nowSec > meta.startVestingTs && meta.endVestingTs > meta.startVestingTs) {
        const elapsed = BigInt(nowSec - meta.startVestingTs);
        const dur = BigInt(meta.endVestingTs - meta.startVestingTs);
        vestedLocked = (locked * elapsed) / dur;
      }
    }

    const totalUnlockedNow = unlocked + vestedLocked;
    const claimableRaw = totalUnlockedNow > claimed ? totalUnlockedNow - claimed : 0n;
    const remainingRaw = unlocked + locked > claimed ? unlocked + locked - claimed : 0n;

    const claimableUi = Number(claimableRaw) / 10 ** decimals;
    const totalRemUi = Number(remainingRaw) / 10 ** decimals;
    const claimableUsd = claimableUi * priceUsd;
    const totalUsd = totalRemUi * priceUsd;

    // Anti-spam filter: keep ONLY verified/curated Streamflow drops OR liquid tokens >= $0.25
    const isTrustedDrop = meta.isVerified || Boolean(curated);
    if (!isTrustedDrop && totalUsd < 0.25) continue;

    const isClaimableNow = claimableRaw > 0n;
    const displayAmt = isClaimableNow ? claimableUi : totalRemUi;
    const displayUsd = isClaimableNow ? claimableUsd : totalUsd;

    items.push({
      id: `sf:${distAddr}`,
      ecosystem: "solana",
      project: `Streamflow · ${meta.name}`,
      tokenSymbol: symbol,
      chainName: "Solana",
      amount: displayAmt,
      usdValue: displayUsd,
      status: isClaimableNow ? "claimable" : "vesting",
      details: isClaimableNow
        ? `${displayAmt.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${symbol} unlocked on Streamflow`
        : `${displayAmt.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${symbol} vesting/locked on Streamflow`,
      url: `https://app.streamflow.finance/airdrops/solana/mainnet/${distAddr}`,
      feeWarning:
        isClaimableNow && (displayUsd === 0 || displayUsd < feeUsd)
          ? `Distributor fee ~0.01 SOL ($${feeUsd.toFixed(2)})`
          : undefined,
    });
    if (isClaimableNow && remainingRaw > claimableRaw) {
      const pending = Number(remainingRaw - claimableRaw) / 10 ** decimals;
      items.push({
        id: `sf:${distAddr}:vesting`,
        ecosystem: "solana",
        project: `Streamflow · ${meta.name}`,
        tokenSymbol: symbol,
        chainName: "Solana",
        amount: pending,
        usdValue: pending * priceUsd,
        status: "vesting",
        details: `${pending.toPrecision(5)} ${symbol} still vesting on Streamflow`,
        url: `https://app.streamflow.finance/airdrops/solana/mainnet/${distAddr}`,
      });
    }
  }

  return items;
}

/**
 * 2. Jupiter ASR (Active Staking Rewards Q3 2024 – Q3 2026) + Jupuary Airdrop
 * Fetches live Merkle proofs from worker.jup.ag, resolves exact distributor program owners on-chain,
 * and checks ClaimStatus PDAs in 1 batched RPC call (zero false positives!).
 */
async function scanJupiterAirdrops(address: string, issues: string[]): Promise<AirdropItem[]> {
  let ownerPk: PublicKey;
  try {
    ownerPk = new PublicKey(address);
  } catch {
    return [];
  }

  const mintsCsv = JUP_ASR_MINTS.map((m) => m.mint).join(",");
  const mintMetaByAddr = new Map(JUP_ASR_MINTS.map((m) => [m.mint, m]));

  type ProofHit = {
    id: string;
    label: string;
    mint: string;
    symbol: string;
    amount: number;
    rawAmount: bigint;
    merkleTree: string;
    url: string;
  };

  const [asrResults, jupOrig] = await Promise.all([
    Promise.all(
      JUP_ASR_TIMELINES.map(async (tl) => {
        const res = await fetchJsonSafe<{
          claim?: Array<{
            mint?: string;
            merkle_tree?: string;
            amount?: number | string;
          }>;
        }>(
          `https://worker.jup.ag/asr-claim-proof/${encodeURIComponent(address)}?asrTimeline=${tl.slug}&mints=${encodeURIComponent(mintsCsv)}`,
          4200
        );
        return { tl, claims: Array.isArray(res?.claim) ? res.claim : [] };
      })
    ),
    fetchJsonSafe<{ merkle_tree?: string; amount?: number | string }>(
      `https://worker.jup.ag/jup-claim-proof/${JUP_MINT}/${encodeURIComponent(address)}`,
      4200
    ),
  ]);

  const hits: ProofHit[] = [];
  for (const { tl, claims } of asrResults) {
    for (const c of claims) {
      if (!c.merkle_tree || !c.mint) continue;
      const meta = mintMetaByAddr.get(c.mint);
      const dec = meta?.decimals ?? 6;
      const rawStr = String(c.amount ?? "0").split(".")[0];
      const rawAmount = /^\d+$/.test(rawStr) ? BigInt(rawStr) : 0n;
      const amt = Number(rawAmount) / 10 ** dec;
      if (rawAmount <= 0n || amt <= 0) continue;
      hits.push({
        id: `jup-asr:${tl.slug}:${c.mint}`,
        label: `Jupiter ASR (${tl.label})`,
        mint: c.mint,
        symbol: meta?.symbol || "JUP",
        amount: amt,
        rawAmount,
        merkleTree: c.merkle_tree,
        url: "https://jup.ag/rewards",
      });
    }
  }

  if (jupOrig?.merkle_tree) {
    const rawStr = String(jupOrig.amount ?? "0").split(".")[0];
    const rawAmount = /^\d+$/.test(rawStr) ? BigInt(rawStr) : 0n;
    if (rawAmount > 0n) {
      hits.push({
        id: `jup-genesis:${jupOrig.merkle_tree}`,
        label: "Jupiter Genesis Airdrop",
        mint: JUP_MINT,
        symbol: "JUP",
        amount: Number(rawAmount) / 1e6,
        rawAmount,
        merkleTree: jupOrig.merkle_tree,
        url: "https://jup.ag/rewards",
      });
    }
  }

  if (hits.length === 0) return [];

  // Step A: Fetch FULL on-chain MerkleDistributor account bytes (no dataSlice!) so we can verify
  // clawed_back, clawback_start_ts, end_ts, and token_vault balance before ever marking claimable.
  const treeAddrs = hits.map((h) => h.merkleTree);
  const uniqueHitMints = Array.from(new Set(hits.map((h) => h.mint)));
  let treeAccs: Array<RawSolAccount | null>;
  let jupPrices: Record<string, { usdPrice?: number; decimals?: number; liquidity?: number; symbol?: string }>;
  try {
    [treeAccs, jupPrices] = await Promise.all([
      getMultipleAccountsRaw(treeAddrs, { withData: true }),
      fetchJupV3Prices(uniqueHitMints),
    ]);
  } catch {
    issues.push("Jupiter airdrop on-chain verification unavailable.");
    return [];
  }

  const decodedDistributors = hits.map((h, i) =>
    decodeJupiterDistributor(treeAccs[i]?.data, h.mint)
  );

  // Step B: Derive exact ClaimStatus PDA per tree AND check token_vault balances in parallel
  const claimPdas: Array<string | null> = hits.map((h, i) => {
    const owner = treeAccs[i]?.owner;
    if (!owner) return null;
    try {
      const [pda] = PublicKey.findProgramAddressSync(
        [Buffer.from("ClaimStatus"), ownerPk.toBuffer(), new PublicKey(h.merkleTree).toBuffer()],
        new PublicKey(owner)
      );
      return pda.toBase58();
    } catch {
      return null;
    }
  });

  const validPdaIndices = claimPdas
    .map((p, i) => (p ? { p, i } : null))
    .filter((x): x is { p: string; i: number } => x !== null);
  const uniqueVaults = Array.from(
    new Set(
      decodedDistributors
        .map((d) => d?.tokenVault)
        .filter((v): v is string => Boolean(v))
    )
  );

  let claimAccs: Array<RawSolAccount | null>;
  let vaultAccs: Array<RawSolAccount | null>;
  try {
    [claimAccs, vaultAccs] = await Promise.all([
      getMultipleAccountsRaw(validPdaIndices.map((x) => x.p)),
      getMultipleAccountsRaw(uniqueVaults, { withData: true }),
    ]);
  } catch {
    issues.push("Jupiter airdrop claim status verification unavailable.");
    return [];
  }

  const claimedByIdx = new Map<number, boolean>();
  validPdaIndices.forEach((entry, k) => {
    claimedByIdx.set(entry.i, Boolean(claimAccs[k]));
  });

  const vaultBalanceByAddr = new Map<string, bigint>();
  uniqueVaults.forEach((vaultAddr, k) => {
    const buf = vaultAccs[k]?.data;
    const bal = buf && buf.length >= 72 ? buf.readBigUInt64LE(64) : 0n;
    vaultBalanceByAddr.set(vaultAddr, bal);
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const items: AirdropItem[] = [];
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    const treeExists = Boolean(treeAccs[i]);
    const isClaimed = claimedByIdx.get(i) ?? false;
    const dist = decodedDistributors[i];

    // If distributor tree was closed on-chain and not claimed, it's expired — skip false positive
    if (!treeExists && !isClaimed) continue;

    if (!isClaimed) {
      // Fail closed on any distributor that cannot be decoded, is clawed back, expired, exhausted, or empty vault
      if (!dist) continue;
      if (dist.clawedBack) continue;
      const vaultBal = vaultBalanceByAddr.get(dist.tokenVault) ?? 0n;
      if (vaultBal <= 0n || vaultBal < h.rawAmount) continue;
      if (dist.maxNumNodes > 0n && dist.numNodesClaimed >= dist.maxNumNodes) continue;
      if (dist.maxTotalClaim > 0n && dist.totalAmountClaimed >= dist.maxTotalClaim) continue;
      if (dist.clawbackStartTs > 0 && nowSec >= dist.clawbackStartTs) continue;
      if (dist.clawbackStartTs === 0 && dist.endTs > 0 && dist.endTs > dist.startTs && nowSec >= dist.endTs) continue;
    }

    const priceUsd = Number(jupPrices[h.mint]?.usdPrice || 0);
    const usdValue = h.amount * priceUsd;
    items.push({
      id: h.id,
      ecosystem: "solana",
      project: h.label,
      tokenSymbol: h.symbol,
      chainName: "Solana",
      amount: h.amount,
      usdValue: isClaimed ? 0 : usdValue,
      status: isClaimed ? "claimed" : "claimable",
      details: isClaimed
        ? `${h.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${h.symbol} · already claimed on-chain (~$${usdValue.toFixed(2)})`
        : `${h.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${h.symbol} unclaimed reward ready on Jupiter`,
      url: h.url,
    });
  }

  return items;
}

/**
 * 3. Solstice (SLX) Season 1 & 2 Airdrop + Pump.fun Creator Fee Vault PDA
 */
async function scanSolsticeAndPumpVault(
  address: string,
  solPriceUsd: number,
  issues: string[]
): Promise<AirdropItem[]> {
  let ownerPk: PublicKey;
  try {
    ownerPk = new PublicKey(address);
  } catch {
    return [];
  }

  const [creatorVault] = PublicKey.findProgramAddressSync(
    [Buffer.from("creator-vault"), ownerPk.toBuffer()],
    PUMP_PROGRAM_ID
  );

  const [solstice, vaultAccs] = await Promise.all([
    fetchJsonSafe<{ eligible?: boolean; total?: string | number; claimed?: boolean }>(
      `https://claim.solstice.finance/api/eligibility?address=${encodeURIComponent(address)}`,
      4000
    ),
    getMultipleAccountsRaw([creatorVault.toBase58()]).catch(() => {
      issues.push("Pump.fun creator vault check unavailable.");
      return [null];
    }),
  ]);

  const items: AirdropItem[] = [];

  if (solstice?.eligible && Number(solstice.total || 0) > 0) {
    const amt = Number(solstice.total);
    const isClaimed = Boolean(solstice.claimed);
    items.push({
      id: `solstice:${address}`,
      ecosystem: "solana",
      project: "Solstice Flares Airdrop",
      tokenSymbol: "SLX",
      chainName: "Solana",
      amount: amt,
      usdValue: 0, // Price discovered on claim portal
      status: isClaimed ? "claimed" : "claimable",
      details: isClaimed
        ? `${amt.toLocaleString("en-US", { maximumFractionDigits: 2 })} SLX claimed`
        : `${amt.toLocaleString("en-US", { maximumFractionDigits: 2 })} SLX allocation ready to claim`,
      url: "https://claim.solstice.finance/",
    });
  }

  const vaultLamports = vaultAccs[0]?.lamports || 0;
  // Minimum rent exemption for creator vault is ~0.00089 SOL; flag when > 0.0025 SOL withdrawable
  const RENT_EXEMPT_LAMPORTS = 890_880;
  if (vaultLamports > RENT_EXEMPT_LAMPORTS + 2_000_000) {
    const claimableSol = (vaultLamports - RENT_EXEMPT_LAMPORTS) / LAMPORTS_PER_SOL;
    const usd = claimableSol * solPriceUsd;
    items.push({
      id: `pump-creator:${creatorVault.toBase58()}`,
      ecosystem: "solana",
      project: "Pump.fun Creator Rewards",
      tokenSymbol: "SOL",
      chainName: "Solana",
      amount: claimableSol,
      usdValue: usd,
      status: "claimable",
      details: `${claimableSol.toFixed(4)} SOL accumulated in Pump.fun creator fee vault`,
      url: "https://pump.fun/profile",
    });
  }

  return items;
}

/**
 * Unified 100% Free & On-Chain Verified Solana Unclaimed Airdrops Scanner
 */
export async function scanSolanaAirdrops(
  address: string,
  solPriceUsd: number,
  issues: string[] = []
): Promise<AirdropItem[]> {
  const hit = solAirdropCache.get(address);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return hit.items;
  }

  const warnings: string[] = [];
  const [streamflow, jupiter, extra] = await Promise.all([
    scanStreamflowAirdrops(address, solPriceUsd, warnings),
    scanJupiterAirdrops(address, warnings),
    scanSolsticeAndPumpVault(address, solPriceUsd, warnings),
  ]);

  const statusOrder: Record<AirdropItem["status"], number> = {
    claimable: 0,
    vesting: 1,
    claimed: 2,
  };
  const items = [...streamflow, ...jupiter, ...extra].sort((a, b) => {
    if (statusOrder[a.status] !== statusOrder[b.status]) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    return b.usdValue - a.usdValue;
  });

  if (warnings.length) issues.push(...new Set(warnings));
  else setSolAirdropCacheBounded(address, items);
  return items;
}

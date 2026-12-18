import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FEE_CONFIG, isTreasuryConfigured } from "@/config/fees";

export const PRO_COOKIE_NAME = "dz_pro_session";

export const PRO_PLAN = {
  priceUsd: 3,
  priceUsdcUnits: 3_000_000n, // 3.00 USDC (6 decimals)
  minUsdcAcceptUnits: 2_950_000n,
  maxUsdcAcceptUnits: 3_150_000n, // reject unrelated whale transfers on public treasury explorer
  maxPaymentAgeSec: 1800, // tx must be confirmed within last 30 minutes (blocks old tx replay!)
  priceSol: 0.055,
  minSolLamports: 50_000_000, // 0.050 SOL tolerance for price drift
  maxSolLamports: 70_000_000,
  credits: 50,
  durationDays: 30,
  freeMaxWallets: Math.max(1, Number(process.env.MAX_FREE_SCAN_ADDRESSES || "5") || 5),
  proMaxWallets: Math.max(10, Number(process.env.MAX_PRO_SCAN_ADDRESSES || "50") || 50),
};

export const PAYMENT_RAILS = {
  base_usdc: {
    id: "base_usdc" as const,
    label: "USDC on Base",
    chainId: 8453,
    rpc: "https://base-rpc.publicnode.com",
    usdcContract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    displayAmount: "3 USDC",
  },
  arb_usdc: {
    id: "arb_usdc" as const,
    label: "USDC on Arbitrum",
    chainId: 42161,
    rpc: "https://arbitrum-one-rpc.publicnode.com",
    usdcContract: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    displayAmount: "3 USDC",
  },
  solana_usdc: {
    id: "solana_usdc" as const,
    label: "USDC on Solana",
    rpc: "https://api.mainnet-beta.solana.com",
    usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    displayAmount: "3 USDC",
  },
  solana_sol: {
    id: "solana_sol" as const,
    label: "SOL on Solana",
    rpc: "https://api.mainnet-beta.solana.com",
    displayAmount: "0.055 SOL",
  },
};

export type PaymentRailId = keyof typeof PAYMENT_RAILS;

export interface ProPassRecord {
  passId: string;
  rail: PaymentRailId | "local_sandbox";
  txHash: string;
  creditsRemaining: number;
  creditsTotal: number;
  maxWallets: number;
  createdAt: string;
  expiresAt: string;
}

interface LocalStoreData {
  passes: Record<string, ProPassRecord>;
  usedTx: Record<string, string>;
}

const STORE_PATH = path.join(process.cwd(), ".dustzero-pro-store.json");
const ERC20_TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");
const inFlightTxClaims = new Set<string>();

function getSigningSecret(): string {
  const configured =
    process.env.PRO_PASS_SECRET?.trim() || process.env.ALCHEMY_API_KEY?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production" && process.env.DUSTZERO_LOCAL_MODE !== "1") {
    return EPHEMERAL_FALLBACK_SECRET;
  }
  return "unbury-local-dev-signing-secret";
}

export function signPassToken(passId: string): string {
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(passId)
    .digest("base64url");
  return `${passId}.${sig}`;
}

export function verifyPassToken(token: string | undefined | null): string | null {
  if (!token || typeof token !== "string") return null;
  const trimmed = token.trim();
  const dot = trimmed.indexOf(".");
  if (dot <= 0) return null;
  const passId = trimmed.slice(0, dot);
  const sig = trimmed.slice(dot + 1);
  const expected = crypto
    .createHmac("sha256", getSigningSecret())
    .update(passId)
    .digest("base64url");
  if (sig.length !== expected.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    return passId;
  } catch {
    return null;
  }
}

// --- Storage Abstraction (Upstash Redis / Vercel KV REST on Vercel OR local JSON store) ---

function resolveRedisConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").trim();
  const token = (
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    ""
  ).trim();
  return url && token ? { url, token } : null;
}

function hasUpstash(): boolean {
  return Boolean(resolveRedisConfig());
}

async function upstashCmd<T = unknown>(args: Array<string | number>): Promise<T | null> {
  const cfg = resolveRedisConfig();
  if (!cfg) return null;
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${cfg.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
    cache: "no-store",
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { result?: T };
  return j.result ?? null;
}

function readLocalStore(): LocalStoreData {
  try {
    if (!fs.existsSync(STORE_PATH)) return { passes: {}, usedTx: {} };
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, "utf8")) as Partial<LocalStoreData>;
    return {
      passes: parsed.passes || {},
      usedTx: parsed.usedTx || {},
    };
  } catch {
    return { passes: {}, usedTx: {} };
  }
}

function writeLocalStore(data: LocalStoreData): void {
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), { mode: 0o600 });
  } catch {
    // ignore read-only fs
  }
}

export async function getProPass(passId: string): Promise<ProPassRecord | null> {
  if (!passId) return null;
  let rec: ProPassRecord | null = null;
  if (hasUpstash()) {
    const raw = await upstashCmd<string>(["GET", `dz:pass:${passId}`]);
    if (raw) {
      try {
        rec = JSON.parse(raw) as ProPassRecord;
      } catch {
        rec = null;
      }
    }
  } else {
    rec = readLocalStore().passes[passId] || null;
  }
  if (!rec) return null;
  if (Date.now() > Date.parse(rec.expiresAt)) return null;
  return rec;
}

export async function saveProPass(rec: ProPassRecord): Promise<void> {
  if (hasUpstash()) {
    const ttlSec = Math.max(60, Math.floor((Date.parse(rec.expiresAt) - Date.now()) / 1000));
    await upstashCmd(["SET", `dz:pass:${rec.passId}`, JSON.stringify(rec), "EX", ttlSec]);
    await upstashCmd(["SET", `dz:tx:${rec.txHash.toLowerCase()}`, rec.passId, "EX", ttlSec * 2]);
  } else {
    const store = readLocalStore();
    store.passes[rec.passId] = rec;
    store.usedTx[rec.txHash.toLowerCase()] = rec.passId;
    writeLocalStore(store);
  }
}

export async function claimTxHashAtomically(txHash: string, passId: string): Promise<boolean> {
  const key = txHash.toLowerCase();
  if (inFlightTxClaims.has(key)) return false;
  inFlightTxClaims.add(key);
  try {
    if (hasUpstash()) {
      const ttlSec = PRO_PLAN.durationDays * 86_400 * 2;
      const res = await upstashCmd<string | null>([
        "SET",
        `dz:tx:${key}`,
        passId,
        "EX",
        ttlSec,
        "NX",
      ]);
      return res === "OK";
    }
    const store = readLocalStore();
    if (store.usedTx[key]) return false;
    store.usedTx[key] = passId;
    writeLocalStore(store);
    return true;
  } finally {
    inFlightTxClaims.delete(key);
  }
}

export async function isTxAlreadyUsed(txHash: string): Promise<boolean> {
  const key = txHash.toLowerCase();
  if (inFlightTxClaims.has(key)) return true;
  if (hasUpstash()) {
    const existing = await upstashCmd<string>(["GET", `dz:tx:${key}`]);
    return Boolean(existing);
  }
  return Boolean(readLocalStore().usedTx[key]);
}

export async function consumeProCredits(
  passId: string,
  amount: number
): Promise<ProPassRecord | null> {
  const rec = await getProPass(passId);
  if (!rec || rec.creditsRemaining <= 0) return null;
  const updated: ProPassRecord = {
    ...rec,
    creditsRemaining: Math.max(0, rec.creditsRemaining - Math.max(1, amount)),
  };
  await saveProPass(updated);
  return updated;
}

export async function resolveActiveProPass(
  cookieToken?: string | null,
  headerToken?: string | null
): Promise<ProPassRecord | null> {
  const passId = verifyPassToken(headerToken) || verifyPassToken(cookieToken);
  if (!passId) return null;
  return getProPass(passId);
}

/**
 * Verifies a real on-chain USDC (Base/Arbitrum) or SOL (Solana) Pro Pass payment
 * directly via free publicnode RPCs — zero Stripe, zero KYC, zero manual approval!
 */
export async function verifyProPaymentOnChain(params: {
  rail: PaymentRailId;
  txHash: string;
}): Promise<{ ok: boolean; error?: string }> {
  const { rail, txHash } = params;
  const cleanHash = txHash.trim();

  if (await isTxAlreadyUsed(cleanHash)) {
    return { ok: false, error: "This transaction has already been used to activate a Pro Pass." };
  }

  if (rail === "base_usdc" || rail === "arb_usdc") {
    if (!/^0x[a-fA-F0-9]{64}$/.test(cleanHash)) {
      return { ok: false, error: "Invalid EVM transaction hash." };
    }
    if (!isTreasuryConfigured("evm")) {
      return { ok: false, error: "EVM treasury address is not configured on this server." };
    }
    const cfg = PAYMENT_RAILS[rail];
    const treasury = FEE_CONFIG.treasury.evm.toLowerCase();

    const res = await fetch(cfg.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_getTransactionReceipt",
        params: [cleanHash],
      }),
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });
    const j = (await res.json()) as {
      result?: {
        status?: string;
        blockNumber?: string;
        logs?: Array<{ address?: string; topics?: string[]; data?: string }>;
      } | null;
    };
    const receipt = j?.result;
    if (!receipt) {
      return { ok: false, error: "Transaction not confirmed yet — wait 3 seconds and retry." };
    }
    if (receipt.status !== "0x1") {
      return { ok: false, error: "Transaction reverted on-chain." };
    }

    // Verify block freshness (must be confirmed within last 30 min — blocks scraping old txHashes from explorers!)
    if (receipt.blockNumber) {
      const blkRes = await fetch(cfg.rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "eth_getBlockByNumber",
          params: [receipt.blockNumber, false],
        }),
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      const blkJson = (await blkRes.json().catch(() => null)) as {
        result?: { timestamp?: string } | null;
      } | null;
      const blockTs = blkJson?.result?.timestamp ? Number(BigInt(blkJson.result.timestamp)) : 0;
      const nowSec = Math.floor(Date.now() / 1000);
      if (!blockTs || nowSec - blockTs > PRO_PLAN.maxPaymentAgeSec) {
        return {
          ok: false,
          error: "Payment transaction is older than 30 minutes and cannot activate a new Pass.",
        };
      }
    }

    const expectedToTopic = `0x${treasury.slice(2).padStart(64, "0")}`;
    let totalReceived = 0n;
    for (const log of receipt.logs || []) {
      if ((log.address || "").toLowerCase() !== cfg.usdcContract.toLowerCase()) continue;
      if ((log.topics?.[0] || "").toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;
      if ((log.topics?.[2] || "").toLowerCase() !== expectedToTopic) continue;
      if (log.data && /^0x[0-9a-fA-F]+$/.test(log.data)) {
        totalReceived += BigInt(log.data);
      }
    }

    if (totalReceived < PRO_PLAN.minUsdcAcceptUnits || totalReceived > PRO_PLAN.maxUsdcAcceptUnits) {
      return {
        ok: false,
        error: `Transfer to treasury must match ${cfg.displayAmount} on ${cfg.label}.`,
      };
    }
    return { ok: true };
  }

  if (rail === "solana_usdc") {
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(cleanHash)) {
      return { ok: false, error: "Invalid Solana transaction signature." };
    }
    if (!isTreasuryConfigured("solana")) {
      return { ok: false, error: "Solana treasury address is not configured on this server." };
    }
    const treasury = FEE_CONFIG.treasury.solana;
    const usdcMint = PAYMENT_RAILS.solana_usdc.usdcMint;
    const res = await fetch(PAYMENT_RAILS.solana_usdc.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: [cleanHash, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }],
      }),
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });
    const j = (await res.json()) as {
      result?: {
        blockTime?: number | null;
        meta?: {
          err?: unknown;
          preTokenBalances?: Array<{
            owner?: string;
            mint?: string;
            uiTokenAmount?: { amount?: string };
          }>;
          postTokenBalances?: Array<{
            owner?: string;
            mint?: string;
            uiTokenAmount?: { amount?: string };
          }>;
        };
      } | null;
    };
    const tx = j?.result;
    if (!tx) {
      return { ok: false, error: "Solana transaction not confirmed yet — retry in 3 seconds." };
    }
    if (tx.meta?.err) {
      return { ok: false, error: "Solana transaction failed on-chain." };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (!tx.blockTime || nowSec - tx.blockTime > PRO_PLAN.maxPaymentAgeSec) {
      return {
        ok: false,
        error: "Solana payment transaction is older than 30 minutes and cannot activate a new Pass.",
      };
    }
    const sumForTreasury = (
      arr?: Array<{ owner?: string; mint?: string; uiTokenAmount?: { amount?: string } }>
    ): bigint => {
      let total = 0n;
      for (const b of arr || []) {
        if (b.owner === treasury && b.mint === usdcMint && b.uiTokenAmount?.amount) {
          total += BigInt(b.uiTokenAmount.amount);
        }
      }
      return total;
    };
    const delta = sumForTreasury(tx.meta?.postTokenBalances) - sumForTreasury(tx.meta?.preTokenBalances);
    if (delta < PRO_PLAN.minUsdcAcceptUnits || delta > PRO_PLAN.maxUsdcAcceptUnits) {
      return {
        ok: false,
        error: `Transfer to Solana treasury must match ${PAYMENT_RAILS.solana_usdc.displayAmount}.`,
      };
    }
    return { ok: true };
  }

  if (rail === "solana_sol") {
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(cleanHash)) {
      return { ok: false, error: "Invalid Solana transaction signature." };
    }
    if (!isTreasuryConfigured("solana")) {
      return { ok: false, error: "Solana treasury address is not configured on this server." };
    }
    const treasury = FEE_CONFIG.treasury.solana;
    const res = await fetch(PAYMENT_RAILS.solana_sol.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: [cleanHash, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }],
      }),
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });
    const j = (await res.json()) as {
      result?: {
        blockTime?: number | null;
        meta?: { err?: unknown; preBalances?: number[]; postBalances?: number[] };
        transaction?: { message?: { accountKeys?: Array<string | { pubkey: string }> } };
      } | null;
    };
    const tx = j?.result;
    if (!tx) {
      return { ok: false, error: "Solana transaction not confirmed yet — retry in 3 seconds." };
    }
    if (tx.meta?.err) {
      return { ok: false, error: "Solana transaction failed on-chain." };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (!tx.blockTime || nowSec - tx.blockTime > PRO_PLAN.maxPaymentAgeSec) {
      return {
        ok: false,
        error: "Solana payment transaction is older than 30 minutes and cannot activate a new Pass.",
      };
    }
    const keys = (tx.transaction?.message?.accountKeys || []).map((k) =>
      typeof k === "string" ? k : k.pubkey
    );
    const idx = keys.indexOf(treasury);
    if (idx === -1) {
      return { ok: false, error: "Transaction does not pay the Unbury Solana treasury." };
    }
    const delta = (tx.meta?.postBalances?.[idx] || 0) - (tx.meta?.preBalances?.[idx] || 0);
    if (delta < PRO_PLAN.minSolLamports || delta > PRO_PLAN.maxSolLamports) {
      return { ok: false, error: `Transferred SOL must match the ${PRO_PLAN.priceSol} SOL Deep Research pass amount.` };
    }
    return { ok: true };
  }

  return { ok: false, error: "Unsupported payment rail." };
}

export function createPassRecord(
  rail: PaymentRailId | "local_sandbox",
  txHash: string
): ProPassRecord {
  const now = Date.now();
  const expires = now + PRO_PLAN.durationDays * 86_400_000;
  return {
    passId: `dzpro_${crypto.randomBytes(12).toString("hex")}`,
    rail,
    txHash,
    creditsRemaining: PRO_PLAN.credits,
    creditsTotal: PRO_PLAN.credits,
    maxWallets: PRO_PLAN.proMaxWallets,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(expires).toISOString(),
  };
}

export function isSandboxProAllowed(): boolean {
  return (
    process.env.DUSTZERO_LOCAL_MODE === "1" ||
    (!isTreasuryConfigured("evm") && !isTreasuryConfigured("solana"))
  );
}

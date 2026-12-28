import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SOLANA_CONSTANTS, resolveArchiveSolanaRpc } from "@/config/chains";
import { FEE_CONFIG, hasTreasuryAddress } from "@/config/fees";
import { hasLiveSolPrice, getCorePrices } from "@/lib/prices";
import { hasUpstash, upstashCmd, upstashPipeline } from "@/lib/redis";

export const PRO_COOKIE_NAME = "dz_pro_session";

const FALLBACK_SOL_USD = 61;

export const PRO_PLAN = {
  priceUsd: 3,
  priceUsdcUnits: 3_000_000n, // 3.00 USDC (6 decimals)
  minUsdcAcceptUnits: 2_950_000n,
  maxUsdcAcceptUnits: 3_150_000n, // reject unrelated whale transfers on public treasury explorer
  maxPaymentAgeSec: 86_400, // 24-hour tx recovery window (1-tx-per-pass replay protection enforced atomically)
  priceSol: Math.ceil((3 / FALLBACK_SOL_USD) * 1e6) / 1e6, // fallback display only; live verification uses current SOL spot price
  credits: 50,
  durationDays: 30,
  freeMaxWallets: Math.max(1, Number(process.env.MAX_FREE_SCAN_ADDRESSES || "5") || 5),
  proMaxWallets: Math.max(10, Number(process.env.MAX_PRO_SCAN_ADDRESSES || "50") || 50),
};

const EVM_PAYMENT_RPCS: Record<"base_usdc" | "arb_usdc", readonly string[]> = {
  base_usdc: [
    "https://base-rpc.publicnode.com",
    "https://mainnet.base.org",
    "https://base.drpc.org",
  ],
  arb_usdc: [
    "https://arbitrum-one-rpc.publicnode.com",
    "https://arb1.arbitrum.io/rpc",
    "https://arbitrum.drpc.org",
  ],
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
    rpc: "https://solana-rpc.publicnode.com",
    usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    displayAmount: "3 USDC",
  },
  solana_sol: {
    id: "solana_sol" as const,
    label: "SOL on Solana",
    rpc: "https://solana-rpc.publicnode.com",
    displayAmount: "3 USD in SOL",
  },
};

export type PaymentRailId = keyof typeof PAYMENT_RAILS;

export interface ProPassRecord {
  activationDigest?: string;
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
  scans?: Record<string, number>;
}

const STORE_PATH = path.join(process.cwd(), ".dustzero-pro-store.json");
const ERC20_TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");
const SOL_QUOTE_TTL_MS = 15 * 60_000;
const SOL_QUOTE_REDIS_KEY = "dz:sol:quotes";
const MAX_LOCAL_SOL_QUOTES = 128;
const PAID_SCAN_RESULT_TTL_SEC = 15 * 60;
const MAX_PAID_SCAN_RESULT_BYTES = 400 * 1024;
const MAX_LOCAL_PAID_SCAN_RESULTS = 64;

const recentSolQuotes = new Map<string, number>();
const paidScanResultCache = new Map<string, { raw: string; expiresAt: number }>();

export function canRenewOrPurchasePass(
  pass: Pick<ProPassRecord, "creditsRemaining"> | null | undefined,
): boolean {
  return !pass || pass.creditsRemaining <= 0;
}

function normalizeWalletKey(addr: string): string {
  const trimmed = addr.trim();
  return /^0x[a-fA-F0-9]{40}$/.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

function paidScanResultKey(passId: string, job: string, addr: string): string {
  return (
    "dz:scanres:" +
    crypto
      .createHash("sha256")
      .update(JSON.stringify([passId, job, normalizeWalletKey(addr)]))
      .digest("hex")
  );
}

/**
 * Records a recently displayed live SOL quote for 15 minutes so a customer who pays the
 * exact displayed SOL amount during checkout is never falsely rejected if spot price ticks.
 */
export async function recordIssuedSolQuote(priceSol: number): Promise<void> {
  if (!Number.isFinite(priceSol) || priceSol <= 0) return;
  const normalized = (Math.round(priceSol * 1e6) / 1e6).toFixed(6);
  const now = Date.now();
  const expiresAt = now + SOL_QUOTE_TTL_MS;

  for (const [k, exp] of recentSolQuotes.entries()) {
    if (exp <= now) recentSolQuotes.delete(k);
  }
  if (recentSolQuotes.has(normalized)) recentSolQuotes.delete(normalized);
  while (recentSolQuotes.size >= MAX_LOCAL_SOL_QUOTES) {
    const oldest = recentSolQuotes.keys().next().value;
    if (oldest === undefined) break;
    recentSolQuotes.delete(oldest);
  }
  recentSolQuotes.set(normalized, expiresAt);

  if (hasUpstash()) {
    await upstashPipeline([
      ["ZADD", SOL_QUOTE_REDIS_KEY, expiresAt, normalized],
      ["ZREMRANGEBYSCORE", SOL_QUOTE_REDIS_KEY, "-inf", now],
      ["EXPIRE", SOL_QUOTE_REDIS_KEY, Math.ceil(SOL_QUOTE_TTL_MS / 1000) + 60],
    ]).catch(() => null);
  }
}

export async function isWithinRecentSolQuotes(
  paidSol: number,
  livePriceSol: number,
): Promise<boolean> {
  if (!Number.isFinite(paidSol) || paidSol <= 0) return false;
  if (
    Number.isFinite(livePriceSol) &&
    livePriceSol > 0 &&
    paidSol >= livePriceSol * 0.95 &&
    paidSol <= livePriceSol * 1.05
  ) {
    return true;
  }

  const now = Date.now();
  for (const [quoteStr, exp] of recentSolQuotes.entries()) {
    if (exp <= now) {
      recentSolQuotes.delete(quoteStr);
      continue;
    }
    const q = Number(quoteStr);
    if (Number.isFinite(q) && q > 0 && paidSol >= q * 0.98 && paidSol <= q * 1.05) {
      return true;
    }
  }

  if (hasUpstash()) {
    const quotes = await upstashCmd<string[]>(["ZRANGEBYSCORE", SOL_QUOTE_REDIS_KEY, now, "+inf"]);
    if (Array.isArray(quotes)) {
      for (const quoteStr of quotes) {
        const q = Number(quoteStr);
        if (Number.isFinite(q) && q > 0 && paidSol >= q * 0.98 && paidSol <= q * 1.05) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Caches a completed paid archive wallet scan for 15 minutes (capped <= 400 KB) so an
 * interrupted scan retry with the same `x-scan-id` delivers the paid result cleanly
 * without re-querying archive RPCs or double-charging credits.
 */
export async function storePaidScanResult(
  passId: string,
  job: string,
  addr: string,
  payload: unknown,
): Promise<boolean> {
  if (!passId || !job || !addr) return false;
  let raw: string;
  try {
    raw = JSON.stringify(payload);
  } catch {
    return false;
  }
  if (!raw || Buffer.byteLength(raw, "utf8") > MAX_PAID_SCAN_RESULT_BYTES) {
    return false;
  }

  const key = paidScanResultKey(passId, job, addr);
  if (hasUpstash()) {
    const res = await upstashCmd<string>(["SET", key, raw, "EX", PAID_SCAN_RESULT_TTL_SEC]);
    return res === "OK";
  }

  const now = Date.now();
  for (const [k, entry] of paidScanResultCache.entries()) {
    if (entry.expiresAt <= now) paidScanResultCache.delete(k);
  }
  if (paidScanResultCache.has(key)) paidScanResultCache.delete(key);
  while (paidScanResultCache.size >= MAX_LOCAL_PAID_SCAN_RESULTS) {
    const oldest = paidScanResultCache.keys().next().value;
    if (oldest === undefined) break;
    paidScanResultCache.delete(oldest);
  }
  paidScanResultCache.set(key, { raw, expiresAt: now + PAID_SCAN_RESULT_TTL_SEC * 1000 });
  return true;
}

export async function getPaidScanResult<T>(
  passId: string,
  job: string,
  addr: string,
): Promise<T | null> {
  if (!passId || !job || !addr) return null;
  const key = paidScanResultKey(passId, job, addr);
  let raw: string | null = null;
  if (hasUpstash()) {
    const hit = await upstashCmd<string>(["GET", key]);
    raw = typeof hit === "string" ? hit : null;
  } else {
    const entry = paidScanResultCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      paidScanResultCache.delete(key);
      return null;
    }
    raw = entry.raw;
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
export async function canAcceptPayments(): Promise<boolean> {
  // Serverless filesystems and ephemeral signing keys cannot preserve a purchase.
  if (
    process.env.NODE_ENV === "production" &&
    process.env.DUSTZERO_LOCAL_MODE !== "1" &&
    (!hasUpstash() || !process.env.PRO_PASS_SECRET?.trim())
  )
    return false;
  return !hasUpstash() || (await upstashCmd<string>(["PING"])) === "PONG";
}

function getSigningSecret(): string {
  const configured = process.env.PRO_PASS_SECRET?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production" && process.env.DUSTZERO_LOCAL_MODE !== "1") {
    throw new Error("PRO_PASS_SECRET is required in production.");
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

export function signPassToken(passId: string): string {
  const sig = crypto.createHmac("sha256", getSigningSecret()).update(passId).digest("base64url");
  return `${passId}.${sig}`;
}

export function verifyPassToken(token: string | undefined | null): string | null {
  if (!token || typeof token !== "string") return null;
  if (
    process.env.NODE_ENV === "production" &&
    process.env.DUSTZERO_LOCAL_MODE !== "1" &&
    !process.env.PRO_PASS_SECRET?.trim()
  ) {
    return null;
  }
  const trimmed = token.trim();
  const dot = trimmed.indexOf(".");
  if (dot <= 0) return null;
  const passId = trimmed.slice(0, dot);
  const sig = trimmed.slice(dot + 1);
  const expected = crypto.createHmac("sha256", getSigningSecret()).update(passId).digest("base64url");
  if (sig.length !== expected.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    return passId;
  } catch {
    return null;
  }
}

export async function getDynamicSolPassPrice(): Promise<{
  solAmount: number;
  minLamports: number;
  maxLamports: number;
}> {
  const prices = await getCorePrices().catch(() => ({ solana: FALLBACK_SOL_USD }));
  const rawSolUsd = Number(prices.solana);
  const solUsd = Number.isFinite(rawSolUsd) && rawSolUsd > 0 ? rawSolUsd : FALLBACK_SOL_USD;
  const exactSol = PRO_PLAN.priceUsd / solUsd;
  const roundedSol = Math.ceil(exactSol * 1e6) / 1e6;
  const minLamports = Math.floor(roundedSol * 0.95 * 1e9);
  const maxLamports = Math.ceil(roundedSol * 1.05 * 1e9);
  return { solAmount: roundedSol, minLamports, maxLamports };
}

function readLocalStore(): LocalStoreData {
  try {
    if (!fs.existsSync(STORE_PATH)) return { passes: {}, usedTx: {} };
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, "utf8")) as Partial<LocalStoreData>;
    return {
      passes: parsed.passes || {},
      usedTx: parsed.usedTx || {},
      scans: parsed.scans || {},
    };
  } catch {
    return { passes: {}, usedTx: {} };
  }
}

function writeLocalStore(data: LocalStoreData): void {
  const tmp = STORE_PATH + ".tmp-" + crypto.randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, STORE_PATH);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

export async function getProPass(passId: string): Promise<ProPassRecord | null> {
  if (!passId) return null;
  let rec: ProPassRecord | null = null;
  if (hasUpstash()) {
    const [raw, atomicCredits] = await Promise.all([
      upstashCmd<string>(["GET", `dz:pass:${passId}`]),
      upstashCmd<string | number>(["GET", `dz:credits:${passId}`]),
    ]);
    if (raw) {
      try {
        rec = JSON.parse(raw) as ProPassRecord;
      } catch {
        rec = null;
      }
    }
    if (rec && atomicCredits == null) return null;
    if (rec && atomicCredits !== null && atomicCredits !== undefined) {
      const parsedCredits = Number(atomicCredits);
      if (Number.isFinite(parsedCredits)) {
        rec = { ...rec, creditsRemaining: Math.max(0, Math.floor(parsedCredits)) };
      }
    }
  } else {
    rec = readLocalStore().passes[passId] || null;
  }
  if (!rec) return null;
  if (Date.now() > Date.parse(rec.expiresAt)) return null;
  return rec;
}

// Claim the payment, create the pass and initialise credits in a single transaction.
const issueScript = `
if redis.call('EXISTS',KEYS[1]) == 1 then return 0 end
redis.call('SET',KEYS[2],ARGV[2],'EX',ARGV[4])
redis.call('SET',KEYS[3],ARGV[3],'EX',ARGV[4])
redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[4]*2)
return 1`;

export async function issuePass(rec: ProPassRecord): Promise<boolean> {
  const key = rec.txHash.toLowerCase();
  if (hasUpstash()) {
    const ttl = Math.max(60, Math.ceil((Date.parse(rec.expiresAt) - Date.now()) / 1000));
    const ok = await upstashCmd<number>([
      "EVAL",
      issueScript,
      3,
      `dz:tx:${key}`,
      `dz:pass:${rec.passId}`,
      `dz:credits:${rec.passId}`,
      rec.passId,
      JSON.stringify(rec),
      rec.creditsRemaining,
      ttl,
    ]);
    if (ok === null) throw new Error("Pass store unavailable");
    return ok === 1;
  }
  const store = readLocalStore();
  if (store.usedTx[key]) return false;
  store.passes[rec.passId] = rec;
  store.usedTx[key] = rec.passId;
  writeLocalStore(store);
  return true;
}

export function activationDigest(attempt: unknown) {
  if (typeof attempt !== "string" || !/^[a-f0-9-]{36}$/i.test(attempt)) return undefined;
  return crypto.createHash("sha256").update(attempt).digest("hex");
}

// A dropped HTTP response can be retried by the same tab without exposing a pass
// to someone who only knows the public payment transaction.
export async function recoverActivation(rail: PaymentRailId, txHash: string, attempt: unknown) {
  const digest = activationDigest(attempt);
  if (!digest) return null;
  const key = txHash.toLowerCase();
  const id = hasUpstash()
    ? await upstashCmd<string>(["GET", `dz:tx:${key}`])
    : readLocalStore().usedTx[key];
  if (!id) return null;
  const rec = await getProPass(id);
  return rec?.activationDigest === digest && rec.rail === rail && rec.txHash === txHash ? rec : null;
}

export async function isTxAlreadyUsed(txHash: string): Promise<boolean> {
  const key = txHash.toLowerCase();
  if (hasUpstash()) {
    const existing = await upstashCmd<string>(["GET", `dz:tx:${key}`]);
    return Boolean(existing);
  }
  return Boolean(readLocalStore().usedTx[key]);
}

// Settle only completed addresses. A retried wave shares its id for 24h. Neither a
// crashed worker nor an abandoned stream leaves an outstanding credit reservation.
const settleScript = `
local balance = tonumber(redis.call('GET',KEYS[1]))
if not balance then return -2 end
local fresh = {}
for i=2,#KEYS do
  if redis.call('EXISTS',KEYS[i]) == 0 then table.insert(fresh,KEYS[i]) end
end
if balance < #fresh then return -1 end
if #fresh > 0 then
  redis.call('SET',KEYS[1],balance-#fresh,'EX',ARGV[1])
  for _,k in ipairs(fresh) do redis.call('SET',k,1,'EX',86400) end
end
return #fresh`;

function receiptKey(passId: string, job: string, wallet: string) {
  return (
    "dz:scan:" +
    crypto
      .createHash("sha256")
      .update(JSON.stringify([passId, job, wallet]))
      .digest("hex")
  );
}

function receiptKeys(passId: string, job: string, wallets: string[]) {
  return [...new Set(wallets)].map((wallet) => receiptKey(passId, job, wallet));
}

export async function getSettledWallets(
  passId: string,
  job: string,
  wallets: string[],
): Promise<Set<string>> {
  const unique = [...new Set(wallets)];
  const settled = new Set<string>();
  if (!unique.length) return settled;
  const keys = unique.map((wallet) => receiptKey(passId, job, wallet));
  if (hasUpstash()) {
    const paid = await upstashCmd<Array<string | null>>(["MGET", ...keys]);
    if (!paid) return settled;
    unique.forEach((wallet, idx) => {
      if (paid[idx]) settled.add(wallet);
    });
    return settled;
  }
  const receipts = readLocalStore().scans || {};
  const now = Date.now();
  unique.forEach((wallet, idx) => {
    if (receipts[keys[idx]] > now) settled.add(wallet);
  });
  return settled;
}

export async function unpaidCount(passId: string, job: string, wallets: string[]) {
  const unique = [...new Set(wallets)];
  if (!unique.length) return 0;
  const settled = await getSettledWallets(passId, job, unique);
  return unique.length - settled.size;
}

export async function settleCompleted(passId: string, job: string, wallets: string[]): Promise<number> {
  if (!wallets.length) return 0;
  const rec = await getProPass(passId);
  if (!rec) throw new Error("Pass no longer available. Restore it before retrying.");
  const keys = receiptKeys(passId, job, wallets);
  if (hasUpstash()) {
    const ttl = Math.max(60, Math.ceil((Date.parse(rec.expiresAt) - Date.now()) / 1000));
    const count = await upstashCmd<number>([
      "EVAL",
      settleScript,
      keys.length + 1,
      `dz:credits:${passId}`,
      ...keys,
      ttl,
    ]);
    if (count === null || count === -2)
      throw new Error("Credit service unavailable. Resume this scan to check settlement.");
    if (count < 0) throw new Error("Insufficient credits. Resume with an active pass.");
    return count;
  }
  const store = readLocalStore();
  const receipts = (store.scans ??= {});
  for (const [key, expiry] of Object.entries(receipts)) if (expiry <= Date.now()) delete receipts[key];
  const fresh = keys.filter((k) => !receipts[k]);
  const pass = store.passes[passId];
  if (!pass || pass.creditsRemaining < fresh.length) throw new Error("Insufficient credits.");
  pass.creditsRemaining -= fresh.length;
  for (const key of fresh) receipts[key] = Date.now() + 86400000;
  writeLocalStore(store);
  return fresh.length;
}

export async function resolveActiveProPass(
  cookieToken?: string | null,
  headerToken?: string | null,
): Promise<ProPassRecord | null> {
  const passId = verifyPassToken(headerToken) || verifyPassToken(cookieToken);
  if (!passId) return null;
  return getProPass(passId);
}

async function fetchSolanaTransactionWithFailover(txHash: string): Promise<{
  blockTime?: number | null;
  meta?: {
    err?: unknown;
    preBalances?: number[];
    postBalances?: number[];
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
  transaction?: { message?: { accountKeys?: Array<string | { pubkey: string }> } };
} | null> {
  const serverArchive = resolveArchiveSolanaRpc(null, null, true);
  const endpoints = Array.from(
    new Set([...(serverArchive ? [serverArchive] : []), ...SOLANA_CONSTANTS.FALLBACK_RPCS]),
  );

  for (const rpc of endpoints) {
    try {
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getTransaction",
          params: [
            txHash,
            {
              encoding: "jsonParsed",
              commitment: "confirmed",
              maxSupportedTransactionVersion: 0,
            },
          ],
        }),
        signal: AbortSignal.timeout(7000),
        cache: "no-store",
      });
      if (!res.ok) continue;
      const j = (await res.json()) as { result?: unknown; error?: unknown };
      if (j?.error) continue;
      if (j?.result)
        return j.result as NonNullable<Awaited<ReturnType<typeof fetchSolanaTransactionWithFailover>>>;
    } catch {
      // try next Solana RPC
    }
  }
  return null;
}

async function fetchEvmRpcWithFailover<T>(
  rpcs: readonly string[],
  method: string,
  params: unknown[],
  timeoutMs: number,
): Promise<{ result: T; rpc: string } | null> {
  for (const rpc of rpcs) {
    try {
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params,
        }),
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      if (!res.ok) continue;
      const j = (await res.json().catch(() => null)) as { result?: T | null; error?: unknown } | null;
      if (!j || typeof j !== "object" || j.error) continue;
      if (j.result !== undefined && j.result !== null) {
        return { result: j.result, rpc };
      }
    } catch {
      // try next EVM RPC
    }
  }
  return null;
}

/**
 * Verifies a real on-chain USDC (Base/Arbitrum/Solana) or SOL (Solana) Pro Pass payment
 * with multi-RPC failover, 24-hour recovery window, recent SOL quote tolerance, and atomic replay protection.
 */
export async function verifyProPaymentOnChain(params: {
  rail: PaymentRailId;
  txHash: string;
}): Promise<{ ok: boolean; error?: string; pending?: boolean }> {
  const { rail, txHash } = params;
  const cleanHash = txHash.trim();

  if (await isTxAlreadyUsed(cleanHash)) {
    return { ok: false, error: "This transaction has already been used to activate a Pass." };
  }

  if (rail === "base_usdc" || rail === "arb_usdc") {
    if (!/^0x[a-fA-F0-9]{64}$/.test(cleanHash)) {
      return { ok: false, error: "Invalid EVM transaction hash." };
    }
    if (!hasTreasuryAddress("evm")) {
      return { ok: false, error: "EVM treasury address is not configured on this server." };
    }
    const cfg = PAYMENT_RAILS[rail];
    const rpcs = EVM_PAYMENT_RPCS[rail];
    const treasury = FEE_CONFIG.treasury.evm.toLowerCase();

    const receiptHit = await fetchEvmRpcWithFailover<{
      status?: string;
      blockNumber?: string;
      logs?: Array<{ address?: string; topics?: string[]; data?: string }>;
    }>(rpcs, "eth_getTransactionReceipt", [cleanHash], 7000);
    const receipt = receiptHit?.result;
    if (!receipt) {
      return {
        ok: false,
        pending: true,
        error: "Transaction not confirmed yet — retrying automatically…",
      };
    }
    if (receipt.status !== "0x1") {
      return { ok: false, error: "Transaction reverted on-chain." };
    }

    if (!receipt.blockNumber) {
      return { ok: false, pending: true, error: "Waiting for a confirmed payment block." };
    }
    const orderedRpcs = [receiptHit.rpc, ...rpcs.filter((r) => r !== receiptHit.rpc)];
    const blkHit = await fetchEvmRpcWithFailover<{ timestamp?: string }>(
      orderedRpcs,
      "eth_getBlockByNumber",
      [receipt.blockNumber, false],
      5000,
    );
    let blockTs = 0;
    if (blkHit?.result?.timestamp && /^0x[0-9a-fA-F]+$/.test(blkHit.result.timestamp)) {
      try {
        blockTs = Number(BigInt(blkHit.result.timestamp));
      } catch {
        blockTs = 0;
      }
    }
    if (!blockTs) {
      return {
        ok: false,
        pending: true,
        error: "Waiting for a confirmed payment block — retrying automatically…",
      };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec - blockTs > PRO_PLAN.maxPaymentAgeSec) {
      return {
        ok: false,
        error: "Payment transaction is older than 24 hours and cannot activate a new Pass.",
      };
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
    if (!hasTreasuryAddress("solana")) {
      return { ok: false, error: "Solana treasury address is not configured on this server." };
    }
    const treasury = FEE_CONFIG.treasury.solana;
    const usdcMint = PAYMENT_RAILS.solana_usdc.usdcMint;
    const tx = await fetchSolanaTransactionWithFailover(cleanHash);
    if (!tx) {
      return {
        ok: false,
        pending: true,
        error: "Solana transaction not confirmed yet — retrying automatically…",
      };
    }
    if (tx.meta?.err) {
      return { ok: false, error: "Solana transaction failed on-chain." };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (!tx.blockTime || nowSec - tx.blockTime > PRO_PLAN.maxPaymentAgeSec) {
      return {
        ok: false,
        error: "Solana payment transaction is older than 24 hours and cannot activate a new Pass.",
      };
    }
    const sumForTreasury = (
      arr?: Array<{ owner?: string; mint?: string; uiTokenAmount?: { amount?: string } }>,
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
    if (!hasTreasuryAddress("solana")) {
      return { ok: false, error: "Solana treasury address is not configured on this server." };
    }
    const treasury = FEE_CONFIG.treasury.solana;
    const [tx, solPricing] = await Promise.all([
      fetchSolanaTransactionWithFailover(cleanHash),
      getDynamicSolPassPrice(),
    ]);
    if (!tx) {
      return {
        ok: false,
        pending: true,
        error: "Solana transaction not confirmed yet — retrying automatically…",
      };
    }
    if (tx.meta?.err) {
      return { ok: false, error: "Solana transaction failed on-chain." };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (!tx.blockTime || nowSec - tx.blockTime > PRO_PLAN.maxPaymentAgeSec) {
      return {
        ok: false,
        error: "Solana payment transaction is older than 24 hours and cannot activate a new Pass.",
      };
    }
    const keys = (tx.transaction?.message?.accountKeys || []).map((k) =>
      typeof k === "string" ? k : k.pubkey,
    );
    const idx = keys.indexOf(treasury);
    if (idx === -1) {
      return { ok: false, error: "Transaction does not pay the Unbury Solana treasury." };
    }
    const delta = (tx.meta?.postBalances?.[idx] || 0) - (tx.meta?.preBalances?.[idx] || 0);
    const paidSol = delta / 1e9;
    if (!hasLiveSolPrice()) {
      const matchedQuote = await isWithinRecentSolQuotes(paidSol, 0);
      if (!matchedQuote) {
        return {
          ok: false,
          pending: true,
          error: "Waiting for a live SOL price. Keep your signature and retry verification.",
        };
      }
      return { ok: true };
    }
    const inLiveRange = delta >= solPricing.minLamports && delta <= solPricing.maxLamports;
    if (!inLiveRange && !(await isWithinRecentSolQuotes(paidSol, solPricing.solAmount))) {
      return {
        ok: false,
        error: `Transferred SOL must match ~$${PRO_PLAN.priceUsd} (~${solPricing.solAmount} SOL at live spot price).`,
      };
    }
    return { ok: true };
  }

  return { ok: false, error: "Unsupported payment rail." };
}

export function createPassRecord(rail: PaymentRailId | "local_sandbox", txHash: string): ProPassRecord {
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
    (process.env.NODE_ENV !== "production" &&
      !hasTreasuryAddress("evm") &&
      !hasTreasuryAddress("solana"))
  );
}

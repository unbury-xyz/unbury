import { upstashIncrWithTtl } from "@/lib/redis";

/**
 * Distributed Upstash Redis rate limiter & daily spend circuit-breakers
 * with seamless in-memory fallback for local/self-hosted installs without Redis.
 */

interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();
const dailyDeepBuckets = new Map<string, Bucket>();
let globalCctpDayKey = "";
let globalCctpCount = 0;
let globalAiDayKey = "";
let globalAiCount = 0;

const WINDOW_MS = 60_000;
const DAY_MS = 86_400_000;

export function getRateLimitConfig() {
  const maxPerMin = Math.max(
    1,
    Number(process.env.SCAN_RATE_LIMIT_PER_MIN || "12") || 12
  );
  const freeMaxAddresses = Math.max(
    1,
    Number(process.env.MAX_FREE_SCAN_ADDRESSES || "5") || 5
  );
  const proMaxAddresses = Math.max(
    freeMaxAddresses,
    Number(process.env.MAX_PRO_SCAN_ADDRESSES || "50") || 50
  );
  const maxAddresses = freeMaxAddresses;
  const rawDaily = process.env.DEEP_HISTORY_DAILY_LIMIT_PER_IP;
  // Default 0 so bots rotating IPs can NEVER burn host Alchemy Deep Research CUs for free!
  const parsedDaily = rawDaily !== undefined ? Number(rawDaily) : 0;
  const deepHistoryDailyPerIp = Number.isFinite(parsedDaily)
    ? Math.max(0, Math.floor(parsedDaily))
    : 0;
  const rawCctpCap = process.env.MAX_DAILY_SERVER_CCTP_SCANS;
  const parsedCctpCap = rawCctpCap !== undefined ? Number(rawCctpCap) : 1500;
  const maxDailyServerCctpScans = Number.isFinite(parsedCctpCap)
    ? Math.max(0, Math.floor(parsedCctpCap))
    : 1500;
  const rawAiCap = process.env.MAX_DAILY_AI_AUDITS;
  const parsedAiCap = rawAiCap !== undefined ? Number(rawAiCap) : 300;
  const maxDailyAiAudits = Number.isFinite(parsedAiCap)
    ? Math.max(0, Math.floor(parsedAiCap))
    : 300;
  return {
    maxPerMin,
    maxAddresses,
    freeMaxAddresses,
    proMaxAddresses,
    deepHistoryDailyPerIp,
    maxDailyServerCctpScans,
    maxDailyAiAudits,
  };
}

/**
 * Hard global daily circuit-breaker for server-sponsored Alchemy Circle CCTP lookups (~$0.0004/wallet).
 * Backed by Upstash Redis in production so cold starts & parallel serverless instances share ONE cap.
 */
export async function consumeDailyGlobalCctpBudget(): Promise<boolean> {
  const { maxDailyServerCctpScans } = getRateLimitConfig();
  if (maxDailyServerCctpScans <= 0) return false;
  const today = new Date().toISOString().slice(0, 10);

  const redisHit = await upstashIncrWithTtl(`unbury:cctp:${today}`, 90_000);
  if (redisHit) {
    return redisHit.count <= maxDailyServerCctpScans;
  }

  if (globalCctpDayKey !== today) {
    globalCctpDayKey = today;
    globalCctpCount = 0;
  }
  if (globalCctpCount >= maxDailyServerCctpScans) return false;
  globalCctpCount++;
  return true;
}

/**
 * Hard global daily circuit-breaker for server-sponsored DeepSeek LLM audits (~$0.0013/audit).
 * Backed by Upstash Redis in production so budget stays bounded across all lambdas.
 */
export async function consumeDailyGlobalAiBudget(): Promise<boolean> {
  const { maxDailyAiAudits } = getRateLimitConfig();
  if (maxDailyAiAudits <= 0) return false;
  const today = new Date().toISOString().slice(0, 10);

  const redisHit = await upstashIncrWithTtl(`unbury:ai:${today}`, 90_000);
  if (redisHit) {
    return redisHit.count <= maxDailyAiAudits;
  }

  if (globalAiDayKey !== today) {
    globalAiDayKey = today;
    globalAiCount = 0;
  }
  if (globalAiCount >= maxDailyAiAudits) return false;
  globalAiCount++;
  return true;
}

export async function checkDailyDeepLimit(clientKey: string): Promise<{
  allowed: boolean;
  remaining: number;
  limit: number;
}> {
  const { deepHistoryDailyPerIp } = getRateLimitConfig();
  if (deepHistoryDailyPerIp <= 0) {
    return { allowed: false, remaining: 0, limit: 0 };
  }

  const today = new Date().toISOString().slice(0, 10);
  const redisHit = await upstashIncrWithTtl(`unbury:deep:${today}:${clientKey}`, 90_000);
  if (redisHit) {
    return {
      allowed: redisHit.count <= deepHistoryDailyPerIp,
      remaining: Math.max(0, deepHistoryDailyPerIp - redisHit.count),
      limit: deepHistoryDailyPerIp,
    };
  }

  const now = Date.now();
  const existing = dailyDeepBuckets.get(clientKey) || { timestamps: [] };
  existing.timestamps = existing.timestamps.filter((ts) => now - ts < DAY_MS);

  if (existing.timestamps.length >= deepHistoryDailyPerIp) {
    dailyDeepBuckets.set(clientKey, existing);
    return { allowed: false, remaining: 0, limit: deepHistoryDailyPerIp };
  }

  existing.timestamps.push(now);
  dailyDeepBuckets.set(clientKey, existing);

  if (dailyDeepBuckets.size > 4000) {
    for (const [k, b] of dailyDeepBuckets.entries()) {
      if (b.timestamps.every((ts) => now - ts >= DAY_MS)) {
        dailyDeepBuckets.delete(k);
      }
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, deepHistoryDailyPerIp - existing.timestamps.length),
    limit: deepHistoryDailyPerIp,
  };
}

export async function checkRateLimit(
  clientKey: string,
  maxPerMinOverride?: number,
): Promise<{
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}> {
  const configured = getRateLimitConfig().maxPerMin;
  const maxPerMin =
    typeof maxPerMinOverride === "number" &&
    Number.isFinite(maxPerMinOverride) &&
    maxPerMinOverride > 0
      ? Math.floor(maxPerMinOverride)
      : configured;
  const minuteSlot = Math.floor(Date.now() / WINDOW_MS);
  const redisHit = await upstashIncrWithTtl(`unbury:rl:${clientKey}:${minuteSlot}`, 65);
  if (redisHit) {
    if (redisHit.count > maxPerMin) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.min(60, redisHit.ttlSec)),
      };
    }
    return {
      allowed: true,
      remaining: Math.max(0, maxPerMin - redisHit.count),
      retryAfterSec: 0,
    };
  }

  const now = Date.now();
  const existing = buckets.get(clientKey) || { timestamps: [] };
  existing.timestamps = existing.timestamps.filter((ts) => now - ts < WINDOW_MS);

  if (existing.timestamps.length >= maxPerMin) {
    const oldest = existing.timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000));
    buckets.set(clientKey, existing);
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  existing.timestamps.push(now);
  buckets.set(clientKey, existing);

  if (buckets.size > 2000) {
    for (const [k, b] of buckets.entries()) {
      if (b.timestamps.every((ts) => now - ts >= WINDOW_MS)) {
        buckets.delete(k);
      }
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxPerMin - existing.timestamps.length),
    retryAfterSec: 0,
  };
}

export function extractClientIp(headers: Headers): string {
  // Only trust Cloudflare's header when explicitly deployed behind Cloudflare proxy
  if (process.env.TRUST_CLOUDFLARE_IP === "1") {
    const cfIp = headers.get("cf-connecting-ip")?.trim();
    if (cfIp) return cfIp;
  }
  // On Vercel, trust x-vercel-forwarded-for (rightmost trusted entry)
  if (process.env.VERCEL === "1") {
    const vercelIp = headers.get("x-vercel-forwarded-for");
    if (vercelIp) {
      const hops = vercelIp.split(",").map((s) => s.trim()).filter(Boolean);
      if (hops.length > 0) return hops[hops.length - 1];
    }
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded.split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }
  return "local";
}

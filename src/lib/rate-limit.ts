/**
 * Lightweight in-memory sliding-window IP rate limiter + daily Deep History quota guard.
 * Standard scans cost $0 on public RPCs; daily deep quota protects optional server archive keys.
 */

interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();
const dailyDeepBuckets = new Map<string, Bucket>();
let globalCctpDayKey = "";
let globalCctpCount = 0;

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
  return {
    maxPerMin,
    maxAddresses,
    freeMaxAddresses,
    proMaxAddresses,
    deepHistoryDailyPerIp,
    maxDailyServerCctpScans,
  };
}

/**
 * Hard global daily circuit-breaker for server-sponsored Alchemy Circle CCTP lookups (~$0.0004/wallet).
 * Default 1,500/day caps worst-case Alchemy CCTP spend at ~$0.60/day even under heavy traffic;
 * once reached, Circle CCTP gracefully falls back to free Blockscout v2.
 */
export function consumeDailyGlobalCctpBudget(): boolean {
  const { maxDailyServerCctpScans } = getRateLimitConfig();
  if (maxDailyServerCctpScans <= 0) return false;
  const today = new Date().toISOString().slice(0, 10);
  if (globalCctpDayKey !== today) {
    globalCctpDayKey = today;
    globalCctpCount = 0;
  }
  if (globalCctpCount >= maxDailyServerCctpScans) return false;
  globalCctpCount++;
  return true;
}

export function checkDailyDeepLimit(clientKey: string): {
  allowed: boolean;
  remaining: number;
  limit: number;
} {
  const { deepHistoryDailyPerIp } = getRateLimitConfig();
  if (deepHistoryDailyPerIp <= 0) {
    return { allowed: false, remaining: 0, limit: 0 };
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

export function checkRateLimit(clientKey: string): {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
} {
  const { maxPerMin } = getRateLimitConfig();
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

  // Periodic cleanup to prevent unbounded memory growth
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
  // Prefer trusted reverse-proxy edge headers first so attackers cannot spoof x-forwarded-for
  const cfIp = headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim();
  const vercelIp = headers.get("x-vercel-forwarded-for");
  if (vercelIp) return vercelIp.split(",")[0].trim();
  const realIp = headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded.split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }
  return "local";
}

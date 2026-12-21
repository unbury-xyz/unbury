/**
 * Shared Upstash Redis / Vercel KV REST client for distributed rate-limiting,
 * daily AI/CCTP spend caps, and atomic Pro Pass credit accounting across
 * Vercel serverless instances. Falls back cleanly when Redis is unset (local dev).
 */

export function resolveRedisConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").trim();
  const token = (
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    ""
  ).trim();
  return url && token ? { url, token } : null;
}

export function hasUpstash(): boolean {
  return Boolean(resolveRedisConfig());
}

export async function upstashCmd<T = unknown>(args: Array<string | number>): Promise<T | null> {
  const cfg = resolveRedisConfig();
  if (!cfg) return null;
  try {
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
    const j = (await res.json()) as { result?: T; error?: string };
    if (j.error) return null;
    return j.result ?? null;
  } catch {
    return null;
  }
}

export async function upstashPipeline(
  commands: Array<Array<string | number>>
): Promise<Array<{ result?: unknown; error?: string }> | null> {
  const cfg = resolveRedisConfig();
  if (!cfg) return null;
  try {
    const base = cfg.url.replace(/\/+$/, "");
    const res = await fetch(`${base}/pipeline`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${cfg.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(commands),
      cache: "no-store",
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const arr = await res.json();
    return Array.isArray(arr) ? arr : null;
  } catch {
    return null;
  }
}

/**
 * Atomic fixed-window counter in Upstash Redis.
 * Returns { count, ttlSec } or null if Redis is unavailable/unconfigured.
 */
export async function upstashIncrWithTtl(
  key: string,
  ttlSec: number
): Promise<{ count: number; ttlSec: number } | null> {
  if (!hasUpstash()) return null;
  const pipe = await upstashPipeline([
    ["INCR", key],
    ["TTL", key],
  ]);
  if (!pipe || pipe.length < 2) return null;
  const count = Number(pipe[0]?.result);
  let currentTtl = Number(pipe[1]?.result);
  if (!Number.isFinite(count)) return null;
  if (!Number.isFinite(currentTtl) || currentTtl < 0) {
    await upstashCmd(["EXPIRE", key, ttlSec]);
    currentTtl = ttlSec;
  }
  return { count, ttlSec: Math.max(1, currentTtl) };
}

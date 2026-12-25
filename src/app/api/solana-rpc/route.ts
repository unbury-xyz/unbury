import { NextRequest, NextResponse } from "next/server";
import { SOLANA_CONSTANTS, resolveServerSolanaRpc } from "@/config/chains";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_METHODS = new Set([
  "getLatestBlockhash",
  "getFeeForMessage",
  "getSignatureStatuses",
  "simulateTransaction",
  "sendTransaction",
  "getBalance",
  "getMinimumBalanceForRentExemption",
]);

const MAX_RPC_BODY_BYTES = 32 * 1024;
const MAX_RPC_PARAMS = 4;
const MAX_SIGNATURE_STATUSES = 32;

/**
 * Allowlisted, rate-limited Solana JSON-RPC proxy so browser wallets can
 * fetch recent blockhashes, broadcast signed transactions, and confirm statuses
 * reliably with automatic RPC failover (never returns blocked-endpoint JSON errors).
 */
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (
    origin &&
    process.env.NODE_ENV === "production" &&
    process.env.DUSTZERO_LOCAL_MODE !== "1"
  ) {
    const reqHost = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    try {
      const originUrl = new URL(origin);
      if (
        (originUrl.protocol !== "https:" && originUrl.protocol !== "http:") ||
        !reqHost ||
        originUrl.host.toLowerCase() !== reqHost
      ) {
        return NextResponse.json(
          { error: "Cross-origin RPC requests are not allowed" },
          { status: 403 }
        );
      }
    } catch {
      return NextResponse.json({ error: "Invalid Origin header" }, { status: 403 });
    }
  }

  const ip = extractClientIp(req.headers);
  const rl = await checkRateLimit(`solrpc:${ip}`);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const contentLength = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_RPC_BODY_BYTES) {
    return NextResponse.json({ error: "Request body too large (max 32 KB)" }, { status: 413 });
  }

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (Buffer.byteLength(rawBody, "utf8") > MAX_RPC_BODY_BYTES) {
    return NextResponse.json({ error: "Request body too large (max 32 KB)" }, { status: 413 });
  }

  let body: { method?: string; params?: unknown; id?: unknown; jsonrpc?: string };
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "Invalid JSON-RPC payload" }, { status: 400 });
    }
    body = parsed as { method?: string; params?: unknown; id?: unknown; jsonrpc?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body?.method || typeof body.method !== "string" || !ALLOWED_METHODS.has(body.method)) {
    return NextResponse.json(
      { error: `RPC method '${typeof body?.method === "string" ? body.method : ""}' is not allowed on public relay` },
      { status: 403 }
    );
  }

  const params = body.params === undefined ? [] : body.params;
  if (!Array.isArray(params) || params.length > MAX_RPC_PARAMS) {
    return NextResponse.json({ error: "Invalid RPC params" }, { status: 400 });
  }
  if (
    body.method === "getSignatureStatuses" &&
    Array.isArray(params[0]) &&
    params[0].length > MAX_SIGNATURE_STATUSES
  ) {
    return NextResponse.json(
      { error: `Too many signatures (max ${MAX_SIGNATURE_STATUSES})` },
      { status: 400 }
    );
  }

  const endpoints = Array.from(
    new Set([resolveServerSolanaRpc(), ...SOLANA_CONSTANTS.FALLBACK_RPCS])
  );

  let lastErrorPayload: unknown = null;

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: body.id ?? 1,
          method: body.method,
          params,
        }),
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });
      if (!res.ok) continue;
      const json = await res.json();
      // If an RPC returns a transport/policy error (-32602 blocked, 429, etc.), failover to next RPC!
      // For actual tx simulation errors (-32002), keep as lastErrorPayload to surface clearly if all fail.
      if (json?.error) {
        lastErrorPayload = json;
        const code = Number(json.error?.code || 0);
        if (code === -32002) {
          return NextResponse.json(json);
        }
        continue;
      }
      return NextResponse.json(json);
    } catch {
      // try next RPC fallback
    }
  }

  if (lastErrorPayload) {
    return NextResponse.json(lastErrorPayload, { status: 502 });
  }

  return NextResponse.json(
    { error: "All Solana RPC endpoints temporarily unavailable" },
    { status: 502 }
  );
}

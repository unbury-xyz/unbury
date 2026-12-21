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

/**
 * Allowlisted, rate-limited Solana JSON-RPC proxy so browser wallets can
 * fetch recent blockhashes, broadcast signed transactions, and confirm statuses
 * reliably with automatic RPC failover (never returns blocked-endpoint JSON errors).
 */
export async function POST(req: NextRequest) {
  const ip = extractClientIp(req.headers);
  const rl = await checkRateLimit(`solrpc:${ip}`);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let body: { method?: string; params?: unknown[]; id?: unknown; jsonrpc?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body?.method || !ALLOWED_METHODS.has(body.method)) {
    return NextResponse.json(
      { error: `RPC method '${body?.method || ""}' is not allowed on public relay` },
      { status: 403 }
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
          params: body.params ?? [],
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

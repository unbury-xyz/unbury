import { NextRequest, NextResponse } from "next/server";
import { FEE_CONFIG } from "@/config/fees";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Free zero-API-key Jupiter Swap v1 Proxy (SPL Token -> Native SOL).
 * Powers 1-click "Swap Dust Tokens -> SOL" inside DustZero Reclaim without burning valuable tokens!
 */
export async function POST(req: NextRequest) {
  const ip = extractClientIp(req.headers);
  const rl = await checkRateLimit(`jup:${ip}`);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let body: {
    inputMint?: string;
    amount?: string;
    userPublicKey?: string;
    slippageBps?: number;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const inputMint = String(body.inputMint || "").trim();
  const amount = String(body.amount || "").trim();
  const userPublicKey = String(body.userPublicKey || "").trim();
  const slippageBps = Math.min(300, Math.max(50, Number(body.slippageBps ?? 150) || 150));

  if (
    !BASE58_RE.test(inputMint) ||
    !BASE58_RE.test(userPublicKey) ||
    !/^\d+$/.test(amount) ||
    BigInt(amount) <= 0n ||
    inputMint === SOL_MINT
  ) {
    return NextResponse.json({ error: "Invalid Jupiter swap parameters" }, { status: 400 });
  }

  const feeAccount = FEE_CONFIG.integrators.jupiterFeeAccount;
  const useFee = Boolean(feeAccount && BASE58_RE.test(feeAccount));
  const platformFeeBps = useFee ? Math.min(100, FEE_CONFIG.integratorFeeBps) : 0;

  const qs = new URLSearchParams({
    inputMint,
    outputMint: SOL_MINT,
    amount,
    slippageBps: String(slippageBps),
  });
  if (platformFeeBps > 0) {
    qs.set("platformFeeBps", String(platformFeeBps));
  }

  try {
    const qRes = await fetch(`https://lite-api.jup.ag/swap/v1/quote?${qs}`, {
      signal: AbortSignal.timeout(6500),
      cache: "no-store",
    });
    const quote = await qRes.json();
    if (!qRes.ok || !quote?.outAmount) {
      return NextResponse.json(
        { error: quote?.error || "No Jupiter liquidity route for this token" },
        { status: 400 }
      );
    }

    const swapBody: Record<string, unknown> = {
      quoteResponse: quote,
      userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: "auto",
    };
    if (useFee && platformFeeBps > 0) {
      swapBody.feeAccount = feeAccount;
    }

    const sRes = await fetch("https://lite-api.jup.ag/swap/v1/swap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(swapBody),
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });
    const swapped = await sRes.json();
    if (!sRes.ok || !swapped?.swapTransaction) {
      return NextResponse.json(
        { error: swapped?.error || "Failed to build Jupiter swap transaction" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      swapTransaction: swapped.swapTransaction,
      outLamports: String(quote.outAmount),
      minimumLamports: String(quote.otherAmountThreshold),
      platformFeeBps,
      outSol: Number(quote.outAmount) / 1e9,
      priceImpactPct: Number(quote.priceImpactPct || 0),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Jupiter API unavailable" },
      { status: 502 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { AVNU_API_URL } from "@/config/chains";
import { FEE_CONFIG, isTreasuryConfigured } from "@/config/fees";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Starknet AVNU Swap Quote + Calldata Builder Proxy
 * Builds single-click approve + swap Starknet calls ready for Argent X / Braavos
 * or AVNU Paymaster gasless execution.
 */
export async function POST(req: NextRequest) {
  const ip = extractClientIp(req.headers);
  const rl = await checkRateLimit(`avnu:${ip}`);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let body: {
    sellTokenAddress?: string;
    buyTokenAddress?: string;
    sellAmountHex?: string;
    takerAddress?: string;
    slippage?: number;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const STARKNET_HEX_RE = /^0x[a-fA-F0-9]{1,66}$/;
  const { sellTokenAddress, buyTokenAddress, sellAmountHex, takerAddress } = body;
  if (
    !sellTokenAddress ||
    !buyTokenAddress ||
    !sellAmountHex ||
    !takerAddress ||
    !STARKNET_HEX_RE.test(sellTokenAddress) ||
    !STARKNET_HEX_RE.test(buyTokenAddress) ||
    !STARKNET_HEX_RE.test(takerAddress) ||
    !/^0x[a-fA-F0-9]{1,64}$/.test(sellAmountHex)
  ) {
    return NextResponse.json({ error: "Missing or invalid AVNU swap parameters" }, { status: 400 });
  }

  const params = new URLSearchParams({
    sellTokenAddress,
    buyTokenAddress,
    sellAmount: sellAmountHex,
    takerAddress,
    size: "1",
  });

  if (isTreasuryConfigured("starknet") && FEE_CONFIG.integratorFeeBps > 0) {
    params.set("integratorFees", `0x${FEE_CONFIG.integratorFeeBps.toString(16)}`);
    params.set("integratorFeeRecipient", FEE_CONFIG.treasury.starknet);
    params.set("integratorName", FEE_CONFIG.integrators.avnuName || "unbury");
  }

  try {
    const qRes = await fetch(`${AVNU_API_URL}/swap/v2/quotes?${params}`, {
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });
    const quotes = await qRes.json();
    if (!Array.isArray(quotes) || !quotes[0]?.quoteId) {
      return NextResponse.json(
        { error: "No AVNU liquidity route for this pair/amount" },
        { status: 400 }
      );
    }

    const best = quotes[0];
    const buildRes = await fetch(`${AVNU_API_URL}/swap/v2/build`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        quoteId: best.quoteId,
        takerAddress,
        slippage: Math.min(0.05, Math.max(0.005, Number(body.slippage ?? 0.025))),
        includeApprove: true,
      }),
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });
    const built = await buildRes.json();
    if (!buildRes.ok || !Array.isArray(built?.calls)) {
      return NextResponse.json(
        { error: built?.messages?.[0] || "Failed to build AVNU calls" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      quote: {
        quoteId: best.quoteId,
        sellAmountInUsd: best.sellAmountInUsd,
        buyAmountInUsd: best.buyAmountInUsd,
        buyAmount: best.buyAmount,
      },
      calls: built.calls,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "AVNU API error" },
      { status: 502 }
    );
  }
}

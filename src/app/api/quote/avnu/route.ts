import { NextRequest, NextResponse } from "next/server";
import { AVNU_API_URL } from "@/config/chains";
import { FEE_CONFIG, hasIntegratorFee } from "@/config/fees";
import { isValidStarknetFelt, normalizeStarknetAddress } from "@/lib/address";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SELL_AMOUNT_HEX_RE = /^0x[0-9a-fA-F]{1,64}$/;

function extractUpstreamMessage(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const obj = payload as { messages?: unknown; message?: unknown; error?: unknown };
  const raw =
    Array.isArray(obj.messages) && typeof obj.messages[0] === "string"
      ? obj.messages[0]
      : typeof obj.message === "string"
        ? obj.message
        : typeof obj.error === "string"
          ? obj.error
          : "";
  return raw.replace(/[^\x20-\x7E]/g, "").trim().slice(0, 160);
}

function classifyAvnu4xxError(payload: unknown, fallback: string): string {
  const msg = extractUpstreamMessage(payload);
  if (/same/i.test(msg) && /token/i.test(msg)) {
    return "Sell and buy token addresses must be different";
  }
  if (/no.*(route|quote)|insufficient.*liquidity/i.test(msg)) {
    return "No AVNU liquidity route for this pair/amount";
  }
  if (
    /not a valid felt|invalid.*(felt|address|token|amount|param|hex|slippage|quote)|bad request|must be/i.test(
      msg
    )
  ) {
    return "Invalid Starknet address or parameter";
  }
  return fallback;
}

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

  const sellTokenAddress = typeof body.sellTokenAddress === "string" ? body.sellTokenAddress.trim() : "";
  const buyTokenAddress = typeof body.buyTokenAddress === "string" ? body.buyTokenAddress.trim() : "";
  const sellAmountHex = typeof body.sellAmountHex === "string" ? body.sellAmountHex.trim() : "";
  const takerAddress = typeof body.takerAddress === "string" ? body.takerAddress.trim() : "";

  if (
    !isValidStarknetFelt(sellTokenAddress) ||
    !isValidStarknetFelt(buyTokenAddress) ||
    !isValidStarknetFelt(takerAddress) ||
    !SELL_AMOUNT_HEX_RE.test(sellAmountHex) ||
    BigInt(sellAmountHex) <= 0n
  ) {
    return NextResponse.json({ error: "Invalid Starknet address or parameter" }, { status: 400 });
  }

  if (normalizeStarknetAddress(sellTokenAddress) === normalizeStarknetAddress(buyTokenAddress)) {
    return NextResponse.json(
      { error: "Sell and buy token addresses must be different" },
      { status: 400 }
    );
  }

  const params = new URLSearchParams({
    sellTokenAddress,
    buyTokenAddress,
    sellAmount: sellAmountHex,
    takerAddress,
    size: "1",
  });

  if (hasIntegratorFee("starknet")) {
    params.set("integratorFees", `0x${FEE_CONFIG.integratorFeeBps.toString(16)}`);
    params.set("integratorFeeRecipient", FEE_CONFIG.treasury.starknet);
    params.set("integratorName", FEE_CONFIG.integrators.avnuName || "unbury");
  }

  try {
    const qRes = await fetch(`${AVNU_API_URL}/swap/v2/quotes?${params}`, {
      signal: AbortSignal.timeout(7000),
      cache: "no-store",
    });
    if (qRes.status >= 500) {
      return NextResponse.json(
        { error: "AVNU quote service temporarily unavailable" },
        { status: 502 }
      );
    }
    if (qRes.status === 429) {
      return NextResponse.json(
        { error: "AVNU quote service rate limited — please retry shortly" },
        { status: 429 }
      );
    }

    const quotes = await qRes.json().catch(() => null);
    if (!qRes.ok) {
      return NextResponse.json(
        { error: classifyAvnu4xxError(quotes, "Invalid Starknet address or parameter") },
        { status: 400 }
      );
    }
    if (!Array.isArray(quotes)) {
      return NextResponse.json(
        { error: "AVNU quote service temporarily unavailable" },
        { status: 502 }
      );
    }
    if (!quotes[0]?.quoteId) {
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
    if (buildRes.status >= 500) {
      return NextResponse.json(
        { error: "AVNU quote service temporarily unavailable" },
        { status: 502 }
      );
    }
    if (buildRes.status === 429) {
      return NextResponse.json(
        { error: "AVNU quote service rate limited — please retry shortly" },
        { status: 429 }
      );
    }

    const built = await buildRes.json().catch(() => null);
    if (!buildRes.ok) {
      return NextResponse.json(
        { error: classifyAvnu4xxError(built, "Failed to build AVNU swap calldata") },
        { status: 400 }
      );
    }
    if (!Array.isArray(built?.calls)) {
      return NextResponse.json(
        { error: "AVNU quote service temporarily unavailable" },
        { status: 502 }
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
  } catch {
    return NextResponse.json(
      { error: "AVNU quote service temporarily unavailable" },
      { status: 502 }
    );
  }
}

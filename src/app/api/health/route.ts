import { NextRequest, NextResponse } from "next/server";
import { EVM_CHAINS } from "@/config/chains";
import { FEE_CONFIG, isTreasuryConfigured } from "@/config/fees";
import { isLocalModeEnabled } from "@/lib/farm-local";
import { extractClientIp, getRateLimitConfig } from "@/lib/rate-limit";
import { HUMAN_COOKIE_NAME, isTurnstileEnabled, verifyHumanCookie } from "@/lib/turnstile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const rl = getRateLimitConfig();
  const ip = extractClientIp(req.headers);
  const turnstileEnabled = isTurnstileEnabled();
  const humanVerified = !turnstileEnabled || verifyHumanCookie(req.cookies.get(HUMAN_COOKIE_NAME)?.value, ip);
  const serverArchiveConfigured = Boolean(
    (process.env.ALCHEMY_API_KEY || process.env.SOLANA_RPC_URL || "").trim()
  );
  const aiDetectiveConfigured = Boolean(
    (process.env.DEEPSEEK_API_KEY || process.env.AI_API_KEY || "").trim()
  );
  return NextResponse.json({
    app: "Unbury",
    version: "6.1.0",
    aiDetectiveConfigured,
    evmChainsSupported: "100+ (Rabby) / " + EVM_CHAINS.length + " direct RPC",
    ecosystems: [
      "evm",
      "hyperliquid",
      "solana",
      "starknet",
      "bitcoin",
      "sui",
      "aptos",
      "cosmos",
    ],
    freeStandardScans: true,
    turnstileEnabled,
    humanVerified,
    deepHistoryServerQuotaPerDay: serverArchiveConfigured ? rl.deepHistoryDailyPerIp : 0,
    byokSupported: true,
    localFarmMode: isLocalModeEnabled(),
    protocolFeeBps: FEE_CONFIG.protocolFeeBps,
    protocolFeePercent: FEE_CONFIG.protocolFeePercent,
    treasuryActive: {
      evm: isTreasuryConfigured("evm"),
      solana: isTreasuryConfigured("solana"),
      starknet: isTreasuryConfigured("starknet"),
    },
  });
}

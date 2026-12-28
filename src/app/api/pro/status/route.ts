import { hasLiveSolPrice } from "@/lib/prices";
import { NextRequest, NextResponse } from "next/server";
import { FEE_CONFIG, hasTreasuryAddress } from "@/config/fees";
import {
  PAYMENT_RAILS,
  PRO_COOKIE_NAME,
  PRO_PLAN,
  canAcceptPayments,
  getDynamicSolPassPrice,
  isSandboxProAllowed,
  recordIssuedSolQuote,
  resolveActiveProPass,
} from "@/lib/pro-pass";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const cookieToken = req.cookies.get(PRO_COOKIE_NAME)?.value;
  const headerToken = req.headers.get("x-pro-token");
  const [pass, solPricing, paymentAvailable] = await Promise.all([
    resolveActiveProPass(cookieToken, headerToken),
    getDynamicSolPassPrice(),
    canAcceptPayments(),
  ]);

  const liveSol = hasLiveSolPrice();
  if (liveSol) {
    await recordIssuedSolQuote(solPricing.solAmount).catch(() => undefined);
  }

  return NextResponse.json(
    {
      paymentAvailable,
      aiAvailable: Boolean(process.env.DEEPSEEK_API_KEY?.trim() || process.env.AI_API_KEY?.trim()),
      archiveAvailable: Boolean(
        process.env.ALCHEMY_API_KEY?.trim() || process.env.SOLANA_RPC_URL?.trim(),
      ),
      active: Boolean(pass),
      pass: pass
        ? {
            creditsRemaining: pass.creditsRemaining,
            creditsTotal: pass.creditsTotal,
            maxWallets: pass.maxWallets,
            expiresAt: pass.expiresAt,
            rail: pass.rail,
          }
        : null,
      plan: {
        priceUsd: PRO_PLAN.priceUsd,
        priceSol: solPricing.solAmount,
        credits: PRO_PLAN.credits,
        durationDays: PRO_PLAN.durationDays,
        freeMaxWallets: PRO_PLAN.freeMaxWallets,
        proMaxWallets: PRO_PLAN.proMaxWallets,
      },
      rails: {
        base_usdc: {
          ...PAYMENT_RAILS.base_usdc,
          treasury: hasTreasuryAddress("evm") ? FEE_CONFIG.treasury.evm : null,
        },
        arb_usdc: {
          ...PAYMENT_RAILS.arb_usdc,
          treasury: hasTreasuryAddress("evm") ? FEE_CONFIG.treasury.evm : null,
        },
        solana_usdc: {
          ...PAYMENT_RAILS.solana_usdc,
          treasury: hasTreasuryAddress("solana") ? FEE_CONFIG.treasury.solana : null,
        },
        solana_sol: {
          ...PAYMENT_RAILS.solana_sol,
          displayAmount: `${solPricing.solAmount} SOL`,
          treasury: liveSol && hasTreasuryAddress("solana") ? FEE_CONFIG.treasury.solana : null,
        },
      },
      sandboxAvailable: isSandboxProAllowed(),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

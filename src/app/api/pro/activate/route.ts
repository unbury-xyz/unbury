import { NextRequest, NextResponse } from "next/server";
import {
  PAYMENT_RAILS,
  PRO_COOKIE_NAME,
  PRO_PLAN,
  canAcceptPayments,
  activationDigest,
  recoverActivation,
  type ProPassRecord,
  createPassRecord,
  getProPass,
  isSandboxProAllowed,
  issuePass,
  signPassToken,
  verifyPassToken,
  verifyProPaymentOnChain,
  type PaymentRailId,
} from "@/lib/pro-pass";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };
const ACTIVATE_RATE_LIMIT_PER_MIN = 24;

/**
 * Seamless In-Site Pro Pass Activation:
 * - action: "verify"  -> verifies real on-chain USDC (Base/Arb/Sol) or SOL payment & issues signed HTTP-only cookie + backup key
 * - action: "restore" -> restores an existing Pro Pass using a saved backup key (`dzpro_...`)
 * - action: "sandbox" -> local dev / demo activation ONLY when Treasury is unset or DUSTZERO_LOCAL_MODE=1
 */
export async function POST(req: NextRequest) {
  const ip = extractClientIp(req.headers);
  const rl = await checkRateLimit(`pro:${ip}`, ACTIVATE_RATE_LIMIT_PER_MIN);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Too many requests — wait ${rl.retryAfterSec}s.` },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rl.retryAfterSec),
        },
      },
    );
  }

  let body: { attempt?: string; action?: string; rail?: string; txHash?: string; backupKey?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const action = body.action || "verify";

  if (action === "restore") {
    const passId = verifyPassToken(body.backupKey);
    if (!passId) {
      return NextResponse.json(
        { error: "Invalid Pro Pass backup key." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const existing = await getProPass(passId);
    if (!existing) {
      return NextResponse.json(
        { error: "Pro Pass not found or expired." },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }
    const token = signPassToken(existing.passId);
    const res = NextResponse.json(
      { ok: true, pass: existing, backupKey: token },
      { headers: NO_STORE_HEADERS },
    );
    res.cookies.set(PRO_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production" && process.env.DUSTZERO_LOCAL_MODE !== "1",
      maxAge: PRO_PLAN.durationDays * 86_400,
      path: "/",
    });
    return res;
  }

  if (action === "sandbox") {
    if (!isSandboxProAllowed()) {
      return NextResponse.json(
        { error: "Sandbox Pro Pass is disabled in production." },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }
    const rec = createPassRecord("local_sandbox", `sandbox_${Date.now()}`);
    if (!(await issuePass(rec)))
      return NextResponse.json(
        { error: "Sandbox pass already issued." },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    const token = signPassToken(rec.passId);
    const res = NextResponse.json(
      { ok: true, pass: rec, backupKey: token },
      { headers: NO_STORE_HEADERS },
    );
    res.cookies.set(PRO_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      maxAge: PRO_PLAN.durationDays * 86_400,
      path: "/",
    });
    return res;
  }

  // Real on-chain payment verification (Base USDC / Arbitrum USDC / Solana USDC / Solana SOL)
  // Always permitted even when an existing cookie pass has 0 credits remaining (renewal/top-up).
  const rail = body.rail as PaymentRailId;
  const txHash = String(body.txHash || "").trim();
  if (!rail || !Object.hasOwn(PAYMENT_RAILS, rail) || !txHash || txHash.length > 100) {
    return NextResponse.json(
      { error: "Select a payment network and submit txHash." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  if (!(await canAcceptPayments()))
    return NextResponse.json(
      {
        pending: true,
        error:
          "Payment verification temporarily unavailable. Save the transaction hash. Do not pay again.",
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  const previous = await recoverActivation(rail, txHash, body.attempt);
  if (previous) return activated(previous);
  const check = await verifyProPaymentOnChain({ rail, txHash }).catch(() => ({
    ok: false,
    pending: true,
    error: "RPC verification temporarily unavailable — retrying automatically…",
  }));
  if (!check.ok) {
    return NextResponse.json(
      { error: check.error || "Payment verification failed", pending: Boolean(check.pending) },
      { status: check.pending ? 202 : 400, headers: NO_STORE_HEADERS },
    );
  }

  const rec = createPassRecord(rail, txHash);
  rec.activationDigest = activationDigest(body.attempt);
  const claimed = await issuePass(rec).catch(() => null);
  if (claimed === null)
    return NextResponse.json(
      { pending: true, error: "Pass store unavailable. Save the transaction hash. Do not pay again." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  if (!claimed) {
    return NextResponse.json(
      { error: "This transaction has already been used to activate a Pass." },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }
  return activated(rec);
}

function activated(rec: ProPassRecord) {
  const token = signPassToken(rec.passId);
  const res = NextResponse.json(
    { ok: true, pass: rec, backupKey: token },
    { headers: NO_STORE_HEADERS },
  );
  res.cookies.set(PRO_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.DUSTZERO_LOCAL_MODE !== "1",
    maxAge: PRO_PLAN.durationDays * 86_400,
    path: "/",
  });
  return res;
}

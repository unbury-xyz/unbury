import crypto from "node:crypto";
import type { NextRequest } from "next/server";

export const HUMAN_COOKIE_NAME = "dz_human";
const HUMAN_SESSION_TTL_SEC = 10 * 60; // 10 minutes per verified IP

const EPHEMERAL_TURNSTILE_SECRET = crypto.randomBytes(32).toString("hex");

function getSigningSecret(): string {
  const configured =
    process.env.PRO_PASS_SECRET?.trim() || process.env.TURNSTILE_SECRET_KEY?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production" && process.env.DUSTZERO_LOCAL_MODE !== "1") {
    return EPHEMERAL_TURNSTILE_SECRET;
  }
  return "unbury-local-turnstile-secret";
}

function ipFingerprint(ip: string): string {
  return crypto
    .createHash("sha256")
    .update(`ip:${ip}:${getSigningSecret()}`)
    .digest("hex")
    .slice(0, 16);
}

/**
 * Turnstile is automatically active whenever BOTH TURNSTILE_SECRET_KEY and
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY are configured (100% optional for local/self-hosted installs).
 */
export function isTurnstileEnabled(): boolean {
  return Boolean(
    process.env.TURNSTILE_SECRET_KEY?.trim() &&
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()
  );
}

export function signHumanCookie(ip: string): string {
  const exp = Math.floor(Date.now() / 1000) + HUMAN_SESSION_TTL_SEC;
  const payload = `${ipFingerprint(ip)}.${exp}`;
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyHumanCookie(cookieVal: string | undefined, ip: string): boolean {
  if (!cookieVal) return false;
  const parts = cookieVal.split(".");
  if (parts.length !== 3) return false;
  const [fp, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  if (fp !== ipFingerprint(ip)) return false;

  const expected = crypto
    .createHmac("sha256", getSigningSecret())
    .update(`${fp}.${expStr}`)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function buildHumanSetCookieHeader(ip: string): string {
  const value = signHumanCookie(ip);
  const secure =
    process.env.NODE_ENV === "production" && process.env.DUSTZERO_LOCAL_MODE !== "1"
      ? "; Secure"
      : "";
  return `${HUMAN_COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${HUMAN_SESSION_TTL_SEC}${secure}`;
}

export async function verifyTurnstileToken(
  token: string,
  remoteIp: string
): Promise<{ ok: boolean; error?: string }> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return { ok: true };
  if (!token || token.length < 10) {
    return { ok: false, error: "Please complete the human verification check first." };
  }

  try {
    const body = new URLSearchParams({
      secret,
      response: token,
      ...(remoteIp && remoteIp !== "local" ? { remoteip: remoteIp } : {}),
    });
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, error: "Verification service temporarily unavailable. Please retry." };
    }
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (data.success) return { ok: true };
    return {
      ok: false,
      error: "Human verification expired or failed — please check the box again.",
    };
  } catch {
    return { ok: false, error: "Verification timeout — please retry." };
  }
}

export interface TurnstileEnforcementResult {
  allowed: boolean;
  setCookieHeader?: string;
  error?: string;
}

/**
 * Enforces Cloudflare Turnstile for anonymous web scans whenever configured.
 * Paid Pro Pass holders and BYOK RPC users bypass Turnstile cleanly.
 */
export async function enforceTurnstileForScan(
  req: NextRequest,
  ip: string,
  bypass: boolean
): Promise<TurnstileEnforcementResult> {
  if (!isTurnstileEnabled() || bypass) {
    return { allowed: true };
  }

  // Fast path: human already passed Turnstile on this IP within the last 10 minutes
  const cookieVal = req.cookies.get(HUMAN_COOKIE_NAME)?.value;
  if (verifyHumanCookie(cookieVal, ip)) {
    return { allowed: true };
  }

  const token = (req.headers.get("x-turnstile-token") || "").trim();
  const check = await verifyTurnstileToken(token, ip);
  if (!check.ok) {
    return {
      allowed: false,
      error: check.error || "Please complete the Cloudflare verification check.",
    };
  }

  return {
    allowed: true,
    setCookieHeader: buildHumanSetCookieHeader(ip),
  };
}

import type { NextRequest } from "next/server";
import { resolveArchiveAlchemyKey, resolveArchiveSolanaRpc } from "@/config/chains";
import { parsePublicAddressList } from "@/lib/address";
import type { ParsedAddress, StarknetAddressScan, UnifiedScanSummary } from "./types";
import { buildDeterministicRecoveryReport, runAiOnChainDetective } from "./ai-detective";
import {
  PRO_COOKIE_NAME,
  getSettledWallets,
  settleCompleted,
  storePaidScanResult,
  resolveActiveProPass,
} from "@/lib/pro-pass";
import {
  checkDailyDeepLimit,
  checkRateLimit,
  extractClientIp,
  getRateLimitConfig,
} from "@/lib/rate-limit";
import { enforceTurnstileForScan } from "@/lib/turnstile";
import { buildSummary } from "./summary";
export async function assembleUnifiedSummary(params: Parameters<typeof buildSummary>[0]) {
  return buildSummary(params);
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

export const STARKNET_FELT252_PRIME =
  0x0800000000000011000000000000000000000000000000000000000000000001n;

export function isValidStarknetFelt252(addr: string): boolean {
  try {
    const value = BigInt(addr);
    return value >= 0n && value < STARKNET_FELT252_PRIME;
  } catch {
    return false;
  }
}

export function emptyStarknetScanStub(address: string): StarknetAddressScan {
  return {
    address,
    strkGasBalance: 0,
    needsPaymaster: false,
    tokens: [],
    lpPositions: [],
    defiPositions: [],
    totalLiquidUsd: 0,
    totalLpUsd: 0,
    totalDefiUsd: 0,
    totalUsd: 0,
    errors: [],
  };
}

export interface PreparedScanContext {
  ok: true;
  addresses: ParsedAddress[];
  rpcMode: "free" | "byok" | "server_quota" | "pro_pass";
  deepHistoryEnabled: boolean;
  archiveAlchemyKey: string;
  archiveSolanaRpc: string | null;
  openseaApiKey: string;
  deepHistoryNote?: string;
  rlRemaining: number;
  turnstileSetCookie?: string;
  paid?: { passId: string; job: string };
  paidSession?: { passId: string; job: string };
  settledArchiveWallets?: Set<string>;
  startedAt: number;
}

const MAX_SCAN_PAYLOAD_BYTES = 64 * 1024;

export interface RejectedScanContext {
  ok: false;
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}

/**
 * Shared validation, rate-limiting, Cloudflare Turnstile check, and Pro Pass credit
 * preflight used identically by both `/api/scan` and `/api/scan/stream`.
 */
export async function prepareScanRequest(
  req: NextRequest,
): Promise<PreparedScanContext | RejectedScanContext> {
  const startedAt = Date.now();
  const ip = extractClientIp(req.headers);
  const rl = await checkRateLimit(`scan:${ip}`);
  if (!rl.allowed) {
    return {
      ok: false,
      status: 429,
      body: {
        error: `Rate limit reached. Please wait ${rl.retryAfterSec}s before scanning again.`,
      },
      headers: { "Retry-After": String(rl.retryAfterSec) },
    };
  }

  const contentLength = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_SCAN_PAYLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      body: { error: "Request payload too large (max 64 KB)." },
    };
  }

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return { ok: false, status: 400, body: { error: "Invalid JSON payload" } };
  }

  if (Buffer.byteLength(rawBody, "utf8") > MAX_SCAN_PAYLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      body: { error: "Request payload too large (max 64 KB)." },
    };
  }

  let body: { text?: string; addresses?: string[]; deepHistory?: boolean };
  try {
    const parsedJson = JSON.parse(rawBody);
    if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
      return { ok: false, status: 400, body: { error: "Invalid JSON payload" } };
    }
    body = parsedJson as { text?: string; addresses?: string[]; deepHistory?: boolean };
  } catch {
    return { ok: false, status: 400, body: { error: "Invalid JSON payload" } };
  }

  const requestedDeep = Boolean(body.deepHistory);
  const rawText =
    typeof body.text === "string"
      ? body.text
      : Array.isArray(body.addresses)
        ? body.addresses.filter((x): x is string => typeof x === "string").join("\n")
        : "";

  if (Buffer.byteLength(rawText, "utf8") > MAX_SCAN_PAYLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      body: { error: "Address input too large (max 64 KB)." },
    };
  }

  const parsed = parsePublicAddressList(rawText);

  if (parsed.seedWarning) {
    return {
      ok: false,
      status: 400,
      body: {
        error:
          "NEVER paste seed phrases or private keys into a web app! Unbury Web Scan only accepts public wallet addresses.",
      },
    };
  }

  if (parsed.addresses.length === 0) {
    return {
      ok: false,
      status: 400,
      body: {
        error:
          "No valid public addresses detected. Paste EVM (0x...), Solana, Bitcoin (bc1/3/1), Starknet/Sui/Aptos (0x64), or Cosmos (cosmos1/celestia1/osmo1/inj1/sei1).",
      },
    };
  }

  const activePro = await resolveActiveProPass(
    req.cookies.get(PRO_COOKIE_NAME)?.value,
    req.headers.get("x-pro-token"),
  );
  const { freeMaxAddresses, proMaxAddresses } = getRateLimitConfig();
  const maxAllowed = activePro ? Math.min(activePro.maxWallets, proMaxAddresses) : freeMaxAddresses;
  const cap = requestedDeep && !activePro ? Math.min(5, maxAllowed) : maxAllowed;
  if (parsed.addresses.length > cap) {
    return {
      ok: false,
      status: 400,
      body: {
        error: activePro
          ? `Deep Research Pass supports up to ${cap} addresses per batch scan.`
          : `Free scan supports up to ${freeMaxAddresses} wallets at once. Unlock Deep Research ($3 for 50 EVM/Solana archive credits) for up to ${proMaxAddresses} wallets.`,
        upgradeRequired: !activePro,
      },
    };
  }

  const userAlchemyKey = req.headers.get("x-user-alchemy-key");
  const userSolanaRpc = req.headers.get("x-user-solana-rpc");
  const openseaApiKey =
    req.headers.get("x-user-opensea-key")?.trim() || process.env.OPENSEA_API_KEY?.trim() || "";
  const byokAlchemy = resolveArchiveAlchemyKey(userAlchemyKey, false);
  const byokSolana = resolveArchiveSolanaRpc(userSolanaRpc, userAlchemyKey, false);
  const hasByok = Boolean(byokAlchemy || byokSolana);

  // Cloudflare Turnstile anti-bot shield (bypassed ONLY for cryptographically verified Pro Pass)
  const turnstileCheck = await enforceTurnstileForScan(req, ip, Boolean(activePro));
  if (!turnstileCheck.allowed) {
    return {
      ok: false,
      status: 403,
      body: {
        error: turnstileCheck.error || "Please complete the human verification check.",
        turnstileRequired: true,
      },
    };
  }

  let rpcMode: "free" | "byok" | "server_quota" | "pro_pass" = "free";
  let deepHistoryEnabled = false;
  let archiveAlchemyKey = "";
  let archiveSolanaRpc: string | null = null;
  let deepHistoryNote: string | undefined;
  let paid: PreparedScanContext["paid"];
  let paidSession: PreparedScanContext["paidSession"];
  let settledArchiveWallets: Set<string> | undefined;
  const jobHeader = req.headers.get("x-scan-id") || "";
  const job = /^[a-z0-9-]{12,64}$/i.test(jobHeader) ? jobHeader : crypto.randomUUID();

  if (requestedDeep && parsed.addresses.some((a) => a.ecosystem === "solana" || a.ecosystem === "evm")) {
    if (hasByok) {
      rpcMode = "byok";
      deepHistoryEnabled = true;
      archiveAlchemyKey = byokAlchemy;
      archiveSolanaRpc = byokSolana;
    } else if (activePro) {
      const serverHasArchive = Boolean(
        (process.env.ALCHEMY_API_KEY || process.env.SOLANA_RPC_URL || "").trim(),
      );
      if (serverHasArchive) {
        archiveAlchemyKey = resolveArchiveAlchemyKey(null, true);
        archiveSolanaRpc = resolveArchiveSolanaRpc(null, null, true);
        const eligible = parsed.addresses.filter((a) =>
          a.ecosystem === "evm" ? archiveAlchemyKey : a.ecosystem === "solana" && archiveSolanaRpc,
        );
        const alreadySettled = eligible.length
          ? await getSettledWallets(
              activePro.passId,
              job,
              eligible.map((a) => a.normalized),
            )
          : new Set<string>();
        const freshEligible = eligible.filter((a) => !alreadySettled.has(a.normalized));
        if (freshEligible.length > activePro.creditsRemaining) {
          return {
            ok: false,
            status: 402,
            body: {
              error: `Only ${activePro.creditsRemaining} credits left for ${freshEligible.length} archive addresses.`,
              upgradeRequired: true,
            },
          };
        }
        if (freshEligible.length > 0) {
          rpcMode = "pro_pass";
          deepHistoryEnabled = true;
          paid = { passId: activePro.passId, job };
          paidSession = paid;
          if (alreadySettled.size > 0) {
            settledArchiveWallets = alreadySettled;
          }
        } else if (eligible.length > 0 && alreadySettled.size > 0) {
          // Allow recovering cached completed paid archive results for this scan session
          // while preventing replay from burning fresh archive RPC calls or double-charging.
          rpcMode = "pro_pass";
          archiveAlchemyKey = "";
          archiveSolanaRpc = null;
          paidSession = { passId: activePro.passId, job };
          settledArchiveWallets = alreadySettled;
        }
        if (eligible.length < parsed.addresses.length)
          deepHistoryNote = [
            deepHistoryNote,
            "Only supported EVM and Solana archives use credits. Other addresses use standard coverage.",
          ]
            .filter(Boolean)
            .join(" ");
      } else {
        deepHistoryNote =
          "Standard 100+ chain scan completed. Server Archive RPC is not configured on this instance.";
      }
    } else {
      const serverHasArchive = Boolean(
        (process.env.ALCHEMY_API_KEY || process.env.SOLANA_RPC_URL || "").trim(),
      );
      if (!serverHasArchive) {
        deepHistoryNote =
          "Standard scan completed. Add an Alchemy or Solana RPC key for archive coverage.";
      } else {
        const daily = await checkDailyDeepLimit(`deep:${ip}`);
        if (daily.allowed) {
          rpcMode = "server_quota";
          deepHistoryEnabled = true;
          archiveAlchemyKey = resolveArchiveAlchemyKey(null, true);
          archiveSolanaRpc = resolveArchiveSolanaRpc(null, null, true);
        } else {
          deepHistoryNote =
            daily.limit === 0
              ? "Unlock Deep Research ($3 for 50 archive credits on EVM and Solana) — or add your own RPC key."
              : `Daily free Deep Research preview (${daily.limit}/day) reached — ran full free scan instead. Unlock Deep Research ($3) for 50 EVM/Solana archive credits.`;
        }
      }
    }
  }

  return {
    ok: true,
    addresses: parsed.addresses,
    rpcMode,
    deepHistoryEnabled,
    archiveAlchemyKey,
    archiveSolanaRpc,
    openseaApiKey,
    deepHistoryNote,
    rlRemaining: rl.remaining,
    turnstileSetCookie: turnstileCheck.setCookieHeader,
    paid,
    paidSession,
    settledArchiveWallets,
    startedAt,
  };
}

export function completedWallets(s: UnifiedScanSummary) {
  const rows = [...s.evm, ...s.solana];
  return rows
    .filter(
      (r) => r.activityArchaeology?.enabled && !r.activityArchaeology.issues?.length && !r.errors.length,
    )
    .map((r) => r.address);
}

export function estimateScanCost(
  archiveCalls: number,
  tokens: { input: number; output: number } | undefined,
  rates: number[],
) {
  if (rates.length !== 3 || !rates.every((v) => Number.isFinite(v) && v >= 0)) return null;
  return (
    archiveCalls * rates[0] + ((tokens?.input || 0) * rates[1] + (tokens?.output || 0) * rates[2]) / 1e6
  );
}

export async function finishScan(
  req: NextRequest,
  prep: PreparedScanContext,
  s: UnifiedScanSummary,
  closed = () => false,
) {
  const done = completedWallets(s);
  const totalDeep = [...s.evm, ...s.solana].filter((r) => r.activityArchaeology).length;
  s.deepHistoryEnabled = [...s.evm, ...s.solana].some((r) => r.activityArchaeology?.enabled);
  if (totalDeep > done.length)
    s.deepHistoryNote = [
      s.deepHistoryNote,
      `Archive checks incomplete for ${totalDeep - done.length} wallet(s). No credit charged for these wallets.`,
    ]
      .filter(Boolean)
      .join(" ");
  if (req.signal.aborted || closed()) throw new Error("Scan cancelled");
  // Settle credits BEFORE invoking server-sponsored AI so zero-credit replays can never burn AI tokens.
  // Cache each completed paid archive wallet right as credits settle so an interrupted client can
  // recover its paid scan on retry with the same x-scan-id without paying again.
  s.creditsUsed = prep.paid ? await settleCompleted(prep.paid.passId, prep.paid.job, done) : 0;
  if (prep.paid && done.length > 0) {
    const doneSet = new Set(done);
    const completedRows = [...s.evm, ...s.solana].filter((r) => doneSet.has(r.address));
    await Promise.all(
      completedRows.map((row) =>
        storePaidScanResult(prep.paid!.passId, prep.paid!.job, row.address, row).catch(() => false),
      ),
    );
  }
  if (req.signal.aborted || closed()) throw new Error("Scan cancelled");
  const userAiKey = req.headers.get("x-user-ai-key");
  const isLocalDev = process.env.DUSTZERO_LOCAL_MODE === "1";
  const allowAiDetective =
    Boolean(userAiKey?.trim()) ||
    isLocalDev ||
    prep.rpcMode === "server_quota" ||
    (prep.rpcMode === "pro_pass" && (s.creditsUsed || 0) > 0);
  s.recoveryReport = allowAiDetective
    ? await runAiOnChainDetective(s, { userAiKey })
    : buildDeterministicRecoveryReport(s);
  const archiveCalls = [...s.evm, ...s.solana].reduce(
    (n, r) => n + (r.activityArchaeology?.requests || 0),
    0,
  );
  const tokens = s.recoveryReport.tokens;
  const rates = [
    process.env.ARCHIVE_REQUEST_USD,
    process.env.AI_INPUT_USD_PER_MILLION,
    process.env.AI_OUTPUT_USD_PER_MILLION,
  ].map((v) => (v?.trim() ? Number(v) : NaN));
  const estimatedVariableUsd = estimateScanCost(archiveCalls, tokens, rates);
  if (prep.deepHistoryEnabled)
    console.info(
      "unbury.scan",
      JSON.stringify({
        wallets: s.totalAddresses,
        credits: s.creditsUsed,
        completed: done.length,
        archiveCalls,
        tokens,
        estimatedVariableUsd,
        elapsedMs: Date.now() - prep.startedAt,
      }),
    );
}

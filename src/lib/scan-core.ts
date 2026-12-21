import type { NextRequest } from "next/server";
import { resolveArchiveAlchemyKey, resolveArchiveSolanaRpc } from "@/config/chains";
import { parsePublicAddressList } from "@/lib/address";
import { getCorePrices } from "@/lib/prices";
import {
  PRO_COOKIE_NAME,
  refundProCredits,
  reserveProCredits,
  resolveActiveProPass,
} from "@/lib/pro-pass";
import {
  checkDailyDeepLimit,
  checkRateLimit,
  extractClientIp,
  getRateLimitConfig,
} from "@/lib/rate-limit";
import { enforceTurnstileForScan } from "@/lib/turnstile";
import type {
  AptosAddressScan,
  BitcoinAddressScan,
  CosmosAddressScan,
  EvmAddressScan,
  ParsedAddress,
  SolanaAddressScan,
  StarknetAddressScan,
  SuiAddressScan,
  UnifiedScanSummary,
} from "@/lib/types";

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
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
  reservedPro?: { passId: string; amount: number };
}

export interface RejectedScanContext {
  ok: false;
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}

/**
 * Shared validation, rate-limiting, Cloudflare Turnstile check, and atomic Pro Pass credit
 * reservation used identically by both `/api/scan` and `/api/scan/stream`.
 */
export async function prepareScanRequest(
  req: NextRequest
): Promise<PreparedScanContext | RejectedScanContext> {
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

  let body: { text?: string; addresses?: string[]; deepHistory?: boolean };
  try {
    body = await req.json();
  } catch {
    return { ok: false, status: 400, body: { error: "Invalid JSON payload" } };
  }

  const requestedDeep = Boolean(body.deepHistory);
  const rawText =
    typeof body.text === "string"
      ? body.text
      : Array.isArray(body.addresses)
        ? body.addresses.join("\n")
        : "";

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
    req.headers.get("x-pro-token")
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
          : `Free scan supports up to ${freeMaxAddresses} wallets at once. Unlock Deep Research ($3 once for all 7 ecosystems) for up to ${proMaxAddresses} wallets.`,
        upgradeRequired: !activePro,
      },
    };
  }

  const userAlchemyKey = req.headers.get("x-user-alchemy-key");
  const userSolanaRpc = req.headers.get("x-user-solana-rpc");
  const openseaApiKey =
    req.headers.get("x-user-opensea-key")?.trim() ||
    process.env.OPENSEA_API_KEY?.trim() ||
    "";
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

  let rpcMode: "free" | "byok" | "server_quota" | "pro_pass" = activePro ? "pro_pass" : "free";
  let deepHistoryEnabled = false;
  let archiveAlchemyKey = "";
  let archiveSolanaRpc: string | null = null;
  let deepHistoryNote: string | undefined;
  let reservedPro: { passId: string; amount: number } | undefined;

  if (requestedDeep) {
    if (hasByok) {
      rpcMode = "byok";
      deepHistoryEnabled = true;
      archiveAlchemyKey = byokAlchemy;
      archiveSolanaRpc = byokSolana;
    } else if (activePro && activePro.creditsRemaining > 0) {
      const serverHasArchive = Boolean(
        (process.env.ALCHEMY_API_KEY || process.env.SOLANA_RPC_URL || "").trim()
      );
      if (serverHasArchive) {
        const reservation = await reserveProCredits(activePro.passId, parsed.addresses.length);
        if (!reservation.ok) {
          return {
            ok: false,
            status: 402,
            body: {
              error: `You have ${reservation.remaining} Deep Wallet credit${reservation.remaining === 1 ? "" : "s"} remaining, but pasted ${parsed.addresses.length} wallets.`,
              upgradeRequired: true,
            },
          };
        }
        rpcMode = "pro_pass";
        deepHistoryEnabled = true;
        archiveAlchemyKey = resolveArchiveAlchemyKey(null, true);
        archiveSolanaRpc = resolveArchiveSolanaRpc(null, null, true);
        reservedPro = { passId: activePro.passId, amount: parsed.addresses.length };
      } else {
        deepHistoryNote =
          "Standard 100+ chain scan completed. Server Archive RPC is not configured on this instance.";
      }
    } else {
      const serverHasArchive = Boolean(
        (process.env.ALCHEMY_API_KEY || process.env.SOLANA_RPC_URL || "").trim()
      );
      if (!serverHasArchive) {
        deepHistoryNote =
          "Standard free scan completed. Unlock Deep Research ($3 for all 7 ecosystems) or add a free Alchemy/Helius key in RPC settings.";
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
              ? "Unlock Deep Research ($3 once for all 7 ecosystems & up to 50 wallets) — or add your own RPC key."
              : `Daily free Deep Research preview (${daily.limit}/day) reached — ran full free scan instead. Unlock Deep Research ($3) for 50 credits across all chains.`;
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
    reservedPro,
  };
}

export async function rollbackReservedCreditsIfNeeded(
  reservedPro?: { passId: string; amount: number }
): Promise<void> {
  if (!reservedPro) return;
  try {
    await refundProCredits(reservedPro.passId, reservedPro.amount);
  } catch {
    // best-effort refund
  }
}

/**
 * Single source of truth for multi-chain USD totals and exact Hidden vs Regular Locked split.
 * Eliminates double-counting and prevents regular EVM DeFi locks from zeroing out claimable airdrops/rent.
 */
export async function assembleUnifiedSummary(params: {
  totalAddresses: number;
  deepHistoryEnabled: boolean;
  rpcMode: "free" | "byok" | "server_quota" | "pro_pass";
  deepHistoryNote?: string;
  evm: EvmAddressScan[];
  solana: SolanaAddressScan[];
  starknet: StarknetAddressScan[];
  bitcoin: BitcoinAddressScan[];
  sui: SuiAddressScan[];
  aptos: AptosAddressScan[];
  cosmos: CosmosAddressScan[];
}): Promise<UnifiedScanSummary> {
  const {
    totalAddresses,
    deepHistoryEnabled,
    rpcMode,
    deepHistoryNote,
    evm,
    solana,
    starknet,
    bitcoin,
    sui,
    aptos,
    cosmos,
  } = params;

  const prices = await getCorePrices().catch(() => ({ sui: 1.5 }));
  const suiPrice = Number(prices.sui || 1.5);

  const hyperliquidUsd = evm.reduce((s, r) => s + (r.hyperliquid?.totalUsd || 0), 0);
  const evmProtocolsUsd = evm.reduce((s, r) => s + (r.protocolsUsd || 0), 0);
  const evmHiddenUsd = evm.reduce((s, r) => s + (r.hiddenUsd || 0), 0);
  const evmNftOffersUsd = evm.reduce((s, r) => s + (r.nftOffersUsd || 0), 0);
  const solanaNftOffersUsd = solana.reduce((s, r) => s + (r.nftOffersUsd || 0), 0);
  const nftOffersUsd = evmNftOffersUsd + solanaNftOffersUsd;
  const evmAirdropsUsd = evm.reduce(
    (s, r) => s + (r.airdropsClaimableUsd || 0) + (r.airdropsVestingUsd || 0),
    0
  );
  const solanaAirdropsUsd = solana.reduce(
    (s, r) => s + (r.airdropsClaimableUsd || 0) + (r.airdropsVestingUsd || 0),
    0
  );
  const airdropsUsd = evmAirdropsUsd + solanaAirdropsUsd;
  const evmUsd = Math.max(
    0,
    evm.reduce((s, r) => s + r.totalUsd, 0) - hyperliquidUsd - evmNftOffersUsd - evmAirdropsUsd
  );
  const solanaLiquidUsd = solana.reduce((s, r) => s + r.solUsdValue + r.liquidTokensUsd, 0);
  const solanaRentUsd = solana.reduce((s, r) => s + r.reclaimableRentUsd, 0);
  const solanaRentSol = solana.reduce((s, r) => s + r.reclaimableRentSol, 0);
  const solanaEmptyAtas = solana.reduce((s, r) => s + r.emptyAtaCount, 0);
  const solanaBurnableDust = solana.reduce((s, r) => s + r.burnableDustCount, 0);
  const solanaJupLockedUsd = solana.reduce((s, r) => s + (r.jupLock?.usdValue || 0), 0);
  const solanaProtocolsUsd = solana.reduce((s, r) => s + r.protocolPositionsUsd, 0);
  const starknetLiquidUsd = starknet.reduce((s, r) => s + r.totalLiquidUsd, 0);
  const starknetLpUsd = starknet.reduce((s, r) => s + r.totalLpUsd, 0);
  const starknetDefiUsd = starknet.reduce((s, r) => s + r.totalDefiUsd, 0);
  const bitcoinUsd = bitcoin.reduce((s, r) => s + r.spendableUsd, 0);
  const suiUsd = sui.reduce((s, r) => s + r.totalUsd, 0);
  const aptosUsd = aptos.reduce((s, r) => s + r.totalUsd, 0);
  const cosmosUsd = cosmos.reduce((s, r) => s + r.totalUsd, 0);

  const totalFoundUsd =
    evmUsd +
    hyperliquidUsd +
    solanaLiquidUsd +
    solanaRentUsd +
    solanaJupLockedUsd +
    solanaProtocolsUsd +
    nftOffersUsd +
    airdropsUsd +
    starknetLiquidUsd +
    starknetLpUsd +
    starknetDefiUsd +
    bitcoinUsd +
    suiUsd +
    aptosUsd +
    cosmosUsd;

  // Split locked funds cleanly between Hidden/Unburied vs Regular Wallet/DeFi
  const evmVestingLockedUsd = evm.reduce((s, r) => s + (r.airdropsVestingUsd || 0), 0);
  const hlLockedUsd = evm.reduce(
    (s, r) => s + (r.hyperliquid ? r.hyperliquid.vaultsUsd + r.hyperliquid.stakedHypeUsd : 0),
    0
  );
  const solHiddenLockedUsd = solana.reduce(
    (s, r) =>
      s +
      (r.jupLock && !r.jupLock.isClaimableNow ? r.jupLock.usdValue : 0) +
      (r.airdropsVestingUsd || 0) +
      r.protocolPositions
        .filter((p) => p.isLocked || p.stakeAction?.kind === "deactivate")
        .reduce((a, p) => a + p.totalUsd, 0),
    0
  );
  const lockedHiddenUsd = evmVestingLockedUsd + hlLockedUsd + solHiddenLockedUsd;

  const evmDefiLockedUsd = evm.reduce(
    (s, r) => s + r.protocols.filter((p) => p.isLocked).reduce((a, p) => a + p.usdValue, 0),
    0
  );
  const cosmosLockedUsd = cosmos.reduce(
    (s, r) => s + (r.stakedAmount + r.unbondingAmount) * r.priceUsd,
    0
  );
  const suiLockedUsd = sui.reduce((s, r) => s + r.stakedSui * suiPrice, 0);
  const lockedRegularUsd = evmDefiLockedUsd + cosmosLockedUsd + suiLockedUsd;

  const lockedUsd = Math.min(totalFoundUsd, lockedHiddenUsd + lockedRegularUsd);
  const withdrawableNowUsd = Math.max(0, totalFoundUsd - lockedUsd);

  return {
    scannedAt: new Date().toISOString(),
    deepHistoryEnabled,
    rpcMode,
    deepHistoryNote,
    totalAddresses,
    totalFoundUsd,
    withdrawableNowUsd,
    lockedUsd,
    lockedHiddenUsd,
    lockedRegularUsd,
    evmUsd,
    evmProtocolsUsd,
    evmHiddenUsd,
    hyperliquidUsd,
    solanaLiquidUsd,
    solanaRentUsd,
    solanaRentSol,
    solanaEmptyAtas,
    solanaBurnableDust,
    solanaJupLockedUsd,
    solanaProtocolsUsd,
    nftOffersUsd,
    airdropsUsd,
    starknetLiquidUsd,
    starknetLpUsd,
    starknetDefiUsd,
    bitcoinUsd,
    suiUsd,
    aptosUsd,
    cosmosUsd,
    evm,
    solana,
    starknet,
    bitcoin,
    sui,
    aptos,
    cosmos,
  };
}

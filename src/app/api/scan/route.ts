import { NextRequest, NextResponse } from "next/server";
import { resolveArchiveAlchemyKey, resolveArchiveSolanaRpc } from "@/config/chains";
import { parsePublicAddressList } from "@/lib/address";
import {
  PRO_COOKIE_NAME,
  consumeProCredits,
  resolveActiveProPass,
} from "@/lib/pro-pass";
import {
  checkDailyDeepLimit,
  checkRateLimit,
  extractClientIp,
  getRateLimitConfig,
} from "@/lib/rate-limit";
import { scanAptosAddress } from "@/lib/scanners/aptos";
import { scanBitcoinAddress } from "@/lib/scanners/bitcoin";
import { scanCosmosAddress } from "@/lib/scanners/cosmos";
import { scanEvmAddress } from "@/lib/scanners/evm";
import { scanSolanaAddress } from "@/lib/scanners/solana";
import { scanStarknetAddress } from "@/lib/scanners/starknet";
import { scanSuiAddress } from "@/lib/scanners/sui";
import { runAiOnChainDetective } from "@/lib/ai-detective";
import { enforceTurnstileForScan } from "@/lib/turnstile";
import type {
  AptosAddressScan,
  StarknetAddressScan,
  SuiAddressScan,
  UnifiedScanSummary,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function mapWithConcurrency<T, R>(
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

export async function POST(req: NextRequest) {
  const ip = extractClientIp(req.headers);
  const rl = checkRateLimit(`scan:${ip}`);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Rate limit reached. Please wait ${rl.retryAfterSec}s before scanning again.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSec) },
      }
    );
  }

  let body: { text?: string; addresses?: string[]; deepHistory?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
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
    return NextResponse.json(
      {
        error:
          "NEVER paste seed phrases or private keys into a web app! DustZero Web Scan only accepts public wallet addresses.",
      },
      { status: 400 }
    );
  }

  if (parsed.addresses.length === 0) {
    return NextResponse.json(
      {
        error:
          "No valid public addresses detected. Paste EVM (0x...), Solana, Bitcoin (bc1/3/1), Starknet/Sui/Aptos (0x64), or Cosmos (cosmos1/celestia1/osmo1/inj1/sei1).",
      },
      { status: 400 }
    );
  }

  const activePro = await resolveActiveProPass(
    req.cookies.get(PRO_COOKIE_NAME)?.value,
    req.headers.get("x-pro-token")
  );
  const { freeMaxAddresses, proMaxAddresses } = getRateLimitConfig();
  const maxAllowed = activePro ? Math.min(activePro.maxWallets, proMaxAddresses) : freeMaxAddresses;
  const cap = requestedDeep && !activePro ? Math.min(5, maxAllowed) : maxAllowed;
  if (parsed.addresses.length > cap) {
    return NextResponse.json(
      {
        error: activePro
          ? `Deep Research Pass supports up to ${cap} addresses per batch scan.`
          : `Free scan supports up to ${freeMaxAddresses} wallets at once. Unlock Deep Research ($3 once for all 7 ecosystems) for up to ${proMaxAddresses} wallets.`,
        upgradeRequired: !activePro,
      },
      { status: 400 }
    );
  }

  // Optional BYOK keys passed strictly per-request in headers (never logged or persisted)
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
    return NextResponse.json(
      {
        error: turnstileCheck.error || "Please complete the human verification check.",
        turnstileRequired: true,
      },
      { status: 403 }
    );
  }

  let rpcMode: "free" | "byok" | "server_quota" | "pro_pass" = activePro ? "pro_pass" : "free";
  let deepHistoryEnabled = false;
  let archiveAlchemyKey = "";
  let archiveSolanaRpc: string | null = null;
  let deepHistoryNote: string | undefined;

  if (requestedDeep) {
    if (hasByok) {
      rpcMode = "byok";
      deepHistoryEnabled = true;
      archiveAlchemyKey = byokAlchemy;
      archiveSolanaRpc = byokSolana;
    } else if (activePro && activePro.creditsRemaining > 0) {
      if (activePro.creditsRemaining < parsed.addresses.length) {
        return NextResponse.json(
          {
            error: `You have ${activePro.creditsRemaining} Deep Wallet credit${activePro.creditsRemaining === 1 ? "" : "s"} remaining, but pasted ${parsed.addresses.length} wallets.`,
            upgradeRequired: true,
          },
          { status: 402 }
        );
      }
      const serverHasArchive = Boolean(
        (process.env.ALCHEMY_API_KEY || process.env.SOLANA_RPC_URL || "").trim()
      );
      if (serverHasArchive) {
        rpcMode = "pro_pass";
        deepHistoryEnabled = true;
        archiveAlchemyKey = resolveArchiveAlchemyKey(null, true);
        archiveSolanaRpc = resolveArchiveSolanaRpc(null, null, true);
        await consumeProCredits(activePro.passId, parsed.addresses.length);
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
        const daily = checkDailyDeepLimit(`deep:${ip}`);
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

  const evmAddrs = parsed.addresses
    .filter((a) => a.ecosystem === "evm")
    .map((a) => a.normalized);
  const solAddrs = parsed.addresses
    .filter((a) => a.ecosystem === "solana")
    .map((a) => a.normalized);
  const btcAddrs = parsed.addresses
    .filter((a) => a.ecosystem === "bitcoin")
    .map((a) => a.normalized);
  const cosmosItems = parsed.addresses.filter((a) => a.ecosystem === "cosmos");
  const explicitSn = parsed.addresses
    .filter((a) => a.ecosystem === "starknet")
    .map((a) => a.normalized);
  const explicitSui = parsed.addresses
    .filter((a) => a.ecosystem === "sui")
    .map((a) => a.normalized);
  const explicitApt = parsed.addresses
    .filter((a) => a.ecosystem === "aptos")
    .map((a) => a.normalized);
  const hex64Addrs = parsed.addresses
    .filter((a) => a.ecosystem === "hex64")
    .map((a) => a.normalized);

  const [
    evm,
    solana,
    bitcoin,
    cosmos,
    snExplicitRes,
    suiExplicitRes,
    aptExplicitRes,
    hex64Resolved,
  ] = await Promise.all([
    mapWithConcurrency(evmAddrs, 2, (addr) =>
      scanEvmAddress(addr, {
        deepHistory: deepHistoryEnabled,
        archiveAlchemyKey,
        openseaApiKey,
      })
    ),
    mapWithConcurrency(solAddrs, 2, (addr) =>
      scanSolanaAddress(addr, {
        deepHistory: deepHistoryEnabled,
        archiveSolanaRpc,
      })
    ),
    mapWithConcurrency(btcAddrs, 3, (addr) => scanBitcoinAddress(addr)),
    mapWithConcurrency(cosmosItems, 4, (item) =>
      scanCosmosAddress(item.normalized, item.cosmosChainKey)
    ),
    mapWithConcurrency(explicitSn, 3, (addr) => scanStarknetAddress(addr)),
    mapWithConcurrency(explicitSui, 4, (addr) => scanSuiAddress(addr)),
    mapWithConcurrency(explicitApt, 4, (addr) => scanAptosAddress(addr)),
    mapWithConcurrency(hex64Addrs, 3, async (addr) => {
      const [sn, sui, apt] = await Promise.all([
        scanStarknetAddress(addr),
        scanSuiAddress(addr),
        scanAptosAddress(addr),
      ]);
      return { sn, sui, apt };
    }),
  ]);

  const starknet: StarknetAddressScan[] = [...snExplicitRes];
  const sui: SuiAddressScan[] = [...suiExplicitRes];
  const aptos: AptosAddressScan[] = [...aptExplicitRes];

  for (const h of hex64Resolved) {
    const hasSn =
      h.sn.totalUsd > 0 ||
      h.sn.tokens.length > 0 ||
      h.sn.lpPositions.length > 0 ||
      h.sn.defiPositions.length > 0;
    const hasSui = h.sui.totalUsd > 0 || h.sui.tokens.length > 0 || h.sui.stakedSui > 0;
    const hasApt = h.apt.totalUsd > 0 || h.apt.tokens.length > 0;
    if (hasSn) starknet.push(h.sn);
    if (hasSui) sui.push(h.sui);
    if (hasApt) aptos.push(h.apt);
    if (!hasSn && !hasSui && !hasApt) starknet.push(h.sn);
  }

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
  const evmUsd =
    evm.reduce((s, r) => s + r.totalUsd, 0) - hyperliquidUsd - evmNftOffersUsd - evmAirdropsUsd;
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

  const evmLockedUsd = evm.reduce(
    (s, r) =>
      s +
      r.protocols.filter((p) => p.isLocked).reduce((a, p) => a + p.usdValue, 0) +
      (r.airdropsVestingUsd || 0),
    0
  );
  const solLockedUsd = solana.reduce(
    (s, r) =>
      s +
      (r.jupLock && !r.jupLock.isClaimableNow ? r.jupLock.usdValue : 0) +
      (r.airdropsVestingUsd || 0),
    0
  );
  const cosmosLockedUsd = cosmos.reduce(
    (s, r) => s + (r.stakedAmount + r.unbondingAmount) * r.priceUsd,
    0
  );
  const lockedUsd = Math.min(totalFoundUsd, evmLockedUsd + solLockedUsd + cosmosLockedUsd);
  const withdrawableNowUsd = Math.max(0, totalFoundUsd - lockedUsd);

  const summary: UnifiedScanSummary = {
    scannedAt: new Date().toISOString(),
    deepHistoryEnabled,
    rpcMode,
    deepHistoryNote,
    totalAddresses: parsed.addresses.length,
    totalFoundUsd,
    withdrawableNowUsd,
    lockedUsd,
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

  summary.recoveryReport = await runAiOnChainDetective(summary, {
    userAiKey: req.headers.get("x-user-ai-key"),
  });

  const resHeaders: Record<string, string> = {
    "X-RateLimit-Remaining": String(rl.remaining),
  };
  if (turnstileCheck.setCookieHeader) {
    resHeaders["Set-Cookie"] = turnstileCheck.setCookieHeader;
  }

  return NextResponse.json(summary, {
    headers: resHeaders,
  });
}

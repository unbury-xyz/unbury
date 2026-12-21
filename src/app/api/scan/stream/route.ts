import { NextRequest } from "next/server";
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
  BitcoinAddressScan,
  CosmosAddressScan,
  EvmAddressScan,
  SolanaAddressScan,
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

/**
 * Real-time SSE Streaming Multi-Chain Scan Endpoint.
 * Emits authentic live progress events as EACH ecosystem resolves on-chain so the
 * DustZero Radar & Telemetry UI animates true live discoveries (zero fake loaders!).
 */
export async function POST(req: NextRequest) {
  const ip = extractClientIp(req.headers);
  const rl = checkRateLimit(`scan:${ip}`);
  if (!rl.allowed) {
    return Response.json(
      { error: `Rate limit reached. Please wait ${rl.retryAfterSec}s before scanning again.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let body: { text?: string; addresses?: string[]; deepHistory?: boolean };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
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
    return Response.json(
      {
        error:
          "NEVER paste seed phrases or private keys into a web app! DustZero Web Scan only accepts public wallet addresses.",
      },
      { status: 400 }
    );
  }
  if (parsed.addresses.length === 0) {
    return Response.json(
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
    return Response.json(
      {
        error: activePro
          ? `Deep Research Pass supports up to ${cap} addresses per batch scan.`
          : `Free scan supports up to ${freeMaxAddresses} wallets at once. Unlock Deep Research ($3 once for all 7 ecosystems) for up to ${proMaxAddresses} wallets.`,
        upgradeRequired: !activePro,
      },
      { status: 400 }
    );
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
    return Response.json(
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
        return Response.json(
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

  const evmAddrs = parsed.addresses.filter((a) => a.ecosystem === "evm").map((a) => a.normalized);
  const solAddrs = parsed.addresses.filter((a) => a.ecosystem === "solana").map((a) => a.normalized);
  const btcAddrs = parsed.addresses.filter((a) => a.ecosystem === "bitcoin").map((a) => a.normalized);
  const cosmosItems = parsed.addresses.filter((a) => a.ecosystem === "cosmos");
  const explicitSn = parsed.addresses.filter((a) => a.ecosystem === "starknet").map((a) => a.normalized);
  const explicitSui = parsed.addresses.filter((a) => a.ecosystem === "sui").map((a) => a.normalized);
  const explicitApt = parsed.addresses.filter((a) => a.ecosystem === "aptos").map((a) => a.normalized);
  const hex64Addrs = parsed.addresses.filter((a) => a.ecosystem === "hex64").map((a) => a.normalized);

  const activeJobs: Array<{ key: string; label: string; count: number }> = [];
  if (evmAddrs.length) activeJobs.push({ key: "evm", label: "EVM 100+ & DeFi", count: evmAddrs.length });
  if (solAddrs.length) activeJobs.push({ key: "solana", label: "Solana Rent & PDAs", count: solAddrs.length });
  if (btcAddrs.length) activeJobs.push({ key: "bitcoin", label: "Bitcoin UTXOs", count: btcAddrs.length });
  if (explicitSn.length || hex64Addrs.length) {
    activeJobs.push({
      key: "starknet",
      label: "Starknet DeFi",
      count: explicitSn.length + hex64Addrs.length,
    });
  }
  if (explicitSui.length || hex64Addrs.length) {
    activeJobs.push({
      key: "sui",
      label: "Sui GraphQL",
      count: explicitSui.length + hex64Addrs.length,
    });
  }
  if (explicitApt.length || hex64Addrs.length) {
    activeJobs.push({
      key: "aptos",
      label: "Aptos Coins",
      count: explicitApt.length + hex64Addrs.length,
    });
  }
  if (cosmosItems.length) {
    activeJobs.push({ key: "cosmos", label: "Cosmos IBC", count: cosmosItems.length });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // stream closed by client
        }
      };

      const t0 = Date.now();
      send({
        type: "start",
        totalAddresses: parsed.addresses.length,
        deepHistoryEnabled,
        rpcMode,
        jobs: activeJobs,
      });

      let evm: EvmAddressScan[] = [];
      let solana: SolanaAddressScan[] = [];
      let bitcoin: BitcoinAddressScan[] = [];
      let cosmos: CosmosAddressScan[] = [];
      let snExplicitRes: StarknetAddressScan[] = [];
      let suiExplicitRes: SuiAddressScan[] = [];
      let aptExplicitRes: AptosAddressScan[] = [];
      let hex64Resolved: Array<{
        sn: StarknetAddressScan;
        sui: SuiAddressScan;
        apt: AptosAddressScan;
      }> = [];

      try {
        await Promise.all([
          evmAddrs.length
            ? mapWithConcurrency(evmAddrs, 2, (addr) =>
                scanEvmAddress(addr, {
                  deepHistory: deepHistoryEnabled,
                  archiveAlchemyKey,
                  openseaApiKey,
                })
              ).then((res) => {
                evm = res;
                const usd = res.reduce((s, r) => s + r.totalUsd, 0);
                const chains = res.reduce((s, r) => s + r.chainsWithBalance, 0);
                const defi = res.reduce(
                  (s, r) => s + r.protocols.length + (r.hiddenPositions?.length || 0),
                  0
                );
                const liveNftCount = res.reduce(
                  (s, r) => s + r.nftOffers.filter((o) => o.isLiveOffer).length,
                  0
                );
                const parts = [`${chains} active chains`];
                if (defi > 0) parts.push(`${defi} DeFi/hidden`);
                if (liveNftCount > 0) parts.push(`${liveNftCount} NFT bids`);
                send({
                  type: "progress",
                  key: "evm",
                  foundUsd: usd,
                  detail: parts.join(" · "),
                  elapsedMs: Date.now() - t0,
                });
              })
            : Promise.resolve(),

          solAddrs.length
            ? mapWithConcurrency(solAddrs, 2, (addr) =>
                scanSolanaAddress(addr, { deepHistory: deepHistoryEnabled, archiveSolanaRpc })
              ).then((res) => {
                solana = res;
                const usd = res.reduce((s, r) => s + r.totalRecoverableUsd, 0);
                const rentSol = res.reduce((s, r) => s + r.reclaimableRentSol, 0);
                const liveNftCount = res.reduce((s, r) => s + r.nftOffers.length, 0);
                const parts: string[] = [];
                if (rentSol > 0) parts.push(`+${rentSol.toFixed(4)} SOL rent`);
                else parts.push(`${res.reduce((s, r) => s + r.totalTokenAccounts, 0)} accounts`);
                if (liveNftCount > 0) parts.push(`${liveNftCount} NFT offers`);
                send({
                  type: "progress",
                  key: "solana",
                  foundUsd: usd,
                  detail: parts.join(" · "),
                  elapsedMs: Date.now() - t0,
                });
              })
            : Promise.resolve(),

          btcAddrs.length
            ? mapWithConcurrency(btcAddrs, 3, (addr) => scanBitcoinAddress(addr)).then((res) => {
                bitcoin = res;
                const usd = res.reduce((s, r) => s + r.spendableUsd, 0);
                const utxos = res.reduce((s, r) => s + r.totalUtxos, 0);
                const ins = res.reduce((s, r) => s + (r.inscriptionsCount || 0), 0);
                const runesCount = res.reduce((s, r) => s + (r.runes?.length || 0), 0);
                const parts = [`${utxos} UTXOs`];
                if (ins > 0) parts.push(`${ins} inscriptions`);
                if (runesCount > 0) parts.push(`${runesCount} Runes`);
                send({
                  type: "progress",
                  key: "bitcoin",
                  foundUsd: usd,
                  detail: parts.join(" · "),
                  elapsedMs: Date.now() - t0,
                });
              })
            : Promise.resolve(),

          cosmosItems.length
            ? mapWithConcurrency(cosmosItems, 4, (item) =>
                scanCosmosAddress(item.normalized, item.cosmosChainKey)
              ).then((res) => {
                cosmos = res;
                const usd = res.reduce((s, r) => s + r.totalUsd, 0);
                send({
                  type: "progress",
                  key: "cosmos",
                  foundUsd: usd,
                  detail: `${res.length} IBC address${res.length === 1 ? "" : "es"}`,
                  elapsedMs: Date.now() - t0,
                });
              })
            : Promise.resolve(),

          explicitSn.length
            ? mapWithConcurrency(explicitSn, 3, (addr) => scanStarknetAddress(addr)).then((res) => {
                snExplicitRes = res;
                if (hex64Addrs.length === 0) {
                  send({
                    type: "progress",
                    key: "starknet",
                    foundUsd: res.reduce((s, r) => s + r.totalUsd, 0),
                    detail: `${res.reduce((s, r) => s + r.tokens.length + r.defiPositions.length, 0)} items`,
                    elapsedMs: Date.now() - t0,
                  });
                }
              })
            : Promise.resolve(),

          explicitSui.length
            ? mapWithConcurrency(explicitSui, 4, (addr) => scanSuiAddress(addr)).then((res) => {
                suiExplicitRes = res;
                if (hex64Addrs.length === 0) {
                  send({
                    type: "progress",
                    key: "sui",
                    foundUsd: res.reduce((s, r) => s + r.totalUsd, 0),
                    detail: `${res.length} checked`,
                    elapsedMs: Date.now() - t0,
                  });
                }
              })
            : Promise.resolve(),

          explicitApt.length
            ? mapWithConcurrency(explicitApt, 4, (addr) => scanAptosAddress(addr)).then((res) => {
                aptExplicitRes = res;
                if (hex64Addrs.length === 0) {
                  send({
                    type: "progress",
                    key: "aptos",
                    foundUsd: res.reduce((s, r) => s + r.totalUsd, 0),
                    detail: `${res.length} checked`,
                    elapsedMs: Date.now() - t0,
                  });
                }
              })
            : Promise.resolve(),

          hex64Addrs.length
            ? mapWithConcurrency(hex64Addrs, 3, async (addr) => {
                const [sn, sui, apt] = await Promise.all([
                  scanStarknetAddress(addr),
                  scanSuiAddress(addr),
                  scanAptosAddress(addr),
                ]);
                return { sn, sui, apt };
              }).then((res) => {
                hex64Resolved = res;
                send({
                  type: "progress",
                  key: "starknet",
                  foundUsd:
                    snExplicitRes.reduce((s, r) => s + r.totalUsd, 0) +
                    res.reduce((s, r) => s + r.sn.totalUsd, 0),
                  detail: "Tokens & DeFi checked",
                  elapsedMs: Date.now() - t0,
                });
                send({
                  type: "progress",
                  key: "sui",
                  foundUsd:
                    suiExplicitRes.reduce((s, r) => s + r.totalUsd, 0) +
                    res.reduce((s, r) => s + r.sui.totalUsd, 0),
                  detail: "GraphQL checked",
                  elapsedMs: Date.now() - t0,
                });
                send({
                  type: "progress",
                  key: "aptos",
                  foundUsd:
                    aptExplicitRes.reduce((s, r) => s + r.totalUsd, 0) +
                    res.reduce((s, r) => s + r.apt.totalUsd, 0),
                  detail: "Resources checked",
                  elapsedMs: Date.now() - t0,
                });
              })
            : Promise.resolve(),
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
          evm.reduce((s, r) => s + r.totalUsd, 0) -
          hyperliquidUsd -
          evmNftOffersUsd -
          evmAirdropsUsd;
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

        send({ type: "complete", summary, elapsedMs: Date.now() - t0 });
      } catch (e) {
        send({
          type: "error",
          error: e instanceof Error ? e.message : "Unexpected scan failure",
        });
      } finally {
        controller.close();
      }
    },
  });

  const streamHeaders: Record<string, string> = {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-ratelimit-remaining": String(rl.remaining),
  };
  if (turnstileCheck.setCookieHeader) {
    streamHeaders["set-cookie"] = turnstileCheck.setCookieHeader;
  }

  return new Response(stream, {
    headers: streamHeaders,
  });
}

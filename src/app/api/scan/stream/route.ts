import { NextRequest } from "next/server";

import { getPaidScanResult } from "@/lib/pro-pass";
import {
  assembleUnifiedSummary,
  emptyStarknetScanStub,
  finishScan,
  isValidStarknetFelt252,
  mapWithConcurrency,
  prepareScanRequest,
} from "@/lib/scan-core";
import { scanAptosAddress } from "@/lib/scanners/aptos";
import { scanBitcoinAddress } from "@/lib/scanners/bitcoin";
import { scanCosmosAddress } from "@/lib/scanners/cosmos";
import { scanEvmAddress } from "@/lib/scanners/evm";
import { scanSolanaAddress } from "@/lib/scanners/solana";
import { scanStarknetAddress } from "@/lib/scanners/starknet";
import { scanSuiAddress } from "@/lib/scanners/sui";
import type {
  AptosAddressScan,
  BitcoinAddressScan,
  CosmosAddressScan,
  EvmAddressScan,
  SolanaAddressScan,
  StarknetAddressScan,
  SuiAddressScan,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Real-time SSE Streaming Multi-Chain Scan Endpoint.
 * Emits live progress events as each ecosystem resolves on-chain so the
 * Unbury Radar & Telemetry UI animates authentic live discoveries.
 */
export async function POST(req: NextRequest) {
  const prep = await prepareScanRequest(req);
  if (!prep.ok) {
    return Response.json(prep.body, {
      status: prep.status,
      headers: { "Cache-Control": "private, no-store", ...prep.headers },
    });
  }

  const {
    addresses,
    rpcMode,
    deepHistoryEnabled,
    archiveAlchemyKey,
    archiveSolanaRpc,
    openseaApiKey,
    deepHistoryNote,
    rlRemaining,
    turnstileSetCookie,
    paidSession,
    settledArchiveWallets,
  } = prep;

  const evmAddrs = addresses.filter((a) => a.ecosystem === "evm").map((a) => a.normalized);
  const solAddrs = addresses.filter((a) => a.ecosystem === "solana").map((a) => a.normalized);
  const btcAddrs = addresses.filter((a) => a.ecosystem === "bitcoin").map((a) => a.normalized);
  const cosmosItems = addresses.filter((a) => a.ecosystem === "cosmos");
  const explicitSn = addresses.filter((a) => a.ecosystem === "starknet").map((a) => a.normalized);
  const explicitSui = addresses.filter((a) => a.ecosystem === "sui").map((a) => a.normalized);
  const explicitApt = addresses.filter((a) => a.ecosystem === "aptos").map((a) => a.normalized);
  const hex64Addrs = addresses.filter((a) => a.ecosystem === "hex64").map((a) => a.normalized);
  const starknetHex64Count = hex64Addrs.filter(isValidStarknetFelt252).length;

  const activeJobs: Array<{ key: string; label: string; count: number }> = [];
  if (evmAddrs.length) activeJobs.push({ key: "evm", label: "EVM 100+ & DeFi", count: evmAddrs.length });
  if (solAddrs.length) activeJobs.push({ key: "solana", label: "Solana Rent & PDAs", count: solAddrs.length });
  if (btcAddrs.length) activeJobs.push({ key: "bitcoin", label: "Bitcoin UTXOs", count: btcAddrs.length });
  if (explicitSn.length || starknetHex64Count > 0) {
    activeJobs.push({
      key: "starknet",
      label: "Starknet DeFi",
      count: explicitSn.length + starknetHex64Count,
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
  let disconnected = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stopHeartbeat = () => {
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };
  const onAbort = () => {
    disconnected = true;
    stopHeartbeat();
  };

  const stream = new ReadableStream({
    async start(controller) {
      if (req.signal.aborted) {
        disconnected = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
        return;
      }
      req.signal.addEventListener("abort", onAbort, { once: true });

      const enqueueRaw = (chunk: string) => {
        if (disconnected || req.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          disconnected = true;
          stopHeartbeat();
        }
      };

      const send = (payload: unknown) => {
        enqueueRaw(`data: ${JSON.stringify(payload)}\n\n`);
      };

      heartbeat = setInterval(() => {
        enqueueRaw(": keepalive\n\n");
      }, 15_000);
      heartbeat.unref?.();

      const t0 = Date.now();
      send({
        type: "start",
        totalAddresses: addresses.length,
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

      let snExplicitDone = explicitSn.length === 0;
      let suiExplicitDone = explicitSui.length === 0;
      let aptExplicitDone = explicitApt.length === 0;
      let hex64Done = hex64Addrs.length === 0;

      const emitStarknetProgress = () => {
        if (!snExplicitDone || !hex64Done || (!explicitSn.length && starknetHex64Count === 0)) return;
        const foundUsd =
          snExplicitRes.reduce((s, r) => s + r.totalUsd, 0) +
          hex64Resolved.reduce((s, r) => s + r.sn.totalUsd, 0);
        send({
          type: "progress",
          key: "starknet",
          foundUsd,
          detail: starknetHex64Count > 0
            ? "Tokens & DeFi checked"
            : `${snExplicitRes.reduce((s, r) => s + r.tokens.length + r.defiPositions.length, 0)} items`,
          elapsedMs: Date.now() - t0,
        });
      };

      const emitSuiProgress = () => {
        if (!suiExplicitDone || !hex64Done || (!explicitSui.length && !hex64Addrs.length)) return;
        const foundUsd =
          suiExplicitRes.reduce((s, r) => s + r.totalUsd, 0) +
          hex64Resolved.reduce((s, r) => s + r.sui.totalUsd, 0);
        send({
          type: "progress",
          key: "sui",
          foundUsd,
          detail: hex64Addrs.length ? "GraphQL checked" : `${suiExplicitRes.length} checked`,
          elapsedMs: Date.now() - t0,
        });
      };

      const emitAptosProgress = () => {
        if (!aptExplicitDone || !hex64Done || (!explicitApt.length && !hex64Addrs.length)) return;
        const foundUsd =
          aptExplicitRes.reduce((s, r) => s + r.totalUsd, 0) +
          hex64Resolved.reduce((s, r) => s + r.apt.totalUsd, 0);
        send({
          type: "progress",
          key: "aptos",
          foundUsd,
          detail: hex64Addrs.length ? "Resources checked" : `${aptExplicitRes.length} checked`,
          elapsedMs: Date.now() - t0,
        });
      };

      let recoveredPaidCount = 0;
      let missedSettledCount = 0;

      try {
        await Promise.all([
          evmAddrs.length
            ? mapWithConcurrency(evmAddrs, 3, async (addr) => {
                const lower = addr.toLowerCase();
                if (settledArchiveWallets?.has(lower)) {
                  if (paidSession) {
                    const cached = await getPaidScanResult<EvmAddressScan>(
                      paidSession.passId,
                      paidSession.job,
                      lower,
                    );
                    if (cached) {
                      recoveredPaidCount++;
                      return cached;
                    }
                  }
                  missedSettledCount++;
                  return scanEvmAddress(addr, {
                    deepHistory: false,
                    archiveAlchemyKey: "",
                    openseaApiKey,
                  });
                }
                return scanEvmAddress(addr, {
                  deepHistory: deepHistoryEnabled,
                  archiveAlchemyKey: deepHistoryEnabled ? archiveAlchemyKey : "",
                  openseaApiKey,
                });
              }).then((res) => {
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
            ? mapWithConcurrency(solAddrs, 3, async (addr) => {
                if (settledArchiveWallets?.has(addr)) {
                  if (paidSession) {
                    const cached = await getPaidScanResult<SolanaAddressScan>(
                      paidSession.passId,
                      paidSession.job,
                      addr,
                    );
                    if (cached) {
                      recoveredPaidCount++;
                      return cached;
                    }
                  }
                  missedSettledCount++;
                  return scanSolanaAddress(addr, {
                    deepHistory: false,
                    archiveSolanaRpc: null,
                  });
                }
                return scanSolanaAddress(addr, {
                  deepHistory: deepHistoryEnabled,
                  archiveSolanaRpc: deepHistoryEnabled ? archiveSolanaRpc : null,
                });
              }).then((res) => {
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
            ? mapWithConcurrency(btcAddrs, 4, (addr) => scanBitcoinAddress(addr)).then((res) => {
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
                snExplicitDone = true;
                emitStarknetProgress();
              })
            : Promise.resolve(),

          explicitSui.length
            ? mapWithConcurrency(explicitSui, 4, (addr) => scanSuiAddress(addr)).then((res) => {
                suiExplicitRes = res;
                suiExplicitDone = true;
                emitSuiProgress();
              })
            : Promise.resolve(),

          explicitApt.length
            ? mapWithConcurrency(explicitApt, 4, (addr) => scanAptosAddress(addr)).then((res) => {
                aptExplicitRes = res;
                aptExplicitDone = true;
                emitAptosProgress();
              })
            : Promise.resolve(),

          hex64Addrs.length
            ? mapWithConcurrency(hex64Addrs, 3, async (addr) => {
                const [sn, sui, apt] = await Promise.all([
                  isValidStarknetFelt252(addr)
                    ? scanStarknetAddress(addr)
                    : Promise.resolve(emptyStarknetScanStub(addr)),
                  scanSuiAddress(addr),
                  scanAptosAddress(addr),
                ]);
                return { sn, sui, apt };
              }).then((res) => {
                hex64Resolved = res;
                hex64Done = true;
                emitStarknetProgress();
                emitSuiProgress();
                emitAptosProgress();
              })
            : Promise.resolve(),
        ]);

        if (disconnected || req.signal.aborted) return;

        const starknet: StarknetAddressScan[] = [...snExplicitRes];
        const sui: SuiAddressScan[] = [...suiExplicitRes];
        const aptos: AptosAddressScan[] = [...aptExplicitRes];

        for (const h of hex64Resolved) {
          const hasSn =
            h.sn.totalUsd > 0 ||
            h.sn.tokens.length > 0 ||
            h.sn.lpPositions.length > 0 ||
            h.sn.defiPositions.length > 0;
          const hasSui =
            h.sui.totalUsd > 0 ||
            h.sui.tokens.length > 0 ||
            h.sui.stakedSui > 0 ||
            (h.sui.protocolObjects?.length || 0) > 0;
          const hasApt =
            h.apt.totalUsd > 0 ||
            h.apt.tokens.length > 0 ||
            (h.apt.protocolResources?.length || 0) > 0;
          if (hasSn || h.sn.errors.length) starknet.push(h.sn);
          if (hasSui || h.sui.errors.length) sui.push(h.sui);
          if (hasApt || h.apt.errors.length) aptos.push(h.apt);
          if (
            !hasSn &&
            !hasSui &&
            !hasApt &&
            !h.sn.errors.length &&
            !h.sui.errors.length &&
            !h.apt.errors.length
          ) {
            if (isValidStarknetFelt252(h.sn.address)) starknet.push(h.sn);
            else sui.push(h.sui);
          }
        }

        const sessionNote =
          recoveredPaidCount > 0 && missedSettledCount === 0
            ? "Recovered completed archive results from this scan session without charging extra credits."
            : missedSettledCount > 0
              ? "Archive history for already-settled wallet(s) in this scan session skipped re-queries. Start a new scan to run fresh archive checks."
              : undefined;
        const combinedNote = [sessionNote, deepHistoryNote].filter(Boolean).join(" ") || undefined;

        const summary = await assembleUnifiedSummary({
          totalAddresses: addresses.length,
          deepHistoryEnabled: deepHistoryEnabled || recoveredPaidCount > 0,
          rpcMode,
          deepHistoryNote: combinedNote,
          evm,
          solana,
          starknet,
          bitcoin,
          sui,
          aptos,
          cosmos,
        });

        // Skip settling credits completely if the client disconnected or aborted.
        if (disconnected || req.signal.aborted) return;
        await finishScan(req, prep, summary, () => disconnected || req.signal.aborted);
        if (disconnected || req.signal.aborted) return;
        send({ type: "complete", summary, elapsedMs: Date.now() - t0 });
      } catch (e) {
        send({
          type: "error",
          error: e instanceof Error ? e.message : "Unexpected scan failure",
        });
      } finally {
        stopHeartbeat();
        req.signal.removeEventListener("abort", onAbort);
        if (!disconnected) {
          try {
            controller.close();
          } catch {
            /* cancelled */
          }
        }
      }
    },
    cancel() {
      disconnected = true;
      stopHeartbeat();
      req.signal.removeEventListener("abort", onAbort);
    },
  });

  const streamHeaders: Record<string, string> = {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "private, no-store, no-cache, no-transform",
    connection: "keep-alive",
    "x-ratelimit-remaining": String(rlRemaining),
  };
  if (turnstileSetCookie) {
    streamHeaders["set-cookie"] = turnstileSetCookie;
  }

  return new Response(stream, {
    headers: streamHeaders,
  });
}

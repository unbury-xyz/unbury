import { NextRequest, NextResponse } from "next/server";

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
  EvmAddressScan,
  SolanaAddressScan,
  StarknetAddressScan,
  SuiAddressScan,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function POST(req: NextRequest) {
  const prep = await prepareScanRequest(req);
  if (!prep.ok) {
    return NextResponse.json(prep.body, {
      status: prep.status,
      headers: { ...NO_STORE_HEADERS, ...prep.headers },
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
    paidSession,
    settledArchiveWallets,
    rlRemaining,
    turnstileSetCookie,
  } = prep;

  const evmAddrs = addresses.filter((a) => a.ecosystem === "evm").map((a) => a.normalized);
  const solAddrs = addresses.filter((a) => a.ecosystem === "solana").map((a) => a.normalized);
  const btcAddrs = addresses.filter((a) => a.ecosystem === "bitcoin").map((a) => a.normalized);
  const cosmosItems = addresses.filter((a) => a.ecosystem === "cosmos");
  const explicitSn = addresses.filter((a) => a.ecosystem === "starknet").map((a) => a.normalized);
  const explicitSui = addresses.filter((a) => a.ecosystem === "sui").map((a) => a.normalized);
  const explicitApt = addresses.filter((a) => a.ecosystem === "aptos").map((a) => a.normalized);
  const hex64Addrs = addresses.filter((a) => a.ecosystem === "hex64").map((a) => a.normalized);

  let recoveredPaidCount = 0;
  let missedSettledCount = 0;

  try {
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
      mapWithConcurrency(evmAddrs, 3, async (addr) => {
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
            archiveAlchemyKey: undefined,
            openseaApiKey,
          });
        }
        return scanEvmAddress(addr, {
          deepHistory: deepHistoryEnabled,
          archiveAlchemyKey: deepHistoryEnabled ? archiveAlchemyKey : undefined,
          openseaApiKey,
        });
      }),
      mapWithConcurrency(solAddrs, 3, async (addr) => {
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
            archiveSolanaRpc: undefined,
          });
        }
        return scanSolanaAddress(addr, {
          deepHistory: deepHistoryEnabled,
          archiveSolanaRpc: deepHistoryEnabled ? archiveSolanaRpc : undefined,
        });
      }),
      mapWithConcurrency(btcAddrs, 4, (addr) => scanBitcoinAddress(addr)),
      mapWithConcurrency(cosmosItems, 4, (item) =>
        scanCosmosAddress(item.normalized, item.cosmosChainKey),
      ),
      mapWithConcurrency(explicitSn, 3, (addr) => scanStarknetAddress(addr)),
      mapWithConcurrency(explicitSui, 4, (addr) => scanSuiAddress(addr)),
      mapWithConcurrency(explicitApt, 4, (addr) => scanAptosAddress(addr)),
      mapWithConcurrency(hex64Addrs, 3, async (addr) => {
        const [sn, sui, apt] = await Promise.all([
          isValidStarknetFelt252(addr)
            ? scanStarknetAddress(addr)
            : Promise.resolve(emptyStarknetScanStub(addr)),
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

    await finishScan(req, prep, summary);
    const resHeaders: Record<string, string> = {
      ...NO_STORE_HEADERS,
      "X-RateLimit-Remaining": String(rlRemaining),
    };
    if (turnstileSetCookie) {
      resHeaders["Set-Cookie"] = turnstileSetCookie;
    }

    return NextResponse.json(summary, { headers: resHeaders });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unexpected scan failure" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

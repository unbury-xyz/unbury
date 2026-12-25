import { NextRequest, NextResponse } from "next/server";

import {
  assembleUnifiedSummary,
  mapWithConcurrency,
  prepareScanRequest,
  finishScan,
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
  StarknetAddressScan,
  SuiAddressScan,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const prep = await prepareScanRequest(req);
  if (!prep.ok) {
    return NextResponse.json(prep.body, {
      status: prep.status,
      headers: prep.headers,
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
      mapWithConcurrency(evmAddrs, 3, (addr) => {
        const walletDeep = deepHistoryEnabled && !settledArchiveWallets?.has(addr.toLowerCase());
        return scanEvmAddress(addr, {
          deepHistory: walletDeep,
          archiveAlchemyKey: walletDeep ? archiveAlchemyKey : undefined,
          openseaApiKey,
        });
      }),
      mapWithConcurrency(solAddrs, 3, (addr) => {
        const walletDeep = deepHistoryEnabled && !settledArchiveWallets?.has(addr);
        return scanSolanaAddress(addr, {
          deepHistory: walletDeep,
          archiveSolanaRpc: walletDeep ? archiveSolanaRpc : undefined,
        });
      }),
      mapWithConcurrency(btcAddrs, 4, (addr) => scanBitcoinAddress(addr)),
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
      if (!hasSn && !hasSui && !hasApt && !h.sn.errors.length && !h.sui.errors.length && !h.apt.errors.length) starknet.push(h.sn);
    }

    const summary = await assembleUnifiedSummary({
      totalAddresses: addresses.length,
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
    });

    await finishScan(req,prep,summary);
    const resHeaders: Record<string, string> = {
      "X-RateLimit-Remaining": String(rlRemaining),
    };
    if (turnstileSetCookie) {
      resHeaders["Set-Cookie"] = turnstileSetCookie;
    }

    return NextResponse.json(summary, { headers: resHeaders });
  } catch (e) {

    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unexpected scan failure" },
      { status: 500 }
    );
  }
}

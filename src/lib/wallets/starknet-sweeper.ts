"use client";

import { uint256 } from "starknet";
import { STARKNET_JEDISWAP_LPS, STARKNET_TOKENS } from "@/config/chains";
import type { StarknetAddressScan } from "@/lib/types";

export interface StarknetCall {
  contractAddress: string;
  entrypoint: string;
  calldata: string[];
}

export interface StarknetWalletProvider {
  id?: string;
  name?: string;
  selectedAddress?: string;
  isConnected?: boolean;
  enable: (opts?: { starknetVersion?: string }) => Promise<string[]>;
  account?: {
    address: string;
    execute: (calls: StarknetCall | StarknetCall[]) => Promise<{ transaction_hash: string }>;
  };
}

export interface DiscoveredStarknetWallet {
  id: string;
  name: string;
  provider: StarknetWalletProvider;
}

export function discoverStarknetWallets(): DiscoveredStarknetWallet[] {
  if (typeof window === "undefined") return [];
  const win = window as unknown as {
    starknet_argentX?: StarknetWalletProvider;
    starknet_braavos?: StarknetWalletProvider;
    starknet?: StarknetWalletProvider;
  };

  const list: DiscoveredStarknetWallet[] = [];
  if (win.starknet_argentX) {
    list.push({ id: "argentX", name: "Argent X", provider: win.starknet_argentX });
  }
  if (win.starknet_braavos) {
    list.push({ id: "braavos", name: "Braavos", provider: win.starknet_braavos });
  }
  if (list.length === 0 && win.starknet) {
    list.push({
      id: "starknet",
      name: win.starknet.name || "Starknet Wallet",
      provider: win.starknet,
    });
  }
  return list;
}

async function enableStarknetWalletSafe(provider: StarknetWalletProvider): Promise<string[]> {
  try {
    return await provider.enable({ starknetVersion: "v5" });
  } catch {
    return await provider.enable();
  }
}

export async function connectStarknetWallet(
  provider: StarknetWalletProvider
): Promise<string> {
  const accounts = await enableStarknetWalletSafe(provider);
  const addr = accounts?.[0] || provider.account?.address || provider.selectedAddress;
  if (!addr) throw new Error("Starknet wallet did not return an account address");
  return addr;
}

const USDC_NATIVE_ADDR =
  STARKNET_TOKENS.find((t) => t.symbol === "USDC")?.address ||
  "0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb";

function normalizeStarknetCalls(raw: unknown): StarknetCall[] {
  const arr = Array.isArray(raw) ? raw : [raw];
  const out: StarknetCall[] = [];
  for (const item of arr) {
    const obj = item as Record<string, unknown> | null;
    if (!obj) continue;
    const contractAddress = String(obj.contractAddress || obj.contract_address || "");
    const entrypoint = String(obj.entrypoint || obj.entry_point || "");
    const calldata = Array.isArray(obj.calldata)
      ? obj.calldata.map((x) => String(x))
      : [];
    if (contractAddress && entrypoint) {
      out.push({ contractAddress, entrypoint, calldata });
    }
  }
  return out;
}

export interface StarknetMulticallResult {
  txHash: string;
  callCount: number;
  swappedSymbols: string[];
  removedLpCount: number;
  bridgedUsdcAmount?: number;
  layerswapId?: string;
}

/**
 * Starknet Account-Abstraction 1-Click Multicall Sweeper!
 * Combines into ONE single wallet signature in Argent X / Braavos:
 *   1. Remove any detected JediSwap LP positions
 *   2. Swap non-USDC tokens (including excess STRK above 0.5 STRK gas reserve) -> Native USDC via AVNU
 *   3. Optionally bridge Native USDC -> Arbitrum ETH via Layerswap (fee ~$0.018!)
 */
export async function executeStarknetOneClickSweep(params: {
  provider: StarknetWalletProvider;
  scan: StarknetAddressScan;
  destinationEvmAddress?: string;
  includeBridge?: boolean;
}): Promise<StarknetMulticallResult> {
  const { provider, scan, destinationEvmAddress, includeBridge = false } = params;

  const cleanDest = (destinationEvmAddress || "").trim();
  if (includeBridge && !/^0x[a-fA-F0-9]{40}$/.test(cleanDest)) {
    throw new Error("Enter a valid Arbitrum 0x destination address to enable bridging.");
  }

  if (!provider.account) {
    await enableStarknetWalletSafe(provider);
  }
  if (!provider.account) {
    throw new Error("Starknet wallet account is not connected");
  }

  const calls: StarknetCall[] = [];
  const swappedSymbols: string[] = [];
  let removedLpCount = 0;

  // 1. Remove any forgotten JediSwap LP positions
  for (const lp of scan.lpPositions) {
    const cfg = STARKNET_JEDISWAP_LPS.find((x) => x.pairAddress === lp.pairAddress);
    if (!cfg) continue;
    const rawLp = BigInt(lp.rawLpBalance);
    if (rawLp <= 0n) continue;
    const u = uint256.bnToUint256(rawLp);
    const deadline = Math.floor(Date.now() / 1000) + 1200;
    calls.push({
      contractAddress: cfg.pairAddress,
      entrypoint: "approve",
      calldata: [cfg.routerAddress, u.low.toString(), u.high.toString()],
    });
    calls.push({
      contractAddress: cfg.routerAddress,
      entrypoint: "remove_liquidity",
      calldata: [
        cfg.token0,
        cfg.token1,
        u.low.toString(),
        u.high.toString(),
        "0",
        "0",
        "0",
        "0",
        scan.address,
        String(deadline),
      ],
    });
    removedLpCount++;
  }

  // 2. Build AVNU swap calls -> Native USDC (keep 0.5 STRK for gas if swapping STRK)
  let expectedNativeUsdc =
    scan.tokens.find((t) => t.symbol === "USDC")?.balance || 0;

  for (const tok of scan.tokens) {
    if (tok.symbol === "USDC") continue;
    let raw = BigInt(tok.rawBalance);
    let sellUsd = tok.usdValue;

    if (tok.symbol === "STRK") {
      const gasReserveRaw = 500_000_000_000_000_000n; // 0.5 STRK gas buffer
      if (raw <= gasReserveRaw) continue;
      raw = raw - gasReserveRaw;
      sellUsd = (Number(raw) / 1e18) * tok.priceUsd;
    }

    if (raw <= 0n || sellUsd < 0.1) continue;

    const avnuRes = await fetch("/api/quote/avnu", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sellTokenAddress: tok.address,
        buyTokenAddress: USDC_NATIVE_ADDR,
        sellAmountHex: `0x${raw.toString(16)}`,
        takerAddress: scan.address,
        slippage: 0.03,
      }),
    });
    const avnuData = await avnuRes.json();
    if (avnuRes.ok && Array.isArray(avnuData?.calls)) {
      calls.push(...normalizeStarknetCalls(avnuData.calls));
      swappedSymbols.push(tok.symbol);
      expectedNativeUsdc += Number(avnuData?.quote?.buyAmountInUsd || sellUsd) * 0.99;
    }
  }

  // 3. Optional Layerswap Native USDC -> Arbitrum ETH bridge in the same multicall
  let bridgedUsdcAmount: number | undefined;
  let layerswapId: string | undefined;
  if (
    includeBridge &&
    cleanDest &&
    expectedNativeUsdc >= 1.0 &&
    removedLpCount === 0
  ) {
    const safeBridgeAmt = Math.floor(expectedNativeUsdc * 0.985 * 100) / 100;
    const lsRes = await fetch("/api/quote/bridge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "layerswap",
        sourceToken: "USDC",
        destinationNetwork: "ARBITRUM_MAINNET",
        destinationToken: "ETH",
        amount: safeBridgeAmt,
        sourceAddress: scan.address,
        destinationAddress: cleanDest,
        createSwap: true,
      }),
    });
    const lsData = await lsRes.json();
    const act = lsData?.data?.deposit_actions?.[0];
    if (lsRes.ok && act?.call_data) {
      const parsed =
        typeof act.call_data === "string" ? JSON.parse(act.call_data) : act.call_data;
      const bridgeCalls = normalizeStarknetCalls(parsed);
      if (bridgeCalls.length > 0) {
        calls.push(...bridgeCalls);
        bridgedUsdcAmount = safeBridgeAmt;
        layerswapId = lsData?.data?.swap?.id;
      }
    } else if (!lsRes.ok && calls.length === 0) {
      throw new Error(lsData?.error || "Layerswap bridge quote unavailable for this amount");
    }
  }

  if (calls.length === 0) {
    throw new Error(
      "No Starknet LP positions, swappable tokens, or bridgeable USDC (>= $1) found."
    );
  }

  const tx = await provider.account.execute(calls);
  return {
    txHash: tx.transaction_hash,
    callCount: calls.length,
    swappedSymbols,
    removedLpCount,
    bridgedUsdcAmount,
    layerswapId,
  };
}

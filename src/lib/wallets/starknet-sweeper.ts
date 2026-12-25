"use client";

import { uint256 } from "starknet";
import { STARKNET_JEDISWAP_LPS, STARKNET_TOKENS } from "@/config/chains";
import type { StarknetAddressScan, TxConfirmHandler, TxReviewDetails } from "@/lib/types";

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
    estimateInvokeFee?: (
      calls: StarknetCall | StarknetCall[]
    ) => Promise<{ overall_fee?: bigint | string; suggestedMaxFee?: bigint | string }>;
  };
}

function formatStarknetReview(details: TxReviewDetails): string {
  const lines = [details.title];
  if (details.subtitle) lines.push(details.subtitle);
  if (details.gasLabel) lines.push(`Estimated fee: ${details.gasLabel}`);
  if (details.steps?.length) {
    lines.push("Steps:");
    details.steps.forEach((s, i) => lines.push(`  ${i + 1}. ${s}`));
  }
  if (details.warning) lines.push(`Warning: ${details.warning}`);
  lines.push(details.confirmLabel ? `${details.confirmLabel}?` : "Review multicall in wallet?");
  return lines.join("\n");
}

async function confirmOrPrompt(
  details: TxReviewDetails,
  confirmHandler?: TxConfirmHandler,
): Promise<boolean> {
  if (confirmHandler) return await confirmHandler(details);
  if (typeof window !== "undefined" && typeof window.confirm === "function") {
    return window.confirm(formatStarknetReview(details));
  }
  return false;
}

function scaledMinRaw(amountUi: number, decimals: number, slippageFactor = 0.95): bigint {
  if (!Number.isFinite(amountUi) || amountUi <= 0) return 0n;
  const microUnits = BigInt(Math.floor(amountUi * slippageFactor * 1_000_000));
  if (microUnits <= 0n) return 0n;
  if (decimals >= 6) {
    return microUnits * 10n ** BigInt(decimals - 6);
  }
  return microUnits / 10n ** BigInt(6 - decimals);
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
  confirmHandler?: TxConfirmHandler;
}): Promise<StarknetMulticallResult> {
  const { provider, scan, destinationEvmAddress, includeBridge = false, confirmHandler } = params;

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
  const steps: string[] = [];
  const avnuErrors: string[] = [];
  let removedLpCount = 0;

  // 1. Remove any forgotten JediSwap LP positions with 5% slippage protection (never amountMin = 0!)
  for (const lp of scan.lpPositions) {
    const cfg = STARKNET_JEDISWAP_LPS.find((x) => x.pairAddress === lp.pairAddress);
    if (!cfg) continue;
    const rawLp = BigInt(lp.rawLpBalance);
    if (rawLp <= 0n) continue;
    const u = uint256.bnToUint256(rawLp);
    const min0 = uint256.bnToUint256(scaledMinRaw(lp.token0Amount, cfg.token0Decimals, 0.95));
    const min1 = uint256.bnToUint256(scaledMinRaw(lp.token1Amount, cfg.token1Decimals, 0.95));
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
        min0.low.toString(),
        min0.high.toString(),
        min1.low.toString(),
        min1.high.toString(),
        scan.address,
        String(deadline),
      ],
    });
    steps.push(`Remove ${lp.name} (5% slippage guard)`);
    removedLpCount++;
  }

  // 2. Build AVNU swap calls -> Native USDC (keep 0.5 STRK for gas if swapping STRK)
  const AVNU_SLIPPAGE = 0.03;
  const existingUsdc = scan.tokens.find((t) => t.symbol === "USDC")?.balance || 0;
  let guaranteedSwappedUsdc = 0;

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
        slippage: AVNU_SLIPPAGE,
      }),
    });
    const avnuData = await avnuRes.json().catch(() => ({ error: `AVNU HTTP ${avnuRes.status}` }));
    if (avnuRes.ok && Array.isArray(avnuData?.calls) && avnuData.calls.length > 0) {
      calls.push(...normalizeStarknetCalls(avnuData.calls));
      swappedSymbols.push(tok.symbol);
      const quotedUsdc =
        avnuData?.quote?.buyAmount && /^0x[0-9a-f]+$|^\d+$/i.test(String(avnuData.quote.buyAmount))
          ? Number(BigInt(String(avnuData.quote.buyAmount))) / 1e6
          : Number(avnuData?.quote?.buyAmountInUsd || sellUsd);
      // Align bridgeable USDC with AVNU slippage (<= 1 - slippage - 0.005) so atomic multicall never reverts
      guaranteedSwappedUsdc += quotedUsdc * (1 - AVNU_SLIPPAGE - 0.005);
      steps.push(`Swap ${tok.symbol} → USDC via AVNU (~$${quotedUsdc.toFixed(2)}, 3% max slippage)`);
    } else {
      avnuErrors.push(`${tok.symbol}: ${avnuData?.error || "AVNU quote unavailable"}`);
    }
  }

  // 3. Optional Layerswap Native USDC -> Arbitrum ETH bridge in the same multicall
  let bridgedUsdcAmount: number | undefined;
  let layerswapId: string | undefined;
  const maxSafeUsdc = existingUsdc * 0.995 + guaranteedSwappedUsdc;
  if (
    includeBridge &&
    cleanDest &&
    maxSafeUsdc >= 1.0 &&
    removedLpCount === 0
  ) {
    const safeBridgeAmt = Math.floor(maxSafeUsdc * 100) / 100;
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
    const lsData = await lsRes.json().catch(() => ({ error: `Layerswap HTTP ${lsRes.status}` }));
    const act = lsData?.data?.deposit_actions?.[0];
    if (lsRes.ok && act?.call_data) {
      const parsed =
        typeof act.call_data === "string" ? JSON.parse(act.call_data) : act.call_data;
      const bridgeCalls = normalizeStarknetCalls(parsed);
      if (bridgeCalls.length > 0) {
        calls.push(...bridgeCalls);
        bridgedUsdcAmount = safeBridgeAmt;
        layerswapId = lsData?.data?.swap?.id;
        steps.push(`Bridge ${safeBridgeAmt.toFixed(2)} USDC → Arbitrum ETH (${cleanDest}) via Layerswap`);
      }
    } else if (!lsRes.ok) {
      avnuErrors.push(`Layerswap: ${lsData?.error || "bridge quote unavailable"}`);
      if (calls.length === 0) {
        throw new Error(lsData?.error || "Layerswap bridge quote unavailable for this amount");
      }
    }
  }

  if (calls.length === 0) {
    if (avnuErrors.length > 0) {
      throw new Error(`Starknet quotes failed — ${avnuErrors.join("; ")}`);
    }
    throw new Error(
      "No Starknet LP positions, swappable tokens, or bridgeable USDC (>= $1) found."
    );
  }

  // Estimate fee (when wallet provider supports estimateInvokeFee) & confirm before executing
  let gasLabel = "Estimated by Starknet wallet";
  if (typeof provider.account.estimateInvokeFee === "function") {
    try {
      const est = await provider.account.estimateInvokeFee(calls);
      const feeRaw = est?.overall_fee ?? est?.suggestedMaxFee;
      if (feeRaw !== undefined) {
        const feeEthOrStrk = Number(BigInt(String(feeRaw))) / 1e18;
        if (Number.isFinite(feeEthOrStrk) && feeEthOrStrk > 0) {
          gasLabel = `~${feeEthOrStrk.toFixed(5)} STRK/ETH`;
        }
      }
    } catch {
      // let wallet compute fee on execution prompt
    }
  }

  const ok = await confirmOrPrompt(
    {
      title: `Starknet 1-click multicall (${calls.length} calls)`,
      subtitle: scan.address,
      chainName: "Starknet",
      gasLabel,
      steps,
      warning:
        avnuErrors.length > 0
          ? `Some tokens were skipped: ${avnuErrors.join("; ")}`
          : undefined,
      confirmLabel: "Review Starknet multicall in wallet",
    },
    confirmHandler,
  );
  if (!ok) throw new Error("Cancelled before signing.");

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

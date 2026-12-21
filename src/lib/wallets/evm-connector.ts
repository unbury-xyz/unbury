"use client";

import { encodeFunctionData, parseAbi, parseAbiItem } from "viem";
import { EVM_CHAINS } from "@/config/chains";
import type {
  EvmDefiWithdrawAction,
  EvmHiddenClaimAction,
  EvmTokenHolding,
  NftOfferItem,
  StuckNonceItem,
} from "@/lib/types";

export interface EIP1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
  isRabby?: boolean;
  isMetaMask?: boolean;
}

export interface DiscoveredEvmWallet {
  id: string;
  name: string;
  icon?: string;
  provider: EIP1193Provider;
}

const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/;

function parseRawAmountBigInt(holding: EvmTokenHolding): bigint {
  const s = String(holding.rawBalance ?? "0").trim();
  if (/^\d+$/.test(s)) {
    const b = BigInt(s);
    if (b > 0n) return b;
  }
  if (s.startsWith("0x") && /^0x[0-9a-fA-F]+$/.test(s)) {
    const b = BigInt(s);
    if (b > 0n) return b;
  }
  // Safe decimal fallback if Rabby returned scientific notation
  if (holding.balance > 0 && Number.isFinite(holding.balance) && holding.symbol !== "Tokens") {
    const dec = Math.min(18, Math.max(0, holding.decimals || 18));
    const fixed = holding.balance.toFixed(Math.min(dec, 10));
    const [whole, frac = ""] = fixed.split(".");
    const padded = frac.padEnd(dec, "0").slice(0, dec);
    try {
      return BigInt(whole) * 10n ** BigInt(dec) + BigInt(padded || "0");
    } catch {
      return 0n;
    }
  }
  return 0n;
}

function encodeErc20Transfer(to: string, amount: bigint): string {
  const cleanTo = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const amtHex = amount.toString(16).padStart(64, "0");
  return `0xa9059cbb${cleanTo}${amtHex}`;
}

function encodeSetApprovalForAll(operator: string, approved = true): string {
  const opPad = operator.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const boolPad = (approved ? "1" : "0").padStart(64, "0");
  return `0xa22cb465${opPad}${boolPad}`;
}

async function waitForEvmTxReceipt(
  provider: EIP1193Provider,
  txHash: string,
  timeoutMs = 60_000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const receipt = (await provider.request({
        method: "eth_getTransactionReceipt",
        params: [txHash],
      })) as { status?: string } | null;
      if (receipt) {
        if (receipt.status === "0x0") {
          throw new Error("Approval transaction reverted on-chain");
        }
        return true;
      }
    } catch (e) {
      if (e instanceof Error && e.message.includes("reverted")) throw e;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return false;
}

async function estimateNativeGasReserve(
  provider: EIP1193Provider,
  chainId: number
): Promise<bigint> {
  // Minimum safety floor per chain family
  const minFloor =
    chainId === 1
      ? 600_000_000_000_000n // 0.0006 ETH on Ethereum mainnet
      : chainId === 137
        ? 4_000_000_000_000_000n // 0.004 POL on Polygon
        : chainId === 56
          ? 200_000_000_000_000n // 0.0002 BNB on BSC
          : 60_000_000_000_000n; // 0.00006 ETH on L2s (Arb, Base, OP, etc.)

  try {
    const gasPriceHex = (await provider.request({ method: "eth_gasPrice" })) as string;
    if (gasPriceHex && gasPriceHex.startsWith("0x")) {
      const dynamic = BigInt(gasPriceHex) * 240_000n;
      return dynamic > minFloor ? dynamic : minFloor;
    }
  } catch {
    // use safe floor
  }
  return minFloor;
}

/**
 * Discover browser EVM wallets via EIP-6963 (Rabby, MetaMask, OKX, Rainbow, Coinbase)
 * with graceful fallback to window.ethereum.
 */
export function discoverEvmWallets(): Promise<DiscoveredEvmWallet[]> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve([]);
      return;
    }

    const found = new Map<string, DiscoveredEvmWallet>();

    const onAnnounce = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          info?: { uuid?: string; name?: string; icon?: string; rdns?: string };
          provider?: EIP1193Provider;
        }>
      ).detail;
      if (!detail?.provider || !detail?.info?.name) return;
      const id = detail.info.rdns || detail.info.uuid || detail.info.name;
      found.set(id, {
        id,
        name: detail.info.name,
        icon: detail.info.icon,
        provider: detail.provider,
      });
    };

    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));

    setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      const win = window as unknown as { ethereum?: EIP1193Provider };
      if (found.size === 0 && win.ethereum) {
        const name = win.ethereum.isRabby
          ? "Rabby Wallet"
          : win.ethereum.isMetaMask
            ? "MetaMask"
            : "Browser EVM Wallet";
        found.set("injected", { id: "injected", name, provider: win.ethereum });
      }
      resolve(Array.from(found.values()));
    }, 180);
  });
}

export async function connectEvmWallet(
  provider: EIP1193Provider
): Promise<string> {
  const accounts = (await provider.request({
    method: "eth_requestAccounts",
  })) as string[];
  if (!accounts?.[0]) throw new Error("No EVM account returned by wallet");
  return accounts[0];
}

export async function ensureEvmChain(
  provider: EIP1193Provider,
  chainId: number
): Promise<void> {
  const hexChainId = `0x${chainId.toString(16)}`;
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: hexChainId }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      const cfg = EVM_CHAINS.find((c) => c.id === chainId);
      const extraCfg =
        !cfg && chainId === 7777777
          ? {
              name: "Zora",
              nativeSymbol: "ETH",
              publicRpc: "https://rpc.zora.energy",
              explorerAddr: "https://explorer.zora.energy/address/",
            }
          : !cfg && chainId === 43114
            ? {
                name: "Avalanche C-Chain",
                nativeSymbol: "AVAX",
                publicRpc: "https://avalanche-c-chain-rpc.publicnode.com",
                explorerAddr: "https://snowtrace.io/address/",
              }
            : !cfg && chainId === 42220
              ? {
                  name: "Celo",
                  nativeSymbol: "CELO",
                  publicRpc: "https://forno.celo.org",
                  explorerAddr: "https://celoscan.io/address/",
                }
              : null;
      const target = cfg || extraCfg;
      if (!target) throw err;
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: hexChainId,
            chainName: target.name,
            nativeCurrency: {
              name: target.nativeSymbol,
              symbol: target.nativeSymbol,
              decimals: 18,
            },
            rpcUrls: [target.publicRpc],
            blockExplorerUrls: [target.explorerAddr.replace(/\/address\/$/, "")],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export interface EvmSweepStepResult {
  holding: EvmTokenHolding;
  txHash?: string;
  explorerTxUrl?: string;
  routeProvider: string;
  estimatedOutUsd?: number;
  error?: string;
}

/**
 * Execute a non-custodial cross-chain consolidation (Relay v2 + LI.FI fallback)
 * or direct same-chain transfer (native or ERC-20) via Rabby / MetaMask.
 */
export async function executeEvmRelaySweep(params: {
  provider: EIP1193Provider;
  userAddress: string;
  destinationAddress: string;
  destinationChainId: number;
  holding: EvmTokenHolding;
}): Promise<EvmSweepStepResult> {
  const { provider, userAddress, destinationAddress, destinationChainId, holding } =
    params;

  const cleanDest = destinationAddress.trim();
  if (!EVM_ADDR_RE.test(cleanDest)) {
    return {
      holding,
      routeProvider: "validation",
      error: "Enter a valid 0x recipient address",
    };
  }

  if (!holding.chainId || holding.chainId <= 0) {
    return {
      holding,
      routeProvider: "direct",
      error: "Chain ID unavailable for automated bridging — withdraw directly in wallet",
    };
  }

  const sameChain = holding.chainId === destinationChainId;
  const sameWallet = cleanDest.toLowerCase() === userAddress.toLowerCase();

  if (sameChain && sameWallet && holding.isNative) {
    return {
      holding,
      routeProvider: "direct",
      error: "Already on target chain and wallet",
    };
  }

  let rawAmount = parseRawAmountBigInt(holding);
  if (rawAmount <= 0n) {
    return {
      holding,
      routeProvider: "validation",
      error: "Exact token amount unavailable — open explorer to withdraw manually",
    };
  }

  await ensureEvmChain(provider, holding.chainId);

  const chainCfg = EVM_CHAINS.find((c) => c.id === holding.chainId);
  const toExplorerTx = (hash: string) =>
    chainCfg ? `${chainCfg.explorerTx}${hash}` : undefined;

  // Dynamic live gas reserve when sweeping native gas coins OR native gas preflight check for ERC-20s
  if (holding.isNative) {
    const gasReserve = await estimateNativeGasReserve(provider, holding.chainId);
    if (rawAmount <= gasReserve) {
      return {
        holding,
        routeProvider: "gas-guard",
        error: "Balance too small to cover chain gas fee",
      };
    }
    rawAmount = rawAmount - gasReserve;
  } else {
    try {
      const nativeBalHex = (await provider.request({
        method: "eth_getBalance",
        params: [userAddress, "latest"],
      })) as string;
      if (nativeBalHex && BigInt(nativeBalHex) === 0n) {
        return {
          holding,
          routeProvider: "gas-guard",
          error: `Needs a tiny amount of native gas on ${holding.chainName} to move ${holding.symbol}`,
        };
      }
    } catch {
      // let wallet estimate if provider blocks eth_getBalance
    }
  }

  // Same-chain direct transfer shortcut (both native coin AND ERC-20 when sending to another address!)
  if (sameChain && !sameWallet) {
    if (holding.isNative) {
      const txHash = (await provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: userAddress,
            to: cleanDest,
            value: `0x${rawAmount.toString(16)}`,
          },
        ],
      })) as string;
      return {
        holding,
        txHash,
        explorerTxUrl: toExplorerTx(txHash),
        routeProvider: "direct-transfer",
        estimatedOutUsd: holding.usdValue,
      };
    }

    if (holding.tokenAddress && EVM_ADDR_RE.test(holding.tokenAddress)) {
      const txHash = (await provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: userAddress,
            to: holding.tokenAddress,
            data: encodeErc20Transfer(cleanDest, rawAmount),
            value: "0x0",
          },
        ],
      })) as string;
      return {
        holding,
        txHash,
        explorerTxUrl: toExplorerTx(txHash),
        routeProvider: "erc20-transfer",
        estimatedOutUsd: holding.usdValue,
      };
    }
  }

  // Cross-chain bridge / same-chain swap to native via Relay v2 (+ automatic LI.FI fallback)
  const quoteRes = await fetch("/api/quote/bridge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      provider: "relay",
      user: userAddress,
      recipient: cleanDest,
      originChainId: holding.chainId,
      destinationChainId,
      originCurrency:
        holding.tokenAddress || "0x0000000000000000000000000000000000000000",
      destinationCurrency: "0x0000000000000000000000000000000000000000",
      amount: rawAmount.toString(),
    }),
  });
  const quote = await quoteRes.json();
  if (!quoteRes.ok || !Array.isArray(quote?.steps) || quote.steps.length === 0) {
    return {
      holding,
      routeProvider: "relay",
      error: quote?.error || "No bridge route available for this amount/chain",
    };
  }

  // Collect ordered transaction items; wait for receipt after approve step so deposit simulation succeeds!
  const txSteps: Array<{ stepId: string; to: string; data: string; value: string }> = [];
  for (const step of quote.steps) {
    if (step?.kind && step.kind !== "transaction") continue;
    for (const item of step?.items || []) {
      const tx = item?.data;
      if (!tx?.to) continue;
      txSteps.push({
        stepId: String(step.id || "tx"),
        to: tx.to,
        data: tx.data || "0x",
        value: tx.value ? `0x${BigInt(tx.value).toString(16)}` : "0x0",
      });
    }
  }

  if (txSteps.length === 0) {
    return {
      holding,
      routeProvider: String(quote.routeProvider || "relay"),
      error: "Quote returned no executable transaction calldata",
    };
  }

  let lastTxHash = "";
  for (let i = 0; i < txSteps.length; i++) {
    const step = txSteps[i];
    const hash = (await provider.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: userAddress,
          to: step.to,
          data: step.data,
          value: step.value,
        },
      ],
    })) as string;
    lastTxHash = hash;

    // Wait for on-chain mining before sending the next step (e.g. ERC-20 approve -> bridge deposit!)
    if (i < txSteps.length - 1) {
      await waitForEvmTxReceipt(provider, hash);
    }
  }

  const outUsd = Number(quote?.details?.currencyOut?.amountUsd || 0);
  return {
    holding,
    txHash: lastTxHash || undefined,
    explorerTxUrl: lastTxHash ? toExplorerTx(lastTxHash) : undefined,
    routeProvider: String(quote.routeProvider || "relay"),
    estimatedOutUsd: outUsd || holding.usdValue,
  };
}

/**
 * 1-Click OpenSea v2 Seaport Instant-Sell right inside DustZero.
 * Switches chain, approves OpenSea Seaport Conduit if needed, and executes the verified funded bid.
 */
export async function executeEvmNftInstantSell(params: {
  provider: EIP1193Provider;
  userAddress: string;
  offer: NftOfferItem;
}): Promise<{ txHash: string; explorerTxUrl?: string }> {
  const { provider, userAddress, offer } = params;
  if (
    !offer.isLiveOffer ||
    !offer.orderHash ||
    !offer.osChain ||
    !offer.protocolAddress ||
    !offer.contractAddress ||
    !offer.tokenId ||
    !offer.chainId
  ) {
    throw new Error("This NFT offer requires manual fulfillment on OpenSea.");
  }

  await ensureEvmChain(provider, offer.chainId);

  const quoteRes = await fetch("/api/quote/opensea-sell", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      orderHash: offer.orderHash,
      chain: offer.osChain,
      protocolAddress: offer.protocolAddress,
      fulfillerAddress: userAddress,
      contractAddress: offer.contractAddress,
      tokenId: offer.tokenId,
    }),
  });
  const quote = (await quoteRes.json()) as {
    to?: string;
    data?: string;
    value?: string;
    conduitAddress?: string;
    needsApproval?: boolean;
    error?: string;
  };
  if (!quoteRes.ok || !quote.to || !quote.data) {
    throw new Error(quote?.error || "Offer expired or could not be prepared");
  }

  if (quote.needsApproval && quote.conduitAddress) {
    const approveHash = (await provider.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: userAddress,
          to: offer.contractAddress,
          data: encodeSetApprovalForAll(quote.conduitAddress, true),
          value: "0x0",
        },
      ],
    })) as string;
    await waitForEvmTxReceipt(provider, approveHash);
  }

  const txHash = (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: userAddress,
        to: quote.to,
        data: quote.data,
        value: quote.value || "0x0",
      },
    ],
  })) as string;

  const chainCfg = EVM_CHAINS.find((c) => c.id === offer.chainId);
  return {
    txHash,
    explorerTxUrl: chainCfg ? `${chainCfg.explorerTx}${txHash}` : undefined,
  };
}

/**
 * 1-Click Unstick / Cancel Pending EVM Nonce:
 * Sends a 0-value self-transfer at `nonce = latestNonce` with bumped gas so the wallet unblocks immediately.
 */
export async function executeEvmCancelStuckNonce(params: {
  provider: EIP1193Provider;
  userAddress: string;
  stuck: StuckNonceItem;
}): Promise<{ txHash: string; explorerTxUrl?: string }> {
  const { provider, userAddress, stuck } = params;
  await ensureEvmChain(provider, stuck.chainId);

  const txParams: Record<string, string> = {
    from: userAddress,
    to: userAddress,
    value: "0x0",
    nonce: `0x${stuck.latestNonce.toString(16)}`,
  };

  try {
    const gasPriceHex = (await provider.request({ method: "eth_gasPrice" })) as string;
    if (gasPriceHex && gasPriceHex.startsWith("0x")) {
      const bumped = (BigInt(gasPriceHex) * 145n) / 100n;
      txParams.gasPrice = `0x${bumped.toString(16)}`;
    }
  } catch {
    // let wallet suggest replacement gas
  }

  const txHash = (await provider.request({
    method: "eth_sendTransaction",
    params: [txParams],
  })) as string;

  const chainCfg = EVM_CHAINS.find((c) => c.id === stuck.chainId);
  return {
    txHash,
    explorerTxUrl: chainCfg ? `${chainCfg.explorerTx}${txHash}` : undefined,
  };
}

/**
 * EIP-5792 Same-Chain Batch Transfer (`wallet_sendCalls`) with automatic sequential fallback!
 * Bundles multiple ERC-20 + native transfers on a single EVM network into ONE Rabby/MetaMask popup.
 */
export async function executeEvmChainBatchSend(params: {
  provider: EIP1193Provider;
  userAddress: string;
  destinationAddress: string;
  chainId: number;
  holdings: EvmTokenHolding[];
}): Promise<{ mode: "eip5792" | "sequential"; batchIdOrHashes: string[]; count: number }> {
  const { provider, userAddress, destinationAddress, chainId, holdings } = params;
  const cleanDest = destinationAddress.trim();
  if (!EVM_ADDR_RE.test(cleanDest) || cleanDest.toLowerCase() === userAddress.toLowerCase()) {
    throw new Error("Enter a different 0x recipient address to batch-send same-chain tokens.");
  }

  await ensureEvmChain(provider, chainId);
  const gasReserve = await estimateNativeGasReserve(provider, chainId);

  // Order ERC-20 transfers FIRST, native gas coin LAST!
  const ordered = [
    ...holdings.filter((h) => !h.isNative && h.tokenAddress && EVM_ADDR_RE.test(h.tokenAddress)),
    ...holdings.filter((h) => h.isNative),
  ];

  const calls: Array<{ to: string; value: string; data: string }> = [];
  for (const h of ordered) {
    let amt = parseRawAmountBigInt(h);
    if (amt <= 0n) continue;
    if (h.isNative) {
      const reserve = gasReserve * BigInt(Math.max(1, calls.length + 1));
      if (amt <= reserve) continue;
      amt -= reserve;
      calls.push({ to: cleanDest, value: `0x${amt.toString(16)}`, data: "0x" });
    } else if (h.tokenAddress) {
      calls.push({
        to: h.tokenAddress,
        value: "0x0",
        data: encodeErc20Transfer(cleanDest, amt),
      });
    }
  }

  if (calls.length === 0) {
    throw new Error("No sweepable balances left after gas reserve on this chain.");
  }

  // Try EIP-5792 atomic/batched wallet_sendCalls (1 popup in Rabby / MetaMask / Coinbase Smart Wallet)
  try {
    const res = (await provider.request({
      method: "wallet_sendCalls",
      params: [
        {
          version: "2.0.0",
          from: userAddress,
          chainId: `0x${chainId.toString(16)}`,
          atomicRequired: false,
          calls,
        },
      ],
    })) as string | { id?: string };
    const id = typeof res === "string" ? res : String(res?.id || "batched");
    return { mode: "eip5792", batchIdOrHashes: [id], count: calls.length };
  } catch (e: unknown) {
    const code = (e as { code?: number })?.code;
    if (code === 4001) throw e; // User explicitly rejected popup
    // Fallback for older wallets without EIP-5792 support
    const hashes: string[] = [];
    for (const c of calls) {
      const h = (await provider.request({
        method: "eth_sendTransaction",
        params: [{ from: userAddress, to: c.to, value: c.value, data: c.data }],
      })) as string;
      hashes.push(h);
    }
    return { mode: "sequential", batchIdOrHashes: hashes, count: hashes.length };
  }
}

/**
 * 1-Click On-Chain Claim for Stuck Bridges & Protocol Rewards right inside DustZero:
 * - Circle CCTP: calls MessageTransmitter.receiveMessage(messageBytes, attestation) on destination chain
 * - Zora ProtocolRewards: calls ProtocolRewards.withdraw(userAddress, amountWei)
 */
export async function executeEvmHiddenClaim(params: {
  provider: EIP1193Provider;
  userAddress: string;
  claim: EvmHiddenClaimAction;
}): Promise<{ txHash: string; explorerTxUrl?: string }> {
  const { provider, userAddress, claim } = params;
  await ensureEvmChain(provider, claim.chainId);

  let data: `0x${string}`;
  if (claim.kind === "cctp_mint") {
    if (!claim.messageBytes || !claim.attestation) {
      throw new Error("Circle CCTP attestation is not ready yet — rescan in a moment.");
    }
    data = encodeFunctionData({
      abi: parseAbi([
        "function receiveMessage(bytes message, bytes attestation) returns (bool)",
      ]),
      functionName: "receiveMessage",
      args: [claim.messageBytes as `0x${string}`, claim.attestation as `0x${string}`],
    });
  } else if (claim.kind === "zora_withdraw") {
    if (!claim.amountWei || BigInt(claim.amountWei) <= 0n) {
      throw new Error("No withdrawable Zora rewards balance.");
    }
    data = encodeFunctionData({
      abi: parseAbi(["function withdraw(address to, uint256 amount)"]),
      functionName: "withdraw",
      args: [userAddress as `0x${string}`, BigInt(claim.amountWei)],
    });
  } else if (claim.kind === "merkl_claim") {
    if (
      !claim.merklUsers?.length ||
      !claim.merklTokens?.length ||
      !claim.merklAmounts?.length ||
      !claim.merklProofs?.length
    ) {
      throw new Error("Merkl claim proof payload is incomplete.");
    }
    data = encodeFunctionData({
      abi: parseAbi([
        "function claim(address[] users, address[] tokens, uint256[] amounts, bytes32[][] proofs)",
      ]),
      functionName: "claim",
      args: [
        claim.merklUsers as `0x${string}`[],
        claim.merklTokens as `0x${string}`[],
        claim.merklAmounts.map((a) => BigInt(a)),
        claim.merklProofs as `0x${string}`[][],
      ],
    });
  } else if (claim.kind === "splits_withdraw") {
    data = encodeFunctionData({
      abi: parseAbi(["function withdraw(address account, uint256 withdrawETH, address[] tokens)"]),
      functionName: "withdraw",
      args: [userAddress as `0x${string}`, 1n, []],
    });
  } else if (claim.kind === "wormhole_redeem") {
    if (!claim.vaaHex || !claim.vaaHex.startsWith("0x")) {
      throw new Error("Signed Wormhole VAA payload is missing.");
    }
    data = encodeFunctionData({
      abi: parseAbi(["function completeTransfer(bytes encodedVm)"]),
      functionName: "completeTransfer",
      args: [claim.vaaHex as `0x${string}`],
    });
  } else if (claim.kind === "lido_claim") {
    if (!claim.lidoRequestIds?.length || !claim.lidoHints?.length) {
      throw new Error("Lido withdrawal request IDs or checkpoint hints are missing.");
    }
    data = encodeFunctionData({
      abi: parseAbi(["function claimWithdrawals(uint256[] _requestIds, uint256[] _hints)"]),
      functionName: "claimWithdrawals",
      args: [
        claim.lidoRequestIds.map((id) => BigInt(id)),
        claim.lidoHints.map((h) => BigInt(h)),
      ],
    });
  } else if (claim.kind === "blur_withdraw") {
    if (!claim.amountWei || BigInt(claim.amountWei) <= 0n) {
      throw new Error("No withdrawable Blur Pool ETH balance.");
    }
    data = encodeFunctionData({
      abi: parseAbi(["function withdraw(uint256 amount)"]),
      functionName: "withdraw",
      args: [BigInt(claim.amountWei)],
    });
  } else {
    throw new Error("Unsupported claim action type");
  }

  const txHash = (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: userAddress,
        to: claim.contractAddress,
        data,
        value: "0x0",
      },
    ],
  })) as string;

  const chainCfg = EVM_CHAINS.find((c) => c.id === claim.chainId);
  const explorerBase =
    chainCfg?.explorerTx ||
    (claim.chainId === 7777777
      ? "https://explorer.zora.energy/tx/"
      : claim.chainId === 43114
        ? "https://snowtrace.io/tx/"
        : claim.chainId === 42220
          ? "https://celoscan.io/tx/"
          : undefined);

  return {
    txHash,
    explorerTxUrl: explorerBase ? `${explorerBase}${txHash}` : undefined,
  };
}

const SAFE_WITHDRAW_FN_RE =
  /^(withdraw|exit|redeem|unstake|claim|claimReward|claimRewards|getReward|harvest|removeLiquidity|collect|burn|leave)[a-zA-Z0-9_]*\([^()]{0,220}\)/i;

function parseRabbyFuncToAbiItem(funcStr: string) {
  let depth = 0;
  let endIdx = -1;
  for (let i = 0; i < funcStr.length; i++) {
    if (funcStr[i] === "(") depth++;
    else if (funcStr[i] === ")") {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  const sig = endIdx !== -1 ? funcStr.slice(0, endIdx + 1) : funcStr;
  return parseAbiItem(`function ${sig}`);
}

function coerceRabbyArgs(
  inputs: readonly { type: string }[],
  rawParams: unknown[]
): unknown[] {
  return inputs.map((inp, idx) => {
    const val = rawParams[idx];
    if (inp.type.startsWith("uint") || inp.type.startsWith("int")) {
      if (Array.isArray(val)) return val.map((x) => BigInt(String(x)));
      return BigInt(String(val));
    }
    if (inp.type === "bool") {
      return val === true || val === "true";
    }
    return val;
  });
}

/**
 * 1-Click Universal DeFi Withdraw (powered by Rabby `withdraw_actions` + strict allowlist + eth_call preflight!).
 * Refuses any non-withdraw/approve/transfer function signature and simulates via eth_call BEFORE prompting wallet.
 */
export async function executeEvmDefiWithdraw(params: {
  provider: EIP1193Provider;
  userAddress: string;
  action: EvmDefiWithdrawAction;
}): Promise<{ txHash: string; explorerTxUrl?: string }> {
  const { provider, userAddress, action } = params;
  if (!EVM_ADDR_RE.test(action.contractAddress) || !SAFE_WITHDRAW_FN_RE.test(action.func)) {
    throw new Error("This DeFi withdrawal signature did not pass safety validation — withdraw on protocol site.");
  }

  const abiItem = parseRabbyFuncToAbiItem(action.func);
  if (abiItem.type !== "function") {
    throw new Error("Invalid DeFi withdrawal ABI.");
  }
  const args = coerceRabbyArgs(abiItem.inputs || [], action.params || []);
  const data = encodeFunctionData({
    abi: [abiItem],
    functionName: abiItem.name,
    args,
  });

  await ensureEvmChain(provider, action.chainId);

  // Preflight eth_call simulation so reverting/locked positions fail gracefully before signing!
  try {
    await provider.request({
      method: "eth_call",
      params: [{ from: userAddress, to: action.contractAddress, data }, "latest"],
    });
  } catch (simErr: unknown) {
    const msg =
      (simErr as { shortMessage?: string; message?: string })?.shortMessage ||
      (simErr as { message?: string })?.message ||
      "Simulation reverted on-chain";
    throw new Error(`Preflight simulation reverted (${msg.slice(0, 90)}) — withdraw directly on protocol UI.`);
  }

  const txHash = (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: userAddress,
        to: action.contractAddress,
        data,
        value: "0x0",
      },
    ],
  })) as string;

  const chainCfg = EVM_CHAINS.find((c) => c.id === action.chainId);
  return {
    txHash,
    explorerTxUrl: chainCfg ? `${chainCfg.explorerTx}${txHash}` : undefined,
  };
}

"use client";

import { checkedRecipient, gasCost, verifyAccount } from "../cash-out";
import { compareRoutes, type Route } from "./routes";
import {
  formatEther,
  formatUnits,
  zeroAddress,
  toHex,
  encodeFunctionData,
  parseAbi,
  parseAbiItem,
} from "viem";
import { EVM_CHAINS } from "@/config/chains";
import type {
  EvmDefiWithdrawAction,
  EvmHiddenClaimAction,
  EvmTokenHolding,
  NftOfferItem,
  StuckNonceItem,
  TxConfirmHandler,
  TxReviewDetails,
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
const ETH_MAINNET_USDT = "0xdac17f958d2ee523a2206206994597c13d831ec7";

function formatTxReviewText(details: TxReviewDetails): string {
  const lines = [details.title];
  if (details.subtitle) lines.push(details.subtitle);
  lines.push(`Network: ${details.chainName}`);
  if (details.contractAddress) lines.push(`Target: ${details.contractAddress}`);
  if (details.grossLabel) lines.push(`Estimated value: ${details.grossLabel}`);
  if (details.gasLabel) lines.push(`Estimated gas: ${details.gasLabel}`);
  if (details.feeLabel) lines.push(`Fee: ${details.feeLabel}`);
  if (details.netLabel) lines.push(`Estimated net: ${details.netLabel}`);
  if (details.steps?.length) {
    lines.push("Steps:");
    details.steps.forEach((s, i) => lines.push(`  ${i + 1}. ${s}`));
  }
  if (details.warning) lines.push(`Warning: ${details.warning}`);
  lines.push(details.confirmLabel ? `${details.confirmLabel}?` : "Review in your wallet?");
  return lines.join("\n");
}

async function confirmOrPrompt(
  details: TxReviewDetails,
  confirmHandler?: TxConfirmHandler,
): Promise<boolean> {
  if (confirmHandler) return await confirmHandler(details);
  if (typeof window !== "undefined" && typeof window.confirm === "function") {
    return window.confirm(formatTxReviewText(details));
  }
  return false;
}

function encodeErc20Approve(spender: string, amount: bigint): string {
  const spPad = spender.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const amtHex = amount.toString(16).padStart(64, "0");
  return `0x095ea7b3${spPad}${amtHex}`;
}

function encodeErc20Allowance(owner: string, spender: string): string {
  const ownPad = owner.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const spPad = spender.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  return `0xdd62ed3e${ownPad}${spPad}`;
}

function encodeErc721GetApproved(tokenId: bigint): string {
  return `0x081812fc${tokenId.toString(16).padStart(64, "0")}`;
}

function encodeErc721Approve(to: string, tokenId: bigint): string {
  const toPad = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const idHex = tokenId.toString(16).padStart(64, "0");
  return `0x095ea7b3${toPad}${idHex}`;
}

async function assertContractDeployed(
  provider: EIP1193Provider,
  contractAddress: string,
  label: string,
): Promise<void> {
  let code: string | null = null;
  try {
    const raw = await provider.request({
      method: "eth_getCode",
      params: [contractAddress, "latest"],
    });
    if (typeof raw === "string") code = raw.trim();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const errCode = (err as { code?: number })?.code;
    if (errCode !== -32601 && !/unexpected request|method not found|not supported/i.test(msg)) {
      throw err;
    }
  }
  if (code !== null && /^0x0*$/i.test(code)) {
    throw new Error(
      `${label} contract (${contractAddress}) has no deployed bytecode on this network — transaction blocked.`,
    );
  }
}

async function readErc20Allowance(
  provider: EIP1193Provider,
  tokenAddress: string,
  owner: string,
  spender: string,
): Promise<bigint> {
  try {
    const raw = await provider.request({
      method: "eth_call",
      params: [{ to: tokenAddress, data: encodeErc20Allowance(owner, spender) }, "latest"],
    });
    if (typeof raw === "string" && /^0x[0-9a-f]{1,64}$/i.test(raw)) {
      return BigInt(raw);
    }
  } catch {
    // fail closed to 0n so approval will be requested if needed
  }
  return 0n;
}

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
  timeoutMs = 60_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const receipt = (await provider.request({
        method: "eth_getTransactionReceipt",
        params: [txHash],
      })) as { status?: string } | null;
      if (receipt?.status === "0x0" || receipt?.status === "0x1") {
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
  throw new Error(`Approval not confirmed. Check ${txHash} before retrying.`);
}

async function estimateNativeGasReserve(provider: EIP1193Provider, chainId: number): Promise<bigint> {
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

export async function connectEvmWallet(provider: EIP1193Provider): Promise<string> {
  const accounts = (await provider.request({
    method: "eth_requestAccounts",
  })) as string[];
  if (!accounts?.[0]) throw new Error("No EVM account returned by wallet");
  return accounts[0];
}

export async function ensureEvmChain(provider: EIP1193Provider, chainId: number): Promise<void> {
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

/** Rank executable quotes by estimated output less network gas. */
export async function executeEvmRelaySweep(params: {
  provider: EIP1193Provider;
  userAddress: string;
  destinationAddress: string;
  destinationChainId: number;
  holding: EvmTokenHolding;
  nativeUsd: number;
  review?: (message: string) => boolean;
  confirmHandler?: TxConfirmHandler;
}): Promise<EvmSweepStepResult> {
  const {
    provider,
    userAddress,
    destinationAddress,
    destinationChainId,
    holding,
    nativeUsd,
    review,
    confirmHandler,
  } = params;
  const { chainId } = holding;
  const sameWallet = destinationAddress.toLowerCase() === userAddress.toLowerCase();
  const sameChain = chainId === destinationChainId;
  const to = sameWallet ? userAddress : checkedRecipient(destinationAddress, userAddress);
  if (!chainId || (sameChain && sameWallet && holding.isNative))
    throw new Error("Select a different destination.");
  if (!holding.isNative && !EVM_ADDR_RE.test(holding.tokenAddress || ""))
    throw new Error("Missing token contract.");
  const raw = parseRawAmountBigInt(holding);
  await ensureEvmChain(provider, chainId);
  await verifyAccount(provider, userAddress, chainId);
  const reserve = holding.isNative ? await estimateNativeGasReserve(provider, chainId) : 0n;
  const amount = raw - reserve;
  if (amount <= 0n) throw new Error("Exact balance unavailable or insufficient after gas reserve.");
  const native = BigInt(
    String(await provider.request({ method: "eth_getBalance", params: [userAddress, "latest"] })),
  );
  if (native <= 0n || (holding.isNative && native < raw))
    throw new Error("Insufficient native balance. Rescan the wallet.");
  const started = Date.now();
  let routes: Route[];
  if (sameChain && !sameWallet) {
    const tx = {
      from: userAddress,
      to: holding.isNative ? to : holding.tokenAddress!,
      data: holding.isNative ? "0x" : encodeErc20Transfer(to, amount),
      value: holding.isNative ? toHex(amount) : "0x0",
    };
    const gasUsd = Number(formatEther(await gasCost(provider, tx, chainId))) * nativeUsd;
    const outUsd = Number(formatUnits(amount, holding.decimals)) * holding.priceUsd;
    if (!(outUsd > gasUsd && gasUsd > 0 && Number.isFinite(outUsd)))
      throw new Error("Transfer uneconomic or gas price unavailable.");
    routes = [{ name: "direct", txs: [tx], appUsd: 0, gasUsd, outUsd, netUsd: outUsd - gasUsd }];
  } else {
    routes = await compareRoutes(
      provider,
      {
        user: userAddress,
        recipient: to,
        originChainId: chainId,
        destinationChainId,
        originCurrency: holding.isNative ? zeroAddress : holding.tokenAddress!,
        amount: amount.toString(),
      },
      nativeUsd,
    );
  }
  const best = routes[0];
  if (!best)
    throw new Error("No supported route with a positive estimated net amount. No transaction sent.");
  const source = EVM_CHAINS.find((c) => c.id === chainId);
  const target = EVM_CHAINS.find((c) => c.id === destinationChainId);
  const txs = best.txs;
  const stepDescriptions = txs.map((t) =>
    t.data.startsWith("0x095ea7b3")
      ? BigInt("0x" + t.data.slice(-64)) === 0n
        ? `Reset USDT allowance to 0 for 0x${t.data.slice(34, 74)}`
        : `Approve exact input for 0x${t.data.slice(34, 74)}`
      : `Transaction to ${t.to}`,
  );
  const lines = [
    `${formatUnits(amount, holding.decimals)} ${holding.symbol} on ${holding.chainName} → ${target?.name || destinationChainId} (${best.name === "direct" ? holding.symbol : target?.nativeSymbol || "native coin"})`,
    `Recipient: ${to}`,
    ...(reserve ? [`Held back for gas: ${formatEther(reserve)} ${holding.symbol}`] : []),
    ...routes.map(
      (r, i) =>
        `${i ? "" : "Selected · "}${r.name}: $${r.outUsd.toFixed(4)} out − ~$${r.gasUsd.toFixed(4)} gas ≈ $${r.netUsd.toFixed(4)} net`,
    ),
    `App fee included in output: ~$${best.appUsd.toFixed(4)}. Final fees can vary.`,
    ...stepDescriptions,
    `Review ${txs.length} transaction(s) in your wallet?`,
  ];
  const approved = confirmHandler
    ? await confirmHandler({
        title: `Sweep ${formatUnits(amount, holding.decimals)} ${holding.symbol} via ${best.name}`,
        subtitle: `${holding.chainName} → ${target?.name || destinationChainId} · Recipient ${to}`,
        chainName: holding.chainName,
        contractAddress: txs.at(-1)?.to,
        explorerUrl: source ? `${source.explorerAddr}${txs.at(-1)?.to}` : undefined,
        grossLabel: `$${best.outUsd.toFixed(4)}`,
        gasLabel: `~$${best.gasUsd.toFixed(4)}`,
        feeLabel: best.appUsd > 0 ? `~$${best.appUsd.toFixed(4)} app fee (included)` : undefined,
        netLabel: `~$${best.netUsd.toFixed(4)}`,
        steps: stepDescriptions,
        warning: reserve
          ? `Held back ${formatEther(reserve)} ${holding.symbol} for gas.`
          : undefined,
        confirmLabel: `Review ${txs.length} transaction(s) in wallet`,
      })
    : review
      ? review(lines.join("\n"))
      : await confirmOrPrompt({
          title: `Sweep ${formatUnits(amount, holding.decimals)} ${holding.symbol}`,
          chainName: holding.chainName,
          grossLabel: `$${best.outUsd.toFixed(4)}`,
          gasLabel: `~$${best.gasUsd.toFixed(4)}`,
          netLabel: `~$${best.netUsd.toFixed(4)}`,
          steps: stepDescriptions,
        });
  if (!approved) throw new Error("Cancelled before signing.");
  let txHash = "";
  for (let i = 0; i < txs.length; i++) {
    const tx = txs[i];
    const gas = await gasCost(provider, tx, chainId);
    const available = BigInt(
      String(await provider.request({ method: "eth_getBalance", params: [userAddress, "latest"] })),
    );
    if (
      available < BigInt(tx.value) + gas ||
      (nativeUsd > 0 && Number(formatEther(gas)) * nativeUsd > best.gasUsd * 1.3)
    )
      throw new Error("Gas changed or insufficient balance. Review a new quote.");
    await verifyAccount(provider, userAddress, chainId);
    if (Date.now() - started > 60000)
      throw new Error("Quote expired. Check any pending approvals and review a new quote.");
    txHash = String(
      await provider.request({
        method: "eth_sendTransaction",
        params: [{ ...tx, chainId: toHex(chainId) }],
      }),
    );
    if (i < txs.length - 1) await waitForEvmTxReceipt(provider, txHash);
  }
  return {
    holding,
    txHash,
    explorerTxUrl: source ? source.explorerTx + txHash : undefined,
    routeProvider: best.name,
    estimatedOutUsd: best.outUsd,
  };
}

/**
 * 1-Click OpenSea v2 Seaport Instant-Sell right inside Unbury.
 * Switches chain, verifies account, prefers ERC-721 single-token approve over setApprovalForAll,
 * shows structured confirmation, and executes the verified funded bid with explicit chainId.
 */
export async function executeEvmNftInstantSell(params: {
  provider: EIP1193Provider;
  userAddress: string;
  offer: NftOfferItem;
  nativeUsd?: number;
  confirmHandler?: TxConfirmHandler;
}): Promise<{ txHash: string; explorerTxUrl?: string }> {
  const { provider, userAddress, offer, nativeUsd = 0, confirmHandler } = params;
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
  await verifyAccount(provider, userAddress, offer.chainId);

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

  let approvalTx: { from: string; to: string; data: string; value: string } | null = null;
  let usesCollectionWideApproval = false;

  if (quote.needsApproval && quote.conduitAddress) {
    // Check ERC-721 single-token getApproved(tokenId) first before requesting any approval
    let singleTokenAlreadyApproved = false;
    let tokenIdBig: bigint | null = null;
    try {
      tokenIdBig = BigInt(offer.tokenId);
      const approvedRes = await provider.request({
        method: "eth_call",
        params: [
          { to: offer.contractAddress, data: encodeErc721GetApproved(tokenIdBig) },
          "latest",
        ],
      });
      if (typeof approvedRes === "string" && approvedRes.length >= 66) {
        const addr = `0x${approvedRes.slice(26, 66)}`.toLowerCase();
        if (addr === quote.conduitAddress.toLowerCase()) {
          singleTokenAlreadyApproved = true;
        }
      }
    } catch {
      // contract may be ERC-1155 without getApproved
    }

    if (!singleTokenAlreadyApproved) {
      // Prefer single-token ERC-721 approve(conduit, tokenId) over collection-wide setApprovalForAll
      let canUseSingleApprove = false;
      if (tokenIdBig !== null) {
        const singleData = encodeErc721Approve(quote.conduitAddress, tokenIdBig);
        try {
          await provider.request({
            method: "eth_estimateGas",
            params: [
              {
                from: userAddress,
                to: offer.contractAddress,
                data: singleData,
                value: "0x0",
              },
            ],
          });
          approvalTx = {
            from: userAddress,
            to: offer.contractAddress,
            data: singleData,
            value: "0x0",
          };
          canUseSingleApprove = true;
        } catch {
          canUseSingleApprove = false;
        }
      }
      if (!canUseSingleApprove) {
        usesCollectionWideApproval = true;
        approvalTx = {
          from: userAddress,
          to: offer.contractAddress,
          data: encodeSetApprovalForAll(quote.conduitAddress, true),
          value: "0x0",
        };
      }
    }
  }

  const fillTx = {
    from: userAddress,
    to: quote.to,
    data: quote.data,
    value: quote.value || "0x0",
  };

  let estGasWei = 0n;
  try {
    if (approvalTx) {
      estGasWei += await gasCost(provider, approvalTx, offer.chainId);
      // Fill cannot simulate before approval; add conservative 180k gas estimate at current gasPrice
      const gpHex = String(await provider.request({ method: "eth_gasPrice" }));
      if (gpHex.startsWith("0x")) estGasWei += BigInt(gpHex) * 180_000n;
    } else {
      estGasWei = await gasCost(provider, fillTx, offer.chainId);
    }
  } catch {
    // non-fatal; show offer proceeds clearly
  }

  const gasUsd = nativeUsd > 0 && estGasWei > 0n ? Number(formatEther(estGasWei)) * nativeUsd : 0;
  const estProceedsUsd = offer.unitOfferNative > 0 && offer.ownedCount > 0
    ? offer.totalUsd / Math.max(1, offer.sellableCount || 1)
    : offer.totalUsd;
  const netUsd = gasUsd > 0 ? estProceedsUsd - gasUsd : estProceedsUsd;
  const chainCfg = EVM_CHAINS.find((c) => c.id === offer.chainId);
  const steps: string[] = [];
  if (approvalTx) {
    steps.push(
      usesCollectionWideApproval
        ? `Approve OpenSea Seaport Conduit (collection-wide setApprovalForAll) on ${offer.contractAddress}`
        : `Approve token #${offer.tokenId} only for OpenSea Seaport Conduit`,
    );
  }
  steps.push(`Accept Seaport offer on ${quote.to} for ~${offer.unitOfferNative.toFixed(4)} ${offer.nativeSymbol}`);

  const ok = await confirmOrPrompt(
    {
      title: `Instant-sell ${offer.collectionName} #${offer.tokenId}`,
      subtitle: `Live OpenSea offer · ${offer.unitOfferNative.toFixed(4)} ${offer.nativeSymbol}`,
      chainName: offer.chainName,
      contractAddress: quote.to,
      explorerUrl: chainCfg ? `${chainCfg.explorerAddr}${quote.to}` : undefined,
      grossLabel: `$${estProceedsUsd.toFixed(2)} (${offer.unitOfferNative.toFixed(4)} ${offer.nativeSymbol})`,
      gasLabel:
        gasUsd > 0
          ? `~$${gasUsd.toFixed(4)}`
          : estGasWei > 0n
            ? `~${Number(formatEther(estGasWei)).toFixed(6)} ${chainCfg?.nativeSymbol || "ETH"}`
            : "Estimated by wallet",
      netLabel: gasUsd > 0 ? `~$${netUsd.toFixed(2)}` : undefined,
      steps,
      warning: usesCollectionWideApproval
        ? "This contract does not support single-token ERC-721 approve() — collection-wide setApprovalForAll for the OpenSea Conduit is required."
        : gasUsd > 0 && netUsd <= 0
          ? "Estimated network gas exceeds the expected offer proceeds."
          : undefined,
      confirmLabel: `Review ${steps.length} transaction(s) in wallet`,
    },
    confirmHandler,
  );
  if (!ok) throw new Error("Cancelled before signing.");

  const chainHex = toHex(offer.chainId);
  if (approvalTx) {
    await verifyAccount(provider, userAddress, offer.chainId);
    const approveHash = (await provider.request({
      method: "eth_sendTransaction",
      params: [{ ...approvalTx, chainId: chainHex }],
    })) as string;
    await waitForEvmTxReceipt(provider, approveHash);
  }

  await verifyAccount(provider, userAddress, offer.chainId);
  const txHash = (await provider.request({
    method: "eth_sendTransaction",
    params: [{ ...fillTx, chainId: chainHex }],
  })) as string;

  return {
    txHash,
    explorerTxUrl: chainCfg ? `${chainCfg.explorerTx}${txHash}` : undefined,
  };
}

/**
 * 1-Click Unstick / Cancel Pending EVM Nonce:
 * Sends a 0-value self-transfer at `nonce = latestNonce` with bumped EIP-1559 fees (1.5x)
 * and legacy gasPrice fallback so the wallet unblocks immediately.
 */
export async function executeEvmCancelStuckNonce(params: {
  provider: EIP1193Provider;
  userAddress: string;
  stuck: StuckNonceItem;
  confirmHandler?: TxConfirmHandler;
}): Promise<{ txHash: string; explorerTxUrl?: string }> {
  const { provider, userAddress, stuck, confirmHandler } = params;
  await ensureEvmChain(provider, stuck.chainId);
  await verifyAccount(provider, userAddress, stuck.chainId);

  const txParams: Record<string, string> = {
    from: userAddress,
    to: userAddress,
    value: "0x0",
    nonce: `0x${stuck.latestNonce.toString(16)}`,
    chainId: toHex(stuck.chainId),
  };

  let feeSummary = "Wallet replacement gas";
  let usedEip1559 = false;
  try {
    const [feeHist, maxTipRes] = await Promise.all([
      provider
        .request({ method: "eth_feeHistory", params: ["0x1", "latest", [50]] })
        .catch(() => null),
      provider.request({ method: "eth_maxPriorityFeePerGas" }).catch(() => null),
    ]);
    const hist = feeHist as { baseFeePerGas?: string[]; reward?: string[][] } | null;
    const baseHex = hist?.baseFeePerGas?.[hist.baseFeePerGas.length - 1] || hist?.baseFeePerGas?.[0];
    if (baseHex && baseHex.startsWith("0x")) {
      const baseFee = BigInt(baseHex);
      const rewardHex = hist?.reward?.[0]?.[0];
      const tipRaw =
        typeof maxTipRes === "string" && maxTipRes.startsWith("0x")
          ? BigInt(maxTipRes)
          : rewardHex && rewardHex.startsWith("0x")
            ? BigInt(rewardHex)
            : 1_000_000_000n;
      const minTip = stuck.chainId === 1 ? 1_500_000_000n : 100_000_000n;
      const bumpedTip = (tipRaw * 150n) / 100n > minTip ? (tipRaw * 150n) / 100n : minTip;
      const maxFee = (baseFee * 200n) / 100n + bumpedTip;
      txParams.maxPriorityFeePerGas = `0x${bumpedTip.toString(16)}`;
      txParams.maxFeePerGas = `0x${maxFee.toString(16)}`;
      feeSummary = `EIP-1559 maxFee ${(Number(maxFee) / 1e9).toFixed(2)} gwei / tip ${(Number(bumpedTip) / 1e9).toFixed(2)} gwei (1.5× bump)`;
      usedEip1559 = true;
    }
  } catch {
    usedEip1559 = false;
  }

  if (!usedEip1559) {
    try {
      const gasPriceHex = (await provider.request({ method: "eth_gasPrice" })) as string;
      if (gasPriceHex && gasPriceHex.startsWith("0x")) {
        const bumped = (BigInt(gasPriceHex) * 150n) / 100n;
        txParams.gasPrice = `0x${bumped.toString(16)}`;
        feeSummary = `Legacy gasPrice ${(Number(bumped) / 1e9).toFixed(2)} gwei (1.5× bump)`;
      }
    } catch {
      // let wallet suggest replacement gas
    }
  }

  const chainCfg = EVM_CHAINS.find((c) => c.id === stuck.chainId);
  const ok = await confirmOrPrompt(
    {
      title: `Cancel stuck nonce #${stuck.latestNonce} on ${stuck.chainName}`,
      subtitle: `${stuck.stuckCount} pending tx(s) queued behind nonce ${stuck.latestNonce}`,
      chainName: stuck.chainName,
      contractAddress: userAddress,
      gasLabel: feeSummary,
      steps: [`Send 0-value self-transfer at nonce ${stuck.latestNonce} to replace stuck transaction`],
      confirmLabel: "Review cancel transaction in wallet",
    },
    confirmHandler,
  );
  if (!ok) throw new Error("Cancelled before signing.");

  await verifyAccount(provider, userAddress, stuck.chainId);
  const txHash = (await provider.request({
    method: "eth_sendTransaction",
    params: [txParams],
  })) as string;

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
  confirmHandler?: TxConfirmHandler;
}): Promise<{ mode: "eip5792" | "sequential"; batchIdOrHashes: string[]; count: number }> {
  const { provider, userAddress, destinationAddress, chainId, holdings, confirmHandler } = params;
  const cleanDest = checkedRecipient(destinationAddress.trim(), userAddress);
  if (!EVM_ADDR_RE.test(cleanDest) || cleanDest.toLowerCase() === userAddress.toLowerCase()) {
    throw new Error("Enter a different 0x recipient address to batch-send same-chain tokens.");
  }

  await ensureEvmChain(provider, chainId);
  await verifyAccount(provider, userAddress, chainId);
  const gasReserve = await estimateNativeGasReserve(provider, chainId);
  const nativeUsd = holdings.find((h) => h.isNative)?.priceUsd || holdings[0]?.nativePriceUsd;
  if (!nativeUsd || !Number.isFinite(nativeUsd) || nativeUsd <= 0)
    throw new Error("Native gas price unavailable. Review individual transfers.");
  let fees = 0n;
  let total = 0;
  const descriptions: string[] = [];

  // Order ERC-20 transfers FIRST, native gas coin LAST!
  const ordered = [
    ...holdings.filter((h) => !h.isNative && h.tokenAddress && EVM_ADDR_RE.test(h.tokenAddress)),
    ...holdings.filter((h) => h.isNative),
  ];

  const calls: Array<{ to: string; value: string; data: string }> = [];
  for (const h of ordered) {
    if (h.chainId !== chainId) throw new Error("Batch network mismatch.");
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
    const call = calls.at(-1)!;
    const fee = await gasCost(provider, { ...call, from: userAddress }, chainId);
    const value = Number(formatUnits(amt, h.decimals)) * h.priceUsd;
    if (!Number.isFinite(value) || value <= Number(formatEther(fee)) * nativeUsd) {
      calls.pop();
      continue;
    }
    fees += fee;
    total += value;
    descriptions.push(`${formatUnits(amt, h.decimals)} ${h.symbol}`);
  }

  if (calls.length === 0) {
    throw new Error("No sweepable balances left after gas reserve on this chain.");
  }

  const gasUsd = Number(formatEther(fees)) * nativeUsd;
  const native = BigInt(
    String(await provider.request({ method: "eth_getBalance", params: [userAddress, "latest"] })),
  );
  if (native < calls.reduce((n, c) => n + BigInt(c.value), fees))
    throw new Error("Insufficient gas for batch.");
  const chainCfg = EVM_CHAINS.find((c) => c.id === chainId);
  const batchApproved = await confirmOrPrompt(
    {
      title: `Batch send ${calls.length} asset(s) to ${cleanDest}`,
      subtitle: `Skipped ${holdings.length - calls.length} uneconomic/dust assets`,
      chainName: chainCfg?.name || `Chain ${chainId}`,
      contractAddress: cleanDest,
      grossLabel: `$${total.toFixed(4)}`,
      gasLabel: `~$${gasUsd.toFixed(4)}`,
      netLabel: `~$${(total - gasUsd).toFixed(4)}`,
      steps: descriptions.map((d) => `Transfer ${d}`),
      confirmLabel: "Review these transfers in your wallet",
    },
    confirmHandler,
  );
  if (!batchApproved) throw new Error("Cancelled before signing.");
  await verifyAccount(provider, userAddress, chainId);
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
    // Never replay a batch after a timeout or an ambiguous wallet response.
    if (code !== 4200 && code !== -32601) throw e;
    const seqApproved = await confirmOrPrompt(
      {
        title: `Wallet does not support EIP-5792 batching`,
        chainName: chainCfg?.name || `Chain ${chainId}`,
        steps: descriptions.map((d) => `Individual transfer: ${d}`),
        confirmLabel: `Review ${calls.length} individual transfers`,
      },
      confirmHandler,
    );
    if (!seqApproved) throw new Error("Cancelled before signing.");
    // Fallback for older wallets without EIP-5792 support
    const hashes: string[] = [];
    for (const c of calls) {
      await verifyAccount(provider, userAddress, chainId);
      const h = (await provider.request({
        method: "eth_sendTransaction",
        params: [{ from: userAddress, to: c.to, value: c.value, data: c.data, chainId: toHex(chainId) }],
      })) as string;
      hashes.push(h);
    }
    return { mode: "sequential", batchIdOrHashes: hashes, count: hashes.length };
  }
}

async function reviewRecovery(
  provider: EIP1193Provider,
  from: string,
  action: { chainId: number; contractAddress: string; chainName: string; title?: string; steps?: string[] },
  data: string,
  grossUsd: number,
  nativeUsd: number,
  confirmHandler?: TxConfirmHandler,
) {
  const tx = { from, to: action.contractAddress, data, value: "0x0", chainId: toHex(action.chainId) };
  await verifyAccount(provider, from, action.chainId);
  const gas = await gasCost(provider, tx, action.chainId);
  const gasUsd = Number(formatEther(gas)) * nativeUsd;
  if (!Number.isFinite(grossUsd) || !Number.isFinite(gasUsd) || gasUsd <= 0 || grossUsd <= gasUsd)
    throw new Error(
      "Claim amount or gas could not be verified, or fees exceed the expected return. Review on the protocol site.",
    );
  const available = BigInt(
    String(await provider.request({ method: "eth_getBalance", params: [from, "latest"] })),
  );
  if (available < gas) throw new Error("Insufficient native balance to pay gas.");
  const created = Date.now();
  const chainCfg = EVM_CHAINS.find((c) => c.id === action.chainId);
  const ok = await confirmOrPrompt(
    {
      title: action.title || `On-chain recovery on ${action.chainName}`,
      chainName: action.chainName,
      contractAddress: action.contractAddress,
      explorerUrl: chainCfg ? `${chainCfg.explorerAddr}${action.contractAddress}` : undefined,
      grossLabel: `$${grossUsd.toFixed(4)}`,
      gasLabel: `~$${gasUsd.toFixed(4)}`,
      netLabel: `~$${(grossUsd - gasUsd).toFixed(4)}`,
      steps: action.steps,
      confirmLabel: "Review transaction and verify simulated payout in wallet",
    },
    confirmHandler,
  );
  if (!ok) throw new Error("Cancelled before signing.");
  await verifyAccount(provider, from, action.chainId);
  if (Date.now() - created > 60000 || (await gasCost(provider, tx, action.chainId)) * 100n > gas * 130n)
    throw new Error("Gas estimate changed or expired. Preview again.");
  return String(await provider.request({ method: "eth_sendTransaction", params: [tx] }));
}

/**
 * 1-Click On-Chain Claim for Stuck Bridges & Protocol Rewards right inside Unbury:
 * - Circle CCTP: calls MessageTransmitter.receiveMessage(messageBytes, attestation) on destination chain
 * - Zora ProtocolRewards: calls ProtocolRewards.withdraw(userAddress, amountWei)
 */
export async function executeEvmHiddenClaim(params: {
  provider: EIP1193Provider;
  userAddress: string;
  claim: EvmHiddenClaimAction;
  grossUsd: number;
  nativeUsd: number;
  confirmHandler?: TxConfirmHandler;
}): Promise<{ txHash: string; explorerTxUrl?: string }> {
  const { provider, userAddress, claim, confirmHandler } = params;
  await ensureEvmChain(provider, claim.chainId);
  await assertContractDeployed(provider, claim.contractAddress, claim.buttonLabel || "Claim");

  let data: `0x${string}`;
  if (claim.kind === "cctp_mint") {
    if (!claim.messageBytes || !claim.attestation) {
      throw new Error("Circle CCTP attestation is not ready yet — rescan in a moment.");
    }
    data = encodeFunctionData({
      abi: parseAbi(["function receiveMessage(bytes message, bytes attestation) returns (bool)"]),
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
      args: [claim.lidoRequestIds.map((id) => BigInt(id)), claim.lidoHints.map((h) => BigInt(h))],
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

  const txHash = await reviewRecovery(
    provider,
    userAddress,
    { ...claim, title: claim.buttonLabel || `Claim on ${claim.chainName}` },
    data,
    params.grossUsd,
    params.nativeUsd,
    confirmHandler,
  );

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

function coerceRabbyArgs(inputs: readonly { type: string }[], rawParams: unknown[]): unknown[] {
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
 * Refuses any non-withdraw/approve/transfer function signature, checks deployed contract bytecode,
 * handles exact ERC-20 approval when `needApprove` is required, refreshes stale deadlines,
 * and simulates via eth_call BEFORE prompting wallet.
 */
export async function executeEvmDefiWithdraw(params: {
  provider: EIP1193Provider;
  userAddress: string;
  action: EvmDefiWithdrawAction;
  grossUsd: number;
  nativeUsd: number;
  confirmHandler?: TxConfirmHandler;
}): Promise<{ txHash: string; explorerTxUrl?: string }> {
  const { provider, userAddress, action, confirmHandler } = params;
  if (!EVM_ADDR_RE.test(action.contractAddress) || !SAFE_WITHDRAW_FN_RE.test(action.func)) {
    throw new Error(
      "This DeFi withdrawal signature did not pass safety validation — withdraw on protocol site.",
    );
  }

  const abiItem = parseRabbyFuncToAbiItem(action.func);
  if (abiItem.type !== "function") {
    throw new Error("Invalid DeFi withdrawal ABI.");
  }

  // Refresh explicit or stale epoch deadlines (e.g. removeLiquidity* calls captured earlier)
  const rawParams = [...(action.params || [])];
  const nowSec = Math.floor(Date.now() / 1000);
  const freshDeadline = String(nowSec + 1200);
  if (
    typeof action.deadlineParamIndex === "number" &&
    action.deadlineParamIndex >= 0 &&
    action.deadlineParamIndex < rawParams.length
  ) {
    rawParams[action.deadlineParamIndex] = freshDeadline;
  } else if (/removeLiquidity|decreaseLiquidity|burn|exit/i.test(abiItem.name)) {
    const inputs = abiItem.inputs || [];
    for (let i = 0; i < inputs.length && i < rawParams.length; i++) {
      const inp = inputs[i];
      if (!inp.type.startsWith("uint")) continue;
      const isNamedDeadline = /deadline/i.test(inp.name || "");
      const isLastUint = i === inputs.length - 1;
      if (isNamedDeadline || isLastUint) {
        try {
          const val = Number(BigInt(String(rawParams[i])));
          if (val >= 1_600_000_000 && val <= nowSec + 60) {
            rawParams[i] = freshDeadline;
          }
        } catch {
          // ignore non-numeric
        }
      }
    }
  }

  const args = coerceRabbyArgs(abiItem.inputs || [], rawParams);
  const data = encodeFunctionData({
    abi: [abiItem],
    functionName: abiItem.name,
    args,
  });

  await ensureEvmChain(provider, action.chainId);
  await verifyAccount(provider, userAddress, action.chainId);
  await assertContractDeployed(provider, action.contractAddress, action.label || "DeFi");

  // Handle optional exact ERC-20 approval required before LP/receipt withdrawal
  const approveTxs: Array<{ from: string; to: string; data: string; value: string; desc: string }> = [];
  if (action.needApprove) {
    const { tokenAddress, spender, rawAmount } = action.needApprove;
    if (!EVM_ADDR_RE.test(tokenAddress) || !EVM_ADDR_RE.test(spender) || !/^\d+$/.test(rawAmount)) {
      throw new Error("Invalid DeFi approval metadata.");
    }
    const needRaw = BigInt(rawAmount);
    if (needRaw > 0n) {
      await assertContractDeployed(provider, tokenAddress, "Approval token");
      const currentAllowance = await readErc20Allowance(provider, tokenAddress, userAddress, spender);
      if (currentAllowance < needRaw) {
        if (
          action.chainId === 1 &&
          tokenAddress.toLowerCase() === ETH_MAINNET_USDT &&
          currentAllowance > 0n
        ) {
          approveTxs.push({
            from: userAddress,
            to: tokenAddress,
            data: encodeErc20Approve(spender, 0n),
            value: "0x0",
            desc: `Reset USDT allowance to 0 for ${spender}`,
          });
        }
        approveTxs.push({
          from: userAddress,
          to: tokenAddress,
          data: encodeErc20Approve(spender, needRaw),
          value: "0x0",
          desc: `Approve exact amount (${rawAmount}) on ${tokenAddress} for ${spender}`,
        });
      }
    }
  }

  const chainCfg = EVM_CHAINS.find((c) => c.id === action.chainId);

  if (approveTxs.length > 0) {
    // Estimate approval gas + conservative withdraw gas before asking user to confirm all steps
    const approveGas = await gasCost(provider, approveTxs[0], action.chainId);
    const estTotalGas = approveGas * BigInt(approveTxs.length + 3);
    const gasUsd = Number(formatEther(estTotalGas)) * params.nativeUsd;
    if (
      !Number.isFinite(params.grossUsd) ||
      !Number.isFinite(gasUsd) ||
      gasUsd <= 0 ||
      params.grossUsd <= gasUsd
    ) {
      throw new Error(
        "Claim amount or gas could not be verified, or fees exceed the expected return. Review on the protocol site.",
      );
    }
    const available = BigInt(
      String(await provider.request({ method: "eth_getBalance", params: [userAddress, "latest"] })),
    );
    if (available < estTotalGas) {
      throw new Error("Insufficient native balance to pay approval and withdrawal gas.");
    }

    const steps = [
      ...approveTxs.map((t) => t.desc),
      `Call ${abiItem.name}() on ${action.contractAddress}`,
    ];
    const ok = await confirmOrPrompt(
      {
        title: action.label || `DeFi ${action.actionType || "withdraw"} on ${action.chainName}`,
        chainName: action.chainName,
        contractAddress: action.contractAddress,
        explorerUrl: chainCfg ? `${chainCfg.explorerAddr}${action.contractAddress}` : undefined,
        grossLabel: `$${params.grossUsd.toFixed(4)}`,
        gasLabel: `~$${gasUsd.toFixed(4)} (${steps.length} txs)`,
        netLabel: `~$${(params.grossUsd - gasUsd).toFixed(4)}`,
        steps,
        confirmLabel: `Review ${steps.length} transaction(s) in wallet`,
      },
      confirmHandler,
    );
    if (!ok) throw new Error("Cancelled before signing.");

    const chainHex = toHex(action.chainId);
    for (const atx of approveTxs) {
      await verifyAccount(provider, userAddress, action.chainId);
      const approveHash = String(
        await provider.request({
          method: "eth_sendTransaction",
          params: [{ from: atx.from, to: atx.to, data: atx.data, value: atx.value, chainId: chainHex }],
        }),
      );
      await waitForEvmTxReceipt(provider, approveHash);
    }

    // Now that exact approval is confirmed on-chain, run eth_call preflight before sending withdraw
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
      throw new Error(
        `Preflight simulation reverted after approval (${msg.slice(0, 90)}) — withdraw directly on protocol UI.`,
      );
    }

    const withdrawTx = {
      from: userAddress,
      to: action.contractAddress,
      data,
      value: "0x0",
      chainId: chainHex,
    };
    const wGas = await gasCost(provider, withdrawTx, action.chainId);
    const availAfter = BigInt(
      String(await provider.request({ method: "eth_getBalance", params: [userAddress, "latest"] })),
    );
    if (availAfter < wGas) throw new Error("Insufficient native balance to pay withdrawal gas.");
    await verifyAccount(provider, userAddress, action.chainId);
    const txHash = String(
      await provider.request({ method: "eth_sendTransaction", params: [withdrawTx] }),
    );
    return {
      txHash,
      explorerTxUrl: chainCfg ? `${chainCfg.explorerTx}${txHash}` : undefined,
    };
  }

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
    throw new Error(
      `Preflight simulation reverted (${msg.slice(0, 90)}) — withdraw directly on protocol UI.`,
    );
  }

  const txHash = await reviewRecovery(
    provider,
    userAddress,
    {
      ...action,
      title: action.label || `DeFi ${action.actionType || "withdraw"} on ${action.chainName}`,
      steps: [`Call ${abiItem.name}() on ${action.contractAddress}`],
    },
    data,
    params.grossUsd,
    params.nativeUsd,
    confirmHandler,
  );

  return {
    txHash,
    explorerTxUrl: chainCfg ? `${chainCfg.explorerTx}${txHash}` : undefined,
  };
}

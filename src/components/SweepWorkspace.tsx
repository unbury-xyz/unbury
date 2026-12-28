"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogViewport,
} from "@ui-sdk/react/dialog";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Flame,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { FEE_CONFIG, isTreasuryConfigured } from "@/config/fees";
import { shortAddr } from "@/lib/address";
import { buildByokHeaders, loadByokRpc } from "@/lib/byok";
import { hiddenAmounts } from "@/lib/summary";
import type {
  EvmAddressScan,
  EvmHiddenFinding,
  EvmProtocolPosition,
  EvmTokenHolding,
  NftOfferItem,
  SolanaAddressScan,
  SolanaStakeAction,
  SolanaTokenAccountItem,
  StarknetAddressScan,
  StuckNonceItem,
  TxConfirmHandler,
  TxReviewDetails,
  UnifiedScanSummary,
} from "@/lib/types";
import {
  connectEvmWallet,
  discoverEvmWallets,
  executeEvmCancelStuckNonce,
  executeEvmChainBatchSend,
  executeEvmDefiWithdraw,
  executeEvmHiddenClaim,
  executeEvmNftInstantSell,
  executeEvmRelaySweep,
  type DiscoveredEvmWallet,
} from "@/lib/wallets/evm-connector";
import {
  connectSolanaWallet,
  discoverSolanaWallets,
  executeSolanaBatchedReclaim,
  executeSolanaStakeAction,
  executeSolanaTokenSwapToSol,
  type DiscoveredSolanaWallet,
  type SolanaBatchReclaimResult,
} from "@/lib/wallets/solana-sweeper";
import {
  connectStarknetWallet,
  discoverStarknetWallets,
  executeStarknetOneClickSweep,
  type DiscoveredStarknetWallet,
  type StarknetMulticallResult,
} from "@/lib/wallets/starknet-sweeper";
import { TurnstileGuard } from "./TurnstileGuard";
import { useTxReview } from "./TxReviewModal";

const TURNSTILE_SITE_KEY = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "").trim();

type SweepEco = "solana" | "evm" | "starknet";

interface SweepWorkspaceProps {
  initialSummary?: UnifiedScanSummary | null;
  initialEco?: SweepEco;
  initialAddress?: string;
  mode?: "recover" | "empty";
  onSwitchToEmpty?: () => void;
}

const DEST_EVM_CHAINS = [
  { id: 42161, name: "Arbitrum One (ETH)" },
  { id: 8453, name: "Base (ETH)" },
  { id: 10, name: "Optimism (ETH)" },
  { id: 56, name: "BNB Chain (BNB)" },
  { id: 1, name: "Ethereum Mainnet (ETH)" },
];

const RECLAIM_FAQ = [
  {
    q: "Is closing empty Solana accounts safe for future airdrops?",
    a: "Yes. Closing a 0-balance token account only deletes the empty storage slot and returns your ~0.00204 SOL rent deposit. Your wallet history, past swaps, and protocol eligibility remain permanently on-chain.",
  },
  {
    q: "Why is Safe Mode on by default?",
    a: "In Safe Mode, Unbury only closes empty 0-balance accounts and lets you swap leftover liquid tokens to SOL via Jupiter — zero tokens or NFTs can be burned. Pro Burn Mode unlocks burning zero-value spam dust only after explicit confirmation.",
  },
  {
    q: "Can Unbury move funds without my signature?",
    a: "Never. Unbury never sees private keys in web mode. Every batch transaction or swap is simulated inside Phantom, Rabby, MetaMask, or Argent X so you inspect exact balance changes before signing.",
  },
];

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return "$0.00";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtBal(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  if (n < 0.0001) return n.toExponential(2);
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (n >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return n.toFixed(5);
}

/** Humanizes raw Solidity ABI function signatures for DeFi withdrawal rows */
function humanizeDefiAction(func?: string, label?: string): string {
  if (func) {
    const fnName = func.split("(")[0].trim().toLowerCase();
    if (fnName.startsWith("withdrawfromstream")) return "Withdraw stream";
    if (fnName.startsWith("removeliquidity")) return "Remove liquidity";
    if (fnName.startsWith("redeem")) return "Withdraw position";
    if (fnName.startsWith("unstake")) return "Unstake position";
    if (fnName.startsWith("withdraw") || fnName.startsWith("exit") || fnName.startsWith("leave")) {
      return "Withdraw position";
    }
    if (
      fnName.startsWith("claim") ||
      fnName.startsWith("getreward") ||
      fnName.startsWith("harvest") ||
      fnName.startsWith("collect")
    ) {
      return "Claim rewards";
    }
    if (fnName.startsWith("burn")) return "Redeem LP position";
  }
  return label || "Withdraw position";
}

function pickInitialSolScan(
  summary?: UnifiedScanSummary | null,
  address?: string,
): SolanaAddressScan | null {
  if (!summary?.solana?.length) return null;
  if (address) {
    const matched = summary.solana.find((s) => s.address === address);
    if (matched) return matched;
  }
  return summary.solana[0];
}

function pickInitialEvmScan(
  summary?: UnifiedScanSummary | null,
  address?: string,
): EvmAddressScan | null {
  if (!summary?.evm?.length) return null;
  if (address) {
    const lower = address.toLowerCase();
    const matched = summary.evm.find((e) => e.address.toLowerCase() === lower);
    if (matched) return matched;
  }
  return summary.evm[0];
}

function pickInitialSnScan(
  summary?: UnifiedScanSummary | null,
  address?: string,
): StarknetAddressScan | null {
  if (!summary?.starknet?.length) return null;
  if (address) {
    const lower = address.toLowerCase();
    const matched = summary.starknet.find((s) => s.address.toLowerCase() === lower);
    if (matched) return matched;
  }
  return summary.starknet[0];
}

export function SweepWorkspace({
  initialSummary,
  initialEco = "solana",
  initialAddress,
  mode = "empty",
  onSwitchToEmpty,
}: SweepWorkspaceProps) {
  const { confirmTx, modalElement } = useTxReview();
  const isRecoverMode = mode === "recover";

  const [eco, setEco] = useState<SweepEco>(
    isRecoverMode && initialEco === "starknet" ? "evm" : initialEco,
  );
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [connectHintEco, setConnectHintEco] = useState<"evm" | "solana" | null>(null);
  const evmHeaderRef = useRef<HTMLDivElement>(null);
  const solHeaderRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEco(isRecoverMode && initialEco === "starknet" ? "evm" : initialEco);
  }, [initialEco, isRecoverMode]);

  const [solWallets, setSolWallets] = useState<DiscoveredSolanaWallet[]>([]);
  const [evmWallets, setEvmWallets] = useState<DiscoveredEvmWallet[]>([]);
  const [snWallets, setSnWallets] = useState<DiscoveredStarknetWallet[]>([]);

  // Solana Safe Mode vs Pro Burn Mode
  const [proBurnMode, setProBurnMode] = useState(false);
  const [proWarningOpen, setProWarningOpen] = useState(false);

  const [activeSolWallet, setActiveSolWallet] = useState<DiscoveredSolanaWallet | null>(null);
  const [solAddr, setSolAddr] = useState("");
  const [solScan, setSolScan] = useState<SolanaAddressScan | null>(() =>
    pickInitialSolScan(initialSummary, initialAddress),
  );
  const [solLoading, setSolLoading] = useState(false);
  const [solSelected, setSolSelected] = useState<Record<string, boolean>>({});
  const [solSweeping, setSolSweeping] = useState(false);
  const [solResult, setSolResult] = useState<SolanaBatchReclaimResult | null>(null);
  const [solError, setSolError] = useState("");
  const [solSwapMap, setSolSwapMap] = useState<
    Record<string, { loading?: boolean; signature?: string; outSol?: number; error?: string }>
  >({});
  const [solStakeMap, setSolStakeMap] = useState<
    Record<string, { loading?: boolean; sig?: string; error?: string }>
  >({});

  // EVM
  const [activeEvmWallet, setActiveEvmWallet] = useState<DiscoveredEvmWallet | null>(null);
  const [evmAddr, setEvmAddr] = useState("");
  const [evmScan, setEvmScan] = useState<EvmAddressScan | null>(() =>
    pickInitialEvmScan(initialSummary, initialAddress),
  );
  const [evmLoading, setEvmLoading] = useState(false);
  const [evmDestChain, setEvmDestChain] = useState(42161);
  const [evmDestAddr, setEvmDestAddr] = useState("");
  const [evmError, setEvmError] = useState("");
  const [evmTxMap, setEvmTxMap] = useState<
    Record<
      string,
      {
        loading?: boolean;
        pendingRefresh?: boolean;
        txHash?: string;
        explorerTxUrl?: string;
        routeProvider?: string;
        error?: string;
      }
    >
  >({});
  const evmAddrRef = useRef("");
  useEffect(() => {
    evmAddrRef.current = evmAddr;
  }, [evmAddr]);

  const withReviewContext =
    (extra: Partial<TxReviewDetails>): TxConfirmHandler =>
    (details) => {
      let approvalScope = details.approvalScope ?? extra.approvalScope;
      if (!approvalScope && details.steps?.length) {
        if (details.steps.some((s) => /setApprovalForAll|collection-wide/i.test(s))) {
          approvalScope = "Unlimited (collection-wide setApprovalForAll)";
        } else if (details.steps.some((s) => /Approve token #/i.test(s))) {
          approvalScope = "Single NFT token approval";
        } else if (details.steps.some((s) => /Approve exact/i.test(s))) {
          approvalScope = "Exact amount only";
        }
      }
      return confirmTx({ ...extra, ...details, ...(approvalScope ? { approvalScope } : {}) });
    };
  const [nftSellMap, setNftSellMap] = useState<
    Record<string, { loading?: boolean; txHash?: string; explorerTxUrl?: string; error?: string }>
  >({});
  const [nonceFixMap, setNonceFixMap] = useState<
    Record<number, { loading?: boolean; txHash?: string; explorerTxUrl?: string; error?: string }>
  >({});
  const [chainBatchMap, setChainBatchMap] = useState<
    Record<number, { loading?: boolean; note?: string; error?: string }>
  >({});
  const [claimMap, setClaimMap] = useState<
    Record<string, { loading?: boolean; txHash?: string; explorerTxUrl?: string; error?: string }>
  >({});
  const [defiWithdrawMap, setDefiWithdrawMap] = useState<
    Record<string, { loading?: boolean; txHash?: string; explorerTxUrl?: string; error?: string }>
  >({});
  const [needsTurnstile, setNeedsTurnstile] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);

  // Starknet
  const [activeSnWallet, setActiveSnWallet] = useState<DiscoveredStarknetWallet | null>(null);
  const [snAddr, setSnAddr] = useState("");
  const [snScan, setSnScan] = useState<StarknetAddressScan | null>(() =>
    pickInitialSnScan(initialSummary, initialAddress),
  );
  const [snLoading, setSnLoading] = useState(false);
  const [snBridgeDest, setSnBridgeDest] = useState("");
  const [snIncludeBridge, setSnIncludeBridge] = useState(true);
  const [snSweeping, setSnSweeping] = useState(false);
  const [snResult, setSnResult] = useState<StarknetMulticallResult | null>(null);
  const [snError, setSnError] = useState("");

  useEffect(() => {
    setSolWallets(discoverSolanaWallets());
    setSnWallets(discoverStarknetWallets());
    discoverEvmWallets().then(setEvmWallets);
  }, []);

  // Sync scanned preview wallet when user clicks a specific wallet in ScanResultsView
  useEffect(() => {
    if (!solAddr) {
      setSolScan(pickInitialSolScan(initialSummary, initialAddress));
    }
    if (!evmAddr) {
      setEvmScan(pickInitialEvmScan(initialSummary, initialAddress));
    }
    if (!snAddr) {
      setSnScan(pickInitialSnScan(initialSummary, initialAddress));
    }
  }, [initialSummary, initialAddress, solAddr, evmAddr, snAddr]);

  useEffect(() => {
    if (!solScan) return;
    const next: Record<string, boolean> = {};
    for (const acc of solScan.accounts) {
      if (acc.category === "empty_ata") next[acc.pubkey] = true;
    }
    setSolSelected(next);
  }, [solScan]);

  // If user switches back from Pro Mode to Safe Mode, immediately deselect burnable dust!
  useEffect(() => {
    if (!proBurnMode && solScan) {
      setSolSelected((prev) => {
        const next: Record<string, boolean> = {};
        for (const acc of solScan.accounts) {
          if (acc.category === "empty_ata" && prev[acc.pubkey]) {
            next[acc.pubkey] = true;
          }
        }
        return next;
      });
    }
  }, [proBurnMode, solScan]);

  const scanAddress = async (address: string): Promise<UnifiedScanSummary> => {
    const byok = loadByokRpc();
    const res = await fetch("/api/scan", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...buildByokHeaders(byok, false),
        ...(turnstileToken ? { "x-turnstile-token": turnstileToken } : {}),
      },
      body: JSON.stringify({ addresses: [address], deepHistory: false }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (data?.turnstileRequired && TURNSTILE_SITE_KEY) {
        setNeedsTurnstile(true);
        setTurnstileResetNonce((n) => n + 1);
      }
      throw new Error(data?.error || "Scan failed");
    }
    setNeedsTurnstile(false);
    return data as UnifiedScanSummary;
  };

  const handleConnectSol = async (w: DiscoveredSolanaWallet) => {
    setSolError("");
    setSolResult(null);
    setSolSwapMap({});
    setSolStakeMap({});
    setConnectHintEco(null);
    setSolLoading(true);
    try {
      const addr = await connectSolanaWallet(w.provider);
      setActiveSolWallet(w);
      setSolAddr(addr);
      const rep = await scanAddress(addr);
      setSolScan(rep.solana[0] || null);
    } catch (e) {
      setSolError(e instanceof Error ? e.message : "Wallet connection failed");
    } finally {
      setSolLoading(false);
    }
  };

  const handlePromptSolConnect = () => {
    if (solWallets.length === 1) {
      void handleConnectSol(solWallets[0]);
      return;
    }
    setConnectHintEco("solana");
    solHeaderRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleDisconnectSol = async () => {
    try {
      await activeSolWallet?.provider.disconnect?.();
    } catch {
      // ignore
    }
    setActiveSolWallet(null);
    setSolAddr("");
    setSolScan(pickInitialSolScan(initialSummary, initialAddress));
    setSolSelected({});
    setSolResult(null);
    setSolSwapMap({});
    setSolStakeMap({});
    setSolError("");
  };

  const handleRescanSol = async () => {
    if (!solAddr) return;
    setSolError("");
    setSolLoading(true);
    try {
      const rep = await scanAddress(solAddr);
      setSolScan(rep.solana[0] || null);
    } catch (e) {
      setSolError(e instanceof Error ? e.message : "Rescan failed");
    } finally {
      setSolLoading(false);
    }
  };

  const visibleSolAccounts = useMemo(() => {
    if (!solScan) return [];
    if (proBurnMode && !isRecoverMode) return solScan.accounts;
    return solScan.accounts.filter((a) => a.category !== "dust_burnable");
  }, [solScan, proBurnMode, isRecoverMode]);

  const swappableSolTokens = useMemo(() => {
    if (!solScan) return [];
    return solScan.accounts.filter(
      (a) =>
        a.category === "liquid_token" &&
        a.mint !== "So11111111111111111111111111111111111111112" &&
        a.tokenUsdValue >= 0.25,
    );
  }, [solScan]);

  const solStakePositions = useMemo(() => {
    if (!solScan) return [];
    return (solScan.protocolPositions || [])
      .filter((p) => Boolean(p.stakeAction))
      .sort(
        (a, b) =>
          Number(b.stakeAction?.kind === "withdraw") - Number(a.stakeAction?.kind === "withdraw") ||
          b.totalUsd - a.totalUsd,
      );
  }, [solScan]);

  const selectedSolAccounts = useMemo(() => {
    if (!solScan) return [];
    return solScan.accounts.filter((a) => {
      if (!solSelected[a.pubkey]) return false;
      if (
        a.category === "nft_protected" ||
        a.category === "liquid_token" ||
        a.category === "unpriced_token"
      ) {
        return false;
      }
      if ((!proBurnMode || isRecoverMode) && a.category === "dust_burnable") return false;
      return true;
    });
  }, [solScan, solSelected, proBurnMode, isRecoverMode]);

  const solFeePreview = useMemo(() => {
    const grossSol = selectedSolAccounts.reduce((s, a) => s + a.rentSol, 0);
    const solPrice = solScan?.solPriceUsd || 55;
    const treasuryActive = isTreasuryConfigured("solana");
    const effectiveBps = treasuryActive ? FEE_CONFIG.protocolFeeBps : 0;
    const feeSol = (grossSol * effectiveBps) / 10_000;
    const txCount = Math.ceil(selectedSolAccounts.length / 8);
    // ~5,000 lamports base + ~10,000 lamports priority fee per tx
    const estNetworkFeeSol = txCount * 0.000015;
    const netSol = Math.max(0, grossSol - feeSol - estNetworkFeeSol);
    return {
      grossSol,
      feeSol,
      estNetworkFeeSol,
      netSol,
      netUsd: netSol * solPrice,
      effectiveBps,
      txCount,
      treasuryActive,
    };
  }, [selectedSolAccounts, solScan]);

  const selectSolPreset = (preset: "empty" | "empty_and_dust" | "none") => {
    if (!solScan) return;
    const next: Record<string, boolean> = {};
    for (const acc of solScan.accounts) {
      if (preset === "empty" && acc.category === "empty_ata") next[acc.pubkey] = true;
      if (
        preset === "empty_and_dust" &&
        proBurnMode &&
        !isRecoverMode &&
        (acc.category === "empty_ata" || acc.category === "dust_burnable")
      ) {
        next[acc.pubkey] = true;
      }
    }
    setSolSelected(next);
  };

  const handleRunSolReclaim = async () => {
    if (!activeSolWallet || !solAddr || selectedSolAccounts.length === 0) return;
    setSolError("");
    setSolResult(null);
    setSolSweeping(true);
    try {
      const res = await executeSolanaBatchedReclaim({
        provider: activeSolWallet.provider,
        ownerAddress: solAddr,
        selectedAccounts: selectedSolAccounts,
        allowBurnDust: proBurnMode && !isRecoverMode,
        confirmHandler: withReviewContext({
          fromAddress: solAddr,
          toAddress: solAddr,
          assetLabel: `${selectedSolAccounts.length} Solana token account${selectedSolAccounts.length === 1 ? "" : "s"}`,
        }),
      });
      setSolResult(res);
      setTimeout(async () => {
        try {
          const rep = await scanAddress(solAddr);
          setSolScan(rep.solana[0] || null);
        } catch {
          // ignore
        }
      }, 3000);
    } catch (e) {
      setSolError(e instanceof Error ? e.message : "Transaction cancelled");
    } finally {
      setSolSweeping(false);
    }
  };

  const handleSolStakeAction = async (action: SolanaStakeAction) => {
    if (!activeSolWallet || !solAddr) {
      handlePromptSolConnect();
      return;
    }
    const key = action.stakePubkey;
    setSolStakeMap((m) => ({ ...m, [key]: { loading: true } }));
    try {
      const res = await executeSolanaStakeAction({
        provider: activeSolWallet.provider,
        ownerAddress: solAddr,
        action,
        confirmHandler: withReviewContext({
          fromAddress: solAddr,
          toAddress: action.kind === "withdraw" ? solAddr : action.stakePubkey,
          assetLabel: `${(action.lamports / 1e9).toFixed(4)} SOL native stake`,
        }),
      });
      setSolStakeMap((m) => ({ ...m, [key]: { loading: false, sig: res.signature } }));
      setTimeout(() => {
        void handleRescanSol();
      }, 3000);
    } catch (e) {
      setSolStakeMap((m) => ({
        ...m,
        [key]: {
          loading: false,
          error: e instanceof Error ? e.message : "Stake transaction cancelled",
        },
      }));
    }
  };

  const handleSwapSolToken = async (account: SolanaTokenAccountItem) => {
    if (!activeSolWallet || !solAddr) {
      handlePromptSolConnect();
      return;
    }
    setSolSwapMap((m) => ({ ...m, [account.pubkey]: { loading: true } }));
    try {
      const res = await executeSolanaTokenSwapToSol({
        provider: activeSolWallet.provider,
        ownerAddress: solAddr,
        account,
        confirmHandler: withReviewContext({
          fromAddress: solAddr,
          toAddress: solAddr,
          assetLabel: `${fmtBal(account.uiAmount)} ${account.symbol} → SOL`,
        }),
      });
      setSolSwapMap((m) => ({
        ...m,
        [account.pubkey]: { loading: false, signature: res.signature, outSol: res.outSol },
      }));
      setTimeout(() => {
        void handleRescanSol();
      }, 2500);
    } catch (e) {
      setSolSwapMap((m) => ({
        ...m,
        [account.pubkey]: {
          loading: false,
          error: e instanceof Error ? e.message : "Swap cancelled",
        },
      }));
    }
  };

  const handleConnectEvm = async (w: DiscoveredEvmWallet) => {
    setEvmError("");
    setEvmTxMap({});
    setConnectHintEco(null);
    setEvmLoading(true);
    try {
      const addr = await connectEvmWallet(w.provider);
      setActiveEvmWallet(w);
      setEvmAddr(addr);
      setEvmDestAddr(addr);
      setEvmScan(null);
      const rep = await scanAddress(addr);
      setEvmScan(rep.evm[0] || null);
    } catch (e) {
      setEvmError(e instanceof Error ? e.message : "EVM wallet connection failed");
    } finally {
      setEvmLoading(false);
    }
  };

  const handlePromptEvmConnect = () => {
    if (evmWallets.length === 1) {
      void handleConnectEvm(evmWallets[0]);
      return;
    }
    setConnectHintEco("evm");
    evmHeaderRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleDisconnectEvm = () => {
    setActiveEvmWallet(null);
    setEvmAddr("");
    setEvmDestAddr("");
    setEvmScan(pickInitialEvmScan(initialSummary, initialAddress));
    setEvmTxMap({});
    setNftSellMap({});
    setNonceFixMap({});
    setClaimMap({});
    setDefiWithdrawMap({});
    setEvmError("");
  };

  const rescanEvmAddress = async (targetAddr: string) => {
    if (!targetAddr || evmAddrRef.current.toLowerCase() !== targetAddr.toLowerCase()) return;
    setEvmError("");
    setEvmLoading(true);
    try {
      const rep = await scanAddress(targetAddr);
      if (evmAddrRef.current.toLowerCase() !== targetAddr.toLowerCase()) return;
      setEvmScan(rep.evm[0] || null);
      setEvmTxMap((prev) => {
        const next: typeof prev = {};
        for (const [k, v] of Object.entries(prev)) {
          next[k] = v.pendingRefresh ? { ...v, pendingRefresh: false } : v;
        }
        return next;
      });
    } catch (e) {
      if (evmAddrRef.current.toLowerCase() === targetAddr.toLowerCase()) {
        setEvmError(e instanceof Error ? e.message : "Rescan failed");
      }
    } finally {
      setEvmLoading(false);
    }
  };

  const handleRescanEvm = async () => {
    if (!evmAddr) return;
    await rescanEvmAddress(evmAddr);
  };

  const handleSweepSingleEvm = async (holding: EvmTokenHolding) => {
    if (!activeEvmWallet || !evmAddr) {
      handlePromptEvmConnect();
      return;
    }
    const key = `${holding.chainKey}:${holding.tokenAddress || "native"}`;
    const targetAddr = evmAddr;
    const destAddr = evmDestAddr.trim() || evmAddr;
    setEvmTxMap((m) => ({ ...m, [key]: { loading: true } }));
    try {
      const res = await executeEvmRelaySweep({
        provider: activeEvmWallet.provider,
        userAddress: evmAddr,
        destinationAddress: destAddr,
        destinationChainId: evmDestChain,
        holding,
        nativeUsd: holding.nativePriceUsd || (holding.isNative ? holding.priceUsd : 0),
        confirmHandler: withReviewContext({
          fromAddress: evmAddr,
          toAddress: destAddr,
          chainId: holding.chainId,
          assetLabel: `${fmtBal(holding.balance)} ${holding.symbol}`,
        }),
      });
      const succeeded = Boolean(res.txHash && !res.error);
      setEvmTxMap((m) => ({
        ...m,
        [key]: {
          loading: false,
          pendingRefresh: succeeded,
          txHash: res.txHash,
          explorerTxUrl: res.explorerTxUrl,
          routeProvider: res.routeProvider,
          error: res.error,
        },
      }));
      if (succeeded) {
        window.setTimeout(() => {
          void rescanEvmAddress(targetAddr);
        }, 3500);
      }
    } catch (e) {
      setEvmTxMap((m) => ({
        ...m,
        [key]: {
          loading: false,
          pendingRefresh: false,
          error: e instanceof Error ? e.message : "Rejected or failed",
        },
      }));
    }
  };

  const handleSellEvmNft = async (offer: NftOfferItem) => {
    if (!activeEvmWallet || !evmAddr) {
      handlePromptEvmConnect();
      return;
    }
    setNftSellMap((m) => ({ ...m, [offer.id]: { loading: true } }));
    try {
      const res = await executeEvmNftInstantSell({
        provider: activeEvmWallet.provider,
        userAddress: evmAddr,
        offer,
        confirmHandler: withReviewContext({
          fromAddress: evmAddr,
          toAddress: evmAddr,
          chainId: offer.chainId,
          assetLabel: `${offer.collectionName} #${offer.tokenId}`,
        }),
      });
      setNftSellMap((m) => ({
        ...m,
        [offer.id]: { loading: false, txHash: res.txHash, explorerTxUrl: res.explorerTxUrl },
      }));
      setTimeout(() => void handleRescanEvm(), 3500);
    } catch (e) {
      setNftSellMap((m) => ({
        ...m,
        [offer.id]: {
          loading: false,
          error: e instanceof Error ? e.message : "Sale cancelled or offer expired",
        },
      }));
    }
  };

  const handleCancelStuckNonce = async (stuck: StuckNonceItem) => {
    if (!activeEvmWallet || !evmAddr) {
      handlePromptEvmConnect();
      return;
    }
    setNonceFixMap((m) => ({ ...m, [stuck.chainId]: { loading: true } }));
    try {
      const res = await executeEvmCancelStuckNonce({
        provider: activeEvmWallet.provider,
        userAddress: evmAddr,
        stuck,
        confirmHandler: withReviewContext({
          fromAddress: evmAddr,
          toAddress: evmAddr,
          chainId: stuck.chainId,
          assetLabel: `0-value cancel (nonce #${stuck.latestNonce})`,
        }),
      });
      setNonceFixMap((m) => ({
        ...m,
        [stuck.chainId]: { loading: false, txHash: res.txHash, explorerTxUrl: res.explorerTxUrl },
      }));
      setTimeout(() => void handleRescanEvm(), 4000);
    } catch (e) {
      setNonceFixMap((m) => ({
        ...m,
        [stuck.chainId]: {
          loading: false,
          error: e instanceof Error ? e.message : "Cancel tx rejected",
        },
      }));
    }
  };

  const handleBatchSendEvmChain = async (chainId: number, holdings: EvmTokenHolding[]) => {
    if (!activeEvmWallet || !evmAddr) {
      handlePromptEvmConnect();
      return;
    }
    setChainBatchMap((m) => ({ ...m, [chainId]: { loading: true } }));
    try {
      const destAddr = evmDestAddr.trim();
      const res = await executeEvmChainBatchSend({
        provider: activeEvmWallet.provider,
        userAddress: evmAddr,
        destinationAddress: destAddr,
        chainId,
        holdings,
        confirmHandler: withReviewContext({
          fromAddress: evmAddr,
          toAddress: destAddr,
          chainId,
          assetLabel: `${holdings.length} tokens on ${holdings[0]?.chainName || `Chain ${chainId}`}`,
        }),
      });
      setChainBatchMap((m) => ({
        ...m,
        [chainId]: {
          loading: false,
          note:
            res.mode === "eip5792"
              ? `Batched ${res.count} transfers in 1 EIP-5792 popup`
              : `Sent ${res.count} transfers`,
        },
      }));
      setTimeout(() => void handleRescanEvm(), 4000);
    } catch (e) {
      setChainBatchMap((m) => ({
        ...m,
        [chainId]: {
          loading: false,
          error: e instanceof Error ? e.message : "Batch send cancelled",
        },
      }));
    }
  };

  const handleClaimEvmHidden = async (finding: EvmHiddenFinding) => {
    if (!finding.claimAction) return;
    if (!activeEvmWallet || !evmAddr) {
      handlePromptEvmConnect();
      return;
    }
    setClaimMap((m) => ({ ...m, [finding.id]: { loading: true } }));
    try {
      const res = await executeEvmHiddenClaim({
        provider: activeEvmWallet.provider,
        userAddress: evmAddr,
        claim: finding.claimAction,
        grossUsd: finding.usdValue,
        nativeUsd: evmScan?.gasPricesUsd?.[finding.claimAction.chainId] || 0,
        confirmHandler: withReviewContext({
          fromAddress: evmAddr,
          toAddress: evmAddr,
          chainId: finding.claimAction.chainId,
          assetLabel: `${finding.protocol} (${fmtUsd(finding.usdValue)})`,
        }),
      });
      setClaimMap((m) => ({
        ...m,
        [finding.id]: { loading: false, txHash: res.txHash, explorerTxUrl: res.explorerTxUrl },
      }));
      setTimeout(() => void handleRescanEvm(), 4000);
    } catch (e) {
      setClaimMap((m) => ({
        ...m,
        [finding.id]: {
          loading: false,
          error: e instanceof Error ? e.message : "Claim transaction rejected",
        },
      }));
    }
  };

  const handleWithdrawEvmDefi = async (prot: EvmProtocolPosition) => {
    if (!prot.withdrawAction) return;
    if (!activeEvmWallet || !evmAddr) {
      handlePromptEvmConnect();
      return;
    }
    setDefiWithdrawMap((m) => ({ ...m, [prot.id]: { loading: true } }));
    try {
      const res = await executeEvmDefiWithdraw({
        provider: activeEvmWallet.provider,
        userAddress: evmAddr,
        action: prot.withdrawAction,
        grossUsd: prot.actionUsd || 0,
        nativeUsd: evmScan?.gasPricesUsd?.[prot.withdrawAction.chainId] || 0,
        confirmHandler: withReviewContext({
          fromAddress: evmAddr,
          toAddress: evmAddr,
          chainId: prot.withdrawAction.chainId,
          assetLabel: `${prot.name} (${fmtUsd(prot.actionUsd ?? prot.usdValue)})`,
          ...(prot.withdrawAction.needApprove ? { approvalScope: "Exact amount only" } : {}),
        }),
      });
      setDefiWithdrawMap((m) => ({
        ...m,
        [prot.id]: { loading: false, txHash: res.txHash, explorerTxUrl: res.explorerTxUrl },
      }));
      setTimeout(() => void handleRescanEvm(), 4000);
    } catch (e) {
      setDefiWithdrawMap((m) => ({
        ...m,
        [prot.id]: {
          loading: false,
          error: e instanceof Error ? e.message : "Withdrawal rejected",
        },
      }));
    }
  };

  const withdrawableEvmDefi = useMemo(() => {
    if (!evmScan) return [];
    return (evmScan.protocols || []).filter((p) => !p.isLocked && Boolean(p.withdrawAction));
  }, [evmScan]);

  const claimableEvmHidden = useMemo(() => {
    if (!evmScan) return [];
    const fromHidden = (evmScan.hiddenPositions || [])
      .filter((h) => h.claimAction && (h.readyUsd === undefined || hiddenAmounts(h).ready > 0))
      .map((h) => ({ ...h, usdValue: hiddenAmounts(h).ready }));
    const fromAirdrops: EvmHiddenFinding[] = (evmScan.airdrops || [])
      .filter((a) => a.status === "claimable" && !a.feeWarning && Boolean(a.claimAction))
      .map((a) => ({
        id: a.id,
        protocol: a.project,
        category: "rewards",
        details: a.details,
        usdValue: a.usdValue,
        url: a.url,
        claimAction: a.claimAction,
      }));
    return [...fromHidden, ...fromAirdrops];
  }, [evmScan]);

  const batchableEvmChains = useMemo(() => {
    if (!evmScan) return [];
    const byChain = new Map<
      number,
      { chainId: number; chainName: string; holdings: EvmTokenHolding[]; totalUsd: number }
    >();
    for (const h of evmScan.holdings) {
      if (h.chainId <= 0 || h.rawBalance === "0" || h.usdValue < 0.2) continue;
      const cur = byChain.get(h.chainId) || {
        chainId: h.chainId,
        chainName: h.chainName,
        holdings: [],
        totalUsd: 0,
      };
      cur.holdings.push(h);
      cur.totalUsd += h.usdValue;
      byChain.set(h.chainId, cur);
    }
    return Array.from(byChain.values())
      .filter((c) => c.holdings.length >= 2)
      .sort((a, b) => b.totalUsd - a.totalUsd);
  }, [evmScan]);

  const handleConnectSn = async (w: DiscoveredStarknetWallet) => {
    setSnError("");
    setSnResult(null);
    setSnLoading(true);
    try {
      const addr = await connectStarknetWallet(w.provider);
      setActiveSnWallet(w);
      setSnAddr(addr);
      const rep = await scanAddress(addr);
      setSnScan(rep.starknet[0] || null);
    } catch (e) {
      setSnError(e instanceof Error ? e.message : "Connection failed");
    } finally {
      setSnLoading(false);
    }
  };

  const handleDisconnectSn = () => {
    setActiveSnWallet(null);
    setSnAddr("");
    setSnScan(pickInitialSnScan(initialSummary, initialAddress));
    setSnResult(null);
    setSnError("");
  };

  const handleRunSnSweep = async () => {
    if (!activeSnWallet || !snScan) return;
    setSnError("");
    setSnSweeping(true);
    try {
      const res = await executeStarknetOneClickSweep({
        provider: activeSnWallet.provider,
        scan: snScan,
        destinationEvmAddress: snBridgeDest.trim(),
        includeBridge: snIncludeBridge,
        confirmHandler: withReviewContext({
          fromAddress: snAddr || snScan.address,
          toAddress:
            snIncludeBridge && snBridgeDest.trim()
              ? snBridgeDest.trim()
              : snAddr || snScan.address,
          assetLabel: `Starknet multicall (${fmtUsd(snScan.totalUsd)})`,
        }),
      });
      setSnResult(res);
    } catch (e) {
      setSnError(e instanceof Error ? e.message : "Multicall failed");
    } finally {
      setSnSweeping(false);
    }
  };

  return (
    <div className="space-y-6 dz-fade-up">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.06] pb-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-white tracking-tight">
            {isRecoverMode ? "Claim & reclaim assets" : "Consolidate assets"}
          </h2>
          <p className="text-xs text-slate-300/85 mt-1 max-w-xl">
            {isRecoverMode
              ? "Claim forgotten bridges, airdrops, live NFT bids, Solana stakes, and empty ATA rent. Main wallet tokens stay untouched."
              : "Move balances to one address. Every transaction is simulated and shown in a pre-sign review before your wallet pops up."}
          </p>
        </div>

        {/* Ecosystem Switcher */}
        <SegmentedControl<SweepEco>
          value={eco}
          onValueChange={(next) => {
            if (next) setEco(next);
          }}
          aria-label="Ecosystem"
          className="relative inline-flex items-center p-1 rounded-lg bg-panel border border-white/[0.08]"
        >
          <SegmentedControlIndicator className="dz-seg-indicator rounded-md bg-[#f6f4ee] shadow-sm" />
          {(isRecoverMode
            ? [
                { id: "evm" as const, label: "EVM Claims" },
                { id: "solana" as const, label: "Solana Rent & Stakes" },
              ]
            : [
                { id: "solana" as const, label: "Solana" },
                { id: "evm" as const, label: "EVM" },
                { id: "starknet" as const, label: "Starknet" },
              ]
          ).map((item) => (
            <SegmentedControlItem
              key={item.id}
              value={item.id}
              className={`relative z-10 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                eco === item.id ? "text-slate-950" : "text-slate-300 hover:text-white"
              }`}
            >
              {item.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>

      {/* Inline Cloudflare Turnstile prompt if user enters Sweep/Claim tab without prior verification */}
      {needsTurnstile && TURNSTILE_SITE_KEY && (
        <div className="dz-surface rounded-xl overflow-hidden border border-amber-400/30">
          <div className="px-4 pt-3 text-xs font-mono text-amber-200">
            Complete quick human verification once to scan connected wallet balances:
          </div>
          <TurnstileGuard
            siteKey={TURNSTILE_SITE_KEY}
            resetNonce={turnstileResetNonce}
            onToken={(tok) => {
              setTurnstileToken(tok);
              if (tok) setNeedsTurnstile(false);
            }}
          />
        </div>
      )}

      {/* === SOLANA === */}
      {eco === "solana" && (
        <div className="space-y-5">
          {/* Safe Mode vs Pro Burn Mode Bar */}
          <div className="dz-surface rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {!isRecoverMode && proBurnMode ? (
                <Flame className="w-4 h-4 text-amber-400 shrink-0" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <div className="text-xs">
                <span className="font-medium text-white">
                  {!isRecoverMode && proBurnMode ? "Pro Burn Mode" : "Safe Mode (Airdrop-Safe)"}
                </span>
                <span className="ml-2.5 text-slate-300/85">
                  {!isRecoverMode && proBurnMode
                    ? "Zero-value spam dust can be burned to unlock rent. NFTs & frozen tokens stay locked."
                    : "Only empty 0-balance accounts can be closed — zero tokens or NFTs can be burned."}
                </span>
              </div>
            </div>

            {!isRecoverMode && (
              <div className="inline-flex items-center gap-2.5 shrink-0">
                <span className="text-[11px] font-mono text-slate-300/80">Pro Burn</span>
                <Switch
                  checked={proBurnMode}
                  onCheckedChange={(checked) => {
                    if (checked) {
                      setProWarningOpen(true);
                    } else {
                      setProBurnMode(false);
                    }
                  }}
                  aria-label="Toggle Pro Burn mode"
                  className={`relative w-8 h-4.5 rounded-full p-0.5 transition-colors inline-flex items-center cursor-pointer ${
                    proBurnMode
                      ? "bg-amber-400 justify-end"
                      : "bg-raised border border-white/10 justify-start"
                  }`}
                >
                  <SwitchThumb
                    className={`block w-3.5 h-3.5 rounded-full transition-colors ${
                      proBurnMode ? "bg-canvas" : "bg-indigo-300/70"
                    }`}
                  />
                </Switch>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 space-y-5">
              {/* Rent Reclaimer Panel */}
              <div className="relative dz-surface rounded-xl overflow-hidden">
                <div
                  ref={solHeaderRef}
                  className="px-5 py-4 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <h3 className="text-sm font-medium text-white">Solana Rent Reclaimer</h3>
                    <p className="text-xs text-slate-300/80 mt-0.5">
                      Batches up to 8 ATA closes per tx in one wallet approval. NFTs &amp; frozen
                      tokens stay locked.
                    </p>
                  </div>
                  {solAddr ? (
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-200 bg-panel border border-white/[0.14] px-3 py-1.5 rounded-lg">
                        {activeSolWallet?.name} · {shortAddr(solAddr, 5, 5)}
                      </span>
                      <button
                        type="button"
                        onClick={handleRescanSol}
                        disabled={solLoading}
                        aria-label="Refresh Solana balances"
                        title="Refresh balances"
                        className="h-8 w-8 rounded-lg bg-panel hover:bg-raised border border-white/[0.14] text-slate-200 hover:text-white inline-flex items-center justify-center cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${solLoading ? "animate-spin" : ""}`} />
                      </button>
                      <button
                        type="button"
                        onClick={handleDisconnectSol}
                        aria-label="Disconnect Solana wallet"
                        title="Disconnect wallet"
                        className="h-8 w-8 rounded-lg bg-panel hover:bg-raised border border-white/[0.14] text-slate-200 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : solWallets.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {solWallets.map((w) => (
                        <button
                          type="button"
                          key={w.id}
                          onClick={() => handleConnectSol(w)}
                          disabled={solLoading}
                          className="h-8 px-3.5 rounded-lg bg-action hover:bg-action-hover text-slate-950 text-xs font-semibold transition cursor-pointer"
                        >
                          {solLoading ? "Connecting…" : `Connect ${w.name}`}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span className="text-xs font-mono text-slate-300/80">
                      No Solana extension detected
                    </span>
                  )}
                </div>

                {/* Proactive wallet install + mobile browser guidance when no Solana extension is detected */}
                {!solAddr && solWallets.length === 0 && (
                  <div className="px-5 py-3.5 bg-canvas border-b border-white/[0.07] text-xs text-slate-300 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-200 font-medium">Install a Solana wallet:</span>
                      {[
                        { name: "Phantom", href: "https://phantom.app" },
                        { name: "Solflare", href: "https://solflare.com" },
                        { name: "Backpack", href: "https://backpack.app" },
                      ].map((w) => (
                        <a
                          key={w.name}
                          href={w.href}
                          target="_blank"
                          rel="noreferrer"
                          className="h-7 px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] hover:border-action/50 text-slate-100 font-medium inline-flex items-center gap-1 transition"
                        >
                          <span>{w.name}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </a>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-400">
                      On mobile? Open Unbury inside your wallet&apos;s built-in browser.
                    </p>
                  </div>
                )}

                {/* Inline connect guidance when user clicked an action while disconnected */}
                {connectHintEco === "solana" && !solAddr && solWallets.length > 0 && (
                  <div className="px-5 py-3 bg-amber-500/[0.08] border-b border-amber-400/25 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
                    <span>Select a Solana wallet above to load &amp; sign your transaction.</span>
                    <button
                      type="button"
                      onClick={() => setConnectHintEco(null)}
                      className="text-amber-100 underline text-[11px] cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {solScan && !solAddr && (
                  <div className="px-5 py-2.5 bg-white/[0.025] border-b border-white/[0.06] text-[11px] font-mono text-slate-300 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Preview from scan ({shortAddr(solScan.address, 6, 5)}) — connect your Solana
                      wallet above to {isRecoverMode ? "reclaim rent & stakes" : "reclaim & consolidate"}.
                    </span>
                    {initialSummary && initialSummary.solana.length > 1 && (
                      <select
                        aria-label="Select scanned Solana wallet preview"
                        value={solScan.address}
                        onChange={(e) => {
                          const found = initialSummary.solana.find(
                            (s) => s.address === e.target.value,
                          );
                          if (found) setSolScan(found);
                        }}
                        className="h-7 px-2 rounded bg-canvas border border-white/[0.14] text-[11px] text-slate-100"
                      >
                        {initialSummary.solana.map((s) => (
                          <option key={s.address} value={s.address}>
                            {shortAddr(s.address, 6, 5)} (+{s.reclaimableRentSol.toFixed(4)} SOL)
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                {solError && (
                  <div className="px-5 py-3 bg-rose-500/10 border-b border-rose-500/20 text-xs font-mono text-rose-400">
                    {solError}
                  </div>
                )}

                {solScan ? (
                  <>
                    <div className="px-5 py-2.5 border-b border-white/[0.05] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex gap-2 font-mono text-[11px]">
                        <button
                          type="button"
                          onClick={() => selectSolPreset("empty")}
                          className="px-2.5 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-slate-100 cursor-pointer"
                        >
                          Empty ({solScan.emptyAtaCount})
                        </button>
                        {proBurnMode && !isRecoverMode && (
                          <button
                            type="button"
                            onClick={() => selectSolPreset("empty_and_dust")}
                            className="px-2.5 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 cursor-pointer"
                          >
                            Empty + Dust ({solScan.emptyAtaCount + solScan.burnableDustCount})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => selectSolPreset("none")}
                          className="px-2.5 py-1 rounded text-slate-300/80 hover:text-white cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                      <span className="text-[11px] font-mono text-slate-300/80">
                        {solScan.protectedNftCount} NFTs/frozen locked
                      </span>
                    </div>

                    <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.045]">
                      {visibleSolAccounts.length === 0 ? (
                        <div className="p-8 text-center text-xs font-mono text-slate-300/80">
                          No empty accounts found.
                          {!proBurnMode && !isRecoverMode && solScan.burnableDustCount > 0
                            ? ` (${solScan.burnableDustCount} dust accounts available in Pro Burn Mode.)`
                            : ""}
                        </div>
                      ) : (
                        visibleSolAccounts.map((acc) => {
                          const locked =
                            acc.category === "nft_protected" ||
                            acc.category === "liquid_token" ||
                            acc.category === "unpriced_token";
                          const checked = Boolean(solSelected[acc.pubkey]) && !locked;
                          return (
                            <label
                              key={acc.pubkey}
                              className={`flex items-center justify-between gap-3 px-5 py-2.5 text-xs ${
                                locked
                                  ? "opacity-45 cursor-not-allowed"
                                  : "hover:bg-white/[0.025] cursor-pointer"
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 min-w-0">
                                <input
                                  type="checkbox"
                                  disabled={locked}
                                  checked={checked}
                                  onChange={(e) =>
                                    setSolSelected((p) => ({
                                      ...p,
                                      [acc.pubkey]: e.target.checked,
                                    }))
                                  }
                                  className="accent-white"
                                />
                                <span className="font-mono text-slate-100 truncate">
                                  {acc.symbol}
                                </span>
                                {acc.category === "dust_burnable" && (
                                  <span className="font-mono text-[11px] text-amber-200 tabular-nums">
                                    {fmtBal(acc.uiAmount)} {acc.symbol} (
                                    {acc.tokenUsdValue >= 0.01
                                      ? fmtUsd(acc.tokenUsdValue)
                                      : "<$0.01"}
                                    )
                                  </span>
                                )}
                                <span
                                  className={`font-mono text-[11px] ${
                                    acc.category === "dust_burnable"
                                      ? "text-amber-400"
                                      : acc.category === "unpriced_token"
                                        ? "text-sky-300"
                                        : "text-slate-300/80"
                                  }`}
                                >
                                  {acc.category === "empty_ata"
                                    ? "empty (safe)"
                                    : acc.category === "dust_burnable"
                                      ? "burn + close"
                                      : acc.category === "liquid_token"
                                        ? "swap below"
                                        : acc.category === "unpriced_token"
                                          ? "unpriced (locked)"
                                          : "locked"}
                                </span>
                              </div>
                              <span className="font-mono text-emerald-400 tabular-nums shrink-0">
                                +{acc.rentSol.toFixed(5)} SOL
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </>
                ) : (
                  <div className="p-10 text-center text-xs text-slate-300/80">
                    Connect Phantom, Solflare, Backpack, or OKX to load reclaimable accounts.
                  </div>
                )}
              </div>

              {/* Solana Native Stake Withdrawals & Deactivation directly in SweepWorkspace! */}
              {solStakePositions.length > 0 && (
                <div className="dz-surface rounded-xl overflow-hidden border border-emerald-500/20">
                  <div className="px-5 py-3.5 border-b border-white/[0.07] bg-emerald-500/[0.04] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                      <h4 className="text-xs font-semibold text-white">
                        Solana Native Stake Withdrawals ({solStakePositions.length})
                      </h4>
                    </div>
                    <span className="font-mono text-xs text-emerald-400 tabular-nums font-semibold">
                      {fmtUsd(solStakePositions.reduce((s, p) => s + p.totalUsd, 0))}
                    </span>
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {solStakePositions.map((pos) => {
                      const action = pos.stakeAction!;
                      const st = solStakeMap[action.stakePubkey];
                      const isWithdraw = action.kind === "withdraw";
                      return (
                        <div
                          key={action.stakePubkey}
                          className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-white font-medium">{pos.protocol}</span>
                              {isWithdraw ? (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-[10px] text-emerald-300">
                                  Ready to withdraw
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] text-amber-300">
                                  Delegated · cooldown needed
                                </span>
                              )}
                              <span className="font-mono text-emerald-400 tabular-nums font-medium">
                                {fmtUsd(pos.totalUsd)}
                              </span>
                            </div>
                            <div className="font-mono text-[11px] text-slate-300/80">
                              {pos.details}
                            </div>
                            {st?.error && (
                              <div className="text-[11px] font-mono text-rose-400">{st.error}</div>
                            )}
                            {st?.sig && (
                              <a
                                href={`https://solscan.io/tx/${st.sig}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[11px] font-mono text-emerald-400 underline inline-flex items-center gap-0.5"
                              >
                                <span>Confirmed {shortAddr(st.sig, 6, 4)}</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSolStakeAction(action)}
                            disabled={st?.loading || Boolean(st?.sig)}
                            className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-45 shrink-0 ${
                              isWithdraw
                                ? "bg-action hover:bg-action-hover text-slate-950"
                                : "bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/40 text-amber-200"
                            }`}
                          >
                            {st?.loading && <Loader2 className="w-3 h-3 animate-spin" />}
                            {!activeSolWallet && !st?.sig && <Wallet className="w-3.5 h-3.5" />}
                            <span>
                              {st?.sig
                                ? "Done"
                                : st?.loading
                                  ? "Confirming…"
                                  : !activeSolWallet
                                    ? isWithdraw
                                      ? "Connect wallet to withdraw"
                                      : "Connect wallet to unstake"
                                    : action.buttonLabel}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 1-Click Swap Leftover SPL Tokens -> SOL via Jupiter (Consolidate mode only) */}
              {!isRecoverMode && swappableSolTokens.length > 0 && (
                <div className="dz-surface rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ArrowRightLeft className="w-3.5 h-3.5 text-emerald-400" />
                      <h4 className="text-xs font-medium text-white">
                        Swap Leftover Tokens → SOL (Jupiter)
                      </h4>
                    </div>
                    <span className="font-mono text-[11px] text-slate-300/80">
                      {swappableSolTokens.length} liquid
                    </span>
                  </div>
                  <div className="divide-y divide-white/[0.045] max-h-60 overflow-y-auto">
                    {swappableSolTokens.map((tok) => {
                      const st = solSwapMap[tok.pubkey];
                      return (
                        <div
                          key={tok.pubkey}
                          className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                        >
                          <div>
                            <span className="font-mono text-slate-50 font-medium">{tok.symbol}</span>
                            <span className="ml-2.5 font-mono text-slate-200 tabular-nums">
                              {fmtBal(tok.uiAmount)}
                            </span>
                            <span className="ml-2 font-mono text-emerald-400 tabular-nums">
                              {fmtUsd(tok.tokenUsdValue)}
                            </span>
                            {st?.error && (
                              <div className="text-[11px] font-mono text-rose-400 mt-0.5">
                                {st.error}
                              </div>
                            )}
                            {st?.signature && (
                              <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                                <a
                                  href={`https://solscan.io/tx/${st.signature}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="underline inline-flex items-center gap-0.5"
                                >
                                  Swapped +{st.outSol?.toFixed(4)} SOL
                                  <ArrowUpRight className="w-3 h-3" />
                                </a>
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSwapSolToken(tok)}
                            disabled={st?.loading}
                            className="h-7 px-3 rounded-md bg-white/[0.08] hover:bg-white/[0.16] disabled:opacity-40 text-slate-50 text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
                          >
                            {st?.loading
                              ? "Swapping…"
                              : !activeSolWallet
                                ? "Connect to swap"
                                : "Swap → SOL"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Clean Payout Summary <-> On-Chain Receipt */}
            <div className="lg:col-span-4">
              {solResult ? (
                <div className="relative dz-surface rounded-xl bg-panel p-5 h-full flex flex-col justify-between gap-6 border border-emerald-500/25">
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-emerald-400">
                      <CheckCircle2 className="w-4 h-4" />
                      <span className="text-xs font-mono uppercase tracking-wider">
                        Confirmed on-chain
                      </span>
                    </div>
                    <div>
                      <div className="text-[11px] font-mono text-slate-300/80">Reclaimed</div>
                      <div className="font-display text-3xl font-semibold text-white tabular-nums mt-0.5">
                        +{solResult.netUserSol.toFixed(5)} SOL
                      </div>
                      <div className="text-xs font-mono text-slate-300 mt-1">
                        {solResult.accountsClosed} accounts closed
                        {solResult.skippedAccounts > 0
                          ? ` · ${solResult.skippedAccounts} uncloseable skipped`
                          : ""}
                      </div>
                    </div>
                    <div className="pt-3 border-t border-white/[0.08] space-y-1.5 text-xs font-mono">
                      {solResult.signatures.map((sig, i) => (
                        <a
                          key={sig}
                          href={`https://solscan.io/tx/${sig}`}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center justify-between text-emerald-400 hover:underline"
                        >
                          <span>Transaction #{i + 1}</span>
                          <span className="inline-flex items-center gap-1">
                            {shortAddr(sig, 6, 4)}
                            <ArrowUpRight className="w-3 h-3" />
                          </span>
                        </a>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSolResult(null)}
                    className="w-full h-9 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium transition cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <div className="relative dz-surface rounded-xl bg-panel p-5 flex flex-col justify-between gap-6 h-full">
                  <div className="space-y-4">
                    <h4 className="text-sm font-medium text-white">Summary</h4>
                    <div className="space-y-2.5 text-xs font-mono">
                      <div className="flex justify-between text-slate-300">
                        <span>Accounts</span>
                        <span className="text-slate-50 tabular-nums">
                          {selectedSolAccounts.length}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-300">
                        <span>Transactions</span>
                        <span className="text-slate-50 tabular-nums">{solFeePreview.txCount}</span>
                      </div>
                      <div className="flex justify-between text-slate-300">
                        <span>Gross rent</span>
                        <span className="text-slate-50 tabular-nums">
                          +{solFeePreview.grossSol.toFixed(5)} SOL
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-300">
                        <span>
                          Rent fee ({(solFeePreview.effectiveBps / 100).toFixed(1)}% of rent)
                        </span>
                        <span className="text-slate-300 tabular-nums">
                          -{solFeePreview.feeSol.toFixed(6)} SOL
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-300">
                        <span>Est. Solana tx fee</span>
                        <span className="text-slate-300 tabular-nums">
                          ~{solFeePreview.estNetworkFeeSol.toFixed(5)} SOL
                        </span>
                      </div>
                      <div className="pt-3 border-t border-white/[0.08] flex items-baseline justify-between gap-2">
                        <span className="text-white text-sm font-medium">Est. net return</span>
                        <div className="text-right">
                          <div className="text-emerald-400 text-sm font-semibold tabular-nums">
                            +{solFeePreview.netSol.toFixed(5)} SOL
                          </div>
                          {solFeePreview.netSol > 0 && (
                            <div className="text-[11px] text-slate-300/80 tabular-nums">
                              ≈ {fmtUsd(solFeePreview.netUsd)}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    {!solFeePreview.treasuryActive && (
                      <p className="text-[11px] font-mono text-slate-300/75">
                        Self-hosted: <code className="text-slate-200">NEXT_PUBLIC_TREASURY_SOL</code>{" "}
                        unset (0% fee).
                      </p>
                    )}
                  </div>

                  {!activeSolWallet ? (
                    <button
                      type="button"
                      onClick={handlePromptSolConnect}
                      disabled={solLoading}
                      className="w-full h-10 rounded-lg bg-action hover:bg-action-hover disabled:opacity-45 text-slate-950 font-semibold text-xs transition inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      <span>
                        {selectedSolAccounts.length > 0
                          ? `Connect wallet to reclaim +${solFeePreview.netSol.toFixed(4)} SOL`
                          : "Connect Solana wallet"}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRunSolReclaim}
                      disabled={selectedSolAccounts.length === 0 || solSweeping}
                      className="w-full h-10 rounded-lg bg-action hover:bg-action-hover disabled:bg-raised disabled:text-slate-400 text-slate-950 font-semibold text-xs transition inline-flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {solSweeping && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>
                        {solSweeping
                          ? "Reviewing / confirming…"
                          : `Reclaim +${solFeePreview.netSol.toFixed(4)} SOL`}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* === EVM === */}
      {eco === "evm" && (
        <div className="dz-surface rounded-xl overflow-hidden">
          <div
            ref={evmHeaderRef}
            className="px-5 py-4 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3"
          >
            <div>
              <h3 className="text-sm font-medium text-white">
                {isRecoverMode ? "EVM 1-Click Claims & NFT Bids" : "EVM Relay Consolidator"}
              </h3>
              <p className="text-xs text-slate-300/80 mt-0.5">
                {isRecoverMode
                  ? "Claim stuck CCTP/Wormhole bridges, Merkl/Zora/0xSplits/Lido rewards, DeFi exits, or live OpenSea bids."
                  : "Bridge balances from 100+ EVM networks into one target address via Relay v2 + LI.FI."}
              </p>
            </div>
            {evmAddr ? (
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-slate-200 bg-panel border border-white/[0.14] px-3 py-1.5 rounded-lg">
                  {activeEvmWallet?.name} · {shortAddr(evmAddr, 6, 4)}
                </span>
                <button
                  type="button"
                  onClick={handleRescanEvm}
                  disabled={evmLoading}
                  aria-label="Refresh EVM balances"
                  title="Refresh balances"
                  className="h-8 w-8 rounded-lg bg-panel hover:bg-raised border border-white/[0.14] text-slate-200 hover:text-white inline-flex items-center justify-center cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${evmLoading ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  onClick={handleDisconnectEvm}
                  aria-label="Disconnect EVM wallet"
                  title="Disconnect wallet"
                  className="h-8 w-8 rounded-lg bg-panel hover:bg-raised border border-white/[0.14] text-slate-200 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : evmWallets.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {evmWallets.map((w) => (
                  <button
                    type="button"
                    key={w.id}
                    onClick={() => handleConnectEvm(w)}
                    disabled={evmLoading}
                    className="h-8 px-3.5 rounded-lg bg-action hover:bg-action-hover text-slate-950 text-xs font-semibold cursor-pointer"
                  >
                    {evmLoading ? "Connecting…" : `Connect ${w.name}`}
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-xs font-mono text-slate-300/80">No EVM extension detected</span>
            )}
          </div>

          {/* Proactive wallet install + mobile browser guidance when no EVM extension is detected */}
          {!evmAddr && evmWallets.length === 0 && (
            <div className="px-5 py-3.5 bg-canvas border-b border-white/[0.07] text-xs text-slate-300 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-200 font-medium">Install an EVM wallet:</span>
                {[
                  { name: "Rabby", href: "https://rabby.io" },
                  { name: "MetaMask", href: "https://metamask.io" },
                ].map((w) => (
                  <a
                    key={w.name}
                    href={w.href}
                    target="_blank"
                    rel="noreferrer"
                    className="h-7 px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] hover:border-action/50 text-slate-100 font-medium inline-flex items-center gap-1 transition"
                  >
                    <span>{w.name}</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </a>
                ))}
              </div>
              <p className="text-[11px] text-slate-400">
                On mobile? Open Unbury inside your wallet&apos;s built-in browser.
              </p>
            </div>
          )}

          {connectHintEco === "evm" && !evmAddr && evmWallets.length > 0 && (
            <div className="px-5 py-3 bg-amber-500/[0.08] border-b border-amber-400/25 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>Choose an EVM browser wallet above to verify &amp; sign this transaction.</span>
              <button
                type="button"
                onClick={() => setConnectHintEco(null)}
                className="text-amber-100 underline text-[11px] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {evmScan && !evmAddr && (
            <div className="px-5 py-2.5 bg-white/[0.025] border-b border-white/[0.06] text-[11px] font-mono text-slate-300 flex flex-wrap items-center justify-between gap-2">
              <span>
                Preview from scan ({shortAddr(evmScan.address, 6, 4)}) — connect Rabby or MetaMask
                above to{" "}
                {isRecoverMode
                  ? "verify & sign claims for your wallet."
                  : "consolidate your own balances."}
              </span>
              {initialSummary && initialSummary.evm.length > 1 && (
                <select
                  aria-label="Select scanned EVM wallet preview"
                  value={evmScan.address}
                  onChange={(e) => {
                    const found = initialSummary.evm.find((x) => x.address === e.target.value);
                    if (found) setEvmScan(found);
                  }}
                  className="h-7 px-2 rounded bg-canvas border border-white/[0.14] text-[11px] text-slate-100"
                >
                  {initialSummary.evm.map((e) => (
                    <option key={e.address} value={e.address}>
                      {shortAddr(e.address, 6, 4)} ({fmtUsd(e.totalUsd)})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {evmError && (
            <div className="px-5 py-3 bg-rose-500/10 border-b border-rose-500/20 text-xs font-mono text-rose-400">
              {evmError}
            </div>
          )}

          {/* 1-Click Claim Stuck Bridges & Rewards */}
          {claimableEvmHidden.length > 0 && (
            <div className="border-b border-emerald-500/25 bg-emerald-500/[0.05]">
              <div className="px-5 py-2.5 border-b border-emerald-500/15 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  <span>
                    1-Click Claim Stuck Bridges, Airdrops &amp; Rewards ({claimableEvmHidden.length})
                  </span>
                </span>
                <span className="text-emerald-400 tabular-nums font-semibold">
                  +{fmtUsd(claimableEvmHidden.reduce((s, h) => s + h.usdValue, 0))} ready
                </span>
              </div>
              <div className="divide-y divide-emerald-500/10">
                {claimableEvmHidden.map((finding) => {
                  const st = claimMap[finding.id];
                  const action = finding.claimAction!;
                  return (
                    <div
                      key={finding.id}
                      className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-white font-medium">{finding.protocol}</span>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 font-mono text-[10px] text-emerald-300">
                            {action.chainName}
                          </span>
                          <span className="font-mono text-emerald-400 tabular-nums font-medium">
                            {fmtUsd(finding.usdValue)}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-300/85 mt-0.5">
                          {finding.details}
                        </div>
                        {st?.error && (
                          <div className="text-[11px] font-mono text-rose-400 mt-0.5">
                            {st.error}
                          </div>
                        )}
                        {st?.txHash && (
                          <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                            {st.explorerTxUrl ? (
                              <a
                                href={st.explorerTxUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="underline inline-flex items-center gap-0.5"
                              >
                                <span>Submitted {shortAddr(st.txHash, 8, 6)}</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </a>
                            ) : (
                              <span>Submitted {shortAddr(st.txHash, 8, 6)}</span>
                            )}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleClaimEvmHidden(finding)}
                        disabled={st?.loading}
                        title={
                          activeEvmWallet
                            ? action.buttonLabel
                            : "Connect Rabby or MetaMask to claim directly on-chain"
                        }
                        className="h-8 px-3 rounded-md bg-action hover:bg-action-hover disabled:opacity-45 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
                      >
                        {st?.loading && <Loader2 className="w-3 h-3 animate-spin" />}
                        {!activeEvmWallet && !st?.loading && <Wallet className="w-3.5 h-3.5" />}
                        <span>
                          {st?.loading
                            ? "Checking…"
                            : activeEvmWallet
                              ? "Review & claim"
                              : "Connect wallet to claim"}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 1-Click Universal DeFi Withdraw (Humanized ABI labels!) */}
          {withdrawableEvmDefi.length > 0 && (
            <div className="border-b border-sky-400/20 bg-sky-500/[0.04]">
              <div className="px-5 py-2.5 border-b border-sky-400/15 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-sky-300 font-medium">
                  1-Click Direct DeFi Withdrawals ({withdrawableEvmDefi.length} · Simulated Before
                  Signing)
                </span>
                <span className="text-emerald-400 tabular-nums font-semibold">
                  {fmtUsd(
                    withdrawableEvmDefi.reduce((s, p) => s + (p.actionUsd ?? p.usdValue), 0),
                  )}
                </span>
              </div>
              <div className="divide-y divide-white/[0.045]">
                {withdrawableEvmDefi.map((prot) => {
                  const st = defiWithdrawMap[prot.id];
                  const friendlyAction = humanizeDefiAction(
                    prot.withdrawAction?.func,
                    prot.withdrawAction?.label,
                  );
                  return (
                    <div
                      key={prot.id}
                      className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-white font-medium">{prot.name}</span>
                          <span className="px-1.5 py-0.5 rounded bg-sky-500/15 font-mono text-[10px] text-sky-300">
                            {prot.chainName}
                          </span>
                          <span className="font-mono text-emerald-400 tabular-nums font-medium">
                            {fmtUsd(prot.actionUsd ?? prot.usdValue)}
                          </span>
                        </div>
                        <div
                          className="text-xs text-slate-300/85 mt-0.5"
                          title={prot.withdrawAction?.func || undefined}
                        >
                          {prot.category} · {friendlyAction}
                        </div>
                        {st?.error && (
                          <div className="text-[11px] font-mono text-rose-400 mt-0.5">
                            {st.error}
                          </div>
                        )}
                        {st?.txHash && (
                          <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                            {st.explorerTxUrl ? (
                              <a
                                href={st.explorerTxUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="underline inline-flex items-center gap-0.5"
                              >
                                <span>Submitted {shortAddr(st.txHash, 8, 6)}</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </a>
                            ) : (
                              <span>Submitted {shortAddr(st.txHash, 8, 6)}</span>
                            )}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleWithdrawEvmDefi(prot)}
                        disabled={st?.loading}
                        className="h-8 px-3 rounded-md bg-action hover:bg-action-hover disabled:opacity-45 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
                      >
                        {st?.loading && <Loader2 className="w-3 h-3 animate-spin" />}
                        {!activeEvmWallet && !st?.loading && <Wallet className="w-3.5 h-3.5" />}
                        <span>
                          {st?.loading
                            ? "Simulating…"
                            : activeEvmWallet
                              ? friendlyAction
                              : "Connect wallet to withdraw"}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Stuck Pending Nonces 1-Click Unblocker */}
          {evmScan && evmScan.stuckNonces && evmScan.stuckNonces.length > 0 && (
            <div className="border-b border-amber-500/20 bg-amber-500/[0.05] divide-y divide-amber-500/10">
              {evmScan.stuckNonces.map((stuck) => {
                const st = nonceFixMap[stuck.chainId];
                return (
                  <div
                    key={stuck.chainId}
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <span className="text-amber-300 font-medium">
                        Stuck Pending Tx on {stuck.chainName}
                      </span>
                      <span className="ml-2.5 font-mono text-slate-200">
                        {stuck.stuckCount} pending blocking nonce #{stuck.latestNonce}
                      </span>
                      {st?.error && (
                        <div className="text-[11px] font-mono text-rose-400 mt-0.5">{st.error}</div>
                      )}
                      {st?.txHash && (
                        <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                          {st.explorerTxUrl ? (
                            <a
                              href={st.explorerTxUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="underline inline-flex items-center gap-0.5"
                            >
                              <span>Cancel tx {shortAddr(st.txHash, 8, 6)}</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </a>
                          ) : (
                            <span>Cancel tx {shortAddr(st.txHash, 8, 6)}</span>
                          )}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCancelStuckNonce(stuck)}
                      disabled={st?.loading}
                      className="h-8 px-3 rounded-md bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      {!activeEvmWallet && !st?.loading && <Wallet className="w-3.5 h-3.5" />}
                      <span>
                        {st?.loading
                          ? "Cancelling…"
                          : activeEvmWallet
                            ? `Cancel Nonce #${stuck.latestNonce}`
                            : "Connect wallet to unblock"}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* 1-Click OpenSea Instant-Sell NFTs */}
          {evmScan &&
            evmScan.nftOffers &&
            evmScan.nftOffers.some((o) => o.isLiveOffer && o.orderHash && o.tokenId) && (
              <div className="border-b border-white/[0.07] bg-emerald-500/[0.03]">
                <div className="px-5 py-2.5 border-b border-white/[0.05] flex items-center justify-between text-[11px] font-mono text-slate-200">
                  <span>1-Click Instant-Sell NFT Bids (Verified Funded on OpenSea)</span>
                  <span className="text-emerald-400 tabular-nums">
                    {fmtUsd(evmScan.nftOffersUsd)}
                  </span>
                </div>
                <div className="divide-y divide-white/[0.045]">
                  {evmScan.nftOffers
                    .filter((o) => o.isLiveOffer && o.orderHash && o.tokenId)
                    .map((offer) => {
                      const st = nftSellMap[offer.id];
                      return (
                        <div
                          key={offer.id}
                          className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                        >
                          <div>
                            <span className="text-white font-medium">{offer.collectionName}</span>
                            <span className="ml-2 font-mono text-slate-300/75">
                              {offer.chainName}
                            </span>
                            <span className="ml-2.5 font-mono text-emerald-400 tabular-nums">
                              +{offer.unitOfferNative.toFixed(4)} {offer.nativeSymbol} (
                              {fmtUsd(offer.totalUsd / Math.max(1, offer.sellableCount))})
                            </span>
                            {typeof offer.feePercent === "number" && (
                              <span className="ml-2 font-mono text-[11px] text-slate-300/75">
                                {offer.feePercent}% fee · buyer funded
                              </span>
                            )}
                            {st?.error && (
                              <div className="text-[11px] font-mono text-rose-400 mt-0.5">
                                {st.error}
                              </div>
                            )}
                            {st?.txHash && (
                              <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                                {st.explorerTxUrl ? (
                                  <a
                                    href={st.explorerTxUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="underline inline-flex items-center gap-0.5"
                                  >
                                    <span>Sold {shortAddr(st.txHash, 8, 6)}</span>
                                    <ArrowUpRight className="w-3 h-3" />
                                  </a>
                                ) : (
                                  <span>Sold {shortAddr(st.txHash, 8, 6)}</span>
                                )}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSellEvmNft(offer)}
                            disabled={st?.loading}
                            className="h-8 px-3 rounded-md bg-action hover:bg-action-hover disabled:opacity-40 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                          >
                            {!activeEvmWallet && !st?.loading && <Wallet className="w-3.5 h-3.5" />}
                            <span>
                              {st?.loading
                                ? "Signing…"
                                : activeEvmWallet
                                  ? `Instant Sell #${offer.tokenId}`
                                  : "Connect wallet to sell"}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

          {!isRecoverMode && (
            <>
              <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-3 border-b border-white/[0.07]">
                <select
                  aria-label="Destination EVM chain"
                  value={evmDestChain}
                  onChange={(e) => setEvmDestChain(Number(e.target.value))}
                  className="h-9 px-3 rounded-lg bg-canvas border border-white/[0.12] text-xs font-mono text-slate-100 focus:outline-none focus:border-white/30"
                >
                  {DEST_EVM_CHAINS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="Destination EVM address"
                  value={evmDestAddr}
                  onChange={(e) => setEvmDestAddr(e.target.value)}
                  placeholder="Recipient 0x... (defaults to connected wallet)"
                  className="h-9 px-3 rounded-lg bg-canvas border border-white/[0.12] text-xs font-mono text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-white/30"
                />
              </div>

              {/* EIP-5792 1-Signature Same-Chain Batch Strip */}
              {batchableEvmChains.length > 0 && (
                <div className="px-5 py-3 border-b border-white/[0.07] bg-white/[0.015] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-200">
                    <span>
                      EIP-5792 1-Popup Chain Batch (send all tokens on a chain to Recipient 0x...)
                    </span>
                    {(!evmDestAddr.trim() ||
                      evmDestAddr.trim().toLowerCase() === evmAddr.toLowerCase()) && (
                      <span className="text-slate-300/80">
                        Enter a different Recipient 0x above to enable
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {batchableEvmChains.slice(0, 6).map((c) => {
                      const st = chainBatchMap[c.chainId];
                      const canBatch =
                        Boolean(activeEvmWallet) &&
                        /^0x[a-fA-F0-9]{40}$/.test(evmDestAddr.trim()) &&
                        evmDestAddr.trim().toLowerCase() !== evmAddr.toLowerCase();
                      return (
                        <div key={c.chainId} className="inline-flex flex-col gap-0.5">
                          <button
                            type="button"
                            disabled={!canBatch || st?.loading}
                            onClick={() => handleBatchSendEvmChain(c.chainId, c.holdings)}
                            className="h-7 px-3 rounded-md bg-white/[0.07] hover:bg-white/[0.14] disabled:opacity-35 text-[11px] font-mono text-slate-100 transition cursor-pointer disabled:cursor-not-allowed"
                          >
                            {st?.loading
                              ? "Batching…"
                              : `${c.chainName} (${c.holdings.length} tokens · ${fmtUsd(c.totalUsd)})`}
                          </button>
                          {st?.note && (
                            <span className="text-[10px] font-mono text-emerald-400">{st.note}</span>
                          )}
                          {st?.error && (
                            <span className="text-[10px] font-mono text-rose-400">{st.error}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {evmScan ? (
                <div className="divide-y divide-white/[0.045] max-h-96 overflow-y-auto">
                  {evmScan.holdings.map((h, idx) => {
                    const key = `${h.chainKey}:${h.tokenAddress || "native"}`;
                    const st = evmTxMap[key];
                    const effectiveDest = (evmDestAddr.trim() || evmAddr).toLowerCase();
                    const isAlreadyOnTarget =
                      h.chainId === evmDestChain &&
                      h.isNative &&
                      Boolean(evmAddr) &&
                      effectiveDest === evmAddr.toLowerCase();
                    const isSyntheticRow = h.rawBalance === "0" || h.chainId <= 0;
                    const destValid =
                      !evmDestAddr.trim() || /^0x[a-fA-F0-9]{40}$/.test(evmDestAddr.trim());
                    return (
                      <div
                        key={`${key}:${idx}`}
                        className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-white/[0.02]"
                      >
                        <div className="text-xs">
                          <span className="text-slate-50 font-medium">{h.chainName}</span>
                          <span className="ml-2.5 font-mono text-slate-200">
                            {fmtBal(h.balance)} {h.symbol}
                          </span>
                          <span className="ml-2 font-mono text-emerald-400 tabular-nums">
                            {fmtUsd(h.usdValue)}
                          </span>
                          {st?.error && (
                            <div className="text-[11px] font-mono text-rose-400 mt-0.5">
                              {st.error}
                            </div>
                          )}
                          {st?.txHash && (
                            <div className="text-[11px] font-mono text-emerald-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              {st.explorerTxUrl ? (
                                <a
                                  href={st.explorerTxUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="underline inline-flex items-center gap-0.5"
                                >
                                  <span>Tx {shortAddr(st.txHash, 8, 6)}</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </a>
                              ) : (
                                <span>Tx {shortAddr(st.txHash, 8, 6)}</span>
                              )}
                              {st.routeProvider ? <span>· {st.routeProvider}</span> : null}
                              {st.pendingRefresh && (
                                <span className="text-amber-300 inline-flex items-center gap-1">
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  <span>Pending refresh</span>
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        {isSyntheticRow ||
                        (h.chainId !== evmDestChain && !h.relaySupported && !h.isNative) ? (
                          <a
                            href={h.explorerAddr}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-mono text-slate-300/80 hover:text-white inline-flex items-center gap-1"
                          >
                            Explorer
                            <ArrowUpRight className="w-3 h-3" />
                          </a>
                        ) : isAlreadyOnTarget ? (
                          <span className="text-[11px] font-mono text-slate-400">On target</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSweepSingleEvm(h)}
                            disabled={
                              Boolean(activeEvmWallet) &&
                              (!destValid || st?.loading || st?.pendingRefresh || h.usdValue < 0.2)
                            }
                            className={`h-7 px-3 rounded-md text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed ${
                              st?.pendingRefresh
                                ? "bg-amber-500/15 border border-amber-400/30 text-amber-200 opacity-90"
                                : "bg-white/[0.08] hover:bg-white/[0.16] disabled:opacity-35 text-slate-50"
                            }`}
                          >
                            {st?.loading
                              ? "Checking…"
                              : st?.pendingRefresh
                                ? "Pending refresh"
                                : !activeEvmWallet
                                  ? "Connect wallet"
                                  : "Preview net"}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-10 text-center text-xs text-slate-300/80">
                  Connect Rabby or MetaMask to consolidate balances across 100+ EVM chains.
                </div>
              )}
            </>
          )}

          {isRecoverMode &&
            claimableEvmHidden.length === 0 &&
            withdrawableEvmDefi.length === 0 &&
            !(evmScan?.stuckNonces && evmScan.stuckNonces.length > 0) &&
            !(
              evmScan?.nftOffers &&
              evmScan.nftOffers.some((o) => o.isLiveOffer && o.orderHash && o.tokenId)
            ) && (
              <div className="p-8 text-center space-y-3">
                <p className="text-xs font-mono text-slate-300">
                  {evmScan
                    ? "No 1-click on-chain claims pending on this EVM address."
                    : "Connect Rabby or MetaMask above to check 1-click EVM claims."}
                </p>
                {onSwitchToEmpty && (
                  <button
                    type="button"
                    onClick={onSwitchToEmpty}
                    className="h-8 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-slate-100 transition cursor-pointer"
                  >
                    Move regular balances in Consolidate →
                  </button>
                )}
              </div>
            )}
        </div>
      )}

      {/* === STARKNET === */}
      {eco === "starknet" && (
        <div className="dz-surface rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
            <div>
              <h3 className="text-sm font-medium text-white">Starknet 1-Click Multicall</h3>
              <p className="text-xs text-slate-300/80 mt-0.5">
                Removes JediSwap LP, swaps tokens to USDC via AVNU, and optionally bridges via
                Layerswap in one wallet approval.
              </p>
            </div>
            {snAddr ? (
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-slate-200 bg-panel border border-white/[0.14] px-3 py-1.5 rounded-lg">
                  {activeSnWallet?.name} · {shortAddr(snAddr, 8, 6)}
                </span>
                <button
                  type="button"
                  onClick={handleDisconnectSn}
                  aria-label="Disconnect Starknet wallet"
                  title="Disconnect wallet"
                  className="h-8 w-8 rounded-lg bg-panel hover:bg-raised border border-white/[0.14] text-slate-200 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : snWallets.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {snWallets.map((w) => (
                  <button
                    type="button"
                    key={w.id}
                    onClick={() => handleConnectSn(w)}
                    disabled={snLoading}
                    className="h-8 px-3.5 rounded-lg bg-action hover:bg-action-hover text-slate-950 text-xs font-semibold cursor-pointer"
                  >
                    {snLoading ? "Connecting…" : `Connect ${w.name}`}
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-xs font-mono text-slate-300/80">
                No Starknet wallet detected
              </span>
            )}
          </div>

          {snScan && !snAddr && initialSummary && initialSummary.starknet.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-300">
              <span>Preview from scan ({shortAddr(snScan.address, 8, 6)})</span>
              <select
                aria-label="Select scanned Starknet wallet preview"
                value={snScan.address}
                onChange={(e) => {
                  const found = initialSummary.starknet.find((x) => x.address === e.target.value);
                  if (found) setSnScan(found);
                }}
                className="h-7 px-2 rounded bg-canvas border border-white/[0.14] text-[11px] text-slate-100"
              >
                {initialSummary.starknet.map((s) => (
                  <option key={s.address} value={s.address}>
                    {shortAddr(s.address, 8, 6)} ({fmtUsd(s.totalUsd)})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
            <div className="space-y-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={snIncludeBridge}
                  onChange={(e) => setSnIncludeBridge(e.target.checked)}
                  className="accent-white"
                />
                <span>Bridge USDC → Arbitrum ETH via Layerswap (~$0.018)</span>
              </label>
              {snIncludeBridge && (
                <input
                  type="text"
                  value={snBridgeDest}
                  onChange={(e) => setSnBridgeDest(e.target.value)}
                  placeholder="Destination Arbitrum 0x..."
                  className="w-full h-9 px-3 rounded-lg bg-canvas border border-white/[0.12] text-xs font-mono text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-white/30"
                />
              )}
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="text-xs font-mono text-slate-200 tabular-nums">
                <div>Liquid {fmtUsd(snScan?.totalLiquidUsd || 0)}</div>
                <div>LP {fmtUsd(snScan?.totalLpUsd || 0)}</div>
              </div>
              <button
                type="button"
                onClick={handleRunSnSweep}
                disabled={!activeSnWallet || !snScan || snSweeping || snScan.totalUsd < 0.1}
                className="h-9 px-4 rounded-lg bg-action hover:bg-action-hover disabled:bg-raised disabled:text-slate-400 text-slate-950 font-semibold text-xs cursor-pointer disabled:cursor-not-allowed"
              >
                {snSweeping ? "Building…" : "Execute Multicall"}
              </button>
            </div>
          </div>

          {snScan && snScan.strkGasBalance < 0.05 && (
            <div className="rounded-lg bg-amber-500/[0.06] border border-amber-500/20 px-3.5 py-2.5 text-[11px] font-mono text-amber-200/90">
              Low STRK gas ({snScan.strkGasBalance.toFixed(3)} STRK) — select USDC or ETH as the gas
              token inside your Argent X / Braavos popup (AVNU Paymaster).
            </div>
          )}

          {snError && <div className="text-xs font-mono text-rose-400">{snError}</div>}
          {snResult && (
            <div className="text-xs font-mono text-emerald-400 flex items-center justify-between">
              <span>Submitted ({snResult.callCount} calls)</span>
              <a
                href={`https://voyager.online/tx/${snResult.txHash}`}
                target="_blank"
                rel="noreferrer"
                className="underline inline-flex items-center gap-1"
              >
                Voyager
                <ArrowUpRight className="w-3 h-3" />
              </a>
            </div>
          )}
        </div>
      )}

      {/* Safety & Rent Recovery FAQ */}
      <div className="dz-surface rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-white/[0.06] text-[11px] font-mono uppercase tracking-wider text-slate-300/80">
          Safety &amp; Rent FAQ
        </div>
        <div className="divide-y divide-white/[0.05]">
          {RECLAIM_FAQ.map((item, i) => {
            const isOpen = openFaq === i;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : i)}
                  className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left text-xs text-slate-100 hover:bg-white/[0.02] transition cursor-pointer"
                >
                  <span className="font-medium">{item.q}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-300/80 transition-transform shrink-0 ${
                      isOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 pb-3.5 text-xs text-slate-300/85 leading-relaxed">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Pro Burn Mode Safety Dialog (@ui-sdk/react/dialog) */}
      <Dialog open={proWarningOpen} onOpenChange={setProWarningOpen}>
        <DialogBackdrop className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
        <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-hidden">
          <DialogContent className="relative w-full max-w-md rounded-2xl bg-panel border border-amber-500/30 p-6 space-y-4 text-slate-50 focus:outline-none">
            <div className="flex items-center gap-2.5 text-amber-400">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <DialogTitle className="font-display text-base font-semibold text-white">
                Enable Pro Burn Mode?
              </DialogTitle>
            </div>
            <DialogDescription className="text-xs text-slate-300 leading-relaxed space-y-2">
              <span className="block">
                Pro Burn Mode unlocks burning low-value spam tokens (&lt;$0.25) so their token
                accounts can be closed to recover ~0.00204 SOL rent each.
              </span>
              <span className="block text-slate-100">
                Burning is permanent and irreversible. NFTs, collectibles, liquid tokens (&ge;$0.25),
                and frozen tokens remain strictly locked.
              </span>
            </DialogDescription>
            <div className="flex items-center justify-end gap-2 pt-2">
              <DialogClose className="h-9 px-3 rounded-lg text-xs text-slate-200 hover:text-white cursor-pointer">
                Stay in Safe Mode
              </DialogClose>
              <button
                type="button"
                onClick={() => {
                  setProBurnMode(true);
                  setProWarningOpen(false);
                }}
                className="h-9 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Enable Pro Burn
              </button>
            </div>
          </DialogContent>
        </DialogViewport>
      </Dialog>

      {/* Pre-Sign Transaction Review Sheet */}
      {modalElement}
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Gift,
  Image as ImageIcon,
  Loader2,
} from "lucide-react";
import { hiddenAmounts } from "@/lib/summary";
import { shortAddr } from "@/lib/address";
import type {
  AirdropItem,
  MoveToken,
  NftOfferItem,
  SolanaAccountCategory,
  SolanaStakeAction,
  UnifiedScanSummary,
} from "@/lib/types";
import {
  connectSolanaWallet,
  discoverSolanaWallets,
  executeSolanaStakeAction,
  type DiscoveredSolanaWallet,
} from "@/lib/wallets/solana-sweeper";
import { useTxReview } from "./TxReviewModal";

export type EcoTab =
  | "all"
  | "airdrops"
  | "nfts"
  | "evm"
  | "solana"
  | "history"
  | "starknet"
  | "bitcoin"
  | "alt";

const HIDDEN_DEFAULT_LIMIT = 6;

const COSMOS_MINTSCAN_SLUG: Record<string, string> = {
  cosmoshub: "cosmos",
  celestia: "celestia",
  osmosis: "osmosis",
  injective: "injective",
  sei: "sei",
  neutron: "neutron",
};

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return "$0.00";
  return n >= 1000
    ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `$${n.toFixed(2)}`;
}

function fmtBal(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  if (n < 0.0001) return n.toExponential(2);
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (n >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return n.toFixed(5);
}

function AddressTag({
  address,
  explorerUrl,
  head = 6,
  tail = 4,
}: {
  address: string;
  explorerUrl?: string;
  head?: number;
  tail?: number;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <span className="inline-flex items-center gap-1 font-mono text-xs text-slate-200 min-w-0">
      <span title={address}>{shortAddr(address, head, tail)}</span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={`Copy address ${shortAddr(address, head, tail)}`}
        title="Copy full address"
        className="w-6 h-6 rounded hover:bg-white/[0.1] text-slate-300 hover:text-white inline-flex items-center justify-center cursor-pointer"
      >
        {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
      </button>
      {explorerUrl && (
        <a
          href={explorerUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${shortAddr(address, head, tail)} in explorer`}
          title="Open in block explorer"
          className="w-6 h-6 rounded hover:bg-white/[0.1] text-slate-300 hover:text-white inline-flex items-center justify-center"
        >
          <ArrowUpRight className="w-3 h-3" />
        </a>
      )}
    </span>
  );
}

function MoveBalances({ tokens }: { tokens: MoveToken[] }) {
  if (!tokens?.length) return null;
  const unpriced = tokens.filter((t) => !(t.usdValue > 0)).length;
  return (
    <details className="border-t border-white/[0.08] pt-2.5">
      <summary className="cursor-pointer text-slate-200 hover:text-white text-xs font-sans font-medium">
        Token balances ({tokens.length})
        {unpriced > 0 && <span className="text-slate-400 font-normal"> · {unpriced} unpriced</span>}
      </summary>
      <div className="mt-2.5 divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-canvas overflow-hidden">
        {tokens.map((t) => {
          const unknownDecimals = t.decimals == null && Boolean(t.rawBalance);
          return (
            <div
              key={t.coinType}
              className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono"
            >
              <div className="min-w-0 flex-1">
                <div className="text-slate-100">
                  {unknownDecimals ? `${t.rawBalance} raw units` : fmtBal(t.balance)}{" "}
                  <span className="text-white font-semibold">{t.symbol}</span>
                </div>
                <div className="text-[10px] text-slate-400 break-all line-clamp-2 sm:truncate" title={t.coinType}>
                  {t.coinType}
                </div>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                {t.usdValue > 0 ? (
                  <span className="text-emerald-400">{fmtUsd(t.usdValue)}</span>
                ) : (
                  <span className="text-slate-400">Unpriced</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </details>
  );
}

interface ScanResultsViewProps {
  summary: UnifiedScanSummary;
  onOpenRpcModal?: () => void;
  onClaimEcosystem?: (eco: "solana" | "evm", address?: string) => void;
  onEmptyWallet?: (eco: "solana" | "evm" | "starknet", address?: string) => void;
  activeTabOverride?: EcoTab | null;
  onTabOverrideHandled?: () => void;
}

function NftThumb({ src, name }: { src?: string; name: string }) {
  const [failed, setFailed] = useState(false);
  const initials = (name || "NF")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || "")
    .join("")
    .toUpperCase();
  if (!src || failed) {
    return (
      <div className="w-12 h-12 rounded-lg bg-white/[0.06] border border-white/[0.08] flex items-center justify-center font-mono text-xs font-semibold text-indigo-100/82 shrink-0">
        {initials || "NFT"}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-12 h-12 rounded-lg object-cover bg-panel border border-white/[0.09] shrink-0"
    />
  );
}

export function ScanResultsView({
  summary,
  onOpenRpcModal,
  onClaimEcosystem,
  onEmptyWallet,
  activeTabOverride,
  onTabOverrideHandled,
}: ScanResultsViewProps) {
  const { confirmTx, modalElement } = useTxReview();

  const [ecoTab, setEcoTab] = useState<EcoTab>("all");
  const [solFilter, setSolFilter] = useState<SolanaAccountCategory | "all">("empty_ata");
  const [airdropFilter, setAirdropFilter] = useState<"active" | "claimed" | "all">("active");
  const [expandedEvmTokens, setExpandedEvmTokens] = useState<Record<string, boolean>>({});
  const [expandedEvmHidden, setExpandedEvmHidden] = useState<Record<string, boolean>>({});
  const [expandedSolAccounts, setExpandedSolAccounts] = useState<Record<string, boolean>>({});
  const [stakeTxMap, setStakeTxMap] = useState<
    Record<string, { loading?: boolean; sig?: string; error?: string }>
  >({});
  const [stakePickerKey, setStakePickerKey] = useState<string | null>(null);
  const [solWallets, setSolWallets] = useState<DiscoveredSolanaWallet[]>([]);
  const [preferredSolWalletId, setPreferredSolWalletId] = useState<string>("");

  useEffect(() => {
    setSolWallets(discoverSolanaWallets());
  }, []);

  useEffect(() => {
    if (activeTabOverride) {
      setEcoTab(activeTabOverride);
      onTabOverrideHandled?.();
    }
  }, [activeTabOverride, onTabOverrideHandled]);

  const executeSolStakeWithWallet = async (
    walletAddr: string,
    action: SolanaStakeAction,
    chosenWallet: DiscoveredSolanaWallet,
  ) => {
    const key = action.stakePubkey;
    setStakePickerKey(null);
    setPreferredSolWalletId(chosenWallet.id);
    setStakeTxMap((m) => ({ ...m, [key]: { loading: true } }));
    try {
      const connected = await connectSolanaWallet(chosenWallet.provider);
      if (connected !== walletAddr) {
        throw new Error(
          `Connected ${chosenWallet.name} (${shortAddr(connected, 4, 4)}) doesn't match ${shortAddr(walletAddr, 4, 4)}`,
        );
      }
      const res = await executeSolanaStakeAction({
        provider: chosenWallet.provider,
        ownerAddress: connected,
        action,
        confirmHandler: (details) =>
          confirmTx({
            fromAddress: connected,
            toAddress: action.kind === "withdraw" ? connected : action.stakePubkey,
            assetLabel: `${(action.lamports / 1e9).toFixed(4)} SOL native stake`,
            ...details,
          }),
      });
      setStakeTxMap((m) => ({ ...m, [key]: { loading: false, sig: res.signature } }));
    } catch (e) {
      setStakeTxMap((m) => ({
        ...m,
        [key]: {
          loading: false,
          error: e instanceof Error ? e.message : "Transaction cancelled",
        },
      }));
    }
  };

  const handleInlineSolStake = async (walletAddr: string, action: SolanaStakeAction) => {
    const key = action.stakePubkey;
    const discovered = solWallets.length > 0 ? solWallets : discoverSolanaWallets();
    if (discovered.length !== solWallets.length) setSolWallets(discovered);

    if (discovered.length === 0) {
      setStakeTxMap((m) => ({
        ...m,
        [key]: { loading: false, error: "Install Phantom, Solflare, or Backpack to sign." },
      }));
      return;
    }

    // If a wallet is already connected for this exact address, or only 1 wallet is installed, use it directly
    const exactConnected = discovered.find(
      (w) => w.provider.publicKey?.toBase58?.() === walletAddr,
    );
    if (exactConnected) {
      await executeSolStakeWithWallet(walletAddr, action, exactConnected);
      return;
    }

    if (discovered.length === 1) {
      await executeSolStakeWithWallet(walletAddr, action, discovered[0]);
      return;
    }

    const remembered = discovered.find((w) => w.id === preferredSolWalletId);
    if (remembered) {
      await executeSolStakeWithWallet(walletAddr, action, remembered);
      return;
    }

    // Multiple Solana wallets installed and none selected yet — prompt explicit wallet choice!
    setStakePickerKey((prev) => (prev === key ? null : key));
  };

  const allNftOffers: Array<NftOfferItem & { walletAddress: string }> = [
    ...summary.evm.flatMap((e) =>
      (e.nftOffers || []).map((o) => ({ ...o, walletAddress: e.address })),
    ),
    ...summary.solana.flatMap((s) =>
      (s.nftOffers || []).map((o) => ({ ...o, walletAddress: s.address })),
    ),
  ].sort((a, b) => Number(b.isLiveOffer) - Number(a.isLiveOffer) || b.totalUsd - a.totalUsd);
  const liveNftOffersUsd = summary.nftOffersUsd;
  const allAirdrops: Array<AirdropItem & { walletAddress: string }> = [
    ...summary.solana.flatMap((s) =>
      (s.airdrops || []).map((a) => ({ ...a, walletAddress: s.address })),
    ),
    ...summary.evm.flatMap((e) =>
      (e.airdrops || []).map((a) => ({ ...a, walletAddress: e.address })),
    ),
  ];
  const activeAirdrops = allAirdrops.filter(
    (a) => a.status === "claimable" || a.status === "vesting",
  );
  const claimedAirdrops = allAirdrops.filter((a) => a.status === "claimed");
  const effectiveAirdropTab =
    airdropFilter === "active" && activeAirdrops.length === 0 ? "all" : airdropFilter;
  const visibleAirdrops =
    effectiveAirdropTab === "active"
      ? activeAirdrops
      : effectiveAirdropTab === "claimed"
        ? claimedAirdrops
        : allAirdrops;

  const altCount = summary.sui.length + summary.aptos.length + summary.cosmos.length;
  const hasHistory =
    summary.solana.some((s) => s.activityArchaeology?.enabled) ||
    summary.evm.some((e) => e.activityArchaeology?.enabled);

  const showAirdrops = (ecoTab === "all" || ecoTab === "airdrops") && allAirdrops.length > 0;
  const showNfts = (ecoTab === "all" || ecoTab === "nfts") && allNftOffers.length > 0;
  const showEvm = (ecoTab === "all" || ecoTab === "evm") && summary.evm.length > 0;
  const showSol = (ecoTab === "all" || ecoTab === "solana") && summary.solana.length > 0;
  const showHist = (ecoTab === "all" || ecoTab === "history") && hasHistory;
  const showSn = (ecoTab === "all" || ecoTab === "starknet") && summary.starknet.length > 0;
  const showBtc = (ecoTab === "all" || ecoTab === "bitcoin") && summary.bitcoin.length > 0;
  const showAlt = (ecoTab === "all" || ecoTab === "alt") && altCount > 0;

  const tabs: Array<{ id: EcoTab; label: string; count?: number }> = [
    { id: "all", label: "All", count: summary.totalAddresses },
    ...(allAirdrops.length
      ? [
          {
            id: "airdrops" as const,
            label: "Airdrops",
            count: activeAirdrops.length > 0 ? activeAirdrops.length : allAirdrops.length,
          },
        ]
      : []),
    ...(allNftOffers.length
      ? [{ id: "nfts" as const, label: "NFTs", count: allNftOffers.length }]
      : []),
    ...(summary.evm.length ? [{ id: "evm" as const, label: "EVM", count: summary.evm.length }] : []),
    ...(summary.solana.length
      ? [{ id: "solana" as const, label: "Solana", count: summary.solana.length }]
      : []),
    ...(hasHistory ? [{ id: "history" as const, label: "Activity" }] : []),
    ...(summary.starknet.length ? [{ id: "starknet" as const, label: "Starknet" }] : []),
    ...(summary.bitcoin.length ? [{ id: "bitcoin" as const, label: "Bitcoin" }] : []),
    ...(altCount ? [{ id: "alt" as const, label: "Other" }] : []),
  ];

  return (
    <div className="space-y-8">
      {/* @ui-sdk/react Segmented Ecosystem Filter Row (horizontally scrollable on narrow mobile) */}
      <div className="flex items-center justify-between gap-4 border-b border-white/[0.06] pb-3">
        <div className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <SegmentedControl<EcoTab>
            value={ecoTab}
            onValueChange={(next) => {
              if (next) setEcoTab(next);
            }}
            aria-label="Filter scan results by ecosystem"
            className="relative inline-flex flex-nowrap items-center p-0.5 rounded-lg bg-white/[0.02] border border-white/[0.06] whitespace-nowrap"
          >
            <SegmentedControlIndicator className="dz-seg-indicator rounded-md bg-white/[0.11]" />
            {tabs.map((t) => (
              <SegmentedControlItem
                key={t.id}
                value={t.id}
                className={`relative z-10 shrink-0 whitespace-nowrap px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  ecoTab === t.id ? "text-white" : "text-slate-300/75 hover:text-white"
                }`}
              >
                {t.label}
                {typeof t.count === "number" && (
                  <span className="ml-1.5 font-mono text-[11px] text-slate-300/75">{t.count}</span>
                )}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>
        <span className="text-[11px] font-mono text-slate-300/70 hidden sm:inline shrink-0">
          {new Date(summary.scannedAt).toLocaleTimeString()}
        </span>
      </div>

      {/* === 0. FORGOTTEN AIRDROPS & REWARDS (SOLANA + EVM ON-CHAIN VERIFIED) === */}
      {showAirdrops && (
        <div
          id="section-airdrops"
          className="dz-surface rounded-xl overflow-hidden border border-emerald-500/20"
        >
          <div className="px-5 py-3.5 border-b border-white/[0.06] bg-emerald-500/[0.04] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Gift className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-xs font-semibold text-white">
                Forgotten Airdrops &amp; Rewards
              </span>
              <span className="font-mono text-[11px] text-slate-300/75 hidden md:inline">
                Streamflow · Jupiter ASR · Merkl 70+ · Sablier · 0xSplits · Pump.fun
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono">
              <div className="inline-flex items-center gap-1 text-[11px]">
                {(
                  [
                    ["active", `Unclaimed (${activeAirdrops.length})`],
                    ["claimed", `Claimed (${claimedAirdrops.length})`],
                    ["all", `All (${allAirdrops.length})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setAirdropFilter(id)}
                    className={`px-2 py-0.5 rounded transition cursor-pointer ${
                      effectiveAirdropTab === id
                        ? "bg-white/[0.12] text-white"
                        : "text-slate-300/75 hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {(summary.airdropsUsd || 0) > 0 && (
                <span className="text-emerald-400 font-semibold tabular-nums">
                  {fmtUsd(summary.airdropsUsd)}
                </span>
              )}
            </div>
          </div>

          <div className="divide-y divide-white/[0.045]">
            {visibleAirdrops.map((a) => (
              <div
                key={`${a.walletAddress}:${a.id}`}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-white/[0.02] transition"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.06] font-mono text-[10px] text-slate-200 uppercase">
                    {a.ecosystem}
                  </span>
                  <span className="text-white font-medium">{a.project}</span>
                  {a.status === "claimable" ? (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      {a.claimAction && !a.feeWarning ? "Claim available" : "Review"}
                    </span>
                  ) : a.status === "vesting" ? (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] text-amber-300">
                      Vesting / Locked
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.05] font-mono text-[10px] text-slate-300/75">
                      Claimed on-chain
                    </span>
                  )}
                  {a.feeWarning && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 font-mono text-[10px] text-amber-300">
                      {a.feeWarning}
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-slate-300/85">{a.details}</span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  {a.claimAction && !a.feeWarning && onClaimEcosystem ? (
                    <button
                      type="button"
                      onClick={() => onClaimEcosystem("evm", a.walletAddress)}
                      className="h-7 px-3 rounded-md bg-action hover:bg-action-hover text-slate-950 text-[11px] font-semibold transition cursor-pointer inline-flex items-center gap-1"
                    >
                      <span>Claim {a.usdValue > 0 ? fmtUsd(a.usdValue) : "now"} →</span>
                    </button>
                  ) : a.status === "claimable" ? (
                    <a
                      href={a.url}
                      target="_blank"
                      rel="noreferrer"
                      className="h-7 px-3 rounded-md bg-action hover:bg-action-hover text-slate-950 text-[11px] font-semibold transition inline-flex items-center gap-1 tabular-nums"
                    >
                      <span>Review {a.usdValue > 0 ? fmtUsd(a.usdValue) : ""}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                  ) : (
                    <a
                      href={a.url}
                      target="_blank"
                      rel="noreferrer"
                      className={`font-mono hover:underline inline-flex items-center gap-1 tabular-nums ${
                        a.status === "claimed" ? "text-slate-300/75" : "text-amber-300"
                      }`}
                    >
                      <span>
                        {a.status === "claimed"
                          ? "History"
                          : a.usdValue > 0
                            ? fmtUsd(a.usdValue)
                            : "Open"}
                      </span>
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* === 0.5. DEDICATED VISUAL NFT INSTANT-SELL SECTION (SEPARATE FROM TOKENS!) === */}
      {showNfts && (
        <div
          id="section-nfts"
          className="dz-surface rounded-xl overflow-hidden border border-white/[0.09]"
        >
          <div className="px-5 py-3.5 border-b border-white/[0.06] bg-white/[0.02] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ImageIcon className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-xs font-semibold text-white">
                NFT bids &amp; floor references ({allNftOffers.length})
              </span>
              <span className="font-mono text-[11px] text-slate-300/75 hidden sm:inline">
                OpenSea Seaport · Magic Eden MMM Pools
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono">
              {liveNftOffersUsd > 0 ? (
                <span className="text-emerald-400 font-semibold tabular-nums">
                  {fmtUsd(liveNftOffersUsd)} estimated · excluded from balance
                </span>
              ) : (
                <span className="text-slate-300/75 inline-flex items-center gap-2">
                  <span>Floor ref only</span>
                  {onOpenRpcModal && (
                    <button
                      type="button"
                      onClick={onOpenRpcModal}
                      className="text-slate-200 hover:text-white underline underline-offset-2 cursor-pointer"
                    >
                      Add OpenSea key
                    </button>
                  )}
                </span>
              )}
            </div>
          </div>

          {liveNftOffersUsd > 0 && (
            <p className="px-5 pt-3 text-xs text-slate-300/80">
              Best wallet quote per collection. Multiple wallets can share the same bids. Proceeds may change.
            </p>
          )}
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {allNftOffers.map((o) => {
              const canOneClickEvmSell =
                o.ecosystem === "evm" &&
                o.isLiveOffer &&
                Boolean(o.orderHash) &&
                Boolean(o.tokenId) &&
                Boolean(onClaimEcosystem);
              return (
                <div
                  key={`${o.walletAddress}:${o.id}`}
                  className="rounded-xl bg-panel border border-white/[0.1] hover:border-white/[0.22] p-3 flex items-center gap-3 transition"
                >
                  <NftThumb src={o.imageUrl} name={o.collectionName} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-white line-clamp-2 sm:truncate">
                        {o.collectionName}
                      </span>
                      <span className="font-mono text-[10px] text-slate-300/75 shrink-0">
                        {o.chainName}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-300/85 line-clamp-2 sm:truncate tabular-nums">
                      {o.isLiveOffer
                        ? `${o.sellableCount}/${o.ownedCount} · avg ${o.unitOfferNative.toFixed(4)} ${o.nativeSymbol}`
                        : `${o.ownedCount} owned · floor ${o.unitOfferNative.toFixed(4)} ${o.nativeSymbol}`}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          o.isLiveOffer ? "text-emerald-400" : "text-slate-200"
                        }`}
                      >
                        {o.isLiveOffer ? fmtUsd(o.totalUsd) : `~${fmtUsd(o.totalUsd)}`}
                      </span>
                      {canOneClickEvmSell ? (
                        <button
                          type="button"
                          onClick={() => onClaimEcosystem?.("evm", o.walletAddress)}
                          className="h-6 px-2.5 rounded-md bg-action hover:bg-action-hover text-slate-950 text-[11px] font-semibold cursor-pointer transition"
                        >
                          Sell in Unbury →
                        </button>
                      ) : (
                        <a
                          href={o.url}
                          target="_blank"
                          rel="noreferrer"
                          className={`h-6 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition ${
                            o.isLiveOffer
                              ? "bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300"
                              : "bg-white/[0.06] hover:bg-white/[0.12] text-slate-200"
                          }`}
                        >
                          <span>{o.isLiveOffer ? "Sell" : "View"}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* === 1. ACTIVITY HISTORY (PROTOCOL-AGNOSTIC) === */}
      {showHist && (
        <div id="section-history" className="space-y-5">
          {summary.solana
            .filter((s) => s.activityArchaeology?.enabled)
            .map((s) => {
              const arch = s.activityArchaeology!;
              return (
                <div
                  key={`arch-sol-${s.address}`}
                  className="rounded-xl bg-panel border border-white/[0.12] overflow-hidden"
                >
                  <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs font-medium text-white">Solana Activity</span>
                      <AddressTag
                        address={s.address}
                        explorerUrl={`https://solscan.io/account/${s.address}`}
                        head={6}
                        tail={6}
                      />
                      {arch.earliestDate && (
                        <span className="font-mono text-[11px] text-slate-300/75">
                          {arch.earliestDate} → {arch.latestDate}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs text-slate-300 tabular-nums">
                      {arch.uniqueProgramCount} programs · {arch.sampledTxs} analysed ·{" "}
                      {arch.totalLifetimeTxs.toLocaleString()} signatures
                      {arch.partial ? " · sample" : ""}
                    </span>
                  </div>

                  {arch.programs.length === 0 ? (
                    <div className="p-6 text-xs text-slate-300/75 font-mono">
                      No programs found in the transactions checked.
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-80 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-panel border-b border-white/[0.08] text-slate-300/75">
                          <tr>
                            <th className="py-2.5 px-5 font-medium">Program</th>
                            <th className="py-2.5 px-4 font-medium">Address</th>
                            <th className="py-2.5 px-4 font-medium text-right">Outflows</th>
                            <th className="py-2.5 px-4 font-medium text-right">Txs</th>
                            <th className="py-2.5 px-4 font-medium">Years</th>
                            <th className="py-2.5 px-5 font-medium text-right">Tx</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {arch.programs.map((p) => (
                            <tr key={p.programId} className="hover:bg-white/[0.03] transition">
                              <td className="py-2.5 px-5">
                                <span
                                  className={p.isUnknown ? "text-slate-300" : "text-slate-50 font-medium"}
                                >
                                  {p.label}
                                </span>
                                {p.isUnknown && (
                                  <span className="ml-2 text-[10px] font-mono text-amber-400/90">
                                    unindexed
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-slate-300/80">
                                {shortAddr(p.programId, 6, 5)}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                                {p.stakeLikeCount > 0 ? (
                                  <span className="text-emerald-400">{p.stakeLikeCount}</span>
                                ) : (
                                  <span className="text-slate-400">0</span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono text-slate-200 tabular-nums">
                                {p.txCount}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-slate-300/80">
                                {p.years.join(", ")}
                              </td>
                              <td className="py-2.5 px-5 text-right">
                                <a
                                  href={`https://solscan.io/tx/${p.sampleSig}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  aria-label="Inspect sample transaction on Solscan"
                                  className="inline-flex items-center text-slate-300 hover:text-white"
                                >
                                  <ArrowUpRight className="w-3.5 h-3.5" />
                                </a>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}

          {summary.evm
            .filter((e) => e.activityArchaeology?.enabled)
            .map((e) => {
              const arch = e.activityArchaeology!;
              return (
                <div
                  key={`arch-evm-${e.address}`}
                  className="rounded-xl bg-panel border border-white/[0.12] overflow-hidden"
                >
                  <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs font-medium text-white">EVM Contract Outflows</span>
                      <AddressTag
                        address={e.address}
                        explorerUrl={`https://etherscan.io/address/${e.address}`}
                        head={6}
                        tail={4}
                      />
                      {arch.earliestDate && (
                        <span className="font-mono text-[11px] text-slate-300/75">
                          since {arch.earliestDate}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs text-slate-300 tabular-nums">
                      {arch.partial ? "Limited coverage · " : ""}
                      {arch.totalTransfersScanned.toLocaleString()} transfers ·{" "}
                      {arch.chainsAudited.join(", ")}
                    </span>
                  </div>

                  {arch.contractHits.length === 0 ? (
                    <div className="p-6 text-xs text-slate-300/75 font-mono">
                      No matching contracts in the activity checked.
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-80 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-panel border-b border-white/[0.08] text-slate-300/75">
                          <tr>
                            <th className="py-2.5 px-5 font-medium">Contract</th>
                            <th className="py-2.5 px-4 font-medium">Chain</th>
                            <th className="py-2.5 px-4 font-medium">Asset</th>
                            <th className="py-2.5 px-4 font-medium text-right">Net Out</th>
                            <th className="py-2.5 px-5 font-medium text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {arch.contractHits.map((c) => (
                            <tr
                              key={`${c.chainKey}:${c.contractAddress}:${c.asset}`}
                              className="hover:bg-white/[0.03] transition"
                            >
                              <td className="py-2.5 px-5">
                                <a
                                  href={c.explorerUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-slate-100 hover:text-white font-medium inline-flex items-center gap-1"
                                >
                                  <span>{c.contractName}</span>
                                  <ArrowUpRight className="w-3 h-3 text-slate-300/75" />
                                </a>
                                <div className="font-mono text-[10px] text-slate-400">
                                  {shortAddr(c.contractAddress, 8, 6)} · {c.firstDate}
                                </div>
                              </td>
                              <td className="py-2.5 px-4 text-slate-200">{c.chainName}</td>
                              <td className="py-2.5 px-4 font-mono text-slate-100">{c.asset}</td>
                              <td className="py-2.5 px-4 text-right font-mono text-slate-200 tabular-nums">
                                {c.netOutflow < 0.01
                                  ? c.netOutflow.toFixed(5)
                                  : c.netOutflow.toLocaleString("en-US", {
                                      maximumFractionDigits: 2,
                                    })}
                              </td>
                              <td className="py-2.5 px-5 text-right font-mono text-[11px]">
                                {c.hasLiveBalance ? (
                                  <span className="text-emerald-400 font-medium">Live balance</span>
                                ) : (
                                  <span className="text-slate-400">0 / router</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      )}

      {/* === 2. EVM + DEFI + HYPERLIQUID === */}
      {showEvm && (
        <div id="section-evm" className="space-y-4">
          {summary.evm.map((res) => {
            const summaryFindings = (res.hiddenPositions || []).filter((h) => h.isSummary);
            const regularFindings = (res.hiddenPositions || [])
              .filter((h) => !h.isSummary)
              .sort(
                (a, b) =>
                  Number(Boolean(b.claimAction)) - Number(Boolean(a.claimAction)) ||
                  b.usdValue - a.usdValue,
              );
            const isHiddenExpanded = Boolean(expandedEvmHidden[res.address]);
            const visibleFindings = isHiddenExpanded
              ? regularFindings
              : regularFindings.slice(0, HIDDEN_DEFAULT_LIMIT);

            return (
              <div key={res.address} className="dz-surface rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-xs font-medium text-white">EVM</span>
                    <AddressTag
                      address={res.address}
                      explorerUrl={`https://etherscan.io/address/${res.address}`}
                      head={6}
                      tail={4}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                    <span className="text-slate-300/75">
                      {res.chainsWithBalance} active /{" "}
                      {res.dataSource === "rabby"
                        ? `${res.chainsScanned} indexed`
                        : res.chainsScanned}{" "}
                      chains
                    </span>
                    <span className="text-white font-medium tabular-nums">{fmtUsd(res.totalUsd)}</span>
                    {onEmptyWallet && res.totalUsd > 0.2 && (
                      <button
                        type="button"
                        onClick={() => onEmptyWallet("evm", res.address)}
                        className="h-7 px-2.5 rounded-md bg-white/[0.08] hover:bg-white/[0.16] text-slate-50 text-[11px] font-sans font-medium cursor-pointer transition"
                      >
                        Consolidate →
                      </button>
                    )}
                  </div>
                </div>

                {/* Stuck Pending EVM Nonces Warning (with clickable Unblock button!) */}
                {res.stuckNonces && res.stuckNonces.length > 0 && (
                  <div className="px-5 py-2.5 border-b border-amber-500/20 bg-amber-500/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span className="text-amber-300 font-medium">Stuck Pending Transactions</span>
                      <span className="font-mono text-[11px] text-amber-200/85">
                        {res.stuckNonces
                          .map(
                            (s) => `${s.chainName}: ${s.stuckCount} pending (nonce #${s.latestNonce})`,
                          )
                          .join(" · ")}
                      </span>
                    </div>
                    {onClaimEcosystem && (
                      <button
                        type="button"
                        onClick={() => onClaimEcosystem("evm", res.address)}
                        className="h-7 px-3 rounded-md bg-amber-400 hover:bg-amber-300 text-slate-950 font-sans font-semibold text-[11px] transition cursor-pointer shrink-0"
                      >
                        Unblock nonce →
                      </button>
                    )}
                  </div>
                )}

                {res.hyperliquid && res.hyperliquid.totalUsd > 0 && (
                  <div className="px-5 py-3 border-b border-white/[0.06] bg-white/[0.02] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-slate-50 font-medium">Hyperliquid</span>
                      <span className="font-mono text-slate-200/85">
                        {res.hyperliquid.perpAccountUsd > 0.01
                          ? `Perp ${fmtUsd(res.hyperliquid.perpAccountUsd)} · `
                          : ""}
                        Spot{" "}
                        {res.hyperliquid.spotBalances
                          .filter((b) => b.usdValue >= 0.01)
                          .slice(0, 4)
                          .map((b) =>
                            b.coin === "USDC" || b.coin === "USDH"
                              ? `${b.total.toFixed(2)} ${b.coin}`
                              : `${b.total < 1 ? b.total.toFixed(4) : b.total.toFixed(2)} ${b.coin} (${fmtUsd(b.usdValue)})`,
                          )
                          .join(", ") || "$0"}
                        {res.hyperliquid.vaultsUsd > 0.05
                          ? ` · Vaults ${fmtUsd(res.hyperliquid.vaultsUsd)}`
                          : ""}
                        {res.hyperliquid.stakedHypeUsd > 0.05
                          ? ` · Staked ${res.hyperliquid.stakedHype.toFixed(3)} HYPE (${fmtUsd(res.hyperliquid.stakedHypeUsd)})`
                          : ""}
                        {res.hyperliquid.hip3Dexs?.length
                          ? ` · HIP-3 ${res.hyperliquid.hip3Dexs.map((d) => `${d.dex} ${fmtUsd(d.usdValue)}`).join(", ")}`
                          : ""}
                      </span>
                    </div>
                    <a
                      href="https://app.hyperliquid.xyz"
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-emerald-400 hover:underline inline-flex items-center gap-1 shrink-0"
                    >
                      <span>{fmtUsd(res.hyperliquid.totalUsd)}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                  </div>
                )}

                {/* Stuck Bridges, Hidden App-Layer Accounts & Rewards (Top 6 collapsed by default) */}
                {res.hiddenPositions && res.hiddenPositions.length > 0 && (
                  <div className="border-b border-white/[0.06] bg-emerald-500/[0.03]">
                    <div className="px-5 py-2 border-b border-white/[0.05] flex items-center justify-between text-[11px] font-mono text-slate-200">
                      <span>
                        Stuck Bridges, Hidden Proxies &amp; Rewards (
                        {regularFindings.length || res.hiddenPositions.length})
                      </span>
                      <span className="text-emerald-400 tabular-nums">{fmtUsd(res.hiddenUsd)}</span>
                    </div>
                    <div className="divide-y divide-white/[0.04]">
                      {visibleFindings.map((h) => (
                        <div
                          key={h.id}
                          className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-white/[0.02] transition"
                        >
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                            <span className="text-white font-medium">{h.protocol}</span>
                            {h.claimAction ? (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-[10px] text-emerald-300">
                                {h.readyUsd != null
                                  ? `${fmtUsd(hiddenAmounts(h).ready)} ready`
                                  : "Claimable on-chain"}
                              </span>
                            ) : h.category === "stuck_bridge" &&
                              h.usdValue === 0 &&
                              h.details.includes("expired") ? (
                              <span className="px-1.5 py-0.5 rounded bg-raised border border-white/10 font-mono text-[10px] text-slate-200">
                                Expired VAA · Re-observe
                              </span>
                            ) : h.category === "stuck_bridge" ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] text-amber-300">
                                Stuck bridge
                              </span>
                            ) : h.protocol.startsWith("Safe") ? (
                              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 font-mono text-[10px] text-sky-300">
                                Multisig Safe
                              </span>
                            ) : h.protocol.includes("Migration") ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] text-amber-300">
                                Legacy token
                              </span>
                            ) : null}
                            {hiddenAmounts(h).locked > 0 && (
                              <span className="text-amber-300">
                                {fmtUsd(hiddenAmounts(h).locked)} pending
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-slate-300/85">
                              {h.details}
                            </span>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            {h.claimAction && onClaimEcosystem && (
                              <button
                                type="button"
                                onClick={() => onClaimEcosystem("evm", res.address)}
                                className="h-6 px-2.5 rounded-md bg-action hover:bg-action-hover text-slate-950 text-[11px] font-semibold transition cursor-pointer"
                              >
                                Claim →
                              </button>
                            )}
                            <a
                              href={h.url}
                              target="_blank"
                              rel="noreferrer"
                              className="font-mono text-emerald-400 hover:underline inline-flex items-center gap-1 tabular-nums shrink-0"
                            >
                              <span>{h.usdValue > 0 ? fmtUsd(h.usdValue) : "Open"}</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </a>
                          </div>
                        </div>
                      ))}

                      {/* Summary items rendered subtly as 1 compact row */}
                      {summaryFindings.map((sItem) => (
                        <div
                          key={sItem.id}
                          className="px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-300/80 bg-white/[0.015]"
                        >
                          <span>
                            {sItem.protocol}: {sItem.details}
                          </span>
                          <a
                            href={sItem.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-slate-200 hover:text-white inline-flex items-center gap-1"
                          >
                            <span>{sItem.usdValue > 0 ? fmtUsd(sItem.usdValue) : "Details"}</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </a>
                        </div>
                      ))}
                    </div>

                    {regularFindings.length > HIDDEN_DEFAULT_LIMIT && (
                      <div className="px-5 py-2 border-t border-white/[0.05] bg-white/[0.015]">
                        <button
                          type="button"
                          aria-expanded={isHiddenExpanded}
                          onClick={() =>
                            setExpandedEvmHidden((prev) => ({
                              ...prev,
                              [res.address]: !isHiddenExpanded,
                            }))
                          }
                          className="text-xs font-mono text-sky-300 hover:text-sky-200 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform ${
                              isHiddenExpanded ? "rotate-180" : ""
                            }`}
                          />
                          <span>
                            {isHiddenExpanded
                              ? `Show top ${HIDDEN_DEFAULT_LIMIT} items`
                              : `Show all ${regularFindings.length} items`}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* DeFi Protocols discovered via Rabby across 100+ EVM chains */}
                {res.protocols && res.protocols.length > 0 && (
                  <div className="border-b border-white/[0.06] bg-white/[0.015]">
                    <div className="px-5 py-2 border-b border-white/[0.04] flex items-center justify-between text-[11px] font-mono text-slate-300/80">
                      <span>DeFi Protocols ({res.protocols.length})</span>
                      <span className="text-slate-200 tabular-nums">{fmtUsd(res.protocolsUsd)}</span>
                    </div>
                    <div className="divide-y divide-white/[0.04] max-h-56 overflow-y-auto">
                      {res.protocols.slice(0, 30).map((p) => (
                        <div
                          key={p.id}
                          className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-white/[0.02] transition"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-slate-50 font-medium">{p.name}</span>
                            <span className="text-slate-300/75 font-mono text-[11px]">
                              {p.chainName}
                            </span>
                            {!p.isLocked && !!p.lockedUsd && (
                              <span className="text-amber-300">{fmtUsd(p.lockedUsd)} locked</span>
                            )}
                            {p.isLocked ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] text-amber-300">
                                {p.unlockIso ? `Next unlock ${p.unlockIso.slice(0, 10)}` : "Locked"}
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 font-mono text-[10px] text-emerald-400">
                                Ready
                              </span>
                            )}
                            <span className="text-slate-400 text-[11px] line-clamp-2 sm:truncate">{p.category}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {!p.isLocked && p.withdrawAction && onClaimEcosystem && (
                              <button
                                type="button"
                                onClick={() => onClaimEcosystem("evm", res.address)}
                                className="h-6 px-2.5 rounded-md bg-action hover:bg-action-hover text-slate-950 text-[11px] font-semibold transition cursor-pointer"
                              >
                                Withdraw →
                              </button>
                            )}
                            {p.siteUrl ? (
                              <a
                                href={p.siteUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="font-mono text-emerald-400 hover:underline inline-flex items-center gap-1 tabular-nums shrink-0"
                              >
                                <span>{fmtUsd(p.usdValue)}</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </a>
                            ) : (
                              <span className="font-mono text-emerald-400 tabular-nums shrink-0">
                                {fmtUsd(p.usdValue)}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {res.holdings.length === 0 && (!res.protocols || res.protocols.length === 0) ? (
                  <div className="p-6 text-xs text-slate-300/75 font-mono">
                    No balances above $0.01.
                  </div>
                ) : res.holdings.length > 0 ? (
                  (() => {
                    const hasHiddenContent =
                      (res.hiddenPositions?.length || 0) > 0 ||
                      (res.protocols?.length || 0) > 0 ||
                      (res.hyperliquid?.totalUsd || 0) > 0 ||
                      (res.nftOffers?.length || 0) > 0;
                    const isExpanded = expandedEvmTokens[res.address] ?? !hasHiddenContent;
                    const walletTokensUsd = res.holdings.reduce((s, h) => s + h.usdValue, 0);
                    return (
                      <div>
                        <div className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs bg-white/[0.015]">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedEvmTokens((prev) => ({
                                ...prev,
                                [res.address]: !isExpanded,
                              }))
                            }
                            className="inline-flex items-center gap-2 text-slate-200 hover:text-white font-mono text-[11px] transition cursor-pointer"
                          >
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform ${
                                isExpanded ? "rotate-180" : ""
                              }`}
                            />
                            <span>
                              Wallet tokens ({res.holdings.length}) · {fmtUsd(walletTokensUsd)}
                            </span>
                            <span className="text-slate-400">
                              {isExpanded ? "Hide" : "Expand"}
                            </span>
                          </button>
                          {onEmptyWallet && walletTokensUsd >= 0.2 && (
                            <button
                              type="button"
                              onClick={() => onEmptyWallet("evm", res.address)}
                              className="text-[11px] font-mono text-slate-200 hover:text-white transition cursor-pointer"
                            >
                              Consolidate →
                            </button>
                          )}
                        </div>
                        {isExpanded && (
                          <div className="overflow-x-auto max-h-80 overflow-y-auto border-t border-white/[0.05]">
                            <table className="w-full text-left text-xs">
                              <thead className="sticky top-0 bg-panel border-b border-white/[0.08] text-slate-300/75">
                                <tr>
                                  <th className="py-2.5 px-5 font-medium">Chain</th>
                                  <th className="py-2.5 px-4 font-medium">Asset</th>
                                  <th className="py-2.5 px-4 font-medium text-right">Balance</th>
                                  <th className="py-2.5 px-4 font-medium text-right">Value</th>
                                  <th className="py-2.5 px-5 font-medium text-right">Explorer</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/[0.06]">
                                {res.holdings.map((h, idx) => (
                                  <tr
                                    key={`${h.chainKey}:${h.tokenAddress || "native"}:${idx}`}
                                    className="hover:bg-white/[0.03] transition"
                                  >
                                    <td className="py-2.5 px-5 text-slate-100">{h.chainName}</td>
                                    <td className="py-2.5 px-4 font-mono text-slate-50">
                                      <span>{h.symbol}</span>
                                      {h.isUnverified && (
                                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] text-amber-300">
                                          Unverified
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono text-slate-200 tabular-nums">
                                      {fmtBal(h.balance)}
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono text-emerald-400 tabular-nums">
                                      {fmtUsd(h.usdValue)}
                                    </td>
                                    <td className="py-2.5 px-5 text-right font-mono text-[11px] text-slate-300/80">
                                      <a
                                        href={h.explorerAddr}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="hover:text-white inline-flex items-center gap-1"
                                      >
                                        <span>Explorer</span>
                                        <ArrowUpRight className="w-3 h-3" />
                                      </a>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })()
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {/* === 3. SOLANA === */}
      {showSol && (
        <div id="section-solana" className="space-y-4">
          {summary.solana.map((res) => {
            return (
              <div
                key={res.address}
                className="rounded-xl bg-panel border border-white/[0.12] overflow-hidden"
              >
                <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-xs font-medium text-white">Solana</span>
                    <AddressTag
                      address={res.address}
                      explorerUrl={`https://solscan.io/account/${res.address}`}
                      head={6}
                      tail={6}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                    <span className="text-slate-300/80">
                      Wallet: {res.solBalance.toFixed(4)} SOL ({fmtUsd(res.solUsdValue)})
                    </span>
                    <span className="text-emerald-400">
                      +{res.reclaimableRentSol.toFixed(4)} SOL rent ({fmtUsd(res.reclaimableRentUsd)})
                    </span>
                    {onClaimEcosystem && res.reclaimableRentSol > 0 && (
                      <button
                        type="button"
                        onClick={() => onClaimEcosystem("solana", res.address)}
                        className="h-7 px-2.5 rounded-md bg-action hover:bg-action-hover text-slate-950 text-[11px] font-sans font-semibold cursor-pointer transition"
                      >
                        Reclaim Rent →
                      </button>
                    )}
                    {onEmptyWallet && res.liquidTokenCount > 0 && (
                      <button
                        type="button"
                        onClick={() => onEmptyWallet("solana", res.address)}
                        className="h-7 px-2.5 rounded-md bg-white/[0.08] hover:bg-white/[0.16] text-slate-50 text-[11px] font-sans font-medium cursor-pointer transition"
                      >
                        Consolidate →
                      </button>
                    )}
                  </div>
                </div>

                {/* Staking / Protocol Locks List (with 1-click Withdraw / Unstake + wallet picker!) */}
                {(res.jupLock || res.protocolPositions.length > 0) && (
                  <div className="divide-y divide-white/[0.06] border-b border-white/[0.08] bg-white/[0.02]">
                    {res.jupLock && (
                      <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-white font-medium">Jupiter JUP Escrow</span>
                          {res.jupLock.isClaimableNow ? (
                            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              Unlocked
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] text-amber-300">
                              {res.jupLock.unlockIso
                                ? `Locked until ${res.jupLock.unlockIso.slice(0, 10)}`
                                : "Staked / Locked"}
                            </span>
                          )}
                          <span className="font-mono text-slate-200">
                            {res.jupLock.stakedJup.toFixed(2)} JUP
                          </span>
                        </div>
                        <a
                          href="https://vote.jup.ag"
                          target="_blank"
                          rel="noreferrer"
                          className="h-7 px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.14] font-mono text-[11px] text-emerald-400 inline-flex items-center gap-1 transition"
                        >
                          <span>{fmtUsd(res.jupLock.usdValue)} · Manage</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                    {res.protocolPositions.map((pos) => {
                      const stakeKey = pos.stakeAction?.stakePubkey;
                      const st = stakeKey ? stakeTxMap[stakeKey] : undefined;
                      const pickerOpen = Boolean(stakeKey && stakePickerKey === stakeKey);
                      return (
                        <div
                          key={`${pos.protocol}:${pos.pdaAddress}`}
                          className="px-5 py-3 space-y-2 text-xs"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div className="flex-1 min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-white font-medium shrink-0">
                                  {pos.protocol}
                                </span>
                                {pos.stakeAction?.kind === "withdraw" ? (
                                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400 shrink-0">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                                    Withdrawable
                                  </span>
                                ) : pos.stakeAction?.kind === "deactivate" ? (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] text-amber-300 shrink-0">
                                    Delegated
                                  </span>
                                ) : null}
                                <span className="font-mono text-[11px] text-slate-300/85 line-clamp-2 sm:truncate">
                                  {pos.details}
                                </span>
                              </div>
                              {st?.error && (
                                <div className="font-mono text-[11px] text-rose-400">
                                  {st.error}
                                </div>
                              )}
                              {st?.sig && (
                                <a
                                  href={`https://solscan.io/tx/${st.sig}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="font-mono text-[11px] text-emerald-400 underline inline-flex items-center gap-1"
                                >
                                  <span>Confirmed on Solscan ({shortAddr(st.sig, 6, 4)})</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono text-emerald-400 tabular-nums">
                                {fmtUsd(pos.totalUsd)}
                              </span>
                              {pos.stakeAction ? (
                                <button
                                  type="button"
                                  disabled={st?.loading || Boolean(st?.sig)}
                                  onClick={() => handleInlineSolStake(res.address, pos.stakeAction!)}
                                  className={`h-7 px-3 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-45 ${
                                    pos.stakeAction.kind === "withdraw"
                                      ? "bg-action hover:bg-action-hover text-slate-950"
                                      : "bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/40 text-amber-200"
                                  }`}
                                >
                                  {st?.loading && <Loader2 className="w-3 h-3 animate-spin" />}
                                  <span>
                                    {st?.sig
                                      ? "Done"
                                      : st?.loading
                                        ? "Signing…"
                                        : pos.stakeAction.buttonLabel}
                                  </span>
                                </button>
                              ) : (
                                <a
                                  href={pos.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="h-7 px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.14] font-mono text-[11px] text-slate-100 inline-flex items-center gap-1 transition"
                                >
                                  <span>Open</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </div>

                          {/* Explicit Solana wallet selector when multiple extensions are installed */}
                          {pickerOpen && pos.stakeAction && solWallets.length > 1 && (
                            <div className="rounded-lg bg-canvas border border-white/[0.1] px-3 py-2 flex flex-wrap items-center gap-2 text-[11px] font-mono">
                              <span className="text-slate-300">Select wallet to sign:</span>
                              {solWallets.map((w) => (
                                <button
                                  key={w.id}
                                  type="button"
                                  onClick={() =>
                                    executeSolStakeWithWallet(res.address, pos.stakeAction!, w)
                                  }
                                  className="h-7 px-2.5 rounded-md bg-action hover:bg-action-hover text-slate-950 font-sans font-semibold text-[11px] cursor-pointer"
                                >
                                  {w.name}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setStakePickerKey(null)}
                                className="text-slate-400 hover:text-white ml-auto cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Collapsible Token Accounts */}
                {(() => {
                  const isSolExpanded =
                    expandedSolAccounts[res.address] ?? res.emptyAtaCount > 0;
                  const effectiveFilter =
                    solFilter === "empty_ata" && res.emptyAtaCount === 0 ? "all" : solFilter;
                  const activeList =
                    effectiveFilter === "all"
                      ? res.accounts
                      : res.accounts.filter((a) => a.category === effectiveFilter);
                  return (
                    <div>
                      <div className="px-5 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <button
                          type="button"
                          aria-expanded={isSolExpanded}
                          onClick={() =>
                            setExpandedSolAccounts((prev) => ({
                              ...prev,
                              [res.address]: !isSolExpanded,
                            }))
                          }
                          className="inline-flex items-center gap-2 font-mono text-slate-200 hover:text-white cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform ${
                              isSolExpanded ? "rotate-180" : ""
                            }`}
                          />
                          <span>
                            Token accounts ({res.accounts.length}) · {res.emptyAtaCount} empty
                          </span>
                        </button>
                        {isSolExpanded && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {[
                              { id: "empty_ata" as const, label: `Empty (${res.emptyAtaCount})` },
                              { id: "dust_burnable" as const, label: `Dust (${res.burnableDustCount})` },
                              ...((res.unpricedTokenCount || 0) > 0
                                ? [
                                    {
                                      id: "unpriced_token" as const,
                                      label: `Unpriced (${res.unpricedTokenCount})`,
                                    },
                                  ]
                                : []),
                              { id: "liquid_token" as const, label: `Liquid (${res.liquidTokenCount})` },
                              { id: "nft_protected" as const, label: `NFTs (${res.protectedNftCount})` },
                              { id: "all" as const, label: `All (${res.accounts.length})` },
                            ].map((f) => (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => setSolFilter(f.id)}
                                className={`px-2 py-0.5 rounded font-mono transition cursor-pointer ${
                                  effectiveFilter === f.id
                                    ? "bg-raised text-white"
                                    : "text-slate-300/75 hover:text-white"
                                }`}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {isSolExpanded &&
                        (activeList.length === 0 ? (
                          <div className="p-6 text-xs text-slate-300/75 font-mono">
                            No token accounts in this category.
                          </div>
                        ) : (
                          <div className="overflow-x-auto max-h-72 overflow-y-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="sticky top-0 bg-panel border-b border-white/[0.08] text-slate-300/75">
                                <tr>
                                  <th className="py-2.5 px-5 font-medium">Token</th>
                                  <th className="py-2.5 px-4 font-medium">Type</th>
                                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                                  <th className="py-2.5 px-4 font-medium text-right">Token USD</th>
                                  <th className="py-2.5 px-5 font-medium text-right">Rent</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/[0.06]">
                                {activeList.slice(0, 120).map((acc) => (
                                  <tr key={acc.pubkey} className="hover:bg-white/[0.03] transition">
                                    <td className="py-2.5 px-5 font-mono text-slate-100">
                                      <a
                                        href={`https://solscan.io/token/${acc.mint}`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="hover:text-white"
                                      >
                                        {acc.symbol}
                                      </a>
                                    </td>
                                    <td className="py-2.5 px-4 font-mono text-[11px]">
                                      {acc.category === "empty_ata" && (
                                        <span className="text-emerald-400">Empty ATA</span>
                                      )}
                                      {acc.category === "dust_burnable" && (
                                        <span className="text-amber-400">Burnable dust</span>
                                      )}
                                      {acc.category === "unpriced_token" && (
                                        <span className="text-sky-300">Unpriced · verify</span>
                                      )}
                                      {acc.category === "liquid_token" && (
                                        <span className="text-slate-200">Liquid</span>
                                      )}
                                      {acc.category === "nft_protected" && (
                                        <span className="text-slate-300/75">NFT locked</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono text-slate-200 tabular-nums">
                                      {acc.uiAmount === 0
                                        ? "0"
                                        : acc.uiAmount < 0.001
                                          ? acc.uiAmount.toExponential(2)
                                          : acc.uiAmount.toLocaleString("en-US", {
                                              maximumFractionDigits: 4,
                                            })}
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-mono text-slate-200 tabular-nums">
                                      {acc.tokenUsdValue > 0 ? fmtUsd(acc.tokenUsdValue) : "—"}
                                    </td>
                                    <td className="py-2.5 px-5 text-right font-mono text-emerald-400 tabular-nums">
                                      +{acc.rentSol.toFixed(5)} SOL
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))}
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}

      {/* === 4. STARKNET === */}
      {showSn && (
        <div id="section-starknet" className="space-y-4">
          {summary.starknet.map((res) => (
            <div key={res.address} className="dz-surface rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-white font-medium">Starknet</span>
                  <AddressTag
                    address={res.address}
                    explorerUrl={`https://voyager.online/contract/${res.address}`}
                    head={8}
                    tail={6}
                  />
                  {res.needsPaymaster && (
                    <span className="font-mono text-emerald-400">Gasless ready</span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-white font-medium">{fmtUsd(res.totalUsd)}</span>
                  {onEmptyWallet && res.totalUsd > 0.1 && (
                    <button
                      type="button"
                      onClick={() => onEmptyWallet("starknet", res.address)}
                      className="h-7 px-2.5 rounded-md bg-white/[0.08] hover:bg-white/[0.16] text-slate-50 text-[11px] font-sans font-medium cursor-pointer transition"
                    >
                      Consolidate →
                    </button>
                  )}
                </div>
              </div>
              {res.lpPositions.map((lp) => (
                <div
                  key={lp.pairAddress}
                  className="text-xs font-mono text-slate-200 flex justify-between pt-2 border-t border-white/[0.06]"
                >
                  <span>{lp.name}</span>
                  <span className="text-emerald-400">{fmtUsd(lp.usdValue)}</span>
                </div>
              ))}
              {res.defiPositions &&
                res.defiPositions.map((d) => (
                  <div
                    key={`${d.protocol}:${d.symbol}`}
                    className="text-xs font-mono text-slate-200 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]"
                  >
                    <div>
                      <span className="text-white font-sans font-medium">{d.protocol}</span>
                      <span className="ml-2.5 text-slate-300">{d.details}</span>
                    </div>
                    <a
                      href={d.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-emerald-400 hover:underline inline-flex items-center gap-1"
                    >
                      <span>{d.usdValue > 0 ? fmtUsd(d.usdValue) : "Open"}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                  </div>
                ))}
              {res.tokens.length > 0 && (
                <div className="flex flex-wrap gap-4 pt-2 border-t border-white/[0.06] text-xs font-mono">
                  {res.tokens.map((t) => (
                    <span key={t.address} className="text-slate-200">
                      {t.balance.toFixed(4)} {t.symbol}{" "}
                      <span className="text-slate-300/75">({fmtUsd(t.usdValue)})</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* === 5. BITCOIN === */}
      {showBtc && (
        <div id="section-bitcoin" className="space-y-4">
          {summary.bitcoin.map((b) => (
            <div
              key={b.address}
              className="rounded-xl bg-panel border border-white/[0.12] p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="text-white font-medium">Bitcoin ({b.addressType})</span>
                  <AddressTag
                    address={b.address}
                    explorerUrl={`https://mempool.space/address/${b.address}`}
                    head={8}
                    tail={6}
                  />
                </div>
                <div className="text-xs font-mono text-slate-300/80">
                  {b.utxoSource === "unavailable"
                    ? "Output count and dust classification unavailable"
                    : `${b.totalUtxos} UTXOs · ${b.protectedUtxoCount} small outputs held for review (${b.protectedOrdinalsSats.toLocaleString()} sats)`}
                  {b.txCount > 0 && ` · ${b.txCount.toLocaleString()} txs`}
                </div>
                {(b.inscriptionsCount > 0 ||
                  (b.runes && b.runes.length > 0) ||
                  b.fractalBtc > 0) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] font-mono">
                    {b.inscriptionsCount > 0 && (
                      <a
                        href={`https://unisat.io/address/${b.address}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-amber-300/90 hover:underline inline-flex items-center gap-0.5"
                      >
                        <span>{b.inscriptionsCount} Ordinals inscriptions</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </a>
                    )}
                    {b.runes && b.runes.length > 0 && (
                      <span className="text-slate-200">
                        Runes:{" "}
                        {b.runes
                          .slice(0, 3)
                          .map((r) => `${r.amount} ${r.name}`)
                          .join(", ")}
                      </span>
                    )}
                    {b.fractalBtc > 0 && (
                      <a
                        href={`https://fractal.unisat.io/address/${b.address}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-emerald-400 hover:underline inline-flex items-center gap-0.5"
                      >
                        <span>Fractal: {b.fractalBtc.toFixed(4)} FB</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>
              <div className="text-right font-mono">
                <div className="text-sm text-white font-medium tabular-nums">
                  {b.utxoSource === "unavailable"
                    ? b.confirmedSats != null
                      ? `${(b.confirmedSats / 1e8).toFixed(8)} BTC confirmed`
                      : "Balance unknown"
                    : `${b.spendableBtc.toFixed(8)} BTC`}
                </div>
                <div className="text-xs text-emerald-400 tabular-nums">
                  {b.utxoSource === "unavailable"
                    ? "Spendable amount unverified"
                    : fmtUsd(b.spendableUsd)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* === 6. SUI / APTOS / COSMOS === */}
      {showAlt && (
        <div id="section-alt" className="space-y-3">
          {summary.sui.map((s) => (
            <div
              key={`sui-${s.address}`}
              className="rounded-xl bg-panel border border-white/[0.12] px-5 py-4 space-y-2.5 text-xs font-mono"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-white font-sans font-medium">Sui</span>
                  <AddressTag
                    address={s.address}
                    explorerUrl={`https://suivision.xyz/account/${s.address}`}
                    head={8}
                    tail={6}
                  />
                  <span className="text-slate-300/80">
                    {s.suiBalance.toFixed(4)} SUI · staked {s.stakedSui.toFixed(4)}
                    {(s.kioskProfitsSui || 0) > 0.0001
                      ? ` · Kiosk profits +${(s.kioskProfitsSui || 0).toFixed(4)} SUI`
                      : ""}
                  </span>
                </div>
                <span className="text-emerald-400 tabular-nums">{fmtUsd(s.totalUsd)}</span>
              </div>
              <MoveBalances tokens={s.tokens} />
              {s.protocolObjects && s.protocolObjects.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.06] text-[10px]">
                  <span className="text-amber-300">DeFi / Protocol Objects:</span>
                  {s.protocolObjects.slice(0, 8).map((o) => (
                    <span
                      key={o.type}
                      className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.1] text-slate-200"
                    >
                      {o.type} ×{o.count}
                    </span>
                  ))}
                  <a
                    href={`https://suivision.xyz/account/${s.address}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-300 hover:underline inline-flex items-center gap-0.5 ml-1"
                  >
                    SuiVision <ArrowUpRight className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>
          ))}

          {summary.aptos.map((a) => (
            <div
              key={`apt-${a.address}`}
              className="rounded-xl bg-panel border border-white/[0.12] px-5 py-4 space-y-2.5 text-xs font-mono"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-white font-sans font-medium">Aptos</span>
                  <AddressTag
                    address={a.address}
                    explorerUrl={`https://explorer.aptoslabs.com/account/${a.address}?network=mainnet`}
                    head={8}
                    tail={6}
                  />
                  <span className="text-slate-300/80">{a.aptBalance.toFixed(4)} APT</span>
                </div>
                <span className="text-emerald-400 tabular-nums">{fmtUsd(a.totalUsd)}</span>
              </div>
              <MoveBalances tokens={a.tokens} />
              {a.protocolResources && a.protocolResources.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.06] text-[10px]">
                  <span className="text-amber-300">Protocol Resources:</span>
                  {a.protocolResources.slice(0, 8).map((r) => (
                    <span
                      key={r}
                      className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-400/25 text-slate-100"
                    >
                      {r}
                    </span>
                  ))}
                  <a
                    href={`https://explorer.aptoslabs.com/account/${a.address}?network=mainnet`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-amber-300 hover:text-amber-200 hover:underline inline-flex items-center gap-0.5 ml-1"
                  >
                    Explorer <ArrowUpRight className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>
          ))}

          {summary.cosmos.map((c) => {
            const slug = COSMOS_MINTSCAN_SLUG[c.chainKey] || c.chainKey;
            return (
              <div
                key={`cos-${c.address}`}
                className="rounded-xl bg-panel border border-white/[0.12] px-5 py-4 space-y-2.5 text-xs font-mono"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-white font-sans font-medium">{c.chainName}</span>
                    <AddressTag
                      address={c.address}
                      explorerUrl={`https://www.mintscan.io/${slug}/address/${c.address}`}
                      head={10}
                      tail={6}
                    />
                    <span className="text-slate-300/80">
                      liquid {c.liquidAmount.toFixed(3)} · staked {c.stakedAmount.toFixed(3)} ·
                      rewards +{c.unclaimedRewardsAmount.toFixed(3)} {c.symbol}
                    </span>
                  </div>
                  <span className="text-emerald-400 tabular-nums">{fmtUsd(c.totalUsd)}</span>
                </div>
                {!!c.otherBalances?.length && (
                  <details className="w-full border-t border-white/[0.08] pt-2.5">
                    <summary className="cursor-pointer font-sans font-medium text-slate-200 hover:text-white">
                      Other IBC / native tokens ({c.otherBalances.length}){" "}
                      <span className="text-slate-400 font-normal">· unpriced</span>
                    </summary>
                    <div className="mt-2 divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-canvas overflow-hidden">
                      {c.otherBalances.map(({ denom, amount }) => (
                        <div
                          key={denom}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono"
                        >
                          <span className="text-slate-300 break-all line-clamp-2 sm:truncate max-w-full" title={denom}>
                            {denom}
                          </span>
                          <span className="text-slate-100 tabular-nums shrink-0">
                            {amount} base units
                          </span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      )}

      {modalElement}
    </div>
  );
}

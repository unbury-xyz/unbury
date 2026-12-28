"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from "lucide-react";
import { shortAddr } from "@/lib/address";
import type {
  AiDetectiveReport,
  RecoveryActionItem,
  RecoveryActionPriority,
} from "@/lib/types";

interface RecoveryAdvisorCardProps {
  report: AiDetectiveReport;
  walletAddresses?: string[];
  isProActive: boolean;
  paymentAvailable?: boolean;
  onOpenProModal: () => void;
  onOpenRpcModal?: () => void;
  onAction?: (item: RecoveryActionItem) => void;
}

const CHECKLIST_STORAGE_PREFIX = "unbury_offwallet_checklist_v2";

function computeChecklistStorageKey(walletAddresses?: string[]): string {
  const normalized = Array.from(
    new Set((walletAddresses || []).map((a) => a.trim().toLowerCase()).filter(Boolean)),
  ).sort();
  if (normalized.length === 0) return `${CHECKLIST_STORAGE_PREFIX}:default`;
  let h = 0x811c9dc5;
  const joined = normalized.join("|");
  for (let i = 0; i < joined.length; i++) {
    h ^= joined.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const prefix = normalized[0].replace(/[^a-z0-9]/g, "").slice(0, 12);
  return `${CHECKLIST_STORAGE_PREFIX}:${prefix}_${(h >>> 0).toString(16)}`;
}

const OFFWALLET_SPOTS = [
  {
    id: "tg_bots",
    title: "Telegram Trading Bots",
    desc: "Trojan, BONKbot, Photon, BullX, Axiom, Maestro — copy your public bot address and paste above.",
  },
  {
    id: "extra_derivations",
    title: "Extra Accounts & Multi-Chain Derivations",
    desc: "MetaMask Account #2/#3, Phantom EVM/BTC/Sui addresses, Unisat Taproot vs SegWit vs Fractal, Keplr/Leap.",
  },
  {
    id: "minor_l2_cex",
    title: "Minor L2s & CEX Sub-Accounts",
    desc: "Taiko, Arbitrum Nova, opBNB, Merlin, Core, Hyperliquid Spot, and OKX / Bybit / Binance Funding & Earn dust.",
  },
  {
    id: "old_extensions",
    title: "Old Browser Extensions & Hardware Paths",
    desc: "Rabby Safe wallets, Argent X / Braavos (Starknet), Martian / Petra (Aptos/Sui), old Ledger legacy paths.",
  },
] as const;

function fmtUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  return n >= 1000
    ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `$${n.toFixed(2)}`;
}

const PRIORITY_STYLE: Record<
  RecoveryActionPriority,
  { label: string; badge: string; dot: string }
> = {
  warning: {
    label: "Urgent",
    badge: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    dot: "bg-rose-400",
  },
  claim_now: {
    label: "Claim Now",
    badge: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
    dot: "bg-emerald-400",
  },
  investigate: {
    label: "Inspect",
    badge: "border-sky-400/35 bg-sky-400/15 text-sky-300",
    dot: "bg-sky-400",
  },
  locked: {
    label: "Locked",
    badge: "border-amber-500/35 bg-amber-500/15 text-amber-300",
    dot: "bg-amber-400",
  },
  dust_skip: {
    label: "Low Value",
    badge: "border-slate-500/30 bg-slate-500/10 text-indigo-100/82",
    dot: "bg-slate-400",
  },
};

const RISK_STYLE = {
  legit_protocol: {
    label: "Legit Protocol",
    cls: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
  },
  likely_scam: {
    label: "Likely Scam",
    cls: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  },
  dust_or_router: {
    label: "Router / Dust",
    cls: "border-slate-600/40 bg-slate-500/10 text-indigo-100/82",
  },
  needs_check: {
    label: "Needs Check",
    cls: "border-amber-500/35 bg-amber-500/15 text-amber-300",
  },
} as const;

/** Safe fallback internal action for cached/legacy deterministic items without explicit internalAction */
function resolveInternalAction(
  item: RecoveryActionItem,
): RecoveryActionItem["internalAction"] | undefined {
  if (item.internalAction) return item.internalAction;
  if (item.id === "sol-rent-batch" || item.id.startsWith("sol-stake-wd-")) {
    return { kind: "claim", eco: "solana" };
  }
  if (item.id.startsWith("sol-stake-deact-")) {
    return { kind: "scroll", targetId: "section-solana" };
  }
  if (item.id === "nft-live-bids") {
    return { kind: "nfts" };
  }
  if (item.id.startsWith("nonce-")) {
    const match = item.id.match(/^nonce-(0x[a-fA-F0-9]{40})-/);
    return { kind: "claim", eco: "evm", address: match?.[1] };
  }
  if (item.priority === "claim_now" && item.id.startsWith("hidden-")) {
    const match = item.id.match(/^hidden-(0x[a-fA-F0-9]{40})-/);
    return { kind: "claim", eco: "evm", address: match?.[1] };
  }
  if (item.priority === "claim_now" && item.id.startsWith("drop-")) {
    const match = item.id.match(/^drop-(0x[a-fA-F0-9]{40}):/);
    if (match?.[1]) return { kind: "claim", eco: "evm", address: match[1] };
  }
  return undefined;
}

export function RecoveryAdvisorCard({
  report,
  walletAddresses,
  isProActive,
  paymentAvailable = false,
  onOpenProModal,
  onOpenRpcModal,
  onAction,
}: RecoveryAdvisorCardProps) {
  const [showAllActions, setShowAllActions] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const storageKey = useMemo(
    () => computeChecklistStorageKey(walletAddresses),
    [walletAddresses],
  );

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      setChecked(saved ? (JSON.parse(saved) as Record<string, boolean>) : {});
    } catch {
      setChecked({});
    }
  }, [storageKey]);

  const toggleSpot = (id: string) => {
    setChecked((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const isIncomplete = report.verdict === "incomplete";
  const visibleActions = showAllActions
    ? report.priorityActions
    : report.priorityActions.slice(0, 5);
  const checkedCount = OFFWALLET_SPOTS.filter((s) => checked[s.id]).length;

  return (
    <div className="space-y-3">
      {/* === 1. SMART RECOVERY PLAN / DEEPSEEK AI DETECTIVE === */}
      <div
        className={`relative dz-surface rounded-2xl overflow-hidden ${
          isIncomplete ? "border-amber-400/35" : ""
        }`}
      >
        <div
          className={`px-5 py-4 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3 ${
            isIncomplete ? "bg-amber-500/[0.06]" : "bg-white/[0.025]"
          }`}
        >
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {report.mode === "deepseek_ai" ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-sky-400/40 bg-sky-400/15 text-[10px] font-mono uppercase tracking-wider text-sky-300">
                  <Bot className="w-3 h-3" />
                  <span>AI On-Chain Detective · DeepSeek</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 text-[10px] font-mono uppercase tracking-wider text-emerald-300">
                  <Zap className="w-3 h-3" />
                  <span>Smart Recovery Plan</span>
                </span>
              )}
              {isIncomplete && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-amber-400/40 bg-amber-500/15 text-[10px] font-mono uppercase tracking-wider text-amber-200">
                  <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>Incomplete scan — retry affected sources</span>
                </span>
              )}
              {report.priorityActions.length > 0 && (
                <span className="font-mono text-[11px] text-slate-300/80">
                  {report.priorityActions.length}{" "}
                  {report.priorityActions.length === 1 ? "step" : "steps"} prioritized
                </span>
              )}
            </div>
            <p className="text-sm font-medium text-slate-100">{report.headline}</p>
            {report.aiNote && <p className="text-xs text-sky-200">{report.aiNote}</p>}
          </div>

          {report.mode !== "deepseek_ai" && !isProActive && (
            <button
              type="button"
              onClick={paymentAvailable ? onOpenProModal : onOpenRpcModal || onOpenProModal}
              className="h-8 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
            >
              {paymentAvailable ? (
                <>
                  <Sparkles className="w-3.5 h-3.5 text-action" />
                  <span>Deep Research · $3</span>
                </>
              ) : (
                <>
                  <SlidersHorizontal className="w-3.5 h-3.5 text-action" />
                  <span>Deep Research · Own RPC</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Prioritized Action Steps (full-width on mobile, crisp row on sm+) */}
        {visibleActions.length > 0 && (
          <div className="divide-y divide-white/[0.05]">
            {visibleActions.map((item) => {
              const st = PRIORITY_STYLE[item.priority];
              const internalAction = resolveInternalAction(item);
              const useInternal = Boolean(internalAction && onAction);
              const highlightCta =
                item.priority === "claim_now" || item.priority === "warning";

              return (
                <div
                  key={item.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-white/[0.02] transition"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-mono uppercase tracking-wide ${st.badge}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                        {st.label}
                      </span>
                      <span className="font-mono text-[10px] text-slate-300/75 uppercase">
                        {item.ecosystem}
                      </span>
                      <span className="text-xs font-medium text-white">{item.title}</span>
                    </div>
                    <p className="text-xs text-slate-300/80 leading-relaxed">{item.guidance}</p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    {item.usdValue >= 0.05 && (
                      <span className="font-mono text-xs font-semibold tabular-nums text-emerald-300">
                        {fmtUsd(item.usdValue)}
                      </span>
                    )}
                    {useInternal ? (
                      <button
                        type="button"
                        onClick={() => onAction?.({ ...item, internalAction })}
                        className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                          highlightCta
                            ? "bg-action hover:bg-action-hover text-slate-950"
                            : "border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.12] text-slate-100"
                        }`}
                      >
                        <span>{item.ctaLabel || "Open"}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    ) : item.url ? (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="h-8 px-3 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.1] text-xs text-slate-100 inline-flex items-center gap-1 transition"
                      >
                        <span>{item.ctaLabel || "Open"}</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </a>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {report.priorityActions.length > 5 && (
          <div className="px-5 py-2.5 border-t border-white/[0.05] bg-white/[0.015]">
            <button
              type="button"
              aria-expanded={showAllActions}
              onClick={() => setShowAllActions((v) => !v)}
              className="text-xs font-mono text-sky-300 hover:text-sky-200 inline-flex items-center gap-1 cursor-pointer"
            >
              {showAllActions ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Show top 5 steps</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>Show all {report.priorityActions.length} steps</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* AI Contract Triage (Genesis-2026 Unknown Contracts) */}
        {report.contractVerdicts.length > 0 && (
          <div className="border-t border-white/[0.08] bg-canvas/80 px-5 py-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-sky-200">
                <Bot className="w-3.5 h-3.5 text-sky-400" />
                <span>Historical contracts ({report.contractVerdicts.length})</span>
              </div>
              <span className="font-mono text-[11px] text-slate-300/75">
                {report.mode === "deepseek_ai"
                  ? `Analyzed by ${report.model || "DeepSeek"}`
                  : "On-chain Sourcify & balanceOf check"}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {report.contractVerdicts.map((v) => {
                const risk = RISK_STYLE[v.risk] || RISK_STYLE.needs_check;
                return (
                  <div
                    key={`${v.chain}-${v.address}`}
                    className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-xs font-medium text-white truncate block">
                          {v.protocolName}
                        </span>
                        <span className="font-mono text-[11px] text-slate-300/75">
                          {v.chain} · {shortAddr(v.address, 6, 5)}
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-mono shrink-0 ${risk.cls}`}
                      >
                        {risk.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300/85 leading-snug">{v.summary}</p>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-xs text-sky-300/90">{v.action}</span>
                      {v.explorerUrl && (
                        <a
                          href={v.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-mono text-slate-200 hover:text-white inline-flex items-center gap-0.5 shrink-0"
                        >
                          <span>Explorer</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Scam / Gas-Trap Warnings */}
        {report.scamWarnings.length > 0 && (
          <div className="border-t border-rose-500/20 bg-rose-500/[0.06] px-5 py-3 space-y-1">
            {report.scamWarnings.map((w, idx) => (
              <div key={idx} className="flex items-start gap-2 text-xs text-rose-200/90">
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* === 2. COLLAPSIBLE OFF-WALLET CHECKLIST (TG BOTS / EXTRA ACCOUNTS) === */}
      <div className="dz-surface rounded-xl overflow-hidden">
        <button
          type="button"
          aria-expanded={checklistOpen}
          onClick={() => setChecklistOpen((v) => !v)}
          className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition cursor-pointer"
        >
          <div className="flex items-center gap-2.5 text-xs">
            <Compass className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="font-medium text-slate-100">
              Where else could forgotten funds hide?
            </span>
            <span className="hidden sm:inline text-slate-300/75">
              TG trading bots, extra accounts, CEX dust
            </span>
          </div>
          <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11px] text-slate-300">
            <span>
              {checkedCount}/{OFFWALLET_SPOTS.length} checked
            </span>
            {checklistOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </div>
        </button>

        {checklistOpen && (
          <div className="border-t border-white/[0.06] p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {OFFWALLET_SPOTS.map((spot) => {
              const done = Boolean(checked[spot.id]);
              return (
                <button
                  key={spot.id}
                  type="button"
                  role="checkbox"
                  aria-checked={done}
                  onClick={() => toggleSpot(spot.id)}
                  className={`text-left rounded-xl border p-3 transition flex items-start gap-3 cursor-pointer ${
                    done
                      ? "border-emerald-500/35 bg-emerald-500/[0.07]"
                      : "border-white/[0.07] bg-white/[0.02] hover:border-sky-400/30"
                  }`}
                >
                  <span
                    className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition ${
                      done
                        ? "border-emerald-400 bg-emerald-400 text-slate-950"
                        : "border-slate-500 bg-transparent"
                    }`}
                  >
                    {done && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                  <div className="space-y-0.5">
                    <div
                      className={`text-xs font-medium ${
                        done ? "text-emerald-200 line-through opacity-80" : "text-slate-100"
                      }`}
                    >
                      {spot.title}
                    </div>
                    <p className="text-xs text-slate-300/80 leading-snug">{spot.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

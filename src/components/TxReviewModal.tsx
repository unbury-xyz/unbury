"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogViewport,
} from "@ui-sdk/react/dialog";
import { AlertTriangle, ArrowUpRight, Check, Copy, ShieldCheck, X } from "lucide-react";
import { shortAddr } from "@/lib/address";
import type { TxConfirmHandler, TxReviewDetails } from "@/lib/types";

interface TxReviewModalProps {
  details: TxReviewDetails | null;
  onDecision: (confirmed: boolean) => void;
}

export function TxReviewModal({ details, onDecision }: TxReviewModalProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setCopiedKey(null);
  }, [details]);

  const copyValue = async (key: string, text?: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const isUnlimitedApproval = Boolean(
    details?.approvalScope &&
      /unlimited|infinite|max|all|collection-wide|setApprovalForAll/i.test(details.approvalScope),
  );

  const networkDisplay = details
    ? details.chainId != null
      ? `${details.chainName} (Chain ID ${details.chainId})`
      : details.chainName
    : "";

  const breakdownRows = details
    ? ([
        details.grossLabel ? { label: "Estimated gross", value: details.grossLabel, accent: false } : null,
        details.gasLabel ? { label: "Est. network gas", value: details.gasLabel, accent: false } : null,
        details.feeLabel ? { label: "Protocol / app fee", value: details.feeLabel, accent: false } : null,
        details.netLabel ? { label: "Net receive", value: details.netLabel, accent: true } : null,
      ].filter(Boolean) as Array<{ label: string; value: string; accent: boolean }>)
    : [];

  return (
    <Dialog
      open={Boolean(details)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onDecision(false);
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
      <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-hidden">
        <DialogContent className="relative w-full max-w-md rounded-2xl bg-panel border border-white/15 shadow-2xl text-slate-100 focus:outline-none overflow-hidden flex flex-col max-h-[calc(100dvh-2rem)]">
          {details && (
            <>
              <div className="px-5 py-4 border-b border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.1] font-mono text-[10px] uppercase tracking-wider text-slate-200">
                      <ShieldCheck className="w-3 h-3 text-action" />
                      <span>
                        {details.chainName}
                        {details.chainId != null ? ` · #${details.chainId}` : ""}
                      </span>
                    </span>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                      Pre-sign review
                    </span>
                  </div>
                  <DialogTitle className="font-display text-base font-semibold text-white leading-snug">
                    {details.title}
                  </DialogTitle>
                  {details.subtitle && (
                    <DialogDescription className="text-xs text-slate-300 leading-relaxed break-words">
                      {details.subtitle}
                    </DialogDescription>
                  )}
                </div>
                <DialogClose
                  className="modal-close-btn text-slate-300 hover:text-white hover:bg-white/[0.08] shrink-0 cursor-pointer"
                  aria-label="Cancel transaction review"
                >
                  <X className="w-4 h-4" />
                </DialogClose>
              </div>

              <div className="p-5 space-y-4 overflow-y-auto overscroll-contain min-h-0 flex-1">
                {!details.subtitle && (
                  <DialogDescription className="sr-only">
                    Inspect signing parameters, contract details, estimated fees, and execution steps before signing in your wallet.
                  </DialogDescription>
                )}

                {/* Explicit Signing Parameters Audit Block */}
                <div className="rounded-xl bg-canvas border border-white/[0.08] divide-y divide-white/[0.06] text-xs">
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      Network / Chain ID
                    </span>
                    <span className="font-mono text-slate-100 text-right break-words">
                      {networkDisplay}
                    </span>
                  </div>

                  {details.assetLabel && (
                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">Asset</span>
                      <span className="font-mono text-slate-100 text-right break-words">
                        {details.assetLabel}
                      </span>
                    </div>
                  )}

                  {details.fromAddress && (
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">From</span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="font-mono text-slate-100 truncate"
                          title={details.fromAddress}
                        >
                          {shortAddr(details.fromAddress, 8, 6)}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyValue("from", details.fromAddress)}
                          aria-label="Copy sender address"
                          title="Copy sender address"
                          className="w-7 h-7 rounded-md bg-white/[0.05] hover:bg-white/[0.12] text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          {copiedKey === "from" ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {details.toAddress && (
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">
                        To / Recipient
                      </span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="font-mono text-slate-100 truncate"
                          title={details.toAddress}
                        >
                          {shortAddr(details.toAddress, 8, 6)}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyValue("to", details.toAddress)}
                          aria-label="Copy recipient address"
                          title="Copy recipient address"
                          className="w-7 h-7 rounded-md bg-white/[0.05] hover:bg-white/[0.12] text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          {copiedKey === "to" ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {details.contractAddress && (
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">
                        Contract / Spender
                      </span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="font-mono text-slate-100 truncate"
                          title={details.contractAddress}
                        >
                          {shortAddr(details.contractAddress, 8, 6)}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyValue("contract", details.contractAddress)}
                          aria-label="Copy contract address"
                          title="Copy contract address"
                          className="w-7 h-7 rounded-md bg-white/[0.05] hover:bg-white/[0.12] text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          {copiedKey === "contract" ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {details.explorerUrl && (
                          <a
                            href={details.explorerUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="View contract on explorer"
                            title="View on explorer"
                            className="w-7 h-7 rounded-md bg-white/[0.05] hover:bg-white/[0.12] text-slate-200 inline-flex items-center justify-center shrink-0"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {details.approvalScope && (
                    <div
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                        isUnlimitedApproval ? "bg-amber-500/[0.1]" : ""
                      }`}
                    >
                      <span
                        className={`text-[11px] font-mono shrink-0 ${
                          isUnlimitedApproval ? "text-amber-200 font-medium" : "text-slate-400"
                        }`}
                      >
                        Approval scope
                      </span>
                      <span
                        className={`font-mono text-right inline-flex items-center gap-1.5 ${
                          isUnlimitedApproval
                            ? "text-amber-200 font-semibold"
                            : "text-emerald-300"
                        }`}
                      >
                        {isUnlimitedApproval && (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        )}
                        <span>{details.approvalScope}</span>
                      </span>
                    </div>
                  )}
                </div>

                {breakdownRows.length > 0 && (
                  <div className="rounded-xl bg-canvas border border-white/[0.08] divide-y divide-white/[0.06]">
                    {breakdownRows.map((row) => (
                      <div
                        key={row.label}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs font-mono ${
                          row.accent ? "bg-emerald-500/[0.05]" : ""
                        }`}
                      >
                        <span className={row.accent ? "text-slate-100 font-medium" : "text-slate-300"}>
                          {row.label}
                        </span>
                        <span
                          className={`tabular-nums text-right ${
                            row.accent ? "text-emerald-400 font-semibold text-[13px]" : "text-slate-100"
                          }`}
                        >
                          {row.value}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {details.steps && details.steps.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Execution steps ({details.steps.length})
                    </div>
                    <ol className="space-y-1.5">
                      {details.steps.map((step, idx) => (
                        <li
                          key={`${idx}-${step}`}
                          className="rounded-lg bg-white/[0.03] border border-white/[0.07] px-3 py-2 flex items-start gap-2.5 text-xs"
                        >
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.08] text-slate-200 shrink-0 mt-0.5 tabular-nums">
                            {idx + 1}/{details.steps!.length}
                          </span>
                          <span className="text-slate-200 leading-snug break-words">{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {details.warning && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-3 flex items-start gap-2.5 text-xs text-amber-200 leading-relaxed"
                  >
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>{details.warning}</span>
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-white/[0.08] bg-canvas flex items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onDecision(false)}
                  className="h-9 px-3.5 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-xs font-medium text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => onDecision(true)}
                  className="h-9 px-4 rounded-lg bg-action hover:bg-action-hover text-slate-950 text-xs font-semibold cursor-pointer"
                >
                  {details.confirmLabel || "Confirm in wallet"}
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </DialogViewport>
    </Dialog>
  );
}

export function useTxReview() {
  const [reviewDetails, setReviewDetails] = useState<TxReviewDetails | null>(null);
  const resolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  useEffect(() => {
    return () => {
      resolverRef.current?.(false);
      resolverRef.current = null;
    };
  }, []);

  const confirmTx: TxConfirmHandler = useCallback((details: TxReviewDetails) => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setReviewDetails(details);
    });
  }, []);

  const handleDecision = useCallback((confirmed: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setReviewDetails(null);
    resolve?.(confirmed);
  }, []);

  const modalElement = <TxReviewModal details={reviewDetails} onDecision={handleDecision} />;

  return { reviewDetails, confirmTx, modalElement };
}

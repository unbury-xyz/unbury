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
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [details]);

  const copyContract = async () => {
    if (!details?.contractAddress) return;
    try {
      await navigator.clipboard.writeText(details.contractAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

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
      <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
        <DialogContent className="relative w-full max-w-md rounded-2xl bg-panel border border-white/15 shadow-2xl text-slate-100 focus:outline-none overflow-hidden flex flex-col max-h-[calc(100dvh-2rem)]">
          {details && (
            <>
              <div className="px-5 py-4 border-b border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.1] font-mono text-[10px] uppercase tracking-wider text-slate-200">
                      <ShieldCheck className="w-3 h-3 text-action" />
                      <span>{details.chainName}</span>
                    </span>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                      Pre-sign review
                    </span>
                  </div>
                  <DialogTitle className="font-display text-base font-semibold text-white leading-snug">
                    {details.title}
                  </DialogTitle>
                  {details.subtitle && (
                    <DialogDescription className="text-xs text-slate-300 leading-relaxed">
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

              <div className="p-5 space-y-4 overflow-y-auto">
                {!details.subtitle && (
                  <DialogDescription className="sr-only">
                    Inspect contract details, estimated fees, and execution steps before signing in your wallet.
                  </DialogDescription>
                )}

                {details.contractAddress && (
                  <div className="rounded-xl bg-canvas border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Contract / Spender
                      </div>
                      <div
                        className="font-mono text-slate-100 truncate mt-0.5"
                        title={details.contractAddress}
                      >
                        {shortAddr(details.contractAddress, 10, 8)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={copyContract}
                        aria-label="Copy contract address"
                        title="Copy contract address"
                        className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-slate-200 inline-flex items-center justify-center cursor-pointer"
                      >
                        {copied ? (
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
                          className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-slate-200 inline-flex items-center justify-center"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                )}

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

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  calendar,
  diff,
  historyKey,
  readHistory,
  snapshot,
  unlocks,
  type Snapshot,
} from "@/lib/history";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogViewport,
} from "@ui-sdk/react/dialog";
import { History, X } from "lucide-react";
import { shortAddr } from "@/lib/address";
import type { ScanJob } from "@/lib/scan-session";
import type { UnifiedScanSummary } from "@/lib/types";

const signed = (n: number) => (n < 0 ? "−" : "+") + "$" + Math.abs(n).toFixed(2);
const actionLink =
  "min-h-[34px] px-2.5 rounded-md inline-flex items-center text-sky-200 hover:text-white hover:bg-white/[0.06] underline underline-offset-4 disabled:opacity-40 cursor-pointer";

export function ScanHistory({
  open,
  onClose,
  onOpen,
  visible,
  job,
  summary,
  busy,
  canWatch,
  onScan,
}: {
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
  visible: boolean;
  job: ScanJob | null;
  summary: UnifiedScanSummary | null;
  busy: boolean;
  canWatch: boolean;
  onScan: (addresses: string[], opts?: { preApproved?: boolean }) => void;
}) {
  const [rows, setRows] = useState<Snapshot[] | null>(null);
  const [watch, setWatch] = useState<string[] | null>(null);
  const [error, setError] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const current = useMemo(() => (job && summary ? snapshot(job, summary) : null), [job, summary]);
  const events = useMemo(() => (summary ? unlocks(summary) : rows?.[0]?.unlocks || []), [summary, rows]);
  const enabled = rows !== null;
  const changes = current && rows ? diff(current, rows) : null;
  const lastSaved = useRef("");

  useEffect(() => {
    if (!open) setConfirmClear(false);
  }, [open]);

  useEffect(() => {
    function load() {
      try {
        setRows(readHistory());
      } catch {
        setError(true);
      }
    }
    load();
    window.addEventListener("storage", load);
    return () => window.removeEventListener("storage", load);
  }, []);

  function save(next: Snapshot[] | null) {
    try {
      if (next === null) localStorage.removeItem(historyKey);
      else localStorage.setItem(historyKey, JSON.stringify(next));
      setRows(next);
      setError(false);
    } catch {
      setError(true);
    }
  }

  useEffect(() => {
    if (!enabled || !current || lastSaved.current === current.id + current.date) return;
    lastSaved.current = current.id + current.date;
    try {
      const saved = readHistory();
      if (saved) save([current, ...saved.filter((s) => s.id !== current.id)].slice(0, 20));
    } catch {
      setError(true);
    }
  }, [current, enabled]);

  const callback = useRef(onScan);
  useEffect(() => {
    callback.current = onScan;
  }, [onScan]);

  useEffect(() => {
    if (!watch || busy || !canWatch || !enabled) return;
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === "visible") {
          callback.current(watch, { preApproved: true });
        }
      },
      15 * 60 * 1000,
    );
    return () => window.clearInterval(timer);
  }, [watch, busy, canWatch, enabled]);

  useEffect(() => {
    if (current && watch && current.addresses.join("\n") !== watch.join("\n")) setWatch(null);
  }, [current, watch]);

  // Only show inline status bar when there is an active delta, active monitor, or storage error
  // (avoids redundant "Scan history" button right under "Scan results" since HeaderNav already has History)
  const showInlineStatus = visible && Boolean(changes || watch || error);

  return (
    <>
      {showInlineStatus && (
        <div className="history-summary">
          <button type="button" aria-haspopup="dialog" onClick={onOpen}>
            <History size={15} />
            {watch
              ? busy || !canWatch
                ? "Monitoring paused"
                : "Monitoring every 15 min"
              : "Scan history"}
            {events.length > 0 && ` · ${events.length} unlocks`}
          </button>
          {changes && (
            <span>
              Since last scan · {signed(changes.total)} · {changes.newClaims} new claims or empty
              accounts
            </span>
          )}
          {error && <span role="alert">Local storage unavailable or full</span>}
        </div>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <DialogBackdrop className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
        <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-hidden">
          <DialogContent className="history-dialog dz-surface relative rounded-2xl w-full max-w-xl p-5 sm:p-7 space-y-5 text-slate-300">
            <DialogClose
              aria-label="Close scan history"
              className="modal-close-btn absolute top-4 right-4 text-slate-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <X size={18} />
            </DialogClose>
            <div className="pr-10">
              <DialogTitle className="text-xl font-semibold tracking-tight text-white">
                Scan history
              </DialogTitle>
              <DialogDescription className="mt-2 text-slate-300/80">
                Save up to 20 scans in this browser. History includes public addresses, totals, and
                unlock dates.
              </DialogDescription>
            </div>
            <div className="flex flex-wrap justify-between items-center gap-2">
              <label className="flex items-center gap-2.5 font-medium text-slate-100 min-h-[34px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setConfirmClear(false);
                      lastSaved.current = "";
                      save([]);
                    } else if (!rows?.length) {
                      setConfirmClear(false);
                      setWatch(null);
                      save(null);
                    } else {
                      setConfirmClear(true);
                    }
                  }}
                />
                Local history {enabled && `· ${rows.length}/20`}
              </label>
              {enabled && !confirmClear && (
                <button
                  type="button"
                  className={actionLink}
                  onClick={() => {
                    if (!rows?.length) {
                      setWatch(null);
                      save(null);
                    } else {
                      setConfirmClear(true);
                    }
                  }}
                >
                  Clear &amp; disable
                </button>
              )}
              {enabled && confirmClear && (
                <div
                  role="alert"
                  className="inline-flex flex-wrap items-center gap-1.5 text-xs rounded-lg bg-rose-500/[0.08] border border-rose-400/30 px-2.5 py-1.5"
                >
                  <span className="text-amber-200 font-medium">Confirm clear?</span>
                  <button
                    type="button"
                    className="min-h-[28px] px-2.5 rounded-md bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/40 text-rose-100 font-semibold cursor-pointer"
                    onClick={() => {
                      setConfirmClear(false);
                      setWatch(null);
                      save(null);
                    }}
                  >
                    Yes, wipe
                  </button>
                  <button
                    type="button"
                    className="min-h-[28px] px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-slate-200 cursor-pointer"
                    onClick={() => setConfirmClear(false)}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>

            {!enabled && (
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 text-xs text-slate-300 leading-relaxed space-y-1">
                <p className="font-medium text-slate-100">Why enable local history?</p>
                <p>
                  Compare balance deltas between scans, recheck saved wallet batches in 1 click,
                  auto-watch wallets every 15 minutes, and export token unlock calendars (.ics). Data
                  never leaves this browser.
                </p>
              </div>
            )}

            {error && (
              <p className="text-amber-200">
                Local storage unavailable or full. History may be incomplete.{" "}
                <button type="button" className={actionLink} onClick={() => save(null)}>
                  Clear storage
                </button>
              </p>
            )}
            {changes && (
              <p className="text-emerald-300" role="status">
                Since the previous matching scan · Total {signed(changes.total)} · Claimable{" "}
                {signed(changes.claimable)} · {changes.newClaims} new claims or empty accounts
              </p>
            )}
            {enabled && current?.partial && (
              <p>Incomplete coverage or unpriced tokens. Changes are hidden for this scan.</p>
            )}
            {rows && rows.length > 0 && (
              <details open>
                <summary className="cursor-pointer text-sky-200 font-medium min-h-[34px] flex items-center">
                  Saved scans ({rows.length}) · Standard rechecks use no archive credits
                </summary>
                <div className="mt-1 space-y-1">
                  {rows.map((r) => (
                    <div
                      key={r.id}
                      className="border-t border-white/10 pt-2.5 flex flex-wrap gap-2 items-center"
                    >
                      <div className="mr-auto min-w-0">
                        <p className="text-slate-100">
                          {new Date(r.date).toLocaleString()} · {r.deep ? "Deep" : "Standard"}
                          {r.partial ? " · Partial" : ""}
                        </p>
                        <p className="text-slate-300/80 font-mono text-xs">
                          {shortAddr(r.addresses[0])}{" "}
                          {r.addresses.length > 1 ? `+${r.addresses.length - 1}` : ""} · $
                          {r.total.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{" "}
                          USD · $
                          {r.claimable.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{" "}
                          claimable
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          className={actionLink}
                          onClick={() => {
                            setWatch(null);
                            onClose();
                            onScan(r.addresses, { preApproved: true });
                          }}
                        >
                          Recheck
                        </button>
                        <button
                          type="button"
                          className="min-h-[34px] px-2.5 rounded-md text-slate-300 hover:text-rose-300 hover:bg-white/[0.05] cursor-pointer"
                          onClick={() => {
                            setWatch(null);
                            save(rows.filter((x) => x.id !== r.id));
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}
            {enabled && (watch || current) && (() => {
              const watchedList = watch ?? current!.addresses;
              return (
                <div className="rounded-xl bg-canvas border border-white/[0.08] p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-100">
                      {watch ? "Active 15-min tab watch" : "15-min tab watch preview"} ·{" "}
                      {watchedList.length} {watchedList.length === 1 ? "wallet" : "wallets"}
                    </span>
                    {watch && (
                      <span className="font-mono text-[11px] text-emerald-300">
                        {busy || !canWatch ? "Paused" : "Active"}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5 font-mono text-[11px] text-slate-300">
                    {watchedList.slice(0, 3).map((addr) => (
                      <span
                        key={addr}
                        title={addr}
                        className="px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08]"
                      >
                        {shortAddr(addr, 6, 4)}
                      </span>
                    ))}
                    {watchedList.length > 3 && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-slate-400">
                        +{watchedList.length - 3} more
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 items-center pt-0.5">
                    <button
                      type="button"
                      className={actionLink}
                      disabled={!watch && (!canWatch || busy)}
                      onClick={() => setWatch(watch ? null : current!.addresses)}
                    >
                      {watch ? "Stop monitoring" : "Watch this list every 15 min"}
                    </button>
                    <span className="text-xs text-slate-300/80">
                      {watch && (busy || !canWatch) ? "Paused · " : ""}Standard scans only while
                      this tab and Scanner are visible
                    </span>
                  </div>
                </div>
              );
            })()}
            {!!events.length && (
              <div className="border-t border-white/10 pt-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-slate-100">Unlock calendar · {events.length}</strong>
                  <a
                    className={actionLink}
                    download="unbury-unlocks.ics"
                    href={"data:text/calendar;charset=utf-8," + encodeURIComponent(calendar(events))}
                  >
                    Export .ics
                  </a>
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto text-xs font-mono">
                  {events.map((e, i) => (
                    <p key={i}>
                      {new Date(e.date).toLocaleString()} · {e.label} · {shortAddr(e.address)}
                    </p>
                  ))}
                </div>
                <p className="text-xs text-slate-400">
                  Local time · Only reported dates. Recheck availability before claiming.
                </p>
              </div>
            )}
          </DialogContent>
        </DialogViewport>
      </Dialog>
    </>
  );
}

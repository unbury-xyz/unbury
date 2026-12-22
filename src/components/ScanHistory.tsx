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
const button = "text-sky-200 underline underline-offset-4 disabled:opacity-40";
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
  onScan: (addresses: string[]) => void;
}) {
  const [rows, setRows] = useState<Snapshot[] | null>(null);
  const [watch, setWatch] = useState<string[] | null>(null);
  const [error, setError] = useState(false);
  const current = useMemo(() => (job && summary ? snapshot(job, summary) : null), [job, summary]);
  const events = useMemo(() => (summary ? unlocks(summary) : rows?.[0]?.unlocks || []), [summary, rows]);
  const enabled = rows !== null;
  const changes = current && rows ? diff(current, rows) : null;
  const lastSaved = useRef("");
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
        if (document.visibilityState === "visible") callback.current(watch);
      },
      15 * 60 * 1000,
    );
    return () => window.clearInterval(timer);
  }, [watch, busy, canWatch, enabled]);
  useEffect(() => {
    if (current && watch && current.addresses.join("\n") !== watch.join("\n")) setWatch(null);
  }, [current, watch]);
  return (
    <>
      {visible && (summary || watch || error) && (
        <div className="history-summary">
          <button type="button" aria-haspopup="dialog" onClick={onOpen}>
            <History size={15} /> Scan history
            {watch && (busy || !canWatch ? " · Monitoring paused" : " · Monitoring every 15 min")}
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
        <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <DialogContent className="history-dialog dz-surface relative rounded-2xl w-full max-w-xl p-5 sm:p-7 space-y-5 text-slate-300">
            <DialogClose aria-label="Close" className="icon-btn absolute top-4 right-4">
              <X size={18} />
            </DialogClose>
            <div>
              <DialogTitle className="text-xl font-semibold tracking-tight text-white">
                Scan history
              </DialogTitle>
              <DialogDescription className="mt-2 text-slate-400">
                Save up to 20 scans in this browser. History includes public addresses, totals and unlock
                dates.
              </DialogDescription>
            </div>
            <div className="flex flex-wrap justify-between items-center gap-2">
              <label className="flex items-center gap-2 font-medium text-slate-100">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => {
                    if (e.target.checked) {
                      lastSaved.current = "";
                      save([]);
                    } else if (
                      !rows?.length ||
                      window.confirm("Delete saved scans from this browser and stop monitoring?")
                    ) {
                      setWatch(null);
                      save(null);
                    }
                  }}
                />
                Local history {enabled && `· ${rows.length}/20`}
              </label>
              {enabled && (
                <button
                  className={button}
                  onClick={() => {
                    setWatch(null);
                    save(null);
                  }}
                >
                  Clear &amp; disable
                </button>
              )}
            </div>
            {error && (
              <p className="text-amber-200">
                Local storage unavailable or full. History may be incomplete.{" "}
                <button className={button} onClick={() => save(null)}>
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
              <details>
                <summary className="cursor-pointer text-sky-200">
                  Saved scans · Standard rechecks use no archive credits
                </summary>
                {rows.map((r) => (
                  <div
                    key={r.id}
                    className="border-t border-white/10 mt-2 pt-2 flex flex-wrap gap-3 items-center"
                  >
                    <div className="mr-auto">
                      <p>
                        {new Date(r.date).toLocaleString()} · {r.deep ? "Deep" : "Standard"}
                        {r.partial ? " · Partial" : ""}
                      </p>
                      <p className="text-slate-400">
                        {shortAddr(r.addresses[0])}{" "}
                        {r.addresses.length > 1 ? `+${r.addresses.length - 1}` : ""} · $
                        {r.total.toFixed(2)} USD · ${r.claimable.toFixed(2)} claimable
                      </p>
                    </div>
                    <button
                      disabled={busy}
                      className={button}
                      onClick={() => {
                        setWatch(null);
                        onClose();
                        onScan(r.addresses);
                      }}
                    >
                      Recheck
                    </button>
                    <button
                      className="text-slate-400"
                      onClick={() => {
                        setWatch(null);
                        save(rows.filter((x) => x.id !== r.id));
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </details>
            )}
            {enabled && (watch || current) && (
              <div className="flex flex-wrap gap-2 items-center">
                <button
                  className={button}
                  disabled={!watch && (!canWatch || busy)}
                  onClick={() => setWatch(watch ? null : current!.addresses)}
                >
                  {watch ? "Stop monitoring" : "Watch this list every 15 min"}
                </button>
                <span>
                  {watch && (busy || !canWatch) ? "Paused · " : ""}Standard scans only while this tab and
                  Scanner are visible
                </span>
              </div>
            )}
            {!!events.length && (
              <div className="border-t border-white/10 pt-3 space-y-2">
                <div className="flex justify-between">
                  <strong className="text-slate-100">Unlock calendar · {events.length}</strong>
                  <a
                    className={button}
                    download="unbury-unlocks.ics"
                    href={"data:text/calendar;charset=utf-8," + encodeURIComponent(calendar(events))}
                  >
                    Export .ics
                  </a>
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {events.map((e, i) => (
                    <p key={i}>
                      {new Date(e.date).toLocaleString()} · {e.label} · {shortAddr(e.address)}
                    </p>
                  ))}
                </div>
                <p className="text-slate-400">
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

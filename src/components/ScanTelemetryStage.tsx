"use client";

import { useEffect, useState } from "react";
import { Check, LoaderCircle, X } from "lucide-react";
import { RadarMark } from "./RadarMark";

export interface TelemetryJob {
  key: string;
  label: string;
  count: number;
  doneCount?: number;
  status: "probing" | "done";
  foundUsd?: number;
  detail?: string;
  elapsedMs?: number;
}

interface ScanTelemetryStageProps {
  jobs: TelemetryJob[];
  totalAddresses: number;
  deepResearch: boolean;
  startedAt: number;
  waveIndex?: number;
  totalWaves?: number;
  onCancel?: () => void;
}

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function ScanTelemetryStage({
  jobs,
  totalAddresses,
  deepResearch,
  startedAt,
  waveIndex = 1,
  totalWaves = 1,
  onCancel,
}: ScanTelemetryStageProps) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    const timer = setInterval(
      () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000))),
      1000,
    );
    return () => clearInterval(timer);
  }, [startedAt]);

  const finished = jobs.filter((j) => j.status === "done").length;
  const probingJobs = jobs.filter((j) => j.status === "probing");
  const active = probingJobs[0]?.key || (jobs.length ? "Finishing" : "Starting");
  const progressFraction = jobs.length
    ? jobs.reduce((acc, j) => {
        if (j.status === "done") return acc + 1;
        const partial = j.doneCount ? Math.min(0.95, j.doneCount / Math.max(1, j.count)) : 0;
        return acc + partial;
      }, 0) / jobs.length
    : 0;
  const isIndeterminate = progressFraction === 0;
  const showBatch = totalWaves > 1;
  const showSlowHint = elapsed >= 12 && probingJobs.length > 0;

  return (
    <section className="scanner progress-panel is-scanning" aria-label="Scan progress">
      <div className="progress-heading">
        <span className="radar-mark is-scanning">
          <RadarMark />
        </span>
        <strong>
          {deepResearch ? "Deep scan" : "Scanning"} · {totalAddresses}{" "}
          {totalAddresses === 1 ? "wallet" : "wallets"}
        </strong>
        <time>
          {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}
        </time>
        {onCancel && (
          <button
            type="button"
            className="progress-cancel"
            onClick={onCancel}
            aria-label="Cancel scan"
          >
            <X size={13} /> Cancel
          </button>
        )}
      </div>
      <div className="signal-status" aria-live="polite">
        <span className="signal-pip" />
        <span>
          {finished} of {jobs.length} checks complete
          {showBatch ? ` · Batch ${Math.min(waveIndex, totalWaves)}/${totalWaves}` : ""}
        </span>
        <code>{active.toUpperCase()}</code>
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label="Completed networks"
        aria-valuemax={100}
        aria-valuenow={isIndeterminate ? undefined : Math.round(progressFraction * 100)}
      >
        <i
          className={isIndeterminate ? "progress-fill is-indeterminate" : "progress-fill"}
          style={isIndeterminate ? undefined : { width: `${Math.round(progressFraction * 100)}%` }}
        />
      </div>
      <div aria-live="polite">
        {jobs.map((job) => (
          <div key={job.key} className="progress-row">
            {job.status === "done" ? (
              <Check size={15} />
            ) : (
              <LoaderCircle size={15} className="motion-safe:animate-spin" />
            )}
            <div>
              {job.label}
              {job.detail && <small>{job.detail}</small>}
            </div>
            <span>{job.foundUsd != null ? currency.format(job.foundUsd) : "Checking"}</span>
          </div>
        ))}
      </div>
      {showSlowHint && (
        <p
          role="status"
          className="mt-3 pt-2.5 border-t border-white/[0.06] text-[11px] font-mono text-slate-300/80 flex items-center gap-2"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-action shrink-0 motion-safe:animate-pulse" />
          <span>Querying multi-chain DeFi &amp; bridge indexes…</span>
        </p>
      )}
    </section>
  );
}

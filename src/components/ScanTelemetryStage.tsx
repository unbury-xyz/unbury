"use client";

import { useEffect, useState } from "react";
import { Check, LoaderCircle, X } from "lucide-react";
import { RadarMark } from "./RadarMark";

export interface TelemetryJob {
  key: string;
  label: string;
  count: number;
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
  onCancel?: () => void;
}

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function ScanTelemetryStage({
  jobs,
  totalAddresses,
  deepResearch,
  startedAt,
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
  const active =
    jobs.find((j) => j.status === "probing")?.key || (jobs.length ? "Finishing" : "Starting");
  const isIndeterminate = finished === 0;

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
        <span className="signal-pip" /> {finished} of {jobs.length} checks complete
        <code>{active.toUpperCase()}</code>
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label="Completed networks"
        aria-valuemax={Math.max(1, jobs.length)}
        aria-valuenow={isIndeterminate ? undefined : finished}
      >
        <i
          className={isIndeterminate ? "progress-fill is-indeterminate" : "progress-fill"}
          style={
            isIndeterminate
              ? undefined
              : { width: `${(100 * finished) / Math.max(1, jobs.length)}%` }
          }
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
    </section>
  );
}

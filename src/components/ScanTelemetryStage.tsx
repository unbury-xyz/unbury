"use client";

import { useEffect, useState } from "react";
import { Check, LoaderCircle, Radar } from "lucide-react";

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
}

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function ScanTelemetryStage({
  jobs,
  totalAddresses,
  deepResearch,
  startedAt,
}: ScanTelemetryStageProps) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);

  const finished = jobs.filter((j) => j.status === "done").length;
  const active = jobs.find((j) => j.status === "probing")?.key || "signal";
  return (
    <section className="scanner progress-panel" aria-label="Scan progress">
      <div className="progress-heading">
        <span className="signal-radar" aria-hidden="true">
          <i />
          <b />
          <Radar size={20} />
        </span>
        <strong>
          {deepResearch ? "Deep signal sweep" : "Signal sweep"} · {totalAddresses}{" "}
          {totalAddresses === 1 ? "wallet" : "wallets"}
        </strong>
        <time>
          {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}
        </time>
      </div>
      <div className="signal-status" aria-live="polite">
        <span className="signal-pip" /> Listening across {jobs.length || 1} network signals
        <code>{active.toUpperCase()}</code>
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label="Completed networks"
        aria-valuemax={jobs.length}
        aria-valuenow={finished}
      >
        <i style={{ width: `${(100 * finished) / Math.max(1, jobs.length)}%` }} />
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

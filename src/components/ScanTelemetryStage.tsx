"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { CornerTicks } from "./BrandMark";
import {
  AptosIcon,
  BtcIcon,
  CosmosIcon,
  EthIcon,
  SolIcon,
  StarknetIcon,
  SuiIcon,
} from "./ChainIcons";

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

const ICON_BY_KEY = {
  evm: EthIcon,
  solana: SolIcon,
  bitcoin: BtcIcon,
  starknet: StarknetIcon,
  sui: SuiIcon,
  aptos: AptosIcon,
  cosmos: CosmosIcon,
} as const;

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return "$0.00";
  return n >= 1000
    ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `$${n.toFixed(2)}`;
}

/**
 * Live Kinetic Multi-Chain Telemetry Stage.
 * Renders real-time SSE ecosystem discovery progress with an orbital precision radar,
 * 60fps millisecond chronometer, live USD accumulator, and shimmer probe rows.
 */
export function ScanTelemetryStage({
  jobs,
  totalAddresses,
  deepResearch,
  startedAt,
}: ScanTelemetryStageProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setElapsedMs(Date.now() - startedAt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [startedAt]);

  const completedCount = jobs.filter((j) => j.status === "done").length;
  const runningUsd = jobs.reduce((sum, j) => sum + (j.foundUsd || 0), 0);
  const progressPct =
    jobs.length > 0
      ? Math.min(
          98,
          Math.round(
            Math.max(
              (completedCount / jobs.length) * 100,
              (1 - Math.exp(-elapsedMs / 2400)) * 88
            )
          )
        )
      : 0;

  return (
    <div className="relative dz-shell rounded-2xl overflow-hidden p-5 sm:p-6 space-y-5 dz-fade-up">
      <CornerTicks />
      <div className="dz-beam-line" />

      {/* Live Orbital Multi-Chain Radar Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-sky-400/[0.1]">
        <div className="flex items-center gap-4">
          {/* Spinning Web3 Orbital Radar Emblem */}
          <div className="relative w-11 h-11 rounded-xl border border-sky-400/30 bg-[#070d1d] flex items-center justify-center shrink-0 overflow-hidden shadow-[0_0_20px_rgba(56,189,248,0.18)]">
            <span
              aria-hidden="true"
              className="w-8 h-8 rounded-full border border-sky-400/35"
            />
            <span
              aria-hidden="true"
              className="absolute w-4 h-4 rounded-full border border-emerald-400/45"
            />
            <span
              aria-hidden="true"
              className="absolute inset-0 dz-radar-spin"
              style={{
                background:
                  "conic-gradient(from 0deg, transparent 0deg, rgba(56,189,248,0.5) 70deg, rgba(52,211,153,0.85) 90deg, transparent 96deg)",
              }}
            />
            <span
              aria-hidden="true"
              className="relative z-10 w-2 h-2 rounded-full bg-sky-300 shadow-[0_0_8px_rgba(56,189,248,0.95)]"
            />
          </div>

          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-sky-400">
                {deepResearch ? `AI DEEP AUDIT · ${progressPct}%` : `LIVE ON-CHAIN RADAR · ${progressPct}%`}
              </span>
              <span className="text-slate-600">·</span>
              <span className="font-mono text-[11px] text-indigo-100/82">
                {totalAddresses} {totalAddresses === 1 ? "wallet" : "wallets"}
                {deepResearch ? " · Genesis–2026" : ""}
              </span>
            </div>
            <h3 className="font-display text-base sm:text-lg font-medium text-white tracking-tight mt-0.5">
              {deepResearch
                ? "Auditing lifetime contracts, bridges, stakes & AI triage…"
                : "Scanning 100+ chains, bridges, Safes, stakes & NFT bids…"}
            </h3>
          </div>
        </div>

        {/* Live Telemetry Counters */}
        <div className="flex items-center gap-5 font-mono tabular-nums text-right">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-indigo-200/70">Found</div>
            <div className="text-sm sm:text-base font-semibold text-emerald-400">
              {fmtUsd(runningUsd)}
            </div>
          </div>
          <div className="pl-5 border-l border-white/[0.08]">
            <div className="text-[10px] uppercase tracking-wider text-indigo-200/70">Elapsed</div>
            <div className="text-sm sm:text-base text-slate-200">
              {(elapsedMs / 1000).toFixed(2)}s
            </div>
          </div>
        </div>
      </div>

      {/* Real-Time Per-Ecosystem Probe Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {jobs.map((job) => {
          const Icon = ICON_BY_KEY[job.key as keyof typeof ICON_BY_KEY] || EthIcon;
          const done = job.status === "done";
          return (
            <div
              key={job.key}
              className={`relative overflow-hidden rounded-xl border px-3.5 py-3 transition-colors duration-300 ${
                done
                  ? "bg-emerald-500/[0.05] border-emerald-400/35"
                  : "bg-[#080d1c] border-sky-400/[0.12]"
              }`}
            >
              {/* Moving optical shimmer bar while probing */}
              {!done && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 dz-scan-shimmer"
                  style={{
                    background:
                      "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.045) 50%, transparent 100%)",
                  }}
                />
              )}

              <div className="relative z-10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                      done
                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                        : "border-white/[0.08] bg-white/[0.03] text-slate-200"
                    }`}
                  >
                    {done ? <Check className="w-3.5 h-3.5" /> : <Icon className="w-3.5 h-3.5" />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-50 truncate">{job.label}</div>
                    <div className="font-mono text-[10px] text-indigo-200/70 truncate">
                      {done
                        ? job.detail || "Verified"
                        : `Probing ${job.count} ${job.count === 1 ? "address" : "addresses"}…`}
                    </div>
                  </div>
                </div>

                <div className="text-right font-mono tabular-nums shrink-0">
                  {done ? (
                    <>
                      <div className="text-xs font-medium text-emerald-400">
                        {fmtUsd(job.foundUsd || 0)}
                      </div>
                      <div className="text-[10px] text-indigo-200/70">
                        {((job.elapsedMs || 0) / 1000).toFixed(2)}s
                      </div>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-indigo-200/70">
                      <span className="w-1.5 h-1.5 rounded-full bg-white/70 animate-pulse" />
                      Active
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Precision Telemetry Footer */}
      <div className="flex items-center justify-between text-[11px] font-mono text-indigo-200/70 pt-1">
        <span>
          {completedCount}/{jobs.length} ecosystems synced
        </span>
        <span className="text-indigo-200/58">READ-ONLY · ZERO PRIVATE KEYS</span>
      </div>
    </div>
  );
}

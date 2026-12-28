import Link from "next/link";
import { RadarMark } from "@/components/RadarMark";

export default function NotFound() {
  return (
    <main className="min-h-screen bg-canvas text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl dz-surface p-8 text-center space-y-5">
        <div className="flex justify-center">
          <RadarMark />
        </div>
        <div className="space-y-2">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-action-hover">
            SIGNAL LOST · 404
          </p>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-50">
            No signal at this coordinate.
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            This path does not exist on Unbury. Return to the scanner to inspect public wallet addresses across 7 ecosystems.
          </p>
        </div>
        <div className="pt-1">
          <Link
            href="/"
            className="primary-btn hover:bg-action-hover h-11 inline-flex items-center justify-center gap-2 text-sm"
          >
            <span>Return to Scanner</span>
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
    </main>
  );
}

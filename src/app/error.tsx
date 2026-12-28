"use client";

import { useEffect } from "react";
import { AlertTriangle, ExternalLink, RotateCcw } from "lucide-react";

const GITHUB_URL = (
  process.env.NEXT_PUBLIC_GITHUB_URL || "https://github.com/unbury-xyz/unbury"
)
  .trim()
  .replace(/\/+$/, "");

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unbury UI error boundary caught:", error?.message || "Unknown error");
  }, [error]);

  return (
    <main className="min-h-screen bg-canvas text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl dz-surface p-7 space-y-5 text-center">
        <div className="w-11 h-11 mx-auto rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
          <AlertTriangle className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-rose-400">
            SCANNER INTERRUPTED
          </p>
          <h1 className="font-display text-xl font-semibold tracking-tight text-slate-50">
            Unable to render this screen
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Unbury could not finish rendering this screen. If you were signing a transaction, check your wallet activity before retrying.
          </p>
        </div>
        {error?.digest ? (
          <p className="font-mono text-[11px] text-slate-400 bg-canvas/80 border border-white/10 rounded-lg px-3 py-1.5 inline-block">
            Reference: <span className="text-slate-200">{error.digest}</span>
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="primary-btn h-10 px-4 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reload scanner</span>
          </button>
          <a
            href={`${GITHUB_URL}/issues/new`}
            target="_blank"
            rel="noopener noreferrer"
            className="h-10 px-3.5 rounded-[9px] border border-white/15 bg-white/[0.04] hover:bg-white/[0.09] hover:border-white/25 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Report issue on GitHub</span>
          </a>
        </div>
      </div>
    </main>
  );
}

"use client";

import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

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
    <div className="min-h-screen bg-[#050714] text-slate-100 dz-stage flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl dz-surface p-6 space-y-4 text-center">
        <div className="w-10 h-10 mx-auto rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold text-white">
            Something interrupted the scan
          </h2>
          <p className="text-xs text-indigo-100/80 leading-relaxed">
            Your wallet was never touched and no transaction was submitted. Reload to continue cleanly.
          </p>
        </div>
        <button
          type="button"
          onClick={() => reset()}
          className="h-9 px-4 rounded-lg bg-white hover:bg-cyan-50 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Try again</span>
        </button>
      </div>
    </div>
  );
}

import type { UnifiedScanSummary } from "@/lib/types";
import { networks, scanIssues } from "@/lib/recovery";
import { shortAddr } from "@/lib/address";

export function Coverage({ s, retry }: { s: UnifiedScanSummary; retry?: () => void }) {
  const issues = scanIssues(s);
  const rows = networks.reduce((n, k) => n + s[k].length, 0);
  const unpriced = s.solana.reduce((n, r) => n + (r.unpricedTokenCount || 0), 0);
  const dust = s.solana.flatMap((r) => r.accounts).filter((a) => a.category === "dust_burnable");
  const limited = [...s.evm, ...s.solana].some((r) => r.activityArchaeology?.partial);
  return (
    <div className="rounded-xl border border-sky-400/20 bg-sky-400/[.04] px-4 py-3 text-xs space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sky-200 font-semibold">Scan coverage</span>
        <span className="text-slate-300">
          {rows - issues.length}/{rows} wallet &amp; network results without reported errors
        </span>
        {!!issues.length && (
          <span className="text-amber-300">Partial results · missing balances are unknown</span>
        )}
        {limited && <span className="text-amber-200">Limited archive sample</span>}
        {s.rpcMode === "pro_pass" && <span>{s.creditsUsed || 0} credits charged</span>}
      </div>
      <p className="text-slate-400">
        USD values are estimates. Some prices may use fallback data. Network fees are checked separately.
      </p>
      {unpriced > 0 && <p>{unpriced} Solana tokens without a quote excluded from totals.</p>}
      {!!dust.length && (
        <p className="text-amber-200">
          Separate from safe rent · {dust.reduce((n, a) => n + a.rentSol, 0).toFixed(6)} SOL in{" "}
          {dust.length} non-empty accounts. Burning destroys the remaining tokens.
        </p>
      )}
      {!!issues.length && (
        <div className="flex gap-3 items-start flex-wrap">
          <details className="min-w-0 flex-1">
            <summary className="cursor-pointer text-amber-200">
              Review unavailable data ({issues.length})
            </summary>
            {issues.map((r) => (
              <p key={r.network + r.address} className="mt-2 break-words text-slate-300">
                {r.network.toUpperCase()} · {shortAddr(r.address)} · {r.details.join(" · ")}
              </p>
            ))}
          </details>
          {retry && (
            <button onClick={retry} className="text-sky-200 underline underline-offset-4">
              Retry affected wallets
            </button>
          )}
        </div>
      )}
    </div>
  );
}

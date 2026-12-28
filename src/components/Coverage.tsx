import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import type { UnifiedScanSummary } from "@/lib/types";
import { networks, scanIssues, unpricedCount } from "@/lib/recovery";
import { shortAddr } from "@/lib/address";

export function Coverage({ s, retry }: { s: UnifiedScanSummary; retry?: () => void }) {
  const issues = scanIssues(s);
  const rows = networks.reduce((n, k) => n + s[k].length, 0);
  const ecoCount = networks.filter((k) => s[k].length > 0).length;
  const walletCount = Math.max(s.totalAddresses || 0, rows);
  const evmChainsChecked = s.evm.reduce((sum, e) => sum + (e.chainsScanned || 0), 0);
  const totalProviderWarnings = issues.reduce((sum, r) => sum + r.details.length, 0);
  const unpriced = unpricedCount(s);
  const dust = s.solana.flatMap((r) => r.accounts).filter((a) => a.category === "dust_burnable");
  const limited = [...s.evm, ...s.solana].some((r) => r.activityArchaeology?.partial);

  const coverageSummaryLabel =
    rows > 0
      ? [
          `${walletCount} ${walletCount === 1 ? "wallet" : "wallets"}`,
          `${ecoCount} ${ecoCount === 1 ? "ecosystem" : "ecosystems"}`,
          evmChainsChecked > 0
            ? `${evmChainsChecked} EVM ${evmChainsChecked === 1 ? "chain" : "chains"}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : "No active sources checked";

  const isClean = issues.length === 0 && !limited && unpriced === 0 && dust.length === 0;

  if (isClean) {
    return (
      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="text-emerald-200 font-medium">Coverage verified</span>
          <span className="text-slate-300 font-mono text-[11px]">
            {rows > 0 ? `${coverageSummaryLabel} checked` : coverageSummaryLabel}
          </span>
          {s.rpcMode === "pro_pass" && (
            <span className="text-slate-300 font-mono text-[11px]">
              · {s.creditsUsed || 0} credits used
            </span>
          )}
        </div>
        <span className="text-[11px] text-slate-400">
          USD estimates before network fees
        </span>
      </div>
    );
  }

  const hasErrorsOrPartial = issues.length > 0 || limited;

  return (
    <div
      className={`rounded-xl px-4 py-3 text-xs space-y-2 border ${
        hasErrorsOrPartial
          ? "border-amber-500/25 bg-amber-500/[0.05]"
          : "border-white/[0.1] bg-white/[0.025]"
      }`}
    >
      <div className="flex items-center gap-2 flex-wrap">
        {hasErrorsOrPartial ? (
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        ) : (
          <Info className="w-3.5 h-3.5 text-slate-300 shrink-0" />
        )}
        <span className={hasErrorsOrPartial ? "text-amber-200 font-semibold" : "text-slate-100 font-semibold"}>
          Scan coverage
        </span>
        <span className="text-slate-300 font-mono text-[11px]">
          {rows > 0 ? `${coverageSummaryLabel} scanned` : coverageSummaryLabel}
        </span>
        {totalProviderWarnings > 0 && (
          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 font-mono text-[10px] text-amber-200">
            {totalProviderWarnings} provider {totalProviderWarnings === 1 ? "warning" : "warnings"}
          </span>
        )}
        {!!issues.length && (
          <span className="text-amber-300">Partial results · missing balances are unknown</span>
        )}
        {limited && <span className="text-amber-200">Limited archive sample</span>}
        {s.rpcMode === "pro_pass" && (
          <span className="text-slate-300 font-mono text-[11px]">{s.creditsUsed || 0} credits charged</span>
        )}
      </div>
      <p className="text-slate-300/80">
        USD values are estimates. Some prices may use fallback data. Network fees are checked separately.
      </p>
      {unpriced > 0 && (
        <p className="text-slate-200">
          {unpriced} unpriced token balance{unpriced === 1 ? "" : "s"} excluded from totals.
        </p>
      )}
      {!!dust.length && (
        <p className="text-amber-200">
          Separate from safe rent · {dust.reduce((n, a) => n + a.rentSol, 0).toFixed(6)} SOL in{" "}
          {dust.length} non-empty accounts. Burning destroys the remaining tokens.
        </p>
      )}
      {!!issues.length && (
        <div className="flex gap-3 items-start flex-wrap">
          <details className="min-w-0 flex-1">
            <summary className="cursor-pointer text-amber-200 hover:text-amber-100">
              Review unavailable data ({totalProviderWarnings})
            </summary>
            {issues.map((r) => (
              <p key={r.network + r.address} className="mt-2 break-words text-slate-300">
                {r.network.toUpperCase()} · {shortAddr(r.address)} · {r.details.join(" · ")}
              </p>
            ))}
          </details>
          {retry && (
            <button
              type="button"
              onClick={retry}
              className="text-amber-200 hover:text-white underline underline-offset-4 cursor-pointer"
            >
              Retry affected wallets
            </button>
          )}
        </div>
      )}
    </div>
  );
}

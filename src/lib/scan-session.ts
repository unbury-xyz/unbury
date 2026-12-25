import { parsePublicAddressList } from "./address";
import { scanIssues } from "./recovery";
import { buildSummary } from "./summary";
import type { UnifiedScanSummary } from "./types";

export type ScanJob = {
  id: string;
  created: number;
  deep: boolean;
  inputs: string[];
  remaining: string[];
  results: UnifiedScanSummary[];
};
const STORAGE = "unbury.incomplete.v1";
const MAX_STORAGE_CHARS = 1_500_000;

function pruneSummary(s: UnifiedScanSummary, aggressive: boolean): UnifiedScanSummary {
  const maxHoldings = aggressive ? 15 : 60;
  const maxSolEmpty = aggressive ? 40 : 150;
  const maxSolOther = aggressive ? 15 : 50;
  const maxMoveTokens = aggressive ? 10 : 40;
  const maxNfts = aggressive ? 8 : 20;

  return {
    ...s,
    recoveryReport:
      !aggressive && s.recoveryReport?.mode === "deepseek_ai"
        ? {
            ...s.recoveryReport,
            priorityActions: [],
            contractVerdicts: s.recoveryReport.contractVerdicts.slice(0, 8),
          }
        : undefined,
    evm: s.evm.map((e) => ({
      ...e,
      holdings: [...e.holdings].sort((a, b) => b.usdValue - a.usdValue).slice(0, maxHoldings),
      nftOffers: [...(e.nftOffers || [])]
        .sort((a, b) => b.totalUsd - a.totalUsd)
        .slice(0, maxNfts),
      activityArchaeology: e.activityArchaeology
        ? {
            ...e.activityArchaeology,
            contractHits: aggressive ? [] : e.activityArchaeology.contractHits.slice(0, 8),
          }
        : null,
    })),
    solana: s.solana.map((r) => {
      const emptyAtas = r.accounts.filter((a) => a.category === "empty_ata").slice(0, maxSolEmpty);
      const otherAccounts = r.accounts
        .filter((a) => a.category !== "empty_ata")
        .sort((a, b) => b.tokenUsdValue - a.tokenUsdValue)
        .slice(0, maxSolOther);
      return {
        ...r,
        accounts: [...emptyAtas, ...otherAccounts],
        nftOffers: [...(r.nftOffers || [])]
          .sort((a, b) => b.totalUsd - a.totalUsd)
          .slice(0, maxNfts),
        activityArchaeology: r.activityArchaeology
          ? {
              ...r.activityArchaeology,
              programs: aggressive
                ? []
                : r.activityArchaeology.programs
                    .filter((p) => p.isUnknown || p.stakeLikeCount > 0)
                    .slice(0, 10),
            }
          : null,
      };
    }),
    starknet: s.starknet.map((r) => ({
      ...r,
      tokens: [...r.tokens].sort((a, b) => b.usdValue - a.usdValue).slice(0, maxMoveTokens),
    })),
    sui: s.sui.map((r) => ({
      ...r,
      tokens: [...r.tokens].sort((a, b) => b.usdValue - a.usdValue).slice(0, maxMoveTokens),
    })),
    aptos: s.aptos.map((r) => ({
      ...r,
      tokens: [...r.tokens].sort((a, b) => b.usdValue - a.usdValue).slice(0, maxMoveTokens),
    })),
  };
}

function pruneJobForStorage(job: ScanJob, aggressive: boolean): ScanJob {
  return {
    ...job,
    results: job.results.map((s) => pruneSummary(s, aggressive)),
  };
}

export function restoreJob(): ScanJob | null {
  try {
    const job = JSON.parse(sessionStorage.getItem(STORAGE) || "null") as ScanJob | null;
    if (job?.remaining.length && Date.now() - job.created < 86400000) return job;
    sessionStorage.removeItem(STORAGE);
  } catch {
    /* Storage may be disabled. */
  }
  return null;
}

export function persistJob(job: ScanJob | null) {
  try {
    if (!job) {
      sessionStorage.removeItem(STORAGE);
      return true;
    }

    const full = JSON.stringify(job);
    if (full.length <= MAX_STORAGE_CHARS) {
      try {
        sessionStorage.setItem(STORAGE, full);
        return true;
      } catch {
        // Fall through to pruned/slimmed fallbacks on QuotaExceededError
      }
    }

    const pruned = JSON.stringify(pruneJobForStorage(job, false));
    if (pruned.length <= MAX_STORAGE_CHARS) {
      try {
        sessionStorage.setItem(STORAGE, pruned);
        return true;
      } catch {
        // Fall through to aggressive slimming
      }
    }

    try {
      const slim = JSON.stringify(pruneJobForStorage(job, true));
      sessionStorage.setItem(STORAGE, slim);
      return true;
    } catch {
      // Final fallback: keep only failed/remaining retry addresses so resume never breaks
    }

    sessionStorage.setItem(
      STORAGE,
      JSON.stringify({
        id: job.id,
        created: job.created,
        deep: job.deep,
        inputs: job.inputs,
        remaining: job.remaining,
        results: [],
      } satisfies ScanJob),
    );
    return true;
  } catch {
    return false;
  }
}
export function retryJob(job: ScanJob, summary: UnifiedScanSummary): ScanJob {
  const failed = scanIssues(summary);
  const addresses = parsePublicAddressList(job.inputs.join("\n")).addresses;
  const retry = addresses.filter((a) =>
    failed.some(
      (f) =>
        f.address.split(":").pop() === a.normalized &&
        (a.ecosystem === "hex64" || a.ecosystem === f.network),
    ),
  );
  const keep = (eco: string, address: string) =>
    !retry.some((a) => a.normalized === address && (a.ecosystem === eco || a.ecosystem === "hex64"));
  const rest = buildSummary({
    ...summary,
    totalAddresses: addresses.length - retry.length,
    deepHistoryNote: undefined,
    evm: summary.evm.filter((r) => keep("evm", r.address)),
    solana: summary.solana.filter((r) => keep("solana", r.address)),
    bitcoin: summary.bitcoin.filter((r) => keep("bitcoin", r.address)),
    starknet: summary.starknet.filter((r) => keep("starknet", r.address)),
    aptos: summary.aptos.filter((r) => keep("aptos", r.address)),
    sui: summary.sui.filter((r) => keep("sui", r.address)),
    cosmos: summary.cosmos.filter((r) => keep("cosmos", r.address)),
  });
  rest.creditsUsed = summary.creditsUsed;
  return { ...job, remaining: retry.map((a) => a.raw), results: rest.totalAddresses ? [rest] : [] };
}

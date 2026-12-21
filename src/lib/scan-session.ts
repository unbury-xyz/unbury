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
    if (!job) sessionStorage.removeItem(STORAGE);
    else sessionStorage.setItem(STORAGE, JSON.stringify(job));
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

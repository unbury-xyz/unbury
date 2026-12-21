import { parsePublicAddressList } from "./address";
import { scanIssues } from "./recovery";
import type { UnifiedScanSummary } from "./types";
import type { ScanJob } from "./scan-session";

export const historyKey = "unbury.history.v1";
export type Unlock = { date: string; label: string; address: string };
export type Snapshot = {
  id: string;
  date: string;
  addresses: string[];
  deep: boolean;
  partial: boolean;
  total: number;
  claimable: number;
  claims: string[];
  unlocks: Unlock[];
};

export function unlocks(s: UnifiedScanSummary): Unlock[] {
  const events: Unlock[] = [];
  function add(address: string, label: string, iso?: string | null) {
    if (!iso || !Number.isFinite(Date.parse(iso)) || Date.parse(iso) < Date.parse(s.scannedAt)) return;
    events.push({ address, label: label.slice(0, 80), date: new Date(iso).toISOString() });
  }
  for (const w of s.evm)
    for (const p of w.protocols)
      if (p.isLocked || (p.lockedUsd || 0) > 0)
        for (const date of p.unlockDates || [p.unlockIso])
          add(w.address, `${p.chainName} · ${p.name}`, date);
  for (const w of s.solana) {
    if (w.jupLock?.isUnstaking && !w.jupLock.isClaimableNow)
      add(w.address, "Solana · JUP", w.jupLock.unlockIso);
    for (const p of w.protocolPositions)
      if (p.isLocked) add(w.address, `Solana · ${p.protocol}`, p.unlockIso);
  }
  for (const w of s.cosmos)
    if (w.unbondingAmount > 0)
      add(w.address, `${w.chainName} · Next unbonding`, w.nextUnbondCompletionIso);
  return [...new Map(events.map((e) => [JSON.stringify(e), e])).values()].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
}

export function calendar(events: Unlock[]) {
  const date = (iso: string) =>
    new Date(iso)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const text = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/[\\,;]/g, "\\$&");
  const now = date(new Date().toISOString());
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Unbury//Unlocks//EN",
    ...events.flatMap((e, i) => [
      "BEGIN:VEVENT",
      `UID:${date(e.date)}-${i}-${text(e.address.slice(-10))}@unbury`,
      `DTSTAMP:${now}`,
      `DTSTART:${date(e.date)}`,
      `SUMMARY:Check unlock - ${text(e.label)}`,
      `DESCRIPTION:Verify availability before claiming. Wallet ending ${text(e.address.slice(-6))}`,
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

export function snapshot(job: ScanJob, s: UnifiedScanSummary): Snapshot | null {
  const parsed = parsePublicAddressList(job.inputs.join("\n"));
  if (
    job.remaining.length ||
    parsed.seedWarning ||
    !parsed.addresses.length ||
    parsed.addresses.length !== s.totalAddresses
  )
    return null;
  const prefixes = { sui: "sui:", aptos: "apt:", starknet: "strk:" };
  const addresses = parsed.addresses
    .map((a) => (prefixes[a.ecosystem as keyof typeof prefixes] || "") + a.normalized)
    .sort();
  const claims = (s.recoveryReport?.priorityActions || [])
    .filter((a) => a.priority === "claim_now" && a.id !== "sol-rent-batch")
    .map((a) => a.id);
  for (const w of s.solana)
    for (const a of w.accounts) if (a.category === "empty_ata") claims.push("rent-" + a.pubkey);
  return {
    id: job.id,
    date: s.scannedAt,
    addresses,
    deep: job.deep,
    partial:
      !!scanIssues(s).length ||
      s.solana.some((w) => !!w.unpricedTokenCount) ||
      (job.deep &&
        [...s.evm, ...s.solana].some(
          (w) => !w.activityArchaeology?.enabled || w.activityArchaeology.partial,
        )),
    total: s.totalFoundUsd,
    claimable: s.claimableUsd,
    claims: [...new Set(claims)],
    unlocks: unlocks(s),
  };
}
export function diff(current: Snapshot, rows: Snapshot[]) {
  if (current.partial) return null;
  const previous = rows.find(
    (r) =>
      !r.partial &&
      r.id !== current.id &&
      r.date < current.date &&
      r.deep === current.deep &&
      r.addresses.join("\n") === current.addresses.join("\n"),
  );
  if (!previous) return null;
  const old = new Set(previous.claims);
  return {
    total: current.total - previous.total,
    claimable: current.claimable - previous.claimable,
    newClaims: current.claims.filter((id) => !old.has(id)).length,
  };
}
export function readHistory(): Snapshot[] | null {
  const raw = localStorage.getItem(historyKey);
  if (raw === null) return null;
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows)) throw new Error("Invalid history");
  return rows
    .filter(
      (r) =>
        r &&
        typeof r.id === "string" &&
        Number.isFinite(Date.parse(r.date)) &&
        Number.isFinite(r.total) &&
        Number.isFinite(r.claimable) &&
        Array.isArray(r.claims) &&
        Array.isArray(r.addresses) &&
        r.addresses.length > 0 &&
        r.addresses.every(
          (addr: unknown) =>
            typeof addr === "string" && parsePublicAddressList(addr).addresses.length === 1,
        ) &&
        Array.isArray(r.unlocks) &&
        r.unlocks.every(
          (u: Unlock) =>
            u &&
            typeof u.label === "string" &&
            typeof u.address === "string" &&
            Number.isFinite(Date.parse(u.date)),
        ),
    )
    .slice(0, 20);
}

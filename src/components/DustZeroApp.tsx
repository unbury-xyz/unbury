"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Github,
  PencilLine,
  Plus,
  ShieldCheck,
  X,
} from "lucide-react";
import { parsePublicAddressList } from "@/lib/address";
import {
  buildByokHeaders,
  hasArchiveByok,
  hasByokRpc,
  loadByokRpc,
  type ByokRpcConfig,
} from "@/lib/byok";
import type { RecoveryActionItem, UnifiedScanSummary } from "@/lib/types";
import { Scanner, ScannerIntro } from "./Scanner";
import {
  AptosIcon,
  BtcIcon,
  CosmosIcon,
  EthIcon,
  SolIcon,
  StarknetIcon,
  SuiIcon,
} from "./ChainIcons";
import { FeeTransparencyModal } from "./FeeTransparencyModal";
import { HeaderNav, type AppTab } from "./HeaderNav";
import { ProPassModal, type ProStatusData } from "./ProPassModal";
import { RecoveryAdvisorCard } from "./RecoveryAdvisorCard";
import { RpcSettingsModal } from "./RpcSettingsModal";
import { ScanResultsView, type EcoTab } from "./ScanResultsView";
import { ScanTelemetryStage, type TelemetryJob } from "./ScanTelemetryStage";
import { ScanHistory } from "./ScanHistory";
import { TreasureCard } from "./TreasureCard";
import { TurnstileGuard } from "./TurnstileGuard";

import { mergeSummaries } from "@/lib/recovery";
import { persistJob, restoreJob, retryJob, type ScanJob } from "@/lib/scan-session";
import { Coverage } from "./Coverage";

function WorkspaceSkeleton({ label }: { label: string }) {
  return (
    <div
      className="dz-surface rounded-2xl p-6 space-y-4 animate-pulse"
      role="status"
      aria-busy="true"
      aria-label={label}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-5 w-44 rounded bg-white/[0.07]" />
          <div className="h-3 w-72 max-w-full rounded bg-white/[0.04]" />
        </div>
        <div className="h-8 w-36 rounded-lg bg-white/[0.06]" />
      </div>
      <div className="h-44 rounded-xl bg-canvas border border-white/[0.06]" />
    </div>
  );
}

const SweepWorkspace = dynamic(
  () => import("./SweepWorkspace").then((m) => m.SweepWorkspace),
  {
    ssr: false,
    loading: () => <WorkspaceSkeleton label="Loading wallet workspace" />,
  },
);

const CashOut = dynamic(() => import("./CashOut").then((m) => m.CashOut), {
  ssr: false,
  loading: () => <WorkspaceSkeleton label="Loading exchange deposit workspace" />,
});

const LocalFarmSection = dynamic(
  () => import("./LocalFarmSection").then((m) => m.LocalFarmSection),
  {
    ssr: false,
    loading: () => <WorkspaceSkeleton label="Loading local batch workspace" />,
  },
);

const TURNSTILE_SITE_KEY = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "").trim();

const DOMAIN_TOKEN_RE = /^[a-z0-9][a-z0-9-]*\.(eth|sol|sui|stark|apt|btc|bnb|base\.eth)$/i;

const PUBLIC_DEMO_ADDRESSES = [
  "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
  "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg",
  "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
].join("\n");

export function DustZeroApp() {
  const [activeTab, setActiveTab] = useState<AppTab>("recover");
  const [recoverView, setRecoverView] = useState<"scan" | "claim">("scan");
  const [emptySubMode, setEmptySubMode] = useState<"single" | "batch">("single");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [preferredSweepEco, setPreferredSweepEco] = useState<"solana" | "evm" | "starknet">("evm");
  const [preferredSweepAddress, setPreferredSweepAddress] = useState<string | undefined>(undefined);
  const [resultsTabRequest, setResultsTabRequest] = useState<EcoTab | null>(null);
  const [inputText, setInputText] = useState("");
  const [approvedPublicInput, setApprovedPublicInput] = useState("");
  const [deepHistory, setDeepHistory] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [scanStartedAt, setScanStartedAt] = useState(0);
  const [scanWave, setScanWave] = useState<{ current: number; total: number }>({
    current: 1,
    total: 1,
  });
  const [telemetryJobs, setTelemetryJobs] = useState<TelemetryJob[]>([]);
  const [scanError, setScanError] = useState("");
  const [scanNeedsUpgrade, setScanNeedsUpgrade] = useState(false);
  const [pending, setPending] = useState<ScanJob | null>(null);
  const [lastJob, setLastJob] = useState<ScanJob | null>(null);
  const [summary, setSummary] = useState<UnifiedScanSummary | null>(null);
  const [byok, setByok] = useState<ByokRpcConfig>({
    alchemyKey: "",
    solanaRpcUrl: "",
    openseaApiKey: "",
  });
  const [serverQuotaPerDay, setServerQuotaPerDay] = useState(0);
  const [proStatus, setProStatus] = useState<ProStatusData | null>(null);
  const [proModalOpen, setProModalOpen] = useState(false);
  const [proJustActivated, setProJustActivated] = useState(false);
  const [rpcModalOpen, setRpcModalOpen] = useState(false);
  const [feeModalOpen, setFeeModalOpen] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);
  const [humanVerified, setHumanVerified] = useState(!TURNSTILE_SITE_KEY);

  const [statusState, setStatusState] = useState<"checking" | "ready" | "failed">("checking");
  const statusRequest = useRef<AbortController | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const footerDetailsRef = useRef<HTMLDivElement>(null);
  const footerScanDetailsRef = useRef<HTMLDetailsElement>(null);
  const footerPrivacyDetailsRef = useRef<HTMLDetailsElement>(null);

  const refreshProStatus = useCallback(async () => {
    statusRequest.current?.abort();
    const request = new AbortController();
    statusRequest.current = request;
    setStatusState("checking");
    const timeout = window.setTimeout(() => request.abort(), 10000);
    try {
      const response = await fetch("/api/pro/status", {
        cache: "no-store",
        signal: request.signal,
      });
      if (!response.ok) throw new Error("Status unavailable");
      const data: ProStatusData = await response.json();
      if (
        !data?.plan ||
        !data.rails ||
        typeof data.paymentAvailable !== "boolean" ||
        typeof data.archiveAvailable !== "boolean" ||
        typeof data.active !== "boolean"
      ) {
        throw new Error("Incomplete pass status");
      }
      if (statusRequest.current === request) {
        setProStatus(data);
        setStatusState("ready");
      }
    } catch {
      if (statusRequest.current === request) setStatusState("failed");
    } finally {
      window.clearTimeout(timeout);
    }
  }, []);

  useEffect(() => {
    void refreshProStatus();
    return () => {
      statusRequest.current?.abort();
      statusRequest.current = null;
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
    };
  }, [refreshProStatus]);

  useEffect(() => {
    setByok(loadByokRpc());
    setPending(restoreJob());
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (typeof d?.deepHistoryServerQuotaPerDay === "number") {
          setServerQuotaPerDay(d.deepHistoryServerQuotaPerDay);
        }
        if (typeof d?.humanVerified === "boolean") {
          setHumanVerified(d.humanVerified);
        }
      })
      .catch(() => {});
  }, []);

  // Outside-click + Escape handler for footer <details> popovers ("What we scan" & "Privacy & support")
  useEffect(() => {
    const closeFooterPopovers = () => {
      if (footerScanDetailsRef.current?.open) footerScanDetailsRef.current.open = false;
      if (footerPrivacyDetailsRef.current?.open) footerPrivacyDetailsRef.current.open = false;
    };
    const onPointerDown = (e: PointerEvent) => {
      const el = footerDetailsRef.current;
      if (el && e.target instanceof Node && !el.contains(e.target)) {
        closeFooterPopovers();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeFooterPopovers();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const liveParsed = useMemo(() => parsePublicAddressList(inputText), [inputText]);
  const totalCount = liveParsed.addresses.length;
  const byokActive = hasByokRpc(byok);
  const archiveByokActive = hasArchiveByok(byok);
  const paymentAvailable = proStatus?.paymentAvailable ?? false;
  const needsTurnstile = Boolean(TURNSTILE_SITE_KEY) && !humanVerified && !proStatus?.active;

  const hasDomainInput = useMemo(() => {
    if (!inputText.trim() || liveParsed.rejectedCount === 0) return false;
    return inputText
      .split(/[\s,;|\t\r\n]+/)
      .some((tok) => DOMAIN_TOKEN_RE.test(tok.trim()));
  }, [inputText, liveParsed.rejectedCount]);

  const hasRawHex64 = useMemo(
    () => liveParsed.addresses.some((a) => a.ecosystem === "hex64" && a.raw.length === 66),
    [liveParsed.addresses],
  );

  const detectedCounts = useMemo(() => {
    const counts = {
      evm: 0,
      solana: 0,
      bitcoin: 0,
      starknet: 0,
      sui: 0,
      aptos: 0,
      cosmos: 0,
    };
    for (const a of liveParsed.addresses) {
      if (a.ecosystem === "hex64") {
        counts.starknet++;
        counts.sui++;
        counts.aptos++;
      } else if (a.ecosystem in counts) {
        counts[a.ecosystem as keyof typeof counts]++;
      }
    }
    return counts;
  }, [liveParsed]);

  const networks = [
    { key: "evm", label: "EVM", Icon: EthIcon },
    { key: "solana", label: "Solana", Icon: SolIcon },
    { key: "bitcoin", label: "Bitcoin", Icon: BtcIcon },
    { key: "starknet", label: "Starknet", Icon: StarknetIcon },
    { key: "sui", label: "Sui", Icon: SuiIcon },
    { key: "aptos", label: "Aptos", Icon: AptosIcon },
    { key: "cosmos", label: "Cosmos", Icon: CosmosIcon },
  ] as const;

  const cancelScan = useCallback(() => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setScanning(false);
    setScanError("");
  }, []);

  const runScan = async (
    overrideText?: string,
    overrideDeep?: boolean,
    resume?: ScanJob,
    preApproved = false,
  ) => {
    const payloadText = overrideText ?? inputText;
    const useDeep = overrideDeep ?? false;
    setDeepHistory(useDeep);
    const check = parsePublicAddressList(payloadText);

    if (check.seedWarning) {
      setScanError("Never paste seed phrases or private keys here. Public addresses only.");
      return;
    }
    if (
      !preApproved &&
      check.addresses.some((a) => a.ecosystem === "hex64" && a.raw.length === 66) &&
      approvedPublicInput !== payloadText
    ) {
      if (payloadText !== inputText) setInputText(payloadText);
      setScanError(
        "Pick Sui, Aptos, Starknet, or confirm the 32-byte address is public inside the box above.",
      );
      return;
    }
    if (check.addresses.length === 0) {
      setScanError("Enter at least one valid public address.");
      return;
    }
    if (needsTurnstile && !turnstileToken) {
      setScanError("Complete the Cloudflare verification check below before scanning.");
      return;
    }

    if (!proStatus?.active && check.addresses.length > (proStatus?.plan.freeMaxWallets || 5)) {
      setScanError(
        paymentAvailable
          ? "This list exceeds the free wallet limit. Select fewer wallets or unlock Deep Pass."
          : "Free scans support up to 5 wallets per batch. Trim your list or restore an existing pass.",
      );
      setScanNeedsUpgrade(paymentAvailable);
      return;
    }
    if (!resume && check.addresses.length > (proStatus?.plan.proMaxWallets || 50)) {
      setScanError("Split this list into batches of at most 50 public addresses.");
      return;
    }
    const billable = check.addresses.filter(
      (a) => a.ecosystem === "evm" || a.ecosystem === "solana",
    ).length;
    if (
      !resume &&
      useDeep &&
      proStatus?.active &&
      !archiveByokActive &&
      billable > (proStatus.pass?.creditsRemaining || 0)
    ) {
      setScanError(`This list needs up to ${billable} credits. Select fewer archive addresses.`);
      return;
    }
    if (resume && Date.now() - resume.created >= 86400000) {
      setScanError("Resume window expired. Start a new scan.");
      return;
    }

    // Abort any prior in-flight scan before starting a new one
    scanAbortRef.current?.abort();
    const ac = new AbortController();
    scanAbortRef.current = ac;

    const countByEco = (addrs: ReturnType<typeof parsePublicAddressList>["addresses"]) => {
      const hexC = addrs.filter((a) => a.ecosystem === "hex64").length;
      return {
        evm: addrs.filter((a) => a.ecosystem === "evm").length,
        solana: addrs.filter((a) => a.ecosystem === "solana").length,
        bitcoin: addrs.filter((a) => a.ecosystem === "bitcoin").length,
        starknet: addrs.filter((a) => a.ecosystem === "starknet").length + hexC,
        sui: addrs.filter((a) => a.ecosystem === "sui").length + hexC,
        aptos: addrs.filter((a) => a.ecosystem === "aptos").length + hexC,
        cosmos: addrs.filter((a) => a.ecosystem === "cosmos").length,
      } as Record<string, number>;
    };

    const totalEcoCounts = countByEco(check.addresses);
    const initialJobs: TelemetryJob[] = [];
    if (totalEcoCounts.evm)
      initialJobs.push({ key: "evm", label: "EVM 100+ & DeFi", count: totalEcoCounts.evm, doneCount: 0, status: "probing" });
    if (totalEcoCounts.solana)
      initialJobs.push({ key: "solana", label: "Solana Rent & PDAs", count: totalEcoCounts.solana, doneCount: 0, status: "probing" });
    if (totalEcoCounts.bitcoin)
      initialJobs.push({ key: "bitcoin", label: "Bitcoin UTXOs", count: totalEcoCounts.bitcoin, doneCount: 0, status: "probing" });
    if (totalEcoCounts.starknet)
      initialJobs.push({ key: "starknet", label: "Starknet DeFi", count: totalEcoCounts.starknet, doneCount: 0, status: "probing" });
    if (totalEcoCounts.sui)
      initialJobs.push({ key: "sui", label: "Sui GraphQL", count: totalEcoCounts.sui, doneCount: 0, status: "probing" });
    if (totalEcoCounts.aptos)
      initialJobs.push({ key: "aptos", label: "Aptos Coins", count: totalEcoCounts.aptos, doneCount: 0, status: "probing" });
    if (totalEcoCounts.cosmos)
      initialJobs.push({ key: "cosmos", label: "Cosmos IBC", count: totalEcoCounts.cosmos, doneCount: 0, status: "probing" });

    setScanError("");
    setScanNeedsUpgrade(false);
    setRecoverView("scan");
    setTelemetryJobs(initialJobs);
    setScanCount(check.addresses.length);
    setScanStartedAt(Date.now());
    setScanWave({ current: 1, total: 1 });
    setScanning(true);

    const addrStrings = check.addresses.map((a) => a.raw);
    const job: ScanJob = resume || {
      id: crypto.randomUUID(),
      created: Date.now(),
      inputs: addrStrings,
      remaining: addrStrings,
      deep: useDeep,
      results: [],
    };
    setSummary(null);
    setLastJob(null);
    const waveSummaries = job.results.slice();
    const checkpoint = (remaining: string[]) => {
      const next = remaining.length ? { ...job, remaining, results: waveSummaries.slice() } : null;
      setPending(next);
      if (!persistJob(next) && next)
        setScanError("Tab storage is full. Resume in this window before reloading.");
    };
    checkpoint(addrStrings);

    let abortedByUser = false;
    try {
      const size = proStatus?.active
        ? useDeep
          ? 8
          : 10
        : Math.min(useDeep ? 5 : 10, proStatus?.plan.freeMaxWallets || 5);
      const waves: string[] = [];
      const waveCounts: Array<Record<string, number>> = [];
      for (let i = 0; i < addrStrings.length; i += size) {
        const chunkText = addrStrings.slice(i, i + size).join("\n");
        waves.push(chunkText);
        waveCounts.push(countByEco(parsePublicAddressList(chunkText).addresses));
      }
      setScanWave({ current: 1, total: waves.length });

      const cumulativeDoneByEco: Record<string, number> = {};

      for (let wIdx = 0; wIdx < waves.length; wIdx++) {
        if (ac.signal.aborted) {
          abortedByUser = true;
          break;
        }
        setScanWave({ current: wIdx + 1, total: waves.length });
        const waveSeenKeys = new Set<string>();
        const res = await fetch("/api/scan/stream", {
          method: "POST",
          signal: ac.signal,
          headers: {
            "content-type": "application/json",
            "x-scan-id": job.id,
            ...buildByokHeaders(byok, useDeep),
            ...(turnstileToken ? { "x-turnstile-token": turnstileToken } : {}),
          },
          body: JSON.stringify({ text: waves[wIdx], deepHistory: useDeep }),
        });

        const contentType = res.headers.get("content-type") || "";
        if (!res.ok || !contentType.includes("text/event-stream") || !res.body) {
          const errData = await res.json().catch(() => ({}));
          setScanError(errData?.error || "Scan failed");
          setScanNeedsUpgrade(Boolean(errData?.upgradeRequired) && paymentAvailable);
          if (errData?.turnstileRequired) {
            setHumanVerified(false);
            setTurnstileResetNonce((n) => n + 1);
          }
          break;
        }

        if (TURNSTILE_SITE_KEY) {
          setHumanVerified(true);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let waveSummary: UnifiedScanSummary | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split("\n\n");
          buffer = frames.pop() || "";

          for (const frame of frames) {
            const line = frame.split("\n").find((l) => l.startsWith("data: "));
            if (!line) continue;
            try {
              const evt = JSON.parse(line.slice(6)) as {
                type: string;
                key?: string;
                foundUsd?: number;
                detail?: string;
                elapsedMs?: number;
                summary?: UnifiedScanSummary;
                error?: string;
                jobs?: Array<{ key: string; label: string; count: number }>;
              };

              if (evt.type === "start" && Array.isArray(evt.jobs) && waves.length === 1) {
                setTelemetryJobs(
                  evt.jobs.map((j) => ({ ...j, doneCount: 0, status: "probing" as const })),
                );
              } else if (evt.type === "progress" && evt.key) {
                const key = evt.key;
                const increment = waveSeenKeys.has(key) ? 0 : waveCounts[wIdx]?.[key] || 0;
                waveSeenKeys.add(key);
                if (increment > 0) {
                  cumulativeDoneByEco[key] = (cumulativeDoneByEco[key] || 0) + increment;
                }
                const doneSoFar = cumulativeDoneByEco[key] || 0;
                setTelemetryJobs((prev) =>
                  prev.map((j) => {
                    if (j.key !== key) return j;
                    const nextDone = Math.min(j.count, Math.max(j.doneCount || 0, doneSoFar));
                    const isJobDone = waves.length === 1 || nextDone >= j.count;
                    return {
                      ...j,
                      doneCount: isJobDone ? j.count : nextDone,
                      status: isJobDone ? "done" : "probing",
                      foundUsd:
                        waves.length === 1
                          ? (evt.foundUsd ?? 0)
                          : (j.foundUsd || 0) + (evt.foundUsd ?? 0),
                      detail:
                        waves.length === 1
                          ? evt.detail
                          : `Batch ${wIdx + 1}/${waves.length} · ${nextDone}/${j.count} done${evt.detail ? ` · ${evt.detail}` : ""}`,
                      elapsedMs: evt.elapsedMs,
                    };
                  }),
                );
              } else if (evt.type === "complete" && evt.summary) {
                waveSummary = evt.summary;
              } else if (evt.type === "error") {
                setScanError(evt.error || "Scan failed");
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }

        if (waveSummary) {
          // Ensure every eco completed in this wave advances its doneCount & status immediately
          for (const [k, cnt] of Object.entries(waveCounts[wIdx] || {})) {
            if (cnt > 0 && !waveSeenKeys.has(k)) {
              cumulativeDoneByEco[k] = (cumulativeDoneByEco[k] || 0) + cnt;
            }
          }
          setTelemetryJobs((prev) =>
            prev.map((j) => {
              const doneSoFar = Math.min(j.count, Math.max(j.doneCount || 0, cumulativeDoneByEco[j.key] || 0));
              const isJobDone = wIdx === waves.length - 1 || doneSoFar >= j.count;
              if (doneSoFar === (j.doneCount || 0) && j.status === (isJobDone ? "done" : "probing")) {
                return j;
              }
              return {
                ...j,
                doneCount: isJobDone ? j.count : doneSoFar,
                status: isJobDone ? "done" : "probing",
                detail:
                  waves.length > 1 && !j.detail
                    ? `Batch ${wIdx + 1}/${waves.length} · ${doneSoFar}/${j.count} done`
                    : j.detail,
              };
            }),
          );
          waveSummaries.push(waveSummary);
          checkpoint(addrStrings.slice((wIdx + 1) * size));
          if (wIdx === waves.length - 1) setLastJob({ ...job, remaining: [], results: [] });
        } else if (!ac.signal.aborted) {
          setScanError((prev) => prev || "Connection interrupted. Resume the remaining addresses.");
          break;
        }
      }
    } catch (e) {
      if ((e as Error)?.name === "AbortError" || ac.signal.aborted) {
        abortedByUser = true;
      } else {
        setScanError(e instanceof Error ? e.message : "Network error");
      }
    } finally {
      if (scanAbortRef.current === ac) {
        scanAbortRef.current = null;
        if (!abortedByUser && waveSummaries.length) {
          setSummary(mergeSummaries(waveSummaries));
        }
        if (abortedByUser && waveSummaries.length === 0) {
          persistJob(null);
          setPending(null);
        }
        void refreshProStatus();
        setScanning(false);
      }
    }
  };

  const handleQuickSelectHex64 = (prefix: "sui:" | "apt:" | "strk:" | "all") => {
    setScanError("");
    if (prefix === "all") {
      setApprovedPublicInput(inputText);
      return;
    }
    const rewritten = inputText.replace(
      /(^|[\s,;|\t\r\n])(0x[a-fA-F0-9]{64})(?=$|[\s,;|\t\r\n])/g,
      (_, sep: string, addr: string) => `${sep}${prefix}${addr}`,
    );
    setApprovedPublicInput("");
    setInputText(rewritten);
  };

  const handleDeepResearchClick = () => {
    const canRunDeep =
      Boolean(proStatus?.active && (proStatus.pass?.creditsRemaining ?? 0) > 0) || archiveByokActive;
    if (!canRunDeep) {
      if (!paymentAvailable) {
        setRpcModalOpen(true);
      } else {
        setProModalOpen(true);
      }
      return;
    }
    if (totalCount === 0) {
      setScanError("Paste at least one public address to run Deep Research.");
      return;
    }
    void runScan(undefined, true);
  };

  const handleLoadDemo = () => {
    setInputText(PUBLIC_DEMO_ADDRESSES);
    setScanError("");
    void runScan(PUBLIC_DEMO_ADDRESSES, false, undefined, true);
  };

  const updateInput = (text: string) => {
    setApprovedPublicInput("");
    setInputText(text);
    setSummary(null);
    setLastJob(null);
    setScanError("");
    setScanNeedsUpgrade(false);
  };

  const startEditing = (text: string) => {
    updateInput(text);
    requestAnimationFrame(() => document.getElementById("dz-addr-input")?.focus());
  };

  const handleGoHome = () => {
    if (scanning) cancelScan();
    setActiveTab("recover");
    setRecoverView("scan");
    setSummary(null);
    setPreferredSweepAddress(undefined);
    setScanError("");
    setScanNeedsUpgrade(false);
    window.scrollTo(0, 0);
  };

  const handleRecoveryAction = (item: RecoveryActionItem) => {
    const act = item.internalAction;
    if (!act) return;
    if (act.kind === "claim") {
      setPreferredSweepEco(act.eco);
      setPreferredSweepAddress(act.address);
      setRecoverView("claim");
      window.scrollTo(0, 0);
      return;
    }
    if (act.kind === "nfts") {
      setResultsTabRequest("nfts");
      requestAnimationFrame(() => {
        document.getElementById("section-nfts")?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
      return;
    }
    if (act.kind === "scroll") {
      document.getElementById(act.targetId)?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }
  };

  const verification = needsTurnstile && (
    <TurnstileGuard
      siteKey={TURNSTILE_SITE_KEY}
      resetNonce={turnstileResetNonce}
      onToken={(tok) => {
        setTurnstileToken(tok);
        if (tok && scanError) setScanError("");
      }}
    />
  );

  const isScanner = activeTab === "recover" && recoverView === "scan";
  const selectTab = (tab: AppTab) => {
    setActiveTab(tab);
    if (tab === "recover") setRecoverView("scan");
    window.scrollTo(0, 0);
  };

  return (
    <div className="app">
      <HeaderNav
        activeTab={activeTab}
        onTabChange={selectTab}
        onGoHome={handleGoHome}
        onHistory={() => setHistoryOpen(true)}
        hasByok={byokActive}
        onOpenRpcModal={() => setRpcModalOpen(true)}
        proStatus={proStatus}
        paymentAvailable={paymentAvailable}
        onOpenProModal={() => setProModalOpen(true)}
      />

      <main className="wrap app-main">
        {isScanner && (
          <>
            <section className={summary ? "hero hero-compact" : "hero"}>
              <div className="hero-content">
                {!summary && <ScannerIntro />}
                {summary ? (
                  <>
                    <div className="workspace-heading">
                      <h1 className="workspace-title">Scan results</h1>
                      <div className="result-actions">
                        <button
                          type="button"
                          className="deep-btn"
                          onClick={() => startEditing(inputText)}
                        >
                          <PencilLine size={15} /> Edit addresses
                        </button>
                        <button
                          type="button"
                          className="primary-btn"
                          onClick={() => startEditing("")}
                        >
                          <Plus size={16} /> New scan
                        </button>
                      </div>
                    </div>
                    {verification}
                  </>
                ) : scanning ? (
                  <ScanTelemetryStage
                    jobs={telemetryJobs}
                    totalAddresses={scanCount}
                    deepResearch={deepHistory}
                    startedAt={scanStartedAt}
                    waveIndex={scanWave.current}
                    totalWaves={scanWave.total}
                    onCancel={cancelScan}
                  />
                ) : (
                  <Scanner
                    value={inputText}
                    count={totalCount}
                    limit={
                      proStatus?.active
                        ? proStatus.pass?.maxWallets || 50
                        : proStatus?.plan.freeMaxWallets || 5
                    }
                    passActive={Boolean(proStatus?.active)}
                    paymentAvailable={paymentAvailable}
                    credits={proStatus?.pass?.creditsRemaining}
                    archiveByok={archiveByokActive}
                    price={proStatus?.plan.priceUsd ?? 3}
                    error={Boolean(scanError || liveParsed.seedWarning)}
                    blocked={liveParsed.seedWarning || (needsTurnstile && !turnstileToken)}
                    rejectedCount={liveParsed.rejectedCount}
                    hasDomainInput={hasDomainInput}
                    hex64NeedsConfirm={hasRawHex64}
                    hex64Approved={approvedPublicInput === inputText}
                    onQuickSelectHex64={handleQuickSelectHex64}
                    onChange={updateInput}
                    onError={setScanError}
                    onStandard={() => void runScan(undefined, false)}
                    onDeep={handleDeepResearchClick}
                    onOpenRpc={() => setRpcModalOpen(true)}
                    onUpgrade={() => setProModalOpen(true)}
                    onDemo={handleLoadDemo}
                  >
                    {verification}
                  </Scanner>
                )}

                {liveParsed.seedWarning && (
                  <div role="alert" className="scan-message">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Seed phrase or private key blocked — never paste recovery words, raw hex/Base58
                      keys, or JSON keypairs into any website.
                    </span>
                  </div>
                )}

                {scanError && !liveParsed.seedWarning && (
                  <div role="alert" className="scan-message">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{scanError}</span>
                    </div>
                    {scanNeedsUpgrade && paymentAvailable && (
                      <button
                        type="button"
                        onClick={() => setProModalOpen(true)}
                        className="h-7 px-3 rounded-md bg-action hover:bg-action-hover text-slate-950 font-sans font-semibold text-xs cursor-pointer"
                      >
                        Unlock Deep ($3)
                      </button>
                    )}
                  </div>
                )}

                {!scanning && pending && (
                  <div className="p-3 rounded-lg border border-amber-300/25 text-amber-200 text-xs flex flex-wrap gap-3">
                    <span>
                      Incomplete · {pending.remaining.length} addresses left · progress saved in this
                      tab for up to 24h
                    </span>
                    <button
                      type="button"
                      className="underline cursor-pointer"
                      onClick={() => {
                        setInputText(pending.inputs.join("\n"));
                        void runScan(pending.remaining.join("\n"), pending.deep, pending, true);
                      }}
                    >
                      Resume scan
                    </button>
                    <button
                      type="button"
                      className="text-slate-300 hover:text-white cursor-pointer"
                      onClick={() => {
                        persistJob(null);
                        setPending(null);
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {proJustActivated && (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-500/12 border border-emerald-500/30 px-3.5 py-2 text-xs font-mono text-emerald-300">
                    <span>Deep Research Pass activated · 50 archive credits · 30 days</span>
                    <button
                      type="button"
                      aria-label="Dismiss pass activation banner"
                      onClick={() => setProJustActivated(false)}
                      className="w-6 h-6 rounded hover:bg-white/[0.1] text-emerald-200/80 hover:text-white inline-flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
              {!summary && (
                <div className="observatory" aria-hidden="true">
                  <img
                    src="/observatory.webp"
                    width={1760}
                    height={1240}
                    fetchPriority="high"
                    alt=""
                  />
                  <span className="observatory-caption">
                    <i /> FIG. 01 / SIGNAL ARRAY
                  </span>
                </div>
              )}
            </section>

            {!summary && (
              <section className="networks" aria-label="Supported ecosystems">
                <h2>Ecosystems</h2>
                <ul>
                  {networks.map(({ key, label, Icon }) => (
                    <li key={key} data-detected={detectedCounts[key] > 0 || undefined}>
                      <Icon />
                      {label}
                      {detectedCounts[key] > 0 && <span>{detectedCounts[key]}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        <ScanHistory
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          onOpen={() => setHistoryOpen(true)}
          job={lastJob}
          summary={summary}
          busy={scanning || !!pending}
          visible={isScanner}
          canWatch={
            isScanner &&
            !needsTurnstile &&
            !scanError &&
            !liveParsed.seedWarning &&
            lastJob?.inputs.join("\n") === liveParsed.addresses.map((a) => a.raw).join("\n")
          }
          onScan={(addresses, opts) => {
            if (!isScanner) selectTab("recover");
            const text = addresses.join("\n");
            setInputText(text);
            if (opts?.preApproved) setApprovedPublicInput(text);
            void runScan(text, false, undefined, Boolean(opts?.preApproved));
          }}
        />

        {isScanner && summary && !scanning && (
          <div className="workspace results space-y-7 dz-fade-up">
            {summary.deepHistoryNote && (
              <div className="rounded-xl bg-panel border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-slate-200">{summary.deepHistoryNote}</span>
                <div className="flex items-center gap-3 shrink-0">
                  {!proStatus?.active && paymentAvailable && (
                    <button
                      type="button"
                      onClick={() => setProModalOpen(true)}
                      className="h-7 px-3 rounded-md bg-action hover:bg-action-hover text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      Unlock Deep ($3)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setRpcModalOpen(true)}
                    className="font-mono text-slate-100 hover:text-white underline underline-offset-4 cursor-pointer"
                  >
                    Own RPC
                  </button>
                </div>
              </div>
            )}

            <Coverage
              s={summary}
              retry={
                lastJob
                  ? () => {
                      const job = retryJob(lastJob, summary);
                      if (job.remaining.length) {
                        void runScan(job.remaining.join("\n"), job.deep, job, true);
                      }
                    }
                  : undefined
              }
            />
            <TreasureCard
              summary={summary}
              onNewScan={() => startEditing("")}
              onOpenHistory={() => setHistoryOpen(true)}
              onClaimHidden={() => {
                const evmClaimWallet = summary.evm.find(
                  (e) =>
                    (e.hiddenPositions || []).some((h) => Boolean(h.claimAction)) ||
                    (e.airdrops || []).some(
                      (a) => a.status === "claimable" && !a.feeWarning && Boolean(a.claimAction),
                    ) ||
                    (e.protocols || []).some((p) => !p.isLocked && Boolean(p.withdrawAction)) ||
                    (e.stuckNonces || []).length > 0 ||
                    (e.nftOffers || []).some((o) => o.isLiveOffer && o.orderHash),
                );
                if (evmClaimWallet) {
                  setPreferredSweepEco("evm");
                  setPreferredSweepAddress(evmClaimWallet.address);
                } else if (summary.solana.length > 0) {
                  const solClaimWallet =
                    summary.solana.find(
                      (s) =>
                        s.reclaimableRentSol > 0 ||
                        (s.protocolPositions || []).some((p) => p.stakeAction?.kind === "withdraw"),
                    ) || summary.solana[0];
                  setPreferredSweepEco("solana");
                  setPreferredSweepAddress(solClaimWallet.address);
                } else {
                  setPreferredSweepEco("evm");
                  setPreferredSweepAddress(summary.evm[0]?.address);
                }
                setRecoverView("claim");
                window.scrollTo(0, 0);
              }}
              onEmptyWallet={() => {
                if (summary.solana.length > 0 && summary.evm.length === 0) {
                  setPreferredSweepEco("solana");
                  setPreferredSweepAddress(summary.solana[0].address);
                } else if (summary.evm.length > 0) {
                  setPreferredSweepEco("evm");
                  setPreferredSweepAddress(summary.evm[0].address);
                } else if (summary.starknet.length > 0) {
                  setPreferredSweepEco("starknet");
                  setPreferredSweepAddress(summary.starknet[0].address);
                }
                setEmptySubMode("single");
                selectTab("empty");
              }}
            />
            {summary.recoveryReport && (
              <RecoveryAdvisorCard
                report={summary.recoveryReport}
                walletAddresses={[
                  ...summary.evm.map((x) => `evm:${x.address.toLowerCase()}`),
                  ...summary.solana.map((x) => `sol:${x.address}`),
                  ...summary.bitcoin.map((x) => `btc:${x.address.toLowerCase()}`),
                  ...summary.starknet.map((x) => `strk:${x.address.toLowerCase()}`),
                  ...summary.sui.map((x) => `sui:${x.address.toLowerCase()}`),
                  ...summary.aptos.map((x) => `apt:${x.address.toLowerCase()}`),
                  ...summary.cosmos.map((x) => `cos:${x.address.toLowerCase()}`),
                ]}
                isProActive={Boolean(proStatus?.active)}
                paymentAvailable={paymentAvailable}
                onOpenProModal={() => setProModalOpen(true)}
                onOpenRpcModal={() => setRpcModalOpen(true)}
                onAction={handleRecoveryAction}
              />
            )}
            <ScanResultsView
              summary={summary}
              onOpenRpcModal={() => setRpcModalOpen(true)}
              activeTabOverride={resultsTabRequest}
              onTabOverrideHandled={() => setResultsTabRequest(null)}
              onClaimEcosystem={(eco, address) => {
                setPreferredSweepEco(eco);
                setPreferredSweepAddress(address);
                setRecoverView("claim");
                window.scrollTo(0, 0);
              }}
              onEmptyWallet={(eco, address) => {
                setPreferredSweepEco(eco);
                setPreferredSweepAddress(address);
                setEmptySubMode("single");
                selectTab("empty");
              }}
            />
          </div>
        )}

        {activeTab === "recover" && recoverView === "claim" && (
          <div className="workspace space-y-5">
            <button
              type="button"
              onClick={() => selectTab("recover")}
              className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-300 hover:text-white transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to scan results</span>
            </button>
            <SweepWorkspace
              mode="recover"
              initialSummary={summary}
              initialEco={preferredSweepEco}
              initialAddress={preferredSweepAddress}
              onSwitchToEmpty={() => {
                setEmptySubMode("single");
                selectTab("empty");
              }}
            />
          </div>
        )}

        {activeTab === "empty" && (
          <div className="workspace space-y-8">
            <div className="workspace-heading">
              <h1 className="workspace-title">Consolidate</h1>
              <div className="tool-nav" role="group" aria-label="Wallet source">
                <button
                  type="button"
                  aria-pressed={emptySubMode === "single"}
                  onClick={() => setEmptySubMode("single")}
                >
                  Browser wallet
                </button>
                <button
                  type="button"
                  aria-pressed={emptySubMode === "batch"}
                  onClick={() => setEmptySubMode("batch")}
                >
                  Local batch · 2–50
                </button>
              </div>
            </div>
            {emptySubMode === "single" ? (
              <SweepWorkspace
                mode="empty"
                initialSummary={summary}
                initialEco={preferredSweepEco}
                initialAddress={preferredSweepAddress}
              />
            ) : (
              <LocalFarmSection />
            )}
          </div>
        )}

        {activeTab === "cash" && (
          <div className="workspace cash-out dz-fade-up">
            <h1 className="workspace-title">Cash out</h1>
            <CashOut />
          </div>
        )}
      </main>

      <footer className="wrap site-footer">
        <div className="footer-links" ref={footerDetailsRef}>
          <a
            href={process.env.NEXT_PUBLIC_GITHUB_URL || "https://github.com/unbury-xyz/unbury"}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Github size={16} /> GitHub
          </a>
          <button type="button" onClick={() => setFeeModalOpen(true)}>
            Fee schedule
          </button>
          <details
            ref={footerScanDetailsRef}
            onToggle={(e) => {
              if (e.currentTarget.open && footerPrivacyDetailsRef.current?.open) {
                footerPrivacyDetailsRef.current.open = false;
              }
            }}
          >
            <summary>
              What we scan <ChevronDown size={14} />
            </summary>
            <div className="protocols">
              <p>
                <strong>Balances &amp; positions</strong>Tokens, staking, Safes, Hyperliquid, Lido
                and EigenLayer.
              </p>
              <p>
                <strong>Claims &amp; transfers</strong>Merkl rewards, Streamflow, Circle CCTP and
                Wormhole transfers, Uniswap v3 fees and Solana rent.
              </p>
              <p>
                <strong>NFTs &amp; bids</strong>OpenSea offers, Blur bidding pools and Magic Eden
                escrows.
              </p>
            </div>
          </details>
          <details
            ref={footerPrivacyDetailsRef}
            onToggle={(e) => {
              if (e.currentTarget.open && footerScanDetailsRef.current?.open) {
                footerScanDetailsRef.current.open = false;
              }
            }}
          >
            <summary>
              Privacy &amp; support <ChevronDown size={14} />
            </summary>
            <div className="protocols">
              <p>
                <strong>Read-only by design</strong>Scanning never asks for seed phrases or private
                keys. Public addresses are sent to public RPCs and blockchain indexers to fetch
                balances.
              </p>
              <p>
                <strong>Stays in this browser</strong>Local scan history and BYOK RPC keys are
                stored strictly in your browser&apos;s localStorage and never saved on Unbury
                servers.
              </p>
              <p>
                <strong>Payment recovery &amp; support</strong>Need help restoring a Deep Pass or
                reporting a bug? Open an issue on{" "}
                <a
                  href="https://github.com/unbury-xyz/unbury/issues"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  GitHub Issues
                </a>
                .
              </p>
            </div>
          </details>
        </div>
        <span>
          <ShieldCheck size={15} /> Non-custodial · Verify before signing
        </span>
      </footer>

      <ProPassModal
        open={proModalOpen}
        onClose={() => setProModalOpen(false)}
        status={proStatus}
        statusState={statusState}
        onRefresh={refreshProStatus}
        onOpenRpc={() => {
          setProModalOpen(false);
          setRpcModalOpen(true);
        }}
        onActivated={(autoStartDeep) => {
          void refreshProStatus();
          setProJustActivated(true);
          if (autoStartDeep && totalCount > 0 && !liveParsed.seedWarning) {
            void runScan(undefined, true);
          }
        }}
      />

      <RpcSettingsModal
        open={rpcModalOpen}
        onClose={() => setRpcModalOpen(false)}
        value={byok}
        onChange={setByok}
        serverQuotaPerDay={serverQuotaPerDay}
      />

      <FeeTransparencyModal open={feeModalOpen} onClose={() => setFeeModalOpen(false)} />
    </div>
  );
}

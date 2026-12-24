"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Github,
  PencilLine,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { parsePublicAddressList } from "@/lib/address";
import {
  buildByokHeaders,
  hasArchiveByok,
  hasByokRpc,
  loadByokRpc,
  type ByokRpcConfig,
} from "@/lib/byok";
import type { UnifiedScanSummary } from "@/lib/types";
import { Scanner, ScannerIntro } from "./Scanner";
import { AptosIcon, BtcIcon, CosmosIcon, EthIcon, SolIcon, StarknetIcon, SuiIcon } from "./ChainIcons";
import { FeeTransparencyModal } from "./FeeTransparencyModal";
import { HeaderNav, type AppTab } from "./HeaderNav";
import { LocalFarmSection } from "./LocalFarmSection";
import { ProPassModal, type ProStatusData } from "./ProPassModal";
import { RecoveryAdvisorCard } from "./RecoveryAdvisorCard";
import { RpcSettingsModal } from "./RpcSettingsModal";
import { ScanResultsView } from "./ScanResultsView";
import { ScanTelemetryStage, type TelemetryJob } from "./ScanTelemetryStage";
import { ScanHistory } from "./ScanHistory";
import { CashOut } from "./CashOut";
import { SweepWorkspace } from "./SweepWorkspace";
import { TreasureCard } from "./TreasureCard";
import { TurnstileGuard } from "./TurnstileGuard";

import { mergeSummaries } from "@/lib/recovery";
import { persistJob, restoreJob, retryJob, type ScanJob } from "@/lib/scan-session";
import { Coverage } from "./Coverage";

const TURNSTILE_SITE_KEY = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "").trim();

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
  const [inputText, setInputText] = useState("");
  const [approvedPublicInput, setApprovedPublicInput] = useState("");
  const [deepHistory, setDeepHistory] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [scanStartedAt, setScanStartedAt] = useState(0);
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
  const refreshProStatus = useCallback(async () => {
    statusRequest.current?.abort();
    const request = new AbortController();
    statusRequest.current = request;
    setStatusState("checking");
    const timeout = window.setTimeout(() => request.abort(), 10000);
    try {
      const response = await fetch("/api/pro/status", { cache: "no-store", signal: request.signal });
      if (!response.ok) throw new Error("Status unavailable");
      const data: ProStatusData = await response.json();
      if (!data?.plan || !data.rails || typeof data.paymentAvailable !== "boolean" ||
          typeof data.archiveAvailable !== "boolean" || typeof data.active !== "boolean") {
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

  const liveParsed = useMemo(() => parsePublicAddressList(inputText), [inputText]);
  const totalCount = liveParsed.addresses.length;
  const byokActive = hasByokRpc(byok);
  const archiveByokActive = hasArchiveByok(byok);
  const needsTurnstile = Boolean(TURNSTILE_SITE_KEY) && !humanVerified && !proStatus?.active;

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

  const runScan = async (overrideText?: string, overrideDeep?: boolean, resume?: ScanJob) => {
    const payloadText = overrideText ?? inputText;
    const useDeep = overrideDeep ?? false;
    setDeepHistory(useDeep);
    const check = parsePublicAddressList(payloadText);

    if (check.seedWarning) {
      setScanError("Never paste seed phrases or private keys here. Public addresses only.");
      return;
    }
    if (check.addresses.some((a) => a.ecosystem === "hex64" && a.raw.length === 66) &&
        approvedPublicInput !== payloadText) {
      if (payloadText !== inputText) setInputText(payloadText);
      setScanError("Confirm the 32-byte value is a public address before scanning.");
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
        "This list exceeds the free wallet limit. Select fewer wallets or restore your pass.",
      );
      setScanNeedsUpgrade(true);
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
    const initialJobs: TelemetryJob[] = [];
    const evmC = check.addresses.filter((a) => a.ecosystem === "evm").length;
    const solC = check.addresses.filter((a) => a.ecosystem === "solana").length;
    const btcC = check.addresses.filter((a) => a.ecosystem === "bitcoin").length;
    const hexC = check.addresses.filter((a) => a.ecosystem === "hex64").length;
    const snC = check.addresses.filter((a) => a.ecosystem === "starknet").length + hexC;
    const suiC = check.addresses.filter((a) => a.ecosystem === "sui").length + hexC;
    const aptC = check.addresses.filter((a) => a.ecosystem === "aptos").length + hexC;
    const cosC = check.addresses.filter((a) => a.ecosystem === "cosmos").length;
    if (evmC) initialJobs.push({ key: "evm", label: "EVM 100+ & DeFi", count: evmC, status: "probing" });
    if (solC)
      initialJobs.push({ key: "solana", label: "Solana Rent & PDAs", count: solC, status: "probing" });
    if (btcC)
      initialJobs.push({ key: "bitcoin", label: "Bitcoin UTXOs", count: btcC, status: "probing" });
    if (snC)
      initialJobs.push({ key: "starknet", label: "Starknet DeFi", count: snC, status: "probing" });
    if (suiC) initialJobs.push({ key: "sui", label: "Sui GraphQL", count: suiC, status: "probing" });
    if (aptC) initialJobs.push({ key: "aptos", label: "Aptos Coins", count: aptC, status: "probing" });
    if (cosC) initialJobs.push({ key: "cosmos", label: "Cosmos IBC", count: cosC, status: "probing" });

    setScanError("");
    setScanNeedsUpgrade(false);
    setRecoverView("scan");
    setTelemetryJobs(initialJobs);
    setScanCount(check.addresses.length);
    setScanStartedAt(Date.now());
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
    try {
      const size = proStatus?.active
        ? useDeep
          ? 8
          : 10
        : Math.min(useDeep ? 5 : 10, proStatus?.plan.freeMaxWallets || 5);
      const waves: string[] = [];
      for (let i = 0; i < addrStrings.length; i += size)
        waves.push(addrStrings.slice(i, i + size).join("\n"));
      for (let wIdx = 0; wIdx < waves.length; wIdx++) {
        const res = await fetch("/api/scan/stream", {
          method: "POST",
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
          setScanNeedsUpgrade(Boolean(errData?.upgradeRequired));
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
                setTelemetryJobs(evt.jobs.map((j) => ({ ...j, status: "probing" as const })));
              } else if (evt.type === "progress" && evt.key) {
                const isLastWave = wIdx === waves.length - 1;
                setTelemetryJobs((prev) =>
                  prev.map((j) =>
                    j.key === evt.key
                      ? {
                          ...j,
                          status: isLastWave ? "done" : "probing",
                          foundUsd:
                            waves.length === 1
                              ? (evt.foundUsd ?? 0)
                              : (j.foundUsd || 0) + (evt.foundUsd ?? 0),
                          detail:
                            waves.length === 1
                              ? evt.detail
                              : `Batch ${wIdx + 1}/${waves.length} · ${evt.detail || "synced"}`,
                          elapsedMs: evt.elapsedMs,
                        }
                      : j,
                  ),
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
          waveSummaries.push(waveSummary);
          checkpoint(addrStrings.slice((wIdx + 1) * size));
          if (wIdx === waves.length - 1) setLastJob({ ...job, remaining: [], results: [] });
        } else {
          setScanError((prev) => prev || "Connection interrupted. Resume the remaining addresses.");
          break;
        }
      }
    } catch (e) {
      setScanError(e instanceof Error ? e.message : "Network error");
    } finally {
      if (waveSummaries.length) setSummary(mergeSummaries(waveSummaries));
      refreshProStatus();
      setScanning(false);
    }
  };

  const handleDeepResearchClick = () => {
    const canRunDeep =
      Boolean(proStatus?.active && (proStatus.pass?.creditsRemaining ?? 0) > 0) || archiveByokActive;
    if (!canRunDeep) {
      setProModalOpen(true);
      return;
    }
    if (totalCount === 0) {
      setScanError("Paste at least one public address to run Deep Research.");
      return;
    }
    runScan(undefined, true);
  };

  const handleLoadDemo = () => {
    setInputText(PUBLIC_DEMO_ADDRESSES);
    setScanError("");
    runScan(PUBLIC_DEMO_ADDRESSES, false);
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
        onHistory={() => setHistoryOpen(true)}
        hasByok={byokActive}
        onOpenRpcModal={() => setRpcModalOpen(true)}
        proStatus={proStatus}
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
                        <button type="button" className="primary-btn" onClick={() => startEditing("")}>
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
                    credits={proStatus?.pass?.creditsRemaining}
                    archiveByok={archiveByokActive}
                    price={proStatus?.plan.priceUsd ?? 3}
                    error={Boolean(scanError || liveParsed.seedWarning)}
                    blocked={liveParsed.seedWarning || (needsTurnstile && !turnstileToken)}
                    onChange={updateInput}
                    onError={setScanError}
                    onStandard={() => runScan(undefined, false)}
                    onDeep={handleDeepResearchClick}
                    onUpgrade={() => setProModalOpen(true)}
                    onDemo={handleLoadDemo}
                  >
                    {verification}
                  </Scanner>
                )}

                {!scanning && !summary && !liveParsed.seedWarning &&
                  liveParsed.addresses.some((a) => a.ecosystem === "hex64" && a.raw.length === 66) && (
                    <label className="flex items-start gap-2 text-xs text-amber-200 mt-3 cursor-pointer">
                      <input type="checkbox" checked={approvedPublicInput === inputText}
                        onChange={(e) => {
                          setApprovedPublicInput(e.target.checked ? inputText : "");
                          setScanError("");
                        }} />
                      <span>I confirm these 32-byte values are public wallet addresses. Private keys can look identical.
                        Use sui:, apt: or strk: to scan a specific network.</span>
                    </label>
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
                    {scanNeedsUpgrade && (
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
                      Incomplete · {pending.remaining.length} addresses left · progress saved in this tab
                      for up to 24h
                    </span>
                    <button
                      className="underline"
                      onClick={() => {
                        setInputText(pending.inputs.join("\n"));
                        runScan(pending.remaining.join("\n"), pending.deep, pending);
                      }}
                    >
                      Resume scan
                    </button>
                    <button
                      className="text-slate-300"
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
                      onClick={() => setProJustActivated(false)}
                      className="text-emerald-200/70 hover:text-white cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>
              {!summary && (
                <div className="observatory" aria-hidden="true">
                  <img src="/observatory.webp" width={1760} height={1240} fetchPriority="high" alt="" />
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
          onScan={(addresses) => {
            if (!isScanner) selectTab("recover");
            const text = addresses.join("\n");
            setInputText(text);
            runScan(text, false);
          }}
        />

        {isScanner && summary && !scanning && (
          <div className="workspace results space-y-7 dz-fade-up">
            {summary.deepHistoryNote && (
              <div className="rounded-xl bg-panel border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-indigo-100/82">{summary.deepHistoryNote}</span>
                <div className="flex items-center gap-3 shrink-0">
                  {!proStatus?.active && (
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
                    className="font-mono text-slate-200 hover:text-white underline underline-offset-4 cursor-pointer"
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
                      if (job.remaining.length) runScan(job.remaining.join("\n"), job.deep, job);
                    }
                  : undefined
              }
            />
            <TreasureCard
              summary={summary}
              onClaimHidden={() => {
                const hasEvmClaim = summary.evm.some(
                  (e) =>
                    (e.hiddenPositions || []).some((h) => Boolean(h.claimAction)) ||
                    (e.airdrops || []).some((a) => Boolean(a.claimAction)) ||
                    (e.protocols || []).some((p) => !p.isLocked && Boolean(p.withdrawAction)) ||
                    (e.nftOffers || []).some((o) => o.isLiveOffer && o.orderHash),
                );
                if (hasEvmClaim) {
                  setPreferredSweepEco("evm");
                } else if (summary.solana.length > 0) {
                  setPreferredSweepEco("solana");
                } else {
                  setPreferredSweepEco("evm");
                }
                setRecoverView("claim");
                window.scrollTo(0, 0);
              }}
              onEmptyWallet={() => {
                if (summary.solana.length > 0 && summary.evm.length === 0) {
                  setPreferredSweepEco("solana");
                } else if (summary.evm.length > 0) {
                  setPreferredSweepEco("evm");
                } else if (summary.starknet.length > 0) {
                  setPreferredSweepEco("starknet");
                }
                setEmptySubMode("single");
                selectTab("empty");
              }}
            />
            {summary.recoveryReport && (
              <RecoveryAdvisorCard
                report={summary.recoveryReport}
                isProActive={Boolean(proStatus?.active)}
                onOpenProModal={() => setProModalOpen(true)}
              />
            )}
            <ScanResultsView
              summary={summary}
              onOpenRpcModal={() => setRpcModalOpen(true)}
              onClaimEcosystem={(eco) => {
                setPreferredSweepEco(eco);
                setRecoverView("claim");
                window.scrollTo(0, 0);
              }}
              onEmptyWallet={(eco) => {
                setPreferredSweepEco(eco);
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
              className="inline-flex items-center gap-1.5 text-xs font-mono text-indigo-100/82 hover:text-white transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to scan results</span>
            </button>
            <SweepWorkspace
              mode="recover"
              initialSummary={summary}
              initialEco={preferredSweepEco}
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
              <h1 className="workspace-title">Empty wallet</h1>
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
              <SweepWorkspace mode="empty" initialSummary={summary} initialEco={preferredSweepEco} />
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
        <div className="footer-links">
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
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") e.currentTarget.open = false;
            }}
          >
            <summary>
              What we scan <ChevronDown size={14} />
            </summary>
            <div className="protocols">
              <p>
                <strong>Balances &amp; positions</strong>Tokens, staking, Safes, Hyperliquid, Lido and
                EigenLayer.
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
          refreshProStatus();
          setProJustActivated(true);
          if (autoStartDeep && totalCount > 0 && !liveParsed.seedWarning) {
            runScan(undefined, true);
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

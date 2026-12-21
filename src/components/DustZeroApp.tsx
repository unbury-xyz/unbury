"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, ShieldCheck, Sparkles } from "lucide-react";
import { parsePublicAddressList } from "@/lib/address";
import {
  buildByokHeaders,
  hasArchiveByok,
  hasByokRpc,
  loadByokRpc,
  type ByokRpcConfig,
} from "@/lib/byok";
import type { UnifiedScanSummary } from "@/lib/types";
import { CornerTicks, RadarBackdrop } from "./BrandMark";
import { CyberSpiderScroll } from "./CyberSpiderScroll";
import { ProtocolTicker } from "./ProtocolTicker";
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

import {mergeSummaries} from "@/lib/recovery";
import {persistJob,restoreJob,retryJob,type ScanJob} from "@/lib/scan-session";
import {Coverage} from "./Coverage";

const TURNSTILE_SITE_KEY = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "").trim();

const PUBLIC_DEMO_ADDRESSES = [
  "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
  "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg",
  "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
].join("\n");

export function DustZeroApp() {
  const [activeTab, setActiveTab] = useState<AppTab>("recover");
  const [recoverView, setRecoverView] = useState<"scan" | "claim">("scan");
  const [emptySubMode, setEmptySubMode] = useState<"single" | "batch" | "cash">("single");
  const [preferredSweepEco, setPreferredSweepEco] = useState<"solana" | "evm" | "starknet">("evm");
  const [inputText, setInputText] = useState("");
  const [deepHistory, setDeepHistory] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanStartedAt, setScanStartedAt] = useState(0);
  const [telemetryJobs, setTelemetryJobs] = useState<TelemetryJob[]>([]);
  const [scanError, setScanError] = useState("");
  const [scanNeedsUpgrade, setScanNeedsUpgrade] = useState(false);
  const [pending,setPending]=useState<ScanJob|null>(null);
  const [lastJob,setLastJob]=useState<ScanJob|null>(null);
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

  const refreshProStatus = () => {
    fetch("/api/pro/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setProStatus(d as ProStatusData);
      })
      .catch(() => {});
  };

  useEffect(() => {
    setByok(loadByokRpc());
    setPending(restoreJob());
    refreshProStatus();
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
  const needsTurnstile =
    Boolean(TURNSTILE_SITE_KEY) &&
    !humanVerified &&
    !proStatus?.active;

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

  const chainDock = [
    {
      key: "evm" as const,
      label: "EVM",
      Icon: EthIcon,
      count: detectedCounts.evm,
      glow: "hover:border-indigo-400/55 hover:bg-indigo-500/15 hover:shadow-[0_0_16px_rgba(129,140,248,0.28)]",
      activeCls: "border-indigo-400/70 bg-indigo-500/20 text-white shadow-[0_0_16px_rgba(129,140,248,0.3)]",
    },
    {
      key: "solana" as const,
      label: "Solana",
      Icon: SolIcon,
      count: detectedCounts.solana,
      glow: "hover:border-emerald-400/55 hover:bg-emerald-500/15 hover:shadow-[0_0_16px_rgba(52,211,153,0.28)]",
      activeCls: "border-emerald-400/70 bg-emerald-500/20 text-white shadow-[0_0_16px_rgba(52,211,153,0.3)]",
    },
    {
      key: "bitcoin" as const,
      label: "Bitcoin",
      Icon: BtcIcon,
      count: detectedCounts.bitcoin,
      glow: "hover:border-amber-400/55 hover:bg-amber-500/15 hover:shadow-[0_0_16px_rgba(251,191,36,0.28)]",
      activeCls: "border-amber-400/70 bg-amber-500/20 text-white shadow-[0_0_16px_rgba(251,191,36,0.3)]",
    },
    {
      key: "starknet" as const,
      label: "Starknet",
      Icon: StarknetIcon,
      count: detectedCounts.starknet,
      glow: "hover:border-fuchsia-400/55 hover:bg-fuchsia-500/15 hover:shadow-[0_0_16px_rgba(232,121,249,0.28)]",
      activeCls: "border-fuchsia-400/70 bg-fuchsia-500/20 text-white shadow-[0_0_16px_rgba(232,121,249,0.3)]",
    },
    {
      key: "sui" as const,
      label: "Sui",
      Icon: SuiIcon,
      count: detectedCounts.sui,
      glow: "hover:border-sky-400/55 hover:bg-sky-500/15 hover:shadow-[0_0_16px_rgba(56,189,248,0.28)]",
      activeCls: "border-sky-400/70 bg-sky-500/20 text-white shadow-[0_0_16px_rgba(56,189,248,0.3)]",
    },
    {
      key: "aptos" as const,
      label: "Aptos",
      Icon: AptosIcon,
      count: detectedCounts.aptos,
      glow: "hover:border-teal-400/55 hover:bg-teal-500/15 hover:shadow-[0_0_16px_rgba(45,212,191,0.28)]",
      activeCls: "border-teal-400/70 bg-teal-500/20 text-white shadow-[0_0_16px_rgba(45,212,191,0.3)]",
    },
    {
      key: "cosmos" as const,
      label: "Cosmos",
      Icon: CosmosIcon,
      count: detectedCounts.cosmos,
      glow: "hover:border-violet-400/55 hover:bg-violet-500/15 hover:shadow-[0_0_16px_rgba(167,139,250,0.28)]",
      activeCls: "border-violet-400/70 bg-violet-500/20 text-white shadow-[0_0_16px_rgba(167,139,250,0.3)]",
    },
  ];

  const runScan = async (overrideText?: string, overrideDeep?: boolean, resume?: ScanJob) => {
    const payloadText = overrideText ?? inputText;
    const useDeep = overrideDeep ?? false;
    setDeepHistory(useDeep);
    const check = parsePublicAddressList(payloadText);

    if (check.seedWarning) {
      setScanError("Never paste seed phrases or private keys here. Public addresses only.");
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

    if (!proStatus?.active && check.addresses.length>(proStatus?.plan.freeMaxWallets||5)) {
      setScanError("This list exceeds the free wallet limit. Select fewer wallets or restore your pass.");setScanNeedsUpgrade(true);return;
    }
    if (!resume && check.addresses.length > (proStatus?.plan.proMaxWallets || 50)) {
      setScanError("Split this list into batches of at most 50 public addresses."); return;
    }
    const billable=check.addresses.filter(a=>a.ecosystem==="evm" || a.ecosystem==="solana").length;
    if (!resume && useDeep && proStatus?.active && !archiveByokActive && billable > (proStatus.pass?.creditsRemaining||0)) {
      setScanError(`This list needs up to ${billable} credits. Select fewer archive addresses.`); return;
    }
    if (resume && Date.now()-resume.created>=86400000) { setScanError("Resume window expired. Start a new scan.");return; }
    // Seed initial live probe rows immediately so radar opens at frame 0 with zero dead delay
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
    if (solC) initialJobs.push({ key: "solana", label: "Solana Rent & PDAs", count: solC, status: "probing" });
    if (btcC) initialJobs.push({ key: "bitcoin", label: "Bitcoin UTXOs", count: btcC, status: "probing" });
    if (snC) initialJobs.push({ key: "starknet", label: "Starknet DeFi", count: snC, status: "probing" });
    if (suiC) initialJobs.push({ key: "sui", label: "Sui GraphQL", count: suiC, status: "probing" });
    if (aptC) initialJobs.push({ key: "aptos", label: "Aptos Coins", count: aptC, status: "probing" });
    if (cosC) initialJobs.push({ key: "cosmos", label: "Cosmos IBC", count: cosC, status: "probing" });

    setScanError("");
    setScanNeedsUpgrade(false);
    setRecoverView("scan");
    setTelemetryJobs(initialJobs);
    setScanStartedAt(Date.now());
    setScanning(true);

    const addrStrings=check.addresses.map(a=>a.raw);
    const job:ScanJob=resume||{id:crypto.randomUUID(),created:Date.now(),inputs:addrStrings,
      remaining:addrStrings,deep:useDeep,results:[]};
    setSummary(null);
    setLastJob(null);
    const waveSummaries=job.results.slice();
    const checkpoint=(remaining:string[])=>{
      const next=remaining.length?{...job,remaining,results:waveSummaries.slice()}:null;
      setPending(next);
      if (!persistJob(next) && next) setScanError("Tab storage is full. Resume in this window before reloading.");
    };
    checkpoint(addrStrings);
    try {
      const size=proStatus?.active ? (useDeep ? 8 : 10) : Math.min(useDeep?5:10,proStatus?.plan.freeMaxWallets||5);
      const waves:string[]=[];
      for(let i=0;i<addrStrings.length;i+=size) waves.push(addrStrings.slice(i,i+size).join("\n"));
      for (let wIdx = 0; wIdx < waves.length; wIdx++) {
        const res = await fetch("/api/scan/stream", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-scan-id":job.id,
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
            const line = frame
              .split("\n")
              .find((l) => l.startsWith("data: "));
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
                  evt.jobs.map((j) => ({ ...j, status: "probing" as const }))
                );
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
                      : j
                  )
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
          checkpoint(addrStrings.slice((wIdx+1)*size));
          if(wIdx===waves.length-1) setLastJob({...job,remaining:[],results:[]});
        } else {
          setScanError(prev=>prev||"Connection interrupted. Resume the remaining addresses.");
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
    if (liveParsed.seedWarning) return;
    const canRunDeep =
      Boolean(proStatus?.active && (proStatus.pass?.creditsRemaining ?? 0) > 0) ||
      archiveByokActive;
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

  return (
    <div className="min-h-screen flex flex-col bg-[#050714] text-slate-100 dz-stage relative overflow-x-clip">
      {/* Sleek Web3 On-Chain Orbital Radar Backdrop behind hero */}
      {activeTab === "recover" && recoverView === "scan" && !summary && <RadarBackdrop />}

      {/* Stylish Cyber-Spider rappelling along a glowing neon silk thread as you scroll */}
      <CyberSpiderScroll scanning={scanning} foundUsd={summary?.totalFoundUsd || 0} />

      <HeaderNav
        activeTab={activeTab}
        onTabChange={(next) => {
          setActiveTab(next);
          if (next === "recover") setRecoverView("scan");
        }}
        onOpenLocalBatch={() => {
          setActiveTab("empty");
          setEmptySubMode("batch");
        }}
        hasByok={byokActive}
        onOpenRpcModal={() => setRpcModalOpen(true)}
        proStatus={proStatus}
        onOpenProModal={() => setProModalOpen(true)}
      />

      <main className="relative z-10 flex-1 max-w-5xl w-full mx-auto px-5 py-7 sm:py-10 space-y-7">
        {/* === MODE 1: FIND HIDDEN (SAFE FOR MAIN WALLETS) === */}
        {activeTab === "recover" && recoverView === "scan" && (
          <>
            {/* Minimalist Hero — understood in 2 seconds */}
            <section
              className={`max-w-2xl mx-auto text-center space-y-3.5 ${summary ? "" : "pt-2"}`}
            >
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-sky-400/25 bg-sky-400/[0.07] text-[11px] font-mono text-sky-200/90">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Read-only · 0 keys · Safe for main wallets</span>
              </div>

              <h1 className="font-display text-4xl sm:text-[52px] font-semibold tracking-[-0.04em] text-white leading-[1.06]">
                Find{" "}
                <span className="dz-title-etched">forgotten crypto.</span>
              </h1>

              <p className="text-[14px] text-indigo-100/82 max-w-lg mx-auto">
                Scan 100+ EVM chains &amp; 6 ecosystems for unclaimed airdrops, stuck bridges, Safes, stakes, live NFT bids &amp; Solana rent.
              </p>

              {/* Vibrant Neon-Accented 7-Ecosystem Dock */}
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                {chainDock.map(({ key, label, Icon, count, glow, activeCls }) => {
                  const active = count > 0;
                  return (
                    <span
                      key={key}
                      className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-[11px] font-medium transition-all duration-200 cursor-default ${
                        active
                          ? activeCls
                          : `border-indigo-400/20 bg-[#0d1430]/90 text-slate-200 ${glow}`
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                      {active && (
                        <span className="font-mono text-[10px] text-emerald-300 tabular-nums">
                          {count}
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
            </section>

            {/* Primary Scan Input (clean CSS — zero shader flash) */}
            <section className="max-w-2xl mx-auto space-y-3">
              {scanning ? (
                <ScanTelemetryStage
                  jobs={telemetryJobs}
                  totalAddresses={telemetryJobs.reduce((s, j) => s + j.count, 0) || totalCount}
                  deepResearch={deepHistory}
                  startedAt={scanStartedAt}
                />
              ) : (
                <div
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    e.currentTarget.style.setProperty("--mx", `${e.clientX - rect.left}px`);
                    e.currentTarget.style.setProperty("--my", `${e.clientY - rect.top}px`);
                  }}
                  className={`relative rounded-2xl overflow-hidden transition-all ${
                    liveParsed.seedWarning
                      ? "bg-[#150c1d] border border-rose-500/80"
                      : "dz-shell"
                  }`}
                >
                  <CornerTicks />
                  {!liveParsed.seedWarning && <div className="dz-beam-line" />}

                  <textarea
                    id="dz-addr-input"
                    rows={3}
                    value={inputText}
                    onChange={(e) => {
                      setInputText(e.target.value);
                      setSummary(null);setLastJob(null);
                      if (scanError) setScanError("");
                    }}
                    placeholder="Paste public address..."
                    className="w-full bg-transparent px-4 pt-4 pb-2.5 font-mono text-[13px] text-slate-50 placeholder:text-indigo-300/50 focus:outline-none resize-y"
                  />

                  {needsTurnstile && (
                    <TurnstileGuard
                      siteKey={TURNSTILE_SITE_KEY}
                      resetNonce={turnstileResetNonce}
                      onToken={(tok) => {
                        setTurnstileToken(tok);
                        if (tok && scanError) setScanError("");
                      }}
                    />
                  )}

                  <div className="px-4 py-3 border-t border-sky-400/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#070b18]/85">
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={handleLoadDemo}
                        disabled={scanning}
                        className="text-indigo-100/82 hover:text-white transition cursor-pointer disabled:opacity-40"
                      >
                        Try demo
                      </button>

                      {totalCount > 0 && (
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            totalCount > (proStatus?.active ? proStatus.pass?.maxWallets || 50 : proStatus?.plan.freeMaxWallets || 5)
                              ? "text-amber-400"
                              : "text-indigo-200/70"
                          }`}
                        >
                          {totalCount} /{" "}
                          {proStatus?.active
                            ? `${proStatus.pass?.maxWallets || 50} Pro`
                            : `${proStatus?.plan.freeMaxWallets || 5} free`}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {totalCount > (proStatus?.plan.freeMaxWallets || 5) && !proStatus?.active ? (
                        <button
                          type="button"
                          onClick={() => setProModalOpen(true)}
                          className="h-8 px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-semibold text-xs transition inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Unlock 50 Wallets · ${proStatus?.plan.priceUsd ?? 3}</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => runScan(undefined, false)}
                            disabled={
                              scanning ||
                              liveParsed.seedWarning ||
                              totalCount === 0 ||
                              (needsTurnstile && !turnstileToken)
                            }
                            className="h-8 px-4 rounded-lg bg-gradient-to-r from-sky-400 to-emerald-400 hover:from-sky-300 hover:to-emerald-300 disabled:from-slate-800 disabled:to-slate-800 disabled:text-slate-500 text-slate-950 font-semibold text-xs transition inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed shadow-[0_0_20px_rgba(56,189,248,0.2)] disabled:shadow-none"
                          >
                            <span>{totalCount > 0 ? `Scan (${totalCount})` : "Scan Wallet"}</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleDeepResearchClick}
                            disabled={
                              scanning ||
                              liveParsed.seedWarning ||
                              ((Boolean(proStatus?.active) || archiveByokActive) &&
                                totalCount === 0)
                            }
                            title="EVM and Solana archive checks · Up to 50 wallets"
                            className={`h-8 px-3.5 rounded-lg font-semibold text-xs transition inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                              proStatus?.active || archiveByokActive
                                ? "bg-indigo-400 hover:bg-indigo-300 text-slate-950"
                                : "bg-sky-400/12 hover:bg-sky-400/22 border border-sky-400/40 text-sky-300"
                            }`}
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>
                              {proStatus?.active
                                ? `Deep (${proStatus.pass?.creditsRemaining ?? 0})`
                                : archiveByokActive
                                  ? "Deep Scan"
                                  : `Deep · $${proStatus?.plan.priceUsd ?? 3}`}
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {liveParsed.seedWarning && (
                <div className="flex items-center gap-2 text-xs text-rose-400 font-mono px-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Seed phrase or private key blocked — never paste recovery words, raw hex/Base58 keys, or JSON keypairs into any website.
                  </span>
                </div>
              )}

              {scanError && !liveParsed.seedWarning && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rose-400 font-mono px-1">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{scanError}</span>
                  </div>
                  {scanNeedsUpgrade && (
                    <button
                      type="button"
                      onClick={() => setProModalOpen(true)}
                      className="h-7 px-3 rounded-md bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-sans font-semibold text-xs cursor-pointer"
                    >
                      Unlock Deep ($3)
                    </button>
                  )}
                </div>
              )}

              {!scanning && pending && <div className="p-3 rounded-lg border border-amber-300/25 text-amber-200 text-xs flex flex-wrap gap-3">
                <span>Incomplete · {pending.remaining.length} addresses left · progress saved in this tab for up to 24h</span>
                <button className="underline" onClick={()=>{
                  setInputText(pending.inputs.join("\n"));
                  runScan(pending.remaining.join("\n"),pending.deep,pending);
                }}>Resume scan</button>
                <button className="text-slate-300" onClick={()=>{persistJob(null);setPending(null)}}>Dismiss</button>
              </div>}

              {proJustActivated && (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-500/12 border border-emerald-500/30 px-3.5 py-2 text-xs font-mono text-emerald-300">
                  <span>
                    Deep Research Pass activated · 50 archive credits · 30 days
                  </span>
                  <button
                    type="button"
                    onClick={() => setProJustActivated(false)}
                    className="text-emerald-200/70 hover:text-white cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}
            </section>

            <ScanHistory job={lastJob} summary={summary} busy={scanning||!!pending}
              canWatch={!needsTurnstile && !scanError && !liveParsed.seedWarning &&
                (!lastJob || lastJob.inputs.join("\n")===liveParsed.addresses.map(a=>a.raw).join("\n"))}
              onScan={addresses=>{const text=addresses.join("\n");setInputText(text);runScan(text,false)}}/>

            {/* Crystal-Clear 2-Mode Clarity Cards + Live Protocol Marquee (when idle) */}
            {!summary && !scanning && (
              <div className="space-y-5">
                <section className="max-w-2xl mx-auto pt-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="dz-surface rounded-xl px-4 py-3.5 border border-cyan-400/35 bg-cyan-400/[0.06] space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">Recover</span>
                      <span className="font-mono text-[10px] text-cyan-300 uppercase">Active</span>
                    </div>
                    <p className="text-[11px] text-indigo-100/75 leading-relaxed">
                      Safe for main wallets. Find airdrops, stuck bridges, Safes, Blur/ME/Tensor escrows, stakes, rent &amp; a recovery plan.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab("empty")}
                    className="text-left dz-surface rounded-xl px-4 py-3.5 hover:border-violet-400/45 transition-all space-y-1 cursor-pointer group hover:shadow-[0_0_24px_rgba(167,139,250,0.16)]"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-100 group-hover:text-white">
                        Empty Wallet
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-indigo-300 group-hover:text-cyan-300 transition-transform group-hover:translate-x-0.5" />
                    </div>
                    <p className="text-[11px] text-indigo-100/70 leading-relaxed">
                      For old or burner wallets. Consolidate all tokens into 1 address (Browser or 2–50 Local Batch).
                    </p>
                  </button>
                </section>

                <ProtocolTicker />
              </div>
            )}

            {/* Live Scan Results */}
            {summary && !scanning && (
              <div className="space-y-7 pt-1 dz-fade-up">
                {summary.deepHistoryNote && (
                  <div className="rounded-xl bg-[#0b1026] border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <span className="text-indigo-100/82">{summary.deepHistoryNote}</span>
                    <div className="flex items-center gap-3 shrink-0">
                      {!proStatus?.active && (
                        <button
                          type="button"
                          onClick={() => setProModalOpen(true)}
                          className="h-7 px-3 rounded-md bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-semibold text-xs cursor-pointer"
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

                <Coverage s={summary} retry={lastJob?()=>{
                  const job=retryJob(lastJob,summary);
                  if(job.remaining.length) runScan(job.remaining.join("\n"),job.deep,job);
                }:undefined}/>
                <TreasureCard
                  summary={summary}
                  onClaimHidden={() => {
                    const hasEvmClaim =
                      summary.evm.some(
                        (e) =>
                          (e.hiddenPositions || []).some((h) => Boolean(h.claimAction)) ||
                          (e.airdrops || []).some((a) => Boolean(a.claimAction)) ||
                          (e.protocols || []).some((p) => !p.isLocked && Boolean(p.withdrawAction)) ||
                          (e.nftOffers || []).some((o) => o.isLiveOffer && o.orderHash)
                      );
                    if (hasEvmClaim) {
                      setPreferredSweepEco("evm");
                    } else if (summary.solana.length > 0) {
                      setPreferredSweepEco("solana");
                    } else {
                      setPreferredSweepEco("evm");
                    }
                    setRecoverView("claim");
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
                    setActiveTab("empty");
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
                  }}
                  onEmptyWallet={(eco) => {
                    setPreferredSweepEco(eco);
                    setEmptySubMode("single");
                    setActiveTab("empty");
                  }}
                />
              </div>
            )}
          </>
        )}

        {/* === MODE 1 SUBVIEW: SAFE CLAIM & RECLAIM (NEVER TOUCHES MAIN TOKENS) === */}
        {activeTab === "recover" && recoverView === "claim" && (
          <div className="space-y-5">
            <button
              type="button"
              onClick={() => setRecoverView("scan")}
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
                setActiveTab("empty");
              }}
            />
          </div>
        )}

        {/* === MODE 2: EMPTY WALLET (1 WALLET BROWSER OR 2–50 LOCAL BATCH) === */}
        {activeTab === "empty" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex flex-wrap items-center p-1 rounded-lg bg-white/[0.03] border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setEmptySubMode("single")}
                  className={`h-7 px-3.5 rounded-md text-xs font-medium transition cursor-pointer ${
                    emptySubMode === "single"
                      ? "bg-white text-slate-950 shadow-sm"
                      : "text-indigo-100/82 hover:text-white"
                  }`}
                >
                  1 Wallet (Browser)
                </button>
                <button
                  type="button"
                  onClick={() => setEmptySubMode("batch")}
                  className={`h-7 px-3.5 rounded-md text-xs font-medium transition cursor-pointer ${
                    emptySubMode === "batch"
                      ? "bg-white text-slate-950 shadow-sm"
                      : "text-indigo-100/82 hover:text-white"
                  }`}
                >
                  Batch 2–50 (Local)
                </button>
                <button type="button" onClick={()=>setEmptySubMode("cash")}
                  className={`h-7 px-3.5 rounded-md text-xs font-medium transition cursor-pointer ${emptySubMode==="cash"?"bg-white text-slate-950 shadow-sm":"text-indigo-100/82 hover:text-white"}`}>
                  Cash Out
                </button>
              </div>
              <span className="text-[11px] font-mono text-indigo-200/70">
                {emptySubMode === "single"
                  ? "Non-custodial · Sign in Phantom, Rabby, MetaMask or Argent X"
                  : emptySubMode==="cash" ? "Direct EVM deposit · Check the minimum before signing" : "Runs 100% locally on 127.0.0.1 · Keys never leave your machine"}
              </span>
            </div>

            {emptySubMode === "cash" ? <CashOut/> : emptySubMode === "single" ? (
              <SweepWorkspace
                mode="empty"
                initialSummary={summary}
                initialEco={preferredSweepEco}
              />
            ) : (
              <LocalFarmSection />
            )}
          </div>
        )}
      </main>

      <footer className="border-t border-white/[0.06] py-5">
        <div className="max-w-5xl mx-auto px-5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-indigo-200/58">
          <div className="flex items-center gap-4">
            <span>Unbury · MIT Open Source</span>
            <button
              type="button"
              onClick={() => setFeeModalOpen(true)}
              className="text-indigo-200/58 hover:text-cyan-200 transition cursor-pointer"
            >
              Fee schedule
            </button>
          </div>
          <span>Non-custodial · Verify transactions in your wallet before signing</span>
        </div>
      </footer>

      <ProPassModal
        open={proModalOpen}
        onClose={() => setProModalOpen(false)}
        status={proStatus}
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

      <FeeTransparencyModal
        open={feeModalOpen}
        onClose={() => setFeeModalOpen(false)}
      />
    </div>
  );
}

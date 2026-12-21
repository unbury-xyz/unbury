"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogViewport,
} from "@ui-sdk/react/dialog";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Unlock,
} from "lucide-react";
import { shortAddr } from "@/lib/address";
import { CornerTicks } from "./BrandMark";

const REPO_URL =
  process.env.NEXT_PUBLIC_GITHUB_URL || "https://github.com/unbury-xyz/unbury";

const LOCAL_SETUP_SNIPPET = `git clone ${REPO_URL}.git && cd unbury
npm install

# Launch Local Batch Studio UI (opens at http://127.0.0.1:3030 -> Empty Wallet -> Batch 2–50)
npm run local

# Or run headless CLI with AES-256-GCM encrypted vault:
npm run farm -- encrypt --in ./vault/keys.txt --out ./vault/farm-vault.enc --password "StrongPassword"
npm run farm:dry-run -- --vault ./vault/farm-vault.enc --config ./engine/farm.example.json
npm run farm:sweep -- --vault ./vault/farm-vault.enc --config ./engine/farm.example.json --confirm SWEEP`;

const PHASES = ["derive", "scan", "unlock", "convert", "consolidate", "report"] as const;

interface PreviewWallet {
  id: string;
  label: string;
  kind?: string;
  evm: string[];
  solana: string[];
  sui: string[];
  aptos: string[];
  cosmos: Array<{ chain: string; address: string }>;
  btc: string[];
  starknet: string[];
}

interface FarmActionEvent {
  ecosystem: string;
  chain: string;
  address: string;
  kind: string;
  symbol: string;
  usd: number;
  feeUsd: number;
  status: "PLANNED" | "SENT" | "SKIPPED" | "ERROR";
  txHash?: string;
  explorerUrl?: string;
  reason?: string;
}

interface FarmReport {
  mode: string;
  startedAt: string;
  finishedAt: string;
  totals: {
    foundUsd: number;
    plannedUsd: number;
    sentUsd: number;
    feesUsd: number;
    errors: number;
  };
  byEcosystem: Record<
    string,
    { wallets: number; foundUsd: number; plannedUsd: number; sentUsd: number; feesUsd: number }
  >;
  actions: FarmActionEvent[];
}

export function LocalFarmSection() {
  const [localMode, setLocalMode] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);

  // Encrypted Vault & Keys State (local mode only!)
  const [savedVaultExists, setSavedVaultExists] = useState(false);
  const [keysText, setKeysText] = useState("");
  const [vaultPassword, setVaultPassword] = useState("");
  const [vaultNotice, setVaultNotice] = useState("");
  const [vaultError, setVaultError] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewWallets, setPreviewWallets] = useState<PreviewWallet[]>([]);
  const [protectedAddrs, setProtectedAddrs] = useState<Record<string, boolean>>({});

  // Collectors & Strategy
  const [evmCollector, setEvmCollector] = useState("");
  const [solCollector, setSolCollector] = useState("");
  const [targetChain, setTargetChain] = useState("arbitrum");
  const [targetToken, setTargetToken] = useState("ETH");
  const [showAltCollectors, setShowAltCollectors] = useState(false);
  const [suiCollector, setSuiCollector] = useState("");
  const [aptCollector, setAptCollector] = useState("");
  const [btcCollector, setBtcCollector] = useState("");
  const [cosmosAtomCollector, setCosmosAtomCollector] = useState("");
  const [withdrawDefi, setWithdrawDefi] = useState(true);
  const [starknetToEvm, setStarknetToEvm] = useState(true);
  const [burnDust, setBurnDust] = useState(false);
  const [minUsd, setMinUsd] = useState("0.30");

  // Live SSE Run State
  const [running, setRunning] = useState(false);
  const [runMode, setRunMode] = useState<"scan" | "dry-run" | "execute" | null>(null);
  const [currentPhase, setCurrentPhase] = useState<string>("");
  const [phaseLabel, setPhaseLabel] = useState<string>("");
  const [logs, setLogs] = useState<string[]>([]);
  const [actions, setActions] = useState<FarmActionEvent[]>([]);
  const [walletHits, setWalletHits] = useState<
    Array<{ ecosystem: string; address: string; usd: number }>
  >([]);
  const [report, setReport] = useState<FarmReport | null>(null);
  const [runError, setRunError] = useState("");

  // Execute Confirmation Dialog
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmInput, setConfirmInput] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const enabled = Boolean(d?.localFarmMode);
        setLocalMode(enabled);
        if (enabled) {
          fetch("/api/farm/vault")
            .then((vr) => (vr.ok ? vr.json() : null))
            .then((vd) => setSavedVaultExists(Boolean(vd?.exists)))
            .catch(() => {});
        }
      })
      .catch(() => setLocalMode(false));
  }, []);

  const derivedStats = useMemo(() => {
    let evm = 0;
    let sol = 0;
    let sn = 0;
    let alt = 0;
    for (const w of previewWallets) {
      evm += w.evm.length;
      sol += w.solana.length;
      sn += w.starknet.length;
      alt += w.sui.length + w.aptos.length + w.btc.length + w.cosmos.length;
    }
    return { evm, sol, sn, alt };
  }, [previewWallets]);

  const protectedList = useMemo(
    () => Object.keys(protectedAddrs).filter((k) => protectedAddrs[k]),
    [protectedAddrs]
  );

  const handlePreview = async (overrideText?: string) => {
    const payload = overrideText ?? keysText;
    if (!payload.trim()) {
      setVaultError("Paste at least one seed phrase or private key.");
      return;
    }
    setVaultError("");
    setVaultNotice("");
    setPreviewLoading(true);
    try {
      const res = await fetch("/api/farm/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ keysText: payload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Preview failed");
      setPreviewWallets(data.wallets || []);
      if (data.warnings?.length) setVaultNotice(data.warnings[0]);
    } catch (e) {
      setVaultError(e instanceof Error ? e.message : "Failed to derive wallets");
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSaveVault = async () => {
    setVaultError("");
    setVaultNotice("");
    try {
      const res = await fetch("/api/farm/vault", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "save", keysText, password: vaultPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to encrypt vault");
      setSavedVaultExists(true);
      setVaultNotice("Encrypted with AES-256-GCM + scrypt into ./vault/farm-vault.enc");
    } catch (e) {
      setVaultError(e instanceof Error ? e.message : "Encryption failed");
    }
  };

  const handleUnlockVault = async () => {
    setVaultError("");
    setVaultNotice("");
    try {
      const res = await fetch("/api/farm/vault", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "unlock", password: vaultPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Wrong password");
      setKeysText(data.keysText || "");
      setVaultNotice("Vault decrypted in local memory.");
      await handlePreview(data.keysText || "");
    } catch (e) {
      setVaultError(e instanceof Error ? e.message : "Unlock failed");
    }
  };

  const handleDeleteVault = async () => {
    setVaultError("");
    setVaultNotice("");
    await fetch("/api/farm/vault", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "delete" }),
    }).catch(() => {});
    setSavedVaultExists(false);
    setVaultNotice("Deleted saved encrypted vault file.");
  };

  const startFarmRun = async (mode: "scan" | "dry-run" | "execute", confirm?: string) => {
    if (!keysText.trim()) {
      setRunError("Add seeds/keys or unlock your encrypted vault first.");
      return;
    }

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setRunning(true);
    setRunMode(mode);
    setRunError("");
    setReport(null);
    setActions([]);
    setWalletHits([]);
    setLogs([]);
    setCurrentPhase("derive");
    setPhaseLabel("Starting local Farm Engine…");

    const config = {
      collectors: {
        evm: evmCollector.trim(),
        solana: solCollector.trim(),
        sui: suiCollector.trim(),
        aptos: aptCollector.trim(),
        btc: btcCollector.trim(),
        cosmos: cosmosAtomCollector.trim() ? { cosmos: cosmosAtomCollector.trim() } : {},
      },
      target: { chain: targetChain, token: targetToken },
      starknetToEvm,
      protect: protectedList,
      burnDust,
      minUsd: Math.max(0.05, Number(minUsd) || 0.3),
      withdrawDefi,
      concurrency: 4,
    };

    try {
      const res = await fetch("/api/farm/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: ac.signal,
        body: JSON.stringify({ keysText, config, mode, confirm }),
      });

      const ct = res.headers.get("content-type") || "";
      if (!res.ok || !ct.includes("text/event-stream") || !res.body) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || "Failed to start Farm run");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split("\n\n");
        buf = frames.pop() || "";

        for (const frame of frames) {
          const line = frame.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          try {
            const evt = JSON.parse(line.slice(6));
            if (evt.type === "phase") {
              setCurrentPhase(evt.phase);
              setPhaseLabel(evt.label || evt.phase);
            } else if (evt.type === "log") {
              setLogs((prev) => [...prev.slice(-40), `[${evt.level}] ${evt.message}`]);
            } else if (evt.type === "wallet") {
              setWalletHits((prev) => [...prev, { ecosystem: evt.ecosystem, address: evt.address, usd: evt.usd }]);
            } else if (evt.type === "action") {
              setActions((prev) => [...prev, evt as FarmActionEvent]);
            } else if (evt.type === "summary" || evt.type === "complete") {
              if (evt.report) setReport(evt.report as FarmReport);
            } else if (evt.type === "error") {
              setRunError(evt.error || "Farm run failed");
            }
          } catch {
            // ignore malformed SSE chunk
          }
        }
      }
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") {
        setRunError(e instanceof Error ? e.message : "Run interrupted");
      } else {
        setLogs((prev) => [...prev, "[warn] Aborted by user."]);
      }
    } finally {
      setRunning(false);
    }
  };

  const downloadReport = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `unbury-farm-${report.mode}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(LOCAL_SETUP_SNIPPET);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  // =========================================================================
  // PUBLIC WEB VIEW (default until localFarmMode === true on 127.0.0.1)
  // =========================================================================
  if (localMode !== true) {
    return (
      <div id="open-source-audit" className="max-w-3xl mx-auto space-y-8 dz-fade-up">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-white/[0.09] bg-white/[0.025] text-[11px] font-mono text-indigo-100/82">
            <Lock className="w-3.5 h-3.5 text-emerald-400" />
            <span>100% Local · Keys never touch any web server</span>
          </div>
          <h2 className="font-display text-2xl font-semibold text-white tracking-tight">
            Multi-Wallet Batch Studio (Up to 50 Wallets)
          </h2>
          <p className="text-sm text-indigo-100/82 leading-relaxed">
            Run Unbury locally on your own Mac, Windows, or Linux machine to unlock the visual
            auto-sweep studio — zero browser popups, full DeFi auto-withdraw, Jupiter SPL→SOL swaps,
            Relay/Gas.zip/LI.FI bridging, Starknet Paymaster + Layerswap, and AES-256-GCM vault
            encryption.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            {
              Icon: Laptop,
              title: "Visual Local UI",
              desc: "Run `npm run local` to unlock this exact tab at 127.0.0.1:3030 with encrypted vault, live 6-phase console, and 1-click Sweep All.",
            },
            {
              Icon: Lock,
              title: "AES-256-GCM Vault",
              desc: "Seeds stay encrypted on your own disk (scrypt + AES-256-GCM). Public deployments return HTTP 403 on all Farm endpoints.",
            },
            {
              Icon: ShieldCheck,
              title: "Full 7-Chain Automation",
              desc: "EVM 55+ chains (Relay + Gas.zip + LI.FI + DeFi), Solana rent + Jupiter, Starknet Paymaster, Sui, Aptos, Cosmos, and Ordinals-safe BTC.",
            },
          ].map(({ Icon, title, desc }) => (
            <div key={title} className="dz-surface rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-white">
                <Icon className="w-3.5 h-3.5 text-emerald-400" />
                <span>{title}</span>
              </div>
              <p className="text-xs text-indigo-100/82 leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>

        <div className="dz-surface rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between text-xs font-mono text-indigo-200/70">
            <span>Launch Local Farm Studio (127.0.0.1 only)</span>
            <button
              onClick={copySnippet}
              className="text-indigo-100/82 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
          <pre className="p-4 overflow-x-auto text-xs font-mono leading-relaxed text-slate-200">
            <code>{LOCAL_SETUP_SNIPPET}</code>
          </pre>
        </div>

        <div className="dz-surface rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-white/[0.06] text-xs font-medium text-white">
            Open-Source Audit Map (MIT License)
          </div>
          <div className="divide-y divide-white/[0.05] text-xs">
            {[
              ["engine/index.js", "Full 6-phase Farm orchestrator (derive -> scan -> unlock -> convert -> consolidate)"],
              ["engine/vault.js", "Node.js crypto AES-256-GCM + scrypt local vault encryption"],
              ["engine/sweepers/", "EVM, DeFi auto-withdraw, Solana rent/Jupiter, Starknet Paymaster, Sui, Aptos, Cosmos, BTC"],
              ["src/lib/farm-local.ts", "Strict 127.0.0.1 loopback + DUSTZERO_LOCAL_MODE=1 guard"],
            ].map(([file, desc]) => (
              <div key={file} className="px-5 py-3 flex flex-wrap justify-between gap-2">
                <code className="font-mono text-slate-100">{file}</code>
                <span className="text-indigo-200/70">{desc}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // LOCAL FARM STUDIO UI (DUSTZERO_LOCAL_MODE=1 on 127.0.0.1!)
  // =========================================================================
  const foundUsd = report?.totals.foundUsd ?? walletHits.reduce((s, w) => s + w.usd, 0);
  const plannedOrSentUsd =
    report?.mode === "execute"
      ? report.totals.sentUsd
      : report?.totals.plannedUsd ??
        actions.filter((a) => a.status === "PLANNED" || a.status === "SENT").reduce((s, a) => s + a.usd, 0);
  const feesUsd =
    report?.totals.feesUsd ??
    actions.filter((a) => a.status === "PLANNED" || a.status === "SENT").reduce((s, a) => s + a.feeUsd, 0);
  const errorsCount = report?.totals.errors ?? actions.filter((a) => a.status === "ERROR").length;

  return (
    <div className="space-y-6 dz-fade-up">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.06] pb-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-[11px] font-mono text-emerald-300">
            <Lock className="w-3 h-3" />
            <span>LOCAL FARM STUDIO · 127.0.0.1 ONLY · ZERO CLOUD UPLOAD</span>
          </div>
          <h2 className="font-display text-2xl font-semibold text-white tracking-tight">
            Multi-Wallet Auto-Sweep Engine
          </h2>
          <p className="text-xs text-indigo-100/82 max-w-2xl">
            Full automated cycle across 7 ecosystems: DeFi withdraw, wrapped unwrap, Jupiter SPL→SOL,
            Solana rent close, EVM Relay/Gas.zip/LI.FI consolidation, Starknet Paymaster + Layerswap,
            Sui, Aptos, Cosmos &amp; Ordinals-safe BTC.
          </p>
        </div>

        {report && (
          <button
            type="button"
            onClick={downloadReport}
            className="h-8 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Report JSON</span>
          </button>
        )}
      </div>

      {/* Step 1 + Step 2 Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* LEFT: Encrypted Local Vault */}
        <div className="lg:col-span-7 relative dz-surface rounded-xl overflow-hidden flex flex-col">
          <CornerTicks />
          <div className="px-5 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-100/82" />
              <span className="text-xs font-medium text-white">01 · Local Seed / Key Vault</span>
            </div>
            <span className="text-[11px] font-mono text-indigo-200/70">
              BIP-39 · EVM · SOL · Sui · Aptos · WIF · starknet:0xAddr:0xKey
            </span>
          </div>

          <div className="p-4 space-y-3 flex-1">
            <textarea
              rows={5}
              value={keysText}
              onChange={(e) => setKeysText(e.target.value)}
              placeholder="Paste 12/24-word seeds or private keys (one per line) — stays strictly on 127.0.0.1..."
              spellCheck={false}
              className="w-full rounded-lg bg-[#050714] border border-white/[0.09] px-3.5 py-2.5 font-mono text-xs text-slate-50 placeholder:text-indigo-300/50 focus:outline-none focus:border-white/25 resize-y"
            />

            {/* AES-256-GCM Password Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={vaultPassword}
                onChange={(e) => setVaultPassword(e.target.value)}
                placeholder="Vault password (8+ chars, AES-256-GCM)"
                className="flex-1 min-w-[180px] h-8 px-3 rounded-lg bg-[#050714] border border-white/[0.09] text-xs font-mono text-slate-100 placeholder:text-indigo-300/50 focus:outline-none focus:border-white/25"
              />
              <button
                type="button"
                onClick={handleSaveVault}
                disabled={!keysText.trim() || vaultPassword.length < 8}
                className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-xs text-slate-100 inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                <Lock className="w-3 h-3" />
                <span>Encrypt &amp; Save</span>
              </button>
              {savedVaultExists && (
                <>
                  <button
                    type="button"
                    onClick={handleUnlockVault}
                    disabled={!vaultPassword}
                    className="h-8 px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 disabled:opacity-35 text-xs text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Unlock className="w-3 h-3" />
                    <span>Unlock Saved</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteVault}
                    title="Delete saved encrypted vault file"
                    className="h-8 w-8 rounded-lg bg-white/[0.04] hover:bg-rose-500/20 text-indigo-200/70 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => handlePreview()}
                disabled={previewLoading || !keysText.trim()}
                className="h-8 px-3.5 rounded-lg bg-white hover:bg-cyan-50 disabled:bg-[#152048] disabled:text-indigo-300/45 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                {previewLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Derive &amp; Preview Public Addresses</span>
              </button>

              {previewWallets.length > 0 && (
                <span className="text-[11px] font-mono text-indigo-100/82">
                  {previewWallets.length} entries → {derivedStats.evm} EVM · {derivedStats.sol} SOL ·{" "}
                  {derivedStats.sn} STRK · {derivedStats.alt} Alt ({protectedList.length} locked)
                </span>
              )}
            </div>

            {vaultNotice && <p className="text-[11px] font-mono text-emerald-400">{vaultNotice}</p>}
            {vaultError && <p className="text-[11px] font-mono text-rose-400">{vaultError}</p>}

            {/* Derived Public Address Preview + Click-to-Protect Main Wallets */}
            {previewWallets.length > 0 && (
              <div className="rounded-lg border border-white/[0.07] bg-[#08080b] max-h-44 overflow-y-auto divide-y divide-white/[0.04]">
                {previewWallets.slice(0, 40).map((w) => {
                  const primaryEvm = w.evm[0];
                  const primarySol = w.solana[0];
                  const primarySn = w.starknet[0];
                  const mainAddrs = [primaryEvm, primarySol, primarySn].filter(Boolean);
                  const allLocked = mainAddrs.length > 0 && mainAddrs.every((a) => protectedAddrs[a]);
                  return (
                    <div
                      key={w.id}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="text-slate-200 font-medium">{w.label}</span>
                        {primaryEvm && <span className="text-indigo-200/70">EVM {shortAddr(primaryEvm, 6, 4)}</span>}
                        {primarySol && <span className="text-indigo-200/70">SOL {shortAddr(primarySol, 5, 4)}</span>}
                        {primarySn && <span className="text-indigo-200/70">STRK {shortAddr(primarySn, 6, 4)}</span>}
                      </div>
                      {mainAddrs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setProtectedAddrs((prev) => {
                              const next = { ...prev };
                              const target = !allLocked;
                              for (const a of [...w.evm, ...w.solana, ...w.starknet, ...w.sui, ...w.aptos, ...w.btc]) {
                                next[a] = target;
                              }
                              return next;
                            });
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] cursor-pointer transition ${
                            allLocked
                              ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                              : "bg-white/[0.04] text-indigo-200/70 hover:text-white"
                          }`}
                        >
                          {allLocked ? "Protected Main" : "Protect"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT: Destination Collectors & Automation Strategy */}
        <div className="lg:col-span-5 relative dz-surface rounded-xl overflow-hidden flex flex-col justify-between">
          <CornerTicks />
          <div>
            <div className="px-5 py-3.5 border-b border-white/[0.07] text-xs font-medium text-white">
              02 · Collectors &amp; Consolidation Strategy
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="space-y-1">
                <label className="text-[11px] font-mono text-indigo-100/82">
                  EVM Collector (EOA / Main Wallet — NOT direct exchange for bridges)
                </label>
                <input
                  type="text"
                  value={evmCollector}
                  onChange={(e) => setEvmCollector(e.target.value)}
                  placeholder="0x..."
                  className="w-full h-8 px-3 rounded-lg bg-[#050714] border border-white/[0.09] font-mono text-xs text-slate-50 placeholder:text-indigo-300/50 focus:outline-none focus:border-white/25"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={targetChain}
                  onChange={(e) => setTargetChain(e.target.value)}
                  className="h-8 px-2.5 rounded-lg bg-[#050714] border border-white/[0.09] font-mono text-xs text-slate-100"
                >
                  <option value="arbitrum">Target: Arbitrum</option>
                  <option value="base">Target: Base</option>
                  <option value="optimism">Target: Optimism</option>
                </select>
                <select
                  value={targetToken}
                  onChange={(e) => setTargetToken(e.target.value)}
                  className="h-8 px-2.5 rounded-lg bg-[#050714] border border-white/[0.09] font-mono text-xs text-slate-100"
                >
                  <option value="ETH">Receive: ETH</option>
                  <option value="USDC">Receive: USDC</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-mono text-indigo-100/82">Solana Collector</label>
                <input
                  type="text"
                  value={solCollector}
                  onChange={(e) => setSolCollector(e.target.value)}
                  placeholder="Solana address (base58)..."
                  className="w-full h-8 px-3 rounded-lg bg-[#050714] border border-white/[0.09] font-mono text-xs text-slate-50 placeholder:text-indigo-300/50 focus:outline-none focus:border-white/25"
                />
              </div>

              <button
                type="button"
                onClick={() => setShowAltCollectors((v) => !v)}
                className="text-[11px] font-mono text-indigo-100/82 hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Alt-chain collectors (Sui, Aptos, BTC, Cosmos)</span>
                <ChevronDown className={`w-3 h-3 transition-transform ${showAltCollectors ? "rotate-180" : ""}`} />
              </button>

              {showAltCollectors && (
                <div className="space-y-2 pt-1 border-t border-white/[0.06]">
                  <input
                    type="text"
                    value={suiCollector}
                    onChange={(e) => setSuiCollector(e.target.value)}
                    placeholder="Sui collector (0x...)"
                    className="w-full h-8 px-3 rounded-lg bg-[#050714] border border-white/[0.09] font-mono text-xs text-slate-100 placeholder:text-indigo-300/50"
                  />
                  <input
                    type="text"
                    value={aptCollector}
                    onChange={(e) => setAptCollector(e.target.value)}
                    placeholder="Aptos collector (0x...)"
                    className="w-full h-8 px-3 rounded-lg bg-[#050714] border border-white/[0.09] font-mono text-xs text-slate-100 placeholder:text-indigo-300/50"
                  />
                  <input
                    type="text"
                    value={btcCollector}
                    onChange={(e) => setBtcCollector(e.target.value)}
                    placeholder="Bitcoin collector (bc1q...)"
                    className="w-full h-8 px-3 rounded-lg bg-[#050714] border border-white/[0.09] font-mono text-xs text-slate-100 placeholder:text-indigo-300/50"
                  />
                  <input
                    type="text"
                    value={cosmosAtomCollector}
                    onChange={(e) => setCosmosAtomCollector(e.target.value)}
                    placeholder="Cosmos Hub collector (cosmos1...)"
                    className="w-full h-8 px-3 rounded-lg bg-[#050714] border border-white/[0.09] font-mono text-xs text-slate-100 placeholder:text-indigo-300/50"
                  />
                </div>
              )}

              {/* Strategy Switches */}
              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                {[
                  { label: "Auto-withdraw DeFi (Rabby simulated)", checked: withdrawDefi, set: setWithdrawDefi },
                  { label: "Starknet Paymaster + Layerswap → EVM", checked: starknetToEvm, set: setStarknetToEvm },
                  { label: "Burn <$0.01 Solana spam dust (NFTs locked)", checked: burnDust, set: setBurnDust },
                ].map((opt) => (
                  <div key={opt.label} className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 text-[11px]">{opt.label}</span>
                    <Switch
                      checked={opt.checked}
                      onCheckedChange={(v) => opt.set(Boolean(v))}
                      className={`relative w-7 h-4 rounded-full p-0.5 transition-colors inline-flex items-center cursor-pointer ${
                        opt.checked ? "bg-white justify-end" : "bg-[#152048] border border-white/10 justify-start"
                      }`}
                    >
                      <SwitchThumb
                        className={`block w-3 h-3 rounded-full ${opt.checked ? "bg-[#060a1c]" : "bg-indigo-300/70"}`}
                      />
                    </Switch>
                  </div>
                ))}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-indigo-100/82 text-[11px] font-mono">Min sweep threshold (USD)</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.05"
                    value={minUsd}
                    onChange={(e) => setMinUsd(e.target.value)}
                    className="w-20 h-7 px-2 rounded bg-[#050714] border border-white/[0.1] font-mono text-xs text-right text-slate-50"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 3 Run Buttons */}
          <div className="p-4 border-t border-white/[0.07] bg-[#080d22] flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => startFarmRun("scan")}
              disabled={running || !keysText.trim()}
              className="flex-1 h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-xs text-slate-50 font-medium cursor-pointer disabled:cursor-not-allowed"
            >
              1. Scan
            </button>
            <button
              type="button"
              onClick={() => startFarmRun("dry-run")}
              disabled={running || !keysText.trim()}
              className="flex-1 h-9 px-3 rounded-lg bg-white hover:bg-cyan-50 disabled:bg-[#152048] disabled:text-indigo-300/45 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
            >
              {running && runMode === "dry-run" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>2. Dry-Run</span>
            </button>
            {running ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="h-9 px-3.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3 h-3" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setConfirmInput("");
                  setConfirmOpen(true);
                }}
                disabled={!keysText.trim()}
                className="h-9 px-3.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-35 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                <Play className="w-3 h-3" />
                <span>3. Sweep All</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Step 3: Live 6-Phase Execution Console */}
      {(running || report || actions.length > 0 || runError) && (
        <div className="relative dz-surface rounded-xl overflow-hidden">
          <CornerTicks />
          {/* Phase Progress Bar */}
          <div className="px-5 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              {PHASES.map((p) => {
                const idx = PHASES.indexOf(p);
                const curIdx = PHASES.indexOf(currentPhase as (typeof PHASES)[number]);
                const active = p === currentPhase && running;
                const done = report || (curIdx > idx && curIdx !== -1);
                return (
                  <span
                    key={p}
                    className={`px-2 py-0.5 rounded uppercase ${
                      active
                        ? "bg-white text-slate-950 font-semibold"
                        : done
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-white/[0.03] text-indigo-200/58"
                    }`}
                  >
                    {p}
                  </span>
                );
              })}
            </div>
            <span className="text-[11px] font-mono text-indigo-100/82">
              {running ? phaseLabel : report ? `Completed (${report.mode})` : ""}
            </span>
          </div>

          {runError && (
            <div className="px-5 py-3 bg-rose-500/10 border-b border-rose-500/20 text-xs font-mono text-rose-400 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{runError}</span>
            </div>
          )}

          {/* Metric Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-white/[0.07] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07] font-mono">
            <div className="px-5 py-3">
              <div className="text-[11px] text-indigo-200/70">Found</div>
              <div className="text-lg text-white font-semibold tabular-nums">${foundUsd.toFixed(2)}</div>
            </div>
            <div className="px-5 py-3">
              <div className="text-[11px] text-indigo-200/70">
                {runMode === "execute" ? "Swept On-Chain" : "Planned Recovery"}
              </div>
              <div className="text-lg text-emerald-400 font-semibold tabular-nums">
                ${plannedOrSentUsd.toFixed(2)}
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-[11px] text-indigo-200/70">Est. Network/Bridge Fees</div>
              <div className="text-lg text-slate-200 font-semibold tabular-nums">${feesUsd.toFixed(2)}</div>
            </div>
            <div className="px-5 py-3">
              <div className="text-[11px] text-indigo-200/70">Actions / Errors</div>
              <div className="text-lg text-slate-50 font-semibold tabular-nums">
                {actions.length} <span className={errorsCount > 0 ? "text-rose-400" : "text-indigo-200/70"}>/ {errorsCount}</span>
              </div>
            </div>
          </div>

          {/* Live Action Table */}
          {actions.length > 0 ? (
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#101014] border-b border-white/[0.06] text-indigo-200/70">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">Chain</th>
                    <th className="py-2.5 px-3 font-medium">Wallet</th>
                    <th className="py-2.5 px-3 font-medium">Action</th>
                    <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-3 font-medium text-right">Fee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Tx / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] font-mono text-[11px]">
                  {actions.map((a, idx) => (
                    <tr key={`${a.address}:${a.kind}:${idx}`} className="hover:bg-white/[0.02]">
                      <td className="py-2 px-4">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] ${
                            a.status === "SENT"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : a.status === "PLANNED"
                                ? "bg-sky-500/20 text-sky-300"
                                : a.status === "ERROR"
                                  ? "bg-rose-500/20 text-rose-300"
                                  : "bg-white/[0.05] text-indigo-200/70"
                          }`}
                        >
                          {a.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-100">{a.chain}</td>
                      <td className="py-2 px-3 text-indigo-100/82">{shortAddr(a.address, 6, 4)}</td>
                      <td className="py-2 px-3 text-slate-100">
                        {a.kind} · <span className="text-indigo-100/82">{a.symbol}</span>
                      </td>
                      <td className="py-2 px-3 text-right text-emerald-400 tabular-nums">
                        ${a.usd.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right text-indigo-200/70 tabular-nums">
                        ${a.feeUsd.toFixed(2)}
                      </td>
                      <td
                        className="py-2 px-4 text-right text-indigo-100/82 max-w-[260px] truncate"
                        title={a.reason || a.txHash || ""}
                      >
                        {a.txHash && a.explorerUrl ? (
                          <a
                            href={a.explorerUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-emerald-400 hover:underline inline-flex items-center gap-0.5"
                          >
                            <span>{shortAddr(a.txHash, 6, 4)}</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </a>
                        ) : a.txHash ? (
                          shortAddr(a.txHash, 6, 4)
                        ) : (
                          a.reason || "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            logs.length > 0 && (
              <div className="p-4 font-mono text-[11px] text-indigo-100/82 space-y-1 max-h-48 overflow-y-auto">
                {logs.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            )
          )}
        </div>
      )}

      {/* Safety Execute Confirmation Modal */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogBackdrop className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
        <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <DialogContent className="relative w-full max-w-md rounded-xl bg-[#0b1026] border border-emerald-500/30 p-6 space-y-4 text-slate-50 focus:outline-none">
            <CornerTicks />
            <div className="flex items-center gap-2 text-emerald-400">
              <ShieldAlert className="w-4 h-4" />
              <DialogTitle className="font-display text-base font-semibold text-white">
                Confirm Live Multi-Chain Sweep
              </DialogTitle>
            </div>
            <DialogDescription className="text-xs text-indigo-100/82 leading-relaxed space-y-2">
              <span className="block">
                This will sign and broadcast real transactions locally from your vault to your
                configured collectors ({protectedList.length} protected addresses locked).
              </span>
              <span className="block text-slate-200">
                Always run <strong className="text-white">2. Dry-Run</strong> first to inspect quotes
                and fees. Type <code className="text-emerald-400">SWEEP</code> below to proceed.
              </span>
            </DialogDescription>
            <input
              type="text"
              value={confirmInput}
              onChange={(e) => setConfirmInput(e.target.value)}
              placeholder="Type SWEEP"
              className="w-full h-9 px-3 rounded-lg bg-[#050714] border border-white/[0.12] font-mono text-xs text-white focus:outline-none focus:border-emerald-400"
            />
            <div className="flex items-center justify-end gap-2">
              <DialogClose className="h-8 px-3 rounded-lg text-xs text-indigo-100/82 hover:text-white cursor-pointer">
                Cancel
              </DialogClose>
              <button
                type="button"
                disabled={confirmInput.trim() !== "SWEEP"}
                onClick={() => {
                  setConfirmOpen(false);
                  startFarmRun("execute", "SWEEP");
                }}
                className="h-8 px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-35 text-slate-950 font-semibold text-xs cursor-pointer disabled:cursor-not-allowed"
              >
                Broadcast Sweep All
              </button>
            </div>
          </DialogContent>
        </DialogViewport>
      </Dialog>
    </div>
  );
}

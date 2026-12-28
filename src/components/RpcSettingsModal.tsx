"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogViewport,
} from "@ui-sdk/react/dialog";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import { saveByokRpc, type ByokRpcConfig } from "@/lib/byok";

interface RpcSettingsModalProps {
  open: boolean;
  onClose: () => void;
  value: ByokRpcConfig;
  onChange: (next: ByokRpcConfig) => void;
  serverQuotaPerDay: number;
}

type TestState =
  | { status: "idle" }
  | { status: "testing" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

function validateAlchemyKey(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) {
    return "Paste only the Alchemy API key, not the full RPC URL.";
  }
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(v)) {
    return "Expected 20–64 characters (letters, numbers, - or _).";
  }
  return null;
}

function validateSolanaRpcUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (!/^https:\/\//i.test(v)) {
    return "Solana RPC URL must start with https://";
  }
  try {
    const parsed = new URL(v);
    if (parsed.protocol !== "https:" || !parsed.hostname || !parsed.hostname.includes(".")) {
      return "Enter a valid https:// Solana RPC endpoint URL.";
    }
  } catch {
    return "Enter a valid https:// Solana RPC endpoint URL.";
  }
  return null;
}

function validateOpenSeaKey(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) {
    return "Paste only the OpenSea API key, not a URL.";
  }
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(v)) {
    return "Expected 16–128 characters (letters, numbers, - or _), no spaces.";
  }
  return null;
}

export function RpcSettingsModal({
  open,
  onClose,
  value,
  onChange,
  serverQuotaPerDay,
}: RpcSettingsModalProps) {
  const [alchemyKey, setAlchemyKey] = useState(value.alchemyKey);
  const [solanaRpcUrl, setSolanaRpcUrl] = useState(value.solanaRpcUrl);
  const [openseaApiKey, setOpenseaApiKey] = useState(value.openseaApiKey);
  const [showAlchemy, setShowAlchemy] = useState(false);
  const [showSolana, setShowSolana] = useState(false);
  const [showOpensea, setShowOpensea] = useState(false);
  const [clearedDraft, setClearedDraft] = useState(false);
  const [saved, setSaved] = useState(false);
  const [alchemyTest, setAlchemyTest] = useState<TestState>({ status: "idle" });
  const [solanaTest, setSolanaTest] = useState<TestState>({ status: "idle" });

  useEffect(() => {
    if (open) {
      setAlchemyKey(value.alchemyKey);
      setSolanaRpcUrl(value.solanaRpcUrl);
      setOpenseaApiKey(value.openseaApiKey);
      setShowAlchemy(false);
      setShowSolana(false);
      setShowOpensea(false);
      setClearedDraft(false);
      setSaved(false);
      setAlchemyTest({ status: "idle" });
      setSolanaTest({ status: "idle" });
    }
  }, [open, value]);

  const alchemyErr = validateAlchemyKey(alchemyKey);
  const solanaErr = validateSolanaRpcUrl(solanaRpcUrl);
  const openseaErr = validateOpenSeaKey(openseaApiKey);
  const hasValidationError = Boolean(alchemyErr || solanaErr || openseaErr);

  const handleTestAlchemy = async () => {
    const key = alchemyKey.trim();
    if (!key || alchemyErr) return;
    setAlchemyTest({ status: "testing" });
    const t0 = performance.now();
    try {
      const res = await fetch(`https://eth-mainnet.g.alchemy.com/v2/${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        signal: AbortSignal.timeout(8000),
      });
      const ms = Math.max(1, Math.round(performance.now() - t0));
      if (res.status === 401 || res.status === 403) {
        setAlchemyTest({ status: "error", message: `Unauthorized key (HTTP ${res.status})` });
        return;
      }
      if (!res.ok) {
        setAlchemyTest({ status: "error", message: `Alchemy returned HTTP ${res.status}` });
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        result?: string;
        error?: { message?: string };
      } | null;
      if (data?.error?.message) {
        setAlchemyTest({ status: "error", message: data.error.message });
        return;
      }
      if (typeof data?.result === "string" && data.result.startsWith("0x")) {
        const cid = parseInt(data.result, 16);
        setAlchemyTest({
          status: "ok",
          message: `OK · eth_chainId ${cid} · ${ms}ms`,
        });
        return;
      }
      setAlchemyTest({ status: "error", message: "Unexpected JSON-RPC response from Alchemy" });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Network error";
      setAlchemyTest({
        status: "error",
        message: /abort|timeout/i.test(msg)
          ? "Request timed out (8s)"
          : /failed to fetch/i.test(msg)
            ? "Network/CORS error reaching Alchemy"
            : msg,
      });
    }
  };

  const handleTestSolana = async () => {
    const url = solanaRpcUrl.trim();
    if (!url || solanaErr) return;
    setSolanaTest({ status: "testing" });
    const t0 = performance.now();
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getSlot",
          params: [{ commitment: "confirmed" }],
        }),
        signal: AbortSignal.timeout(8000),
      });
      const ms = Math.max(1, Math.round(performance.now() - t0));
      if (res.status === 401 || res.status === 403) {
        setSolanaTest({
          status: "error",
          message: `Unauthorized (HTTP ${res.status}) — verify API key in URL`,
        });
        return;
      }
      if (res.status === 429) {
        setSolanaTest({ status: "error", message: "Rate-limited by RPC provider (HTTP 429)" });
        return;
      }
      if (!res.ok) {
        setSolanaTest({ status: "error", message: `Endpoint returned HTTP ${res.status}` });
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        result?: number;
        error?: { message?: string };
      } | null;
      if (data?.error?.message) {
        setSolanaTest({ status: "error", message: data.error.message });
        return;
      }
      if (typeof data?.result === "number") {
        setSolanaTest({
          status: "ok",
          message: `OK · slot ${data.result.toLocaleString()} · ${ms}ms`,
        });
        return;
      }
      setSolanaTest({ status: "error", message: "Unexpected JSON-RPC response from Solana RPC" });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Network error";
      setSolanaTest({
        status: "error",
        message: /abort|timeout/i.test(msg)
          ? "Request timed out (8s)"
          : /failed to fetch/i.test(msg)
            ? "Unreachable or CORS-blocked from browser (server-side scan may still work)"
            : msg,
      });
    }
  };

  const handleSave = () => {
    if (hasValidationError) return;
    const next: ByokRpcConfig = {
      alchemyKey: alchemyKey.trim(),
      solanaRpcUrl: solanaRpcUrl.trim(),
      openseaApiKey: openseaApiKey.trim(),
    };
    saveByokRpc(next);
    onChange(next);
    setClearedDraft(false);
    setSaved(true);
    setTimeout(() => onClose(), 320);
  };

  // Clear edits draft state only — Cancel restores saved keys, Save persists the clear
  const handleClearDraft = () => {
    setAlchemyKey("");
    setSolanaRpcUrl("");
    setOpenseaApiKey("");
    setAlchemyTest({ status: "idle" });
    setSolanaTest({ status: "idle" });
    setClearedDraft(true);
    setSaved(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
      <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-hidden">
        <DialogContent className="relative w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-hidden flex flex-col rounded-2xl bg-panel border border-white/[0.12] shadow-2xl text-slate-50 focus:outline-none">
          <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-action" />
              <DialogTitle className="text-sm font-semibold text-white">
                RPC Settings (BYOK)
              </DialogTitle>
            </div>
            <DialogClose
              className="modal-close-btn text-slate-300 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
              aria-label="Close RPC settings"
            >
              <X className="w-4 h-4" />
            </DialogClose>
          </div>

          <div className="p-5 space-y-4 overflow-y-auto overscroll-contain min-h-0 flex-1">
            <DialogDescription className="rounded-lg bg-white/[0.025] border border-white/[0.07] p-3.5 text-xs text-slate-200 leading-relaxed space-y-1">
              <span className="block text-white font-medium">Standard scans are 100% free</span>
              <span className="block text-slate-300">
                100+ EVM chains &amp; DeFi, Solana ATA rent &amp; staking PDAs, Starknet DeFi,
                Bitcoin, Sui, Aptos, and Cosmos run on free public endpoints.
              </span>
              <span className="block text-slate-300/80 pt-0.5">
                Optional keys below unlock unlimited Deep research &amp; indexed Serum/ME/Pyth scans
                using your own free tier
                {serverQuotaPerDay > 0
                  ? ` (${serverQuotaPerDay} free server deep scan/day without a key).`
                  : "."}
              </span>
            </DialogDescription>

            {/* 1. Alchemy API Key */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <label htmlFor="byok-alchemy" className="text-slate-100 font-medium">
                    Alchemy API Key
                  </label>
                  <span className="px-1.5 py-0.5 rounded bg-action/15 border border-action/30 font-mono text-[10px] text-sky-200">
                    15-chain EVM archive
                  </span>
                </div>
                <a
                  href="https://dashboard.alchemy.com"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-slate-300 hover:text-white inline-flex items-center gap-0.5"
                >
                  Free key
                  <ArrowUpRight className="w-3 h-3" />
                </a>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <input
                    id="byok-alchemy"
                    type={showAlchemy ? "text" : "password"}
                    value={alchemyKey}
                    aria-invalid={Boolean(alchemyErr)}
                    onChange={(e) => {
                      setAlchemyKey(e.target.value);
                      setAlchemyTest({ status: "idle" });
                      setClearedDraft(false);
                    }}
                    placeholder="alch_..."
                    autoComplete="off"
                    className={`w-full h-9 pl-3 pr-9 rounded-lg bg-canvas border text-xs font-mono text-slate-50 placeholder:text-slate-400 focus:outline-none ${
                      alchemyErr
                        ? "border-rose-400/70 focus:border-rose-400"
                        : "border-white/[0.12] focus:border-action"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowAlchemy((v) => !v)}
                    aria-label={showAlchemy ? "Hide Alchemy API key" : "Show Alchemy API key"}
                    className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md text-slate-300 hover:text-white hover:bg-white/[0.08] inline-flex items-center justify-center cursor-pointer"
                  >
                    {showAlchemy ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleTestAlchemy}
                  disabled={!alchemyKey.trim() || Boolean(alchemyErr) || alchemyTest.status === "testing"}
                  className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] hover:border-action/50 disabled:opacity-40 text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                >
                  {alchemyTest.status === "testing" && (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  )}
                  <span>Test</span>
                </button>
              </div>
              {alchemyErr && (
                <p role="alert" className="text-[11px] font-mono text-rose-400 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{alchemyErr}</span>
                </p>
              )}
              {!alchemyErr && alchemyTest.status === "ok" && (
                <p role="status" className="text-[11px] font-mono text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>{alchemyTest.message}</span>
                </p>
              )}
              {!alchemyErr && alchemyTest.status === "error" && (
                <p role="alert" className="text-[11px] font-mono text-rose-400 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{alchemyTest.message}</span>
                </p>
              )}
            </div>

            {/* 2. Custom Solana RPC URL */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <label htmlFor="byok-sol" className="text-slate-100 font-medium">
                    Custom Solana RPC URL
                  </label>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/30 font-mono text-[10px] text-emerald-300">
                    Solana 15k sigs
                  </span>
                </div>
                <a
                  href="https://dev.helius.xyz"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-slate-300 hover:text-white inline-flex items-center gap-0.5"
                >
                  Helius free
                  <ArrowUpRight className="w-3 h-3" />
                </a>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <input
                    id="byok-sol"
                    type={showSolana ? "text" : "password"}
                    value={solanaRpcUrl}
                    aria-invalid={Boolean(solanaErr)}
                    onChange={(e) => {
                      setSolanaRpcUrl(e.target.value);
                      setSolanaTest({ status: "idle" });
                      setClearedDraft(false);
                    }}
                    placeholder="https://mainnet.helius-rpc.com/?api-key=..."
                    autoComplete="off"
                    className={`w-full h-9 pl-3 pr-9 rounded-lg bg-canvas border text-xs font-mono text-slate-50 placeholder:text-slate-400 focus:outline-none ${
                      solanaErr
                        ? "border-rose-400/70 focus:border-rose-400"
                        : "border-white/[0.12] focus:border-action"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowSolana((v) => !v)}
                    aria-label={showSolana ? "Hide Solana RPC URL" : "Show Solana RPC URL"}
                    className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md text-slate-300 hover:text-white hover:bg-white/[0.08] inline-flex items-center justify-center cursor-pointer"
                  >
                    {showSolana ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleTestSolana}
                  disabled={!solanaRpcUrl.trim() || Boolean(solanaErr) || solanaTest.status === "testing"}
                  className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] hover:border-action/50 disabled:opacity-40 text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                >
                  {solanaTest.status === "testing" && (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  )}
                  <span>Test</span>
                </button>
              </div>
              {solanaErr && (
                <p role="alert" className="text-[11px] font-mono text-rose-400 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{solanaErr}</span>
                </p>
              )}
              {!solanaErr && solanaTest.status === "ok" && (
                <p role="status" className="text-[11px] font-mono text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>{solanaTest.message}</span>
                </p>
              )}
              {!solanaErr && solanaTest.status === "error" && (
                <p role="alert" className="text-[11px] font-mono text-rose-400 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{solanaTest.message}</span>
                </p>
              )}
            </div>

            {/* 3. OpenSea API Key */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <label htmlFor="byok-opensea" className="text-slate-100 font-medium">
                    OpenSea API Key
                  </label>
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.12] font-mono text-[10px] text-slate-200">
                    OpenSea live bids
                  </span>
                </div>
                <a
                  href="https://opensea.io/settings/developer"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-slate-300 hover:text-white inline-flex items-center gap-0.5"
                >
                  Free key
                  <ArrowUpRight className="w-3 h-3" />
                </a>
              </div>
              <div className="relative">
                <input
                  id="byok-opensea"
                  type={showOpensea ? "text" : "password"}
                  value={openseaApiKey}
                  aria-invalid={Boolean(openseaErr)}
                  onChange={(e) => {
                    setOpenseaApiKey(e.target.value);
                    setClearedDraft(false);
                  }}
                  placeholder="os_..."
                  autoComplete="off"
                  className={`w-full h-9 pl-3 pr-9 rounded-lg bg-canvas border text-xs font-mono text-slate-50 placeholder:text-slate-400 focus:outline-none ${
                    openseaErr
                      ? "border-rose-400/70 focus:border-rose-400"
                      : "border-white/[0.12] focus:border-action"
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowOpensea((v) => !v)}
                  aria-label={showOpensea ? "Hide OpenSea API key" : "Show OpenSea API key"}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md text-slate-300 hover:text-white hover:bg-white/[0.08] inline-flex items-center justify-center cursor-pointer"
                >
                  {showOpensea ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              {openseaErr && (
                <p role="alert" className="text-[11px] font-mono text-rose-400 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{openseaErr}</span>
                </p>
              )}
            </div>

            {clearedDraft && (
              <p className="text-xs font-mono text-amber-200">
                Cleared in draft — click Save to remove stored keys, or Cancel to keep existing keys.
              </p>
            )}

            <p className="text-[11px] text-slate-300/75 font-mono">
              Stored only in browser localStorage. Sent per request and never logged on the server.
            </p>
          </div>

          <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-between gap-2 bg-canvas rounded-b-2xl shrink-0">
            <button
              type="button"
              onClick={handleClearDraft}
              className="h-9 px-2.5 rounded-lg text-xs text-slate-300 hover:text-rose-400 inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>

            <div className="flex items-center gap-2">
              <DialogClose className="h-9 px-3 rounded-lg text-xs text-slate-200 hover:text-white transition cursor-pointer">
                Cancel
              </DialogClose>
              <button
                type="button"
                onClick={handleSave}
                disabled={hasValidationError}
                className="h-9 px-4 rounded-lg bg-action hover:bg-action-hover disabled:opacity-40 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                {saved && <Check className="w-3.5 h-3.5" />}
                <span>{saved ? "Saved" : "Save"}</span>
              </button>
            </div>
          </div>
        </DialogContent>
      </DialogViewport>
    </Dialog>
  );
}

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
import { ArrowUpRight, Check, Eye, EyeOff, KeyRound, Trash2, X } from "lucide-react";
import { saveByokRpc, type ByokRpcConfig } from "@/lib/byok";

interface RpcSettingsModalProps {
  open: boolean;
  onClose: () => void;
  value: ByokRpcConfig;
  onChange: (next: ByokRpcConfig) => void;
  serverQuotaPerDay: number;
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
    }
  }, [open, value]);

  const handleSave = () => {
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
      <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
        <DialogContent className="relative w-full max-w-md max-h-[calc(100dvh-2rem)] flex flex-col rounded-2xl bg-panel border border-white/[0.12] shadow-2xl text-slate-50 focus:outline-none">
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

          <div className="p-5 space-y-4 overflow-y-auto flex-1">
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

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="byok-alchemy" className="text-slate-100 font-medium">
                  Alchemy API Key{" "}
                  <span className="text-slate-300/75 font-normal">(EVM + Solana)</span>
                </label>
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
              <div className="relative">
                <input
                  id="byok-alchemy"
                  type={showAlchemy ? "text" : "password"}
                  value={alchemyKey}
                  onChange={(e) => {
                    setAlchemyKey(e.target.value);
                    setClearedDraft(false);
                  }}
                  placeholder="alch_..."
                  autoComplete="off"
                  className="w-full h-9 pl-3 pr-9 rounded-lg bg-canvas border border-white/[0.12] text-xs font-mono text-slate-50 placeholder:text-slate-400 focus:outline-none focus:border-white/30"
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
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="byok-sol" className="text-slate-100 font-medium">
                  Custom Solana RPC URL{" "}
                  <span className="text-slate-300/75 font-normal">(Helius / QuickNode)</span>
                </label>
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
              <div className="relative">
                <input
                  id="byok-sol"
                  type={showSolana ? "text" : "password"}
                  value={solanaRpcUrl}
                  onChange={(e) => {
                    setSolanaRpcUrl(e.target.value);
                    setClearedDraft(false);
                  }}
                  placeholder="https://mainnet.helius-rpc.com/?api-key=..."
                  autoComplete="off"
                  className="w-full h-9 pl-3 pr-9 rounded-lg bg-canvas border border-white/[0.12] text-xs font-mono text-slate-50 placeholder:text-slate-400 focus:outline-none focus:border-white/30"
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
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="byok-opensea" className="text-slate-100 font-medium">
                  OpenSea API Key{" "}
                  <span className="text-slate-300/75 font-normal">(Live EVM NFT Bids)</span>
                </label>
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
                  onChange={(e) => {
                    setOpenseaApiKey(e.target.value);
                    setClearedDraft(false);
                  }}
                  placeholder="os_..."
                  autoComplete="off"
                  className="w-full h-9 pl-3 pr-9 rounded-lg bg-canvas border border-white/[0.12] text-xs font-mono text-slate-50 placeholder:text-slate-400 focus:outline-none focus:border-white/30"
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
                className="h-9 px-4 rounded-lg bg-action hover:bg-action-hover text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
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

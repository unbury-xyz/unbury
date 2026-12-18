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
import { ArrowUpRight, Check, KeyRound, Trash2, X } from "lucide-react";
import { saveByokRpc, type ByokRpcConfig } from "@/lib/byok";
import { CornerTicks } from "./BrandMark";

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
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (open) {
      setAlchemyKey(value.alchemyKey);
      setSolanaRpcUrl(value.solanaRpcUrl);
      setOpenseaApiKey(value.openseaApiKey);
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
    setSaved(true);
    setTimeout(() => onClose(), 320);
  };

  const handleClear = () => {
    setAlchemyKey("");
    setSolanaRpcUrl("");
    setOpenseaApiKey("");
    const empty: ByokRpcConfig = { alchemyKey: "", solanaRpcUrl: "", openseaApiKey: "" };
    saveByokRpc(empty);
    onChange(empty);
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
        <DialogContent className="relative w-full max-w-md rounded-xl bg-[#0e0e12] border border-white/[0.12] shadow-2xl overflow-hidden text-zinc-100 focus:outline-none">
          <CornerTicks />
          <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-zinc-400" />
              <DialogTitle className="text-sm font-medium text-white">
                RPC Settings (BYOK)
              </DialogTitle>
            </div>
            <DialogClose
              className="text-zinc-500 hover:text-white transition cursor-pointer"
              aria-label="Close RPC settings"
            >
              <X className="w-4 h-4" />
            </DialogClose>
          </div>

          <div className="p-5 space-y-4">
            <DialogDescription className="rounded-lg bg-white/[0.025] border border-white/[0.07] p-3.5 text-xs text-zinc-400 leading-relaxed space-y-1">
              <span className="block text-zinc-200 font-medium">Standard scans are 100% free</span>
              <span className="block">
                100+ EVM chains &amp; DeFi, Solana ATA rent &amp; staking PDAs, Starknet DeFi,
                Bitcoin, Sui, Aptos, and Cosmos run on free public endpoints.
              </span>
              <span className="block text-zinc-500 pt-0.5">
                Optional keys below unlock unlimited Deep research &amp; indexed Serum/ME/Pyth scans
                using your own free tier
                {serverQuotaPerDay > 0
                  ? ` (${serverQuotaPerDay} free server deep scan/day without a key).`
                  : "."}
              </span>
            </DialogDescription>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="byok-alchemy" className="text-zinc-300 font-medium">
                  Alchemy API Key{" "}
                  <span className="text-zinc-500 font-normal">(EVM + Solana)</span>
                </label>
                <a
                  href="https://dashboard.alchemy.com"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-zinc-500 hover:text-zinc-200 inline-flex items-center gap-0.5"
                >
                  Free key
                  <ArrowUpRight className="w-3 h-3" />
                </a>
              </div>
              <input
                id="byok-alchemy"
                type="password"
                value={alchemyKey}
                onChange={(e) => setAlchemyKey(e.target.value)}
                placeholder="alch_..."
                autoComplete="off"
                className="w-full h-9 px-3 rounded-lg bg-[#070709] border border-white/[0.1] text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="byok-sol" className="text-zinc-300 font-medium">
                  Custom Solana RPC URL{" "}
                  <span className="text-zinc-500 font-normal">(Helius / QuickNode)</span>
                </label>
                <a
                  href="https://dev.helius.xyz"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-zinc-500 hover:text-zinc-200 inline-flex items-center gap-0.5"
                >
                  Helius free
                  <ArrowUpRight className="w-3 h-3" />
                </a>
              </div>
              <input
                id="byok-sol"
                type="password"
                value={solanaRpcUrl}
                onChange={(e) => setSolanaRpcUrl(e.target.value)}
                placeholder="https://mainnet.helius-rpc.com/?api-key=..."
                autoComplete="off"
                className="w-full h-9 px-3 rounded-lg bg-[#070709] border border-white/[0.1] text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="byok-opensea" className="text-zinc-300 font-medium">
                  OpenSea API Key{" "}
                  <span className="text-zinc-500 font-normal">(Live EVM NFT Bids)</span>
                </label>
                <a
                  href="https://opensea.io/settings/developer"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-zinc-500 hover:text-zinc-200 inline-flex items-center gap-0.5"
                >
                  Free key
                  <ArrowUpRight className="w-3 h-3" />
                </a>
              </div>
              <input
                id="byok-opensea"
                type="password"
                value={openseaApiKey}
                onChange={(e) => setOpenseaApiKey(e.target.value)}
                placeholder="os_..."
                autoComplete="off"
                className="w-full h-9 px-3 rounded-lg bg-[#070709] border border-white/[0.1] text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
              />
            </div>

            <p className="text-[11px] text-zinc-500 font-mono">
              Stored only in browser localStorage. Sent per request and never logged on the server.
            </p>
          </div>

          <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-between gap-2 bg-[#0a0a0d]">
            <button
              type="button"
              onClick={handleClear}
              className="h-8 px-2.5 rounded-lg text-xs text-zinc-500 hover:text-rose-400 inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>

            <div className="flex items-center gap-2">
              <DialogClose className="h-8 px-3 rounded-lg text-xs text-zinc-400 hover:text-white transition cursor-pointer">
                Cancel
              </DialogClose>
              <button
                type="button"
                onClick={handleSave}
                className="h-8 px-4 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer"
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

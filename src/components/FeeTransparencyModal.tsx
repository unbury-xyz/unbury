"use client";

import { useState } from "react";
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
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
  NATIVE_MINT,
} from "@solana/spl-token";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import { CheckCircle2, Loader2, X } from "lucide-react";
import { FEE_CONFIG, isTreasuryConfigured } from "@/config/fees";
import { connectSolanaWallet, discoverSolanaWallets } from "@/lib/wallets/solana-sweeper";
import { CornerTicks } from "./BrandMark";

interface FeeTransparencyModalProps {
  open: boolean;
  onClose: () => void;
}

export function FeeTransparencyModal({ open, onClose }: FeeTransparencyModalProps) {
  const [initBusy, setInitBusy] = useState(false);
  const [initError, setInitError] = useState("");
  const [initDoneAta, setInitDoneAta] = useState("");
  const [initSig, setInitSig] = useState("");

  const isLocalHost =
    typeof window !== "undefined" &&
    (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost");
  const canInitJupiterAta =
    isLocalHost && isTreasuryConfigured("solana") && !FEE_CONFIG.integrators.jupiterFeeAccount;

  const handleInitWsolFeeAccount = async () => {
    setInitError("");
    setInitBusy(true);
    try {
      const wallets = discoverSolanaWallets();
      if (wallets.length === 0) {
        throw new Error("No Solana wallet (Phantom / Solflare / Backpack) detected.");
      }
      const provider = wallets[0].provider;
      const connectedAddr = await connectSolanaWallet(provider);
      const payerPk = new PublicKey(connectedAddr);
      const treasuryPk = new PublicKey(FEE_CONFIG.treasury.solana);
      const wsolAta = getAssociatedTokenAddressSync(NATIVE_MINT, treasuryPk);

      const rpcEndpoint =
        typeof window !== "undefined"
          ? `${window.location.origin}/api/solana-rpc`
          : "https://api.mainnet-beta.solana.com";
      const conn = new Connection(rpcEndpoint, "confirmed");
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");

      const tx = new Transaction({
        feePayer: payerPk,
        blockhash,
        lastValidBlockHeight,
      }).add(
        createAssociatedTokenAccountIdempotentInstruction(
          payerPk,
          wsolAta,
          treasuryPk,
          NATIVE_MINT
        )
      );

      if (typeof provider.signTransaction !== "function") {
        throw new Error("Wallet does not support Solana transaction signing.");
      }
      const signed = await provider.signTransaction(tx);
      const sig = await conn.sendRawTransaction(signed.serialize());

      setInitDoneAta(wsolAta.toBase58());
      setInitSig(sig);
    } catch (e) {
      setInitError(e instanceof Error ? e.message : "Failed to initialize wSOL ATA");
    } finally {
      setInitBusy(false);
    }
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
        <DialogContent className="relative rounded-xl bg-[#0b1026] border border-white/[0.12] max-w-md w-full p-6 space-y-5 text-slate-50 focus:outline-none">
          <CornerTicks />
          <DialogClose
            className="absolute top-4 right-4 p-1 text-indigo-200/70 hover:text-white cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </DialogClose>

          <div>
            <DialogTitle className="font-display text-base font-semibold text-white">
              Unbury Fee Schedule
            </DialogTitle>
            <DialogDescription className="text-xs text-indigo-100/82 mt-1">
              Defined openly in <code className="font-mono text-slate-200">src/config/fees.ts</code>.
              Scanning and 1-click claims are free — fees only apply on Solana rent reclaim or optional swaps/bridges.
            </DialogDescription>
          </div>

          <div className="space-y-2.5 text-xs font-mono border-t border-b border-white/[0.08] py-4">
            <div className="flex justify-between">
              <span className="text-indigo-100/82">Read-only scan &amp; 1-click claims</span>
              <span className="text-emerald-400">Free (0%)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-indigo-100/82">Deep Research Pass (50 wallets · 30d)</span>
              <span className="text-white">$3.00</span>
            </div>
            <div className="flex justify-between">
              <span className="text-indigo-100/82">Solana ATA rent reclaim</span>
              <span className="text-white">{FEE_CONFIG.protocolFeePercent} of rent</span>
            </div>
            <div className="flex justify-between">
              <span className="text-indigo-100/82">Swap / Bridge integrator (in quote)</span>
              <span className="text-white">{(FEE_CONFIG.integratorFeeBps / 100).toFixed(2)}%</span>
            </div>
            <div className="flex justify-between text-[11px] text-indigo-200/70 pt-1">
              <span>Treasury active</span>
              <span>
                SOL:{isTreasuryConfigured("solana") ? "ON" : "OFF"} · EVM:
                {isTreasuryConfigured("evm") ? "ON" : "OFF"} · JUP:
                {FEE_CONFIG.integrators.jupiterFeeAccount ? "ON" : "OFF"}
              </span>
            </div>
          </div>

          {/* 1-Click Admin Utility: Create real on-chain wSOL ATA for Jupiter 0.50% fees (zero spam tokens!) */}
          {canInitJupiterAta && (
            <div className="rounded-lg border border-white/[0.08] bg-white/[0.025] p-3.5 space-y-2">
              <div className="text-[11px] font-mono text-slate-200">
                Activate Jupiter {(FEE_CONFIG.integratorFeeBps / 100).toFixed(2)}% Swap Fee
              </div>
              <p className="text-[11px] text-indigo-200/70 leading-relaxed">
                Creates the canonical wSOL fee account (~0.00204 SOL rent) for your Solana treasury
                in 1 Phantom confirmation — no token search needed.
              </p>
              {initDoneAta ? (
                <div className="space-y-1 text-[11px] font-mono text-emerald-400">
                  <div className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>wSOL ATA initialized on-chain!</span>
                  </div>
                  <div className="break-all text-slate-200">
                    NEXT_PUBLIC_JUPITER_FEE_ACCOUNT={initDoneAta}
                  </div>
                  {initSig && (
                    <a
                      href={`https://solscan.io/tx/${initSig}`}
                      target="_blank"
                      rel="noreferrer"
                      className="underline block text-emerald-400"
                    >
                      View tx on Solscan ↗
                    </a>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleInitWsolFeeAccount}
                  disabled={initBusy}
                  className="w-full h-8 rounded-md bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {initBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{initBusy ? "Confirm in Phantom…" : "Init wSOL Fee ATA (1 click · 0.002 SOL)"}</span>
                </button>
              )}
              {initError && <div className="text-[11px] font-mono text-rose-400">{initError}</div>}
            </div>
          )}

          <DialogClose className="w-full h-9 rounded-lg bg-white hover:bg-cyan-50 text-slate-950 font-medium text-xs cursor-pointer">
            Close
          </DialogClose>
        </DialogContent>
      </DialogViewport>
    </Dialog>
  );
}

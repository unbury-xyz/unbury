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
import { ArrowUpRight, CheckCircle2, Loader2, X } from "lucide-react";
import {
  FEE_CONFIG,
  hasIntegratorFee,
  hasTreasuryAddress,
  isTreasuryConfigured,
} from "@/config/fees";
import { shortAddr } from "@/lib/address";
import { connectSolanaWallet, discoverSolanaWallets } from "@/lib/wallets/solana-sweeper";

interface FeeTransparencyModalProps {
  open: boolean;
  onClose: () => void;
}

export function FeeTransparencyModal({ open, onClose }: FeeTransparencyModalProps) {
  const [initBusy, setInitBusy] = useState(false);
  const [initError, setInitError] = useState("");
  const [initDoneAta, setInitDoneAta] = useState("");
  const [initSig, setInitSig] = useState("");

  const devToolsEnabled = process.env.NEXT_PUBLIC_DEV_TOOLS === "1";
  const canInitJupiterAta =
    devToolsEnabled && isTreasuryConfigured("solana") && !FEE_CONFIG.integrators.jupiterFeeAccount;

  const evmTreasuryLive = hasTreasuryAddress("evm");
  const solTreasuryLive = hasTreasuryAddress("solana");
  const snTreasuryLive = hasTreasuryAddress("starknet");

  const jupiterFeeActive = Boolean(
    FEE_CONFIG.integrators.jupiterFeeAccount && hasIntegratorFee("solana"),
  );
  const relayFeeActive = hasIntegratorFee("evm");
  const lifiFeeActive = Boolean(FEE_CONFIG.integrators.lifi) && hasIntegratorFee("evm");
  const avnuFeeActive = hasIntegratorFee("starknet");
  const integratorPct = (FEE_CONFIG.integratorFeeBps / 100).toFixed(2);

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
          NATIVE_MINT,
        ),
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
      <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-hidden">
        <DialogContent className="relative rounded-2xl bg-panel border border-white/[0.12] max-w-md w-full p-6 space-y-5 text-slate-50 focus:outline-none">
          <DialogClose
            className="modal-close-btn absolute top-3.5 right-3.5 text-slate-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            aria-label="Close fee schedule"
          >
            <X className="w-4 h-4" />
          </DialogClose>

          <div className="pr-8">
            <DialogTitle className="font-display text-base font-semibold text-white">
              Unbury Fee Schedule
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-300 mt-1 leading-relaxed">
              Defined openly in <code className="font-mono text-slate-100">src/config/fees.ts</code>.
              Scans, 1-click claims, and Cash out carry a 0% Unbury fee (network gas still applies
              on on-chain transactions).
            </DialogDescription>
          </div>

          <div className="space-y-2.5 text-xs font-mono border-t border-b border-white/[0.08] py-4">
            <div className="flex items-start justify-between gap-3">
              <span className="text-slate-300">Read-only scan &amp; 1-click claims</span>
              <span className="text-emerald-400 text-right">
                0% Unbury fee · Network gas still applies
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="text-slate-300">Exchange deposit (Cash out)</span>
              <span className="text-emerald-400 text-right">
                0% Unbury fee · Network gas still applies
              </span>
            </div>
            <div className="space-y-1">
              <div className="flex items-start justify-between gap-3">
                <span className="text-slate-300">Deep Research Pass (50 wallets · 30d)</span>
                <span className="text-white text-right">$3.00 USDC · live SOL quote</span>
              </div>
              <p className="text-[11px] font-sans text-slate-400 leading-snug">
                Flat $3.00 in USDC on Base, Arbitrum, or Solana; Solana SOL checkout uses a live
                SOL/USD quote fetched at payment time.
              </p>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="text-slate-300">Solana ATA rent reclaim</span>
              <span className="text-white text-right">
                {isTreasuryConfigured("solana")
                  ? `${FEE_CONFIG.protocolFeePercent} of rent`
                  : "0% (treasury unset)"}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="text-slate-300">Swap / Bridge integrator (in quote)</span>
              <span className="text-white text-right">{integratorPct}%</span>
            </div>

            <div className="pt-2.5 mt-2.5 border-t border-white/[0.06] space-y-1.5 text-[11px]">
              <div className="text-slate-400 uppercase tracking-wider text-[10px]">
                Integrator fee status
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={relayFeeActive ? "text-emerald-300" : "text-slate-400"}>
                  Relay: {relayFeeActive ? `Active (${integratorPct}%)` : "Inactive (0%)"}
                </span>
                <span className={jupiterFeeActive ? "text-emerald-300" : "text-slate-400"}>
                  Jupiter: {jupiterFeeActive ? `Active (${integratorPct}%)` : "Inactive (0%)"}
                </span>
                <span className={lifiFeeActive ? "text-emerald-300" : "text-slate-400"}>
                  LI.FI: {lifiFeeActive ? `Active (${integratorPct}%)` : "Inactive (0%)"}
                </span>
                <span className={avnuFeeActive ? "text-emerald-300" : "text-slate-400"}>
                  AVNU: {avnuFeeActive ? `Active (${integratorPct}%)` : "Inactive (0%)"}
                </span>
              </div>
            </div>

            {(evmTreasuryLive || solTreasuryLive || snTreasuryLive) && (
              <div className="pt-2.5 mt-2.5 border-t border-white/[0.06] space-y-1.5 text-[11px]">
                <div className="text-slate-400 uppercase tracking-wider text-[10px]">
                  Live treasury addresses
                </div>
                {evmTreasuryLive && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-300">EVM</span>
                    <a
                      href={`https://etherscan.io/address/${FEE_CONFIG.treasury.evm}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-300 hover:text-white inline-flex items-center gap-1"
                    >
                      <span>{shortAddr(FEE_CONFIG.treasury.evm, 8, 6)}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                  </div>
                )}
                {solTreasuryLive && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-300">Solana</span>
                    <a
                      href={`https://solscan.io/account/${FEE_CONFIG.treasury.solana}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-300 hover:text-white inline-flex items-center gap-1"
                    >
                      <span>{shortAddr(FEE_CONFIG.treasury.solana, 8, 6)}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                  </div>
                )}
                {snTreasuryLive && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-300">Starknet</span>
                    <a
                      href={`https://voyager.online/contract/${FEE_CONFIG.treasury.starknet}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-300 hover:text-white inline-flex items-center gap-1"
                    >
                      <span>{shortAddr(FEE_CONFIG.treasury.starknet, 8, 6)}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Dev-only utility gated behind NEXT_PUBLIC_DEV_TOOLS=1 */}
          {canInitJupiterAta && (
            <div className="rounded-lg border border-white/[0.08] bg-white/[0.025] p-3.5 space-y-2">
              <div className="text-[11px] font-mono text-slate-200">
                Activate Jupiter {(FEE_CONFIG.integratorFeeBps / 100).toFixed(2)}% Swap Fee
              </div>
              <p className="text-[11px] text-slate-300/80 leading-relaxed">
                Creates the canonical wSOL fee account (~0.00204 SOL rent) for your Solana treasury
                in 1 Phantom confirmation.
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
                  className="w-full h-8 rounded-md bg-action hover:bg-action-hover disabled:opacity-50 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {initBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {initBusy ? "Confirm in Phantom…" : "Init wSOL Fee ATA (1 click · 0.002 SOL)"}
                  </span>
                </button>
              )}
              {initError && <div className="text-[11px] font-mono text-rose-400">{initError}</div>}
            </div>
          )}

          <DialogClose className="w-full h-9 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.12] hover:border-action/50 text-[#f6f4ee] font-semibold text-xs cursor-pointer transition">
            Close
          </DialogClose>
        </DialogContent>
      </DialogViewport>
    </Dialog>
  );
}

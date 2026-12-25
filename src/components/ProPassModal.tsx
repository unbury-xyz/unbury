"use client";

import { verifyAccount } from "@/lib/cash-out";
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
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { PublicKey, Transaction, SystemProgram } from "@solana/web3.js";
import { ArrowRight, Check, Copy, History, Layers, Loader2, Radar, Wallet, X } from "lucide-react";
import {
  connectEvmWallet,
  discoverEvmWallets,
  ensureEvmChain,
  type DiscoveredEvmWallet,
} from "@/lib/wallets/evm-connector";
import {
  connectSolanaWallet,
  discoverSolanaWallets,
  type DiscoveredSolanaWallet,
} from "@/lib/wallets/solana-sweeper";

export interface ProStatusData {
  aiAvailable?: boolean;
  archiveAvailable?: boolean;
  active: boolean;
  paymentAvailable: boolean;
  pass: {
    creditsRemaining: number;
    creditsTotal: number;
    maxWallets: number;
    expiresAt: string;
    rail: string;
  } | null;
  plan: {
    priceUsd: number;
    priceSol: number;
    credits: number;
    durationDays: number;
    freeMaxWallets: number;
    proMaxWallets: number;
  };
  rails: {
    base_usdc: { chainId: number; usdcContract: string; displayAmount: string; treasury: string | null };
    arb_usdc: { chainId: number; usdcContract: string; displayAmount: string; treasury: string | null };
    solana_usdc: { usdcMint: string; displayAmount: string; treasury: string | null };
    solana_sol?: { displayAmount: string; treasury: string | null };
  };
  sandboxAvailable: boolean;
}

interface ProPassModalProps {
  open: boolean;
  onClose: () => void;
  status: ProStatusData | null;
  statusState: "checking" | "ready" | "failed";
  onRefresh: () => void;
  onOpenRpc: () => void;
  onActivated: (autoStartDeep?: boolean) => void;
}

type RailId = "base_usdc" | "arb_usdc" | "solana_usdc" | "solana_sol";

const RAILS = ["base_usdc", "arb_usdc", "solana_usdc", "solana_sol"] as const;
const PENDING_PAYMENT = "unbury.payment.pending.v1";
const BACKUP_KEY_SESSION = "unbury_pass_backup_key_v1";

function encodeUsdcTransfer(to: string, amountUnits: bigint): string {
  const toPad = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const amtPad = amountUnits.toString(16).padStart(64, "0");
  return `0xa9059cbb${toPad}${amtPad}`;
}

export function ProPassModal({
  open,
  onClose,
  status,
  statusState,
  onRefresh,
  onOpenRpc,
  onActivated,
}: ProPassModalProps) {
  const [rail, setRail] = useState<RailId>("base_usdc");
  const [restoreRail, setRestoreRail] = useState<RailId>("base_usdc");
  const supported = RAILS.find((id) => status?.rails?.[id]?.treasury);
  const canBuy = statusState === "ready" && status?.paymentAvailable && status.archiveAvailable && supported;

  useEffect(() => {
    if (supported && !status?.rails?.[rail]?.treasury) setRail(supported);
  }, [rail, status, supported]);

  const [evmWallets, setEvmWallets] = useState<DiscoveredEvmWallet[]>([]);
  const [solWallets, setSolWallets] = useState<DiscoveredSolanaWallet[]>([]);
  const [selectedEvmId, setSelectedEvmId] = useState("");
  const [selectedSolId, setSelectedSolId] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyStep, setBusyStep] = useState("");
  const [error, setError] = useState("");
  const [savedBackupKey, setSavedBackupKey] = useState("");
  const [justActivated, setJustActivated] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [restoreInput, setRestoreInput] = useState("");
  const [manualTx, setManualTx] = useState("");

  useEffect(() => {
    if (!open) return;
    const sols = discoverSolanaWallets();
    setSolWallets(sols);
    if (sols.length > 0 && !selectedSolId) setSelectedSolId(sols[0].id);
    discoverEvmWallets().then((evms) => {
      setEvmWallets(evms);
      if (evms.length > 0 && !selectedEvmId) setSelectedEvmId(evms[0].id);
    });
    try {
      const pending = JSON.parse(sessionStorage.getItem(PENDING_PAYMENT) || "null");
      if (pending?.txHash && ["base_usdc", "arb_usdc", "solana_sol", "solana_usdc"].includes(pending.rail)) {
        setManualTx(pending.txHash);
        setRestoreRail(pending.rail);
        setShowRestore(true);
      }
      const cachedKey = window.sessionStorage.getItem(BACKUP_KEY_SESSION);
      if (cachedKey) setSavedBackupKey(cachedKey);
    } catch {
      // ignore
    }
  }, [open, selectedEvmId, selectedSolId]);

  const plan = status?.plan || {
    priceUsd: 3,
    priceSol: 0.055,
    credits: 50,
    durationDays: 30,
    freeMaxWallets: 5,
    proMaxWallets: 50,
  };

  /**
   * Polls `/api/pro/activate` automatically when an L2/Solana transaction is still confirming
   * (up to ~36s across 12 attempts) so valid payments never fail on slow block propagation!
   */
  const verifyOnServerWithPolling = async (
    payload: Record<string, unknown>,
    allowPolling: boolean,
  ) => {
    if (payload.action === "verify") {
      const txHash = payload.txHash;
      let attempt = crypto.randomUUID();
      try {
        const old = JSON.parse(sessionStorage.getItem(PENDING_PAYMENT) || "null");
        if (old?.txHash === txHash && old?.rail === payload.rail && old?.attempt) attempt = old.attempt;
        sessionStorage.setItem(PENDING_PAYMENT, JSON.stringify({ rail: payload.rail, txHash, attempt }));
      } catch {
        // Keep the same attempt in memory for this polling cycle.
      }
      payload = { ...payload, attempt };
    }
    const maxAttempts = allowPolling ? 12 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      setBusyStep(
        attempt === 1
          ? "Verifying payment on-chain…"
          : `Confirming on-chain (check ${attempt}/${maxAttempts})…`,
      );
      const res = await fetch("/api/pro/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000),
      }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (!res || !data) {
        if (allowPolling && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        throw new Error(
          "Connection interrupted. Retry verification with the saved transaction. Do not pay again.",
        );
      }
      if (res.ok && data?.ok) {
        if (data.backupKey) {
          const bk = String(data.backupKey);
          setSavedBackupKey(bk);
          try {
            window.sessionStorage.setItem(BACKUP_KEY_SESSION, bk);
            if (payload.action === "verify") sessionStorage.removeItem(PENDING_PAYMENT);
          } catch {
            // ignore
          }
        }
        setJustActivated(true);
        onActivated(false);
        return;
      }

      const isPending = res.status === 202 || Boolean(data?.pending);
      if (isPending && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      throw new Error(data?.error || "Activation failed");
    }
  };

  const handlePayWithWallet = async () => {
    setError("");
    setBusy(true);
    if (manualTx.trim()) {
      setBusy(false);
      setShowRestore(true);
      setError("A payment hash is already entered. Verify it before making a new payment.");
      return;
    }
    setBusyStep("Connecting wallet…");
    try {
      const readiness: ProStatusData = await fetch("/api/pro/status", { cache: "no-store" }).then((r) =>
        r.json(),
      );
      if (
        !readiness.paymentAvailable ||
        !readiness.archiveAvailable ||
        readiness.active ||
        readiness.plan.priceUsd !== plan.priceUsd ||
        !readiness.rails?.[rail]?.treasury ||
        readiness.rails[rail]?.treasury !== status?.rails?.[rail]?.treasury
      ) {
        throw new Error("Payments unavailable or configuration changed. Refresh before paying.");
      }

      if (rail === "base_usdc" || rail === "arb_usdc") {
        const railCfg = status?.rails?.[rail];
        if (!railCfg?.treasury) {
          throw new Error("EVM treasury address is not configured yet on this deployment.");
        }
        const wallets = evmWallets.length > 0 ? evmWallets : await discoverEvmWallets();
        if (wallets.length === 0) {
          throw new Error("No EVM browser wallet (Rabby / MetaMask) detected.");
        }
        const chosen = wallets.find((w) => w.id === selectedEvmId) || wallets[0];
        const provider = chosen.provider;
        const from = await connectEvmWallet(provider);
        await ensureEvmChain(provider, railCfg.chainId);
        await verifyAccount(provider, from, railCfg.chainId);

        setBusyStep(`Confirm ${plan.priceUsd} USDC in ${chosen.name}…`);
        const txHash = (await provider.request({
          method: "eth_sendTransaction",
          params: [
            {
              from,
              to: railCfg.usdcContract,
              value: "0x0",
              data: encodeUsdcTransfer(railCfg.treasury, BigInt(plan.priceUsd) * 1_000_000n),
            },
          ],
        })) as string;

        setManualTx(txHash);
        setShowRestore(true);
        setBusyStep("Waiting for L2 confirmation…");
        await new Promise((r) => setTimeout(r, 2500));
        await verifyOnServerWithPolling({ action: "verify", rail, txHash }, true);
      } else {
        const railCfg = status?.rails?.[rail];
        if (!railCfg?.treasury) {
          throw new Error("Solana treasury address is not configured yet.");
        }
        const wallets = solWallets.length > 0 ? solWallets : discoverSolanaWallets();
        if (wallets.length === 0) {
          throw new Error("No Solana wallet (Phantom / Solflare / Backpack) detected.");
        }
        const chosen = wallets.find((w) => w.id === selectedSolId) || wallets[0];
        const provider = chosen.provider;
        if (!provider.signTransaction) {
          throw new Error("Connected Solana wallet does not support signing.");
        }
        const from = await connectSolanaWallet(provider);
        const payerPk = new PublicKey(from);
        const treasuryPk = new PublicKey(railCfg.treasury);
        const bhRes = await fetch("/api/solana-rpc", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "getLatestBlockhash",
            params: [{ commitment: "finalized" }],
          }),
        }).then((r) => r.json());
        const blockhash = bhRes?.result?.value?.blockhash;
        if (!blockhash) throw new Error("Failed to fetch Solana blockhash");

        const tx = new Transaction({
          recentBlockhash: blockhash,
          feePayer: payerPk,
        });
        if (rail === "solana_sol") {
          const refreshed: ProStatusData = await fetch("/api/pro/status", { cache: "no-store" }).then(
            (r) => r.json(),
          );
          if (
            !refreshed.paymentAvailable ||
            !refreshed.archiveAvailable ||
            !refreshed.rails.solana_sol?.treasury ||
            refreshed.rails.solana_sol.treasury !== railCfg.treasury
          ) {
            throw new Error("Solana checkout unavailable. Refresh before signing.");
          }
          // Auto-update to the latest live SOL quote seamlessly if price ticked slightly
          const livePriceSol = refreshed.plan.priceSol;
          if (livePriceSol !== plan.priceSol) {
            onRefresh();
            if (Math.abs(livePriceSol - plan.priceSol) / Math.max(0.0001, plan.priceSol) > 0.05) {
              throw new Error(
                `SOL quote updated to ${livePriceSol} SOL (>5% move). Review the refreshed price and click Unlock again.`,
              );
            }
          }
          const lamports = Math.round(livePriceSol * 1e9);
          if (!Number.isSafeInteger(lamports) || lamports <= 0) throw new Error("Invalid SOL quote");
          tx.add(SystemProgram.transfer({ fromPubkey: payerPk, toPubkey: treasuryPk, lamports }));
          setBusyStep(`Confirm ${livePriceSol} SOL in ${chosen.name}…`);
        } else {
          const mint = new PublicKey(status!.rails.solana_usdc.usdcMint);
          const sender = getAssociatedTokenAddressSync(mint, payerPk);
          const receiver = getAssociatedTokenAddressSync(mint, treasuryPk);
          tx.add(
            createAssociatedTokenAccountIdempotentInstruction(payerPk, receiver, treasuryPk, mint),
          ).add(
            createTransferCheckedInstruction(
              sender,
              mint,
              receiver,
              payerPk,
              BigInt(plan.priceUsd) * 1_000_000n,
              6,
            ),
          );
          setBusyStep(`Confirm ${plan.priceUsd} USDC in ${chosen.name}…`);
        }
        const signed = await provider.signTransaction(tx);
        const bytes = signed.serialize();
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        const sendRes = await fetch("/api/solana-rpc", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "sendTransaction",
            params: [btoa(bin), { encoding: "base64", skipPreflight: false }],
          }),
        }).then((r) => r.json());
        const sig = sendRes?.result;
        if (!sig) throw new Error(sendRes?.error?.message || "Solana payment failed");

        setManualTx(sig);
        setShowRestore(true);
        setBusyStep("Confirming on Solana…");
        await new Promise((r) => setTimeout(r, 3000));
        await verifyOnServerWithPolling({ action: "verify", rail, txHash: sig }, true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Payment cancelled");
    } finally {
      setBusy(false);
      setBusyStep("");
    }
  };

  const handleSandboxActivate = async () => {
    setError("");
    setBusy(true);
    try {
      await verifyOnServerWithPolling({ action: "sandbox" }, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sandbox activation failed");
    } finally {
      setBusy(false);
      setBusyStep("");
    }
  };

  const handleRestoreOrVerifyManual = async () => {
    setError("");
    setBusy(true);
    try {
      if (restoreInput.trim().startsWith("dzpro_")) {
        await verifyOnServerWithPolling({ action: "restore", backupKey: restoreInput.trim() }, false);
      } else if (manualTx.trim()) {
        await verifyOnServerWithPolling(
          { action: "verify", rail: restoreRail, txHash: manualTx.trim() },
          true,
        );
      } else {
        throw new Error("Paste a Pass recovery key or payment transaction hash.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verification failed");
    } finally {
      setBusy(false);
      setBusyStep("");
    }
  };

  const copyKey = async () => {
    if (!savedBackupKey) return;
    try {
      await navigator.clipboard.writeText(savedBackupKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const isEvmRail = rail === "base_usdc" || rail === "arb_usdc";
  const activeWalletList = isEvmRail ? evmWallets : solWallets;
  const activeWalletId = isEvmRail ? selectedEvmId : selectedSolId;
  const paymentsPaused = statusState === "ready" && !status?.paymentAvailable;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
      <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
        <DialogContent className="relative w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-panel border border-white/15 shadow-2xl text-slate-100 focus:outline-none">
          <div className="sticky top-0 z-10 bg-panel px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Radar className="w-5 h-5 text-action" />
              <DialogTitle className="font-display text-sm font-semibold text-white">
                {status?.active || justActivated
                  ? "Deep Pass · Active"
                  : paymentsPaused
                    ? "Deep Pass"
                    : `Deep Pass · $${plan.priceUsd}`}
              </DialogTitle>
            </div>
            <DialogClose
              className="modal-close-btn text-slate-300 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
              aria-label="Close Pass modal"
            >
              <X className="w-4 h-4" />
            </DialogClose>
          </div>

          <div className="p-5 space-y-4">
            <DialogDescription className="text-sm text-slate-300 leading-relaxed">
              {plan.credits} archive credits · {plan.durationDays} days. One credit per successful
              EVM or Solana archive scan. Standard scans remain free.
            </DialogDescription>

            {!justActivated &&
              (statusState !== "ready" || (!status?.active && !canBuy) || !status?.archiveAvailable) && (
                <div className="rounded-xl bg-white/[0.035] border border-white/10 p-4 text-xs space-y-3">
                  <div role="status" className="space-y-1">
                    <p className="font-semibold text-sm text-white">
                      {statusState === "checking"
                        ? "Checking Deep Pass…"
                        : statusState === "failed"
                          ? "Couldn’t check pass status"
                          : status?.active
                            ? "Archive service temporarily unavailable"
                            : "New pass purchases are paused"}
                    </p>
                    {statusState === "ready" && (
                      <p className="text-slate-300 leading-relaxed">
                        {!status?.active && (!status?.paymentAvailable || !supported)
                          ? "You can run unlimited Deep Research right now for free by connecting your own Alchemy or Helius RPC key."
                          : "Use your own Alchemy or Helius RPC key to run Deep Research without waiting."}
                      </p>
                    )}
                  </div>
                  {statusState !== "checking" && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="rounded-lg h-9 px-3.5 bg-action hover:bg-action-hover text-slate-950 font-semibold cursor-pointer"
                        onClick={onOpenRpc}
                      >
                        Use my own RPC
                      </button>
                      <button
                        type="button"
                        className="rounded-lg h-9 px-3.5 bg-white/10 hover:bg-white/15 text-slate-100 cursor-pointer"
                        onClick={onRefresh}
                      >
                        Check again
                      </button>
                    </div>
                  )}
                </div>
              )}

            <details className="rounded-lg border border-white/10 p-3 text-xs text-slate-300">
              <summary className="cursor-pointer font-medium text-white">What the pass covers</summary>
              <p className="flex gap-2 mt-3 leading-relaxed">
                <History className="size-4 shrink-0 text-action" />
                Up to 15 EVM networks and 12,000 transfers per direction per network.
                Up to 150 Solana transactions sampled from 15,000 signatures. Provider limits apply.
              </p>
              <p className="flex gap-2 mt-3 leading-relaxed">
                <Layers className="size-4 shrink-0 text-action" />
                Batch scans of up to {plan.proMaxWallets} addresses across seven ecosystems.
                {status?.aiAvailable
                  ? " Optional DeepSeek analysis uses transaction samples and contract data."
                  : " Includes a rule-based recovery plan."}
              </p>
            </details>

            {status?.active || justActivated ? (
              <div className="rounded-lg bg-emerald-500/[0.07] border border-emerald-500/25 p-4 space-y-3 text-xs font-mono">
                <div className="flex justify-between text-emerald-300">
                  <span>Pass status</span>
                  <span>ACTIVE</span>
                </div>
                {status?.pass && (
                  <>
                    <div className="flex justify-between text-slate-200">
                      <span>Deep wallet credits left</span>
                      <span>
                        {status.pass.creditsRemaining} / {status.pass.creditsTotal}
                      </span>
                    </div>
                    <div className="flex justify-between text-indigo-100/82">
                      <span>Valid until</span>
                      <span>{status.pass.expiresAt.slice(0, 10)}</span>
                    </div>
                  </>
                )}
                {savedBackupKey && (
                  <div className="pt-2 border-t border-emerald-500/20 space-y-1.5">
                    <div className="text-[11px] text-amber-200/90">
                      Save your cross-device recovery key (shown once per session):
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 truncate text-[11px] bg-black/50 px-2 py-1 rounded text-emerald-300">
                        {savedBackupKey}
                      </code>
                      <button
                        type="button"
                        onClick={copyKey}
                        className="h-7 px-2 rounded bg-white/[0.08] hover:bg-white/[0.15] text-slate-100 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>{copied ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onActivated(true);
                    onClose();
                  }}
                  className="w-full h-9 rounded-lg bg-action hover:bg-action-hover text-slate-950 font-sans font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <span>Start Deep Research</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <>
                {canBuy && (
                  <>
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-mono text-indigo-100/82">
                        Choose payment method
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                        {(
                          [
                            ["base_usdc", "Base", `${plan.priceUsd} USDC`],
                            ["arb_usdc", "Arbitrum", `${plan.priceUsd} USDC`],
                            ["solana_usdc", "Solana", `${plan.priceUsd} USDC`],
                            ["solana_sol", "Solana", `${plan.priceSol} SOL`],
                          ] as const
                        ).map(([id, net, amt]) => (
                          <button
                            key={id}
                            type="button"
                            disabled={busy || !status?.rails?.[id]?.treasury}
                            onClick={() => {
                              setRail(id);
                              if (!manualTx) setRestoreRail(id);
                              setError("");
                            }}
                            className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                              rail === id
                                ? "border-emerald-400/60 bg-emerald-500/10 text-white"
                                : "border-white/[0.08] bg-white/[0.02] text-indigo-100/82 hover:text-white"
                            }`}
                          >
                            <div className="text-[10px] text-slate-300/75">Pay via {net}</div>
                            <div className="font-semibold text-emerald-400 mt-0.5">{amt}</div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {activeWalletList.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                        <span className="text-slate-300/80">Wallet:</span>
                        {activeWalletList.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() =>
                              isEvmRail ? setSelectedEvmId(w.id) : setSelectedSolId(w.id)
                            }
                            className={`px-2 py-0.5 rounded border transition cursor-pointer ${
                              activeWalletId === w.id
                                ? "border-cyan-400/60 bg-cyan-400/15 text-white"
                                : "border-white/[0.08] bg-white/[0.02] text-indigo-200/75 hover:text-white"
                            }`}
                          >
                            {w.name}
                          </button>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={
                        busy ||
                        !status?.paymentAvailable ||
                        !status?.archiveAvailable ||
                        !status?.rails?.[rail]?.treasury
                      }
                      onClick={handlePayWithWallet}
                      className="w-full h-10 rounded-lg bg-white hover:bg-cyan-50 disabled:opacity-45 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      {busy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wallet className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {busy
                          ? busyStep || "Confirming on-chain…"
                          : rail === "solana_sol"
                            ? `Unlock pass · ${plan.priceSol} SOL`
                            : `Unlock pass · ${plan.priceUsd} USDC (${
                                rail === "base_usdc"
                                  ? "Base"
                                  : rail === "arb_usdc"
                                    ? "Arbitrum"
                                    : "Solana"
                              })`}
                      </span>
                    </button>
                  </>
                )}

                {status?.sandboxAvailable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSandboxActivate}
                    className="w-full h-9 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-medium transition cursor-pointer"
                  >
                    Activate Local Preview Pass (Free Sandbox)
                  </button>
                )}

                <div className="pt-0.5">
                  <button
                    type="button"
                    aria-expanded={showRestore}
                    onClick={() => setShowRestore((v) => !v)}
                    className="text-xs font-mono text-slate-300 hover:text-white underline underline-offset-4 cursor-pointer"
                  >
                    {showRestore ? "Hide restore" : "Restore a pass or verify a payment"}
                  </button>

                  {showRestore && (
                    <div className="mt-2.5 space-y-2">
                      <input
                        type="text"
                        value={restoreInput}
                        onChange={(e) => setRestoreInput(e.target.value)}
                        placeholder="Pass recovery key (dzpro_...)"
                        className="w-full h-9 px-3 rounded-lg bg-canvas border border-white/[0.12] text-xs font-mono text-slate-50 placeholder:text-slate-400 focus:outline-none focus:border-white/30"
                      />
                      <select
                        aria-label="Original payment method"
                        value={restoreRail}
                        onChange={(e) => setRestoreRail(e.target.value as RailId)}
                        className="h-9 w-full bg-canvas border border-white/[0.12] rounded-lg px-3 text-xs text-slate-100 focus:outline-none focus:border-white/30"
                      >
                        <option value="base_usdc">Base · USDC</option>
                        <option value="arb_usdc">Arbitrum · USDC</option>
                        <option value="solana_usdc">Solana · USDC</option>
                        <option value="solana_sol">Solana · SOL</option>
                      </select>
                      <input
                        type="text"
                        value={manualTx}
                        onChange={(e) => setManualTx(e.target.value)}
                        placeholder="Or paste payment txHash (0x... / Solana sig)"
                        className="w-full h-9 px-3 rounded-lg bg-canvas border border-white/[0.12] text-xs font-mono text-slate-50 placeholder:text-slate-400 focus:outline-none focus:border-white/30"
                      />
                      <button
                        type="button"
                        disabled={busy || (!restoreInput.trim() && !manualTx.trim())}
                        onClick={handleRestoreOrVerifyManual}
                        className="h-9 px-3.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-35 text-xs text-slate-100 cursor-pointer"
                      >
                        Verify &amp; Activate
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {error && <p className="text-xs font-mono text-rose-400">{error}</p>}
          </div>
        </DialogContent>
      </DialogViewport>
    </Dialog>
  );
}

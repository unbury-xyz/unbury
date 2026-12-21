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
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { PublicKey, Transaction } from "@solana/web3.js";
import { Check, Copy, History, Layers, Loader2, Sparkles, Wallet, X, Zap } from "lucide-react";
import { connectEvmWallet, discoverEvmWallets, ensureEvmChain } from "@/lib/wallets/evm-connector";
import { connectSolanaWallet, discoverSolanaWallets } from "@/lib/wallets/solana-sweeper";
import { CornerTicks } from "./BrandMark";

export interface ProStatusData {
  active: boolean;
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
  onActivated: (autoStartDeep?: boolean) => void;
}

type RailId = "base_usdc" | "arb_usdc" | "solana_usdc";

function encodeUsdcTransfer(to: string, amountUnits: bigint): string {
  const toPad = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const amtPad = amountUnits.toString(16).padStart(64, "0");
  return `0xa9059cbb${toPad}${amtPad}`;
}

export function ProPassModal({ open, onClose, status, onActivated }: ProPassModalProps) {
  const [rail, setRail] = useState<RailId>("base_usdc");
  const [busy, setBusy] = useState(false);
  const [busyStep, setBusyStep] = useState("");
  const [error, setError] = useState("");
  const [savedBackupKey, setSavedBackupKey] = useState("");
  const [copied, setCopied] = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [restoreInput, setRestoreInput] = useState("");
  const [manualTx, setManualTx] = useState("");

  const plan = status?.plan || {
    priceUsd: 3,
    priceSol: 0.055,
    credits: 50,
    durationDays: 30,
    freeMaxWallets: 5,
    proMaxWallets: 50,
  };

  const verifyOnServer = async (payload: Record<string, unknown>, autoClose = true) => {
    setBusyStep("Verifying payment on-chain…");
    const res = await fetch("/api/pro/activate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "Activation failed");
    if (data.backupKey) setSavedBackupKey(String(data.backupKey));
    // Auto-activates instantly via signed HTTP-only cookie and starts Deep Research seamlessly!
    onActivated(autoClose);
    if (autoClose) onClose();
  };

  const handlePayWithWallet = async () => {
    setError("");
    setBusy(true);
    setBusyStep("Connecting wallet…");
    try {
      if (rail === "base_usdc" || rail === "arb_usdc") {
        const railCfg = status?.rails?.[rail];
        if (!railCfg?.treasury) {
          throw new Error("EVM treasury address is not configured yet on this deployment.");
        }
        const wallets = await discoverEvmWallets();
        if (wallets.length === 0) {
          throw new Error("No EVM browser wallet (Rabby / MetaMask) detected.");
        }
        const provider = wallets[0].provider;
        const from = await connectEvmWallet(provider);
        await ensureEvmChain(provider, railCfg.chainId);

        setBusyStep("Confirm 3 USDC transfer in wallet…");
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

        setBusyStep("Waiting for L2 confirmation (~3s)…");
        await new Promise((r) => setTimeout(r, 3200));
        await verifyOnServer({ action: "verify", rail, txHash }, true);
      } else {
        // Uniform 3 USDC payment on Solana via SPL Token transfer!
        const railCfg = status?.rails?.solana_usdc;
        if (!railCfg?.treasury) {
          throw new Error("Solana treasury address is not configured yet.");
        }
        const wallets = discoverSolanaWallets();
        if (wallets.length === 0) {
          throw new Error("No Solana wallet (Phantom / Solflare / Backpack) detected.");
        }
        const provider = wallets[0].provider;
        if (!provider.signTransaction) {
          throw new Error("Connected Solana wallet does not support signing.");
        }
        const from = await connectSolanaWallet(provider);
        const payerPk = new PublicKey(from);
        const treasuryPk = new PublicKey(railCfg.treasury);
        const usdcMint = new PublicKey(railCfg.usdcMint);
        const senderAta = getAssociatedTokenAddressSync(usdcMint, payerPk);
        const recipientAta = getAssociatedTokenAddressSync(usdcMint, treasuryPk);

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
        })
          .add(
            createAssociatedTokenAccountIdempotentInstruction(
              payerPk,
              recipientAta,
              treasuryPk,
              usdcMint
            )
          )
          .add(
            createTransferCheckedInstruction(
              senderAta,
              usdcMint,
              recipientAta,
              payerPk,
              BigInt(plan.priceUsd) * 1_000_000n,
              6
            )
          );

        setBusyStep("Confirm 3 USDC transfer in Phantom…");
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
        if (!sig) throw new Error(sendRes?.error?.message || "Solana USDC payment failed");

        setBusyStep("Confirming on Solana (~4s)…");
        await new Promise((r) => setTimeout(r, 4000));
        await verifyOnServer({ action: "verify", rail: "solana_usdc", txHash: sig }, true);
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
      await verifyOnServer({ action: "sandbox" }, true);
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
        await verifyOnServer({ action: "restore", backupKey: restoreInput.trim() }, true);
      } else if (manualTx.trim()) {
        await verifyOnServer({ action: "verify", rail, txHash: manualTx.trim() }, true);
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

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
      <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
        <DialogContent className="relative w-full max-w-md rounded-xl bg-[#0c1222] border border-sky-400/20 shadow-2xl overflow-hidden text-slate-100 focus:outline-none">
          <CornerTicks />

          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-400" />
              <DialogTitle className="font-display text-sm font-semibold text-white">
                {status?.active ? "AI Deep Research Pass · Active" : `AI Deep Research Pass · $${plan.priceUsd}`}
              </DialogTitle>
            </div>
            <DialogClose
              className="text-zinc-500 hover:text-white transition cursor-pointer"
              aria-label="Close Pass modal"
            >
              <X className="w-4 h-4" />
            </DialogClose>
          </div>

          <div className="p-5 space-y-4">
            <DialogDescription className="space-y-2 text-xs text-zinc-400 leading-relaxed">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sky-400/15 border border-sky-400/35 font-mono text-[11px] text-sky-300">
                1 Pass = ALL 7 ecosystems · {plan.credits} deep wallets · {plan.durationDays} days
              </span>
              <span className="block text-slate-300">
                Standard trackers only check popular DeFi lists.{" "}
                <strong className="text-white font-medium">AI Deep Research</strong> replays your
                entire lifetime history since <strong className="text-white font-medium">Genesis (2015–2026)</strong> and
                runs our <strong className="text-sky-300 font-medium">DeepSeek AI On-Chain Detective</strong> to identify forgotten contracts, filter scams &amp; build an exact recovery plan.
              </span>
            </DialogDescription>

            {/* Why Deep Research Is Revolutionary */}
            <div className="rounded-lg bg-white/[0.025] border border-white/[0.07] p-3.5 space-y-2.5 text-xs">
              <div className="flex items-start gap-2.5">
                <History className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-slate-100 font-medium">
                    Genesis–2026 History + DeepSeek AI Detective
                  </div>
                  <div className="text-[11px] text-slate-400 leading-snug mt-0.5">
                    Scans every contract &amp; Solana program since block 0, resolves verified names
                    via Sourcify/Blockscout, queries live <code className="text-slate-300">balanceOf / earned</code>,
                    and triages unknown contracts with AI.
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <Layers className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-zinc-100 font-medium">
                    All 7 Ecosystems Unlocked at Once ({plan.credits} wallet credits)
                  </div>
                  <div className="text-[11px] text-zinc-500 leading-snug mt-0.5">
                    Ethereum, Arbitrum, Base, Optimism, Polygon, BNB, Avalanche, Solana, BTC,
                    Starknet, Sui, Aptos &amp; Cosmos. Never pay per chain.
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-zinc-100 font-medium">
                    Zero Codes · Instant Auto-Activation
                  </div>
                  <div className="text-[11px] text-zinc-500 leading-snug mt-0.5">
                    Sign 1 transfer of ${plan.priceUsd} USDC → verified on-chain in ~3s → pass
                    activates automatically in this browser and launches Deep Research right away.
                  </div>
                </div>
              </div>
            </div>

            {status?.active && status.pass ? (
              <div className="rounded-lg bg-emerald-500/[0.07] border border-emerald-500/25 p-4 space-y-2 text-xs font-mono">
                <div className="flex justify-between text-emerald-300">
                  <span>Pass status</span>
                  <span>ACTIVE · ALL 7 ECOSYSTEMS</span>
                </div>
                <div className="flex justify-between text-zinc-300">
                  <span>Deep wallet credits left</span>
                  <span>
                    {status.pass.creditsRemaining} / {status.pass.creditsTotal}
                  </span>
                </div>
                <div className="flex justify-between text-zinc-400">
                  <span>Valid until</span>
                  <span>{status.pass.expiresAt.slice(0, 10)}</span>
                </div>
                {savedBackupKey && (
                  <div className="pt-2 border-t border-emerald-500/20 space-y-1">
                    <div className="text-[10px] text-zinc-400">
                      Optional cross-device key (this browser is already auto-activated):
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 truncate text-[11px] bg-black/50 px-2 py-1 rounded text-emerald-300">
                        {savedBackupKey}
                      </code>
                      <button
                        type="button"
                        onClick={copyKey}
                        className="h-7 px-2 rounded bg-white/[0.08] hover:bg-white/[0.15] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>{copied ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Uniform $3 USDC Payment Method Selector */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-mono text-zinc-400">
                    Choose payment method (any 1 rail unlocks ALL 7 ecosystems):
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                    {(
                      [
                        ["base_usdc", "Base", `${plan.priceUsd} USDC`],
                        ["arb_usdc", "Arbitrum", `${plan.priceUsd} USDC`],
                        ["solana_usdc", "Solana", `${plan.priceUsd} USDC`],
                      ] as const
                    ).map(([id, net, amt]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setRail(id);
                          setError("");
                        }}
                        className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                          rail === id
                            ? "border-emerald-400/60 bg-emerald-500/10 text-white"
                            : "border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <div className="text-[10px] text-zinc-500">Pay via {net}</div>
                        <div className="font-semibold text-emerald-400 mt-0.5">{amt}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePayWithWallet}
                  className="w-full h-10 rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-45 text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wallet className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {busy
                      ? busyStep || "Confirming on-chain…"
                      : `Unlock All 7 Chains · ${plan.priceUsd} USDC (${
                          rail === "base_usdc" ? "Base" : rail === "arb_usdc" ? "Arbitrum" : "Solana"
                        })`}
                  </span>
                </button>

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

                {/* Quiet cross-device restore fallback */}
                <div className="pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowRestore((v) => !v)}
                    className="text-[11px] font-mono text-zinc-500 hover:text-zinc-300 underline underline-offset-4 cursor-pointer"
                  >
                    {showRestore ? "Hide restore" : "Switch device? Restore existing Pass"}
                  </button>

                  {showRestore && (
                    <div className="mt-2.5 space-y-2">
                      <input
                        type="text"
                        value={restoreInput}
                        onChange={(e) => setRestoreInput(e.target.value)}
                        placeholder="Pass recovery key (dzpro_...)"
                        className="w-full h-8 px-3 rounded-lg bg-[#070709] border border-white/[0.1] text-xs font-mono text-zinc-100 placeholder:text-zinc-600"
                      />
                      <input
                        type="text"
                        value={manualTx}
                        onChange={(e) => setManualTx(e.target.value)}
                        placeholder="Or paste payment txHash (0x... / Solana sig)"
                        className="w-full h-8 px-3 rounded-lg bg-[#070709] border border-white/[0.1] text-xs font-mono text-zinc-100 placeholder:text-zinc-600"
                      />
                      <button
                        type="button"
                        disabled={busy || (!restoreInput.trim() && !manualTx.trim())}
                        onClick={handleRestoreOrVerifyManual}
                        className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-35 text-xs text-zinc-200 cursor-pointer"
                      >
                        Verify &amp; Auto-Activate
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {error && <p className="text-[11px] font-mono text-rose-400">{error}</p>}
          </div>
        </DialogContent>
      </DialogViewport>
    </Dialog>
  );
}

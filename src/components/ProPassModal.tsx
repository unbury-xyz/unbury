"use client";

import { verifyAccount } from "@/lib/cash-out";
import { useEffect, useRef, useState, type MouseEvent } from "react";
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
import QRCode from "qrcode";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Layers,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Wallet,
  X,
} from "lucide-react";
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
import { EthIcon, SolIcon } from "./ChainIcons";
import { RadarMark } from "./RadarMark";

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

interface PendingPaymentRecord {
  rail: RailId;
  txHash: string;
  attempt: string;
  createdAt: number;
}

const RAILS = ["base_usdc", "arb_usdc", "solana_usdc", "solana_sol"] as const;
const PENDING_PAYMENT_KEY = "unbury.payment.pending.v1";
const PENDING_PAYMENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const BACKUP_KEY_SESSION = "unbury_pass_backup_key_v1";
const POLL_BACKOFF_MS = [3000, 4000, 5000, 7000] as const;

function isRailId(value: unknown): value is RailId {
  return value === "base_usdc" || value === "arb_usdc" || value === "solana_usdc" || value === "solana_sol";
}

function encodeUsdcTransfer(to: string, amountUnits: bigint): string {
  const toPad = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const amtPad = amountUnits.toString(16).padStart(64, "0");
  return `0xa9059cbb${toPad}${amtPad}`;
}

function savePendingPayment(entry: PendingPaymentRecord): void {
  const raw = JSON.stringify(entry);
  try {
    window.localStorage.setItem(PENDING_PAYMENT_KEY, raw);
  } catch {
    // fallback to sessionStorage below
  }
  try {
    window.sessionStorage.setItem(PENDING_PAYMENT_KEY, raw);
  } catch {
    // ignore storage quota errors
  }
}

function clearPendingPayment(): void {
  try {
    window.localStorage.removeItem(PENDING_PAYMENT_KEY);
  } catch {
    // ignore
  }
  try {
    window.sessionStorage.removeItem(PENDING_PAYMENT_KEY);
  } catch {
    // ignore
  }
}

function loadPendingPayment(): PendingPaymentRecord | null {
  const readFrom = (storage: Storage | undefined): PendingPaymentRecord | null => {
    if (!storage) return null;
    try {
      const parsed = JSON.parse(storage.getItem(PENDING_PAYMENT_KEY) || "null") as Partial<PendingPaymentRecord> | null;
      if (!parsed || typeof parsed.txHash !== "string" || !parsed.txHash.trim() || !isRailId(parsed.rail)) {
        return null;
      }
      const createdAt = typeof parsed.createdAt === "number" && Number.isFinite(parsed.createdAt)
        ? parsed.createdAt
        : Date.now();
      if (Date.now() - createdAt > PENDING_PAYMENT_MAX_AGE_MS) {
        clearPendingPayment();
        return null;
      }
      return {
        rail: parsed.rail,
        txHash: parsed.txHash.trim(),
        attempt:
          typeof parsed.attempt === "string" && parsed.attempt.trim()
            ? parsed.attempt.trim()
            : crypto.randomUUID(),
        createdAt,
      };
    } catch {
      return null;
    }
  };
  return (
    readFrom(typeof window !== "undefined" ? window.localStorage : undefined) ||
    readFrom(typeof window !== "undefined" ? window.sessionStorage : undefined)
  );
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea fallback
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function formatRailCode(rail: string | undefined): string {
  switch (rail) {
    case "base_usdc":
      return "BASE · USDC";
    case "arb_usdc":
      return "ARB · USDC";
    case "solana_usdc":
      return "SOL · USDC";
    case "solana_sol":
      return "SOL · NATIVE";
    case "local_sandbox":
      return "SANDBOX · DEV";
    default:
      return "DP-2026-SIG01";
  }
}

function getExplorerAddressUrl(rail: RailId, address: string): string {
  if (rail === "base_usdc") return `https://basescan.org/address/${address}`;
  if (rail === "arb_usdc") return `https://arbiscan.io/address/${address}`;
  return `https://solscan.io/account/${address}`;
}

function getExplorerName(rail: RailId): string {
  if (rail === "base_usdc") return "BaseScan";
  if (rail === "arb_usdc") return "Arbiscan";
  return "Solscan";
}

function getRailMeta(
  rail: RailId,
  plan: ProStatusData["plan"],
  rails?: ProStatusData["rails"],
) {
  switch (rail) {
    case "base_usdc":
      return {
        title: "Base · USDC",
        network: "Base L2",
        asset: "USDC",
        amountLabel: `${plan.priceUsd} USDC`,
        usdHint: `$${plan.priceUsd}.00`,
        settlement: "~10s · <$0.01 gas",
        tokenLabel: "Base USDC contract",
        tokenAddress: rails?.base_usdc?.usdcContract || "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        treasury: rails?.base_usdc?.treasury || null,
        unavailableReason: "Base USDC treasury is not configured.",
        chain: "evm" as const,
      };
    case "arb_usdc":
      return {
        title: "Arbitrum · USDC",
        network: "Arbitrum One",
        asset: "USDC",
        amountLabel: `${plan.priceUsd} USDC`,
        usdHint: `$${plan.priceUsd}.00`,
        settlement: "~10s · <$0.01 gas",
        tokenLabel: "Arbitrum USDC contract",
        tokenAddress: rails?.arb_usdc?.usdcContract || "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
        treasury: rails?.arb_usdc?.treasury || null,
        unavailableReason: "Arbitrum USDC treasury is not configured.",
        chain: "evm" as const,
      };
    case "solana_usdc":
      return {
        title: "Solana · USDC",
        network: "Solana",
        asset: "USDC (SPL)",
        amountLabel: `${plan.priceUsd} USDC`,
        usdHint: `$${plan.priceUsd}.00`,
        settlement: "~5s · <$0.01 fee",
        tokenLabel: "Solana USDC mint",
        tokenAddress: rails?.solana_usdc?.usdcMint || "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        treasury: rails?.solana_usdc?.treasury || null,
        unavailableReason: "Solana USDC treasury is not configured.",
        chain: "solana" as const,
      };
    case "solana_sol":
      return {
        title: "Solana · SOL",
        network: "Solana",
        asset: "SOL (Native)",
        amountLabel: `${plan.priceSol} SOL`,
        usdHint: `~$${plan.priceUsd}.00`,
        settlement: "~5s · <$0.01 fee",
        tokenLabel: null,
        tokenAddress: null,
        treasury: rails?.solana_sol?.treasury || null,
        unavailableReason: rails?.solana_usdc?.treasury
          ? "Live SOL quote temporarily unavailable."
          : "Solana treasury is not configured.",
        chain: "solana" as const,
      };
  }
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
  const canBuy = Boolean(
    statusState === "ready" && status?.paymentAvailable && status.archiveAvailable && supported,
  );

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
  const [freshPass, setFreshPass] = useState<ProStatusData["pass"]>(null);
  const [justActivated, setJustActivated] = useState(false);
  const [revealKey, setRevealKey] = useState(false);
  const [savedKeyAck, setSavedKeyAck] = useState(false);
  const [copiedField, setCopiedField] = useState<"" | "key" | "treasury" | "token">("");
  const [showManualPay, setShowManualPay] = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [restoreInput, setRestoreInput] = useState("");
  const [manualTx, setManualTx] = useState("");
  const [restoredPending, setRestoredPending] = useState<PendingPaymentRecord | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");

  const cardRef = useRef<HTMLDivElement | null>(null);
  const manualPayRef = useRef<HTMLDivElement | null>(null);
  const manualTxInputRef = useRef<HTMLInputElement | null>(null);

  const plan = status?.plan || {
    priceUsd: 3,
    priceSol: 0.055,
    credits: 50,
    durationDays: 30,
    freeMaxWallets: 5,
    proMaxWallets: 50,
  };

  // Use freshly activated pass immediately before status poll completes, then defer to live status.
  const effectivePass: ProStatusData["pass"] = (() => {
    if (freshPass && status?.pass) {
      if (
        status.pass.expiresAt === freshPass.expiresAt &&
        status.pass.rail === freshPass.rail &&
        status.pass.creditsRemaining <= freshPass.creditsRemaining
      ) {
        return status.pass;
      }
      if (justActivated && freshPass.creditsRemaining > status.pass.creditsRemaining) {
        return freshPass;
      }
    }
    return status?.pass || freshPass;
  })();

  const isActivePass = Boolean(status?.active || justActivated);
  const hasCredits = Boolean(effectivePass && effectivePass.creditsRemaining > 0);
  const isExhaustedPass = Boolean(status?.active && effectivePass && effectivePass.creditsRemaining <= 0);
  const canRunArchive = Boolean(status?.archiveAvailable && hasCredits);
  const showCheckout = (!isActivePass || isExhaustedPass) && canBuy;

  const selectedRailMeta = getRailMeta(rail, plan, status?.rails);
  const selectedTreasury = selectedRailMeta.treasury;

  useEffect(() => {
    if (!open) {
      setFreshPass(null);
      setJustActivated(false);
      return;
    }
    const sols = discoverSolanaWallets();
    setSolWallets(sols);
    if (sols.length > 0) setSelectedSolId((prev) => prev || sols[0].id);
    discoverEvmWallets().then((evms) => {
      setEvmWallets(evms);
      if (evms.length > 0) setSelectedEvmId((prev) => prev || evms[0].id);
    });

    const pending = loadPendingPayment();
    if (pending) {
      setRestoredPending(pending);
      setManualTx(pending.txHash);
      setRestoreRail(pending.rail);
      setRail(pending.rail);
      setShowRestore(true);
    } else {
      setRestoredPending(null);
    }

    try {
      const cachedKey = window.sessionStorage.getItem(BACKUP_KEY_SESSION);
      if (cachedKey) setSavedBackupKey(cachedKey);
    } catch {
      // ignore
    }
  }, [open]);

  // Generate CSP-safe QR code data URL whenever manual payment panel is visible for the active rail.
  useEffect(() => {
    let cancelled = false;
    if (!open || !showManualPay || !selectedTreasury) {
      setQrDataUrl("");
      return;
    }
    QRCode.toDataURL(selectedTreasury, {
      margin: 1,
      width: 152,
      color: { dark: "#101112", light: "#f6f4ee" },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [open, showManualPay, selectedTreasury]);

  // Subtle pointer-tilt specular glare on desktop fine-pointer devices with motion enabled.
  const handleCardMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el || typeof window === "undefined") return;
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !window.matchMedia("(pointer: fine)").matches
    ) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const rotY = (px - 0.5) * 7;
    const rotX = (0.5 - py) * 5;
    el.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
    el.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
    el.style.setProperty("--glare-o", "1");
  };

  const handleCardMouseLeave = () => {
    const el = cardRef.current;
    if (!el) return;
    el.style.transform = "perspective(900px) rotateX(0deg) rotateY(0deg)";
    el.style.setProperty("--glare-o", "0");
  };

  const triggerCopy = async (text: string, field: "key" | "treasury" | "token") => {
    const ok = await copyTextWithFallback(text);
    if (ok) {
      setCopiedField(field);
      setTimeout(() => setCopiedField((prev) => (prev === field ? "" : prev)), 2200);
    }
  };

  const downloadRecoveryTxt = () => {
    if (!savedBackupKey) return;
    const expiresLine = effectivePass?.expiresAt
      ? `Valid until: ${effectivePass.expiresAt.slice(0, 10)}`
      : `Duration: ${plan.durationDays} days from activation`;
    const railLine = effectivePass?.rail ? `Payment rail: ${formatRailCode(effectivePass.rail)}` : "";
    const content = [
      "UNBURY DEEP PASS — RECOVERY KEY",
      "================================",
      "",
      `Recovery Key: ${savedBackupKey}`,
      expiresLine,
      railLine,
      "",
      "KEEP THIS FILE PRIVATE AND SAFE.",
      "Unbury cannot regenerate this key after you clear browser data.",
      "",
      "How to restore your pass on another device or browser:",
      "1. Open Unbury and click Deep Pass in the top bar.",
      '2. Click "Restore a pass or verify a payment".',
      "3. Paste your Recovery Key above and click Verify & Activate.",
      "",
    ]
      .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
      .join("\n");

    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "unbury-deep-pass-recovery.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  /**
   * Polls `/api/pro/activate` with exponential backoff (3s -> 4s -> 5s -> 7s) when an
   * L2/Solana transaction is still confirming, and honors `429 Retry-After` without aborting.
   */
  const verifyOnServerWithPolling = async (
    payload: Record<string, unknown>,
    allowPolling: boolean,
  ) => {
    if (payload.action === "verify" && typeof payload.txHash === "string" && isRailId(payload.rail)) {
      const txHash = payload.txHash.trim();
      const existing = loadPendingPayment();
      const attempt =
        typeof payload.attempt === "string" && payload.attempt
          ? payload.attempt
          : existing?.txHash === txHash && existing.rail === payload.rail && existing.attempt
            ? existing.attempt
            : crypto.randomUUID();
      const record: PendingPaymentRecord = {
        rail: payload.rail,
        txHash,
        attempt,
        createdAt:
          existing?.txHash === txHash && existing.rail === payload.rail
            ? existing.createdAt
            : Date.now(),
      };
      savePendingPayment(record);
      setRestoredPending(record);
      payload = { ...payload, txHash, attempt };
    }

    const maxAttempts = allowPolling ? 12 : 1;
    for (let attemptIdx = 1; attemptIdx <= maxAttempts; attemptIdx++) {
      setBusyStep(
        attemptIdx === 1
          ? "Verifying payment on-chain…"
          : `Confirming on-chain (check ${attemptIdx}/${maxAttempts})…`,
      );
      const res = await fetch("/api/pro/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000),
      }).catch(() => null);

      const backoffMs =
        POLL_BACKOFF_MS[Math.min(attemptIdx - 1, POLL_BACKOFF_MS.length - 1)];

      if (!res) {
        if (allowPolling && attemptIdx < maxAttempts) {
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }
        throw new Error(
          "Connection interrupted. Your tx hash is saved — retry verification without paying again.",
        );
      }

      if (res.status === 429 && attemptIdx < maxAttempts) {
        const rawRetry = Number(res.headers.get("retry-after"));
        const retrySec = Number.isFinite(rawRetry) && rawRetry > 0 ? Math.min(30, Math.ceil(rawRetry)) : 6;
        setBusyStep(`Rate limited — retrying in ${retrySec}s…`);
        await new Promise((r) => setTimeout(r, retrySec * 1000));
        continue;
      }

      const data = await res.json().catch(() => null);
      if (!data) {
        if (allowPolling && attemptIdx < maxAttempts) {
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }
        throw new Error(
          "Connection interrupted. Your tx hash is saved — retry verification without paying again.",
        );
      }

      if (res.ok && data?.ok) {
        if (data.backupKey) {
          const bk = String(data.backupKey);
          setSavedBackupKey(bk);
          setRevealKey(false);
          setSavedKeyAck(false);
          try {
            window.sessionStorage.setItem(BACKUP_KEY_SESSION, bk);
          } catch {
            // ignore
          }
        }
        if (data.pass) {
          setFreshPass({
            creditsRemaining: Number(data.pass.creditsRemaining ?? plan.credits),
            creditsTotal: Number(data.pass.creditsTotal ?? plan.credits),
            maxWallets: Number(data.pass.maxWallets ?? plan.proMaxWallets),
            expiresAt: String(data.pass.expiresAt || ""),
            rail: String(data.pass.rail || payload.rail || ""),
          });
        }
        if (payload.action === "verify") {
          clearPendingPayment();
          setRestoredPending(null);
          setManualTx("");
        }
        setJustActivated(true);
        onActivated(false);
        return;
      }

      const isPending = res.status === 202 || Boolean(data?.pending);
      if (isPending && attemptIdx < maxAttempts) {
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      throw new Error(data?.error || "Activation failed");
    }
  };

  const openManualPaymentPanel = () => {
    setError("");
    setShowManualPay(true);
    setRestoreRail(rail);
    requestAnimationFrame(() => {
      manualPayRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  };

  const handlePayWithWallet = async () => {
    setError("");
    if (manualTx.trim()) {
      setShowRestore(true);
      setError("A payment hash is already saved. Verify it first so you do not pay twice.");
      return;
    }

    // If no browser wallet extension is detected for the selected rail, guide cleanly to Pay manually.
    const isEvm = rail === "base_usdc" || rail === "arb_usdc";
    const detected = isEvm
      ? evmWallets.length > 0
        ? evmWallets
        : await discoverEvmWallets()
      : solWallets.length > 0
        ? solWallets
        : discoverSolanaWallets();
    if (isEvm && detected.length !== evmWallets.length) setEvmWallets(detected as DiscoveredEvmWallet[]);
    if (!isEvm && detected.length !== solWallets.length) setSolWallets(detected as DiscoveredSolanaWallet[]);
    if (detected.length === 0) {
      openManualPaymentPanel();
      return;
    }

    setBusy(true);
    setBusyStep("Connecting wallet…");
    try {
      const readiness: ProStatusData = await fetch("/api/pro/status", { cache: "no-store" }).then((r) =>
        r.json(),
      );
      const readinessHasCredits = Boolean(
        readiness.active && readiness.pass && readiness.pass.creditsRemaining > 0,
      );
      if (
        !readiness.paymentAvailable ||
        !readiness.archiveAvailable ||
        readinessHasCredits ||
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
        const wallets = detected as DiscoveredEvmWallet[];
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

        // Persist immediately to localStorage BEFORE waiting for confirmation.
        const attempt = crypto.randomUUID();
        const pendingRec: PendingPaymentRecord = {
          rail,
          txHash,
          attempt,
          createdAt: Date.now(),
        };
        savePendingPayment(pendingRec);
        setRestoredPending(pendingRec);
        setManualTx(txHash);
        setRestoreRail(rail);
        setShowRestore(true);

        setBusyStep("Waiting for L2 confirmation…");
        await new Promise((r) => setTimeout(r, 2500));
        await verifyOnServerWithPolling({ action: "verify", rail, txHash, attempt }, true);
      } else {
        const railCfg = status?.rails?.[rail];
        if (!railCfg?.treasury) {
          throw new Error("Solana treasury address is not configured yet.");
        }
        const wallets = detected as DiscoveredSolanaWallet[];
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

        // Persist immediately to localStorage BEFORE waiting for confirmation.
        const attempt = crypto.randomUUID();
        const pendingRec: PendingPaymentRecord = {
          rail,
          txHash: sig,
          attempt,
          createdAt: Date.now(),
        };
        savePendingPayment(pendingRec);
        setRestoredPending(pendingRec);
        setManualTx(sig);
        setRestoreRail(rail);
        setShowRestore(true);

        setBusyStep("Confirming on Solana…");
        await new Promise((r) => setTimeout(r, 3000));
        await verifyOnServerWithPolling({ action: "verify", rail, txHash: sig, attempt }, true);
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

  const handleVerifyTx = async (targetRail: RailId, txHashRaw: string) => {
    const clean = txHashRaw.trim();
    if (!clean) {
      setError("Paste a payment transaction hash or Solana signature.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await verifyOnServerWithPolling({ action: "verify", rail: targetRail, txHash: clean }, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verification failed");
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

  const isEvmRail = rail === "base_usdc" || rail === "arb_usdc";
  const activeWalletList = isEvmRail ? evmWallets : solWallets;
  const activeWalletId = isEvmRail ? selectedEvmId : selectedSolId;
  const activeWallet = activeWalletList.find((w) => w.id === activeWalletId) || activeWalletList[0] || null;
  const paymentsPaused = statusState === "ready" && !status?.paymentAvailable;

  // Card status badge & telemetry copy
  const cardBadge = (() => {
    if (statusState === "checking" && !justActivated) {
      return {
        label: "CHECKING",
        cls: "border-[#f6f4ee]/20 bg-[#101112]/80 text-[#f6f4ee]/70",
        dot: "bg-[#f6f4ee]/50",
      };
    }
    if (isActivePass && hasCredits) {
      return {
        label: "ACTIVE",
        cls: "border-emerald-400/50 bg-[#101112]/85 text-emerald-300",
        dot: "bg-emerald-400 shadow-[0_0_8px_rgba(126,214,165,0.75)]",
      };
    }
    if (isExhaustedPass) {
      return {
        label: "CREDITS USED · RENEW",
        cls: "border-action/70 bg-action/20 text-[#ffab84]",
        dot: "bg-action",
      };
    }
    if (canBuy) {
      return {
        label: "READY TO UNLOCK",
        cls: "border-action/60 bg-[#101112]/85 text-[#ff8254]",
        dot: "bg-action",
      };
    }
    return {
      label: "OWN RPC MODE",
      cls: "border-[#f6f4ee]/25 bg-[#101112]/85 text-[#f6f4ee]/80",
      dot: "bg-[#f6f4ee]/60",
    };
  })();

  const meterTotal = 10;
  const meterFilled = (() => {
    if (!effectivePass || effectivePass.creditsTotal <= 0) return 0;
    if (effectivePass.creditsRemaining <= 0) return 0;
    const raw = Math.round((effectivePass.creditsRemaining / effectivePass.creditsTotal) * meterTotal);
    return Math.max(1, Math.min(meterTotal, raw));
  })();

  const maskedKey = savedBackupKey
    ? `${savedBackupKey.slice(0, 8)}${"•".repeat(Math.min(28, Math.max(12, savedBackupKey.length - 12)))}${savedBackupKey.slice(-4)}`
    : "";

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm" />
      <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
        <DialogContent className="relative w-full max-w-[492px] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-panel border border-[#f6f4ee]/15 shadow-[0_28px_80px_-20px_rgba(0,0,0,0.95)] text-[#f6f4ee] focus:outline-none">
          {/* Sticky Header */}
          <div className="sticky top-0 z-20 bg-panel/95 backdrop-blur-md px-5 py-3.5 border-b border-[#f6f4ee]/[0.09] flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex [&_.wordmark-radar]:!w-5 [&_.wordmark-radar]:!h-5">
                <RadarMark />
              </span>
              <DialogTitle className="font-display text-sm font-semibold tracking-[-0.02em] text-[#f6f4ee] truncate">
                {isActivePass && hasCredits
                  ? "Deep Pass · Active"
                  : isExhaustedPass
                    ? "Deep Pass · 0 Credits Left"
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

          <div className="p-4 sm:p-5 space-y-4">
            <DialogDescription className="sr-only">
              Unbury Deep Pass unlocks {plan.credits} archive credits for {plan.durationDays} days across up to{" "}
              {plan.proMaxWallets} wallets. Standard scans remain free.
            </DialogDescription>

            {/* HERO COLLECTIBLE PASS CARD */}
            <div
              ref={cardRef}
              onMouseMove={handleCardMouseMove}
              onMouseLeave={handleCardMouseLeave}
              style={{
                transition: "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
                willChange: "transform",
              }}
              className="relative aspect-[16/9.5] min-h-[214px] w-full overflow-hidden rounded-xl border border-[#f6f4ee]/20 bg-[#101112] shadow-[0_22px_50px_-24px_rgba(0,0,0,0.95),inset_0_1px_0_rgba(246,244,238,0.16)]"
            >
              {/* Artwork */}
              <img
                src="/deep-pass-art.webp"
                alt=""
                aria-hidden="true"
                className="absolute inset-0 h-full w-full object-cover object-right select-none pointer-events-none"
              />

              {/* Left-to-right obsidian readability scrim */}
              <div
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none"
                style={{
                  background:
                    "linear-gradient(90deg, rgba(16,17,18,0.92) 0%, rgba(16,17,18,0.68) 46%, rgba(16,17,18,0.12) 100%)",
                }}
              />
              {/* Bottom telemetry legibility vignette */}
              <div
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none"
                style={{
                  background:
                    "linear-gradient(180deg, rgba(16,17,18,0.34) 0%, transparent 32%, rgba(16,17,18,0.78) 100%)",
                }}
              />

              {/* Dynamic pointer-tilt specular glare */}
              <div
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none transition-opacity duration-200"
                style={{
                  opacity: "var(--glare-o, 0)",
                  background:
                    "radial-gradient(280px circle at var(--gx, 50%) var(--gy, 50%), rgba(246,244,238,0.16), rgba(255,104,56,0.08) 42%, transparent 72%)",
                }}
              />

              {/* Precision corner registration marks */}
              <span
                aria-hidden="true"
                className="absolute top-1.5 left-2 font-mono text-[9px] leading-none text-[#f6f4ee]/35 select-none pointer-events-none"
              >
                +
              </span>
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-2 font-mono text-[9px] leading-none text-[#f6f4ee]/35 select-none pointer-events-none"
              >
                +
              </span>
              <span
                aria-hidden="true"
                className="absolute bottom-1.5 left-2 font-mono text-[9px] leading-none text-[#f6f4ee]/35 select-none pointer-events-none"
              >
                +
              </span>
              <span
                aria-hidden="true"
                className="absolute bottom-1.5 right-2 font-mono text-[9px] leading-none text-[#f6f4ee]/35 select-none pointer-events-none"
              >
                +
              </span>

              {/* Card Foreground Layout */}
              <div className="relative z-10 h-full flex flex-col justify-between p-4 sm:p-[18px]">
                {/* Top row: Brand + Stamp */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex [&_.wordmark-radar]:!w-[18px] [&_.wordmark-radar]:!h-[18px]">
                      <RadarMark />
                    </span>
                    <span className="font-display text-[12px] font-semibold tracking-[-0.04em] text-[#f6f4ee]">
                      UNBURY
                    </span>
                  </div>

                  <div className="flex flex-col items-end gap-1">
                    <span className="font-mono text-[9px] tracking-[0.16em] text-[#f6f4ee]/70 uppercase">
                      DEEP PASS · 01
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border font-mono text-[9px] font-semibold tracking-[0.11em] uppercase backdrop-blur-sm ${cardBadge.cls}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${cardBadge.dot}`} />
                      {cardBadge.label}
                    </span>
                  </div>
                </div>

                {/* Center-left editorial display */}
                <div className="max-w-[66%] sm:max-w-[64%] space-y-1.5 my-auto py-2">
                  <div className="font-display text-[22px] sm:text-[26px] font-semibold tracking-[-0.04em] leading-[1.02] text-[#f6f4ee] drop-shadow-[0_2px_12px_rgba(16,17,18,0.85)]">
                    ARCHIVE ACCESS
                  </div>
                  <div className="font-mono text-[9.5px] sm:text-[10px] tracking-[0.04em] text-[#f6f4ee]/88 leading-snug whitespace-nowrap">
                    ${plan.priceUsd} · {plan.credits} CREDITS · {plan.durationDays} DAYS
                  </div>
                  <div className="font-mono text-[9.5px] sm:text-[10px] tracking-[0.09em] text-[#f6f4ee]/60 uppercase whitespace-nowrap">
                    {isActivePass && effectivePass
                      ? `${formatRailCode(effectivePass.rail)} · EXP ${effectivePass.expiresAt.slice(0, 10)}`
                      : `UP TO ${plan.proMaxWallets} WALLETS · DP-2026-SIG01`}
                  </div>
                </div>

                {/* Bottom edge: Physical segmented credit meter when active */}
                {isActivePass && effectivePass ? (
                  <div className="pt-1.5 space-y-1">
                    <div className="flex items-center justify-between font-mono text-[9.5px] tracking-[0.08em] uppercase">
                      <span className="text-[#f6f4ee]/68">Archive Credits</span>
                      <span
                        className={
                          hasCredits ? "text-[#f6f4ee] font-semibold" : "text-[#ffab84] font-semibold"
                        }
                      >
                        {effectivePass.creditsRemaining} / {effectivePass.creditsTotal}
                      </span>
                    </div>
                    <div
                      className="grid grid-cols-10 gap-1"
                      role="meter"
                      aria-label="Archive credits remaining"
                      aria-valuemin={0}
                      aria-valuemax={effectivePass.creditsTotal}
                      aria-valuenow={effectivePass.creditsRemaining}
                    >
                      {Array.from({ length: meterTotal }).map((_, idx) => {
                        const lit = idx < meterFilled;
                        const isLeading = lit && idx === meterFilled - 1;
                        return (
                          <span
                            key={idx}
                            className={`h-1.5 rounded-[2px] transition-colors ${
                              isLeading
                                ? "bg-[#f6f4ee] shadow-[0_0_8px_rgba(246,244,238,0.65)]"
                                : lit
                                  ? "bg-action shadow-[0_0_6px_rgba(255,104,56,0.45)]"
                                  : "bg-[#f6f4ee]/14 border border-[#f6f4ee]/10"
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between font-mono text-[9.5px] tracking-[0.1em] text-[#f6f4ee]/58 uppercase pt-1 border-t border-[#f6f4ee]/12">
                    <span>STANDARD SCANS STAY FREE</span>
                    <span>NON-CUSTODIAL</span>
                  </div>
                )}
              </div>
            </div>

            {/* Restored Pending Payment Banner (persisted in localStorage across reloads for 24h) */}
            {restoredPending && !justActivated && (
              <div className="rounded-xl bg-action/[0.1] border border-action/45 p-3.5 space-y-2 text-xs">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-action shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="font-semibold text-[#f6f4ee]">
                      Pending payment saved — do not pay again
                    </div>
                    <p className="text-[11px] text-[#f6f4ee]/75 font-mono truncate">
                      {formatRailCode(restoredPending.rail)} · {restoredPending.txHash}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleVerifyTx(restoredPending.rail, restoredPending.txHash)}
                    className="h-8 px-3 rounded-lg bg-action hover:bg-action-hover disabled:opacity-45 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    <span>Verify saved payment</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      clearPendingPayment();
                      setRestoredPending(null);
                      setManualTx("");
                    }}
                    className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#f6f4ee]/75 text-xs cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {/* Service Unavailable / Checking / Paused Status Banner */}
            {!justActivated &&
              (statusState !== "ready" || (!status?.active && !canBuy) || !status?.archiveAvailable) && (
                <div className="rounded-xl bg-[#101112]/80 border border-[#f6f4ee]/12 p-4 text-xs space-y-3">
                  <div role="status" className="space-y-1">
                    <p className="font-semibold text-sm text-[#f6f4ee]">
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
                        className="rounded-lg h-9 px-3.5 bg-white/[0.08] hover:bg-white/[0.14] text-[#f6f4ee] cursor-pointer"
                        onClick={onRefresh}
                      >
                        Check again
                      </button>
                    </div>
                  )}
                </div>
              )}

            {/* 2-Column Scannable Benefits Strip + Collapsible Technical Limits */}
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="rounded-xl bg-[#101112]/70 border border-[#f6f4ee]/10 p-3 flex items-start gap-2.5">
                  <History className="w-4 h-4 text-action shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#f6f4ee]">Archive History</div>
                    <div className="text-[10.5px] font-mono text-slate-300/85 mt-0.5">
                      15 EVM chains · 15k SOL
                    </div>
                  </div>
                </div>
                <div className="rounded-xl bg-[#101112]/70 border border-[#f6f4ee]/10 p-3 flex items-start gap-2.5">
                  <Layers className="w-4 h-4 text-action shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#f6f4ee]">
                      Batch {plan.proMaxWallets} Wallets
                    </div>
                    <div className="text-[10.5px] font-mono text-slate-300/85 mt-0.5">
                      7 ecosystems · 1 credit/scan
                    </div>
                  </div>
                </div>
              </div>

              <details className="rounded-xl border border-[#f6f4ee]/10 bg-[#101112]/40 px-3 py-2 text-[11.5px] text-slate-300">
                <summary className="cursor-pointer font-mono text-[11px] text-[#f6f4ee]/80 hover:text-[#f6f4ee] select-none">
                  Technical limits &amp; coverage
                </summary>
                <ul className="mt-2.5 space-y-1.5 text-[11.5px] text-slate-300 leading-relaxed list-disc pl-4">
                  <li>
                    Up to 15 EVM networks and 12,000 transfers per direction per network.
                  </li>
                  <li>
                    Up to 150 Solana transactions sampled from 15,000 signatures. Provider limits apply.
                  </li>
                  <li>
                    Batch scans of up to {plan.proMaxWallets} addresses across seven ecosystems.
                    {status?.aiAvailable
                      ? " Optional DeepSeek analysis uses transaction samples and contract data."
                      : " Includes a rule-based recovery plan."}
                  </li>
                </ul>
              </details>
            </div>

            {/* ACTIVE PASS PANEL */}
            {isActivePass && (
              <div className="rounded-xl bg-[#101112]/80 border border-[#f6f4ee]/15 p-4 space-y-3.5">
                {effectivePass && (
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-white/[0.03] border border-[#f6f4ee]/[0.08] py-2 px-1.5">
                      <div className="text-[10px] font-mono uppercase text-slate-400">Credits</div>
                      <div
                        className={`text-sm font-mono font-semibold mt-0.5 ${
                          hasCredits ? "text-[#f6f4ee]" : "text-[#ffab84]"
                        }`}
                      >
                        {effectivePass.creditsRemaining}/{effectivePass.creditsTotal}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] border border-[#f6f4ee]/[0.08] py-2 px-1.5">
                      <div className="text-[10px] font-mono uppercase text-slate-400">Batch</div>
                      <div className="text-sm font-mono font-semibold text-[#f6f4ee] mt-0.5">
                        {effectivePass.maxWallets}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] border border-[#f6f4ee]/[0.08] py-2 px-1.5">
                      <div className="text-[10px] font-mono uppercase text-slate-400">Expires</div>
                      <div className="text-xs font-mono font-semibold text-[#f6f4ee] mt-1">
                        {effectivePass.expiresAt.slice(0, 10)}
                      </div>
                    </div>
                  </div>
                )}

                {isExhaustedPass && (
                  <div className="rounded-lg bg-action/[0.1] border border-action/40 px-3 py-2.5 text-xs text-[#f6f4ee] flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#ffab84]">0 credits left</span>
                    <span className="font-mono text-[11px] text-[#f6f4ee]/80">
                      Renew below for {plan.credits} fresh credits
                    </span>
                  </div>
                )}

                {/* Dedicated Recovery Key Vault */}
                {savedBackupKey && (
                  <div className="rounded-xl bg-[#161719] border border-[#f6f4ee]/15 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f6f4ee]">
                        <KeyRound className="w-3.5 h-3.5 text-action" />
                        <span>Recovery Key Vault</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRevealKey((v) => !v)}
                        className="h-7 px-2 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-mono text-[#f6f4ee]/85 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {revealKey ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                        <span>{revealKey ? "Hide" : "Reveal"}</span>
                      </button>
                    </div>

                    <div className="rounded-lg bg-[#101112] border border-[#f6f4ee]/12 p-2.5">
                      <code
                        className={`block font-mono text-[11.5px] leading-relaxed ${
                          revealKey
                            ? "break-all select-all text-[#f6f4ee]"
                            : "tracking-wider text-[#f6f4ee]/65 select-none"
                        }`}
                      >
                        {revealKey ? savedBackupKey : maskedKey}
                      </code>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => triggerCopy(savedBackupKey, "key")}
                        className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-[#f6f4ee] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedField === "key" ? (
                          <Check className="w-3.5 h-3.5 text-action" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedField === "key" ? "Copied!" : "Copy key"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={downloadRecoveryTxt}
                        className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-[#f6f4ee] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download .txt</span>
                      </button>
                    </div>

                    <label className="flex items-center gap-2 text-[11.5px] text-[#f6f4ee]/85 cursor-pointer select-none pt-0.5">
                      <input
                        type="checkbox"
                        checked={savedKeyAck}
                        onChange={(e) => setSavedKeyAck(e.target.checked)}
                        className="w-3.5 h-3.5 rounded accent-[#ff6838] cursor-pointer"
                      />
                      <span>I saved this key</span>
                    </label>

                    <p className="flex items-start gap-1.5 text-[11px] text-[#ffab84]/90 leading-snug">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-action" />
                      <span>Unbury cannot regenerate this key after you clear browser data.</span>
                    </p>
                  </div>
                )}

                {!isExhaustedPass && (
                  <button
                    type="button"
                    disabled={!canRunArchive}
                    onClick={() => {
                      if (!canRunArchive) return;
                      onActivated(true);
                      onClose();
                    }}
                    className="w-full h-10 rounded-xl bg-action hover:bg-action-hover disabled:opacity-40 text-slate-950 font-sans font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <span>
                      {!status?.archiveAvailable
                        ? "Archive service temporarily unavailable"
                        : "Start Deep Research"}
                    </span>
                    {canRunArchive && <ArrowRight className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
            )}

            {/* PAID CHECKOUT & WALLETLESS MANUAL PAYMENT PATH (also revealed for exhausted passes!) */}
            {showCheckout && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-[#f6f4ee]">
                    {isExhaustedPass
                      ? `Renew / Top up Pass ($${plan.priceUsd})`
                      : "Select payment network"}
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-400">One-time · No renewal</div>
                </div>

                {/* 4 Distinct Rail Tiles */}
                <div className="grid grid-cols-2 gap-2">
                  {RAILS.map((id) => {
                    const meta = getRailMeta(id, plan, status?.rails);
                    const available = Boolean(meta.treasury);
                    const selected = rail === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        disabled={busy || !available}
                        title={!available ? meta.unavailableReason : `${meta.title} (${meta.amountLabel})`}
                        onClick={() => {
                          setRail(id);
                          if (!manualTx) setRestoreRail(id);
                          setError("");
                        }}
                        className={`relative p-2.5 rounded-xl border text-left transition ${
                          selected
                            ? "border-action bg-action/[0.11] text-[#f6f4ee] shadow-[0_0_0_1px_rgba(255,104,56,0.28)]"
                            : "border-[#f6f4ee]/10 bg-[#101112]/65 text-[#f6f4ee]/85 hover:border-[#f6f4ee]/25 hover:text-[#f6f4ee]"
                        } ${!available ? "opacity-45 cursor-not-allowed" : "cursor-pointer"}`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {meta.chain === "evm" ? (
                              <EthIcon className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <SolIcon className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span className="text-[11.5px] font-semibold truncate">{meta.title}</span>
                          </div>
                          {selected && <Check className="w-3.5 h-3.5 text-action shrink-0" />}
                        </div>

                        <div className="mt-1.5 flex items-baseline gap-1.5 font-mono">
                          <span className="text-xs font-semibold text-[#f6f4ee]">{meta.amountLabel}</span>
                          {id === "solana_sol" && (
                            <span className="text-[10px] text-slate-300/80">{meta.usdHint}</span>
                          )}
                        </div>

                        <div className="mt-1 text-[10px] font-mono text-slate-400 truncate">
                          {available ? meta.settlement : meta.unavailableReason}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Detected Wallet Row Upfront BEFORE CTA */}
                <div className="rounded-xl bg-[#101112]/65 border border-[#f6f4ee]/10 px-3 py-2.5 text-[11.5px]">
                  {activeWalletList.length > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-mono text-[#f6f4ee]/90">
                        <span className="w-1.5 h-1.5 rounded-full bg-action" />
                        <span>
                          Detected: <strong className="text-[#f6f4ee]">{activeWallet?.name}</strong>
                        </span>
                      </div>
                      {activeWalletList.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {activeWalletList.map((w) => (
                            <button
                              key={w.id}
                              type="button"
                              onClick={() =>
                                isEvmRail ? setSelectedEvmId(w.id) : setSelectedSolId(w.id)
                              }
                              className={`px-2 py-0.5 rounded-md border font-mono text-[10.5px] transition cursor-pointer ${
                                activeWalletId === w.id
                                  ? "border-action bg-action/18 text-[#f6f4ee]"
                                  : "border-[#f6f4ee]/12 bg-white/[0.02] text-slate-300 hover:text-[#f6f4ee]"
                              }`}
                            >
                              {w.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-slate-300 leading-snug">
                      No browser wallet detected — use{" "}
                      <button
                        type="button"
                        onClick={openManualPaymentPanel}
                        className="text-[#f6f4ee] underline decoration-action/70 underline-offset-2 hover:text-action cursor-pointer"
                      >
                        Pay manually below
                      </button>
                      , or install Rabby / Phantom.
                    </div>
                  )}
                </div>

                {/* Primary Burnt-Orange CTA */}
                <button
                  type="button"
                  disabled={
                    busy ||
                    !status?.paymentAvailable ||
                    !status?.archiveAvailable ||
                    !selectedTreasury
                  }
                  onClick={handlePayWithWallet}
                  className="w-full h-11 rounded-xl bg-action hover:bg-action-hover disabled:opacity-45 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer shadow-[0_8px_24px_-10px_rgba(255,104,56,0.75)]"
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : activeWalletList.length === 0 ? (
                    <QrCode className="w-4 h-4" />
                  ) : (
                    <Wallet className="w-4 h-4" />
                  )}
                  <span>
                    {busy
                      ? busyStep || "Confirming on-chain…"
                      : activeWalletList.length === 0
                        ? `Pay manually · ${selectedRailMeta.amountLabel} (${selectedRailMeta.title})`
                        : `${isExhaustedPass ? "Renew pass" : "Unlock pass"} · ${selectedRailMeta.amountLabel} (${
                            rail === "base_usdc"
                              ? "Base"
                              : rail === "arb_usdc"
                                ? "Arbitrum"
                                : rail === "solana_usdc"
                                  ? "Solana"
                                  : `~$${plan.priceUsd}.00`
                          })`}
                  </span>
                </button>

                {/* Expandable Manual Payment (Mobile / Hardware / Exchange) */}
                {selectedTreasury && (
                  <div
                    ref={manualPayRef}
                    className="rounded-xl border border-[#f6f4ee]/12 bg-[#101112]/65 overflow-hidden"
                  >
                    <button
                      type="button"
                      aria-expanded={showManualPay}
                      onClick={() => {
                        setShowManualPay((v) => !v);
                        setRestoreRail(rail);
                      }}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-medium text-[#f6f4ee]/90 hover:text-[#f6f4ee] hover:bg-white/[0.03] transition cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <QrCode className="w-3.5 h-3.5 text-action" />
                        <span>Pay manually (mobile / hardware / exchange)</span>
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 transition-transform ${
                          showManualPay ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {showManualPay && (
                      <div className="px-3.5 pb-3.5 pt-2 border-t border-[#f6f4ee]/[0.08] space-y-3 text-xs">
                        <div className="flex flex-col sm:flex-row items-start gap-3">
                          {/* Scannable QR code */}
                          <div className="shrink-0 self-center sm:self-start p-1.5 rounded-xl bg-[#f6f4ee] border border-[#f6f4ee]/20">
                            {qrDataUrl ? (
                              <img
                                src={qrDataUrl}
                                alt={`QR code for ${selectedRailMeta.title} treasury`}
                                width={128}
                                height={128}
                                className="block w-[124px] h-[124px] rounded-md"
                              />
                            ) : (
                              <div className="w-[124px] h-[124px] flex items-center justify-center text-[#101112]/60 font-mono text-[10px]">
                                Generating QR…
                              </div>
                            )}
                          </div>

                          {/* Network / Amount / Address */}
                          <div className="flex-1 min-w-0 space-y-2 w-full">
                            <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                              <div className="rounded-lg bg-white/[0.03] border border-[#f6f4ee]/[0.08] px-2 py-1.5">
                                <div className="text-[9.5px] text-slate-400 uppercase">Network</div>
                                <div className="text-[#f6f4ee] font-semibold truncate">
                                  {selectedRailMeta.network}
                                </div>
                              </div>
                              <div className="rounded-lg bg-white/[0.03] border border-[#f6f4ee]/[0.08] px-2 py-1.5">
                                <div className="text-[9.5px] text-slate-400 uppercase">Exact Amount</div>
                                <div className="text-[#ff8254] font-semibold truncate">
                                  {selectedRailMeta.amountLabel}
                                </div>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[10px] font-mono uppercase text-slate-400">
                                <span>Treasury address</span>
                                <a
                                  href={getExplorerAddressUrl(rail, selectedTreasury)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#f6f4ee]/80 hover:text-action normal-case"
                                >
                                  <span>{getExplorerName(rail)}</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </div>
                              <div className="rounded-lg bg-black/50 border border-[#f6f4ee]/12 p-2 font-mono text-[10px] tracking-[-0.02em] leading-relaxed break-all select-all text-[#f6f4ee]">
                                {selectedTreasury}
                              </div>
                              <button
                                type="button"
                                onClick={() => triggerCopy(selectedTreasury, "treasury")}
                                className="h-7 px-2.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-[11px] font-medium text-[#f6f4ee] inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {copiedField === "treasury" ? (
                                  <Check className="w-3 h-3 text-action" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>{copiedField === "treasury" ? "Copied!" : "Copy address"}</span>
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Canonical USDC Token Contract / Mint for USDC Rails */}
                        {selectedRailMeta.tokenAddress && selectedRailMeta.tokenLabel && (
                          <div className="rounded-lg bg-white/[0.025] border border-[#f6f4ee]/[0.08] p-2.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[10px] font-mono uppercase text-slate-400">
                                {selectedRailMeta.tokenLabel}
                              </div>
                              <code className="block text-[10.5px] font-mono text-[#f6f4ee]/85 break-all">
                                {selectedRailMeta.tokenAddress}
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => triggerCopy(selectedRailMeta.tokenAddress!, "token")}
                              className="h-7 px-2 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-[10.5px] font-mono text-[#f6f4ee] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              {copiedField === "token" ? (
                                <Check className="w-3 h-3 text-action" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>{copiedField === "token" ? "Copied" : "Copy"}</span>
                            </button>
                          </div>
                        )}

                        {/* Inline Manual Tx Verification */}
                        <div className="pt-2 border-t border-[#f6f4ee]/[0.08] space-y-2">
                          <label
                            htmlFor="manual-tx-input"
                            className="block text-[11px] font-mono text-[#f6f4ee]/85"
                          >
                            After sending {selectedRailMeta.amountLabel} on {selectedRailMeta.title}, paste your tx hash:
                          </label>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              id="manual-tx-input"
                              ref={manualTxInputRef}
                              type="text"
                              value={manualTx}
                              onChange={(e) => {
                                setManualTx(e.target.value);
                                setRestoreRail(rail);
                              }}
                              placeholder="Paste transaction hash (0x… / Solana sig)"
                              className="flex-1 h-9 px-3 rounded-lg bg-[#161719] border border-[#f6f4ee]/15 text-xs font-mono text-[#f6f4ee] placeholder:text-slate-400 focus:outline-none focus:border-action"
                            />
                            <button
                              type="button"
                              disabled={busy || !manualTx.trim()}
                              onClick={() => handleVerifyTx(rail, manualTx)}
                              className="h-9 px-3.5 rounded-lg bg-action hover:bg-action-hover disabled:opacity-40 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                            >
                              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                              <span>Verify &amp; Activate</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Local Preview Sandbox Button (dev/local only) */}
            {(!isActivePass || isExhaustedPass) && status?.sandboxAvailable && (
              <button
                type="button"
                disabled={busy}
                onClick={handleSandboxActivate}
                className="w-full h-9 rounded-xl bg-action/15 hover:bg-action/22 border border-action/35 text-[#ffab84] text-xs font-medium transition cursor-pointer"
              >
                Activate Local Preview Pass (Free Sandbox)
              </button>
            )}

            {/* Restore Pass or Verify Payment (always accessible when not actively running with credits) */}
            {(!isActivePass || isExhaustedPass) && (
              <div className="pt-0.5">
                <button
                  type="button"
                  aria-expanded={showRestore}
                  onClick={() => setShowRestore((v) => !v)}
                  className="text-xs font-mono text-slate-300 hover:text-[#f6f4ee] underline decoration-[#f6f4ee]/30 underline-offset-4 cursor-pointer"
                >
                  {showRestore ? "Hide restore" : "Restore a pass or verify a payment"}
                </button>

                {showRestore && (
                  <div className="mt-2.5 rounded-xl bg-[#101112]/65 border border-[#f6f4ee]/10 p-3 space-y-2">
                    <input
                      type="text"
                      value={restoreInput}
                      onChange={(e) => setRestoreInput(e.target.value)}
                      placeholder="Pass recovery key (dzpro_...)"
                      className="w-full h-9 px-3 rounded-lg bg-[#161719] border border-[#f6f4ee]/15 text-xs font-mono text-[#f6f4ee] placeholder:text-slate-400 focus:outline-none focus:border-action"
                    />
                    <select
                      aria-label="Original payment method"
                      value={restoreRail}
                      onChange={(e) => setRestoreRail(e.target.value as RailId)}
                      className="h-9 w-full bg-[#161719] border border-[#f6f4ee]/15 rounded-lg px-3 text-xs text-[#f6f4ee] focus:outline-none focus:border-action"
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
                      className="w-full h-9 px-3 rounded-lg bg-[#161719] border border-[#f6f4ee]/15 text-xs font-mono text-[#f6f4ee] placeholder:text-slate-400 focus:outline-none focus:border-action"
                    />
                    <button
                      type="button"
                      disabled={busy || (!restoreInput.trim() && !manualTx.trim())}
                      onClick={handleRestoreOrVerifyManual}
                      className="h-9 px-3.5 rounded-lg bg-white/[0.1] hover:bg-white/[0.16] disabled:opacity-35 text-xs font-medium text-[#f6f4ee] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Verify &amp; Activate</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg bg-rose-400/10 border border-rose-400/30 px-3 py-2 text-xs font-mono text-rose-400"
              >
                {error}
              </div>
            )}
          </div>
        </DialogContent>
      </DialogViewport>
    </Dialog>
  );
}

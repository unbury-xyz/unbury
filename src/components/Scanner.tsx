"use client";

import { useEffect, useRef, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clipboard,
  Layers3,
  LockKeyhole,
  Play,
  ScanLine,
  X,
} from "lucide-react";
import { parsePublicAddressList } from "@/lib/address";

interface ScannerProps {
  value: string;
  count: number;
  limit: number;
  passActive: boolean;
  paymentAvailable?: boolean;
  credits?: number;
  archiveByok: boolean;
  price: number;
  error: boolean;
  blocked: boolean;
  rejectedCount?: number;
  hasDomainInput?: boolean;
  hex64NeedsConfirm?: boolean;
  hex64Approved?: boolean;
  onQuickSelectHex64?: (prefix: "sui:" | "apt:" | "strk:" | "all") => void;
  onChange: (value: string) => void;
  onError: (message: string) => void;
  onStandard: () => void;
  onDeep: () => void;
  onOpenRpc?: () => void;
  onUpgrade: () => void;
  onDemo: () => void;
  children?: ReactNode;
}

export function Scanner({
  value,
  count,
  limit,
  passActive,
  paymentAvailable = false,
  credits,
  archiveByok,
  price,
  error,
  blocked,
  rejectedCount = 0,
  hasDomainInput = false,
  hex64NeedsConfirm = false,
  hex64Approved = false,
  onQuickSelectHex64,
  onChange,
  onError,
  onStandard,
  onDeep,
  onOpenRpc,
  onUpgrade,
  onDemo,
  children,
}: ScannerProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const overLimit = count > limit && !passActive;
  const upgrade = overLimit && paymentAvailable;
  const showPasteAlongsideClear = Boolean(value) && count < limit;

  // Lightweight auto-resize fallback for browsers without CSS `field-sizing: content` (e.g. Firefox)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content")) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(224, Math.max(88, el.scrollHeight))}px`;
  }, [value]);

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const parsed = parsePublicAddressList(text);
      if (parsed.seedWarning || !parsed.addresses.length) {
        onError("Clipboard skipped. Use a public wallet address only.");
      } else {
        const pastedLines = parsed.addresses.map((address) => address.raw);
        if (value.trim()) {
          const existing = parsePublicAddressList(value).addresses.map((a) => a.raw);
          const merged = [...existing];
          for (const line of pastedLines) {
            if (!merged.some((x) => x.toLowerCase() === line.toLowerCase())) {
              merged.push(line);
            }
          }
          onChange(merged.join("\n"));
        } else {
          onChange(pastedLines.join("\n"));
        }
      }
    } catch {
      onError("Paste directly into the address field with ⌘V or Ctrl+V.");
    }
    ref.current?.focus();
  };

  const handleTrimToLimit = () => {
    const parsed = parsePublicAddressList(value);
    if (parsed.addresses.length > limit) {
      onChange(
        parsed.addresses
          .slice(0, limit)
          .map((a) => a.raw)
          .join("\n"),
      );
    }
  };

  const submit = () => {
    if (blocked) return;
    if (!count) ref.current?.focus();
    if (upgrade) onUpgrade();
    else onStandard();
  };

  const handleDeepClick = () => {
    if (blocked) return;
    if (!paymentAvailable && !passActive && !archiveByok && onOpenRpc) {
      onOpenRpc();
      return;
    }
    onDeep();
  };

  const showOwnRpcDeep = !paymentAvailable && !passActive && !archiveByok;

  return (
    <>
      <div className="scanner" data-error={error || undefined}>
        <div className={`entry${showPasteAlongsideClear ? " has-two-tools" : ""}`}>
          <textarea
            ref={ref}
            aria-label="Public wallet addresses"
            aria-invalid={error}
            aria-describedby="scanner-hint"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            autoCorrect="off"
            id="dz-addr-input"
            rows={2}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={`Paste 1–${limit} public addresses (0x…, Solana, bc1…, Sui, Aptos, Starknet, Cosmos)`}
          />
          <div className="entry-tools">
            {(!value || showPasteAlongsideClear) && (
              <button
                type="button"
                className="paste-btn"
                onClick={paste}
                aria-label="Paste addresses from clipboard"
              >
                <Clipboard size={13} /> Paste
              </button>
            )}
            {value && (
              <button
                type="button"
                className="paste-btn"
                onClick={() => {
                  onChange("");
                  ref.current?.focus();
                }}
                aria-label="Clear addresses"
              >
                <X size={13} /> Clear
              </button>
            )}
          </div>
        </div>

        {/* Inline domain / unrecognized address warning */}
        {!blocked && rejectedCount > 0 && (
          <div className="border-t border-amber-400/20 bg-amber-500/[0.06] px-4 py-2.5 flex items-start gap-2 text-xs text-amber-200">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>
              {hasDomainInput
                ? "Domain names aren't supported yet — paste the raw public address."
                : `${rejectedCount} unrecognized ${rejectedCount === 1 ? "entry" : "entries"} ignored — paste valid public addresses only.`}
            </span>
          </div>
        )}

        {/* Over-limit helper when paid checkout is paused (never trap user on dead paywall!) */}
        {!blocked && overLimit && !paymentAvailable && (
          <div className="border-t border-amber-400/20 bg-amber-500/[0.06] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
            <span>
              Free scans support up to {limit} wallets per batch ({count} pasted).
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleTrimToLimit}
                className="h-7 px-2.5 rounded-md bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/35 text-amber-100 font-medium text-[11px] cursor-pointer"
              >
                Keep first {limit}
              </button>
              <button
                type="button"
                onClick={onUpgrade}
                className="text-[11px] font-mono text-slate-200 hover:text-white underline underline-offset-2 cursor-pointer"
              >
                Restore pass
              </button>
            </div>
          </div>
        )}

        {/* 32-byte hex64 quick-select pills cleanly inside .scanner */}
        {!blocked && hex64NeedsConfirm && onQuickSelectHex64 && (
          <div className="border-t border-amber-400/20 bg-amber-500/[0.05] px-4 py-3 space-y-2 text-xs">
            <div className="flex items-start gap-2 text-amber-200 leading-snug">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>
                32-byte hex detected (same length as a raw private key). Pick a specific network or
                confirm it&apos;s a public address:
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pl-5">
              {(
                [
                  ["sui:", "Sui"],
                  ["apt:", "Aptos"],
                  ["strk:", "Starknet"],
                ] as const
              ).map(([prefix, label]) => (
                <button
                  key={prefix}
                  type="button"
                  onClick={() => onQuickSelectHex64(prefix)}
                  className="h-7 px-2.5 rounded-md bg-white/[0.07] hover:bg-white/[0.15] border border-white/[0.12] text-slate-100 font-mono text-[11px] cursor-pointer"
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onQuickSelectHex64("all")}
                className={`h-7 px-2.5 rounded-md border font-mono text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                  hex64Approved
                    ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-200"
                    : "bg-amber-400/15 hover:bg-amber-400/25 border-amber-400/35 text-amber-100"
                }`}
              >
                {hex64Approved && <Check className="w-3 h-3" />}
                <span>
                  {hex64Approved ? "Confirmed public (all 3)" : "Scan all 3 (confirm public)"}
                </span>
              </button>
            </div>
          </div>
        )}

        {children}
        <div className="scan-actions">
          <button type="button" className="demo-btn" disabled={blocked} onClick={onDemo}>
            <Play size={13} /> Try demo
          </button>
          <div className="scan-options">
            {!upgrade && (
              <button
                type="button"
                className="deep-btn"
                onClick={handleDeepClick}
                disabled={blocked}
                title={
                  showOwnRpcDeep
                    ? "Configure your own free Alchemy or Helius RPC key for archived EVM & Solana scans"
                    : "Check archived EVM and Solana activity"
                }
              >
                <Layers3 size={16} aria-hidden="true" />
                {showOwnRpcDeep ? (
                  <>
                    Deep scan <span>Own RPC</span>
                  </>
                ) : (
                  <>
                    Deep scan
                    {passActive ? (
                      <span>{credits ?? 0}</span>
                    ) : (
                      !archiveByok && paymentAvailable && <span>{`$${price}`}</span>
                    )}
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              className="primary-btn"
              onClick={submit}
              disabled={blocked || (overLimit && !paymentAvailable)}
            >
              {upgrade
                ? "Unlock 50 wallets"
                : overLimit && !paymentAvailable
                  ? `Limit ${limit} wallets`
                  : count > 1
                    ? `Scan ${count} wallets`
                    : "Scan wallet"}
              <ArrowRight size={18} strokeWidth={2.1} />
            </button>
          </div>
        </div>
      </div>
      <div className="scanner-note">
        <span id="scanner-hint">
          <LockKeyhole size={14} strokeWidth={1.8} /> Read-only. No wallet connection required.
        </span>
        <span className="address-count" title="Detected public addresses">
          {count} / {limit} wallets
        </span>
      </div>
      {!passActive && (
        <p className="scanner-tier-hint">
          Free: {limit} wallets · Deep Pass: 50 wallets + 15-chain archive
        </p>
      )}
    </>
  );
}

export function ScannerIntro() {
  return (
    <div className="scanner-intro">
      <div className="eyebrow">
        <ScanLine size={16} strokeWidth={2} /> On-chain radar
      </div>
      <h1>
        Find forgotten
        <br />
        crypto<span>.</span>
      </h1>
      <p>Scan 100+ chains for unclaimed rewards, stuck transfers and hidden balances.</p>
    </div>
  );
}

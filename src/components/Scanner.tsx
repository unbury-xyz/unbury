"use client";

import { useRef, type ReactNode } from "react";
import { ArrowRight, Clipboard, Layers3, LockKeyhole, Play, ScanLine, X } from "lucide-react";
import { parsePublicAddressList } from "@/lib/address";

interface ScannerProps {
  value: string;
  count: number;
  limit: number;
  passActive: boolean;
  credits?: number;
  archiveByok: boolean;
  price: number;
  error: boolean;
  blocked: boolean;
  onChange: (value: string) => void;
  onError: (message: string) => void;
  onStandard: () => void;
  onDeep: () => void;
  onUpgrade: () => void;
  onDemo: () => void;
  children?: ReactNode;
}

export function Scanner({
  value,
  count,
  limit,
  passActive,
  credits,
  archiveByok,
  price,
  error,
  blocked,
  onChange,
  onError,
  onStandard,
  onDeep,
  onUpgrade,
  onDemo,
  children,
}: ScannerProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const upgrade = count > limit && !passActive;
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const parsed = parsePublicAddressList(text);
      if (parsed.seedWarning || !parsed.addresses.length) {
        onError("Clipboard skipped. Use a public wallet address only.");
      } else {
        onChange(parsed.addresses.map((address) => address.raw).join("\n"));
      }
    } catch {
      onError("Paste directly into the address field with ⌘V or Ctrl+V.");
    }
    ref.current?.focus();
  };
  const submit = () => {
    if (blocked) return;
    if (!count) ref.current?.focus();
    if (upgrade) onUpgrade();
    else onStandard();
  };

  return (
    <>
      <div className="scanner" data-error={error || undefined}>
        <div className="entry">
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
            placeholder="Enter a public wallet address"
          />
          {value ? (
            <button
              type="button"
              className="paste-btn"
              onClick={() => {
                onChange("");
                ref.current?.focus();
              }}
            >
              <X size={14} /> Clear
            </button>
          ) : (
            <button type="button" className="paste-btn" onClick={paste}>
              <Clipboard size={14} /> Paste
            </button>
          )}
        </div>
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
                onClick={onDeep}
                disabled={blocked && (passActive || archiveByok)}
                title="Check archived EVM and Solana activity"
              >
                <Layers3 size={16} aria-hidden="true" />
                Deep scan
                {passActive ? <span>{credits ?? 0}</span> : !archiveByok && <span>{`$${price}`}</span>}
              </button>
            )}
            <button type="button" className="primary-btn" onClick={submit} disabled={blocked}>
              {upgrade ? "Unlock 50 wallets" : count > 1 ? `Scan ${count} wallets` : "Scan wallet"}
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
          {count} / {limit}
        </span>
      </div>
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

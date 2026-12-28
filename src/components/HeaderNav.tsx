"use client";

import { History, Layers3, SlidersHorizontal } from "lucide-react";
import type { ProStatusData } from "./ProPassModal";
import { RadarMark } from "./RadarMark";

export type AppTab = "recover" | "empty" | "cash";
const tabs = [
  { id: "recover", label: "Scanner" },
  { id: "empty", label: "Consolidate" },
  { id: "cash", label: "Cash out" },
] as const;

interface HeaderNavProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  onGoHome?: () => void;
  onHistory: () => void;
  hasByok: boolean;
  onOpenRpcModal: () => void;
  proStatus: ProStatusData | null;
  paymentAvailable?: boolean;
  onOpenProModal: () => void;
}

export function HeaderNav({
  activeTab,
  onTabChange,
  onGoHome,
  onHistory,
  hasByok,
  onOpenRpcModal,
  proStatus,
  paymentAvailable = false,
  onOpenProModal,
}: HeaderNavProps) {
  const passActive = Boolean(proStatus?.active);
  const quietPass = !passActive && !paymentAvailable;
  const creditsLeft = proStatus?.pass?.creditsRemaining ?? 0;
  const expiryDate = (() => {
    const raw = proStatus?.pass?.expiresAt;
    if (!raw) return null;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? raw.slice(0, 10) : parsed.toISOString().slice(0, 10);
  })();

  return (
    <header className="masthead">
      <div className="wrap masthead-inner">
        <button
          type="button"
          className="wordmark"
          onClick={() => (onGoHome ? onGoHome() : onTabChange("recover"))}
          aria-label="Unbury home"
        >
          <RadarMark />
          Unbury
        </button>
        <nav aria-label="Wallet tools">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-current={activeTab === tab.id ? "page" : undefined}
              onClick={() => onTabChange(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="user-tools">
          <button
            className="icon-btn"
            type="button"
            onClick={onHistory}
            title="Scan history"
            aria-label="Scan history"
            aria-haspopup="dialog"
          >
            <History size={19} strokeWidth={1.75} />
          </button>
          <button
            className="icon-btn"
            type="button"
            aria-label="RPC settings"
            aria-haspopup="dialog"
            title={hasByok ? "Custom RPC active" : "RPC settings"}
            onClick={onOpenRpcModal}
          >
            <SlidersHorizontal size={18} strokeWidth={1.75} />
            {hasByok && <i className="custom-dot" />}
          </button>
          <button
            type="button"
            className={`pass-btn${passActive ? " is-active" : quietPass ? " is-quiet" : ""}`}
            onClick={onOpenProModal}
            aria-haspopup="dialog"
            title={
              passActive
                ? expiryDate
                  ? `Deep Pass active · ${creditsLeft} credits left · Valid until ${expiryDate}`
                  : `Deep Pass active · ${creditsLeft} credits left`
                : quietPass
                  ? "Deep Pass & archive RPC options"
                  : "Deep Pass"
            }
          >
            {passActive ? (
              <>
                <span className="pass-active-dot" aria-hidden="true" />
                <Layers3 size={15} strokeWidth={1.9} aria-hidden="true" />
                <span className="pass-label">Pass ·</span>
                <span className="pass-credits tabular-nums">{creditsLeft}</span>
              </>
            ) : (
              <>
                <Layers3 size={16} strokeWidth={1.9} aria-hidden="true" />
                Deep Pass
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}

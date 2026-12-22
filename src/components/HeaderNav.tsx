"use client";

import { ArrowUpRight, History, Layers3, SlidersHorizontal } from "lucide-react";
import type { ProStatusData } from "./ProPassModal";

export type AppTab = "recover" | "empty" | "cash";
const tabs = [
  { id: "recover", label: "Scanner" },
  { id: "empty", label: "Empty wallet" },
  { id: "cash", label: "Cash out", icon: true },
] as const;

interface HeaderNavProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  onHistory: () => void;
  hasByok: boolean;
  onOpenRpcModal: () => void;
  proStatus: ProStatusData | null;
  onOpenProModal: () => void;
}

export function HeaderNav({
  activeTab,
  onTabChange,
  onHistory,
  hasByok,
  onOpenRpcModal,
  proStatus,
  onOpenProModal,
}: HeaderNavProps) {
  return (
    <header className="masthead">
      <div className="wrap masthead-inner">
        <button
          type="button"
          className="wordmark"
          onClick={() => onTabChange("recover")}
          aria-label="Unbury home"
        >
          <img src="/unbury.svg" width="36" height="36" alt="" />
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
              {tab.label} {"icon" in tab && <ArrowUpRight size={15} aria-hidden="true" />}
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
          <button type="button" className="pass-btn" onClick={onOpenProModal} aria-haspopup="dialog">
            <Layers3 size={16} strokeWidth={1.9} aria-hidden="true" />
            Deep Pass
            {proStatus?.active && <span>{proStatus.pass?.creditsRemaining ?? 0}</span>}
          </button>
        </div>
      </div>
    </header>
  );
}

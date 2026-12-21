"use client";

import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { Github, SlidersHorizontal, Sparkles } from "lucide-react";
import { UnburyLogo } from "./BrandMark";
import type { ProStatusData } from "./ProPassModal";

export type AppTab = "recover" | "empty";

interface HeaderNavProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  onOpenLocalBatch?: () => void;
  hasByok: boolean;
  onOpenRpcModal: () => void;
  proStatus: ProStatusData | null;
  onOpenProModal: () => void;
}

export function HeaderNav({
  activeTab,
  onTabChange,
  onOpenLocalBatch,
  hasByok,
  onOpenRpcModal,
  proStatus,
  onOpenProModal,
}: HeaderNavProps) {
  const tabs: Array<{ id: AppTab; label: string }> = [
    { id: "recover", label: "Recover" },
    { id: "empty", label: "Empty Wallet" },
  ];

  return (
    <header className="sticky top-0 z-40 h-14 border-b border-sky-400/[0.08] bg-[#050714]/88 backdrop-blur-md">
      <div className="max-w-5xl mx-auto px-5 h-full grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        {/* Bespoke Brand Identity (left column) */}
        <div className="flex items-center justify-start">
          <button
            onClick={() => onTabChange("recover")}
            className="flex items-center gap-2.5 text-left cursor-pointer shrink-0 group"
          >
            <UnburyLogo className="w-7 h-7 transition-transform duration-300 group-hover:scale-105" />
            <span className="font-display font-semibold tracking-tight text-[15px] text-white">
              Unbury
            </span>
          </button>
        </div>

        {/* Exact Pixel-Centered 2-Mode Switcher */}
        <SegmentedControl<AppTab>
          value={activeTab}
          onValueChange={(next) => {
            if (next) onTabChange(next);
          }}
          aria-label="Primary mode"
          className="relative inline-flex items-center justify-self-center p-1 rounded-lg bg-white/[0.03] border border-white/[0.07]"
        >
          <SegmentedControlIndicator className="dz-seg-indicator rounded-md bg-white/[0.12] border border-white/[0.15] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]" />
          {tabs.map((t) => (
            <SegmentedControlItem
              key={t.id}
              value={t.id}
              className={`relative z-10 h-7 px-3.5 rounded-md inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                activeTab === t.id ? "text-white" : "text-indigo-200/70 hover:text-white"
              }`}
            >
              <span>{t.label}</span>
            </SegmentedControlItem>
          ))}
        </SegmentedControl>

        {/* Quiet Right Utilities (right column) */}
        <div className="flex items-center justify-end gap-2 shrink-0 text-[12px]">
          <button
            onClick={onOpenProModal}
            className={`h-7 px-2.5 rounded-md border inline-flex items-center gap-1.5 font-mono text-[11px] transition cursor-pointer whitespace-nowrap ${
              proStatus?.active
                ? "border-emerald-400/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                : "border-sky-400/30 bg-sky-400/10 hover:bg-sky-400/20 text-sky-200 hover:text-white"
            }`}
            title={
              proStatus?.active
                ? `AI Deep Research active (${proStatus.pass?.creditsRemaining} credits left)`
                : `Unlock AI Deep Research (Genesis–2026 history + DeepSeek contract audit · $${proStatus?.plan.priceUsd ?? 3})`
            }
          >
            <Sparkles className="w-3 h-3 text-sky-400" />
            <span>
              {proStatus?.active
                ? `AI Deep · ${proStatus.pass?.creditsRemaining ?? 0}`
                : `AI Deep · $${proStatus?.plan.priceUsd ?? 3}`}
            </span>
          </button>

          <button
            onClick={onOpenRpcModal}
            className="h-7 px-2.5 rounded-md border border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.07] text-slate-200 hover:text-white inline-flex items-center gap-1.5 font-mono text-[11px] transition cursor-pointer whitespace-nowrap"
            title={
              hasByok
                ? "Custom BYOK RPC active"
                : "Running on free public RPCs — click to add BYOK key"
            }
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                hasByok ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" : "bg-indigo-400/60"
              }`}
            />
            <SlidersHorizontal className="w-3 h-3 text-indigo-100/82" />
            <span className="hidden sm:inline">{hasByok ? "BYOK" : "RPC"}</span>
          </button>

          <button
            onClick={() => (onOpenLocalBatch ? onOpenLocalBatch() : onTabChange("empty"))}
            className="text-indigo-100/82 hover:text-white transition-colors cursor-pointer"
            aria-label="Open source & local batch tool"
            title="MIT Open Source · Local Batch"
          >
            <Github className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}

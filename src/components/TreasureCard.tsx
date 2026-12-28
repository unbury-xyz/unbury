"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  History,
  ImageDown,
  Lock,
  Plus,
  SearchCheck,
  Sparkles,
  Unlock,
} from "lucide-react";
import type { UnifiedScanSummary } from "@/lib/types";
import { scanIssues } from "@/lib/recovery";

interface TreasureCardProps {
  summary: UnifiedScanSummary;
  onClaimHidden: () => void;
  onEmptyWallet: () => void;
  onNewScan?: () => void;
  onOpenHistory?: () => void;
}

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return "$0.00";
  return n >= 1000
    ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `$${n.toFixed(2)}`;
}

/** Smooth 60fps cubic-out odometer count-up */
function useCountUp(target: number, durationMs = 680): number {
  const [val, setVal] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setVal(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      setVal(target * eased);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);
  return val;
}

/** Draws Unbury's warm dark radar mark directly on canvas (no external logo fetch) */
function drawRadarMark(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  ctx.save();

  // Outer radar body
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = "#211915";
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = "rgba(238, 117, 73, 0.62)";
  ctx.stroke();

  // Concentric range rings & crosshairs
  ctx.strokeStyle = "rgba(255, 152, 101, 0.32)";
  ctx.lineWidth = 0.9;
  for (const ratio of [0.66, 0.34]) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius * ratio, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx - radius, cy);
  ctx.lineTo(cx + radius, cy);
  ctx.moveTo(cx, cy - radius);
  ctx.lineTo(cx, cy + radius);
  ctx.stroke();

  // Cardinal ticks
  ctx.strokeStyle = "#ff9568";
  ctx.lineWidth = 1.6;
  const tickOut = radius + 2.5;
  const tickIn = radius - 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy - tickOut);
  ctx.lineTo(cx, cy - tickIn);
  ctx.moveTo(cx, cy + tickIn);
  ctx.lineTo(cx, cy + tickOut);
  ctx.moveTo(cx - tickOut, cy);
  ctx.lineTo(cx - tickIn, cy);
  ctx.moveTo(cx + tickIn, cy);
  ctx.lineTo(cx + tickOut, cy);
  ctx.stroke();

  // Sweep sector wedge (pointing upper-right)
  const beamAngle = -Math.PI / 4;
  const sweepStart = beamAngle - Math.PI * 0.42;
  const sweepGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  sweepGrad.addColorStop(0, "rgba(255, 104, 56, 0.16)");
  sweepGrad.addColorStop(1, "rgba(255, 104, 56, 0.44)");
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, radius - 1, sweepStart, beamAngle);
  ctx.closePath();
  ctx.fillStyle = sweepGrad;
  ctx.fill();

  // Leading sweep beam line
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(beamAngle) * (radius - 1), cy + Math.sin(beamAngle) * (radius - 1));
  ctx.strokeStyle = "#ffad75";
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Blip returns (BTC gold, ETH periwinkle, SOL mint)
  const blips: Array<[number, number, string]> = [
    [0.46, -0.44, "#ffb440"],
    [0.14, 0.52, "#b5c2ff"],
    [-0.58, -0.18, "#77ffd1"],
  ];
  for (const [dx, dy, color] of blips) {
    ctx.beginPath();
    ctx.arc(cx + dx * radius, cy + dy * radius, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  // Center emitter dot
  ctx.beginPath();
  ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = "#ffd2a7";
  ctx.fill();

  ctx.restore();
}

/** Generates a 1200x630 architectural Unbury Discovery PNG receipt via Canvas (zero exposed addresses!) */
async function exportDiscoveryPng(summary: UnifiedScanSummary): Promise<boolean> {
  try {
    const W = 1200;
    const H = 630;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;

    const pad = 48;
    ctx.fillStyle = "#101112";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#444441";
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(pad, pad, W - pad * 2, H - pad * 2, 20);
    } else {
      ctx.rect(pad, pad, W - pad * 2, H - pad * 2);
    }
    ctx.stroke();

    // Vector observatory radar mark
    drawRadarMark(ctx, pad + 54, pad + 54, 20);

    ctx.fillStyle = "#f5f1e9";
    ctx.font = "600 24px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText("Unbury", pad + 88, pad + 62);

    ctx.fillStyle = "#b8b6af";
    ctx.font = "500 16px ui-monospace, SFMono-Regular, monospace";
    ctx.textAlign = "right";
    ctx.fillText(
      `ON-CHAIN RECOVERY RECEIPT · ${summary.totalAddresses} ${summary.totalAddresses === 1 ? "WALLET" : "WALLETS"} · READ-ONLY`,
      W - pad - 36,
      pad + 60,
    );
    ctx.textAlign = "left";

    // Headline: lead with Ready to claim if available, alongside Total scanned
    const isPartial = scanIssues(summary).length > 0;
    const hasClaimable = summary.claimableUsd >= 0.05;
    ctx.fillStyle = "#ff7749";
    ctx.font = "500 18px ui-monospace, SFMono-Regular, monospace";
    ctx.fillText(
      isPartial
        ? "PARTIAL SCAN · KNOWN VALUE ONLY"
        : hasClaimable
          ? "READY TO CLAIM / RECLAIM NOW"
          : "TOTAL SCANNED PORTFOLIO",
      pad + 36,
      pad + 150,
    );

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 88px -apple-system, BlinkMacSystemFont, sans-serif";
    const heroText =
      isPartial && !summary.totalFoundUsd
        ? "Unknown"
        : fmtUsd(hasClaimable ? summary.claimableUsd : summary.totalFoundUsd);
    ctx.fillText(heroText, pad + 34, pad + 248);

    if (hasClaimable) {
      ctx.fillStyle = "#b8b6af";
      ctx.font = "500 20px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(`TOTAL SCANNED: ${fmtUsd(summary.totalFoundUsd)}`, pad + 36, pad + 292);
    }

    // Metric strip
    const evmPlusHlUsd = summary.evmUsd + summary.hyperliquidUsd;
    const solStakingUsd = summary.solanaJupLockedUsd + summary.solanaProtocolsUsd;
    const hasSolRent = summary.solanaRentSol >= 0.0001 && summary.solanaEmptyAtas > 0;
    const altUsd =
      summary.starknetLiquidUsd +
      summary.starknetLpUsd +
      (summary.starknetDefiUsd || 0) +
      summary.bitcoinUsd +
      summary.suiUsd +
      summary.aptosUsd +
      summary.cosmosUsd;

    const cols = [
      ["EVM & DEFI", fmtUsd(evmPlusHlUsd), "#fafafa"],
      [
        "SOLANA RENT",
        hasSolRent ? `+${summary.solanaRentSol.toFixed(4)} SOL` : "No empty ATAs",
        hasSolRent ? "#87d7b0" : "#b8b6af",
      ],
      summary.nftOffersUsd > 0.05
        ? ["NFT BIDS (SEPARATE)", fmtUsd(summary.nftOffersUsd), "#87d7b0"]
        : ["STAKING & LOCKS", fmtUsd(solStakingUsd), "#fafafa"],
      ["BTC & ALT CHAINS", fmtUsd(altUsd), "#fafafa"],
    ];

    const stripY = H - pad - 154;
    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.beginPath();
    ctx.moveTo(pad, stripY);
    ctx.lineTo(W - pad, stripY);
    ctx.stroke();

    const colW = (W - pad * 2) / cols.length;
    cols.forEach(([label, val, color], i) => {
      const cx = pad + i * colW + 36;
      if (i > 0) {
        ctx.beginPath();
        ctx.moveTo(pad + i * colW, stripY);
        ctx.lineTo(pad + i * colW, H - pad);
        ctx.stroke();
      }
      ctx.fillStyle = "#aaa9a4";
      ctx.font = "500 14px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(label, cx, stripY + 46);

      ctx.fillStyle = color;
      ctx.font = "600 28px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(val, cx, stripY + 90);
    });

    const dataUrl = canvas.toDataURL("image/png");
    if (!dataUrl || !dataUrl.startsWith("data:image/png")) return false;
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `unbury-receipt-${new Date().toISOString().slice(0, 10)}.png`;
    a.click();
    return true;
  } catch {
    return false;
  }
}

export function TreasureCard({
  summary,
  onClaimHidden,
  onEmptyWallet,
  onNewScan,
  onOpenHistory,
}: TreasureCardProps) {
  const [copied, setCopied] = useState(false);
  const [pngNotice, setPngNotice] = useState("");
  const nonEvmAltUsd =
    summary.starknetLiquidUsd +
    summary.starknetLpUsd +
    (summary.starknetDefiUsd || 0) +
    summary.bitcoinUsd +
    summary.suiUsd +
    summary.aptosUsd +
    summary.cosmosUsd;
  const solStakingUsd = summary.solanaJupLockedUsd + summary.solanaProtocolsUsd;
  const partial = scanIssues(summary).length > 0;
  const hiddenReclaimableUsd = summary.hiddenUsd;
  const regularWalletUsd = Math.max(0, summary.totalFoundUsd - hiddenReclaimableUsd);
  const hiddenClaimableNowUsd = summary.claimableUsd;
  const regularLiquidUsd = summary.regularLiquidUsd;
  const lockedUsd = Number(summary.lockedUsd || 0);

  const leadWithClaimable = hiddenClaimableNowUsd >= 0.05;
  const animatedPrimary = useCountUp(
    leadWithClaimable ? hiddenClaimableNowUsd : summary.totalFoundUsd,
    640,
  );

  const unclaimedAirdropCount =
    summary.evm.reduce(
      (s, e) => s + (e.airdrops || []).filter((a) => a.status !== "claimed").length,
      0,
    ) +
    summary.solana.reduce(
      (s, sol) => s + (sol.airdrops || []).filter((a) => a.status !== "claimed").length,
      0,
    );
  const evmHiddenCount = summary.evm.reduce((s, e) => s + (e.hiddenPositions?.length || 0), 0);
  const liveNftOfferCount =
    summary.evm.reduce((s, e) => s + (e.nftOffers || []).filter((o) => o.isLiveOffer).length, 0) +
    summary.solana.reduce(
      (s, sol) => s + (sol.nftOffers || []).filter((o) => o.isLiveOffer).length,
      0,
    );
  const evmBalCount = summary.evm.reduce((s, e) => s + e.holdings.length, 0);
  const evmDefiCount = summary.evm.reduce((s, e) => s + (e.protocols?.length || 0), 0);

  // Determine whether actionable claims / rent / DeFi exits / stuck nonces / instant NFT bids exist
  const hasActionableClaims =
    hiddenClaimableNowUsd >= 0.01 ||
    summary.solanaRentSol > 0 ||
    summary.evm.some(
      (e) =>
        (e.hiddenPositions || []).some((h) => Boolean(h.claimAction)) ||
        (e.airdrops || []).some(
          (a) => a.status === "claimable" && !a.feeWarning && Boolean(a.claimAction),
        ) ||
        (e.protocols || []).some((p) => !p.isLocked && Boolean(p.withdrawAction)) ||
        (e.stuckNonces || []).length > 0 ||
        (e.nftOffers || []).some((o) => o.isLiveOffer && Boolean(o.orderHash) && Boolean(o.tokenId)),
    ) ||
    summary.solana.some((s) =>
      (s.protocolPositions || []).some((p) => p.stakeAction?.kind === "withdraw"),
    );

  // Build authentic Hyperliquid breakdown (never show NFT bids inside Hyperliquid tile!)
  const hlParts: string[] = [];
  const hlPerp = summary.evm.reduce((s, e) => s + (e.hyperliquid?.perpAccountUsd || 0), 0);
  const hlSpot = summary.evm.reduce(
    (s, e) =>
      s + (e.hyperliquid?.spotBalances || []).reduce((n, b) => n + (b.usdValue || 0), 0),
    0,
  );
  const hlVaults = summary.evm.reduce((s, e) => s + (e.hyperliquid?.vaultsUsd || 0), 0);
  const hlStaked = summary.evm.reduce((s, e) => s + (e.hyperliquid?.stakedHypeUsd || 0), 0);
  if (hlPerp >= 0.05) hlParts.push(`Perp ${fmtUsd(hlPerp)}`);
  if (hlSpot >= 0.05) hlParts.push(`Spot ${fmtUsd(hlSpot)}`);
  if (hlVaults >= 0.05) hlParts.push(`Vaults ${fmtUsd(hlVaults)}`);
  if (hlStaked >= 0.05) hlParts.push(`Staked ${fmtUsd(hlStaked)}`);

  const handleCopy = async () => {
    const lines = [
      `Unbury · ${summary.totalAddresses} wallet(s) · ${partial ? "partial coverage" : "scan estimate"}`,
      `Ready to claim ${fmtUsd(summary.claimableUsd)} · Total scanned ${partial && !summary.totalFoundUsd ? "unknown" : fmtUsd(summary.totalFoundUsd)} · Review ${fmtUsd(summary.reviewUsd)} · Locked ${fmtUsd(summary.lockedUsd)}`,
      (summary.airdropsUsd || 0) + (summary.evmHiddenUsd || 0) > 0.01
        ? `Airdrops, bridges & Safes: ${fmtUsd((summary.airdropsUsd || 0) + (summary.evmHiddenUsd || 0))}`
        : null,
      summary.solanaRentSol > 0.0001
        ? `Solana rent: +${summary.solanaRentSol.toFixed(4)} SOL (${summary.solanaEmptyAtas} ATAs)`
        : null,
      solStakingUsd > 0.01 ? `Solana stakes & locks: ${fmtUsd(solStakingUsd)}` : null,
      summary.hyperliquidUsd > 0.01 ? `Hyperliquid: ${fmtUsd(summary.hyperliquidUsd)}` : null,
      (summary.nftOffersUsd || 0) > 0.01
        ? `NFT bid estimates (separate): ${fmtUsd(summary.nftOffersUsd)}`
        : null,
      nonEvmAltUsd > 0.01 ? `BTC / Starknet / Sui / Aptos / Cosmos: ${fmtUsd(nonEvmAltUsd)}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(lines);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(summary, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `unbury-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const airdropsAndHiddenUsd = (summary.airdropsUsd || 0) + (summary.evmHiddenUsd || 0);
  const solHiddenUsd = (summary.solanaRentUsd || 0) + solStakingUsd;
  const hasSolRent = summary.solanaRentSol >= 0.0001 && summary.solanaEmptyAtas > 0;
  const checkedEcosystems = (
    [
      ["evm", "EVM"],
      ["solana", "Solana"],
      ["bitcoin", "Bitcoin"],
      ["starknet", "Starknet"],
      ["sui", "Sui"],
      ["aptos", "Aptos"],
      ["cosmos", "Cosmos"],
    ] as const
  )
    .filter(([k]) => summary[k].length > 0)
    .map(([, label]) => label);
  const isCleanZero = !partial && summary.totalFoundUsd === 0 && !hasActionableClaims;

  const handleExportPng = async () => {
    setPngNotice("");
    const ok = await exportDiscoveryPng(summary);
    if (!ok) {
      setPngNotice("Couldn’t generate PNG in this browser");
    }
  };

  const metrics: Array<{ label: string; value: string; sub: string; accent?: boolean }> = [
    {
      label: "Airdrops, Bridges & Safes",
      value: fmtUsd(airdropsAndHiddenUsd),
      sub:
        unclaimedAirdropCount + evmHiddenCount > 0
          ? `${unclaimedAirdropCount} drop${unclaimedAirdropCount === 1 ? "" : "s"} · ${evmHiddenCount} bridge/safe`
          : "CCTP, Wormhole, Safe, Lido",
      accent: airdropsAndHiddenUsd > 0.05,
    },
    {
      label: "Solana Rent & Stakes",
      value:
        hasSolRent && solStakingUsd === 0
          ? `+${summary.solanaRentSol.toFixed(4)} SOL`
          : fmtUsd(solHiddenUsd),
      sub: hasSolRent
        ? `+${summary.solanaRentSol.toFixed(4)} SOL rent · ${summary.solanaEmptyAtas} ${summary.solanaEmptyAtas === 1 ? "ATA" : "ATAs"}`
        : solStakingUsd > 0
          ? "Native stakes, JUP, BONK"
          : "No empty ATAs",
      accent: solHiddenUsd > 0.05,
    },
    {
      label: "Hyperliquid",
      value: fmtUsd(summary.hyperliquidUsd),
      sub: hlParts.length > 0 ? hlParts.join(" · ") : "Perp, spot, vaults & HYPE",
      accent: summary.hyperliquidUsd > 0.05,
    },
    {
      label: "Wallet & DeFi",
      value: fmtUsd(regularWalletUsd),
      sub:
        evmBalCount + evmDefiCount > 0
          ? `${evmBalCount} tokens · ${evmDefiCount} DeFi`
          : nonEvmAltUsd > 0
            ? "BTC, Starknet, Sui, IBC"
            : "Regular balances",
    },
  ];

  // Composition bar segments with readable minimum width when > 0
  const barSegments = [
    {
      key: "claimable",
      label: `Ready to claim (${fmtUsd(hiddenClaimableNowUsd)})`,
      usd: hiddenClaimableNowUsd,
      dotCls: "bg-emerald-400/90",
      barCls: "bg-emerald-400/90",
    },
    {
      key: "locked",
      label: `Locked / Staked (${fmtUsd(lockedUsd)})`,
      usd: lockedUsd,
      dotCls: "bg-amber-400/85",
      barCls: "bg-amber-400/85",
    },
    {
      key: "review",
      label: `Needs review (${fmtUsd(summary.reviewUsd)})`,
      usd: summary.reviewUsd,
      dotCls: "bg-sky-400/80",
      barCls: "bg-sky-400/80",
    },
    {
      key: "regular",
      label: `Liquid Wallet & DeFi (${fmtUsd(regularLiquidUsd)})`,
      usd: regularLiquidUsd,
      dotCls: "bg-indigo-400/75",
      barCls: "bg-indigo-400/75",
    },
  ].filter((seg) => seg.usd >= 0.01);

  const barSum = Math.max(
    0.01,
    barSegments.reduce((s, seg) => s + seg.usd, 0),
  );

  return (
    <section className="relative dz-surface rounded-2xl overflow-hidden">
      <div className="p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-5">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-[0.12em] text-sky-300/85 font-mono mb-2">
              {partial && <span className="text-amber-300">Partial scan · </span>}
              {leadWithClaimable ? "Ready to claim / reclaim now" : "Total scanned"} ·{" "}
              {summary.totalAddresses} {summary.totalAddresses === 1 ? "wallet" : "wallets"}
              {summary.recoveryReport?.mode === "deepseek_ai"
                ? " · Deep + AI"
                : summary.deepHistoryEnabled
                  ? " · Deep Research"
                  : ""}
            </p>

            {/* Dual-metric header: primary hero + paired secondary metric */}
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
              <h2 className="font-display text-4xl sm:text-[46px] font-semibold tracking-[-0.03em] text-white tabular-nums leading-none">
                {partial && !summary.totalFoundUsd ? "Unknown" : fmtUsd(animatedPrimary)}
              </h2>
              <div className="flex items-baseline gap-2 border-l border-white/[0.12] pl-4">
                <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  {leadWithClaimable ? "Total scanned" : "Ready to claim"}
                </span>
                <span className="font-mono text-base sm:text-lg font-medium text-slate-200 tabular-nums">
                  {leadWithClaimable
                    ? partial && !summary.totalFoundUsd
                      ? "Unknown"
                      : fmtUsd(summary.totalFoundUsd)
                    : fmtUsd(hiddenClaimableNowUsd)}
                </span>
              </div>
            </div>

            {/* Clear Status Pills */}
            <div className="flex flex-wrap items-center gap-2 mt-3.5">
              {leadWithClaimable ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/12 border border-emerald-500/30 text-xs font-mono text-emerald-300 tabular-nums">
                  <Unlock className="w-3 h-3 shrink-0" />
                  <span>Before network fees</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/12 border border-emerald-500/30 text-xs font-mono text-emerald-300 tabular-nums">
                  <Unlock className="w-3 h-3 shrink-0" />
                  <span>Liquid · {fmtUsd(summary.withdrawableNowUsd)}</span>
                </span>
              )}

              {summary.reviewUsd >= 0.01 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-400/10 border border-sky-400/25 text-xs font-mono text-sky-200 tabular-nums">
                  <SearchCheck className="w-3 h-3 shrink-0" />
                  <span>Needs review · {fmtUsd(summary.reviewUsd)}</span>
                </span>
              )}

              {lockedUsd >= 0.05 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-xs font-mono text-amber-300 tabular-nums">
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>Locked / Staked · {fmtUsd(lockedUsd)}</span>
                </span>
              )}

              {liveNftOfferCount > 0 && summary.nftOffersUsd >= 0.05 && (
                <span
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.1] text-xs font-mono text-emerald-300 tabular-nums"
                  title="Indicative live NFT bids, tracked separately from wallet balance"
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  <span>NFT bids (separate) · {fmtUsd(summary.nftOffersUsd)}</span>
                </span>
              )}

              {leadWithClaimable && regularWalletUsd >= 0.5 && (
                <button
                  type="button"
                  onClick={onEmptyWallet}
                  className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-xs font-mono text-slate-200 hover:text-white transition cursor-pointer tabular-nums text-left max-w-full"
                  title="Wallet and DeFi balances separate from hidden claims"
                >
                  <span className="break-words">Regular wallet · {fmtUsd(regularWalletUsd)}</span>
                  <ArrowRight className="w-3 h-3 shrink-0" />
                </button>
              )}
            </div>
          </div>

          {/* Right-aligned utility row + matching primary CTA */}
          <div className="flex flex-col sm:items-end gap-2 shrink-0 w-full sm:w-auto">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleCopy}
                className="flex-1 sm:flex-none h-9 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-slate-200 inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copied ? "Copied" : "Copy"}</span>
              </button>

              <button
                type="button"
                onClick={handleExportPng}
                className="flex-1 sm:flex-none h-9 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-slate-200 inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                title="Download 1200×630 shareable PNG receipt (hides wallet addresses)"
              >
                <ImageDown className="w-3.5 h-3.5" />
                <span>PNG</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadJson}
                className="flex-1 sm:flex-none h-9 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-slate-200 inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>JSON</span>
              </button>
            </div>

            {pngNotice && (
              <p
                role="status"
                className="text-[11px] font-mono text-amber-300 inline-flex items-center gap-1.5"
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>{pngNotice}</span>
              </p>
            )}

            {hasActionableClaims ? (
              <button
                type="button"
                onClick={onClaimHidden}
                className="w-full h-9 px-4 rounded-lg bg-action hover:bg-action-hover text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <span>Claim &amp; Reclaim</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : regularLiquidUsd > 1 ? (
              <button
                type="button"
                onClick={onEmptyWallet}
                className="w-full h-9 px-4 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.14] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <span>Consolidate</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <div className="w-full h-9 px-3.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs font-mono inline-flex items-center justify-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Signal clear</span>
              </div>
            )}
          </div>
        </div>

        {/* Rich clean-$0 Signal Clear guidance & 1-click next actions */}
        {isCleanZero && (
          <div className="rounded-xl bg-canvas border border-emerald-500/20 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Signal clear — no unclaimed rewards, stuck bridges, or active balances found.</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-300/80 pl-6">
                <span>
                  {summary.totalAddresses} {summary.totalAddresses === 1 ? "wallet" : "wallets"} scanned
                </span>
                {checkedEcosystems.length > 0 && (
                  <span>Ecosystems: {checkedEcosystems.join(", ")}</span>
                )}
                <span>Checked {new Date(summary.scannedAt).toLocaleString()}</span>
              </div>
            </div>
            {(onNewScan || onOpenHistory) && (
              <div className="flex flex-wrap items-center gap-2 shrink-0 pl-6 sm:pl-0">
                {onNewScan && (
                  <button
                    type="button"
                    onClick={onNewScan}
                    className="h-8 px-3 rounded-lg bg-action hover:bg-action-hover text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Scan another wallet</span>
                  </button>
                )}
                {onOpenHistory && (
                  <button
                    type="button"
                    onClick={onOpenHistory}
                    className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] hover:border-action/50 text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>Enable history</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Proportional Composition Bar with readable min-width sliver for non-zero segments */}
        {barSegments.length > 0 && (
          <div className="space-y-1.5">
            <div className="h-2 w-full rounded-full bg-white/[0.05] overflow-hidden flex gap-px">
              {barSegments.map((seg) => {
                const rawPct = (seg.usd / barSum) * 100;
                const displayPct = Math.max(rawPct, 1.5);
                return (
                  <div
                    key={seg.key}
                    style={{ width: `${displayPct}%`, minWidth: "8px" }}
                    title={seg.label}
                    className={`h-full ${seg.barCls} transition-all duration-500`}
                  />
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-300/80">
              {barSegments.map((seg) => (
                <span key={seg.key} className="inline-flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${seg.dotCls}`} />
                  {seg.label}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Hairline 4-Metric Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 border-t border-white/[0.07] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07]">
        {metrics.map((m) => (
          <div key={m.label} className="px-5 py-3.5">
            <div className="text-[11px] font-mono text-slate-300/75">{m.label}</div>
            <div
              className={`font-mono text-[15px] font-medium mt-1 tabular-nums ${
                m.accent ? "text-emerald-400" : "text-slate-50"
              }`}
            >
              {m.value}
            </div>
            <div className="text-[11px] text-slate-300/70 mt-0.5 line-clamp-2 sm:truncate" title={m.sub}>
              {m.sub}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

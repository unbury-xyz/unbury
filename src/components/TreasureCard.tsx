"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Check, Copy, Download, ImageDown, Lock, Unlock } from "lucide-react";
import type { UnifiedScanSummary } from "@/lib/types";
import { CornerTicks } from "./BrandMark";

interface TreasureCardProps {
  summary: UnifiedScanSummary;
  onClaimHidden: () => void;
  onEmptyWallet: () => void;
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

/** Generates a 1200x630 architectural Unbury Discovery PNG receipt via Canvas (zero exposed addresses!) */
async function exportDiscoveryPng(summary: UnifiedScanSummary): Promise<void> {
  const W = 1200;
  const H = 630;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const logoImg = await new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = "/unbury-logo.png";
  });

  // Deep obsidian canvas + architectural overhead spotlight
  ctx.fillStyle = "#070709";
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.5, -40, 20, W * 0.5, 100, 580);
  glow.addColorStop(0, "rgba(255,255,255,0.09)");
  glow.addColorStop(0.45, "rgba(52,211,153,0.045)");
  glow.addColorStop(1, "rgba(7,7,9,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Subtle topographic strata contour curves
  ctx.strokeStyle = "rgba(255,255,255,0.045)";
  ctx.lineWidth = 1.25;
  for (let i = 0; i < 6; i++) {
    const baseY = 110 + i * 86;
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    ctx.bezierCurveTo(W * 0.3, baseY - 26, W * 0.65, baseY + 28, W, baseY - 12);
    ctx.stroke();
  }

  // Outer card frame
  const pad = 48;
  ctx.fillStyle = "#0e0e12";
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(pad, pad, W - pad * 2, H - pad * 2, 20);
  ctx.fill();
  ctx.stroke();

  // Brand mark (Nano Banana Pixel Shovel PNG)
  if (logoImg) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(pad + 34, pad + 34, 38, 38, 9);
    ctx.clip();
    ctx.drawImage(logoImg, pad + 34, pad + 34, 38, 38);
    ctx.restore();
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(pad + 34, pad + 34, 38, 38, 9);
    ctx.stroke();
  }

  ctx.fillStyle = "#fafafa";
  ctx.font = "600 24px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("Unbury", pad + 82, pad + 62);

  ctx.fillStyle = "#71717a";
  ctx.font = "500 16px ui-monospace, SFMono-Regular, monospace";
  ctx.textAlign = "right";
  ctx.fillText(
    `UNBURIED RECEIPT · ${summary.totalAddresses} ${summary.totalAddresses === 1 ? "WALLET" : "WALLETS"} · READ-ONLY`,
    W - pad - 36,
    pad + 60
  );
  ctx.textAlign = "left";

  // Headline Total USD
  ctx.fillStyle = "#8e8e98";
  ctx.font = "500 18px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText("FORGOTTEN CRYPTO UNBURIED", pad + 36, pad + 150);

  ctx.fillStyle = "#ffffff";
  ctx.font = "700 92px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(fmtUsd(summary.totalFoundUsd), pad + 34, pad + 252);

  // Metric strip
  const evmPlusHlUsd = summary.evmUsd + summary.hyperliquidUsd;
  const solStakingUsd = summary.solanaJupLockedUsd + summary.solanaProtocolsUsd;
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
    ["SOLANA RENT", `+${summary.solanaRentSol.toFixed(4)} SOL`, "#34d399"],
    summary.nftOffersUsd > 0.05
      ? ["LIVE NFT BIDS", fmtUsd(summary.nftOffersUsd), "#34d399"]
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
    ctx.fillStyle = "#71717a";
    ctx.font = "500 14px ui-monospace, SFMono-Regular, monospace";
    ctx.fillText(label, cx, stripY + 46);

    ctx.fillStyle = color;
    ctx.font = "600 28px ui-monospace, SFMono-Regular, monospace";
    ctx.fillText(val, cx, stripY + 90);
  });

  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = `unbury-receipt-${new Date().toISOString().slice(0, 10)}.png`;
  a.click();
}

export function TreasureCard({
  summary,
  onClaimHidden,
  onEmptyWallet,
}: TreasureCardProps) {
  const [copied, setCopied] = useState(false);

  const nonEvmAltUsd =
    summary.starknetLiquidUsd +
    summary.starknetLpUsd +
    (summary.starknetDefiUsd || 0) +
    summary.bitcoinUsd +
    summary.suiUsd +
    summary.aptosUsd +
    summary.cosmosUsd;
  const solStakingUsd = summary.solanaJupLockedUsd + summary.solanaProtocolsUsd;
  const hiddenReclaimableUsd =
    (summary.airdropsUsd || 0) +
    (summary.evmHiddenUsd || 0) +
    (summary.hyperliquidUsd || 0) +
    (summary.solanaRentUsd || 0) +
    solStakingUsd +
    (summary.nftOffersUsd || 0);
  const regularWalletUsd = Math.max(0, summary.totalFoundUsd - hiddenReclaimableUsd);
  const showHiddenHero = hiddenReclaimableUsd >= 0.05;
  const heroUsd = showHiddenHero ? hiddenReclaimableUsd : summary.totalFoundUsd;
  const animatedTotal = useCountUp(heroUsd, 640);

  const unclaimedAirdropCount =
    summary.evm.reduce(
      (s, e) => s + (e.airdrops || []).filter((a) => a.status !== "claimed").length,
      0
    ) +
    summary.solana.reduce(
      (s, sol) => s + (sol.airdrops || []).filter((a) => a.status !== "claimed").length,
      0
    );
  const evmHiddenCount = summary.evm.reduce((s, e) => s + (e.hiddenPositions?.length || 0), 0);
  const liveNftOfferCount =
    summary.evm.reduce((s, e) => s + (e.nftOffers || []).filter((o) => o.isLiveOffer).length, 0) +
    summary.solana.reduce((s, sol) => s + (sol.nftOffers || []).filter((o) => o.isLiveOffer).length, 0);
  const evmBalCount = summary.evm.reduce((s, e) => s + e.holdings.length, 0);
  const evmDefiCount = summary.evm.reduce((s, e) => s + (e.protocols?.length || 0), 0);

  const lockedUsd = Number(summary.lockedUsd || 0);
  const hiddenLockedUsd = Math.min(hiddenReclaimableUsd, lockedUsd);
  const hiddenClaimableNowUsd = Math.max(0, hiddenReclaimableUsd - hiddenLockedUsd);
  const withdrawableNowUsd = showHiddenHero
    ? hiddenClaimableNowUsd
    : typeof summary.withdrawableNowUsd === "number"
      ? summary.withdrawableNowUsd
      : Math.max(0, summary.totalFoundUsd - lockedUsd);

  const handleCopy = async () => {
    const lines = [
      `Unbury (${summary.totalAddresses} ${summary.totalAddresses === 1 ? "wallet" : "wallets"}): ${fmtUsd(hiddenReclaimableUsd)} unburied · ${fmtUsd(summary.totalFoundUsd)} total`,
      (summary.airdropsUsd || 0) + (summary.evmHiddenUsd || 0) > 0.01
        ? `Airdrops, bridges & Safes: ${fmtUsd((summary.airdropsUsd || 0) + (summary.evmHiddenUsd || 0))}`
        : null,
      summary.solanaRentSol > 0.0001
        ? `Solana rent: +${summary.solanaRentSol.toFixed(4)} SOL (${summary.solanaEmptyAtas + summary.solanaBurnableDust} ATAs)`
        : null,
      solStakingUsd > 0.01 ? `Solana stakes & locks: ${fmtUsd(solStakingUsd)}` : null,
      summary.hyperliquidUsd > 0.01 ? `Hyperliquid: ${fmtUsd(summary.hyperliquidUsd)}` : null,
      (summary.nftOffersUsd || 0) > 0.01
        ? `Live NFT instant-sell bids: ${fmtUsd(summary.nftOffersUsd)}`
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
  const hlAndNftUsd = (summary.hyperliquidUsd || 0) + (summary.nftOffersUsd || 0);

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
        summary.solanaRentSol > 0 && solStakingUsd === 0
          ? `+${summary.solanaRentSol.toFixed(4)} SOL`
          : fmtUsd(solHiddenUsd),
      sub:
        summary.solanaRentSol > 0
          ? `+${summary.solanaRentSol.toFixed(4)} SOL rent · ${summary.solanaEmptyAtas + summary.solanaBurnableDust} ATAs`
          : solStakingUsd > 0
            ? "Native stakes, JUP, BONK"
            : "Empty ATAs & stake accounts",
      accent: solHiddenUsd > 0.05,
    },
    {
      label: "Hyperliquid & NFT Bids",
      value: fmtUsd(hlAndNftUsd),
      sub:
        liveNftOfferCount > 0
          ? `${liveNftOfferCount} live bid${liveNftOfferCount === 1 ? "" : "s"} · HL ${fmtUsd(summary.hyperliquidUsd)}`
          : summary.hyperliquidUsd > 0
            ? "Perp, Spot, Vaults"
            : "OpenSea, Magic Eden, HL",
      accent: hlAndNftUsd > 0.05,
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

  const safeTotal = Math.max(0.01, summary.totalFoundUsd);
  const pctHiddenReady = Math.min(100, (hiddenClaimableNowUsd / safeTotal) * 100);
  const pctLocked = Math.min(100 - pctHiddenReady, (lockedUsd / safeTotal) * 100);
  const pctRegular = Math.max(0, 100 - pctHiddenReady - pctLocked);

  return (
    <section className="relative dz-surface rounded-2xl overflow-hidden bg-[#0e0e12]">
      <CornerTicks />
      <div className="p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-zinc-500 font-mono mb-2">
              {showHiddenHero ? "Unburied · excludes regular wallet" : "Wallet balance"} ·{" "}
              {summary.totalAddresses} {summary.totalAddresses === 1 ? "wallet" : "wallets"}
              {summary.rpcMode === "pro_pass"
                ? " · Deep Pass"
                : summary.deepHistoryEnabled
                  ? " · Deep research"
                  : ""}
            </p>
            <h2 className="font-display text-4xl sm:text-[46px] font-semibold tracking-[-0.03em] text-white tabular-nums leading-none">
              {fmtUsd(animatedTotal)}
            </h2>

            {/* Clear Status Pills */}
            <div className="flex flex-wrap items-center gap-2 mt-3.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/12 border border-emerald-500/30 text-xs font-mono text-emerald-300 tabular-nums">
                <Unlock className="w-3 h-3" />
                <span>Claimable now: {fmtUsd(withdrawableNowUsd)}</span>
              </span>
              {lockedUsd >= 0.05 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-xs font-mono text-amber-300 tabular-nums">
                  <Lock className="w-3 h-3" />
                  <span>Locked / Staked: {fmtUsd(lockedUsd)}</span>
                </span>
              )}
              {showHiddenHero && regularWalletUsd >= 0.5 && (
                <button
                  type="button"
                  onClick={onEmptyWallet}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-xs font-mono text-zinc-400 hover:text-zinc-200 transition cursor-pointer tabular-nums"
                  title="Your regular liquid wallet tokens & DeFi — NOT counted in the Unburied figure above"
                >
                  <span>Regular wallet: {fmtUsd(regularWalletUsd)} (separate)</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleCopy}
              className="h-9 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-300 inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>

            <button
              onClick={() => exportDiscoveryPng(summary)}
              className="h-9 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-300 inline-flex items-center gap-1.5 transition cursor-pointer"
              title="Download 1200×630 shareable PNG receipt (hides wallet addresses)"
            >
              <ImageDown className="w-3.5 h-3.5" />
              <span>PNG</span>
            </button>

            <button
              onClick={handleDownloadJson}
              className="h-9 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-300 inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>JSON</span>
            </button>

            <button
              onClick={onClaimHidden}
              className="h-9 px-4 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shadow-[0_1px_12px_rgba(255,255,255,0.14)]"
            >
              <span>Claim &amp; Reclaim</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Clean Proportional Composition Bar (exact non-overlapping parts of total) */}
        {summary.totalFoundUsd > 0.05 && (
          <div className="space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-white/[0.05] overflow-hidden flex">
              {pctHiddenReady > 0 && (
                <div
                  style={{ width: `${pctHiddenReady}%` }}
                  title={`Ready to claim: ${fmtUsd(hiddenClaimableNowUsd)}`}
                  className="h-full bg-emerald-400/90 transition-all duration-500"
                />
              )}
              {pctLocked > 0 && (
                <div
                  style={{ width: `${pctLocked}%` }}
                  title={`Locked / Staked: ${fmtUsd(lockedUsd)}`}
                  className="h-full bg-amber-400/85 transition-all duration-500"
                />
              )}
              {pctRegular > 0 && (
                <div
                  style={{ width: `${pctRegular}%` }}
                  title={`Regular Wallet & DeFi: ${fmtUsd(regularWalletUsd)}`}
                  className="h-full bg-zinc-500/75 transition-all duration-500"
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-mono text-zinc-500">
              {hiddenClaimableNowUsd > 0.05 && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400/90" />
                  Claimable now ({fmtUsd(hiddenClaimableNowUsd)})
                </span>
              )}
              {lockedUsd > 0.05 && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-400/85" />
                  Locked / Staked ({fmtUsd(lockedUsd)})
                </span>
              )}
              {regularWalletUsd > 0.05 && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-zinc-500/75" />
                  Wallet &amp; DeFi ({fmtUsd(regularWalletUsd)})
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Hairline 4-Metric Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 border-t border-white/[0.07] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07]">
        {metrics.map((m) => (
          <div key={m.label} className="px-5 py-3.5">
            <div className="text-[11px] font-mono text-zinc-500">{m.label}</div>
            <div
              className={`font-mono text-[15px] font-medium mt-1 tabular-nums ${
                m.accent ? "text-emerald-400" : "text-zinc-100"
              }`}
            >
              {m.value}
            </div>
            <div className="text-[11px] text-zinc-600 mt-0.5 truncate">{m.sub}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

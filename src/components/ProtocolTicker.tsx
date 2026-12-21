"use client";

const PROTOCOLS = [
  { name: "Circle CCTP", dot: "bg-cyan-400" },
  { name: "Wormhole VAAs", dot: "bg-violet-400" },
  { name: "Solana ATA Rent", dot: "bg-emerald-400" },
  { name: "Merkl 70+ Chains", dot: "bg-sky-400" },
  { name: "Streamflow Drops", dot: "bg-teal-400" },
  { name: "Gnosis Safes", dot: "bg-emerald-300" },
  { name: "Hyperliquid", dot: "bg-cyan-300" },
  { name: "Blur Bidding Pool", dot: "bg-amber-400" },
  { name: "Lido & EigenLayer", dot: "bg-indigo-400" },
  { name: "OpenSea Live Bids", dot: "bg-blue-400" },
  { name: "Magic Eden MMM", dot: "bg-fuchsia-400" },
  { name: "Uniswap v3 Fees", dot: "bg-pink-400" },
  { name: "Jupiter & Pyth", dot: "bg-lime-400" },
  { name: "DeepSeek AI Audit", dot: "bg-sky-300" },
] as const;

export function ProtocolTicker() {
  const items = [...PROTOCOLS, ...PROTOCOLS];
  return (
    <div
      aria-label="Supported protocols"
      className="relative max-w-2xl mx-auto overflow-hidden py-1"
      style={{
        maskImage: "linear-gradient(90deg, transparent 0%, black 12%, black 88%, transparent 100%)",
        WebkitMaskImage:
          "linear-gradient(90deg, transparent 0%, black 12%, black 88%, transparent 100%)",
      }}
    >
      <div className="flex items-center gap-2 w-max dz-marquee hover:[animation-play-state:paused]">
        {items.map((p, i) => (
          <span
            key={`${p.name}-${i}`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-indigo-400/20 bg-[#0c132d]/80 text-[11px] font-mono text-slate-200 whitespace-nowrap"
          >
            <span className={`w-1.5 h-1.5 rounded-full ${p.dot} shadow-[0_0_6px_currentColor]`} />
            <span>{p.name}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

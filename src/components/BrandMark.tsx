"use client";

/**
 * Unbury Crypto Vault-Prism & On-Chain Radar Logo
 */
export function UnburyLogo({ className = "w-7 h-7" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/unbury-logo.png"
      alt="Unbury"
      width={28}
      height={28}
      className={`${className} rounded-lg object-cover border border-sky-400/30 shadow-[0_0_16px_rgba(56,189,248,0.22)] shrink-0`}
    />
  );
}

/** Backwards-compatible alias */
export const DustZeroLogo = UnburyLogo;

/**
 * Sleek Web3 On-Chain Orbital Radar & Signal Mesh Backdrop.
 * Clean cyan/emerald/indigo multi-chain scanner rings behind the hero stage.
 */
export function RadarBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-14 h-[520px] overflow-hidden"
      style={{
        maskImage:
          "radial-gradient(ellipse 76% 80% at 50% 16%, black 24%, transparent 82%)",
        WebkitMaskImage:
          "radial-gradient(ellipse 76% 80% at 50% 16%, black 24%, transparent 82%)",
      }}
    >
      <div className="absolute inset-0 dz-hero-grid opacity-80" />
      <svg
        viewBox="0 0 1200 520"
        preserveAspectRatio="xMidYMin slice"
        className="w-full h-full opacity-95"
        fill="none"
      >
        <defs>
          <linearGradient id="radarRingCyan" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="rgba(56,189,248,0.28)" />
            <stop offset="50%" stopColor="rgba(52,211,153,0.18)" />
            <stop offset="100%" stopColor="rgba(129,140,248,0.22)" />
          </linearGradient>
        </defs>

        {/* Concentric orbital blockchain radar arcs */}
        <circle cx="600" cy="40" r="190" stroke="url(#radarRingCyan)" strokeWidth="1" />
        <circle
          cx="600"
          cy="40"
          r="310"
          stroke="rgba(56,189,248,0.12)"
          strokeWidth="1"
          strokeDasharray="4 6"
        />
        <circle cx="600" cy="40" r="440" stroke="rgba(129,140,248,0.1)" strokeWidth="1" />
        <circle cx="600" cy="40" r="570" stroke="rgba(255,255,255,0.045)" strokeWidth="1" />

        {/* Subtle glowing ecosystem signal nodes */}
        <circle cx="430" cy="126" r="3" fill="rgba(56,189,248,0.75)" />
        <circle cx="775" cy="142" r="3" fill="rgba(52,211,153,0.75)" />
        <circle cx="315" cy="238" r="2.5" fill="rgba(129,140,248,0.65)" />
        <circle cx="888" cy="222" r="2.5" fill="rgba(56,189,248,0.65)" />
      </svg>
    </div>
  );
}

/** Backwards-compatible alias */
export const StrataBackdrop = RadarBackdrop;

/**
 * Precision Web3 corner registration ticks.
 */
export function CornerTicks({ className = "" }: { className?: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -top-[1px] -left-[1px] w-2.5 h-2.5 border-t border-l border-sky-400/45 ${className}`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -top-[1px] -right-[1px] w-2.5 h-2.5 border-t border-r border-emerald-400/45 ${className}`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -bottom-[1px] -left-[1px] w-2.5 h-2.5 border-b border-l border-indigo-400/35 ${className}`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -bottom-[1px] -right-[1px] w-2.5 h-2.5 border-b border-r border-sky-400/35 ${className}`}
      />
    </>
  );
}

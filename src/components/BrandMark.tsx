"use client";

/**
 * Unbury Bespoke Pixel-Art Shovel & Unearthed Emerald Gem Mark (Nano Banana artwork)
 */
export function UnburyLogo({ className = "w-7 h-7" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/unbury-logo.png"
      alt="Unbury"
      width={28}
      height={28}
      className={`${className} rounded-lg object-cover border border-white/[0.14] shadow-[0_1px_8px_rgba(0,0,0,0.6)] shrink-0`}
    />
  );
}

/** Backwards-compatible alias */
export const DustZeroLogo = UnburyLogo;

/**
 * Minimalist Subterranean Topographic Strata Backdrop
 * Subtle geological depth contour lines masked softly behind the hero stage.
 */
export function StrataBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-14 h-[480px] overflow-hidden"
      style={{
        maskImage:
          "radial-gradient(ellipse 78% 82% at 50% 18%, black 22%, transparent 82%)",
        WebkitMaskImage:
          "radial-gradient(ellipse 78% 82% at 50% 18%, black 22%, transparent 82%)",
      }}
    >
      <svg
        viewBox="0 0 1200 480"
        preserveAspectRatio="none"
        className="w-full h-full opacity-90"
        fill="none"
      >
        {/* Subtle depth contour strata curves */}
        <path
          d="M-60 95 C 240 62, 460 122, 740 84 C 940 58, 1080 96, 1260 76"
          stroke="rgba(255,255,255,0.055)"
          strokeWidth="1"
        />
        <path
          d="M-60 155 C 220 128, 490 182, 760 144 C 960 116, 1090 154, 1260 132"
          stroke="rgba(255,255,255,0.045)"
          strokeWidth="1"
        />
        <path
          d="M-60 222 C 260 192, 470 248, 760 208 C 960 180, 1100 220, 1260 196"
          stroke="rgba(52,211,153,0.075)"
          strokeWidth="1"
        />
        <path
          d="M-60 294 C 240 264, 480 318, 770 282 C 970 258, 1110 290, 1260 268"
          stroke="rgba(255,255,255,0.04)"
          strokeWidth="1"
        />
        <path
          d="M-60 368 C 250 342, 490 392, 780 356 C 980 330, 1120 366, 1260 344"
          stroke="rgba(255,255,255,0.032)"
          strokeWidth="1"
        />
        <path
          d="M-60 436 C 260 412, 510 458, 790 426 C 990 402, 1120 432, 1260 414"
          stroke="rgba(255,255,255,0.024)"
          strokeWidth="1"
        />
      </svg>

      {/* Quiet architectural depth ticks on the far right edge (desktop only) */}
      <div className="hidden lg:flex flex-col justify-between absolute right-6 top-16 bottom-20 font-mono text-[9px] text-zinc-700 tracking-widest select-none">
        <span>00m · SURFACE</span>
        <span>-40m · BRIDGES</span>
        <span>-80m · ESCROWS</span>
        <span>-120m · ARCHIVE</span>
      </div>
    </div>
  );
}

/**
 * Architectural CAD corner registration ticks.
 */
export function CornerTicks({ className = "" }: { className?: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -top-[1px] -left-[1px] w-2.5 h-2.5 border-t border-l border-white/35 ${className}`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -top-[1px] -right-[1px] w-2.5 h-2.5 border-t border-r border-white/35 ${className}`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -bottom-[1px] -left-[1px] w-2.5 h-2.5 border-b border-l border-white/35 ${className}`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -bottom-[1px] -right-[1px] w-2.5 h-2.5 border-b border-r border-white/35 ${className}`}
      />
    </>
  );
}

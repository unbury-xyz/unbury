"use client";

import { useEffect, useRef, useState } from "react";

interface CyberSpiderScrollProps {
  scanning?: boolean;
  foundUsd?: number;
}

/**
 * Stylish Cyber-Spider rappelling down a glowing neon silk thread synced to page scroll.
 * - Zero idle React re-renders: CSS handles pendulum sway, rAF sleeps completely when settled!
 * - Articulated 8-leg SVG animation synced to scroll velocity & scanning state
 * - Click when scrolled to smoothly reel back to top; click at top for a playful rappel bounce!
 */
export function CyberSpiderScroll({ scanning = false, foundUsd = 0 }: CyberSpiderScrollProps) {
  const [scrollPct, setScrollPct] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [blinking, setBlinking] = useState(false);
  const [bouncing, setBouncing] = useState(false);

  const threadRef = useRef<HTMLDivElement | null>(null);
  const spiderBtnRef = useRef<HTMLButtonElement | null>(null);
  const legRefs = useRef<Array<SVGPathElement | null>>([]);

  const curYRef = useRef(78);
  const targetYRef = useRef(78);
  const lastScrollRef = useRef(0);
  const legPhaseRef = useRef(0);
  const bounceRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const scanningRef = useRef(scanning);
  scanningRef.current = scanning;

  // Subtle periodic optic blink (fires once every 4.5s)
  useEffect(() => {
    let t2: ReturnType<typeof setTimeout> | null = null;
    const iv = setInterval(() => {
      setBlinking(true);
      t2 = setTimeout(() => setBlinking(false), 150);
    }, 4500);
    return () => {
      clearInterval(iv);
      if (t2) clearTimeout(t2);
    };
  }, []);

  // On-demand spring physics loop — runs ONLY while moving, bouncing, or scanning (0% CPU at rest!)
  useEffect(() => {
    const applyDom = () => {
      const y = curYRef.current;
      if (threadRef.current) {
        threadRef.current.style.height = `${Math.max(12, y).toFixed(1)}px`;
      }
      if (spiderBtnRef.current) {
        spiderBtnRef.current.style.top = `${(y - 6).toFixed(1)}px`;
      }
      const p = legPhaseRef.current;
      const w1 = Math.sin(p) * 2.8;
      const w2 = Math.sin(p + 1.5) * 2.8;
      const w3 = Math.sin(p + 3.0) * 2.6;
      const w4 = Math.sin(p + 4.5) * 2.6;
      const paths = [
        `M16 17 L8 ${(11 + w1).toFixed(2)} L3 ${(16 + w1).toFixed(2)}`,
        `M15 21 L6 ${(19 + w2).toFixed(2)} L2 ${(25 + w2).toFixed(2)}`,
        `M15 25 L7 ${(27 - w3).toFixed(2)} L3 ${(34 - w3).toFixed(2)}`,
        `M16 29 L10 ${(35 - w4).toFixed(2)} L7 ${(41 - w4).toFixed(2)}`,
        `M26 17 L34 ${(11 - w1).toFixed(2)} L39 ${(16 - w1).toFixed(2)}`,
        `M27 21 L36 ${(19 - w2).toFixed(2)} L40 ${(25 - w2).toFixed(2)}`,
        `M27 25 L35 ${(27 + w3).toFixed(2)} L39 ${(34 + w3).toFixed(2)}`,
        `M26 29 L32 ${(35 + w4).toFixed(2)} L35 ${(41 + w4).toFixed(2)}`,
      ];
      for (let i = 0; i < 8; i++) {
        legRefs.current[i]?.setAttribute("d", paths[i]);
      }
    };

    const computeTarget = () => {
      const docEl = document.documentElement;
      const maxScroll = Math.max(0, docEl.scrollHeight - window.innerHeight);
      const sy = window.scrollY;
      const pct = maxScroll > 20 ? Math.min(1, Math.max(0, sy / maxScroll)) : 0;
      const minTrack = 68;
      const maxTrack = Math.max(minTrack + 40, window.innerHeight - 155);
      const baseTarget =
        maxScroll > 20
          ? minTrack + pct * (maxTrack - minTrack)
          : scanningRef.current
            ? Math.min(maxTrack, 165)
            : 78;

      targetYRef.current = Math.min(maxTrack, baseTarget + bounceRef.current);
      const nextPct = Math.round(pct * 100);
      setScrollPct((prev) => (prev === nextPct ? prev : nextPct));

      const delta = Math.abs(sy - lastScrollRef.current);
      lastScrollRef.current = sy;
      if (delta > 0.5) {
        legPhaseRef.current += Math.min(1.8, delta * 0.08);
      }
    };

    const step = () => {
      computeTarget();

      if (bounceRef.current > 0.5) {
        bounceRef.current *= 0.88;
      } else if (bounceRef.current !== 0) {
        bounceRef.current = 0;
        setBouncing(false);
      }

      const diff = targetYRef.current - curYRef.current;
      if (Math.abs(diff) > 0.12) {
        curYRef.current += diff * 0.16;
      } else {
        curYRef.current = targetYRef.current;
      }

      if (scanningRef.current) {
        legPhaseRef.current += 0.14;
      }

      applyDom();

      const stillActive =
        Math.abs(targetYRef.current - curYRef.current) > 0.12 ||
        bounceRef.current > 0.5 ||
        scanningRef.current;

      if (stillActive) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    const wake = () => {
      computeTarget();
      applyDom();
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(step);
      }
    };

    wake();
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("resize", wake, { passive: true });
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      window.removeEventListener("scroll", wake);
      window.removeEventListener("resize", wake);
    };
  }, [scanning, bouncing]);

  const handleClick = () => {
    if (window.scrollY > 80) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      bounceRef.current = 115;
      setBouncing(true);
    }
  };

  const badgeText = scanning
    ? "SCANNING"
    : scrollPct >= 8
      ? `${scrollPct}% ↑`
      : foundUsd >= 0.5
        ? `$${foundUsd >= 100 ? Math.round(foundUsd) : foundUsd.toFixed(1)}`
        : "ZIP ↓";

  const showBadge = hovered || scanning || scrollPct >= 8 || bouncing;

  return (
    <div
      aria-label="Scroll progress spider"
      className="pointer-events-none fixed right-2 sm:right-4 lg:right-6 top-14 bottom-4 z-30 w-12 hidden sm:block select-none"
    >
      {/* Top Silk Anchor Pin */}
      <div className="absolute left-1/2 -translate-x-1/2 top-0 w-2 h-2 rounded-full bg-cyan-400/90 shadow-[0_0_10px_rgba(34,211,238,0.95)]" />

      {/* Glowing Neon Silk Thread from header down to spider */}
      <div
        ref={threadRef}
        className="absolute left-1/2 -translate-x-1/2 top-1 w-[1.5px] rounded-full"
        style={{
          height: "78px",
          background: scanning
            ? "linear-gradient(180deg, rgba(52,211,153,0.9) 0%, rgba(34,211,238,0.85) 60%, rgba(167,139,250,0.95) 100%)"
            : "linear-gradient(180deg, rgba(34,211,238,0.45) 0%, rgba(167,139,250,0.75) 65%, rgba(34,211,238,0.95) 100%)",
          boxShadow: "0 0 8px rgba(34,211,238,0.55)",
        }}
      />

      {/* Interactive Stylized Cyber-Spider */}
      <button
        ref={spiderBtnRef}
        type="button"
        onClick={handleClick}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        title={scrollPct >= 8 ? "Click to reel back to top" : "Click to zip the spider"}
        className="pointer-events-auto absolute left-1/2 -translate-x-1/2 cursor-pointer group focus:outline-none"
        style={{ top: "72px" }}
      >
        {/* Sleek floating telemetry pill to the left of the spider */}
        <span
          className={`pointer-events-none absolute right-full mr-2 top-1/2 -translate-y-1/2 px-2 py-0.5 rounded-md border font-mono text-[10px] tracking-wider whitespace-nowrap transition-all duration-200 ${
            showBadge ? "opacity-100 translate-x-0" : "opacity-0 translate-x-1.5"
          } ${
            scanning
              ? "border-emerald-400/50 bg-[#071625]/95 text-emerald-300 shadow-[0_0_12px_rgba(52,211,153,0.28)]"
              : "border-cyan-400/40 bg-[#090f24]/95 text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.22)]"
          }`}
        >
          {badgeText}
        </span>

        {/* CSS-animated gentle silk pendulum wrapper (zero JS overhead at idle!) */}
        <span className={`block ${scanning ? "dz-spider-sway-fast" : "dz-spider-sway"}`}>
          <svg
            width="42"
            height="46"
            viewBox="0 0 42 46"
            fill="none"
            className={`transition-transform duration-200 ${
              hovered ? "scale-110" : "scale-100"
            } drop-shadow-[0_0_10px_rgba(34,211,238,0.45)]`}
          >
            <defs>
              <linearGradient id="spBodyGrad" x1="21" y1="6" x2="21" y2="38" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#1e2952" />
                <stop offset="55%" stopColor="#0f1734" />
                <stop offset="100%" stopColor="#090e22" />
              </linearGradient>
              <linearGradient id="spNeon" x1="0" y1="0" x2="42" y2="46" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#22d3ee" />
                <stop offset="50%" stopColor="#34d399" />
                <stop offset="100%" stopColor="#a78bfa" />
              </linearGradient>
            </defs>

            {/* 4 Left + 4 Right Articulated Cyber Legs */}
            <path ref={(el) => { legRefs.current[0] = el; }} d="M16 17 L8 11 L3 16" stroke="url(#spNeon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <path ref={(el) => { legRefs.current[1] = el; }} d="M15 21 L6 19 L2 25" stroke="url(#spNeon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <path ref={(el) => { legRefs.current[2] = el; }} d="M15 25 L7 27 L3 34" stroke="url(#spNeon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <path ref={(el) => { legRefs.current[3] = el; }} d="M16 29 L10 35 L7 41" stroke="url(#spNeon)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            <path ref={(el) => { legRefs.current[4] = el; }} d="M26 17 L34 11 L39 16" stroke="url(#spNeon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <path ref={(el) => { legRefs.current[5] = el; }} d="M27 21 L36 19 L40 25" stroke="url(#spNeon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <path ref={(el) => { legRefs.current[6] = el; }} d="M27 25 L35 27 L39 34" stroke="url(#spNeon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <path ref={(el) => { legRefs.current[7] = el; }} d="M26 29 L32 35 L35 41" stroke="url(#spNeon)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />

            {/* Upper Faceted Abdomen */}
            <polygon
              points="21,5 28,11 26,20 16,20 14,11"
              fill="url(#spBodyGrad)"
              stroke="url(#spNeon)"
              strokeWidth="1.35"
            />
            <polygon
              points="21,8.5 24,13 21,17.5 18,13"
              fill={scanning ? "#34d399" : "#22d3ee"}
              fillOpacity={hovered || scanning ? "0.95" : "0.65"}
            />

            {/* Lower Cephalothorax / Head */}
            <polygon
              points="16.5,20.5 25.5,20.5 27,28 21,33.5 15,28"
              fill="url(#spBodyGrad)"
              stroke="url(#spNeon)"
              strokeWidth="1.35"
            />

            {/* Glowing Cyber Optic Eyes */}
            {blinking ? (
              <>
                <line x1="17.5" y1="27.5" x2="20" y2="27.5" stroke="#22d3ee" strokeWidth="1.2" strokeLinecap="round" />
                <line x1="22" y1="27.5" x2="24.5" y2="27.5" stroke="#22d3ee" strokeWidth="1.2" strokeLinecap="round" />
              </>
            ) : (
              <>
                <circle cx="18.8" cy="27.5" r="1.55" fill={scanning ? "#34d399" : "#38bdf8"} />
                <circle cx="23.2" cy="27.5" r="1.55" fill={scanning ? "#34d399" : "#38bdf8"} />
                <circle cx="16.5" cy="25.6" r="0.85" fill="#a78bfa" />
                <circle cx="25.5" cy="25.6" r="0.85" fill="#a78bfa" />
              </>
            )}
          </svg>
        </span>
      </button>
    </div>
  );
}

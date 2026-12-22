"use client";

import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: "dark" | "light" | "auto";
          size?: "normal" | "compact" | "flexible";
          appearance?: "always" | "execute" | "interaction-only";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

interface TurnstileGuardProps {
  siteKey: string;
  resetNonce: number;
  onToken: (token: string) => void;
}

const SCRIPT_ID = "dz-cf-turnstile-script";

export function TurnstileGuard({ siteKey, resetNonce, onToken }: TurnstileGuardProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }

      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        theme: "dark",
        size: "flexible",
        appearance: "always",
        callback: (token: string) => {
          setVerified(true);
          onTokenRef.current(token);
        },
        "expired-callback": () => {
          setVerified(false);
          onTokenRef.current("");
        },
        "error-callback": () => {
          setVerified(false);
          onTokenRef.current("");
        },
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = SCRIPT_ID;
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      const onLoad = () => mountWidget();
      script.addEventListener("load", onLoad);
      const poll = window.setInterval(() => {
        if (window.turnstile) {
          window.clearInterval(poll);
          mountWidget();
        }
      }, 150);

      return () => {
        cancelled = true;
        script?.removeEventListener("load", onLoad);
        window.clearInterval(poll);
        if (widgetIdRef.current && window.turnstile) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // ignore
          }
          widgetIdRef.current = null;
        }
      };
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  useEffect(() => {
    if (resetNonce > 0 && widgetIdRef.current && window.turnstile) {
      setVerified(false);
      onTokenRef.current("");
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // ignore
      }
    }
  }, [resetNonce]);

  return (
    <div className="px-4 py-2.5 border-t border-white/[0.06] bg-canvas flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-[11px] font-mono text-indigo-100/82">
        <ShieldCheck
          className={`w-3.5 h-3.5 shrink-0 ${
            verified ? "text-emerald-400" : "text-indigo-200/70"
          }`}
        />
        <span>
          {verified ? "Browser verified" : "Verifying your browser (anti-bot protection)"}
        </span>
      </div>
      <div ref={containerRef} className="min-h-[65px] w-full max-w-[300px] flex items-center" />
    </div>
  );
}

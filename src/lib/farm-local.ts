import path from "node:path";
import { pathToFileURL } from "node:url";
import type { NextRequest } from "next/server";

/**
 * Local Farm Mode guard.
 * Farm endpoints handle seed phrases / private keys, so they are ONLY enabled when:
 *  1) the server was started with DUSTZERO_LOCAL_MODE=1 (`npm run local`), AND
 *  2) the request targets a loopback host (127.0.0.1 / localhost / ::1).
 * On any public deployment these routes return 403 and never touch key material.
 */
export function isLocalModeEnabled(): boolean {
  return process.env.DUSTZERO_LOCAL_MODE === "1";
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export function assertLocalRequest(req: NextRequest): string | null {
  if (!isLocalModeEnabled()) {
    return "Farm Mode is disabled on this server. Run Unbury locally with `npm run local`.";
  }
  const host = (req.headers.get("host") || "").toLowerCase();
  const hostname = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  if (!LOOPBACK_HOSTS.has(hostname)) {
    return "Farm Mode only accepts requests on 127.0.0.1 / localhost.";
  }
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0].trim();
    if (first && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(first)) {
      return "Farm Mode rejects proxied/remote requests.";
    }
  }
  const secFetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return "Farm Mode rejects cross-site requests.";
  }
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const o = new URL(origin);
      if (!LOOPBACK_HOSTS.has(o.hostname.toLowerCase())) {
        return "Farm Mode rejects cross-origin requests.";
      }
    } catch {
      return "Invalid origin.";
    }
  }
  return null;
}

export interface FarmEngine {
  previewVault: (keysText: string, derivation?: unknown) => {
    entriesCount: number;
    wallets: Array<Record<string, unknown>>;
    warnings: string[];
  };
  runFarm: (opts: {
    keysText: string;
    config: Record<string, unknown>;
    mode: "scan" | "dry-run" | "execute";
    onEvent: (evt: Record<string, unknown>) => void;
    signal?: AbortSignal;
  }) => Promise<Record<string, unknown>>;
  encryptVault: (plain: string, password: string) => string;
  decryptVault: (blob: string, password: string) => string;
  writeVaultFileAtomic?: (filePath: string, content: string) => void;
  DEFAULT_FARM_CONFIG: Record<string, unknown>;
}

let enginePromise: Promise<FarmEngine> | null = null;

/** Loads the ESM Farm Engine from /engine at runtime (never bundled into the web build). */
export function loadFarmEngine(): Promise<FarmEngine> {
  if (!enginePromise) {
    const href = pathToFileURL(path.join(process.cwd(), "engine", "index.js")).href;
    enginePromise = import(/* webpackIgnore: true */ href) as Promise<FarmEngine>;
    enginePromise.catch(() => {
      enginePromise = null;
    });
  }
  return enginePromise;
}

export const VAULT_FILE = path.join(process.cwd(), "vault", "farm-vault.enc");

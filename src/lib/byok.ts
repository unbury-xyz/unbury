/**
 * Client-only BYOK (Bring Your Own Key) RPC & Marketplace storage.
 * Keys live exclusively in the user's browser localStorage and are sent per-request
 * via headers (never logged or persisted on the server).
 */

export interface ByokRpcConfig {
  alchemyKey: string;
  solanaRpcUrl: string;
  openseaApiKey: string;
}

const STORAGE_KEY = "dustzero_byok_rpc_v1";

export function loadByokRpc(): ByokRpcConfig {
  if (typeof window === "undefined") {
    return { alchemyKey: "", solanaRpcUrl: "", openseaApiKey: "" };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { alchemyKey: "", solanaRpcUrl: "", openseaApiKey: "" };
    const parsed = JSON.parse(raw) as Partial<ByokRpcConfig>;
    return {
      alchemyKey: typeof parsed.alchemyKey === "string" ? parsed.alchemyKey.trim() : "",
      solanaRpcUrl: typeof parsed.solanaRpcUrl === "string" ? parsed.solanaRpcUrl.trim() : "",
      openseaApiKey: typeof parsed.openseaApiKey === "string" ? parsed.openseaApiKey.trim() : "",
    };
  } catch {
    return { alchemyKey: "", solanaRpcUrl: "", openseaApiKey: "" };
  }
}

export function saveByokRpc(cfg: ByokRpcConfig): void {
  if (typeof window === "undefined") return;
  try {
    const clean: ByokRpcConfig = {
      alchemyKey: cfg.alchemyKey.trim(),
      solanaRpcUrl: cfg.solanaRpcUrl.trim(),
      openseaApiKey: cfg.openseaApiKey.trim(),
    };
    if (!clean.alchemyKey && !clean.solanaRpcUrl && !clean.openseaApiKey) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // ignore storage quota / private mode
  }
}

export function hasByokRpc(cfg: ByokRpcConfig): boolean {
  return Boolean(
    cfg.alchemyKey.trim() || cfg.solanaRpcUrl.trim() || cfg.openseaApiKey.trim()
  );
}

export function hasArchiveByok(cfg: ByokRpcConfig): boolean {
  return Boolean(cfg.alchemyKey.trim() || cfg.solanaRpcUrl.trim());
}

export function buildByokHeaders(
  cfg: ByokRpcConfig,
  includeArchiveRpc = true
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeArchiveRpc) {
    if (cfg.alchemyKey.trim()) headers["x-user-alchemy-key"] = cfg.alchemyKey.trim();
    if (cfg.solanaRpcUrl.trim()) headers["x-user-solana-rpc"] = cfg.solanaRpcUrl.trim();
  }
  if (cfg.openseaApiKey.trim()) {
    headers["x-user-opensea-key"] = cfg.openseaApiKey.trim();
  }
  return headers;
}

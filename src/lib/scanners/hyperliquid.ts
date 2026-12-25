import type { HyperliquidSummary } from "@/lib/types";

const HL_INFO_URL = "https://api.hyperliquid.xyz/info";

interface SpotPriceCache {
  prices: Map<string, number>;
  dexNames: string[];
  updatedAt: number;
}

let hlMetaCache: SpotPriceCache | null = null;
const META_TTL_MS = 60_000;

async function hlPost<T>(body: Record<string, unknown>, timeoutMs = 4500): Promise<T | null> {
  try {
    const res = await fetch(HL_INFO_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function getHyperliquidMeta(): Promise<SpotPriceCache> {
  if (hlMetaCache && Date.now() - hlMetaCache.updatedAt < META_TTL_MS) {
    return hlMetaCache;
  }

  const prices = new Map<string, number>([
    ["USDC", 1],
    ["USDH", 1],
    ["USDT", 1],
    ["USDE", 1],
  ]);
  let dexNames: string[] = [];

  const [spotMeta, perpDexs] = await Promise.all([
    hlPost<
      [
        {
          tokens?: Array<{ index: number; name: string }>;
          universe?: Array<{ name: string; tokens?: number[] }>;
        },
        Array<{ coin?: string; midPx?: string; markPx?: string }>,
      ]
    >({ type: "spotMetaAndAssetCtxs" }, 5000),
    hlPost<Array<{ name?: string } | null>>({ type: "perpDexs" }, 4500),
  ]);

  if (Array.isArray(spotMeta) && spotMeta.length === 2) {
    const [meta, ctxs] = spotMeta;
    const tokByIdx = new Map<number, string>(
      (meta?.tokens || []).map((t) => [t.index, t.name])
    );
    const ctxByCoin = new Map<string, { midPx?: string; markPx?: string }>(
      (Array.isArray(ctxs) ? ctxs : [])
        .filter((c) => Boolean(c?.coin))
        .map((c) => [c.coin!, c])
    );
    for (const u of meta?.universe || []) {
      const base = tokByIdx.get(u.tokens?.[0] ?? -1);
      const quote = tokByIdx.get(u.tokens?.[1] ?? -1);
      if (!base || quote !== "USDC") continue;
      const ctx = ctxByCoin.get(u.name);
      const mid = Number(ctx?.midPx || ctx?.markPx || 0);
      if (Number.isFinite(mid) && mid > 0) {
        prices.set(base, mid);
      }
    }
  }

  if (Array.isArray(perpDexs)) {
    dexNames = perpDexs
      .map((d) => d?.name)
      .filter((n): n is string => typeof n === "string" && n.length > 0)
      .slice(0, 12);
  }

  hlMetaCache = { prices, dexNames, updatedAt: Date.now() };
  return hlMetaCache;
}

/**
 * Full zero-key Hyperliquid scanner for any EVM address:
 * - Main Perp margin account
 * - Spot balances priced accurately via live spotMetaAndAssetCtxs
 * - Hyperliquid Vault equities (userVaultEquities)
 * - Delegated / pending HYPE staking (delegatorSummary)
 * - HIP-3 builder Perp DEX accounts (xyz, flx, vntl, hyna, etc.)
 */
export async function scanHyperliquidForEvm(
  address: string
): Promise<HyperliquidSummary | null> {
  try {
    const [meta, perp, spot, staking, vaults] = await Promise.all([
      getHyperliquidMeta(),
      hlPost<{ marginSummary?: { accountValue?: string }; withdrawable?: string }>({
        type: "clearinghouseState",
        user: address,
      }),
      hlPost<{ balances?: Array<{ coin?: string; total?: string }> }>({
        type: "spotClearinghouseState",
        user: address,
      }),
      hlPost<{
        delegated?: string;
        undelegated?: string;
        totalPendingWithdrawal?: string;
      }>({
        type: "delegatorSummary",
        user: address,
      }),
      hlPost<Array<{ vaultAddress?: string; equity?: string }>>({
        type: "userVaultEquities",
        user: address,
      }),
    ]);

    const perpAccountUsd = Number(perp?.marginSummary?.accountValue || 0);
    const perpWithdrawableUsd = Number(perp?.withdrawable || 0);

    const spotBalances: HyperliquidSummary["spotBalances"] = [];
    for (const b of spot?.balances || []) {
      const total = Number(b.total || 0);
      if (!Number.isFinite(total) || total <= 0) continue;
      const coin = String(b.coin || "");
      const px = meta.prices.get(coin) || 0;
      const usdValue = total * px;
      // Filter spot dust by USD value (< $0.01) instead of raw token units so fractional BTC/ETH isn't dropped
      if (usdValue >= 0.01) {
        spotBalances.push({ coin, total, usdValue });
      }
    }
    spotBalances.sort((a, b) => b.usdValue - a.usdValue);

    const vaultsUsd = (Array.isArray(vaults) ? vaults : []).reduce((s, v) => {
      const eq = Number(v?.equity || 0);
      return Number.isFinite(eq) && eq > 0 ? s + eq : s;
    }, 0);

    const delegatedHype = Math.max(0, Number(staking?.delegated || 0) || 0);
    const pendingHype = Math.max(0, Number(staking?.totalPendingWithdrawal || 0) || 0);
    const undelegatedHype = Math.max(0, Number(staking?.undelegated || 0) || 0);
    const stakedHype = delegatedHype + pendingHype;
    const hypePx = meta.prices.get("HYPE") || 0;
    const stakedHypeUsd = stakedHype * hypePx;
    const stakedHypeUndelegated = undelegatedHype;
    const stakedHypeUndelegatedUsd = undelegatedHype * hypePx;

    // Probe HIP-3 builder Perp DEXs in parallel (only if user has any HL activity or always fast <1s!)
    const hip3Dexs: Array<{ dex: string; usdValue: number }> = [];
    if (meta.dexNames.length > 0) {
      const dexResults = await Promise.all(
        meta.dexNames.map(async (dex) => {
          const r = await hlPost<{ marginSummary?: { accountValue?: string } }>(
            { type: "clearinghouseState", user: address, dex },
            3500
          );
          const v = Number(r?.marginSummary?.accountValue || 0);
          return Number.isFinite(v) && v >= 0.05 ? { dex, usdValue: v } : null;
        })
      );
      for (const hit of dexResults) {
        if (hit) hip3Dexs.push(hit);
      }
    }

    const spotUsd = spotBalances.reduce((s, b) => s + b.usdValue, 0);
    const hip3Usd = hip3Dexs.reduce((s, d) => s + d.usdValue, 0);
    const totalUsd =
      perpAccountUsd +
      spotUsd +
      vaultsUsd +
      stakedHypeUsd +
      stakedHypeUndelegatedUsd +
      hip3Usd;

    if (totalUsd < 0.01 && spotBalances.length === 0) return null;

    return {
      perpAccountUsd,
      perpWithdrawableUsd,
      spotBalances,
      vaultsUsd,
      stakedHype,
      stakedHypeUsd,
      stakedHypeUndelegated,
      stakedHypeUndelegatedUsd,
      hip3Dexs,
      totalUsd,
    };
  } catch {
    return null;
  }
}

/**
 * Live token price oracle with 60s in-memory cache across all 7 ecosystems.
 * Includes CoinGecko + 1Click + Jupiter v3 + DexScreener liquidity-guarded fallback
 * so real Solana SPL tokens / LSTs are NEVER mispriced at $0 and misclassified as burnable dust.
 */

export const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

export const ME_MINT = "MEFNBXixkEbait3xn9bkm8WsJzXtVsaJEn4c8Sam21u";

interface PriceCache {
  prices: Record<string, number>;
  updatedAt: number;
  liveSol: boolean;
}

const FALLBACK_PRICES: Record<string, number> = {
  ethereum: 1400,
  "wrapped-steth": 1650,
  binancecoin: 430,
  "polygon-ecosystem-token": 0.2,
  "avalanche-2": 15,
  mantle: 0.65,
  xdai: 1.0,
  "usd-coin": 1.0,
  tether: 1.0,
  dai: 1.0,
  arbitrum: 0.35,
  optimism: 0.7,
  zksync: 0.06,
  solana: 55,
  "jupiter-exchange-solana": 0.2,
  starknet: 0.045,
  hyperliquid: 18,
  okb: 45,
  coredaoorg: 0.4,
  celo: 0.3,
  bitcoin: 45000,
  sui: 1.5,
  aptos: 3.0,
  cosmos: 2.0,
  celestia: 1.5,
  osmosis: 0.25,
  "injective-protocol": 8.0,
  "sei-network": 0.15,
  "neutron-3": 0.15,
  bonk: 0.0000018,
  "magic-eden": 0.03,
  "pyth-network": 0.12,
  wormhole: 0.08,
  "ekubo-protocol": 0.3,
  lords: 0.05,
  nostra: 0.03,
  zetachain: 0.25,
  raydium: 1.5,
  "drift-protocol": 0.45,
  "berachain-bera": 2.0,
  "g-token": 0.015,
};

let cache: PriceCache | null = null;
let pending: Promise<Record<string, number>> | undefined;
export const hasLiveSolPrice = () => !!cache?.liveSol && Date.now() - cache.updatedAt < CACHE_TTL_MS;
const CACHE_TTL_MS = 60_000;

export async function getCorePrices(): Promise<Record<string, number>> {
  if (cache && Date.now() - cache.updatedAt < CACHE_TTL_MS) {
    return cache.prices;
  }

  // All wallets in a batch share one refresh, including simultaneous cold starts.
  pending ??= refreshPrices().finally(() => {
    pending = undefined;
  });
  return pending;
}

async function refreshPrices() {
  let liveSol = false;
  const merged = { ...FALLBACK_PRICES };
  const ids = Object.keys(FALLBACK_PRICES).join(",");

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd`,
      { signal: controller.signal, cache: "no-store" },
    );
    clearTimeout(timer);

    if (res.ok) {
      const json = (await res.json()) as Record<string, { usd?: number }>;
      for (const [id, data] of Object.entries(json)) {
        if (typeof data?.usd === "number" && data.usd > 0) {
          merged[id] = data.usd;
          if (id === "solana") liveSol = true;
        }
      }
    }
  } catch {
    // ignore transient CoinGecko rate limits
  }

  // Secondary zero-rate-limit spot feed via 1Click + Jupiter Price API
  await Promise.all([
    (async () => {
      try {
        const res = await fetch("https://1click.chaindefuser.com/v0/tokens", {
          signal: AbortSignal.timeout(4500),
          cache: "no-store",
        });
        if (!res.ok) return;
        const tokens = (await res.json()) as Array<{
          symbol?: string;
          blockchain?: string;
          price?: number;
        }>;
        const map: Array<[string, string, string]> = [
          ["ETH", "eth", "ethereum"],
          ["SOL", "sol", "solana"],
          ["STRK", "starknet", "starknet"],
          ["BTC", "btc", "bitcoin"],
          ["SUI", "sui", "sui"],
          ["APT", "aptos", "aptos"],
          ["BNB", "bsc", "binancecoin"],
          ["POL", "pol", "polygon-ecosystem-token"],
          ["AVAX", "avax", "avalanche-2"],
          ["ARB", "arb", "arbitrum"],
          ["OP", "op", "optimism"],
        ];
        for (const [sym, chain, cgId] of map) {
          const hit = tokens.find(
            (t) =>
              (t.symbol || "").toUpperCase() === sym &&
              (t.blockchain || "").toLowerCase().includes(chain) &&
              typeof t.price === "number" &&
              t.price > 0,
          );
          if (hit?.price) {
            merged[cgId] = hit.price;
            if (cgId === "solana") liveSol = true;
          }
        }
      } catch {
        // ignore
      }
    })(),
    (async () => {
      try {
        const jupIds = [
          "So11111111111111111111111111111111111111112",
          "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
          BONK_MINT,
          ME_MINT,
          "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
          "DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7",
        ];
        const res = await fetch(`https://lite-api.jup.ag/price/v3?ids=${jupIds.join(",")}`, {
          signal: AbortSignal.timeout(4500),
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = (await res.json()) as Record<string, { usdPrice?: number }>;
        const livePrice = Number(json[jupIds[0]]?.usdPrice);
        if (Number.isFinite(livePrice) && livePrice > 0) {
          merged.solana = livePrice;
          liveSol = true;
        }
        if (json[jupIds[1]]?.usdPrice)
          merged["jupiter-exchange-solana"] = Number(json[jupIds[1]].usdPrice);
        if (json[jupIds[2]]?.usdPrice) merged.bonk = Number(json[jupIds[2]].usdPrice);
        if (json[jupIds[3]]?.usdPrice) merged["magic-eden"] = Number(json[jupIds[3]].usdPrice);
        if (json[jupIds[4]]?.usdPrice) merged.raydium = Number(json[jupIds[4]].usdPrice);
        if (json[jupIds[5]]?.usdPrice) merged["drift-protocol"] = Number(json[jupIds[5]].usdPrice);
      } catch {
        // ignore
      }
    })(),
  ]);

  cache = { prices: merged, liveSol, updatedAt: Date.now() };
  return merged;
}

export async function getSolanaMintPrices(
  mints: string[],
): Promise<Record<string, { price: number; symbol?: string; live?: boolean }>> {
  const result: Record<string, { price: number; symbol?: string; live?: boolean }> = {};
  const unique = Array.from(new Set(mints.filter(Boolean))).slice(0, 500);
  if (unique.length === 0) return result;

  const known: Record<
    string,
    { symbol: string; cgId?: string; fixedUsd?: number; solMultiplier?: number }
  > = {
    So11111111111111111111111111111111111111112: { symbol: "wSOL", cgId: "solana" },
    EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: "USDC", fixedUsd: 1.0 },
    Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: "USDT", fixedUsd: 1.0 },
    JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: "JUP", cgId: "jupiter-exchange-solana" },
    [BONK_MINT]: { symbol: "BONK", cgId: "bonk" },
    [ME_MINT]: { symbol: "ME", cgId: "magic-eden" },
    HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: { symbol: "PYTH", cgId: "pyth-network" },
    "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": { symbol: "RAY", cgId: "raydium" },
    DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7: { symbol: "DRIFT", cgId: "drift-protocol" },
    "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4": { symbol: "JLP", fixedUsd: 3.0 },
    mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: { symbol: "mSOL", solMultiplier: 1.25 },
    J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: { symbol: "JitoSOL", solMultiplier: 1.2 },
    bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1: { symbol: "bSOL", solMultiplier: 1.18 },
    BNso1VUJnh4zcfpZa6986Ea66P6TCp59hvtNJ8b1X85: { symbol: "BNSOL", solMultiplier: 1.05 },
    jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v: { symbol: "jupSOL", solMultiplier: 1.12 },
    "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm": { symbol: "INF", solMultiplier: 1.25 },
    FRAGSEthVFL7fdqM8hxfxkfCZzUvmg21cqPJVvC1qdbo: { symbol: "fragSOL", solMultiplier: 1.05 },
    WFRGSWjaz8tbAxsJitmbfRuFV2mSNwy7BMWcCwaA28U: { symbol: "wfragSOL", solMultiplier: 1.05 },
    WFRGB49tP8CdKubqCdt5Spo2BdGS4BpgoinNER5TYUm: { symbol: "wfragBTC", cgId: "bitcoin" },
  };

  const core = await getCorePrices();
  const solBase = core.solana || 55;
  for (const m of unique) {
    const k = known[m];
    if (k) {
      const fallbackPx =
        k.fixedUsd ?? (k.cgId ? core[k.cgId] || 0 : k.solMultiplier ? solBase * k.solMultiplier : 0);
      result[m] = { price: fallbackPx, symbol: k.symbol };
    }
  }

  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 50) {
    chunks.push(unique.slice(i, i + 50));
  }

  // Primary: Jupiter Price v3 (with liquidity sanity check against illiquid spoof tokens)
  let idx = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, chunks.length) }, async () => {
      while (idx < chunks.length) {
        const chunk = chunks[idx++];
        try {
          const res = await fetch(`https://lite-api.jup.ag/price/v3?ids=${chunk.join(",")}`, {
            signal: AbortSignal.timeout(5000),
            cache: "no-store",
          });
          if (res.ok) {
            const json = (await res.json()) as Record<
              string,
              { usdPrice?: number; price?: string | number; liquidity?: number }
            >;
            for (const [mint, info] of Object.entries(json || {})) {
              const p = Number(info?.usdPrice ?? info?.price ?? 0);
              const liq = Number(info?.liquidity ?? 0);
              if (
                Number.isFinite(p) &&
                p > 0 &&
                (liq >= 500 || Boolean(known[mint]) || info?.liquidity === undefined)
              ) {
                result[mint] = { price: p, symbol: result[mint]?.symbol, live: true };
              }
            }
          }
        } catch {
          // ignore transient chunk error
        }
      }
    }),
  );

  // Secondary fallback & symbol enrichment via DexScreener:
  // 1) Prices mints Jupiter v3 missed (only pools with liquidity >= $500)
  // 2) Enriches readable ticker symbols for priced tokens missing a symbol
  const missingPriceOrSymbol = unique
    .filter((m) => !result[m] || result[m].price <= 0 || !result[m].symbol)
    .slice(0, 90);

  if (missingPriceOrSymbol.length > 0) {
    const dexChunks: string[][] = [];
    for (let i = 0; i < missingPriceOrSymbol.length; i += 30) {
      dexChunks.push(missingPriceOrSymbol.slice(i, i + 30));
    }
    await Promise.all(
      dexChunks.map(async (chunk) => {
        try {
          const res = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${chunk.join(",")}`, {
            signal: AbortSignal.timeout(4000),
            cache: "no-store",
          });
          if (!res.ok) return;
          const pairs = (await res.json()) as Array<{
            baseToken?: { address?: string; symbol?: string };
            priceUsd?: string | number;
            liquidity?: { usd?: number };
          }>;
          const bestByMint = new Map<string, { price: number; sym?: string; liq: number }>();
          for (const pair of Array.isArray(pairs) ? pairs : []) {
            const m = pair?.baseToken?.address;
            if (!m) continue;
            const sym = (pair?.baseToken?.symbol || "")
              .replace(/[^\x20-\x7E]/g, "")
              .trim()
              .slice(0, 16);
            const px = Number(pair?.priceUsd || 0);
            const liq = Number(pair?.liquidity?.usd || 0);
            const prev = bestByMint.get(m);
            if (!prev || liq > prev.liq) {
              bestByMint.set(m, { price: px, sym: sym || prev?.sym, liq });
            }
          }
          for (const [m, info] of bestByMint.entries()) {
            const cur = result[m];
            const sym = cur?.symbol || info.sym;
            if (!cur?.live && info.price > 0 && Number.isFinite(info.price) && info.liq >= 500) {
              result[m] = { price: info.price, symbol: sym, live: true };
            } else if (cur && !cur.symbol && sym) {
              result[m] = { ...cur, symbol: sym };
            }
          }
        } catch {
          // ignore DexScreener hiccup
        }
      }),
    );
  }

  return result;
}

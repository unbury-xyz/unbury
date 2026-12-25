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
  ethereum: 1560,
  "wrapped-steth": 1950,
  binancecoin: 460,
  "polygon-ecosystem-token": 0.06,
  "avalanche-2": 6.0,
  mantle: 0.2,
  xdai: 1.0,
  "usd-coin": 1.0,
  tether: 1.0,
  dai: 1.0,
  arbitrum: 0.11,
  optimism: 0.065,
  zksync: 0.006,
  solana: 61,
  "jupiter-exchange-solana": 0.2,
  starknet: 0.065,
  hyperliquid: 70,
  okb: 83,
  coredaoorg: 0.006,
  celo: 0.05,
  bitcoin: 49200,
  "fractal-bitcoin": 0.125,
  sui: 0.58,
  aptos: 0.35,
  cosmos: 0.96,
  celestia: 0.24,
  osmosis: 0.022,
  "injective-protocol": 5.2,
  "sei-network": 0.03,
  "neutron-3": 0.03,
  bonk: 0.000002,
  "magic-eden": 0.029,
  "pyth-network": 0.04,
  wormhole: 0.006,
  "ekubo-protocol": 1.15,
  lords: 0.0035,
  nostra: 0.004,
  zetachain: 0.023,
  raydium: 1.28,
  "drift-protocol": 0.006,
  "berachain-bera": 0.07,
  "g-token": 0.0025,
  layer3: 0.001,
  chainlink: 7.9,
  "lido-dao": 0.22,
  "sonic-3": 0.025,
  "worldcoin-wld": 0.26,
  apecoin: 0.05,
  "flare-networks": 0.004,
  "crypto-com-chain": 0.033,
  fantom: 0.02,
  "metis-token": 1.75,
  monad: 0.009,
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
  const allIds = Object.keys(FALLBACK_PRICES);
  const ids = allIds.join(",");
  const llamaIds = allIds.map((id) => `coingecko:${id}`).join(",");

  const cgPrices: Record<string, number> = {};
  const llamaPrices: Record<string, number> = {};
  const jupPrices: Record<string, number> = {};

  // Fetch CoinGecko + DefiLlama (zero rate limit fallback covering all CoinGecko IDs) + Jupiter v3 in parallel
  await Promise.all([
    (async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(
          `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd`,
          { signal: controller.signal, cache: "no-store" },
        );
        clearTimeout(timer);
        if (!res.ok) return;
        const json = (await res.json()) as Record<string, { usd?: number }>;
        for (const [id, data] of Object.entries(json || {})) {
          if (typeof data?.usd === "number" && Number.isFinite(data.usd) && data.usd > 0) {
            cgPrices[id] = data.usd;
          }
        }
      } catch {
        // ignore transient CoinGecko rate limits
      }
    })(),
    (async () => {
      try {
        const res = await fetch(
          `https://coins.llama.fi/prices/current/${encodeURIComponent(llamaIds)}`,
          { signal: AbortSignal.timeout(4500), cache: "no-store" },
        );
        if (!res.ok) return;
        const json = (await res.json()) as {
          coins?: Record<string, { price?: number }>;
        };
        for (const [key, info] of Object.entries(json?.coins || {})) {
          const id = key.startsWith("coingecko:") ? key.slice("coingecko:".length) : key;
          const p = Number(info?.price);
          if (Number.isFinite(p) && p > 0) {
            llamaPrices[id] = p;
          }
        }
      } catch {
        // ignore transient DefiLlama errors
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
        const pairs: Array<[string, string]> = [
          [jupIds[0], "solana"],
          [jupIds[1], "jupiter-exchange-solana"],
          [jupIds[2], "bonk"],
          [jupIds[3], "magic-eden"],
          [jupIds[4], "raydium"],
          [jupIds[5], "drift-protocol"],
        ];
        for (const [mint, cgId] of pairs) {
          const px = Number(json[mint]?.usdPrice);
          if (Number.isFinite(px) && px > 0) jupPrices[cgId] = px;
        }
      } catch {
        // ignore
      }
    })(),
  ]);

  // Layer live feeds: DefiLlama baseline -> CoinGecko -> Jupiter spot for Solana tokens
  for (const [id, px] of Object.entries(llamaPrices)) {
    merged[id] = px;
    if (id === "solana") liveSol = true;
  }
  for (const [id, px] of Object.entries(cgPrices)) {
    merged[id] = px;
    if (id === "solana") liveSol = true;
  }
  for (const [id, px] of Object.entries(jupPrices)) {
    merged[id] = px;
    if (id === "solana") liveSol = true;
  }

  cache = { prices: merged, liveSol, updatedAt: Date.now() };
  return merged;
}

export async function getSolanaMintPrices(
  mints: string[],
): Promise<Record<string, { price: number; symbol?: string; live?: boolean }>> {
  const result: Record<string, { price: number; symbol?: string; live?: boolean }> = {};
  const unique = Array.from(new Set(mints.filter(Boolean))).slice(0, 1200);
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
  const solBase = core.solana || 61;
  for (const m of unique) {
    const k = known[m];
    if (k) {
      const fallbackPx =
        k.fixedUsd ?? (k.cgId ? core[k.cgId] || 0 : k.solMultiplier ? solBase * k.solMultiplier : 0);
      result[m] = { price: fallbackPx, symbol: k.symbol };
    }
  }

  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 100) {
    chunks.push(unique.slice(i, i + 100));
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

import { ethRpcCallWithFailover, POPULAR_ERC20_BY_CHAIN, rabbyFetch } from "@/config/chains";
import type { NftOfferItem } from "@/lib/types";

const UA_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  accept: "application/json",
};

const MAX_CACHE_ENTRIES = 500;
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, max = MAX_CACHE_ENTRIES) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

// Short-lived bounded in-memory caches (90s) to prevent upstream 429s on repeated scans
const meWalletCache = new Map<string, { ts: number; tokens: MeWalletToken[] }>();
const meCollectionCache = new Map<
  string,
  { ts: number; pools: MeMmmPool[]; floorSol: number }
>();
const rabbyNftCache = new Map<string, { ts: number; cols: RabbyNftCollection[] }>();
const CACHE_TTL_MS = 90_000;

function issue(issues: string[], message: string) {
  if (!issues.includes(message)) issues.push(message);
}

function uint(value: unknown): bigint | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value !== "string" || !/^\d{1,78}$/.test(value)) return null;
  const parsed = BigInt(value);
  return parsed < (1n << 256n) ? parsed : null;
}

async function fetchJsonSafe<T>(
  url: string,
  headers: Record<string, string> = UA_HEADERS,
  timeoutMs = 5000,
  retriesOn429 = 2
): Promise<T | null> {
  for (let attempt = 0; attempt <= retriesOn429; attempt++) {
    try {
      const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 429 && attempt < retriesOn429) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        continue;
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

// ============================================================================
// 1. Solana — Magic Eden MMM pool estimates
// ============================================================================

interface MeWalletToken {
  mintAddress?: string;
  collection?: string;
  collectionName?: string;
  image?: string;
  sellerFeeBasisPoints?: number;
}

interface MeMmmPool {
  poolKey?: string;
  poolAddress?: string;
  address?: string;
  poolType?: string;
  spotPrice?: number | string;
  buysidePaymentAmount?: number | string;
  curveType?: string;
  curveDelta?: number | string;
  lpFeeBp?: number | string;
  buysideCreatorRoyaltyBp?: number | string;
  expiry?: number | string;
}

// Build one price level per funded purchase, in lamports. A pool's later levels
// are never higher than its first, so the top N across pools respect each curve.
function magicEdenDepth(
  pools: MeMmmPool[],
  owned: number,
  floorSol: number,
  royaltyBp: bigint | null,
  issues: string[]
) {
  const levels: bigint[] = [];
  const seen = new Set<string>();
  const now = BigInt(Math.floor(Date.now() / 1000) + 60);
  for (const p of pools) {
    if (p?.poolType !== "buy_sided" && p?.poolType !== "two_sided") continue;
    const spot = uint(p.spotPrice);
    const liquidity = uint(p.buysidePaymentAmount);
    const lpFee = uint(p.lpFeeBp);
    const expiry = uint(p.expiry);
    const royaltyShare = uint(p.buysideCreatorRoyaltyBp ?? 0);
    if (!spot || liquidity === null || liquidity >= (1n << 64n) || lpFee === null || expiry === null ||
        royaltyShare === null || royaltyShare > 10_000n || (royaltyShare > 0n && royaltyBp === null)) {
      issue(issues, "Magic Eden pool data incomplete.");
      continue;
    }
    // The pool requests a share of the NFT metadata royalty. Round costs up.
    const royalty = ((royaltyBp ?? 0n) * royaltyShare + 9_999n) / 10_000n;
    const fee = 200n + lpFee + royalty;
    if ((expiry !== 0n && expiry <= now) || liquidity < spot || fee >= 10_000n) continue;
    if (floorSol > 0 && Number(spot) / 1e9 > floorSol * 1.25) continue;

    const delta = uint(p.curveDelta);
    const curve = String(p.curveType || "").toLowerCase();
    const id = p.poolKey || p.poolAddress || p.address ||
      [p.poolType, spot, liquidity, fee, expiry, curve, delta].join(":");
    if (seen.has(id)) continue;
    seen.add(id);
    let price = spot;
    let remaining = liquidity;
    for (let n = 0; n < owned && price > 0n && remaining >= price; n++) {
      const net = (price * (10_000n - fee)) / 10_000n;
      if (!net) break;
      levels.push(net);
      remaining -= price;
      if (delta === 0n) continue;
      if (delta !== null && curve === "linear") price -= delta;
      else if (delta !== null && curve === "exponential") price = (price * 10_000n) / (10_000n + delta);
      else {
        // An unrecognised curve only supplies a price for the current quote.
        if (n + 1 < owned && remaining >= price) issue(issues, "Magic Eden pool depth unavailable.");
        break;
      }
    }
  }
  const fills = levels.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0)).slice(0, owned);
  return {
    sellableCount: fills.length,
    totalSol: Number(fills.reduce((sum, value) => sum + value, 0n)) / 1e9,
  };
}

export async function scanSolanaNftLiveOffers(
  address: string,
  solPriceUsd: number,
  issues: string[] = []
): Promise<NftOfferItem[]> {
  if (!Number.isFinite(solPriceUsd) || solPriceUsd <= 0) {
    issue(issues, "Magic Eden SOL price unavailable.");
    return [];
  }
  const nowMs = Date.now();
  let tokens: MeWalletToken[] | null = null;
  const cachedWallet = meWalletCache.get(address);
  if (cachedWallet && nowMs - cachedWallet.ts < CACHE_TTL_MS) {
    tokens = cachedWallet.tokens;
  } else {
    // Try full 100-item page first; if Magic Eden upstream throws 500 on large wallets,
    // gracefully fall back to smaller limit=20 pages which succeed reliably in ~400ms!
    const full = await fetchJsonSafe<MeWalletToken[]>(
      `https://api-mainnet.magiceden.dev/v2/wallets/${encodeURIComponent(address)}/tokens?offset=0&limit=100`,
      UA_HEADERS,
      3600,
      1
    );
    let complete = true;
    if (Array.isArray(full)) {
      tokens = full;
      if (full.length >= 100) {
        const page2 = await fetchJsonSafe<MeWalletToken[]>(
          `https://api-mainnet.magiceden.dev/v2/wallets/${encodeURIComponent(address)}/tokens?offset=100&limit=100`,
          UA_HEADERS,
          3200,
          0
        );
        if (Array.isArray(page2)) {
          tokens = [...full, ...page2];
          if (page2.length >= 100) complete = false;
        } else complete = false;
      }
    } else {
      const pages = await Promise.all(
        [0, 20, 40].map((off) =>
          fetchJsonSafe<MeWalletToken[]>(
            `https://api-mainnet.magiceden.dev/v2/wallets/${encodeURIComponent(address)}/tokens?offset=${off}&limit=20`,
            UA_HEADERS,
            3200,
            0
          )
        )
      );
      tokens = pages.flatMap((p) => (Array.isArray(p) ? p : []));
      complete = pages.every(Array.isArray) && (pages[2]?.length ?? 0) < 20;
    }
    if (!complete) issue(issues, "Magic Eden NFT list incomplete or truncated.");
    else if (tokens.length > 0) {
      setBoundedCache(meWalletCache, address, { ts: nowMs, tokens });
    }
  }
  if (!Array.isArray(tokens) || tokens.length === 0) return [];

  const colMap = new Map<
    string,
    { symbol: string; name: string; count: number; royaltyBp: bigint | null; imageUrl?: string }
  >();
  const mints = new Set<string>();
  for (const tok of tokens) {
    if (typeof tok?.collection !== "string" || !tok.collection) continue;
    if (typeof tok.mintAddress !== "string" || !tok.mintAddress) {
      issue(issues, "Magic Eden NFT identifiers missing.");
      continue;
    }
    if (mints.has(tok.mintAddress)) continue;
    mints.add(tok.mintAddress);
    const cur = colMap.get(tok.collection) || {
      symbol: tok.collection,
      name: tok.collectionName || tok.collection,
      count: 0,
      royaltyBp: 0n,
      imageUrl: undefined,
    };
    cur.count++;
    // Use the highest metadata royalty for a collection-wide estimate.
    const royalty = uint(tok.sellerFeeBasisPoints);
    if (royalty === null || royalty > 10_000n) cur.royaltyBp = null;
    else if (cur.royaltyBp !== null && cur.royaltyBp < royalty) cur.royaltyBp = royalty;
    if (!cur.imageUrl && tok.image && /^https?:\/\//i.test(tok.image)) {
      cur.imageUrl = tok.image;
    }
    colMap.set(tok.collection, cur);
  }

  if (colMap.size > 14) issue(issues, "Magic Eden limited to 14 collections.");
  const collections = Array.from(colMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 14);

  const offers: NftOfferItem[] = [];
  const CONCURRENCY = 3;

  for (let i = 0; i < collections.length; i += CONCURRENCY) {
    if (i > 0) await new Promise((r) => setTimeout(r, 120));
    const slice = collections.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(
      slice.map(async (col) => {
        const cached = meCollectionCache.get(col.symbol);
        let poolsList: MeMmmPool[];
        let floorSol: number;

        if (cached && nowMs - cached.ts < CACHE_TTL_MS) {
          poolsList = cached.pools;
          floorSol = cached.floorSol;
        } else {
          const [poolsRes, stats] = await Promise.all([
            fetchJsonSafe<{ results?: MeMmmPool[] }>(
              `https://api-mainnet.magiceden.dev/v2/mmm/pools?collectionSymbol=${encodeURIComponent(col.symbol)}&showInvalid=false&limit=15`,
              UA_HEADERS,
              4500
            ),
            fetchJsonSafe<{ floorPrice?: number }>(
              `https://api-mainnet.magiceden.dev/v2/collections/${encodeURIComponent(col.symbol)}/stats`,
              UA_HEADERS,
              4500
            ),
          ]);
          if (!Array.isArray(poolsRes?.results)) {
            issue(issues, "Magic Eden pool list unavailable.");
            return null;
          }
          poolsList = poolsRes.results;
          const floor = uint(stats?.floorPrice);
          if (poolsList.length > 0 && floor === null) {
            issue(issues, "Magic Eden floor check unavailable.");
            return null;
          }
          floorSol = Number(floor || 0n) / 1e9;
          if (poolsList.length < 15) {
            setBoundedCache(meCollectionCache, col.symbol, { ts: nowMs, pools: poolsList, floorSol });
          }
        }

        if (poolsList.length >= 15) issue(issues, "Magic Eden limited to 15 pools per collection.");
        const { sellableCount, totalSol } = magicEdenDepth(
          poolsList, col.count, floorSol, col.royaltyBp, issues
        );
        const totalUsd = totalSol * solPriceUsd;
        if (sellableCount <= 0 || !Number.isFinite(totalUsd) || totalUsd < 0.05) return null;

        return {
          id: `me-sol:${col.symbol}`,
          ecosystem: "solana" as const,
          chainName: "Solana",
          collectionName: col.name,
          marketplace: "Magic Eden" as const,
          ownedCount: col.count,
          sellableCount,
          unitOfferNative: totalSol / sellableCount,
          nativeSymbol: "SOL",
          totalUsd,
          floorNative: floorSol > 0 ? floorSol : undefined,
          isLiveOffer: true,
          imageUrl: col.imageUrl,
          url: `https://magiceden.io/marketplace/${encodeURIComponent(col.symbol)}`,
        } satisfies NftOfferItem;
      })
    );

    for (const hit of settled) {
      if (hit) offers.push(hit);
    }
  }

  offers.sort((a, b) => b.totalUsd - a.totalUsd);
  return offers;
}

// ============================================================================
// 2. EVM — OpenSea collection offers
// ============================================================================

interface RabbyNftCollection {
  id: string;
  chain: string;
  name?: string;
  logo_url?: string | null;
  is_scam?: boolean | null;
  is_suspicious?: boolean | null;
  is_core?: boolean | null;
  is_tradable?: boolean | null;
  credit_score?: number | null;
  floor_price?: number | null;
  nft_list?: Array<{ inner_id?: string; thumbnail_url?: string; content?: string }>;
}

const RABBY_TO_OPENSEA_CHAIN: Record<
  string,
  { osChain: string; chainId: number; name: string; native: string }
> = {
  eth: { osChain: "ethereum", chainId: 1, name: "Ethereum", native: "ETH" },
  base: { osChain: "base", chainId: 8453, name: "Base", native: "ETH" },
  arb: { osChain: "arbitrum", chainId: 42161, name: "Arbitrum", native: "ETH" },
  op: { osChain: "optimism", chainId: 10, name: "Optimism", native: "ETH" },
  matic: { osChain: "matic", chainId: 137, name: "Polygon", native: "POL" },
  avax: { osChain: "avalanche", chainId: 43114, name: "Avalanche", native: "AVAX" },
  blast: { osChain: "blast", chainId: 81457, name: "Blast", native: "ETH" },
  zora: { osChain: "zora", chainId: 7777777, name: "Zora", native: "ETH" },
};

const OPENSEA_CONDUIT_KEY =
  "0x0000007b02230091a7ed01230072f7006a004d60a8d4e71d599b8104250f0000";
const OPENSEA_CONDUIT_ADDR = "0x1E0049783F008A0085193E00003D00cd54003c71";

interface SeaportOfferItem {
  itemType?: number;
  token?: string;
  identifierOrCriteria?: string;
  startAmount?: string;
  endAmount?: string;
}

interface SeaportConsiderationItem extends SeaportOfferItem {
  recipient?: string;
}

interface OpenSeaOffer {
  order_hash?: string;
  protocol_address?: string;
  status?: string;
  remaining_quantity?: number;
  criteria?: {
    traits?: unknown;
    numeric_traits?: unknown;
    encoded_token_ids?: string | null;
  };
  price?: {
    currency?: string;
    decimals?: number;
    value?: string;
  };
  price_per_item?: {
    currency?: string;
    decimals?: number;
    value?: string;
  };
  protocol_data?: {
    parameters?: {
      offerer?: string;
      conduitKey?: string;
      orderType?: number;
      startTime?: string | number;
      endTime?: string | number;
      offer?: SeaportOfferItem[];
      consideration?: SeaportConsiderationItem[];
    };
  };
}

// Payment identity comes from chain and contract, not marketplace ticker data.
// Supplement the direct-RPC registry with currencies used for NFT bids.
const EXTRA_PAYMENTS: typeof POPULAR_ERC20_BY_CHAIN = {
  1: [{ symbol: "DAI", address: "0x6b175474e89094c44da98b954eedeac495271d0f", decimals: 18, coingeckoId: "dai" }],
  10: [{ symbol: "WETH", address: "0x4200000000000000000000000000000000000006", decimals: 18, coingeckoId: "ethereum" }],
  137: [
    { symbol: "WETH", address: "0x7ceb23fd6bc0add59e62ac25578270cff1b9f619", decimals: 18, coingeckoId: "ethereum" },
    { symbol: "WPOL", address: "0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270", decimals: 18, coingeckoId: "polygon-ecosystem-token" },
  ],
};

function fixedAmount(item: SeaportOfferItem) {
  const amount = uint(item.startAmount);
  return item.endAmount === undefined || uint(item.endAmount) === amount ? amount : null;
}

// Only value a fixed-price, collection-wide Seaport order. The ERC-20 offer
// and its fees are for the original quantity, including any previous fills.
function priceSeaportOrder(
  off: OpenSeaOffer, chainId: number, contract: string, prices: Record<string, number>
) {
  const params = off.protocol_data?.parameters;
  const cap = Number(off.remaining_quantity);
  if (!Number.isSafeInteger(cap) || cap < 1 || !Array.isArray(params?.offer) ||
      params.offer.length !== 1 || !Array.isArray(params.consideration)) return null;
  const payment = params.offer[0];
  if (payment?.itemType !== 1 || typeof payment.token !== "string") return null;
  const offerToken = payment.token.toLowerCase();
  const currency = [...(POPULAR_ERC20_BY_CHAIN[chainId] || []), ...(EXTRA_PAYMENTS[chainId] || [])]
    .find((token) => token.address.toLowerCase() === offerToken);
  if (!currency) return null;
  const px = prices[currency.coingeckoId];
  if (!Number.isFinite(px) || px <= 0) return null;
  const gross = fixedAmount(payment);
  if (!gross) return null;

  let units = 0n;
  let fees = 0n;
  for (const item of params.consideration) {
    if (!item || typeof item.token !== "string") return null;
    const amount = fixedAmount(item);
    if (amount === null) return null;
    if (item.itemType === 1 && item.token.toLowerCase() === offerToken) {
      fees += amount;
    } else if ((item.itemType === 4 || item.itemType === 5) &&
        item.token.toLowerCase() === contract && uint(item.identifierOrCriteria) === 0n && !units && amount) {
      units = amount;
    } else return null; // bundles, other collections, specific traits or token IDs
  }
  if (!units || BigInt(cap) > units || fees * 100n > gross * 15n) return null;
  if (units > 1n && params.orderType !== 1 && params.orderType !== 3) return null;
  if (gross % units || params.consideration.some((item) => uint(item.startAmount)! % units)) return null;

  const grossUnit = gross / units;
  const netUnit = (gross - fees) / units;
  // The API can quote either gross or net. A per-item field must match a unit.
  for (const quote of [off.price, off.price_per_item]) {
    if (!quote) continue;
    if (quote.decimals !== undefined && quote.decimals !== currency.decimals) return null;
    if (quote.value === undefined) continue;
    const quoted = uint(quote.value);
    if (quoted !== grossUnit && quoted !== netUnit &&
        (quote === off.price_per_item || (quoted !== gross && quoted !== gross - fees))) return null;
  }

  const unitNative = Number(netUnit) / 10 ** currency.decimals;
  const unitUsd = unitNative * px;
  if (!Number.isFinite(unitUsd * cap) || unitUsd < 0.25) return null;
  return {
    unitUsd, unitNative, sym: currency.symbol, cap, offerToken,
    feePct: Math.round((Number(fees) / Number(gross)) * 1000) / 10,
    grossRaw: grossUnit * BigInt(cap),
  };
}

// null means the RPC could not establish funding, distinct from a confirmed shortfall.
async function verifySeaportOfferFundedOnChain(params: {
  chainId: number;
  tokenAddress: string;
  offerer: string;
  spender: string;
  requiredAmount: bigint;
}): Promise<boolean | null> {
  const { chainId, tokenAddress, offerer, spender, requiredAmount } = params;
  if (![tokenAddress, offerer, spender].every((value) => /^0x[a-fA-F0-9]{40}$/.test(value))) {
    return false;
  }
  const offPad = offerer.toLowerCase().slice(2).padStart(64, "0");
  const spPad = spender.toLowerCase().slice(2).padStart(64, "0");
  try {
    const json = await ethRpcCallWithFailover<Array<{ id?: number; result?: string }>>(
      chainId,
      [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: tokenAddress, data: `0x70a08231${offPad}` }, "latest"],
        },
        {
          jsonrpc: "2.0",
          id: 2,
          method: "eth_call",
          params: [{ to: tokenAddress, data: `0xdd62ed3e${offPad}${spPad}` }, "latest"],
        },
      ],
      3200
    );
    if (!Array.isArray(json)) return null;
    const balHex = json.find((x) => x.id === 1)?.result;
    const allowHex = json.find((x) => x.id === 2)?.result;
    const word = /^0x[0-9a-f]{64}$/i;
    if (!balHex || !allowHex || !word.test(balHex) || !word.test(allowHex)) return null;
    return BigInt(balHex) >= requiredAmount && BigInt(allowHex) >= requiredAmount;
  } catch {
    return null;
  }
}

interface OpenSeaAccountNft {
  identifier?: string;
  collection?: string;
  contract?: string;
  name?: string;
  image_url?: string;
  is_disabled?: boolean;
  is_nsfw?: boolean;
}

/**
 * Scans verified non-spam EVM NFTs (credit_score >= 30) and checks LIVE OpenSea v2
 * Collection Offers when an OpenSea API key (server or BYOK) is configured.
 * Falls back to OpenSea `/api/v2/chain/{chain}/account/{addr}/nfts` if Rabby `collection_list`
 * returns 429 or 400 (`invalid user nft result`) and an OpenSea API key is configured.
 */
export async function scanEvmNftLiveOffers(
  address: string,
  prices: Record<string, number>,
  openseaApiKey?: string | null,
  issues: string[] = []
): Promise<NftOfferItem[]> {
  const addr = address.toLowerCase();
  const nowMs = Date.now();
  const osKey = (openseaApiKey || "").trim();
  const osHeaders = osKey ? { ...UA_HEADERS, "x-api-key": osKey } : null;

  // Query Ethereum mainnet first (highest value NFTs), then top L2s + Blast/Zora/Avax using shared Rabby pacer
  const nftBatches = [["eth"], ["base", "arb"], ["op", "matic"], ["blast", "zora", "avax"]];
  const cols: RabbyNftCollection[] = [];
  const failedChains: string[] = [];

  for (const slice of nftBatches) {
    const settled = await Promise.all(
      slice.map(async (chain) => {
        const cacheKey = `${addr}:${chain}`;
        const hit = rabbyNftCache.get(cacheKey);
        if (hit && nowMs - hit.ts < CACHE_TTL_MS) return { chain, cols: hit.cols };
        const list = await rabbyFetch<RabbyNftCollection[]>(
          `https://api.rabby.io/v1/user/collection_list?id=${encodeURIComponent(addr)}&chain_id=${chain}&is_all=false`,
          6000,
          2
        );
        if (Array.isArray(list)) {
          setBoundedCache(rabbyNftCache, cacheKey, { ts: nowMs, cols: list });
          return { chain, cols: list };
        }
        return { chain, cols: null };
      })
    );
    for (const { chain, cols: list } of settled) {
      if (Array.isArray(list)) cols.push(...list);
      else failedChains.push(chain);
    }
  }

  const ethPrice = prices.ethereum;
  const nativePriceByChain: Record<string, number> = {
    eth: ethPrice,
    base: ethPrice,
    arb: ethPrice,
    op: ethPrice,
    blast: ethPrice,
    zora: ethPrice,
    matic: prices["polygon-ecosystem-token"],
    avax: prices["avalanche-2"],
  };

  interface NftCandidate {
    id: string;
    chain: string;
    name?: string;
    logo_url?: string | null;
    credit_score?: number | null;
    nft_list?: Array<{ inner_id?: string; thumbnail_url?: string; content?: string }>;
    firstTokenId: string;
    count: number;
    floor: number;
    estFloorUsd: number;
    chainMeta: { osChain: string; chainId: number; name: string; native: string };
    preResolvedSlug?: string;
    fromOpenSeaFallback?: boolean;
  }

  const unique = new Map<string, { collection: RabbyNftCollection; ids: Set<string> }>();
  for (const c of cols) {
    if (!c?.id || !/^0x[0-9a-f]{40}$/i.test(c.id) || !RABBY_TO_OPENSEA_CHAIN[c.chain]) continue;
    if (c.is_scam || c.is_suspicious || c.is_tradable === false) continue;
    const floor = Number(c.floor_price);
    const px = nativePriceByChain[c.chain];
    const unitFloorUsd = Number.isFinite(px) && px > 0 ? floor * px : NaN;
    // Cap absurd spoof floors in USD ($500k) instead of raw native units so POL >= 100 and CryptoPunks aren't dropped
    if (!(Number(c.credit_score) >= 30 && floor > 0 && !(Number.isFinite(unitFloorUsd) && unitFloorUsd >= 500_000))) {
      continue;
    }
    const key = c.chain + ":" + c.id.toLowerCase();
    const group = unique.get(key) || { collection: c, ids: new Set<string>() };
    for (const token of Array.isArray(c.nft_list) ? c.nft_list : []) {
      const id = uint(token?.inner_id);
      if (id !== null) group.ids.add(id.toString());
    }
    if (!group.ids.size) {
      issue(issues, "Rabby NFT identifiers missing.");
      continue;
    }
    unique.set(key, group);
  }

  const candidates: NftCandidate[] = [...unique.values()]
    .map(({ collection: c, ids }) => {
      const count = ids.size;
      const floor = Number(c.floor_price || 0);
      const px = nativePriceByChain[c.chain];
      if (!Number.isFinite(px) || px <= 0) issue(issues, "NFT reference price unavailable.");
      return {
        ...c,
        firstTokenId: [...ids][0],
        count,
        floor,
        estFloorUsd: floor * count * px,
        chainMeta: RABBY_TO_OPENSEA_CHAIN[c.chain],
      };
    })
    .filter((c) => Number.isFinite(c.estFloorUsd) && c.estFloorUsd >= 1.0);

  // Graceful fallback to OpenSea /account/{addr}/nfts for chains where Rabby failed (429 / 400 invalid user nft result)
  if (failedChains.length > 0) {
    if (osHeaders) {
      await Promise.all(
        failedChains.map(async (chain) => {
          const meta = RABBY_TO_OPENSEA_CHAIN[chain];
          if (!meta) return;
          const osRes = await fetchJsonSafe<{ nfts?: OpenSeaAccountNft[] }>(
            `https://api.opensea.io/api/v2/chain/${meta.osChain}/account/${encodeURIComponent(addr)}/nfts?limit=50`,
            osHeaders,
            4500,
            1
          );
          if (!Array.isArray(osRes?.nfts)) {
            issue(issues, "Rabby NFT collections unavailable on " + chain + ".");
            return;
          }
          const byContract = new Map<
            string,
            { slug: string; name?: string; image?: string; ids: Set<string> }
          >();
          for (const nft of osRes.nfts) {
            if (nft.is_disabled || nft.is_nsfw) continue;
            if (!nft.contract || !/^0x[0-9a-f]{40}$/i.test(nft.contract) || !nft.collection) continue;
            const id = uint(nft.identifier);
            if (id === null) continue;
            const cLower = nft.contract.toLowerCase();
            const g = byContract.get(cLower) || {
              slug: nft.collection,
              name: nft.name,
              image: nft.image_url,
              ids: new Set<string>(),
            };
            g.ids.add(id.toString());
            if (!g.image && nft.image_url) g.image = nft.image_url;
            byContract.set(cLower, g);
          }
          for (const [contract, g] of byContract.entries()) {
            const key = `${chain}:${contract}`;
            if (unique.has(key)) continue;
            candidates.push({
              id: contract,
              chain,
              name: g.name || g.slug,
              logo_url: g.image,
              firstTokenId: [...g.ids][0],
              count: g.ids.size,
              floor: 0,
              estFloorUsd: 0,
              chainMeta: meta,
              preResolvedSlug: g.slug,
              fromOpenSeaFallback: true,
            });
          }
        })
      );
    } else {
      for (const chain of failedChains) {
        issue(issues, "Rabby NFT collections unavailable on " + chain + ".");
      }
    }
  }

  candidates.sort((a, b) => b.estFloorUsd - a.estFloorUsd);
  if (candidates.length === 0) return [];

  const nowSec = Math.floor(Date.now() / 1000);

  if (osHeaders) {
    if (candidates.length > 10) issue(issues, "OpenSea limited to 10 collections.");
    const results = await Promise.all(
      candidates.slice(0, 10).map(async (c) => {
        let slug = c.preResolvedSlug;
        let contractName: string | undefined;
        if (!slug) {
          const contractInfo = await fetchJsonSafe<{ collection?: string; name?: string }>(
            `https://api.opensea.io/api/v2/chain/${c.chainMeta.osChain}/contract/${c.id}`,
            osHeaders,
            4200
          );
          slug = contractInfo?.collection;
          contractName = contractInfo?.name;
        }
        if (!slug) {
          issue(issues, "OpenSea collection lookup unavailable.");
          return null;
        }

        const [offersData, fallbackStats] = await Promise.all([
          fetchJsonSafe<{ offers?: OpenSeaOffer[]; next?: string }>(
            `https://api.opensea.io/api/v2/offers/collection/${encodeURIComponent(slug)}`,
            osHeaders,
            4500
          ),
          c.fromOpenSeaFallback
            ? fetchJsonSafe<{ total?: { floor_price?: number } }>(
                `https://api.opensea.io/api/v2/collections/${encodeURIComponent(slug)}/stats`,
                osHeaders,
                3200,
                0
              )
            : Promise.resolve(null),
        ]);

        if (!Array.isArray(offersData?.offers)) {
          issue(issues, "OpenSea collection bids unavailable.");
          return null;
        }
        if (offersData.next) issue(issues, "OpenSea bid list truncated.");
        const firstTokenId = c.firstTokenId;
        const effectiveFloor =
          c.floor > 0 ? c.floor : Number(fallbackStats?.total?.floor_price || 0);
        const chainNativePx = nativePriceByChain[c.chain] || 0;
        const effectiveUnitFloorUsd =
          c.estFloorUsd > 0
            ? c.estFloorUsd / c.count
            : effectiveFloor > 0 && chainNativePx > 0
              ? effectiveFloor * chainNativePx
              : 0;

        type CandidateBid = NonNullable<ReturnType<typeof priceSeaportOrder>> & {
          offerer: string;
          spender: string;
          orderHash: string;
          protocolAddress: string;
        };
        const seenOrders = new Set<string>();
        const parsedBids: CandidateBid[] = [];
        for (const off of offersData.offers) {
          if (off?.status !== "ACTIVE") continue;
          if (!off.order_hash || !/^0x[0-9a-f]{64}$/i.test(off.order_hash) ||
              !off.protocol_address || !/^0x[0-9a-f]{40}$/i.test(off.protocol_address)) continue;
          const orderHash = off.order_hash.toLowerCase();
          if (seenOrders.has(orderHash)) continue;
          const params = off.protocol_data?.parameters;
          const start = Number(params?.startTime ?? 0);
          const end = Number(params?.endTime);
          if (!params || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
              start > nowSec || end <= nowSec + 120) continue;
          const criteria = off.criteria;
          if (criteria?.encoded_token_ids && criteria.encoded_token_ids !== "*") continue;
          if ([criteria?.traits, criteria?.numeric_traits].some((v) =>
            Array.isArray(v) ? v.length > 0 : !!v)) continue;

          const price = priceSeaportOrder(off, c.chainMeta.chainId, c.id.toLowerCase(), prices);
          if (!price) continue;
          if (effectiveUnitFloorUsd > 0 && price.unitUsd > effectiveUnitFloorUsd * 1.5) continue;
          if (effectiveUnitFloorUsd <= 0 && price.unitUsd >= 500_000) continue;
          if (typeof params.conduitKey !== "string" || typeof params.offerer !== "string") continue;
          const conduitKey = params.conduitKey.toLowerCase();
          const spender = conduitKey === OPENSEA_CONDUIT_KEY ? OPENSEA_CONDUIT_ADDR
            : /^0x0{64}$/.test(conduitKey) ? off.protocol_address : null;
          if (!spender || params.offerer.toLowerCase() === addr) continue;
          seenOrders.add(orderHash);
          parsedBids.push({
            ...price, offerer: params.offerer, spender,
            orderHash,
            protocolAddress: off.protocol_address,
          });
        }

        // Check the best candidates against both balance and allowance.
        parsedBids.sort((a, b) => b.unitUsd - a.unitUsd);
        let verifiedBest: CandidateBid | null = null;
        for (const bid of parsedBids.slice(0, 3)) {
          const funded = await verifySeaportOfferFundedOnChain({
            chainId: c.chainMeta.chainId,
            tokenAddress: bid.offerToken,
            offerer: bid.offerer,
            spender: bid.spender,
            requiredAmount: bid.grossRaw,
          });
          if (funded === null) issue(issues, "OpenSea buyer funding check unavailable.");
          if (funded) {
            verifiedBest = bid;
            break;
          }
        }

        if (!verifiedBest) {
          if (parsedBids.length > 3) issue(issues, "OpenSea funding checks limited to three bids per collection.");
          return null;
        }

        const sellableCount = Math.min(c.count, verifiedBest.cap);
        const rabbyImg =
          c.logo_url ||
          c.nft_list?.find((n) => n.thumbnail_url || n.content)?.thumbnail_url ||
          c.nft_list?.find((n) => n.content && /^https?:\/\//i.test(n.content))?.content ||
          undefined;
        let finalImg = rabbyImg && /^https?:\/\//i.test(rabbyImg) ? rabbyImg : undefined;
        if (!finalImg) {
          const colMeta = await fetchJsonSafe<{ image_url?: string }>(
            `https://api.opensea.io/api/v2/collections/${encodeURIComponent(slug)}`,
            osHeaders,
            2600,
            0
          );
          if (colMeta?.image_url && /^https?:\/\//i.test(colMeta.image_url)) {
            finalImg = colMeta.image_url;
          }
        }
        return {
          id: `os:${c.chain}:${c.id}`,
          ecosystem: "evm" as const,
          chainName: c.chainMeta.name,
          collectionName: c.name || contractName || slug,
          marketplace: "OpenSea" as const,
          ownedCount: c.count,
          sellableCount,
          unitOfferNative: verifiedBest.unitNative,
          nativeSymbol: verifiedBest.sym,
          totalUsd: verifiedBest.unitUsd * sellableCount,
          floorNative: effectiveFloor > 0 ? effectiveFloor : undefined,
          isLiveOffer: true,
          feePercent: verifiedBest.feePct,
          buyerFundedVerified: true,
          chainId: c.chainMeta.chainId,
          osChain: c.chainMeta.osChain,
          contractAddress: c.id,
          tokenId: firstTokenId,
          orderHash: verifiedBest.orderHash,
          protocolAddress: verifiedBest.protocolAddress,
          imageUrl: finalImg,
          url: `https://opensea.io/collection/${encodeURIComponent(slug)}`,
        } satisfies NftOfferItem;
      })
    );

    const live: NftOfferItem[] = results.filter(
      (x): x is NonNullable<typeof x> => x !== null
    );
    live.sort((a, b) => b.totalUsd - a.totalUsd);
    return live;
  }

  // No OpenSea key configured: show reputable verified NFTs (>= $2 floor) as reference links (NOT added to totalFoundUsd!)
  return candidates
    .filter((c) => Number(c.credit_score || 0) >= 100 && c.estFloorUsd >= 2.0)
    .slice(0, 6)
    .map((c) => ({
      id: `ref:${c.chain}:${c.id}`,
      ecosystem: "evm" as const,
      chainName: c.chainMeta.name,
      collectionName: c.name || c.id.slice(0, 10),
      marketplace: "Floor Reference" as const,
      ownedCount: c.count,
      sellableCount: c.count,
      unitOfferNative: c.floor,
      nativeSymbol: c.chainMeta.native,
      totalUsd: c.estFloorUsd,
      floorNative: c.floor,
      isLiveOffer: false,
      imageUrl:
        c.logo_url ||
        c.nft_list?.find((n) => n.thumbnail_url)?.thumbnail_url ||
        undefined,
      url: `https://opensea.io/assets/${c.chainMeta.osChain}/${c.id}`,
    }));
}

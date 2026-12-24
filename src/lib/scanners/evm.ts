import {
  EVM_CHAINS,
  POPULAR_ERC20_BY_CHAIN,
  resolvePublicEvmRpc,
  type EvmChainConfig,
} from "@/config/chains";
import { getCorePrices } from "@/lib/prices";
import { consumeDailyGlobalCctpBudget } from "@/lib/rate-limit";
import { scanEvmAirdrops } from "@/lib/scanners/airdrops-evm";
import { runEvmActivityArchaeology } from "@/lib/scanners/archaeology";
import { scanEvmHiddenPositions, scanEvmStuckNonces } from "@/lib/scanners/evm-hidden";
import { scanHyperliquidForEvm } from "@/lib/scanners/hyperliquid";
import { scanEvmNftLiveOffers } from "@/lib/scanners/nft-offers";
import { scanStuckBridgesAndRewards } from "@/lib/scanners/stuck-bridges";
import type {
  EvmAddressScan,
  EvmHiddenFinding,
  EvmProtocolPosition,
  EvmTokenHolding,
} from "@/lib/types";

interface JsonRpcReq {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params: unknown[];
}

interface JsonRpcRes {
  id: number;
  result?: string;
  error?: { message?: string };
}

interface RabbyChainItem {
  id: string;
  community_id?: number;
  name?: string;
  native_token_id?: string;
  usd_value?: number;
}

interface RabbyTotalBalanceResponse {
  total_usd_value?: number;
  chain_list?: RabbyChainItem[];
}

interface RabbyTokenItem {
  id: string;
  chain: string;
  symbol?: string;
  optimized_symbol?: string;
  decimals?: number;
  amount?: number;
  raw_amount?: string | number;
  raw_amount_hex_str?: string;
  price?: number;
  is_verified?: boolean | null;
  is_core?: boolean | null;
}

interface RabbyWithdrawAction {
  type?: string;
  contract_id?: string;
  func?: string;
  str_params?: unknown[];
  params?: unknown[];
}

interface RabbyProtocolItem {
  id: string;
  chain: string;
  name?: string;
  site_url?: string;
  portfolio_item_list?: Array<{
    name?: string;
    detail?: {
      unlock_at?: number;
      end_at?: number;
    };
    stats?: {
      asset_usd_value?: number;
      debt_usd_value?: number;
      net_usd_value?: number;
    };
    withdraw_actions?: RabbyWithdrawAction[];
  }>;
}

const SAFE_DEFI_WITHDRAW_FN_RE =
  /^(withdraw|exit|redeem|unstake|claim|claimReward|claimRewards|getReward|harvest|removeLiquidity|collect|burn|leave)[a-zA-Z0-9_]*\([^()]{0,220}\)/i;
const EVM_CONTRACT_RE = /^0x[a-fA-F0-9]{40}$/;

const RABBY_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  accept: "application/json",
};

const CHAIN_BY_ID = new Map<number, EvmChainConfig>(EVM_CHAINS.map((c) => [c.id, c]));
const CHAIN_BY_KEY = new Map<string, EvmChainConfig>(EVM_CHAINS.map((c) => [c.key.toLowerCase(), c]));

function findKnownChain(rabbyKey: string, communityId?: number): EvmChainConfig | undefined {
  if (typeof communityId === "number" && CHAIN_BY_ID.has(communityId)) {
    return CHAIN_BY_ID.get(communityId);
  }
  const k = (rabbyKey || "").toLowerCase();
  if (CHAIN_BY_KEY.has(k)) return CHAIN_BY_KEY.get(k);
  const alias: Record<string, string> = {
    arb: "arb",
    base: "base",
    op: "op",
    bsc: "bsc",
    matic: "matic",
    era: "era",
    linea: "linea",
    scrl: "scrl",
    blast: "blast",
    mnt: "mnt",
    avax: "avax",
    xdai: "xdai",
    nova: "nova",
    uni: "uni",
    ink: "ink",
    abs: "abs",
    zora: "zora",
    fraxtal: "fraxtal",
    shape: "shape",
    opbnb: "opbnb",
    manta: "manta",
    hyper: "hyperevm",
    xlayer: "xlayer",
    core: "core",
    celo: "celo",
    taiko: "taiko",
    mode: "mode",
  };
  return alias[k] ? CHAIN_BY_KEY.get(alias[k]) : undefined;
}

async function fetchRabbyJson<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: RABBY_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      if (res.ok) return (await res.json()) as T;
      if ((res.status === 429 || res.status >= 500) && attempt === 0) {
        const after = Number(res.headers.get("retry-after"));
        if (after > 3) return null;
        await new Promise((r) => setTimeout(r, Math.max(1050, after * 1000 || 0) + Math.random() * 180));
        continue;
      }
      return null;
    } catch {
      if (attempt === 0 && url.includes("/user/total_balance")) continue;
      return null;
    }
  }
  return null;
}

// 60-second in-memory cache for Rabby portfolio & DeFi scans so rapid re-scans never hit Rabby 429s!
const rabbyScanCache = new Map<
  string,
  {
    ts: number;
    res: {
      ok: boolean;
      chainsScanned: number;
      holdings: EvmTokenHolding[];
      protocols: EvmProtocolPosition[];
      errors: string[];
    };
  }
>();
const RABBY_CACHE_TTL_MS = 60_000;

export async function scanViaRabbyApi(address: string): Promise<{
  ok: boolean;
  chainsScanned: number;
  holdings: EvmTokenHolding[];
  protocols: EvmProtocolPosition[];
  errors: string[];
}> {
  const addr = address.toLowerCase();
  const cached = rabbyScanCache.get(addr);
  if (cached && Date.now() - cached.ts < RABBY_CACHE_TTL_MS) {
    return cached.res;
  }
  const [totalData, protocolData] = await Promise.all([
    fetchRabbyJson<RabbyTotalBalanceResponse>(
      `https://api.rabby.io/v1/user/total_balance?id=${encodeURIComponent(addr)}`,
      6000,
    ),
    fetchRabbyJson<RabbyProtocolItem[]>(
      `https://api.rabby.io/v1/user/complex_protocol_list?id=${encodeURIComponent(addr)}`,
      6500,
    ),
  ]);

  // The balance and protocol endpoints fail independently. Preserve usable
  // positions even when wallet tokens must be fetched via direct RPC.
  const indexed = Array.isArray(totalData?.chain_list);
  const chains = indexed ? totalData!.chain_list! : [];
  const chainMap = new Map<string, RabbyChainItem>();
  for (const c of chains) {
    if (c?.id) chainMap.set(c.id, c);
  }

  // Fetch detailed token_list for top 14 active chains, AND capture ALL remaining chains #15..#100 from total_balance!
  const allNonZeroChains = chains
    .filter((c) => typeof c.usd_value === "number" && c.usd_value >= 0.05)
    .sort((a, b) => (b.usd_value || 0) - (a.usd_value || 0));

  const detailedChains = allNonZeroChains.slice(0, 14);
  const overflowChains = allNonZeroChains.slice(14);

  const holdings: EvmTokenHolding[] = [];
  const errors: string[] = [];
  const fallbackChains: Array<{ chain: RabbyChainItem; known?: EvmChainConfig }> = [];
  const CONCURRENCY = 3;

  for (let i = 0; i < detailedChains.length; i += CONCURRENCY) {
    const slice = detailedChains.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(
      slice.map(async (c) => {
        const list = await fetchRabbyJson<RabbyTokenItem[]>(
          `https://api.rabby.io/v1/user/token_list?id=${encodeURIComponent(addr)}&chain_id=${encodeURIComponent(c.id)}&is_all=false`,
          4800,
        );
        return { chain: c, tokens: list };
      }),
    );

    for (const { chain: c, tokens } of settled) {
      const known = findKnownChain(c.id, c.community_id);
      const chainId = c.community_id || known?.id || 0;
      const chainName = known?.name || c.name || c.id.toUpperCase();
      const explorerAddr = known
        ? `${known.explorerAddr}${address}`
        : `https://debank.com/profile/${address}`;

      if (!Array.isArray(tokens)) {
        errors.push(`${chainName} token index unavailable. Only fallback balances or estimates shown.`);
        fallbackChains.push({ chain: c, known });
        continue;
      }

      for (const tok of tokens) {
        const amount = Number(tok.amount || 0);
        const price = Number(tok.price || 0);
        const usdValue = amount * price;

        // Filter unpriced dust, phishing spoof tokens, and absurd overflow spam
        if (!Number.isFinite(usdValue) || usdValue < 0.01 || usdValue > 1e11) continue;
        if (tok.is_verified === false && !tok.is_core) continue;

        const rawSym = String(tok.optimized_symbol || tok.symbol || "TOKEN")
          .replace(/[^\x20-\x7E]/g, "")
          .trim()
          .slice(0, 20);
        if (!rawSym) continue;

        const isNative =
          tok.id === c.id || tok.id === c.native_token_id || !String(tok.id || "").startsWith("0x");

        const decimals = typeof tok.decimals === "number" ? tok.decimals : 18;
        let rawBalance = "0";
        // Prefer the lossless hex string over the rounded JSON number.
        if (tok.raw_amount_hex_str && /^0x[0-9a-f]+$/i.test(tok.raw_amount_hex_str)) {
          rawBalance = BigInt(tok.raw_amount_hex_str).toString();
        } else if (
          (typeof tok.raw_amount === "string" && /^\d+$/.test(tok.raw_amount)) ||
          Number.isSafeInteger(tok.raw_amount)
        ) {
          rawBalance = String(tok.raw_amount);
        }

        holdings.push({
          chainId,
          chainKey: known?.key || c.id,
          chainName,
          symbol: rawSym,
          tokenAddress: isNative ? null : tok.id,
          decimals,
          rawBalance,
          balance: amount,
          priceUsd: price,
          usdValue,
          isNative,
          relaySupported: Boolean(known?.relaySupported),
          explorerAddr,
        });
      }
    }
  }

  // Parse ALL DeFi protocol positions (staking, LPs, lending, vaults, farming across 100+ chains)
  // Also extracts exact lock / vesting timestamps (`detail.unlock_at`) so users see Ready vs Locked immediately!
  const protocols: EvmProtocolPosition[] = [];
  const protocolUsdByChain = new Map<string, number>();
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Array.isArray(protocolData)) errors.push("DeFi index unavailable");
  if (Array.isArray(protocolData)) {
    for (const p of protocolData) {
      const items = p.portfolio_item_list || [];
      let netUsd = 0;
      let lockedItemUsd = 0;
      const unlockTimes = new Set<number>();
      const cats = new Set<string>();
      let bestWithdrawAction: EvmProtocolPosition["withdrawAction"] | undefined;
      let bestWithdrawUsd = 0;

      const chainMeta = chainMap.get(p.chain);
      const known = findKnownChain(p.chain, chainMeta?.community_id);
      const cKey = known?.key || p.chain;
      const cName = known?.name || chainMeta?.name || p.chain.toUpperCase();
      const cId = chainMeta?.community_id || known?.id || 0;

      for (const item of items) {
        const v = Number(item?.stats?.net_usd_value ?? item?.stats?.asset_usd_value ?? 0);
        if (Number.isFinite(v)) netUsd += v;
        if (item?.name) cats.add(item.name);
        const unlockAt = Number(item?.detail?.unlock_at || item?.detail?.end_at || 0);
        const itemLocked =
          (unlockAt > nowSec && unlockAt < 2_600_000_000) ||
          (!unlockAt && /\b(locked|vesting)\b/i.test(String(item?.name || "")));
        if (itemLocked && Number.isFinite(v) && v > 0) {
          lockedItemUsd += v;
          if (unlockAt > nowSec) unlockTimes.add(unlockAt);
        } else if (
          cId > 0 &&
          v >= 0.25 &&
          v > bestWithdrawUsd &&
          Array.isArray(item?.withdraw_actions)
        ) {
          const wa = item.withdraw_actions.find(
            (a) =>
              a?.type === "withdraw" &&
              a.contract_id &&
              EVM_CONTRACT_RE.test(a.contract_id) &&
              a.func &&
              SAFE_DEFI_WITHDRAW_FN_RE.test(a.func.trim()),
          );
          if (wa && wa.contract_id && wa.func) {
            bestWithdrawUsd = v;
            bestWithdrawAction = {
              chainId: cId,
              chainName: cName,
              contractAddress: wa.contract_id,
              func: wa.func.trim(),
              params: Array.isArray(wa.str_params)
                ? wa.str_params
                : Array.isArray(wa.params)
                  ? wa.params
                  : [],
              label: `Withdraw ${p.name || p.id}`,
            };
          }
        }
      }
      if (!Number.isFinite(netUsd) || netUsd < 0.05 || netUsd > 1e11) continue;

      const lockedUsd = Math.min(netUsd, lockedItemUsd);
      const isLocked = lockedUsd >= netUsd;
      const unlockDates = [...unlockTimes]
        .sort((a, b) => a - b)
        .map((t) => new Date(t * 1000).toISOString());
      const unlockIso = unlockDates[0] || null;

      protocolUsdByChain.set(cKey, (protocolUsdByChain.get(cKey) || 0) + netUsd);
      protocols.push({
        id: `${p.chain}:${p.id}`,
        chainKey: cKey,
        chainName: cName,
        name: p.name || p.id,
        siteUrl: p.site_url && /^https?:\/\//i.test(p.site_url) ? p.site_url : null,
        category: Array.from(cats).slice(0, 2).join(" / ") || "DeFi",
        usdValue: netUsd,
        lockedUsd,
        actionUsd: Math.min(bestWithdrawUsd, Math.max(0, netUsd - lockedUsd)),
        isLocked,
        unlockIso,
        unlockDates,
        withdrawAction: isLocked ? undefined : bestWithdrawAction,
      });
    }
  }

  // Seamlessly backfill any chains where Rabby token_list throttled using FREE direct public RPC!
  if (fallbackChains.length > 0) {
    const prices = await getCorePrices();
    await Promise.all(
      fallbackChains.map(async ({ chain: c, known }) => {
        const chainId = c.community_id || known?.id || 0;
        const chainKey = known?.key || c.id;
        const chainName = known?.name || c.name || c.id.toUpperCase();
        const explorerAddr = known
          ? `${known.explorerAddr}${address}`
          : `https://debank.com/profile/${address}`;

        let rpcFoundUsd = 0;
        if (known) {
          const rpcRes = await scanSingleEvmChainFallback(known, address, prices);
          if (rpcRes.error) errors.push(rpcRes.error);
          for (const h of rpcRes.holdings) {
            holdings.push(h);
            rpcFoundUsd += h.usdValue;
          }
        }
        // Account for any non-standard token balance reported by Rabby total_balance minus DeFi & RPC found
        const defiOnChain = protocolUsdByChain.get(chainKey) || 0;
        const residualUsd = (c.usd_value || 0) - defiOnChain - rpcFoundUsd;
        if (residualUsd >= 0.1) {
          holdings.push({
            chainId,
            chainKey,
            chainName,
            symbol: "Tokens",
            tokenAddress: null,
            decimals: 18,
            rawBalance: "0",
            balance: residualUsd,
            priceUsd: 1,
            usdValue: residualUsd,
            isNative: false,
            relaySupported: false,
            explorerAddr,
          });
        }
      }),
    );
  }

  // Capture ALL overflow chains (#15..#100) so zero dollars across 40+ active L2s are ever dropped!
  for (const c of overflowChains) {
    const known = findKnownChain(c.id, c.community_id);
    const chainId = c.community_id || known?.id || 0;
    const chainKey = known?.key || c.id;
    const chainName = known?.name || c.name || c.id.toUpperCase();
    const explorerAddr = known
      ? `${known.explorerAddr}${address}`
      : `https://debank.com/profile/${address}`;
    const defiOnChain = protocolUsdByChain.get(chainKey) || 0;
    const residualUsd = (c.usd_value || 0) - defiOnChain;
    if (residualUsd >= 0.05) {
      holdings.push({
        chainId,
        chainKey,
        chainName,
        symbol: "Assets",
        tokenAddress: null,
        decimals: 18,
        rawBalance: "0",
        balance: residualUsd,
        priceUsd: 1,
        usdValue: residualUsd,
        isNative: false,
        relaySupported: false,
        explorerAddr,
      });
    }
  }

  protocols.sort((a, b) => b.usdValue - a.usdValue);

  const result = {
    ok: indexed,
    chainsScanned: chainMap.size,
    holdings,
    protocols,
    errors,
  };
  // Only cache when protocols also succeeded (avoid caching a throttled empty protocol response)
  if (indexed && Array.isArray(protocolData) && !errors.length) {
    rabbyScanCache.set(addr, { ts: Date.now(), res: result });
  }
  return result;
}

// ============================================================================
// Direct FREE Public RPC Fallback (28 high-signal EVM chains)
// ============================================================================

function encodeBalanceOf(address: string): string {
  const clean = address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  return `0x70a08231${clean}`;
}

async function rpcBatch(
  url: string,
  requests: JsonRpcReq[],
): Promise<{ rows: JsonRpcRes[] } | { error: string }> {
  const signal = AbortSignal.timeout(5000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requests),
      signal,
      cache: "no-store",
    });
    if (!res.ok) return { error: `RPC HTTP ${res.status}` };
    const json = await res.json();
    if (!Array.isArray(json))
      return {
        error: Number.isInteger(json?.error?.code)
          ? `RPC error ${json.error.code}`
          : "Invalid RPC response",
      };
    return { rows: json };
  } catch (e) {
    return {
      error: signal.aborted
        ? "RPC timeout"
        : e instanceof SyntaxError
          ? "Invalid RPC response"
          : "RPC connection unavailable",
    };
  }
}

export async function scanSingleEvmChainFallback(
  chain: EvmChainConfig,
  address: string,
  prices: Record<string, number>,
): Promise<{ holdings: EvmTokenHolding[]; error?: string }> {
  const tokens = POPULAR_ERC20_BY_CHAIN[chain.id] || [];
  const batch: JsonRpcReq[] = [
    {
      jsonrpc: "2.0",
      id: 0,
      method: "eth_getBalance",
      params: [address, "latest"],
    },
    ...tokens.map((t, idx) => ({
      jsonrpc: "2.0" as const,
      id: idx + 1,
      method: "eth_call",
      params: [{ to: t.address, data: encodeBalanceOf(address) }, "latest"],
    })),
  ];

  const response = await rpcBatch(resolvePublicEvmRpc(chain), batch);
  if ("error" in response) return { holdings: [], error: `${chain.name}: ${response.error}` };
  const results = response.rows;

  const byId = new Map<number, string>();
  for (const r of results) {
    if (typeof r?.id === "number" && typeof r?.result === "string" && /^0x[a-f0-9]+$/i.test(r.result)) {
      byId.set(r.id, r.result);
    }
  }

  const holdings: EvmTokenHolding[] = [];

  const nativeHex = byId.get(0);
  if (nativeHex && nativeHex !== "0x" && nativeHex !== "0x0") {
    try {
      const raw = BigInt(nativeHex);
      if (raw > 0n) {
        const balance = Number(raw) / 1e18;
        const priceUsd = prices[chain.coingeckoId] || 0;
        const usdValue = balance * priceUsd;
        if (usdValue >= 0.01 || balance >= 0.00001) {
          holdings.push({
            chainId: chain.id,
            chainKey: chain.key,
            chainName: chain.name,
            symbol: chain.nativeSymbol,
            tokenAddress: null,
            decimals: 18,
            rawBalance: raw.toString(),
            balance,
            priceUsd,
            usdValue,
            isNative: true,
            relaySupported: chain.relaySupported,
            explorerAddr: `${chain.explorerAddr}${address}`,
          });
        }
      }
    } catch {
      // ignore malformed hex
    }
  }

  tokens.forEach((tok, idx) => {
    const hex = byId.get(idx + 1);
    if (!hex || hex === "0x" || hex === "0x0") return;
    try {
      const raw = BigInt(hex.slice(0, 66));
      if (raw <= 0n) return;
      const balance = Number(raw) / 10 ** tok.decimals;
      const priceUsd = prices[tok.coingeckoId] || 0;
      const usdValue = balance * priceUsd;
      if (usdValue >= 0.01) {
        holdings.push({
          chainId: chain.id,
          chainKey: chain.key,
          chainName: chain.name,
          symbol: tok.symbol,
          tokenAddress: tok.address,
          decimals: tok.decimals,
          rawBalance: raw.toString(),
          balance,
          priceUsd,
          usdValue,
          isNative: false,
          relaySupported: chain.relaySupported,
          explorerAddr: `${chain.explorerAddr}${address}`,
        });
      }
    } catch {
      // ignore malformed ERC-20 return
    }
  });

  const incomplete = batch.some((item) => !byId.has(item.id));
  return { holdings, error: incomplete ? `${chain.name}: partial RPC response` : undefined };
}

export async function scanEvmAddress(
  address: string,
  opts: {
    deepHistory?: boolean;
    archiveAlchemyKey?: string | null;
    openseaApiKey?: string | null;
  } = {},
): Promise<EvmAddressScan> {
  const archiveKey = (opts.archiveAlchemyKey || "").trim();
  const serverKey = (process.env.ALCHEMY_API_KEY || "").trim();
  // Use caller's archive key directly, or server Alchemy key guarded by Redis daily global spend cap (~$0.60/day max)
  const cctpAlchemyKey =
    archiveKey || (serverKey && (await consumeDailyGlobalCctpBudget()) ? serverKey : "");
  const openseaKey = (opts.openseaApiKey ?? process.env.OPENSEA_API_KEY ?? "").trim();
  const coverageIssues: string[] = [];
  const runDeep = Boolean(opts.deepHistory && archiveKey);

  // Run Rabby token/DeFi first, then NFT collections sequentially on Rabby to avoid 429 bursts,
  // while Hyperliquid, Hidden App-Layer Proxies, Stuck Bridges (CCTP/Wormhole/LZ/Zora), Stuck Nonces, and Deep Research run fully in parallel!
  const [
    rabbyWithNfts,
    hyperliquid,
    hiddenBase,
    bridgeFindings,
    airdrops,
    stuckNonces,
    activityArchaeology,
  ] = await Promise.all([
    (async () => {
      const rabbyRes = await scanViaRabbyApi(address);
      // Brief 350ms breather so Rabby's 1s burst limiter resets after token_list calls
      await new Promise((r) => setTimeout(r, 350));
      const prices = await getCorePrices();
      const nftOffers = await scanEvmNftLiveOffers(address, prices, openseaKey, coverageIssues);
      return { rabbyRes, nftOffers };
    })(),
    scanHyperliquidForEvm(address),
    scanEvmHiddenPositions(address, coverageIssues),
    getCorePrices().then((prices) => scanStuckBridgesAndRewards(address, prices, cctpAlchemyKey, coverageIssues)),
    scanEvmAirdrops(address, coverageIssues),
    scanEvmStuckNonces(address),
    runDeep ? runEvmActivityArchaeology(address, archiveKey) : Promise.resolve(null),
  ]);
  const { rabbyRes, nftOffers } = rabbyWithNfts;

  let holdings: EvmTokenHolding[] = [];
  let protocols: EvmProtocolPosition[] = [];
  let chainsScanned = EVM_CHAINS.length;
  let dataSource: "rabby" | "rpc" = "rpc";
  const errors: string[] = [];

  protocols = rabbyRes.protocols;
  errors.push(...rabbyRes.errors);
  if (rabbyRes.ok) {
    holdings = rabbyRes.holdings;
    chainsScanned = rabbyRes.chainsScanned;
    dataSource = "rabby";
  } else {
    errors.push(
      "EVM token index unavailable. Only native and selected ERC-20 balances checked via RPC.",
    );
    chainsScanned = 0;
    // Graceful zero-cost fallback to 28 direct public RPCs if Rabby rate-limits
    const prices = await getCorePrices();
    const CONCURRENCY = 14;
    for (let i = 0; i < EVM_CHAINS.length; i += CONCURRENCY) {
      const slice = EVM_CHAINS.slice(i, i + CONCURRENCY);
      const settled = await Promise.all(
        slice.map((chain) => scanSingleEvmChainFallback(chain, address, prices)),
      );
      for (const res of settled) {
        holdings.push(...res.holdings);
        if (res.error) errors.push(res.error);
        else chainsScanned++;
      }
    }
  }

  // Avoid double-counting Polygon zkEVM sunset balance if Rabby/RPC already listed chain 1101 ("pze")
  const hasPzeHolding = holdings.some((h) => h.chainId === 1101 || h.chainKey.toLowerCase() === "pze");
  const dedupedBridgeFindings = hasPzeHolding
    ? bridgeFindings.filter((f) => !f.id.startsWith("polygon-zkevm:"))
    : bridgeFindings;

  // 0-cost Legacy Token Migration Detector (flags unmigrated MATIC on Eth, RNDR, MKR, FTM, EOS, ANT)
  const LEGACY_MIGRATIONS: Record<string, { label: string; toSym: string; url: string }> = {
    "0x7d1afa7b718fb893db30a3abc0cfc608aacfebb0": {
      label: "Legacy MATIC (Ethereum)",
      toSym: "POL",
      url: "https://portal.polygon.technology/pol-upgrade",
    },
    "0x6de037ef9ad2725eb40118bb1702ebb27e4aeb24": {
      label: "Legacy RNDR (Ethereum)",
      toSym: "RENDER",
      url: "https://upgrade.rendernetwork.com/",
    },
    "0x9f8f72aa9304c8b593d555f12ef6589cc3a579a2": {
      label: "Legacy MKR (Ethereum)",
      toSym: "SKY",
      url: "https://app.sky.money/?widget=upgrade",
    },
    "0x4e15361fd6b4bb609fa63c81a2be19d873717870": {
      label: "Legacy FTM (Ethereum)",
      toSym: "S (Sonic)",
      url: "https://my.soniclabs.com/upgrade",
    },
    "0x960b236a07cf122663c4303350609a66a7b288c0": {
      label: "Legacy ANT (Aragon)",
      toSym: "ETH redemption",
      url: "https://redeem.aragon.org/",
    },
  };
  const migrationHints: EvmHiddenFinding[] = [];
  for (const h of holdings) {
    if (!h.tokenAddress || h.usdValue < 1) continue;
    const mig = LEGACY_MIGRATIONS[h.tokenAddress.toLowerCase()];
    if (!mig) continue;
    migrationHints.push({
      id: `migration:${h.tokenAddress.toLowerCase()}`,
      protocol: `${mig.label} → ${mig.toSym}`,
      category: "rewards",
      details: `${h.balance.toFixed(3)} ${h.symbol} (~$${h.usdValue.toFixed(2)}) eligible for official upgrade to ${mig.toSym}`,
      usdValue: 0, // Already counted in wallet holdings — avoid double counting!
      url: mig.url,
    });
  }

  // Strict anti-double-counting between Rabby DeFi protocols & direct EVM hidden probes!
  // For protocols Rabby already counts (Morpho, Layer3, Galxe, HyperLend, Blur, Lido):
  // - If the hidden probe has a 1-click claimAction (Blur Pool / Lido Withdrawal), keep its USD in
  //   hiddenPositions and exclude the duplicate Rabby protocol row from protocolsUsd.
  // - Otherwise (Morpho, Layer3, Galxe, HyperLend), zero hiddenPosition.usdValue so totals are never inflated!
  const rabbyOverlapRules: Array<{ hiddenMatch: (h: EvmHiddenFinding) => boolean; rabbyRe: RegExp }> = [
    { hiddenMatch: (h) => h.id === "morpho-blue", rabbyRe: /morpho/i },
    { hiddenMatch: (h) => h.id === "layer3-staking", rabbyRe: /layer3/i },
    { hiddenMatch: (h) => h.id.startsWith("galxe-staking:"), rabbyRe: /galxe|gravity/i },
    { hiddenMatch: (h) => h.id.startsWith("hyperlend:"), rabbyRe: /hyperlend/i },
    { hiddenMatch: (h) => h.id.startsWith("blur-pool:"), rabbyRe: /\bblur\b/i },
    { hiddenMatch: (h) => h.id.startsWith("lido-withdrawals:"), rabbyRe: /\blido\b/i },
  ];
  const dedupedRabbyIds = new Set<string>();
  const dedupedHiddenBase = hiddenBase.map((h) => {
    if (h.usdValue <= 0) return h;
    for (const rule of rabbyOverlapRules) {
      if (!rule.hiddenMatch(h)) continue;
      const matchedProts = protocols.filter((p) => rule.rabbyRe.test(p.name) || rule.rabbyRe.test(p.id));
      if (matchedProts.length === 0) continue;
      if (h.claimAction) {
        // Keep actionable 1-click USD in hiddenPositions; deduct overlapping Rabby row from protocolsUsd
        for (const mp of matchedProts) {
          if (Math.abs(mp.usdValue - h.usdValue) <= Math.max(2, h.usdValue * 0.25)) {
            dedupedRabbyIds.add(mp.id);
          }
        }
        return h;
      }
      return {
        ...h,
        details: `${h.details} (already included in DeFi total)`,
        usdValue: 0,
        readyUsd: 0,
        lockedUsd: 0,
      };
    }
    return h;
  });

  const hiddenPositions: EvmHiddenFinding[] = [
    ...dedupedHiddenBase,
    ...dedupedBridgeFindings,
    ...migrationHints,
  ].sort((a, b) => b.usdValue - a.usdValue);

  holdings.sort((a, b) => b.usdValue - a.usdValue);
  const activeChainKeys = new Set([
    ...holdings.map((h) => h.chainKey),
    ...protocols.map((p) => p.chainKey),
  ]);
  protocols = protocols.filter((p) => !dedupedRabbyIds.has(p.id));
  const gasPrices = await getCorePrices();
  const nativePrices = new Map(holdings.filter((h) => h.isNative).map((h) => [h.chainId, h.priceUsd]));
  const gasPricesUsd: Record<number, number> = Object.fromEntries(
    EVM_CHAINS.map((c) => [c.id, gasPrices[c.coingeckoId] || 0]),
  );
  gasPricesUsd[7777777] = gasPrices.ethereum;
  gasPricesUsd[43114] = gasPrices["avalanche-2"];
  for (const [id, price] of nativePrices) if (price > 0) gasPricesUsd[id] = price;
  holdings = holdings.map((h) => ({ ...h, nativePriceUsd: gasPricesUsd[h.chainId] }));
  const protocolsUsd = protocols.reduce((sum, p) => sum + p.usdValue, 0);
  const holdingsUsd = holdings.reduce((sum, h) => sum + h.usdValue, 0);
  const hiddenUsd = (hiddenPositions as EvmHiddenFinding[]).reduce((sum, h) => sum + h.usdValue, 0);
  // Quotes require a sale and never contribute to the balance.
  const nftOffersUsd = nftOffers.filter((o) => o.isLiveOffer).reduce((sum, o) => sum + o.totalUsd, 0);
  const airdropsClaimableUsd = airdrops
    .filter((a) => a.status === "claimable")
    .reduce((sum, a) => sum + a.usdValue, 0);
  const airdropsVestingUsd = airdrops
    .filter((a) => a.status === "vesting")
    .reduce((sum, a) => sum + a.usdValue, 0);
  const totalUsd =
    holdingsUsd +
    protocolsUsd +
    hiddenUsd +
    (hyperliquid?.totalUsd || 0) +
    airdropsClaimableUsd +
    airdropsVestingUsd;

  return {
    address,
    chainsScanned,
    gasPricesUsd,
    chainsWithBalance: activeChainKeys.size,
    totalUsd,
    holdings,
    protocols,
    protocolsUsd,
    hyperliquid,
    hiddenPositions,
    hiddenUsd,
    stuckNonces,
    nftOffers,
    nftOffersUsd,
    airdrops,
    airdropsClaimableUsd,
    airdropsVestingUsd,
    activityArchaeology,
    dataSource,
    usedAlchemy: Boolean(activityArchaeology?.enabled),
    coverageIssues: [...new Set(coverageIssues)],
    errors,
  };
}

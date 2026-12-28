import {
  EVM_CHAINS,
  EVM_NATIVE_COINGECKO_BY_CHAIN_ID,
  getEvmNativeCoingeckoId,
  getEvmRpcUrls,
  POPULAR_ERC20_BY_CHAIN,
  rabbyFetch,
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
  AirdropItem,
  EvmAddressScan,
  EvmDefiWithdrawAction,
  EvmHiddenFinding,
  EvmProtocolPosition,
  EvmTokenHolding,
} from "@/lib/types";

export { rabbyFetch };

const MAX_CACHE_ENTRIES = 500;
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, max = MAX_CACHE_ENTRIES) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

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
  is_scam?: boolean | null;
  is_suspicious?: boolean | null;
}

interface RabbyNeedApprove {
  token_id?: string;
  to?: string;
  raw_amount?: string | number;
  str_raw_amount?: string;
}

interface RabbyWithdrawAction {
  type?: string;
  contract_id?: string;
  func?: string;
  str_params?: unknown[];
  params?: unknown[];
  need_approve?: RabbyNeedApprove | null;
}

interface RabbyDetailToken {
  id?: string;
  amount?: number;
  price?: number;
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
      reward_token_list?: RabbyDetailToken[];
      supply_token_list?: RabbyDetailToken[];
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

function parseFuncParamTypes(funcSig: string): string[] {
  const open = funcSig.indexOf("(");
  const close = funcSig.indexOf(")", open + 1);
  if (open < 0 || close <= open + 1) return [];
  return funcSig
    .slice(open + 1, close)
    .split(",")
    .map((s) => s.trim().toLowerCase());
}

function detectDeadlineParamIndex(funcSig: string, params: unknown[], nowSec: number): number | undefined {
  const types = parseFuncParamTypes(funcSig);
  if (types.length === 0 || types.length !== params.length) return undefined;
  // Scan backwards for the last uint* parameter holding an epoch timestamp within ±24h of now
  for (let i = types.length - 1; i >= 0; i--) {
    if (!/^uint(256|128|64|48|40|32)?$/.test(types[i])) continue;
    const raw = params[i];
    if (typeof raw !== "string" && typeof raw !== "number") continue;
    const str = String(raw).trim();
    if (!/^\d{9,11}$/.test(str)) continue;
    const num = Number(str);
    if (Number.isSafeInteger(num) && Math.abs(num - nowSec) <= 86_400) {
      return i;
    }
  }
  return undefined;
}

function parseNeedApprove(
  wa: RabbyWithdrawAction
): { ok: true; value?: EvmDefiWithdrawAction["needApprove"] } | { ok: false } {
  const na = wa.need_approve;
  if (!na) return { ok: true, value: undefined };
  const tokenAddress = typeof na.token_id === "string" ? na.token_id.trim() : "";
  const spender =
    typeof na.to === "string" && EVM_CONTRACT_RE.test(na.to.trim())
      ? na.to.trim()
      : typeof wa.contract_id === "string"
        ? wa.contract_id.trim()
        : "";
  let rawAmount = "";
  if (typeof na.str_raw_amount === "string" && /^\d+$/.test(na.str_raw_amount.trim())) {
    rawAmount = na.str_raw_amount.trim();
  } else if (typeof na.raw_amount === "string" && /^\d+$/.test(na.raw_amount.trim())) {
    rawAmount = na.raw_amount.trim();
  } else if (typeof na.raw_amount === "number" && Number.isSafeInteger(na.raw_amount) && na.raw_amount > 0) {
    rawAmount = String(na.raw_amount);
  }
  if (!EVM_CONTRACT_RE.test(tokenAddress) || !EVM_CONTRACT_RE.test(spender) || !rawAmount || BigInt(rawAmount) <= 0n) {
    return { ok: false };
  }
  return { ok: true, value: { tokenAddress, spender, rawAmount } };
}

function sumDetailTokensUsd(list?: RabbyDetailToken[]): number {
  if (!Array.isArray(list)) return 0;
  let total = 0;
  for (const t of list) {
    const u = Number(t?.amount || 0) * Number(t?.price || 0);
    if (Number.isFinite(u) && u > 0) total += u;
  }
  return total;
}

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

// Per-subsystem bounded 60-second in-memory caches so one obscure chain warning never invalidates successful fetches
const rabbyTotalBalanceCache = new Map<string, { ts: number; data: RabbyTotalBalanceResponse }>();
const rabbyProtocolCache = new Map<string, { ts: number; data: RabbyProtocolItem[] }>();
const rabbyTokenListCache = new Map<string, { ts: number; data: RabbyTokenItem[] }>();
const RABBY_CACHE_TTL_MS = 60_000;

export async function scanViaRabbyApi(address: string): Promise<{
  ok: boolean;
  protocolsOk: boolean;
  chainsScanned: number;
  discoveredChains: Array<{ chainId: number; chainKey: string; nativeTokenId?: string }>;
  holdings: EvmTokenHolding[];
  protocols: EvmProtocolPosition[];
  errors: string[];
}> {
  const addr = address.toLowerCase();
  const nowMs = Date.now();

  const cachedTotal = rabbyTotalBalanceCache.get(addr);
  const cachedProt = rabbyProtocolCache.get(addr);

  const [totalData, protocolData] = await Promise.all([
    cachedTotal && nowMs - cachedTotal.ts < RABBY_CACHE_TTL_MS
      ? Promise.resolve(cachedTotal.data)
      : rabbyFetch<RabbyTotalBalanceResponse>(
          `https://api.rabby.io/v1/user/total_balance?id=${encodeURIComponent(addr)}`,
          6000,
          2,
        ).then((d) => {
          if (Array.isArray(d?.chain_list)) {
            setBoundedCache(rabbyTotalBalanceCache, addr, { ts: Date.now(), data: d });
          }
          return d;
        }),
    cachedProt && nowMs - cachedProt.ts < RABBY_CACHE_TTL_MS
      ? Promise.resolve(cachedProt.data)
      : rabbyFetch<RabbyProtocolItem[]>(
          `https://api.rabby.io/v1/user/complex_protocol_list?id=${encodeURIComponent(addr)}`,
          6500,
          2,
        ).then((d) => {
          if (Array.isArray(d)) {
            setBoundedCache(rabbyProtocolCache, addr, { ts: Date.now(), data: d });
          }
          return d;
        }),
  ]);

  // The balance and protocol endpoints fail independently. Preserve usable
  // positions even when wallet tokens must be fetched via direct RPC.
  const indexed = Array.isArray(totalData?.chain_list);
  const protocolsOk = Array.isArray(protocolData);
  const chains = indexed ? totalData!.chain_list! : [];
  const chainMap = new Map<string, RabbyChainItem>();
  const discoveredChains: Array<{ chainId: number; chainKey: string; nativeTokenId?: string }> = [];
  for (const c of chains) {
    if (c?.id) {
      chainMap.set(c.id, c);
      if (typeof c.community_id === "number" && c.community_id > 0) {
        discoveredChains.push({
          chainId: c.community_id,
          chainKey: c.id,
          nativeTokenId: c.native_token_id,
        });
      }
    }
  }

  const holdings: EvmTokenHolding[] = [];
  const errors: string[] = [];

  // Parse ALL DeFi protocol positions FIRST (pure CPU on already-fetched protocolData) so we
  // never waste Rabby token_list quota on chains whose balance is 100% inside DeFi protocols.
  const protocols: EvmProtocolPosition[] = [];
  const protocolUsdByChain = new Map<string, number>();
  const nowSec = Math.floor(Date.now() / 1000);
  if (!protocolsOk) errors.push("DeFi index unavailable");
  if (protocolsOk) {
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
        } else if (cId > 0 && v >= 0.25 && Array.isArray(item?.withdraw_actions)) {
          const validActions = item.withdraw_actions.filter(
            (a) =>
              (a?.type === "withdraw" || a?.type === "claim") &&
              a.contract_id &&
              EVM_CONTRACT_RE.test(a.contract_id) &&
              a.func &&
              SAFE_DEFI_WITHDRAW_FN_RE.test(a.func.trim()),
          );
          const withdrawActions = validActions.filter((a) => a.type === "withdraw");
          const claimActions = validActions.filter((a) => a.type === "claim");

          const candidatesToConsider = withdrawActions.length > 0 ? withdrawActions : claimActions;
          for (const wa of candidatesToConsider) {
            if (!wa.contract_id || !wa.func) continue;
            const parsedApprove = parseNeedApprove(wa);
            if (!parsedApprove.ok) continue;

            const actionType: "withdraw" | "claim" = wa.type === "claim" ? "claim" : "withdraw";
            const params = Array.isArray(wa.str_params)
              ? wa.str_params
              : Array.isArray(wa.params)
                ? wa.params
                : [];
            const funcSig = wa.func.trim();
            const deadlineParamIndex = detectDeadlineParamIndex(funcSig, params, nowSec);

            let itemActionUsd = v;
            if (actionType === "claim") {
              const rewardUsd = sumDetailTokensUsd(item.detail?.reward_token_list);
              if (rewardUsd > 0) {
                itemActionUsd = Math.min(v, rewardUsd);
              } else if ((item.detail?.supply_token_list?.length || 0) > 0) {
                continue;
              }
            } else if (withdrawActions.length > 1 && Array.isArray(item.detail?.supply_token_list)) {
              const firstAddrParam = params.find(
                (arg): arg is string => typeof arg === "string" && EVM_CONTRACT_RE.test(arg),
              );
              if (firstAddrParam) {
                const matchedTok = item.detail.supply_token_list.find(
                  (t) => t?.id?.toLowerCase() === firstAddrParam.toLowerCase(),
                );
                if (matchedTok) {
                  const tokUsd = Number(matchedTok.amount || 0) * Number(matchedTok.price || 0);
                  if (Number.isFinite(tokUsd) && tokUsd > 0) {
                    itemActionUsd = Math.min(v, tokUsd);
                  }
                }
              }
            }

            if (itemActionUsd >= 0.25 && itemActionUsd > bestWithdrawUsd) {
              bestWithdrawUsd = itemActionUsd;
              bestWithdrawAction = {
                chainId: cId,
                chainName: cName,
                contractAddress: wa.contract_id,
                func: funcSig,
                params,
                label: `${actionType === "claim" ? "Claim" : "Withdraw"} ${p.name || p.id}`,
                actionType,
                ...(parsedApprove.value ? { needApprove: parsedApprove.value } : {}),
                ...(deadlineParamIndex !== undefined ? { deadlineParamIndex } : {}),
              };
            }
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

  // Fetch detailed token_list ONLY for chains with actual non-DeFi wallet balance (>= $0.05),
  // capped at top 10 by residual balance so we stay well inside Rabby's IP burst budget.
  const walletCandidateChains = chains
    .filter((c) => {
      if (typeof c.usd_value !== "number" || c.usd_value < 0.05) return false;
      if (!protocolsOk) return true;
      const known = findKnownChain(c.id, c.community_id);
      const cKey = known?.key || c.id;
      const defiUsd = protocolUsdByChain.get(cKey) || 0;
      return c.usd_value - defiUsd >= 0.05;
    })
    .sort((a, b) => {
      const aDefi = protocolsOk ? protocolUsdByChain.get(findKnownChain(a.id, a.community_id)?.key || a.id) || 0 : 0;
      const bDefi = protocolsOk ? protocolUsdByChain.get(findKnownChain(b.id, b.community_id)?.key || b.id) || 0 : 0;
      return ((b.usd_value || 0) - bDefi) - ((a.usd_value || 0) - aDefi);
    });

  const detailedChains = walletCandidateChains.slice(0, 10);
  const overflowChains = walletCandidateChains.slice(10);

  const fallbackChains: Array<{ chain: RabbyChainItem; known?: EvmChainConfig }> = [];
  const CONCURRENCY = 2;
  let tokenListThrottled = false;

  for (let i = 0; i < detailedChains.length; i += CONCURRENCY) {
    const slice = detailedChains.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(
      slice.map(async (c) => {
        const tokKey = `${addr}:${c.id}`;
        const hit = rabbyTokenListCache.get(tokKey);
        if (hit && Date.now() - hit.ts < RABBY_CACHE_TTL_MS) {
          return { chain: c, tokens: hit.data };
        }
        if (tokenListThrottled) {
          return { chain: c, tokens: null };
        }
        const list = await rabbyFetch<RabbyTokenItem[]>(
          `https://api.rabby.io/v1/user/token_list?id=${encodeURIComponent(addr)}&chain_id=${encodeURIComponent(c.id)}&is_all=false`,
          4500,
          0,
        );
        if (Array.isArray(list)) {
          setBoundedCache(rabbyTokenListCache, tokKey, { ts: Date.now(), data: list }, 1500);
        } else {
          tokenListThrottled = true;
        }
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

        // Filter unpriced dust, flagged scams/suspicious phishing tokens, and absurd overflow spam
        if (!Number.isFinite(usdValue) || usdValue < 0.01 || usdValue > 1e11) continue;
        if (tok.is_scam || tok.is_suspicious) continue;
        if (tok.is_verified === false && !tok.is_core) continue;

        const rawSym = String(tok.optimized_symbol || tok.symbol || "TOKEN")
          .replace(/[^\x20-\x7E]/g, "")
          .trim()
          .slice(0, 20);
        if (!rawSym) continue;

        const isNative =
          tok.id === c.id || tok.id === c.native_token_id || !String(tok.id || "").startsWith("0x");
        const isUnverified = !isNative && tok.is_verified !== true && !tok.is_core;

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
          ...(isUnverified ? { isUnverified: true } : {}),
          relaySupported: !isUnverified && Boolean(known?.relaySupported),
          explorerAddr,
        });
      }
    }
  }

  // Seamlessly backfill any chains where Rabby token_list throttled using FREE direct public RPC!
  // NEVER synthesize fake wallet "Tokens" / "Assets" from total_balance when complex_protocol_list failed!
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
        // Only compute residual wallet tokens when DeFi protocols succeeded; otherwise DeFi would be misreported as wallet tokens!
        if (protocolsOk) {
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
        }
      }),
    );
  }

  // Capture ALL overflow chains (#15..#100) only when protocolsOk so DeFi is never synthesized as wallet Assets
  if (protocolsOk) {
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
  }

  protocols.sort((a, b) => b.usdValue - a.usdValue);

  return {
    ok: indexed,
    protocolsOk,
    chainsScanned: chainMap.size,
    discoveredChains,
    holdings,
    protocols,
    errors,
  };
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
  alchemyKey?: string | null,
): Promise<{ holdings: EvmTokenHolding[]; error?: string; skipped?: boolean }> {
  const urls = getEvmRpcUrls(chain.id, chain.publicRpcDead ? alchemyKey : undefined);
  if (chain.publicRpcDead && urls.length === 0) {
    return { holdings: [], skipped: true };
  }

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

  let response: { rows: JsonRpcRes[] } | { error: string } = { error: "No RPC configured" };
  let firstError: string | null = null;
  for (const url of urls.length ? urls : [chain.publicRpc]) {
    response = await rpcBatch(url, batch);
    if (!("error" in response)) break;
    if (!firstError) firstError = response.error;
  }
  if ("error" in response) return { holdings: [], error: `${chain.name}: ${firstError || response.error}` };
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

  const [
    rabbyWithNfts,
    hyperliquid,
    hiddenBase,
    bridgeFindings,
    rawAirdrops,
    stuckNonces,
    activityArchaeology,
  ] = await Promise.all([
    (async () => {
      const rabbyRes = await scanViaRabbyApi(address);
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

  protocols = rabbyRes.protocols.map((p) => ({ ...p }));
  errors.push(...rabbyRes.errors);
  if (!rabbyRes.protocolsOk) {
    coverageIssues.push(
      "DeFi protocol index unavailable — residual wallet estimates were skipped to avoid misreporting DeFi positions as wallet tokens.",
    );
  }
  if (rabbyRes.ok) {
    holdings = rabbyRes.holdings;
    chainsScanned = rabbyRes.chainsScanned;
    dataSource = "rabby";
  } else {
    errors.push(
      "EVM token index unavailable. Only native and selected ERC-20 balances checked via RPC.",
    );
    chainsScanned = 0;
    // Graceful zero-cost fallback to direct public RPCs if Rabby rate-limits
    const prices = await getCorePrices();
    const fallbackAlchemyKey = archiveKey || serverKey;
    const skippedPublicRpcDead: string[] = [];
    const CONCURRENCY = 14;
    for (let i = 0; i < EVM_CHAINS.length; i += CONCURRENCY) {
      const slice = EVM_CHAINS.slice(i, i + CONCURRENCY);
      const settled = await Promise.all(
        slice.map(async (chain) => ({
          chain,
          res: await scanSingleEvmChainFallback(chain, address, prices, fallbackAlchemyKey),
        })),
      );
      for (const { chain, res } of settled) {
        holdings.push(...res.holdings);
        if (res.skipped) skippedPublicRpcDead.push(chain.name);
        else if (res.error) errors.push(res.error);
        else chainsScanned++;
      }
    }
    if (skippedPublicRpcDead.length > 0) {
      coverageIssues.push(
        `${skippedPublicRpcDead.join(", ")} skipped in keyless RPC fallback (requires ALCHEMY_API_KEY).`,
      );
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
    if (!h.tokenAddress || h.isUnverified || h.usdValue < 1) continue;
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

  // Unified anti-double-counting across Rabby protocols, hiddenPositions, bridgeFindings AND airdrops:
  // Deduplicates Morpho, Layer3, Galxe, HyperLend, zkSync Lite, Zora, Blur, Lido (including partial
  // overlap when staked stETH coexists with a smaller withdrawal NFT), 0xSplits, Merkl, and Sablier!
  const normChainName = (name?: string) =>
    (name || "")
      .toLowerCase()
      .replace(/\s+one$|\s+mainnet$|\s+chain$/g, "")
      .trim();

  const matchesProtocolChain = (
    p: EvmProtocolPosition,
    targetChainId?: number,
    targetChainName?: string,
  ): boolean => {
    if (targetChainId) {
      const cfg = CHAIN_BY_ID.get(targetChainId);
      if (cfg && p.chainKey.toLowerCase() === cfg.key.toLowerCase()) return true;
      if (p.withdrawAction?.chainId === targetChainId) return true;
    }
    if (targetChainName) {
      const a = normChainName(p.chainName);
      const b = normChainName(targetChainName);
      if (a && b && (a === b || a.includes(b) || b.includes(a))) return true;
    }
    return !targetChainId && !targetChainName;
  };

  const dedupedRabbyIds = new Set<string>();

  /** Deducts `amountUsd` from matching Rabby protocol row(s) — removing them if fully covered or reducing partially (e.g. Lido stETH + withdrawal NFT). */
  const deductFromMatchingProtocols = (
    rabbyRe: RegExp,
    amountUsd: number,
    targetChainId?: number,
    targetChainName?: string,
  ): number => {
    let matched = protocols.filter(
      (p) =>
        !dedupedRabbyIds.has(p.id) &&
        p.usdValue > 0 &&
        (rabbyRe.test(p.name) || rabbyRe.test(p.id)) &&
        matchesProtocolChain(p, targetChainId, targetChainName),
    );
    if (matched.length === 0 && !targetChainId && !targetChainName) {
      matched = protocols.filter(
        (p) =>
          !dedupedRabbyIds.has(p.id) &&
          p.usdValue > 0 &&
          (rabbyRe.test(p.name) || rabbyRe.test(p.id)),
      );
    }
    let remaining = amountUsd;
    let deducted = 0;
    for (const mp of matched) {
      if (remaining <= 0.01) break;
      if (mp.usdValue <= remaining * 1.25 + 2) {
        deducted += mp.usdValue;
        remaining = Math.max(0, remaining - mp.usdValue);
        dedupedRabbyIds.add(mp.id);
      } else {
        // Partial overlap (e.g. Lido staked stETH + smaller Lido withdrawal NFT): deduct exact overlapping USD!
        const take = Math.min(mp.usdValue, remaining);
        mp.usdValue = Math.max(0, mp.usdValue - take);
        if (typeof mp.lockedUsd === "number") {
          mp.lockedUsd = Math.min(mp.lockedUsd, mp.usdValue);
        }
        if (typeof mp.actionUsd === "number") {
          mp.actionUsd = Math.min(mp.actionUsd, Math.max(0, mp.usdValue - (mp.lockedUsd ?? 0)));
        }
        mp.isLocked = (mp.lockedUsd ?? 0) >= mp.usdValue && mp.usdValue > 0;
        if (mp.usdValue < 0.05) dedupedRabbyIds.add(mp.id);
        deducted += take;
        remaining -= take;
      }
    }
    return deducted;
  };

  const hiddenOverlapRules: Array<{
    hiddenMatch: (h: EvmHiddenFinding) => boolean;
    rabbyRe: RegExp;
    chainFromFinding?: (h: EvmHiddenFinding) => { chainId?: number; chainName?: string };
  }> = [
    { hiddenMatch: (h) => h.id === "morpho-blue", rabbyRe: /morpho/i },
    { hiddenMatch: (h) => h.id === "layer3-staking", rabbyRe: /layer3/i },
    { hiddenMatch: (h) => h.id.startsWith("galxe-staking:"), rabbyRe: /galxe|gravity/i },
    { hiddenMatch: (h) => h.id.startsWith("hyperlend:"), rabbyRe: /hyperlend/i },
    { hiddenMatch: (h) => h.id === "zksync-lite", rabbyRe: /zksync_lite|zksync\s*lite/i },
    {
      hiddenMatch: (h) => h.id.startsWith("zora-rewards:"),
      rabbyRe: /zoraco|\bzora\b/i,
      chainFromFinding: (h) => ({
        chainId: h.claimAction?.chainId || Number(h.id.split(":")[1]) || undefined,
        chainName: h.claimAction?.chainName,
      }),
    },
    {
      hiddenMatch: (h) => h.id.startsWith("blur-pool:"),
      rabbyRe: /\bblur\b/i,
      chainFromFinding: () => ({ chainId: 1, chainName: "Ethereum" }),
    },
    {
      hiddenMatch: (h) => h.id.startsWith("lido-withdrawals:"),
      rabbyRe: /\blido\b/i,
      chainFromFinding: () => ({ chainId: 1, chainName: "Ethereum" }),
    },
  ];

  const dedupeHiddenList = (list: EvmHiddenFinding[]) =>
    list.map((h) => {
      if (h.usdValue <= 0) return h;
      for (const rule of hiddenOverlapRules) {
        if (!rule.hiddenMatch(h)) continue;
        const ch = rule.chainFromFinding?.(h);
        const matchedProts = protocols.filter(
          (p) =>
            !dedupedRabbyIds.has(p.id) &&
            p.usdValue > 0 &&
            (rule.rabbyRe.test(p.name) || rule.rabbyRe.test(p.id)) &&
            matchesProtocolChain(p, ch?.chainId, ch?.chainName),
        );
        if (matchedProts.length === 0) continue;
        if (h.claimAction) {
          // Keep actionable 1-click USD in hiddenPositions; deduct exact overlap from Rabby protocol row(s)
          deductFromMatchingProtocols(rule.rabbyRe, h.usdValue, ch?.chainId, ch?.chainName);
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

  const dedupedHiddenBase = dedupeHiddenList(hiddenBase);
  const dedupedBridges = dedupeHiddenList(dedupedBridgeFindings);

  // Deduplicate EVM airdrops (0xSplits, Merkl, Sablier) against Rabby protocols on the same chain
  const airdropOverlapRules: Array<{
    airdropMatch: (a: AirdropItem) => boolean;
    rabbyRe: RegExp;
  }> = [
    { airdropMatch: (a) => a.id.startsWith("splits:"), rabbyRe: /0xsplits|\bsplits\b/i },
    { airdropMatch: (a) => a.id.startsWith("merkl:"), rabbyRe: /\bmerkl\b|angle_merkl/i },
    { airdropMatch: (a) => a.id.startsWith("sablier-"), rabbyRe: /sablier/i },
  ];

  // Track remaining Sablier Rabby budget per chain so multiple Sablier streams don't over-zero if Rabby only indexed a subset
  const rabbyOverlapBudget = new Map<string, number>();
  const airdrops: AirdropItem[] = rawAirdrops.map((a) => {
    if (a.usdValue <= 0) return a;
    for (const rule of airdropOverlapRules) {
      if (!rule.airdropMatch(a)) continue;
      const chainId = a.claimAction?.chainId;
      const matchingProts = protocols.filter(
        (p) =>
          !dedupedRabbyIds.has(p.id) &&
          p.usdValue > 0 &&
          (rule.rabbyRe.test(p.name) || rule.rabbyRe.test(p.id)) &&
          matchesProtocolChain(p, chainId, a.chainName),
      );
      if (matchingProts.length === 0) continue;
      if (a.claimAction) {
        // Keep 1-click claimable USD in airdrops; deduct overlap from Rabby protocols
        deductFromMatchingProtocols(rule.rabbyRe, a.usdValue, chainId, a.chainName);
        return a;
      }
      // Non-actionable airdrop (e.g. Sablier vesting or Merkl review) already indexed by Rabby:
      const budgetKey = `${rule.rabbyRe.source}:${normChainName(a.chainName)}`;
      if (!rabbyOverlapBudget.has(budgetKey)) {
        rabbyOverlapBudget.set(
          budgetKey,
          matchingProts.reduce((s, p) => s + p.usdValue, 0),
        );
      }
      const availBudget = rabbyOverlapBudget.get(budgetKey) || 0;
      if (availBudget <= 0.05) continue;
      const covered = Math.min(a.usdValue, availBudget);
      rabbyOverlapBudget.set(budgetKey, Math.max(0, availBudget - covered));
      const leftover = Math.max(0, a.usdValue - covered);
      return {
        ...a,
        details:
          leftover < 0.05
            ? `${a.details} (already included in DeFi total)`
            : a.details,
        usdValue: leftover < 0.05 ? 0 : leftover,
      };
    }
    return a;
  });

  const hiddenPositions: EvmHiddenFinding[] = [
    ...dedupedHiddenBase,
    ...dedupedBridges,
    ...migrationHints,
  ].sort((a, b) => b.usdValue - a.usdValue);

  holdings.sort((a, b) => Number(Boolean(a.isUnverified)) - Number(Boolean(b.isUnverified)) || b.usdValue - a.usdValue);
  const activeChainKeys = new Set([
    ...holdings.filter((h) => !h.isUnverified).map((h) => h.chainKey),
    ...protocols.map((p) => p.chainKey),
  ]);
  protocols = protocols.filter((p) => !dedupedRabbyIds.has(p.id) && p.usdValue >= 0.05);

  // Populate gasPricesUsd across all 28 core chains + 2025-2026 chains + every discovered Rabby/Merkl chain!
  const gasPrices = await getCorePrices();
  const nativePrices = new Map(holdings.filter((h) => h.isNative).map((h) => [h.chainId, h.priceUsd]));
  const gasPricesUsd: Record<number, number> = {};
  for (const [idStr, cgId] of Object.entries(EVM_NATIVE_COINGECKO_BY_CHAIN_ID)) {
    const px = gasPrices[cgId];
    if (typeof px === "number" && px > 0) gasPricesUsd[Number(idStr)] = px;
  }
  for (const dc of rabbyRes.discoveredChains) {
    if (!gasPricesUsd[dc.chainId]) {
      const cgId = getEvmNativeCoingeckoId(dc.chainId, dc.chainKey, dc.nativeTokenId);
      if (cgId && gasPrices[cgId] > 0) gasPricesUsd[dc.chainId] = gasPrices[cgId];
    }
  }
  for (const chainId of [
    ...airdrops.map((a) => a.claimAction?.chainId),
    ...hiddenPositions.map((h) => h.claimAction?.chainId),
    ...protocols.map((p) => p.withdrawAction?.chainId),
  ]) {
    if (typeof chainId === "number" && chainId > 0 && !gasPricesUsd[chainId]) {
      const cgId = getEvmNativeCoingeckoId(chainId);
      if (cgId && gasPrices[cgId] > 0) gasPricesUsd[chainId] = gasPrices[cgId];
    }
  }
  for (const [id, price] of nativePrices) if (price > 0) gasPricesUsd[id] = price;
  holdings = holdings.map((h) => ({ ...h, nativePriceUsd: gasPricesUsd[h.chainId] }));

  const protocolsUsd = protocols.reduce((sum, p) => sum + p.usdValue, 0);
  // Exclude unverified tokens from totalUsd so unsolicited scam memecoins never inflate portfolio totals
  const holdingsUsd = holdings.reduce((sum, h) => sum + (h.isUnverified ? 0 : h.usdValue), 0);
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

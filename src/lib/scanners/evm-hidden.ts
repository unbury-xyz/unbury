import { decodeFunctionResult, encodeFunctionData, getAddress, parseAbi } from "viem";
import { getCorePrices } from "@/lib/prices";
import type { EvmHiddenFinding, StuckNonceItem } from "@/lib/types";

const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/;

function padAddr(addr: string): string {
  return addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

async function fetchJsonSafe<T>(
  url: string,
  timeoutMs = 4200,
  init?: RequestInit
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function ethCallBatch(
  rpcUrl: string,
  calls: Array<{ to: string; data: string }>,
  timeoutMs = 4200
): Promise<Array<string | null>> {
  const payload = calls.map((c, i) => ({
    jsonrpc: "2.0",
    id: i,
    method: "eth_call",
    params: [{ to: c.to, data: c.data }, "latest"],
  }));
  const res = await fetchJsonSafe<Array<{ id?: number; result?: string }>>(rpcUrl, timeoutMs, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!Array.isArray(res)) return calls.map(() => null);
  const byId = new Map<number, string>();
  for (const item of res) {
    if (typeof item?.id === "number" && typeof item?.result === "string") {
      byId.set(item.id, item.result);
    }
  }
  return calls.map((_, i) => byId.get(i) ?? null);
}

function parseHexUint(hex: string | null): bigint {
  if (!hex || hex === "0x" || hex === "0x0") return 0n;
  try {
    return BigInt(hex.slice(0, 66));
  } catch {
    return 0n;
  }
}

/**
 * 1. Polymarket Proxy Safe Discovery (100% Free!)
 * Resolves the user's Polymarket Safe/Proxy wallet via Gamma API, then reads BOTH:
 * - Active prediction market share value (Polymarket Data API v2)
 * - Cash collateral sitting in the proxy wallet on Polygon (pUSD + USDC.e + USDC via direct Polygon RPC!)
 */
async function probePolymarket(address: string): Promise<EvmHiddenFinding | null> {
  const prof = await fetchJsonSafe<{ proxyWallet?: string }>(
    `https://gamma-api.polymarket.com/public-profile?address=${encodeURIComponent(address)}`,
    4000
  );
  const proxy = prof?.proxyWallet?.trim();
  if (!proxy || !EVM_ADDR_RE.test(proxy)) return null;

  const pPad = padAddr(proxy);
  const [valRes, polyTokens] = await Promise.all([
    fetchJsonSafe<{ data?: { value?: number } }>(
      `https://data-api.polymarket.com/v2/value?user=${encodeURIComponent(proxy)}`,
      4200
    ),
    ethCallBatch("https://polygon-bor-rpc.publicnode.com", [
      // Polymarket pUSD (migrated collateral)
      { to: "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb", data: `0x70a08231${pPad}` },
      // Polygon USDC.e
      { to: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", data: `0x70a08231${pPad}` },
      // Polygon Native USDC
      { to: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", data: `0x70a08231${pPad}` },
    ]),
  ]);

  const positionsUsd = Number(valRes?.data?.value || 0);
  const pUsd = Number(parseHexUint(polyTokens[0])) / 1e6;
  const usdce = Number(parseHexUint(polyTokens[1])) / 1e6;
  const usdc = Number(parseHexUint(polyTokens[2])) / 1e6;
  const cashUsd = pUsd + usdce + usdc;
  const totalUsd = positionsUsd + cashUsd;

  if (totalUsd < 0.1) return null;

  const parts: string[] = [];
  if (pUsd >= 0.05) parts.push(`${pUsd.toFixed(2)} pUSD`);
  if (usdce + usdc >= 0.05) parts.push(`${(usdce + usdc).toFixed(2)} USDC`);
  if (positionsUsd >= 0.05) parts.push(`$${positionsUsd.toFixed(2)} open markets`);

  return {
    id: `polymarket:${proxy}`,
    protocol: "Polymarket Proxy Wallet",
    category: "prediction",
    details: `${parts.join(" · ")} (proxy ${proxy.slice(0, 6)}…${proxy.slice(-4)})`,
    usdValue: totalUsd,
    url: "https://polymarket.com/portfolio",
    proxyAddress: proxy,
  };
}

/**
 * 2. Legacy zkSync Lite v1 Balances (2021-2023 forgotten L2 deposits)
 */
async function probeZkSyncLite(
  address: string,
  prices: Record<string, number>
): Promise<EvmHiddenFinding | null> {
  const res = await fetchJsonSafe<{
    result?: { committed?: { accountId?: number; balances?: Record<string, string> } };
  }>(`https://api.zksync.io/api/v0.2/accounts/${encodeURIComponent(address)}`, 4200);

  const st = res?.result?.committed;
  if (!st?.accountId || !st.balances) return null;

  const decMap: Record<string, number> = {
    ETH: 18,
    DAI: 18,
    USDC: 6,
    USDT: 6,
    WBTC: 8,
    LINK: 18,
    LDO: 18,
  };
  const priceMap: Record<string, number> = {
    ETH: prices.ethereum || 1400,
    DAI: 1,
    USDC: 1,
    USDT: 1,
    WBTC: prices.bitcoin || 45000,
  };

  let totalUsd = 0;
  const parts: string[] = [];
  for (const [sym, raw] of Object.entries(st.balances)) {
    const amt = Number(raw) / 10 ** (decMap[sym] ?? 18);
    const usd = amt * (priceMap[sym] || 0);
    if (usd >= 0.05) {
      totalUsd += usd;
      parts.push(`${amt < 0.01 ? amt.toFixed(5) : amt.toFixed(3)} ${sym}`);
    }
  }
  if (totalUsd < 0.1) return null;

  return {
    id: "zksync-lite",
    protocol: "zkSync Lite (v1)",
    category: "legacy_l2",
    details: parts.slice(0, 4).join(" · "),
    usdValue: totalUsd,
    url: "https://lite.zksync.io",
  };
}

/**
 * 3. Lighter Perp DEX + dYdX v4 + Orderly Network (WOOFi Pro / LogX / VOOI / Orderly / Sharpe)
 */
async function probePerpDexes(address: string): Promise<EvmHiddenFinding[]> {
  const findings: EvmHiddenFinding[] = [];
  const brokers = [
    ["woofi_pro", "WOOFi Pro"],
    ["logx", "LogX"],
    ["vooi", "VOOI"],
    ["orderly", "Orderly"],
    ["sharpe_ai", "Sharpe"],
  ] as const;

  const [lighter, dydx, ...orderlyHits] = await Promise.all([
    fetchJsonSafe<{ accounts?: Array<{ total_asset_value?: string; collateral?: string }> }>(
      `https://mainnet.zklighter.elliot.ai/api/v1/account?by=l1_address&value=${encodeURIComponent(address)}`,
      4000
    ),
    fetchJsonSafe<{ subaccounts?: Array<{ equity?: string }> }>(
      `https://indexer.dydx.trade/v4/addresses/${encodeURIComponent(address)}`,
      3800
    ),
    ...brokers.map(([id, name]) =>
      fetchJsonSafe<{ success?: boolean; data?: { account_id?: string } }>(
        `https://api-evm.orderly.org/v1/get_account?address=${encodeURIComponent(address)}&broker_id=${id}`,
        3500
      ).then((r) => (r?.success && r?.data?.account_id ? { id, name } : null))
    ),
  ]);

  const lighterVal = Number(
    lighter?.accounts?.[0]?.total_asset_value || lighter?.accounts?.[0]?.collateral || 0
  );
  if (Number.isFinite(lighterVal) && lighterVal >= 0.1) {
    findings.push({
      id: "lighter",
      protocol: "Lighter Perp DEX",
      category: "perp_dex",
      details: `$${lighterVal.toFixed(2)} margin / collateral`,
      usdValue: lighterVal,
      url: "https://app.lighter.xyz",
    });
  }

  const dydxEq = (dydx?.subaccounts || []).reduce((s, a) => s + Number(a.equity || 0), 0);
  if (Number.isFinite(dydxEq) && dydxEq >= 0.1) {
    findings.push({
      id: "dydx-v4",
      protocol: "dYdX v4",
      category: "perp_dex",
      details: `$${dydxEq.toFixed(2)} subaccount equity`,
      usdValue: dydxEq,
      url: "https://dydx.trade",
    });
  }

  const activeOrderly = orderlyHits.filter(
    (x): x is { id: (typeof brokers)[number][0]; name: (typeof brokers)[number][1] } =>
      Boolean(x)
  );
  if (activeOrderly.length > 0) {
    findings.push({
      id: "orderly",
      protocol: "Orderly Network",
      category: "perp_dex",
      details: `Registered broker account: ${activeOrderly.map((b) => b.name).join(", ")} (check margin in portal)`,
      usdValue: 0,
      url: "https://pro.woofi.com",
    });
  }

  return findings;
}

/**
 * 4. Morpho Blue / MetaMorpho Vaults & Markets (Ethereum + Base, 100% Free GraphQL)
 * (Merkl v4 across 70+ chains now lives in src/lib/scanners/airdrops-evm.ts with 1-click claim!)
 */
async function probeMorphoBlue(address: string): Promise<EvmHiddenFinding | null> {
  const query = `
    query($a: String!) {
      eth: userByAddress(chainId: 1, address: $a) {
        vaultPositions { state { assetsUsd } vault { name } }
        marketPositions { state { supplyAssetsUsd borrowAssetsUsd collateralUsd } }
      }
      base: userByAddress(chainId: 8453, address: $a) {
        vaultPositions { state { assetsUsd } vault { name } }
        marketPositions { state { supplyAssetsUsd borrowAssetsUsd collateralUsd } }
      }
    }
  `;
  const res = await fetchJsonSafe<{
    data?: {
      eth?: {
        vaultPositions?: Array<{ state?: { assetsUsd?: number }; vault?: { name?: string } }>;
        marketPositions?: Array<{
          state?: { supplyAssetsUsd?: number; borrowAssetsUsd?: number; collateralUsd?: number };
        }>;
      };
      base?: {
        vaultPositions?: Array<{ state?: { assetsUsd?: number }; vault?: { name?: string } }>;
        marketPositions?: Array<{
          state?: { supplyAssetsUsd?: number; borrowAssetsUsd?: number; collateralUsd?: number };
        }>;
      };
    };
  }>("https://blue-api.morpho.org/graphql", 4200, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { a: address } }),
  });

  let totalUsd = 0;
  const parts: string[] = [];
  for (const [ch, u] of [
    ["Ethereum", res?.data?.eth],
    ["Base", res?.data?.base],
  ] as const) {
    if (!u) continue;
    for (const vp of u.vaultPositions || []) {
      const usd = Number(vp.state?.assetsUsd || 0);
      if (usd >= 0.25) {
        totalUsd += usd;
        parts.push(`${vp.vault?.name || "Vault"} (${ch} $${usd.toFixed(2)})`);
      }
    }
    for (const mp of u.marketPositions || []) {
      const net =
        Number(mp.state?.supplyAssetsUsd || 0) +
        Number(mp.state?.collateralUsd || 0) -
        Number(mp.state?.borrowAssetsUsd || 0);
      if (net >= 0.25) {
        totalUsd += net;
        parts.push(`Market (${ch} $${net.toFixed(2)})`);
      }
    }
  }

  if (totalUsd < 0.25) return null;
  return {
    id: "morpho-blue",
    protocol: "Morpho Blue / Vaults",
    category: "staking",
    details: parts.slice(0, 3).join(" · "),
    usdValue: totalUsd,
    url: "https://app.morpho.org",
  };
}

/**
 * 5. On-Chain Hidden Pools & Smart Accounts (Blur Bidding Pool, Layer3 L3 Staking, SuperChain Safe)
 */
async function probeOnChainVaults(
  address: string,
  prices: Record<string, number>
): Promise<EvmHiddenFinding[]> {
  const findings: EvmHiddenFinding[] = [];
  const p = padAddr(address);

  const [ethRes, opRes] = await Promise.all([
    ethCallBatch("https://ethereum-rpc.publicnode.com", [
      // Blur Pool balanceOf(user)
      { to: "0x0000000000A39bb272e79075ade125fd351887Ac", data: `0x70a08231${p}` },
      // Layer3 L3 Staking stakers(user) -> first uint256 is staked amount
      { to: "0x8E02d37b6Cad86039BDd11095b8c879B907F7D10", data: `0x9168ae72${p}` },
    ]),
    ethCallBatch("https://optimism-rpc.publicnode.com", [
      // SuperChain Safe userSuperChainAccount(address) selector 0xf54e714c
      { to: "0x1Ee397850c3CA629d965453B3cF102E9A8806Ded", data: `0xf54e714c${p}` },
    ]),
  ]);

  const blurEth = Number(parseHexUint(ethRes[0])) / 1e18;
  const blurUsd = blurEth * (prices.ethereum || 1400);
  if (blurUsd >= 0.5) {
    findings.push({
      id: "blur-pool",
      protocol: "Blur Bidding Pool",
      category: "staking",
      details: `${blurEth.toFixed(4)} ETH locked in Blur pool`,
      usdValue: blurUsd,
      url: "https://blur.io/portfolio",
    });
  }

  const l3Staked = Number(parseHexUint(ethRes[1])) / 1e18;
  if (l3Staked >= 5) {
    const l3Usd = l3Staked * 0.04;
    findings.push({
      id: "layer3-staking",
      protocol: "Layer3 Staking",
      category: "staking",
      details: `${l3Staked.toLocaleString("en-US", { maximumFractionDigits: 1 })} L3 staked`,
      usdValue: l3Usd,
      url: "https://app.layer3.xyz/staking",
    });
  }

  const scHex = opRes[0];
  if (scHex && scHex.length >= 66) {
    const scAddr = `0x${scHex.slice(26, 66)}`;
    if (EVM_ADDR_RE.test(scAddr) && !/^0x0+$/.test(scAddr)) {
      const balRes = await fetchJsonSafe<{ result?: string }>(
        "https://optimism-rpc.publicnode.com",
        3500,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_getBalance",
            params: [scAddr, "latest"],
          }),
        }
      );
      const scEth = Number(parseHexUint(balRes?.result || null)) / 1e18;
      const scUsd = scEth * (prices.ethereum || 1400);
      if (scUsd >= 0.25) {
        findings.push({
          id: `superchain:${scAddr}`,
          protocol: "SuperChain Safe",
          category: "smart_wallet",
          details: `${scEth.toFixed(5)} ETH on Optimism Safe (${scAddr.slice(0, 6)}…${scAddr.slice(-4)})`,
          usdValue: scUsd,
          url: `https://optimistic.etherscan.io/address/${scAddr}`,
          proxyAddress: scAddr,
        });
      }
    }
  }

  return findings;
}

const LIDO_QUEUE_ADDR = "0x889edC2eDab5f40e902b864aD4d7AdE8E412F9B1";
const LIDO_QUEUE_ABI = parseAbi([
  "function getWithdrawalRequests(address _owner) view returns (uint256[])",
  "function getWithdrawalStatus(uint256[] _requestIds) view returns ((uint256 amountOfStETH, uint256 amountOfShares, address owner, uint256 timestamp, bool isFinalized, bool isClaimed)[])",
  "function getLastCheckpointIndex() view returns (uint256)",
  "function findCheckpointHints(uint256[] _requestIds, uint256 _firstIndex, uint256 _lastIndex) view returns (uint256[])",
]);

/**
 * 6. Lido stETH Unclaimed Withdrawal Queue NFTs (Ethereum Mainnet, 100% Free + 1-Click Claim!)
 */
async function probeLidoWithdrawals(
  address: string,
  prices: Record<string, number>
): Promise<EvmHiddenFinding | null> {
  const rpc = "https://ethereum-rpc.publicnode.com";
  const reqData = encodeFunctionData({
    abi: LIDO_QUEUE_ABI,
    functionName: "getWithdrawalRequests",
    args: [address as `0x${string}`],
  });
  const reqRes = await fetchJsonSafe<{ result?: string }>(rpc, 4000, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to: LIDO_QUEUE_ADDR, data: reqData }, "latest"],
    }),
  });
  if (!reqRes?.result || reqRes.result === "0x") return null;

  let reqIds: readonly bigint[] = [];
  try {
    reqIds = decodeFunctionResult({
      abi: LIDO_QUEUE_ABI,
      functionName: "getWithdrawalRequests",
      data: reqRes.result as `0x${string}`,
    });
  } catch {
    return null;
  }
  if (!reqIds.length) return null;

  const slicedIds = [...reqIds.slice(0, 20)];
  const statusData = encodeFunctionData({
    abi: LIDO_QUEUE_ABI,
    functionName: "getWithdrawalStatus",
    args: [slicedIds],
  });
  const lastCkptData = encodeFunctionData({
    abi: LIDO_QUEUE_ABI,
    functionName: "getLastCheckpointIndex",
  });

  const [statusHex, lastCkptHex] = await ethCallBatch(rpc, [
    { to: LIDO_QUEUE_ADDR, data: statusData },
    { to: LIDO_QUEUE_ADDR, data: lastCkptData },
  ]);
  if (!statusHex || statusHex === "0x") return null;

  type StatusRow = {
    amountOfStETH: bigint;
    isFinalized: boolean;
    isClaimed: boolean;
  };
  let statuses: readonly StatusRow[] = [];
  try {
    statuses = decodeFunctionResult({
      abi: LIDO_QUEUE_ABI,
      functionName: "getWithdrawalStatus",
      data: statusHex as `0x${string}`,
    });
  } catch {
    return null;
  }

  const readyIds: bigint[] = [];
  let readyWei = 0n;
  let pendingWei = 0n;
  statuses.forEach((s, i) => {
    if (s.isClaimed) return;
    if (s.isFinalized) {
      readyIds.push(slicedIds[i]);
      readyWei += s.amountOfStETH;
    } else {
      pendingWei += s.amountOfStETH;
    }
  });

  if (readyWei === 0n && pendingWei === 0n) return null;

  const ethPrice = prices.ethereum || 1400;
  const readyEth = Number(readyWei) / 1e18;
  const pendingEth = Number(pendingWei) / 1e18;
  const totalUsd = (readyEth + pendingEth) * ethPrice;

  // Compute checkpoint hints so DustZero can submit 1-click claimWithdrawals directly!
  let hints: string[] | undefined;
  if (readyIds.length > 0 && lastCkptHex && lastCkptHex !== "0x") {
    try {
      const lastIndex = BigInt(lastCkptHex.slice(0, 66));
      if (lastIndex > 0n) {
        const sortedIds = [...readyIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const hintsData = encodeFunctionData({
          abi: LIDO_QUEUE_ABI,
          functionName: "findCheckpointHints",
          args: [sortedIds, 1n, lastIndex],
        });
        const hRes = await fetchJsonSafe<{ result?: string }>(rpc, 4000, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_call",
            params: [{ to: LIDO_QUEUE_ADDR, data: hintsData }, "latest"],
          }),
        });
        if (hRes?.result && hRes.result !== "0x") {
          const decoded = decodeFunctionResult({
            abi: LIDO_QUEUE_ABI,
            functionName: "findCheckpointHints",
            data: hRes.result as `0x${string}`,
          });
          if (decoded.length === sortedIds.length) {
            hints = decoded.map((x) => x.toString());
            readyIds.splice(0, readyIds.length, ...sortedIds);
          }
        }
      }
    } catch {
      // fallback to Lido portal link
    }
  }

  return {
    id: `lido-withdrawals:${address.toLowerCase()}`,
    protocol: "Lido stETH Withdrawal Queue",
    category: "staking",
    details:
      readyEth > 0
        ? `${readyEth.toFixed(4)} ETH finalized & ready to claim (${readyIds.length} NFT${readyIds.length === 1 ? "" : "s"})${pendingEth > 0 ? ` · ${pendingEth.toFixed(4)} ETH pending` : ""}`
        : `${pendingEth.toFixed(4)} ETH unstaking in Lido withdrawal queue`,
    usdValue: totalUsd,
    url: "https://stake.lido.fi/withdrawals/claim",
    claimAction:
      readyIds.length > 0 && hints
        ? {
            kind: "lido_claim",
            chainId: 1,
            chainName: "Ethereum",
            contractAddress: LIDO_QUEUE_ADDR,
            buttonLabel: `Claim ${readyEth.toFixed(4)} ETH (Lido)`,
            lidoRequestIds: readyIds.map((id) => id.toString()),
            lidoHints: hints,
          }
        : undefined,
  };
}

const SAFE_TX_CHAINS = [
  { prefix: "eth", name: "Ethereum", base: "https://safe-transaction-mainnet.safe.global", nativeSym: "ETH", priceKey: "ethereum" },
  { prefix: "matic", name: "Polygon", base: "https://safe-transaction-polygon.safe.global", nativeSym: "POL", priceKey: "polygon-ecosystem-token" },
  { prefix: "arb1", name: "Arbitrum", base: "https://safe-transaction-arbitrum.safe.global", nativeSym: "ETH", priceKey: "ethereum" },
  { prefix: "oeth", name: "Optimism", base: "https://safe-transaction-optimism.safe.global", nativeSym: "ETH", priceKey: "ethereum" },
  { prefix: "base", name: "Base", base: "https://safe-transaction-base.safe.global", nativeSym: "ETH", priceKey: "ethereum" },
] as const;

const ownedSafesCache = new Map<string, { ts: number; findings: EvmHiddenFinding[] }>();

/**
 * 7. Safe{Wallet} (Gnosis Safe) Owner Discovery across 5 major EVM chains (100% Free!)
 * Finds forgotten multisigs & smart accounts where this EOA is a signer, checks balances,
 * and deduplicates against Polymarket proxy wallets so nothing is double-counted.
 */
async function probeOwnedGnosisSafes(
  address: string,
  prices: Record<string, number>,
  excludeAddrs: Set<string>
): Promise<EvmHiddenFinding[]> {
  const lower = address.toLowerCase();
  const hit = ownedSafesCache.get(lower);
  if (hit && Date.now() - hit.ts < 90_000) {
    return hit.findings.filter((f) => !f.proxyAddress || !excludeAddrs.has(f.proxyAddress.toLowerCase()));
  }

  let checksum: string;
  try {
    checksum = getAddress(address);
  } catch {
    return [];
  }

  const findings: EvmHiddenFinding[] = [];
  // Stagger requests gently across chains to respect Safe Global's public per-second limiter
  for (const ch of SAFE_TX_CHAINS) {
    const owned = await fetchJsonSafe<{ safes?: string[] }>(
      `${ch.base}/api/v1/owners/${checksum}/safes/`,
      3500
    );
    const safes = (owned?.safes || []).filter((s) => !excludeAddrs.has(s.toLowerCase())).slice(0, 4);
    for (const safeAddr of safes) {
      await new Promise((r) => setTimeout(r, 120));
      const bals = await fetchJsonSafe<
        Array<{
          tokenAddress: string | null;
          balance: string;
          token?: { symbol?: string; decimals?: number } | null;
        }>
      >(`${ch.base}/api/v1/safes/${safeAddr}/balances/`, 3500);
      if (!Array.isArray(bals)) continue;

      let safeUsd = 0;
      const parts: string[] = [];
      for (const b of bals) {
        const raw = BigInt(b.balance || "0");
        if (raw <= 0n) continue;
        const isNative = !b.tokenAddress;
        const dec = isNative ? 18 : b.token?.decimals ?? 18;
        const sym = isNative ? ch.nativeSym : b.token?.symbol || "TOKEN";
        const amt = Number(raw) / 10 ** dec;
        const up = sym.toUpperCase();
        const px = isNative
          ? prices[ch.priceKey] || (ch.nativeSym === "ETH" ? 1400 : 0.15)
          : ["USDC", "USDC.E", "USDT", "DAI", "PUSD", "USDE", "FDUSD"].includes(up)
            ? 1
            : up === "WETH" || up === "STETH" || up === "CBETH"
              ? prices.ethereum || 1400
              : up === "WBTC" || up === "CBBTC"
                ? prices.bitcoin || 80000
                : 0;
        const usd = amt * px;
        if (usd >= 0.15) {
          safeUsd += usd;
          parts.push(`${amt < 0.01 ? amt.toFixed(5) : amt.toFixed(2)} ${sym}`);
        }
      }

      if (safeUsd >= 0.2) {
        findings.push({
          id: `safe:${ch.prefix}:${safeAddr.toLowerCase()}`,
          protocol: `Safe{Wallet} (${ch.name})`,
          category: "smart_wallet",
          details: `${parts.slice(0, 3).join(" · ")} inside owned Safe (${safeAddr.slice(0, 6)}…${safeAddr.slice(-4)})`,
          usdValue: safeUsd,
          url: `https://app.safe.global/home?safe=${ch.prefix}:${safeAddr}`,
          proxyAddress: safeAddr,
        });
      }
    }
    await new Promise((r) => setTimeout(r, 140));
  }

  ownedSafesCache.set(lower, { ts: Date.now(), findings });
  return findings;
}

const BLUR_POOL_ETH = "0x0000000000A39bb272e79075ade125fd351887Ac" as const;
const EIGENLAYER_DELEGATION = "0x39053D51B77DC0d36036Fc1fCc8Cb819df8Ef37A" as const;
const UNIV3_MANAGERS: Array<{ chainId: number; name: string; rpc: string; nfpm: `0x${string}` }> = [
  { chainId: 1, name: "Ethereum", rpc: "https://ethereum-rpc.publicnode.com", nfpm: "0xC36442b4a4522E871399CD717aBDD847Ab11FE88" },
  { chainId: 42161, name: "Arbitrum", rpc: "https://arbitrum-one-rpc.publicnode.com", nfpm: "0xC36442b4a4522E871399CD717aBDD847Ab11FE88" },
  { chainId: 10, name: "Optimism", rpc: "https://optimism-rpc.publicnode.com", nfpm: "0xC36442b4a4522E871399CD717aBDD847Ab11FE88" },
  { chainId: 137, name: "Polygon", rpc: "https://polygon-bor-rpc.publicnode.com", nfpm: "0xC36442b4a4522E871399CD717aBDD847Ab11FE88" },
  { chainId: 8453, name: "Base", rpc: "https://base-rpc.publicnode.com", nfpm: "0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1" },
];

/**
 * Blur Bidding Pool ETH (Ethereum Mainnet, 100% free RPC) + 1-click withdraw(amount)!
 */
async function probeBlurPoolEth(
  address: string,
  prices: Record<string, number>
): Promise<EvmHiddenFinding | null> {
  try {
    const calldata = encodeFunctionData({
      abi: parseAbi(["function balanceOf(address user) view returns (uint256)"]),
      functionName: "balanceOf",
      args: [address as `0x${string}`],
    });
    const res = await fetchJsonSafe<{ result?: string }>(
      "https://ethereum-rpc.publicnode.com",
      3200,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: BLUR_POOL_ETH, data: calldata }, "latest"],
        }),
      }
    );
    if (!res?.result || res.result === "0x") return null;
    const wei = BigInt(res.result);
    const eth = Number(wei) / 1e18;
    if (eth < 0.0005) return null;
    const usd = eth * (prices.ethereum || 1500);
    return {
      id: `blur-pool:${address.toLowerCase()}`,
      protocol: "Blur Bidding Pool",
      category: "rewards",
      details: `${eth.toFixed(4)} ETH sitting in Blur bid pool — 1-click withdraw ready`,
      usdValue: usd,
      url: "https://blur.io/portfolio/bids",
      claimAction: {
        kind: "blur_withdraw",
        chainId: 1,
        chainName: "Ethereum",
        contractAddress: BLUR_POOL_ETH,
        amountWei: wei.toString(),
        buttonLabel: `Withdraw ${eth.toFixed(4)} ETH`,
      },
    };
  } catch {
    return null;
  }
}

/**
 * EigenLayer Queued / Claimable Restaking Withdrawals (Ethereum Mainnet, 100% free RPC).
 */
async function probeEigenLayerWithdrawals(address: string): Promise<EvmHiddenFinding | null> {
  try {
    const eigenAbi = [
      {
        name: "getQueuedWithdrawals",
        type: "function",
        stateMutability: "view",
        inputs: [{ name: "staker", type: "address" }],
        outputs: [
          {
            name: "",
            type: "tuple[]",
            components: [
              { name: "staker", type: "address" },
              { name: "delegatedTo", type: "address" },
              { name: "withdrawer", type: "address" },
              { name: "nonce", type: "uint256" },
              { name: "startBlock", type: "uint32" },
              { name: "strategies", type: "address[]" },
              { name: "scaledShares", type: "uint256[]" },
            ],
          },
          { name: "", type: "uint256[][]" },
        ],
      },
    ] as const;

    const calldata = encodeFunctionData({
      abi: eigenAbi,
      functionName: "getQueuedWithdrawals",
      args: [address as `0x${string}`],
    });
    const res = await fetchJsonSafe<{ result?: string }>(
      "https://ethereum-rpc.publicnode.com",
      3500,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: EIGENLAYER_DELEGATION, data: calldata }, "latest"],
        }),
      }
    );
    if (!res?.result || res.result === "0x") return null;
    const [withdrawals] = decodeFunctionResult({
      abi: eigenAbi,
      functionName: "getQueuedWithdrawals",
      data: res.result as `0x${string}`,
    });
    if (!withdrawals || withdrawals.length === 0) return null;

    return {
      id: `eigenlayer-queued:${address.toLowerCase()}`,
      protocol: "EigenLayer Withdrawal Queue",
      category: "staking",
      details: `${withdrawals.length} queued restaking withdrawal${withdrawals.length === 1 ? "" : "s"} awaiting completion on EigenLayer`,
      usdValue: 0,
      url: "https://app.eigenlayer.xyz/restake",
    };
  } catch {
    return null;
  }
}

/**
 * Uniswap v3 Uncollected LP Fees (`tokensOwed0 / tokensOwed1`) across 5 major chains (100% free RPC).
 * Surfaces forgotten fees left behind inside position NFTs even after LP liquidity was withdrawn!
 */
async function probeUniswapV3UncollectedFees(address: string): Promise<EvmHiddenFinding[]> {
  const balAbi = parseAbi(["function balanceOf(address owner) view returns (uint256)"]);
  const idxAbi = parseAbi([
    "function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)",
  ]);
  const posAbi = [
    {
      name: "positions",
      type: "function",
      stateMutability: "view",
      inputs: [{ name: "tokenId", type: "uint256" }],
      outputs: [
        { name: "nonce", type: "uint96" },
        { name: "operator", type: "address" },
        { name: "token0", type: "address" },
        { name: "token1", type: "address" },
        { name: "fee", type: "uint24" },
        { name: "tickLower", type: "int24" },
        { name: "tickUpper", type: "int24" },
        { name: "liquidity", type: "uint128" },
        { name: "feeGrowthInside0LastX128", type: "uint256" },
        { name: "feeGrowthInside1LastX128", type: "uint256" },
        { name: "tokensOwed0", type: "uint128" },
        { name: "tokensOwed1", type: "uint128" },
      ],
    },
  ] as const;

  const balData = encodeFunctionData({
    abi: balAbi,
    functionName: "balanceOf",
    args: [address as `0x${string}`],
  });

  const results = await Promise.all(
    UNIV3_MANAGERS.map(async (m) => {
      try {
        const bRes = await fetchJsonSafe<{ result?: string }>(m.rpc, 2800, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_call",
            params: [{ to: m.nfpm, data: balData }, "latest"],
          }),
        });
        if (!bRes?.result || bRes.result === "0x") return null;
        const count = Number(BigInt(bRes.result));
        if (!Number.isFinite(count) || count <= 0) return null;

        const checkCount = Math.min(count, 6);
        const idxBatch = Array.from({ length: checkCount }, (_, i) => ({
          jsonrpc: "2.0",
          id: i + 1,
          method: "eth_call",
          params: [
            {
              to: m.nfpm,
              data: encodeFunctionData({
                abi: idxAbi,
                functionName: "tokenOfOwnerByIndex",
                args: [address as `0x${string}`, BigInt(i)],
              }),
            },
            "latest",
          ],
        }));
        const idsRes = await fetchJsonSafe<Array<{ id?: number; result?: string }>>(m.rpc, 3000, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(idxBatch),
        });
        if (!Array.isArray(idsRes)) return null;
        const tokenIds = idsRes
          .filter((r) => r.result && r.result !== "0x")
          .map((r) => BigInt(r.result!));
        if (tokenIds.length === 0) return null;

        const posBatch = tokenIds.map((id, i) => ({
          jsonrpc: "2.0",
          id: i + 1,
          method: "eth_call",
          params: [
            {
              to: m.nfpm,
              data: encodeFunctionData({
                abi: posAbi,
                functionName: "positions",
                args: [id],
              }),
            },
            "latest",
          ],
        }));
        const posRes = await fetchJsonSafe<Array<{ id?: number; result?: string }>>(m.rpc, 3200, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(posBatch),
        });
        if (!Array.isArray(posRes)) return null;

        let owedCount = 0;
        for (const r of posRes) {
          if (!r.result || r.result === "0x") continue;
          const decoded = decodeFunctionResult({
            abi: posAbi,
            functionName: "positions",
            data: r.result as `0x${string}`,
          });
          if (decoded[10] > 0n || decoded[11] > 0n) owedCount++;
        }
        if (owedCount === 0) return null;

        return {
          id: `univ3-owed:${m.chainId}:${address.toLowerCase()}`,
          protocol: `Uniswap v3 Uncollected Fees (${m.name})`,
          category: "rewards" as const,
          details: `${owedCount} LP position${owedCount === 1 ? "" : "s"} with uncollected fees (tokensOwed > 0) — collect on Uniswap`,
          usdValue: 0,
          url: "https://app.uniswap.org/positions",
        };
      } catch {
        return null;
      }
    })
  );

  return results.filter((x): x is NonNullable<typeof x> => x !== null);
}

/**
 * Pendle v2 Open / Expired PT, YT & LP Positions across all chains (100% free official Pendle API).
 */
async function probePendlePositions(address: string): Promise<EvmHiddenFinding | null> {
  try {
    const data = await fetchJsonSafe<{
      positions?: Array<{
        chainId?: number;
        totalOpen?: number;
        openPositions?: Array<{
          pt?: { valuation?: number };
          yt?: { valuation?: number };
          lp?: { valuation?: number };
        }>;
      }>;
    }>(`https://api-v2.pendle.finance/core/v1/dashboard/positions/database/${address}`, 4000);
    if (!Array.isArray(data?.positions)) return null;

    let openCount = 0;
    let totalVal = 0;
    for (const chainPos of data.positions) {
      for (const op of chainPos.openPositions || []) {
        const val =
          Number(op.pt?.valuation || 0) +
          Number(op.yt?.valuation || 0) +
          Number(op.lp?.valuation || 0);
        if (val >= 0.5) {
          openCount++;
          totalVal += val;
        }
      }
    }
    if (openCount === 0) return null;

    return {
      id: `pendle-positions:${address.toLowerCase()}`,
      protocol: "Pendle Finance (PT / YT / LP)",
      category: "staking",
      details: `${openCount} active or matured Pendle position${openCount === 1 ? "" : "s"} (~$${totalVal.toFixed(2)}) — check expired PT/YT redeem`,
      // Keep usdValue 0 so we never double-count with Rabby's DeFi protocol total
      usdValue: 0,
      url: "https://app.pendle.finance/trade/dashboard/positions",
    };
  } catch {
    return null;
  }
}

/**
 * Unified 100% FREE Hidden EVM App-Layer Scanner.
 * Uncovers balances invisible to standard wallet trackers:
 * Polymarket Proxy Safe, Blur Bidding Pool, Owned Gnosis Safes (5 chains),
 * Lido & EigenLayer Withdrawal Queues, Uniswap v3 Uncollected Fees, Pendle PT/YT/LP,
 * zkSync Lite v1, Lighter, dYdX v4, Orderly, Morpho Blue, Layer3 Staking, SuperChain Safe.
 */
export async function scanEvmHiddenPositions(
  address: string
): Promise<EvmHiddenFinding[]> {
  const prices = await getCorePrices();
  const [pm, zkl, perps, morpho, vaults, lido, blur, eigen, uniFees, pendle] = await Promise.all([
    probePolymarket(address),
    probeZkSyncLite(address, prices),
    probePerpDexes(address),
    probeMorphoBlue(address),
    probeOnChainVaults(address, prices),
    probeLidoWithdrawals(address, prices),
    probeBlurPoolEth(address, prices),
    probeEigenLayerWithdrawals(address),
    probeUniswapV3UncollectedFees(address),
    probePendlePositions(address),
  ]);

  const excludeSafes = new Set<string>();
  if (pm?.proxyAddress) excludeSafes.add(pm.proxyAddress.toLowerCase());
  for (const v of vaults) {
    if (v.proxyAddress) excludeSafes.add(v.proxyAddress.toLowerCase());
  }
  const ownedSafes = await probeOwnedGnosisSafes(address, prices, excludeSafes);

  const all: EvmHiddenFinding[] = [
    ...(pm ? [pm] : []),
    ...(blur ? [blur] : []),
    ...ownedSafes,
    ...(lido ? [lido] : []),
    ...(eigen ? [eigen] : []),
    ...(pendle ? [pendle] : []),
    ...uniFees,
    ...(zkl ? [zkl] : []),
    ...perps,
    ...(morpho ? [morpho] : []),
    ...vaults,
  ];

  all.sort((a, b) => b.usdValue - a.usdValue);
  return all;
}

const STUCK_NONCE_CHAINS: Array<{
  chainId: number;
  name: string;
  rpc: string;
  explorerAddr: string;
}> = [
  {
    chainId: 1,
    name: "Ethereum",
    rpc: "https://ethereum-rpc.publicnode.com",
    explorerAddr: "https://etherscan.io/address/",
  },
  {
    chainId: 42161,
    name: "Arbitrum",
    rpc: "https://arbitrum-one-rpc.publicnode.com",
    explorerAddr: "https://arbiscan.io/address/",
  },
  {
    chainId: 8453,
    name: "Base",
    rpc: "https://base-rpc.publicnode.com",
    explorerAddr: "https://basescan.org/address/",
  },
  {
    chainId: 10,
    name: "Optimism",
    rpc: "https://optimism-rpc.publicnode.com",
    explorerAddr: "https://optimistic.etherscan.io/address/",
  },
  {
    chainId: 137,
    name: "Polygon",
    rpc: "https://polygon-bor-rpc.publicnode.com",
    explorerAddr: "https://polygonscan.com/address/",
  },
  {
    chainId: 56,
    name: "BNB Chain",
    rpc: "https://bsc-rpc.publicnode.com",
    explorerAddr: "https://bscscan.com/address/",
  },
];

/**
 * Detects stuck/pending EVM transactions in the mempool (`pendingNonce > latestNonce`)
 * across the 6 highest-traffic EVM networks using 100% free public RPC calls.
 * A single stuck nonce blocks every subsequent swap or bridge on that network!
 */
export async function scanEvmStuckNonces(address: string): Promise<StuckNonceItem[]> {
  const results = await Promise.all(
    STUCK_NONCE_CHAINS.map(async (c) => {
      const res = await fetchJsonSafe<Array<{ id?: number; result?: string }>>(c.rpc, 3200, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify([
          { jsonrpc: "2.0", id: 1, method: "eth_getTransactionCount", params: [address, "latest"] },
          { jsonrpc: "2.0", id: 2, method: "eth_getTransactionCount", params: [address, "pending"] },
        ]),
      });
      if (!Array.isArray(res)) return null;
      const latestHex = res.find((x) => x.id === 1)?.result;
      const pendingHex = res.find((x) => x.id === 2)?.result;
      if (!latestHex || !pendingHex) return null;
      try {
        const latestNonce = Number(BigInt(latestHex));
        const pendingNonce = Number(BigInt(pendingHex));
        if (
          Number.isFinite(latestNonce) &&
          Number.isFinite(pendingNonce) &&
          pendingNonce > latestNonce
        ) {
          return {
            chainId: c.chainId,
            chainName: c.name,
            latestNonce,
            pendingNonce,
            stuckCount: pendingNonce - latestNonce,
            explorerAddr: `${c.explorerAddr}${address}`,
          } satisfies StuckNonceItem;
        }
      } catch {
        // ignore malformed nonce hex
      }
      return null;
    })
  );

  return results.filter((x): x is NonNullable<typeof x> => x !== null);
}

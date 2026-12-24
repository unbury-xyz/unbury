import { bech32 } from "bech32";
import {
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  keccak256,
  parseAbi,
  toBytes,
  toHex,
} from "viem";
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
 * 3. Lighter Perp DEX + dYdX v4 + Vertex Protocol + Orderly Network (Exact L2 USDC!)
 *    + Avantis (Base) + Gains gTrade (Arb/Base/Poly) + Synthetix V3 Account NFTs
 */
const ORDERLY_L2_RPC = "https://rpc.orderly.network";
const ORDERLY_LEDGER = "0x6F7a338F2aA472838dEFD3283eB360d4Dff5D203";
const ORDERLY_USDC_HASH =
  "0xd6aca1be9729c13d677335161321649cccae6a591554772516700f986f942eaa";
const ORDERLY_EVM_BROKERS = [
  "woofi_pro",
  "logx",
  "vooi",
  "orderly",
  "sharpe_ai",
  "what_exchange",
  "emdx",
  "ascendex",
  "kodiak",
  "bgsc",
  "raydium",
  "bookx",
  "bitoro",
  "eliteness",
] as const;

const ORDERLY_BATCH_BAL_ABI = [
  {
    name: "batchGetUserBalance",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "accountIds", type: "bytes32[]" }],
    outputs: [
      {
        name: "userBalances",
        type: "tuple[]",
        components: [
          { name: "accountId", type: "bytes32" },
          { name: "brokerHash", type: "bytes32" },
          { name: "userAddress", type: "address" },
          {
            name: "tokenBalances",
            type: "tuple[]",
            components: [
              { name: "tokenHash", type: "bytes32" },
              { name: "balance", type: "int128" },
              { name: "frozenBalance", type: "int128" },
            ],
          },
        ],
      },
    ],
  },
] as const;

async function probeOrderlyEvmExactBalances(address: string): Promise<EvmHiddenFinding | null> {
  try {
    const accountIds = ORDERLY_EVM_BROKERS.map((broker) =>
      keccak256(
        encodeAbiParameters(
          [{ type: "address" }, { type: "bytes32" }],
          [address as `0x${string}`, keccak256(toHex(broker))]
        )
      )
    );
    const calldata = encodeFunctionData({
      abi: ORDERLY_BATCH_BAL_ABI,
      functionName: "batchGetUserBalance",
      args: [accountIds],
    });
    const res = await fetchJsonSafe<{ result?: string }>(ORDERLY_L2_RPC, 4500, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: ORDERLY_LEDGER, data: calldata }, "latest"],
      }),
    });
    if (!res?.result || res.result === "0x") return null;
    const rows = decodeFunctionResult({
      abi: ORDERLY_BATCH_BAL_ABI,
      functionName: "batchGetUserBalance",
      data: res.result as `0x${string}`,
    });
    let totalUsdc = 0;
    const parts: string[] = [];
    rows.forEach((row, idx) => {
      const broker = ORDERLY_EVM_BROKERS[idx] || "orderly";
      for (const tb of row.tokenBalances || []) {
        const sum = BigInt(tb.balance) + BigInt(tb.frozenBalance);
        if (sum === 0n) continue;
        if (tb.tokenHash.toLowerCase() === ORDERLY_USDC_HASH) {
          const usdc = Number(sum) / 1e6;
          if (usdc >= 0.05) {
            totalUsdc += usdc;
            parts.push(`${broker}: ${usdc.toFixed(2)} USDC`);
          }
        }
      }
    });
    if (totalUsdc < 0.05) return null;
    return {
      id: `orderly-evm:${address.toLowerCase()}`,
      protocol: "Orderly Network (Perps)",
      category: "perp_dex",
      details: `${parts.slice(0, 3).join(" · ")} on Orderly L2 Ledger`,
      usdValue: totalUsdc,
      url: "https://pro.woofi.com",
    };
  } catch {
    return null;
  }
}

async function probeVertexProtocol(address: string): Promise<EvmHiddenFinding | null> {
  try {
    const addrHex = address.toLowerCase().replace(/^0x/, "");
    const defaultSuffix = Buffer.from("default").toString("hex").padEnd(24, "0");
    const subaccount = `0x${addrHex}${defaultSuffix}`;
    const res = await fetchJsonSafe<{
      data?: {
        exists?: boolean;
        healths?: Array<{ assets?: string; liabilities?: string }>;
      };
    }>("https://gateway.prod.vertexprotocol.com/v1/query", 4200, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "subaccount_info", subaccount }),
    });
    const d = res?.data;
    if (!d?.exists) return null;
    const assetsX18 = BigInt(d.healths?.[0]?.assets || "0");
    const liabX18 = BigInt(d.healths?.[0]?.liabilities || "0");
    const eqUsd = Number(assetsX18 - liabX18) / 1e18;
    if (!Number.isFinite(eqUsd) || eqUsd < 0.1) return null;
    return {
      id: `vertex:${address.toLowerCase()}`,
      protocol: "Vertex Protocol (Arbitrum)",
      category: "perp_dex",
      details: `$${eqUsd.toFixed(2)} net Perp/Spot subaccount equity`,
      usdValue: eqUsd,
      url: "https://app.vertexprotocol.com/portfolio/overview",
    };
  } catch {
    return null;
  }
}

async function probePerpDexes(address: string): Promise<EvmHiddenFinding[]> {
  const findings: EvmHiddenFinding[] = [];
  const p = padAddr(address);

  const [lighter, dydx, vertex, orderlyExact, avantis, gainsArb, gainsBase, snxOp, snxBase] =
    await Promise.all([
      fetchJsonSafe<{ accounts?: Array<{ total_asset_value?: string; collateral?: string }> }>(
        `https://mainnet.zklighter.elliot.ai/api/v1/account?by=l1_address&value=${encodeURIComponent(address)}`,
        4000
      ),
      fetchJsonSafe<{ subaccounts?: Array<{ equity?: string }> }>(
        `https://indexer.dydx.trade/v4/addresses/${encodeURIComponent(address)}`,
        3800
      ),
      probeVertexProtocol(address),
      probeOrderlyEvmExactBalances(address),
      fetchJsonSafe<{ positions?: unknown[]; limitOrders?: unknown[] }>(
        `https://core.avantisfi.com/user-data?trader=${encodeURIComponent(address)}`,
        3500
      ),
      fetchJsonSafe<unknown[]>(
        `https://backend-arbitrum.gains.trade/open-trades/${encodeURIComponent(address)}`,
        3500
      ),
      fetchJsonSafe<unknown[]>(
        `https://backend-base.gains.trade/open-trades/${encodeURIComponent(address)}`,
        3500
      ),
      ethCallBatch("https://optimism-rpc.publicnode.com", [
        { to: "0x0E429603D3Cb1DFae4E6F52Add5fE82d96d77Dac", data: `0x70a08231${p}` },
      ]),
      ethCallBatch("https://base-rpc.publicnode.com", [
        { to: "0x63f4Dd0434BEB5baeCD27F3778a909278d8cf5b8", data: `0x70a08231${p}` },
      ]),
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

  if (vertex) findings.push(vertex);
  if (orderlyExact) findings.push(orderlyExact);

  const avPos = (avantis?.positions?.length || 0) + (avantis?.limitOrders?.length || 0);
  if (avPos > 0) {
    findings.push({
      id: `avantis:${address.toLowerCase()}`,
      protocol: "Avantis Perps (Base)",
      category: "perp_dex",
      details: `${avPos} open position(s)/limit order(s) on Base`,
      usdValue: 0,
      url: "https://www.avantisfi.com/trade",
    });
  }

  const gainsCount =
    (Array.isArray(gainsArb) ? gainsArb.length : 0) +
    (Array.isArray(gainsBase) ? gainsBase.length : 0);
  if (gainsCount > 0) {
    findings.push({
      id: `gtrade:${address.toLowerCase()}`,
      protocol: "Gains Network / gTrade",
      category: "perp_dex",
      details: `${gainsCount} active open trade(s) across Arbitrum/Base`,
      usdValue: 0,
      url: "https://gains.trade/trading",
    });
  }

  const snxTotal = Number(parseHexUint(snxOp[0])) + Number(parseHexUint(snxBase[0]));
  if (snxTotal > 0) {
    findings.push({
      id: `snx-v3:${address.toLowerCase()}`,
      protocol: "Synthetix V3 Account NFT",
      category: "perp_dex",
      details: `${snxTotal} Synthetix V3 account(s) on Optimism/Base — check collateral & margin`,
      usdValue: 0,
      url: "https://liquidity.synthetix.io",
    });
  }

  return findings;
}

/**
 * 3B. ZetaHub (ZetaChain Cosmos Layer `zeta1...` derived from EVM address)
 * Rabby only inspects the EVM side and completely misses ZetaHub delegations/unbonding/rewards!
 */
async function probeZetaHub(
  address: string,
  prices: Record<string, number>
): Promise<EvmHiddenFinding | null> {
  try {
    const clean = address.toLowerCase().replace(/^0x/, "");
    const zetaAddr = bech32.encode("zeta", bech32.toWords(Uint8Array.from(Buffer.from(clean, "hex"))));
    const lcds = [
      "https://zetachain-rest.publicnode.com",
      "https://zetachain.blockpi.network/lcd/v1/public",
    ];
    for (const lcd of lcds) {
      const [delRes, unbRes, rewRes] = await Promise.all([
        fetchJsonSafe<{ delegation_responses?: Array<{ balance?: { amount?: string } }> }>(
          `${lcd}/cosmos/staking/v1beta1/delegations/${zetaAddr}`,
          3800
        ),
        fetchJsonSafe<{
          unbonding_responses?: Array<{ entries?: Array<{ balance?: string }> }>;
        }>(`${lcd}/cosmos/staking/v1beta1/delegators/${zetaAddr}/unbonding_delegations`, 3800),
        fetchJsonSafe<{ total?: Array<{ denom?: string; amount?: string }> }>(
          `${lcd}/cosmos/distribution/v1beta1/delegators/${zetaAddr}/rewards`,
          3800
        ),
      ]);
      if (!delRes && !unbRes && !rewRes) continue;
      let stakedRaw = 0n;
      for (const d of delRes?.delegation_responses || []) {
        stakedRaw += BigInt(d.balance?.amount || "0");
      }
      let unbRaw = 0n;
      for (const u of unbRes?.unbonding_responses || []) {
        for (const e of u.entries || []) unbRaw += BigInt(e.balance || "0");
      }
      let rewRaw = 0n;
      for (const t of rewRes?.total || []) {
        if (t.denom === "azeta") {
          rewRaw += BigInt(String(t.amount || "0").split(".")[0] || "0");
        }
      }
      const totalZeta = Number(stakedRaw + unbRaw + rewRaw) / 1e18;
      if (totalZeta < 0.1) return null;
      const usd = totalZeta * (prices.zetachain || 0.25);
      if (usd < 0.05) return null;
      const parts: string[] = [];
      if (stakedRaw > 0n) parts.push(`${(Number(stakedRaw) / 1e18).toFixed(2)} ZETA staked`);
      if (unbRaw > 0n) parts.push(`${(Number(unbRaw) / 1e18).toFixed(2)} unbonding`);
      if (rewRaw > 0n) parts.push(`+${(Number(rewRaw) / 1e18).toFixed(3)} rewards`);
      return {
        id: `zetahub:${zetaAddr}`,
        protocol: "ZetaHub (ZetaChain Cosmos Staking)",
        category: "staking",
        details: `${parts.join(" · ")} (${zetaAddr.slice(0, 10)}…${zetaAddr.slice(-4)})`,
        usdValue: usd,
        url: "https://hub.zetachain.com/stake",
      };
    }
    return null;
  } catch {
    return null;
  }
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
 * 5. On-Chain Hidden Pools & Smart Accounts:
 *    Layer3 L3 Staking, Galxe GAL/G Staking, SuperChain Safe (OP), Abstract Global Wallet (AGW),
 *    HyperLend (HyperEVM), and Berachain Soulbound BGT (1:1 redeemable for BERA).
 *    (Blur Bidding Pool lives exclusively in `probeBlurPoolEth` with 1-click withdraw to avoid double-counting!)
 */
async function probeOnChainVaults(
  address: string,
  prices: Record<string, number>
): Promise<EvmHiddenFinding[]> {
  const findings: EvmHiddenFinding[] = [];
  const p = padAddr(address);
  const galxeCall = encodeFunctionData({
    abi: parseAbi(["function getStakeAmount(address) view returns (uint256)"]),
    functionName: "getStakeAmount",
    args: [address as `0x${string}`],
  });
  const agwSalt = keccak256(toBytes(address));
  const agwCall = encodeFunctionData({
    abi: parseAbi(["function getAddressForSalt(bytes32) view returns (address)"]),
    functionName: "getAddressForSalt",
    args: [agwSalt],
  });
  const hyperLendAbi = parseAbi([
    "function getUserAccountData(address) view returns (uint256,uint256,uint256,uint256,uint256,uint256)",
  ]);
  const hyperLendCall = encodeFunctionData({
    abi: hyperLendAbi,
    functionName: "getUserAccountData",
    args: [address as `0x${string}`],
  });

  const [ethRes, opRes, absAgwRes, hyperLendRes, beraBgtRes] = await Promise.all([
    ethCallBatch("https://ethereum-rpc.publicnode.com", [
      // Layer3 L3 Staking stakers(user) -> first uint256 is staked amount
      { to: "0x8E02d37b6Cad86039BDd11095b8c879B907F7D10", data: `0x9168ae72${p}` },
      // Galxe GAL/G Staking contracts
      { to: "0x8E7f4B28995bbD8C66fC64aE187B2Ff43532b5af", data: galxeCall },
      { to: "0x7bBE09E066077b3888432EedEC958F64B2E47239", data: galxeCall },
      { to: "0xf6CEE79e0F96e4A20A558766A7ca43950aB345C3", data: galxeCall },
    ]),
    ethCallBatch("https://optimism-rpc.publicnode.com", [
      // SuperChain Safe userSuperChainAccount(address) selector 0xf54e714c
      { to: "0x1Ee397850c3CA629d965453B3cF102E9A8806Ded", data: `0xf54e714c${p}` },
    ]),
    fetchJsonSafe<{ result?: string }>("https://api.mainnet.abs.xyz", 3500, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: "0x9B947df68D35281C972511B3E7BC875926f26C1A", data: agwCall }, "latest"],
      }),
    }),
    fetchJsonSafe<{ result?: string }>("https://rpc.hyperliquid.xyz/evm", 3500, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: "0x00A89d7a5A02160f20150EbEA7a2b5E4879A1A8b", data: hyperLendCall }, "latest"],
      }),
    }),
    fetchJsonSafe<{ result?: string }>("https://rpc.berachain.com", 3200, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: "0x656b95E550C07a9ffe548bd4085c72418Ceb1dba", data: `0x70a08231${p}` }, "latest"],
      }),
    }),
  ]);

  const l3Staked = Number(parseHexUint(ethRes[0])) / 1e18;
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

  const galStaked =
    (Number(parseHexUint(ethRes[1])) +
      Number(parseHexUint(ethRes[2])) +
      Number(parseHexUint(ethRes[3]))) /
    1e18;
  if (galStaked >= 1) {
    const gPx = prices["g-token"] || 0.015;
    const galUsd = galStaked * gPx;
    if (galUsd >= 0.2 || galStaked >= 25) {
      findings.push({
        id: `galxe-staking:${address.toLowerCase()}`,
        protocol: "Galxe (GAL / G) Staking",
        category: "staking",
        details: `${galStaked.toLocaleString("en-US", { maximumFractionDigits: 1 })} G/GAL staked on Ethereum`,
        usdValue: galUsd,
        url: "https://app.galxe.com/staking",
      });
    }
  }

  // HyperLend (HyperEVM Aave V3 fork missed by Rabby)
  if (hyperLendRes?.result && hyperLendRes.result !== "0x" && hyperLendRes.result.length >= 130) {
    try {
      const dec = decodeFunctionResult({
        abi: hyperLendAbi,
        functionName: "getUserAccountData",
        data: hyperLendRes.result as `0x${string}`,
      });
      const collUsd = Number(dec[0]) / 1e8;
      const debtUsd = Number(dec[1]) / 1e8;
      const netUsd = Math.max(0, collUsd - debtUsd);
      if (netUsd >= 0.25) {
        findings.push({
          id: `hyperlend:${address.toLowerCase()}`,
          protocol: "HyperLend (HyperEVM)",
          category: "staking",
          details: `$${collUsd.toFixed(2)} collateral · $${debtUsd.toFixed(2)} debt (net $${netUsd.toFixed(2)})`,
          usdValue: netUsd,
          url: "https://app.hyperlend.finance",
        });
      }
    } catch {
      // ignore decode error
    }
  }

  // Berachain Soulbound BGT (1:1 redeemable for BERA)
  const bgtAmt = Number(parseHexUint(beraBgtRes?.result || null)) / 1e18;
  if (bgtAmt >= 0.05) {
    const bgtUsd = bgtAmt * (prices["berachain-bera"] || 2.0);
    if (bgtUsd >= 0.15) {
      findings.push({
        id: `bera-bgt:${address.toLowerCase()}`,
        protocol: "Berachain BGT (Redeemable 1:1 BERA)",
        category: "rewards",
        details: `${bgtAmt.toFixed(4)} soulbound BGT redeemable 1:1 for BERA`,
        usdValue: bgtUsd,
        url: "https://hub.berachain.com/redeem",
      });
    }
  }

  // Abstract Global Wallet (AGW) Smart Account + Optimism SuperChain Safe
  const agwHex = absAgwRes?.result;
  if (agwHex && agwHex.length >= 66) {
    const agwAddr = `0x${agwHex.slice(26, 66)}`;
    if (EVM_ADDR_RE.test(agwAddr) && !/^0x0+$/.test(agwAddr)) {
      const [balRes, rb] = await Promise.all([
        fetchJsonSafe<{ result?: string }>("https://api.mainnet.abs.xyz", 3200, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_getBalance",
            params: [agwAddr, "latest"],
          }),
        }),
        fetchJsonSafe<{ total_usd_value?: number }>(
          `https://api.rabby.io/v1/user/total_balance?id=${agwAddr}`,
          3500
        ),
      ]);
      const agwEth = Number(parseHexUint(balRes?.result || null)) / 1e18;
      const agwUsd = Math.max(agwEth * (prices.ethereum || 1400), Number(rb?.total_usd_value || 0));
      if (agwUsd >= 0.25) {
        findings.push({
          id: `agw:${agwAddr.toLowerCase()}`,
          protocol: "Abstract Global Wallet (AGW)",
          category: "smart_wallet",
          details: `$${agwUsd.toFixed(2)} inside Abstract smart account (${agwAddr.slice(0, 6)}…${agwAddr.slice(-4)})`,
          usdValue: agwUsd,
          url: `https://abscan.org/address/${agwAddr}`,
          proxyAddress: agwAddr,
        });
      }
    }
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
          details: `${scEth.toFixed(5)} ETH on linked Optimism Safe ${scAddr}. Check signing threshold. Excluded from personal totals.`,
          usdValue: 0,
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
  "function getClaimableEther(uint256[] _requestIds, uint256[] _hints) view returns (uint256[])",
]);

// Keep individual ABI calls small while grouping each round into one JSON-RPC batch.
const LIDO_BATCH = 20;
const LIDO_LIMIT = 500;
export async function probeLidoWithdrawals(
  address: string,
  prices: Record<string, number>,
  issues: string[] = []
): Promise<EvmHiddenFinding | null> {
  const rpc = "https://ethereum-rpc.publicnode.com";
  const call = (data: string) => ({ to: LIDO_QUEUE_ADDR, data });
  const issue = (message: string) => {
    if (!issues.includes(message)) issues.push(message);
  };
  const reqData = encodeFunctionData({
    abi: LIDO_QUEUE_ABI,
    functionName: "getWithdrawalRequests",
    args: [address as `0x${string}`],
  });
  const reqRes = await fetchJsonSafe<{ result?: `0x${string}` }>(rpc, 4000, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "eth_call", params: [call(reqData), "latest"],
    }),
  });
  let ids: bigint[];
  try {
    const all = decodeFunctionResult({
      abi: LIDO_QUEUE_ABI,
      functionName: "getWithdrawalRequests",
      data: reqRes?.result || "0x",
    });
    ids = Array.from(new Set(all)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  } catch {
    issue("Lido withdrawal list unavailable");
    return null;
  }
  if (!ids.length) return null;
  if (ids.length > LIDO_LIMIT) issue(`Lido checked ${LIDO_LIMIT} of ${ids.length} withdrawal requests`);
  const batches: bigint[][] = [];
  for (let i = 0; i < Math.min(ids.length, LIDO_LIMIT); i += LIDO_BATCH) {
    batches.push(ids.slice(i, i + LIDO_BATCH));
  }
  const [lastHex, ...statusRows] = await ethCallBatch(rpc, [
    call(encodeFunctionData({ abi: LIDO_QUEUE_ABI, functionName: "getLastCheckpointIndex" })),
    ...batches.map((batch) => call(encodeFunctionData({
      abi: LIDO_QUEUE_ABI, functionName: "getWithdrawalStatus", args: [batch],
    }))),
  ]);

  let pendingWei = 0n;
  const finalized: bigint[][] = [];
  for (const [i, batch] of batches.entries()) {
    try {
      const rows = decodeFunctionResult({
        abi: LIDO_QUEUE_ABI,
        functionName: "getWithdrawalStatus",
        data: statusRows[i] as `0x${string}`,
      });
      if (rows.length !== batch.length) throw new Error("Incomplete Lido batch");
      const ready: bigint[] = [];
      for (const [j, row] of rows.entries()) {
        if (row.isClaimed) continue;
        if (row.owner.toLowerCase() !== address.toLowerCase()) {
          issue("Lido withdrawal ownership changed during scan");
          continue;
        }
        if (row.isFinalized) ready.push(batch[j]);
        else pendingWei += row.amountOfStETH;
      }
      if (ready.length) finalized.push(ready);
    } catch {
      issue("Lido withdrawal statuses incomplete");
    }
  }

  // A finalized NFT's nominal stETH can differ from the ETH it actually pays.
  // Only include requests with a matching checkpoint and a positive queue quote.
  const last = parseHexUint(lastHex);
  const quoted: { ids: bigint[]; hints: readonly bigint[] }[] = [];
  if (finalized.length && last > 0n) {
    const hintRows = await ethCallBatch(rpc, finalized.map((batch) => call(encodeFunctionData({
      abi: LIDO_QUEUE_ABI, functionName: "findCheckpointHints", args: [batch, 1n, last],
    }))));
    for (const [i, batch] of finalized.entries()) {
      try {
        const hints = decodeFunctionResult({
          abi: LIDO_QUEUE_ABI, functionName: "findCheckpointHints", data: hintRows[i] as `0x${string}`,
        });
        if (hints.length !== batch.length || hints.some(h => h < 1n || h > last)) continue;
        quoted.push({ ids: batch, hints });
      } catch {
        // Count every unverified request below, including missing RPC batch members.
      }
    }
  }
  const readyIds: string[] = [];
  const readyHints: string[] = [];
  let readyWei = 0n;
  if (quoted.length) {
    const amountRows = await ethCallBatch(rpc, quoted.map(({ ids, hints }) => call(encodeFunctionData({
      abi: LIDO_QUEUE_ABI, functionName: "getClaimableEther", args: [ids, hints],
    }))));
    for (const [i, batch] of quoted.entries()) {
      try {
        const amounts = decodeFunctionResult({
          abi: LIDO_QUEUE_ABI, functionName: "getClaimableEther", data: amountRows[i] as `0x${string}`,
        });
        if (amounts.length !== batch.ids.length) continue;
        for (const [j, amount] of amounts.entries()) {
          if (amount <= 0n) continue;
          readyIds.push(batch.ids[j].toString());
          readyHints.push(batch.hints[j].toString());
          readyWei += amount;
        }
      } catch {
        // Keep successful batches. Failed quotations must never create a claim.
      }
    }
  }
  const unknown = finalized.reduce((n, batch) => n + batch.length, 0) - readyIds.length;
  if (unknown) issue(`Lido payout unverified for ${unknown} finalized request(s)`);
  if (!unknown && readyWei === 0n && pendingWei === 0n) return null;
  const ethPrice = prices.ethereum || 1400;
  const readyEth = Number(readyWei) / 1e18;
  const pendingStEth = Number(pendingWei) / 1e18;
  const readyUsd = readyEth * ethPrice;
  const lockedUsd = pendingStEth * ethPrice;
  const details = [
    readyWei ? `${readyEth.toFixed(4)} ETH ready to claim (${readyIds.length} NFT(s))` : "",
    pendingWei ? `${pendingStEth.toFixed(4)} stETH pending` : "",
    unknown ? `${unknown} finalized request(s) require payout verification` : "",
  ].filter(Boolean).join(" · ");
  return {
    id: `lido-withdrawals:${address.toLowerCase()}`,
    protocol: "Lido stETH Withdrawal Queue",
    category: "staking",
    details,
    usdValue: readyUsd + lockedUsd,
    readyUsd,
    lockedUsd,
    url: "https://stake.lido.fi/withdrawals/claim",
    claimAction: readyIds.length ? {
      kind: "lido_claim",
      chainId: 1,
      chainName: "Ethereum",
      contractAddress: LIDO_QUEUE_ADDR,
      buttonLabel: `Claim ${readyEth.toFixed(4)} ETH (Lido)`,
      lidoRequestIds: readyIds,
      lidoHints: readyHints,
    } : undefined,
  };
}

const SAFE_TX_CHAINS = [
  { prefix: "eth", name: "Ethereum", base: "https://safe-transaction-mainnet.safe.global" },
  { prefix: "matic", name: "Polygon", base: "https://safe-transaction-polygon.safe.global" },
  { prefix: "arb1", name: "Arbitrum", base: "https://safe-transaction-arbitrum.safe.global" },
  { prefix: "oeth", name: "Optimism", base: "https://safe-transaction-optimism.safe.global" },
  { prefix: "base", name: "Base", base: "https://safe-transaction-base.safe.global" },
] as const;

const ownedSafesCache = new Map<string, { ts: number; findings: EvmHiddenFinding[] }>();

// A signer may have only one vote in a multisig. Keep the Safe discoverable
// without assigning its assets to each signer or valuing arbitrary ERC-20 symbols.
export async function probeOwnedGnosisSafes(
  address: string,
  excludeAddrs: Set<string>,
  issues: string[] = []
): Promise<EvmHiddenFinding[]> {
  const lower = address.toLowerCase();
  const visible = (f: EvmHiddenFinding) => !excludeAddrs.has(f.id);
  const hit = ownedSafesCache.get(lower);
  if (hit && Date.now() - hit.ts < 90_000) return hit.findings.filter(visible);

  const checksum = getAddress(address);
  const findings: EvmHiddenFinding[] = [];
  const failures: string[] = [];
  for (const ch of SAFE_TX_CHAINS) {
    const owned = await fetchJsonSafe<{ safes?: string[] }>(
      `${ch.base}/api/v1/owners/${checksum}/safes/`, 3500
    );
    if (!Array.isArray(owned?.safes)) {
      failures.push(`Safe signer lookup unavailable on ${ch.name}`);
      continue;
    }
    const valid = owned.safes.filter(s => typeof s === "string" && EVM_ADDR_RE.test(s));
    if (valid.length !== owned.safes.length) failures.push(`Invalid Safe list on ${ch.name}`);
    const safes = [...new Set(valid.map(s => s.toLowerCase()))];
    // Bound expensive balance lookups, but keep links to other known accounts.
    if (safes.length > 4) failures.push(`Safe balances on ${ch.name} limited to 4 of ${safes.length}`);
    for (const [index, addr] of safes.entries()) {
      const safeAddr = getAddress(addr);
      let details = "Balances not checked";
      if (index < 4) {
        await new Promise((r) => setTimeout(r, 120));
        const bals = await fetchJsonSafe<Array<{ tokenAddress?: string | null; balance?: string }>>(
          `${ch.base}/api/v1/safes/${safeAddr}/balances/`, 3500
        );
        if (!Array.isArray(bals) || !bals.every(b => typeof b?.balance === "string" && /^\d+$/.test(b.balance))) {
          failures.push(`Safe balances unavailable on ${ch.name} for ${safeAddr}`);
          details = "Balances unavailable";
        } else {
          const assets = bals.filter(b => BigInt(b.balance!) > 0n);
          if (!assets.length) continue;
          details = `${assets.length} nonzero balance(s)`;
        }
      }
      findings.push({
        id: `safe:${ch.prefix}:${addr}`,
        protocol: `Safe{Wallet} (${ch.name})`,
        category: "smart_wallet",
        details: `Signer on Safe ${safeAddr} · ${details}. Check signing threshold. Excluded from personal totals.`,
        usdValue: 0,
        url: `https://app.safe.global/home?safe=${ch.prefix}:${safeAddr}`,
        proxyAddress: safeAddr,
      });
    }
    await new Promise((r) => setTimeout(r, 140));
  }
  if (!failures.length) ownedSafesCache.set(lower, { ts: Date.now(), findings });
  issues.push(...failures);
  return findings.filter(visible);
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
  address: string,
  issues: string[] = []
): Promise<EvmHiddenFinding[]> {
  const prices = await getCorePrices();
  const [pm, zkl, perps, zetahub, morpho, vaults, lido, blur, eigen, uniFees, pendle] =
    await Promise.all([
      probePolymarket(address),
      probeZkSyncLite(address, prices),
      probePerpDexes(address),
      probeZetaHub(address, prices),
      probeMorphoBlue(address),
      probeOnChainVaults(address, prices),
      probeLidoWithdrawals(address, prices, issues),
      probeBlurPoolEth(address, prices),
      probeEigenLayerWithdrawals(address),
      probeUniswapV3UncollectedFees(address),
      probePendlePositions(address),
    ]);

  const excludeSafes = new Set<string>();
  if (pm?.proxyAddress) excludeSafes.add(`safe:matic:${pm.proxyAddress.toLowerCase()}`);
  for (const v of vaults) {
    if (v.id.startsWith("superchain:") && v.proxyAddress) {
      excludeSafes.add(`safe:oeth:${v.proxyAddress.toLowerCase()}`);
    }
  }
  const ownedSafes = await probeOwnedGnosisSafes(address, excludeSafes, issues);

  const all: EvmHiddenFinding[] = [
    ...(pm ? [pm] : []),
    ...(blur ? [blur] : []),
    ...(zetahub ? [zetahub] : []),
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

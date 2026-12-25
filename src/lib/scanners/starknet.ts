import { RpcProvider } from "starknet";
import {
  STARKNET_EKUBO_POSITIONS_NFT,
  STARKNET_JEDISWAP_LPS,
  STARKNET_LENDING_RECEIPTS,
  STARKNET_TOKENS,
  resolvePublicStarknetRpc,
} from "@/config/chains";
import { getCorePrices } from "@/lib/prices";
import type {
  StarknetAddressScan,
  StarknetDefiPosition,
  StarknetLpPosition,
  StarknetTokenHolding,
} from "@/lib/types";

function parseU256(res: string[] | undefined, offset = 0): bigint {
  if (!res || res.length <= offset) return 0n;
  const low = BigInt(res[offset] || 0);
  const high = BigInt(res[offset + 1] || 0);
  return low + (high << 128n);
}

async function safeCall(
  provider: RpcProvider,
  contractAddress: string,
  entrypoint: string,
  calldata: string[] = []
): Promise<string[] | null> {
  try {
    return await provider.callContract({ contractAddress, entrypoint, calldata });
  } catch {
    return null;
  }
}

const STARKNET_FALLBACK_RPCS = [
  "https://starknet-rpc.publicnode.com",
  "https://1rpc.io/starknet",
  "https://api.zan.top/public/starknet-mainnet",
];

export async function scanStarknetAddress(
  address: string
): Promise<StarknetAddressScan> {
  const prices = await getCorePrices();
  const rpcCandidates = Array.from(
    new Set([resolvePublicStarknetRpc(), ...STARKNET_FALLBACK_RPCS].filter(Boolean))
  );
  let provider = new RpcProvider({ nodeUrl: rpcCandidates[0] });
  const errors: string[] = [];

  // Probe connectivity across distinct Starknet RPCs and reuse the ETH balance result (no duplicate call!)
  let ethProbe: string[] | null = null;
  for (const rpcUrl of rpcCandidates) {
    const candidate = new RpcProvider({ nodeUrl: rpcUrl });
    const res = await safeCall(candidate, STARKNET_TOKENS[0].address, "balanceOf", [address]);
    if (res) {
      provider = candidate;
      ethProbe = res;
      break;
    }
  }

  let failedCalls = 0;
  const check = async (...args: Parameters<typeof safeCall>) => {
    const result = await safeCall(...args);
    if (!result) failedCalls++;
    return result;
  };
  const tokens: StarknetTokenHolding[] = [];
  const lpPositions: StarknetLpPosition[] = [];
  const defiPositions: StarknetDefiPosition[] = [];
  let strkGasBalance = 0;

  const priceBySym: Record<string, number> = {
    ETH: prices.ethereum || 1400,
    STRK: prices.starknet || 0.045,
    "USDC.e": 1.0,
    USDT: 1.0,
  };

  // Run all 13 canonical tokens (reusing ethProbe for index 0) + JediSwap LPs + Ekubo LP NFTs + zkLend/Nostra receipts
  const [tokenResults, , ekuboNftRes, lendingResults] = await Promise.all([
    Promise.all(
      STARKNET_TOKENS.map(async (tok, idx) => {
        const res =
          idx === 0 && ethProbe !== null
            ? ethProbe
            : await check(provider, tok.address, "balanceOf", [address]);
        if (!res) return null;
        const raw = parseU256(res, 0);
        if (raw <= 0n) return null;
        const balance = Number(raw) / 10 ** tok.decimals;
        const priceUsd = prices[tok.coingeckoId] || 0;
        const usdValue = balance * priceUsd;
        return {
          symbol: tok.symbol,
          address: tok.address,
          decimals: tok.decimals,
          rawBalance: raw.toString(),
          balance,
          priceUsd,
          usdValue,
          layerswapSymbol: tok.layerswapSymbol,
        } satisfies StarknetTokenHolding;
      })
    ),
    Promise.all(
      STARKNET_JEDISWAP_LPS.map(async (lp) => {
        const balRes = await check(provider, lp.pairAddress, "balanceOf", [address]);
        const lpRaw = parseU256(balRes || undefined, 0);
        if (lpRaw <= 0n) return;

        const [supRes, resvRes] = await Promise.all([
          check(provider, lp.pairAddress, "totalSupply", []),
          check(provider, lp.pairAddress, "get_reserves", []),
        ]);
        const totalSupply = parseU256(supRes || undefined, 0);
        const r0 = parseU256(resvRes || undefined, 0);
        const r1 = parseU256(resvRes || undefined, 2);

        let token0Amount = 0;
        let token1Amount = 0;
        if (totalSupply > 0n) {
          token0Amount = Number((r0 * lpRaw) / totalSupply) / 10 ** lp.token0Decimals;
          token1Amount = Number((r1 * lpRaw) / totalSupply) / 10 ** lp.token1Decimals;
        }

        const usdValue =
          token0Amount * (priceBySym[lp.token0Symbol] || 0) +
          token1Amount * (priceBySym[lp.token1Symbol] || 0);

        if (usdValue >= 0.05) {
          lpPositions.push({
            name: lp.name,
            pairAddress: lp.pairAddress,
            routerAddress: lp.routerAddress,
            rawLpBalance: lpRaw.toString(),
            token0Symbol: lp.token0Symbol,
            token1Symbol: lp.token1Symbol,
            token0Amount,
            token1Amount,
            usdValue,
          });
        }
      })
    ),
    check(provider, STARKNET_EKUBO_POSITIONS_NFT, "balanceOf", [address]),
    Promise.all(
      STARKNET_LENDING_RECEIPTS.map(async (rec) => {
        const res = await check(provider, rec.address, "balanceOf", [address]);
        if (!res) return null;
        const raw = parseU256(res, 0);
        if (raw <= 0n) return null;
        const amount = Number(raw) / 10 ** rec.decimals;
        const priceUsd = prices[rec.coingeckoId] || 0;
        const usdValue = amount * priceUsd;
        if (usdValue < 0.05) return null;
        return {
          protocol: rec.protocol,
          symbol: rec.symbol,
          kind: "lending" as const,
          amount,
          usdValue,
          details: `${amount < 0.001 ? amount.toExponential(2) : amount.toFixed(4)} ${rec.symbol} supplied`,
          url: rec.url,
        } satisfies StarknetDefiPosition;
      })
    ),
  ]);

  for (const item of tokenResults) {
    if (!item) continue;
    if (item.symbol === "STRK") strkGasBalance = item.balance;
    if (item.usdValue >= 0.005 || (item.symbol === "STRK" && item.balance > 0)) {
      tokens.push(item);
    }
  }
  tokens.sort((a, b) => b.usdValue - a.usdValue);

  const ekuboCount = Number(parseU256(ekuboNftRes || undefined, 0));
  if (ekuboCount > 0) {
    defiPositions.push({
      protocol: "Ekubo",
      symbol: "LP NFT",
      kind: "lp_nft",
      amount: ekuboCount,
      usdValue: 0,
      details: `${ekuboCount} active concentrated LP position${ekuboCount === 1 ? "" : "s"}`,
      url: "https://app.ekubo.org/positions",
    });
  }

  for (const pos of lendingResults) {
    if (pos) defiPositions.push(pos);
  }
  defiPositions.sort((a, b) => b.usdValue - a.usdValue);

  const totalLiquidUsd = tokens.reduce((sum, t) => sum + t.usdValue, 0);
  const totalLpUsd = lpPositions.reduce((sum, lp) => sum + lp.usdValue, 0);
  const totalDefiUsd = defiPositions.reduce((sum, d) => sum + d.usdValue, 0);
  const totalUsd = totalLiquidUsd + totalLpUsd + totalDefiUsd;
  const needsPaymaster = strkGasBalance < 0.5 && totalUsd >= 0.5;

  return {
    address,
    strkGasBalance,
    needsPaymaster,
    tokens,
    lpPositions,
    defiPositions,
    totalLiquidUsd,
    totalLpUsd,
    totalDefiUsd,
    totalUsd,
    errors: failedCalls ? [`${failedCalls} Starknet balance or protocol lookups unavailable`] : errors,
  };
}

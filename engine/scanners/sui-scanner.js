import { SuiClient } from '@mysten/sui/client';
import { getSymbolPrice, lookupContractPrices } from '../utils/prices.js';

const DEFAULT_SUI_RPC = 'https://mainnet.suiet.app';
const SUI_GRAPHQL = 'https://graphql.mainnet.sui.io/graphql';

export function getSuiClient(config) {
  const url = config?.rpcOverrides?.sui || DEFAULT_SUI_RPC;
  return new SuiClient({ url });
}

async function querySuiGraphqlBalances(address) {
  const res = await fetch(SUI_GRAPHQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      query: `{ address(address: "${address}") { balances(first: 50) { nodes { coinType { repr } totalBalance } } } }`,
    }),
  });
  const d = await res.json();
  const nodes = d?.data?.address?.balances?.nodes || [];
  return nodes.map((n) => ({
    coinType: n.coinType?.repr || '',
    totalBalance: String(n.totalBalance || '0'),
    coinObjectCount: 1,
  }));
}

export async function scanSuiAddress(address, prices, config) {
  try {
    const client = getSuiClient(config);
    let balances = [];
    let stakes = [];
    try {
      [balances, stakes] = await Promise.all([
        client.getAllBalances({ owner: address }),
        client.getStakes({ owner: address }).catch(() => []),
      ]);
    } catch {
      balances = await querySuiGraphqlBalances(address);
    }

    const coins = [];
    let coinsUsd = 0;

    for (const b of balances) {
      const raw = BigInt(b.totalBalance || '0');
      if (raw <= 0n) continue;

      let decimals = 9;
      let symbol = b.coinType.split('::').pop() || 'UNKNOWN';
      if (b.coinType === '0x2::sui::SUI') {
        decimals = 9;
        symbol = 'SUI';
      } else {
        try {
          const meta = await client.getCoinMetadata({ coinType: b.coinType });
          if (meta) {
            decimals = meta.decimals ?? 9;
            symbol = meta.symbol || symbol;
          }
        } catch {
          // keep fallback
        }
      }

      const amount = Number(raw) / 10 ** decimals;
      const unitPrice = getSymbolPrice(prices, symbol);
      const usd = amount * unitPrice;
      coins.push({
        coinType: b.coinType,
        symbol,
        decimals,
        raw: raw.toString(),
        coinObjectCount: b.coinObjectCount,
        amount,
        usd,
      });
    }

    // Price unpriced Sui tokens via DefiLlama
    const unpriced = coins.filter((c) => c.usd === 0 && c.coinType);
    if (unpriced.length) {
      const pMap = await lookupContractPrices(unpriced.map((c) => ({ llamaChain: 'sui', address: c.coinType })));
      for (const c of unpriced) {
        const p = pMap.get(`sui:${c.coinType.toLowerCase()}`) ?? 0;
        if (p > 0) c.usd = c.amount * p;
      }
    }
    coinsUsd = coins.reduce((s, c) => s + c.usd, 0);

    let stakedRaw = 0n;
    let rewardsRaw = 0n;
    for (const validator of stakes || []) {
      for (const st of validator.stakes || []) {
        stakedRaw += BigInt(st.principal || '0');
        rewardsRaw += BigInt(st.estimatedReward || '0');
      }
    }
    const stakedSui = Number(stakedRaw) / 1e9;
    const rewardsSui = Number(rewardsRaw) / 1e9;
    const suiPrice = getSymbolPrice(prices, 'SUI');
    const stakedUsd = (stakedSui + rewardsSui) * suiPrice;

    coins.sort((a, b) => b.usd - a.usd);

    return {
      ecosystem: 'sui',
      address,
      coins,
      coinsUsd,
      stakedSui,
      rewardsSui,
      stakedUsd,
      totalUsd: coinsUsd + stakedUsd,
      explorerUrl: `https://suivision.xyz/account/${address}`,
      error: null,
    };
  } catch (err) {
    return {
      ecosystem: 'sui',
      address,
      coins: [],
      coinsUsd: 0,
      stakedSui: 0,
      rewardsSui: 0,
      stakedUsd: 0,
      totalUsd: 0,
      error: err?.message?.slice(0, 120) || 'Sui RPC failed',
    };
  }
}

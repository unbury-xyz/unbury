import { COSMOS_CHAIN_BY_KEY } from '../chains/cosmos-chains.js';
import { fetchJson } from '../utils/http.js';
import { getSymbolPrice } from '../utils/prices.js';

export async function scanCosmosAccount(chainKey, address, prices) {
  const chain = COSMOS_CHAIN_BY_KEY.get(chainKey);
  if (!chain) {
    return { ecosystem: 'cosmos', chainKey, address, totalUsd: 0, error: 'Unknown Cosmos chain' };
  }

  let lastErr;
  for (const lcd of chain.lcds) {
    try {
      const [balRes, delRes, rewRes] = await Promise.all([
        fetchJson(`${lcd}/cosmos/bank/v1beta1/balances/${address}`, { timeoutMs: 9000, retries: 0 }),
        fetchJson(`${lcd}/cosmos/staking/v1beta1/delegations/${address}`, { timeoutMs: 9000, retries: 0 }).catch(() => ({})),
        fetchJson(`${lcd}/cosmos/distribution/v1beta1/delegators/${address}/rewards`, { timeoutMs: 9000, retries: 0 }).catch(() => ({})),
      ]);

      const unitPrice = getSymbolPrice(prices, chain.symbol);
      const balances = balRes?.balances || [];
      let liquidNativeRaw = 0n;
      const otherDenoms = [];

      for (const b of balances) {
        const raw = BigInt(b.amount || '0');
        if (raw <= 0n) continue;
        if (b.denom === chain.denom) {
          liquidNativeRaw += raw;
        } else {
          otherDenoms.push({ denom: b.denom, raw: raw.toString() });
        }
      }

      let stakedRaw = 0n;
      for (const d of delRes?.delegation_responses || []) {
        if (d.balance?.denom === chain.denom) {
          stakedRaw += BigInt(d.balance.amount || '0');
        }
      }

      let rewardsRaw = 0n;
      for (const t of rewRes?.total || []) {
        if (t.denom === chain.denom) {
          const intPart = String(t.amount || '0').split('.')[0];
          rewardsRaw += BigInt(intPart || '0');
        }
      }

      const div = 10 ** chain.decimals;
      const liquidAmount = Number(liquidNativeRaw) / div;
      const stakedAmount = Number(stakedRaw) / div;
      const rewardsAmount = Number(rewardsRaw) / div;

      const liquidUsd = liquidAmount * unitPrice;
      const stakedUsd = stakedAmount * unitPrice;
      const rewardsUsd = rewardsAmount * unitPrice;
      const totalUsd = liquidUsd + stakedUsd + rewardsUsd;

      return {
        ecosystem: 'cosmos',
        chainKey: chain.key,
        chainName: chain.name,
        symbol: chain.symbol,
        denom: chain.denom,
        decimals: chain.decimals,
        address,
        liquidRaw: liquidNativeRaw.toString(),
        liquidAmount,
        liquidUsd,
        stakedAmount,
        stakedUsd,
        rewardsAmount,
        rewardsUsd,
        otherDenoms,
        totalUsd,
        hasAnyActivity: liquidNativeRaw > 0n || stakedRaw > 0n || rewardsRaw > 0n || otherDenoms.length > 0,
        error: null,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  return {
    ecosystem: 'cosmos',
    chainKey: chain.key,
    chainName: chain.name,
    symbol: chain.symbol,
    address,
    liquidAmount: 0,
    liquidUsd: 0,
    stakedAmount: 0,
    stakedUsd: 0,
    rewardsAmount: 0,
    rewardsUsd: 0,
    otherDenoms: [],
    totalUsd: 0,
    hasAnyActivity: false,
    error: lastErr?.message?.slice(0, 120) || 'Cosmos LCD failed',
  };
}

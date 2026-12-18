import { fetchJson } from '../utils/http.js';
import { getSymbolPrice } from '../utils/prices.js';

const APTOS_INDEXER = 'https://api.mainnet.aptoslabs.com/v1/graphql';
const APTOS_FULLNODE = 'https://fullnode.mainnet.aptoslabs.com/v1';

const GRAPHQL_QUERY = `
query WalletBalances($addr: String!) {
  current_fungible_asset_balances(
    where: { owner_address: { _eq: $addr }, amount: { _gt: "0" } }
    limit: 50
  ) {
    asset_type
    amount
    metadata {
      symbol
      name
      decimals
    }
  }
  delegator_distinct_pool(
    where: { delegator_address: { _eq: $addr } }
  ) {
    pool_address
  }
}
`;

export async function scanAptosAddress(address, prices, config) {
  const fullnode = config?.rpcOverrides?.aptos || APTOS_FULLNODE;
  const assets = [];
  let stakingPools = [];

  // 1. Try Aptos GraphQL Indexer (covers BOTH legacy CoinStore and Fungible Assets + delegation pools)
  try {
    const res = await fetchJson(APTOS_INDEXER, {
      method: 'POST',
      timeoutMs: 12000,
      retries: 1,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: GRAPHQL_QUERY, variables: { addr: address } }),
    });

    const rows = res?.data?.current_fungible_asset_balances || [];
    stakingPools = (res?.data?.delegator_distinct_pool || []).map((p) => p.pool_address);

    for (const row of rows) {
      const raw = BigInt(row.amount || '0');
      if (raw <= 0n) continue;
      const decimals = Number(row.metadata?.decimals ?? 8);
      const symbol = row.metadata?.symbol || (row.asset_type.includes('aptos_coin::AptosCoin') ? 'APT' : 'UNKNOWN');
      const amount = Number(raw) / 10 ** decimals;
      const usd = amount * getSymbolPrice(prices, symbol);
      assets.push({
        assetType: row.asset_type,
        symbol,
        decimals,
        raw: raw.toString(),
        amount,
        usd,
      });
    }

    // Check staked APT in any discovered delegation pools via view function
    let stakedApt = 0;
    for (const pool of stakingPools) {
      try {
        const viewRes = await fetchJson(`${fullnode}/view`, {
          method: 'POST',
          timeoutMs: 8000,
          retries: 0,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            function: '0x1::delegation_pool::get_stake',
            type_arguments: [],
            arguments: [pool, address],
          }),
        });
        if (Array.isArray(viewRes)) {
          // [active, inactive, pending_inactive]
          const sum = viewRes.reduce((s, v) => s + BigInt(v || '0'), 0n);
          stakedApt += Number(sum) / 1e8;
        }
      } catch {
        // ignore view error
      }
    }

    const stakedUsd = stakedApt * getSymbolPrice(prices, 'APT');
    const assetsUsd = assets.reduce((s, a) => s + a.usd, 0);
    assets.sort((a, b) => b.usd - a.usd);

    return {
      ecosystem: 'aptos',
      address,
      assets,
      assetsUsd,
      stakedApt,
      stakedUsd,
      stakingPoolsCount: stakingPools.length,
      totalUsd: assetsUsd + stakedUsd,
      explorerUrl: `https://explorer.aptoslabs.com/account/${address}?network=mainnet`,
      error: null,
    };
  } catch {
    // 2. Fallback to REST Fullnode (APT balance)
    try {
      const resource = await fetchJson(
        `${fullnode}/accounts/${address}/resource/0x1::coin::CoinStore%3C0x1::aptos_coin::AptosCoin%3E`,
        { timeoutMs: 10000, retries: 1 }
      );
      const raw = BigInt(resource?.data?.coin?.value || '0');
      if (raw > 0n) {
        const amount = Number(raw) / 1e8;
        const usd = amount * getSymbolPrice(prices, 'APT');
        assets.push({
          assetType: '0x1::aptos_coin::AptosCoin',
          symbol: 'APT',
          decimals: 8,
          raw: raw.toString(),
          amount,
          usd,
        });
      }
      const totalUsd = assets.reduce((s, a) => s + a.usd, 0);
      return {
        ecosystem: 'aptos',
        address,
        assets,
        assetsUsd: totalUsd,
        stakedApt: 0,
        stakedUsd: 0,
        stakingPoolsCount: 0,
        totalUsd,
        explorerUrl: `https://explorer.aptoslabs.com/account/${address}?network=mainnet`,
        error: null,
      };
    } catch (err) {
      const is404 = /HTTP 404/i.test(err?.message || '');
      return {
        ecosystem: 'aptos',
        address,
        assets: [],
        assetsUsd: 0,
        stakedApt: 0,
        stakedUsd: 0,
        stakingPoolsCount: 0,
        totalUsd: 0,
        error: is404 ? null : err?.message?.slice(0, 120) || 'Aptos RPC failed',
      };
    }
  }
}

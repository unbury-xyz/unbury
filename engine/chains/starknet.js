import { fetchJson } from '../utils/http.js';
import { getSymbolPrice } from '../utils/prices.js';

const STARKNET_RPCS = [
  'https://starknet-mainnet.public.blastapi.io/rpc/v0_7',
  'https://free-rpc.nethermind.io/mainnet-juno/v0_7',
];

// Starknet mainnet selector for `balanceOf` = starknet_keccak("balanceOf")
const BALANCE_OF_SELECTOR = '0x02e4263afad30923c891518314c3c95dbe830a16874e8abc5777a9a20b54c76e';

const STARKNET_TOKENS = [
  { symbol: 'ETH',  contract: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7', decimals: 18 },
  { symbol: 'STRK', contract: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', decimals: 18 },
  { symbol: 'USDC', contract: '0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8', decimals: 6 },
  { symbol: 'USDT', contract: '0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8', decimals: 6 },
  { symbol: 'WBTC', contract: '0x03fe2b97c1fd336e750087d68b9b867997fd64a2661ff3ca5a7c771641e8e7ac', decimals: 8 },
  { symbol: 'DAI',  contract: '0x00da114221cb83fa859dbdb4c44beeaa0bb37c7537ad5ae66fe5e0efd20e6eb3', decimals: 18 },
];

async function starknetCall(rpcUrl, contractAddress, calldata) {
  const res = await fetchJson(rpcUrl, {
    method: 'POST',
    timeoutMs: 10000,
    retries: 1,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'starknet_call',
      params: {
        request: {
          contract_address: contractAddress,
          entry_point_selector: BALANCE_OF_SELECTOR,
          calldata,
        },
        block_id: 'latest',
      },
    }),
  });
  if (res.error) throw new Error(res.error.message || 'starknet_call failed');
  return res.result; // [low, high] u256
}

export async function scanStarknetAddress(address, prices, rpcOverride) {
  const rpcs = rpcOverride ? [rpcOverride, ...STARKNET_RPCS] : STARKNET_RPCS;
  const holdings = [];
  let activeRpc = null;

  for (const rpc of rpcs) {
    try {
      const res = await starknetCall(rpc, STARKNET_TOKENS[0].contract, [address]);
      if (Array.isArray(res)) {
        activeRpc = rpc;
        break;
      }
    } catch {
      // try next RPC
    }
  }
  if (!activeRpc) {
    return { ecosystem: 'starknet', address, totalUsd: 0, holdings: [], error: 'All Starknet RPCs failed' };
  }

  for (const tok of STARKNET_TOKENS) {
    try {
      const res = await starknetCall(activeRpc, tok.contract, [address]);
      const low = BigInt(res[0] || '0x0');
      const high = BigInt(res[1] || '0x0');
      const raw = low + (high << 128n);
      if (raw > 0n) {
        const amount = Number(raw) / 10 ** tok.decimals;
        const price = getSymbolPrice(prices, tok.symbol);
        const usd = amount * price;
        holdings.push({
          chain: 'starknet',
          symbol: tok.symbol,
          contract: tok.contract,
          raw: raw.toString(),
          decimals: tok.decimals,
          amount,
          usd,
        });
      }
    } catch {
      // skip token error
    }
  }

  const totalUsd = holdings.reduce((s, h) => s + h.usd, 0);
  return { ecosystem: 'starknet', address, totalUsd, holdings };
}

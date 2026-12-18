import {
  createPublicClient,
  createWalletClient,
  http,
  fallback,
  parseAbiItem,
  encodeFunctionData,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { EVM_CHAIN_BY_KEY } from '../chains/evm-chains.js';
import { fetchJson } from '../utils/http.js';

// Map DeBank/Rabby chain slugs -> our EVM_CHAINS keys
const DEBANK_TO_KEY = {
  eth: 'ethereum',
  arb: 'arbitrum',
  nova: 'arb-nova',
  base: 'base',
  op: 'optimism',
  matic: 'polygon',
  pze: 'polygon-zkevm',
  bsc: 'bsc',
  opbnb: 'opbnb',
  avax: 'avalanche',
  linea: 'linea',
  era: 'zksync',
  scrl: 'scroll',
  blast: 'blast',
  mnt: 'mantle',
  manta: 'manta',
  xdai: 'gnosis',
  zeta: 'zetachain',
  zora: 'zora',
  mode: 'mode',
  taiko: 'taiko',
  abs: 'abstract',
  ink: 'ink',
  soneium: 'soneium',
  uni: 'unichain',
  bera: 'berachain',
  sonic: 'sonic',
  plume: 'plume',
  gravity: 'gravity',
  ape: 'apechain',
  celo: 'celo',
  kava: 'kava',
  frax: 'fraxtal',
  bob: 'bob',
  cyber: 'cyber',
  world: 'worldchain',
  sei: 'sei-evm',
  ftm: 'fantom',
  metis: 'metis',
  mobm: 'moonbeam',
  cro: 'cronos',
  ron: 'ronin',
  lisk: 'lisk',
  morph: 'morph',
  xlayer: 'xlayer',
  core: 'core',
  klay: 'kaia',
  flr: 'flare',
  hemi: 'hemi',
  lens: 'lens',
  boba: 'boba',
  rsk: 'rootstock',
  flow: 'flow-evm',
  monad: 'monad',
  robinhood: 'robinhood',
};

function makeChainObj(ch) {
  return {
    id: ch.id,
    name: ch.name,
    nativeCurrency: { name: ch.native, symbol: ch.native, decimals: 18 },
    rpcUrls: { default: { http: ch.rpcs } },
  };
}

/**
 * Convert Rabby withdraw_action `func` like "withdraw(uint256,bool)()" -> viem ABI signature "function withdraw(uint256,bool)"
 */
function parseRabbyFuncToAbiItem(funcStr) {
  // Strip trailing return tuple like ")()" or ")(bytes[])"
  let depth = 0;
  let endIdx = -1;
  for (let i = 0; i < funcStr.length; i++) {
    if (funcStr[i] === '(') depth++;
    else if (funcStr[i] === ')') {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  const sig = endIdx !== -1 ? funcStr.slice(0, endIdx + 1) : funcStr;
  return parseAbiItem(`function ${sig}`);
}

function coerceParams(abiInputs, strParams) {
  return (abiInputs || []).map((inp, idx) => {
    const val = strParams[idx];
    if (inp.type.startsWith('uint') || inp.type.startsWith('int')) {
      if (Array.isArray(val)) return val.map((x) => BigInt(x));
      return BigInt(val);
    }
    if (inp.type === 'bool') {
      return val === true || val === 'true';
    }
    return val;
  });
}

/**
 * Universal DeFi Auto-Withdrawer powered by Rabby `complex_protocol_list` `withdraw_actions`!
 * Simulates every contract call with `eth_call` FIRST, skips unprofitable/locked positions,
 * and executes all valid withdrawals with ZERO browser UI clicks.
 */
export async function autoWithdrawDeFiPositions({
  privateKey,
  config,
  minPositionUsd = 0.25,
  chainFilter = null,
  execute = false,
}) {
  const account = privateKeyToAccount(privateKey);
  const prots = await fetchJson(
    `https://api.rabby.io/v1/user/complex_protocol_list?id=${account.address}`,
    { timeoutMs: 15000, retries: 1 }
  );

  const actionsDone = [];
  const nowSec = Math.floor(Date.now() / 1000);

  for (const prot of Array.isArray(prots) ? prots : []) {
    const chainKey = DEBANK_TO_KEY[prot.chain] || prot.chain;
    if (chainFilter && !chainFilter.includes(chainKey)) continue;
    const ch = EVM_CHAIN_BY_KEY.get(chainKey);
    if (!ch) continue;

    // Never auto-withdraw tiny positions on Ethereum L1 (gas > value)
    const effectiveMin = ch.id === 1 ? Math.max(minPositionUsd, 5.0) : minPositionUsd;

    for (const item of prot.portfolio_item_list || []) {
      const usd = Number(item.stats?.net_usd_value || 0);
      if (usd < effectiveMin) continue;

      // Skip time-locked positions whose unlock_at is in the future
      const unlockAt = Number(item.detail?.unlock_at || 0);
      if (unlockAt > nowSec) {
        actionsDone.push({
          chain: ch.name,
          protocol: prot.name,
          usd,
          status: 'SKIP_TIMELOCKED',
          reason: `Locked until ${new Date(unlockAt * 1000).toISOString().slice(0, 10)}`,
        });
        continue;
      }

      const withdrawAct = (item.withdraw_actions || []).find((a) => a.type === 'withdraw');
      if (!withdrawAct || !withdrawAct.contract_id || !withdrawAct.func) {
        actionsDone.push({
          chain: ch.name,
          protocol: prot.name,
          usd,
          status: 'SKIP_NO_WITHDRAW_ACTION',
        });
        continue;
      }

      const viemChain = makeChainObj(ch);
      const rpcs = config.rpcOverrides?.[chainKey] ? [config.rpcOverrides[chainKey], ...ch.rpcs] : ch.rpcs;
      const transport = fallback(rpcs.map((u) => http(u, { timeout: 15000, retryCount: 1 })));
      const publicClient = createPublicClient({ chain: viemChain, transport });

      try {
        const abiItem = parseRabbyFuncToAbiItem(withdrawAct.func);
        const args = coerceParams(abiItem.inputs, withdrawAct.str_params ?? withdrawAct.params ?? []);
        const data = encodeFunctionData({ abi: [abiItem], functionName: abiItem.name, args });

        // Simulate BEFORE broadcasting!
        const gasEst = await publicClient.estimateGas({
          account: account.address,
          to: withdrawAct.contract_id,
          data,
        });

        if (!execute) {
          actionsDone.push({
            chain: ch.name,
            protocol: prot.name,
            usd,
            contract: withdrawAct.contract_id,
            func: withdrawAct.func,
            gasEst: gasEst.toString(),
            status: 'DRY_RUN_READY',
          });
          continue;
        }

        const walletClient = createWalletClient({ account, chain: viemChain, transport });
        const hash = await walletClient.sendTransaction({
          account,
          chain: viemChain,
          to: withdrawAct.contract_id,
          data,
          gas: (gasEst * 125n) / 100n,
        });
        await publicClient.waitForTransactionReceipt({ hash, timeout: 90000 });
        actionsDone.push({
          chain: ch.name,
          protocol: prot.name,
          usd,
          contract: withdrawAct.contract_id,
          func: withdrawAct.func,
          txHash: hash,
          status: 'WITHDRAWN',
        });
      } catch (err) {
        actionsDone.push({
          chain: ch.name,
          protocol: prot.name,
          usd,
          contract: withdrawAct.contract_id,
          func: withdrawAct.func,
          status: 'ERROR',
          reason: err?.shortMessage || err?.message?.slice(0, 140),
        });
      }
    }
  }

  return actionsDone;
}

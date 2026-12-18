import { createPublicClient, createWalletClient, http, fallback, formatUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { EVM_CHAIN_BY_KEY } from '../chains/evm-chains.js';
import { fetchJson } from '../utils/http.js';

const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
const RELAY_QUOTE_URL = 'https://api.relay.link/quote/v2';

const TARGET_TOKENS = {
  arbitrum: {
    ETH: ZERO_ADDR,
    USDC: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
  },
  base: {
    ETH: ZERO_ADDR,
    USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  },
  optimism: {
    ETH: ZERO_ADDR,
    USDC: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',
  },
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
 * Quote and optionally execute a Relay.link cross-chain bridge/swap from collector wallet
 * on originChainKey -> targetChainKey (ALWAYS to the user's OWN collector EOA, NEVER directly to an exchange!).
 */
export async function bridgeCollectorChainViaRelay({
  originChainKey,
  targetChainKey = 'arbitrum',
  targetTokenSymbol = 'ETH',
  originCurrency = ZERO_ADDR,
  originTokenSymbol = null,
  amountWei,
  collectorPrivateKey,
  recipientAddress = null,
  config,
  execute = false,
}) {
  const originChain = EVM_CHAIN_BY_KEY.get(originChainKey);
  const targetChain = EVM_CHAIN_BY_KEY.get(targetChainKey);
  if (!originChain || !targetChain) {
    return { originChainKey, status: 'SKIP_UNKNOWN_CHAIN' };
  }
  const account = privateKeyToAccount(collectorPrivateKey);
  const recipient = recipientAddress || account.address; // ALWAYS EOA (collector), NEVER directly to exchange!

  if (
    originChain.id === targetChain.id &&
    originCurrency.toLowerCase() === (TARGET_TOKENS[targetChainKey]?.[targetTokenSymbol] || ZERO_ADDR).toLowerCase() &&
    recipient.toLowerCase() === account.address.toLowerCase()
  ) {
    return { originChainKey, status: 'SKIP_ALREADY_ON_TARGET' };
  }
  if (!originChain.relay) {
    return { originChainKey, status: 'SKIP_RELAY_UNSUPPORTED' };
  }

  const destCurrency = TARGET_TOKENS[targetChainKey]?.[targetTokenSymbol] || ZERO_ADDR;

  const rpcs = config.rpcOverrides?.[originChainKey]
    ? [config.rpcOverrides[originChainKey], ...originChain.rpcs]
    : originChain.rpcs;
  const transport = fallback(rpcs.map((u) => http(u, { timeout: 15000, retryCount: 1 })));
  const viemChain = makeChainObj(originChain);
  const publicClient = createPublicClient({ chain: viemChain, transport });

  let bridgeAmount = BigInt(amountWei);
  const isNative = originCurrency.toLowerCase() === ZERO_ADDR;
  try {
    if (isNative) {
      // Re-fetch fresh balance & EIP-1559 maxFeePerGas so sendTransaction NEVER hits gas allowance revert!
      const freshBal = await publicClient.getBalance({ address: account.address });
      let maxFee;
      try {
        const fees = await publicClient.estimateFeesPerGas();
        maxFee = fees.maxFeePerGas || (await publicClient.getGasPrice()) * 2n;
      } catch {
        maxFee = (await publicClient.getGasPrice()) * 2n;
      }
      // Reserve ~160k gas * maxFee + OP-Stack L1 fee buffer (~0.000012 ETH)
      const reserve = maxFee * 160_000n + (originChain.opStack ? 12_000_000_000_000n : 0n);
      bridgeAmount = freshBal - reserve;
      if (bridgeAmount <= 0n) {
        return { originChainKey, originTokenSymbol: originTokenSymbol || originChain.native, status: 'SKIP_INSUFFICIENT_FOR_GAS' };
      }
    }
  } catch (err) {
    return {
      originChainKey,
      originChainName: originChain.name,
      status: 'ERROR',
      reason: err?.shortMessage || err?.message?.slice(0, 140),
    };
  }

  const quoteBody = {
    user: account.address,
    recipient,
    originChainId: originChain.id,
    destinationChainId: targetChain.id,
    originCurrency,
    destinationCurrency: destCurrency,
    amount: bridgeAmount.toString(),
    tradeType: 'EXACT_INPUT',
  };

  let quote;
  try {
    quote = await fetchJson(RELAY_QUOTE_URL, {
      method: 'POST',
      timeoutMs: 15000,
      retries: 1,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(quoteBody),
    });
  } catch (err) {
    return {
      originChainKey,
      originChainName: originChain.name,
      status: 'QUOTE_FAILED',
      reason: err?.message?.slice(0, 140),
    };
  }

  const details = quote?.details || {};
  const inUsd = Number(details.currencyIn?.amountUsd || 0);
  const outUsd = Number(details.currencyOut?.amountUsd || 0);
  const feeUsd = Math.max(0, inUsd - outUsd);
  const minBridgeUsd = config.sweep?.bridgeMinUsd ?? 0.06;

  if (outUsd < Math.min(0.04, minBridgeUsd) || outUsd < inUsd * 0.45) {
    return {
      originChainKey,
      originChainName: originChain.name,
      inUsd,
      outUsd,
      feeUsd,
      status: 'SKIP_BRIDGE_UNPROFITABLE',
    };
  }

  if (!execute) {
    return {
      originChainKey,
      originChainName: originChain.name,
      targetChainKey,
      targetTokenSymbol,
      inAmount: details.currencyIn?.amountFormatted || formatUnits(bridgeAmount, 18),
      outAmount: details.currencyOut?.amountFormatted || '',
      inUsd,
      outUsd,
      feeUsd,
      stepsCount: quote?.steps?.length || 0,
      status: 'DRY_RUN_READY',
    };
  }

  const walletClient = createWalletClient({
    account,
    chain: viemChain,
    transport,
  });

  const txHashes = [];
  try {
    for (const step of quote.steps || []) {
      for (const item of step.items || []) {
        const d = item.data;
        if (!d || !d.to) continue;
        const hash = await walletClient.sendTransaction({
          account,
          chain: viemChain,
          to: d.to,
          data: d.data || '0x',
          value: d.value ? BigInt(d.value) : 0n,
        });
        await publicClient.waitForTransactionReceipt({ hash, timeout: 90000 });
        txHashes.push(hash);
      }
    }
    return {
      originChainKey,
      originChainName: originChain.name,
      targetChainKey,
      targetTokenSymbol,
      inUsd,
      outUsd,
      feeUsd,
      txHashes,
      status: 'BRIDGED',
    };
  } catch (err) {
    return {
      originChainKey,
      originChainName: originChain.name,
      inUsd,
      outUsd,
      txHashes,
      status: 'ERROR',
      reason: err?.shortMessage || err?.message?.slice(0, 140),
    };
  }
}

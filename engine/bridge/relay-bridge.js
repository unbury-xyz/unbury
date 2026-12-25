import { createPublicClient, createWalletClient, http, fallback, formatUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { EVM_CHAIN_BY_KEY } from '../chains/evm-chains.js';
import { fetchJson } from '../utils/http.js';

const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
const ETH_MAINNET_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7';
const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/;
const RELAY_QUOTE_URL = 'https://api.relay.link/quote/v2';

function validateRelayQuoteAndExtractTxs(quote, { sender, recipient, originChainId, targetChainId, originCurrency, isNative, bridgeAmount }) {
  const d = quote?.details;
  if (
    !d ||
    d.sender?.toLowerCase() !== sender.toLowerCase() ||
    d.recipient?.toLowerCase() !== recipient.toLowerCase() ||
    Number(d.currencyIn?.currency?.chainId) !== originChainId ||
    Number(d.currencyOut?.currency?.chainId) !== targetChainId ||
    String(d.currencyIn?.amount || '') !== bridgeAmount.toString()
  ) {
    throw new Error('Relay quote details mismatch (sender/recipient/chain/amount)');
  }

  const steps = Array.isArray(quote?.steps) ? quote.steps : [];
  if (steps.length === 0 || steps[steps.length - 1]?.id !== 'deposit') {
    throw new Error('Unexpected Relay step sequence');
  }

  const isMainnetUsdt = originChainId === 1 && originCurrency.toLowerCase() === ETH_MAINNET_USDT;
  const validated = [];
  const approvals = [];
  let depositCount = 0;

  for (const step of steps) {
    if (step.kind && step.kind !== 'transaction') {
      throw new Error(`Unsupported Relay step kind: ${step.kind}`);
    }
    for (const item of step.items || []) {
      const tx = item?.data;
      if (!tx || !EVM_ADDR_RE.test(String(tx.to || '')) || String(tx.to).toLowerCase() === ZERO_ADDR) {
        throw new Error('Invalid Relay transaction target address');
      }
      const data = String(tx.data || '0x');
      if (!/^0x([0-9a-f]{2})*$/i.test(data)) {
        throw new Error('Invalid Relay transaction calldata');
      }
      if (tx.chainId !== undefined && Number(tx.chainId) !== originChainId) {
        throw new Error('Relay transaction chainId mismatch');
      }
      if (tx.from && String(tx.from).toLowerCase() !== sender.toLowerCase()) {
        throw new Error('Relay transaction sender mismatch');
      }
      const value = tx.value ? BigInt(tx.value) : 0n;
      if (value < 0n) throw new Error('Negative Relay transaction value');

      if (step.id === 'approve' || step.id === 'approval') {
        if (
          isNative ||
          depositCount > 0 ||
          value !== 0n ||
          tx.to.toLowerCase() !== originCurrency.toLowerCase() ||
          !/^0x095ea7b30{24}[a-f0-9]{104}$/i.test(data)
        ) {
          throw new Error('Unsafe Relay approval transaction');
        }
        const spender = ('0x' + data.slice(34, 74)).toLowerCase();
        const amt = BigInt('0x' + data.slice(-64));
        if (approvals.length === 0) {
          if (amt !== bridgeAmount && !(isMainnetUsdt && amt === 0n)) {
            throw new Error('Relay approval amount does not match exact bridge amount');
          }
        } else if (approvals.length === 1) {
          if (!isMainnetUsdt || approvals[0].amt !== 0n || approvals[0].spender !== spender || amt !== bridgeAmount) {
            throw new Error('Invalid Relay 2-step approval sequence');
          }
        } else {
          throw new Error('Too many Relay approval transactions');
        }
        approvals.push({ spender, amt });
      } else if (step.id === 'deposit') {
        if (
          depositCount > 0 ||
          value !== (isNative ? bridgeAmount : 0n) ||
          /^0x(095ea7b3|a22cb465|23b872dd|a9059cbb)/i.test(data) ||
          (!isNative && tx.to.toLowerCase() === originCurrency.toLowerCase())
        ) {
          throw new Error('Unsafe Relay deposit transaction');
        }
        depositCount++;
      } else {
        throw new Error(`Unexpected Relay step id: ${step.id}`);
      }
      validated.push({ to: tx.to, data, value });
    }
  }

  const approvalsOk =
    approvals.length === 0 ||
    (approvals.length === 1 && approvals[0].amt === bridgeAmount) ||
    (approvals.length === 2 && approvals[0].amt === 0n && approvals[1].amt === bridgeAmount);
  if (depositCount !== 1 || !approvalsOk || validated.length === 0 || validated.length > 3) {
    throw new Error('Invalid validated Relay transaction sequence');
  }
  return validated;
}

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

  let validatedTxs;
  try {
    validatedTxs = validateRelayQuoteAndExtractTxs(quote, {
      sender: account.address,
      recipient,
      originChainId: originChain.id,
      targetChainId: targetChain.id,
      originCurrency,
      isNative,
      bridgeAmount,
    });
  } catch (valErr) {
    return {
      originChainKey,
      originChainName: originChain.name,
      inUsd,
      outUsd,
      status: 'ERROR',
      reason: valErr?.message || 'Relay quote validation failed',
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
      stepsCount: validatedTxs.length,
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
    for (const tx of validatedTxs) {
      const hash = await walletClient.sendTransaction({
        account,
        chain: viemChain,
        to: tx.to,
        data: tx.data,
        value: tx.value,
      });
      await publicClient.waitForTransactionReceipt({ hash, timeout: 90000 });
      txHashes.push(hash);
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

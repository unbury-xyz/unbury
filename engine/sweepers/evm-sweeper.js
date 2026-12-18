import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  formatUnits,
  encodeFunctionData,
  serializeTransaction,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { EVM_CHAIN_BY_KEY } from '../chains/evm-chains.js';
import { getSymbolPrice } from '../utils/prices.js';

const ERC20_ABI = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function transfer(address to, uint256 value) returns (bool)',
]);

const OP_GAS_ORACLE_ADDR = '0x420000000000000000000000000000000000000F';
const OP_GAS_ORACLE_ABI = parseAbi([
  'function getL1Fee(bytes memory _data) view returns (uint256)',
]);

function makeChainObj(ch) {
  return {
    id: ch.id,
    name: ch.name,
    nativeCurrency: { name: ch.native, symbol: ch.native, decimals: 18 },
    rpcUrls: { default: { http: ch.rpcs } },
  };
}

async function estimateOpL1Fee(publicClient, unsignedSerialized) {
  try {
    const l1Fee = await publicClient.readContract({
      address: OP_GAS_ORACLE_ADDR,
      abi: OP_GAS_ORACLE_ABI,
      functionName: 'getL1Fee',
      args: [unsignedSerialized],
    });
    return BigInt(l1Fee);
  } catch {
    // Fallback conservative L1 data fee (~0.000005 ETH)
    return 5_000_000_000_000n;
  }
}

async function getFeeParams(publicClient) {
  try {
    const fees = await publicClient.estimateFeesPerGas();
    if (fees.maxFeePerGas) {
      // Add 15% buffer on maxFeePerGas to prevent stuck tx
      const maxFeePerGas = (fees.maxFeePerGas * 115n) / 100n;
      const maxPriorityFeePerGas = fees.maxPriorityFeePerGas ?? 0n;
      return { type: 'eip1559', maxFeePerGas, maxPriorityFeePerGas, effectivePrice: maxFeePerGas };
    }
  } catch {
    // fall back to legacy gasPrice
  }
  const gasPrice = await publicClient.getGasPrice();
  const buffered = (gasPrice * 115n) / 100n;
  return { type: 'legacy', gasPrice: buffered, effectivePrice: buffered };
}

/**
 * Sweep a single EVM wallet on a single chain -> collectorAddress.
 * Sweeps valuable ERC-20 tokens FIRST, then native gas token LAST (balance - exact gas).
 */
export async function sweepEvmWalletOnChain({
  chainKey,
  privateKey,
  collectorAddress,
  tokensToSweep = [],
  prices,
  config,
  execute = false,
}) {
  const chainMeta = EVM_CHAIN_BY_KEY.get(chainKey);
  if (!chainMeta) throw new Error(`Unknown EVM chain: ${chainKey}`);

  const account = privateKeyToAccount(privateKey);
  if (account.address.toLowerCase() === collectorAddress.toLowerCase()) {
    return { chainKey, address: account.address, skipped: 'Address is already the collector', actions: [] };
  }

  const candidateRpcs = config.rpcOverrides?.[chainKey]
    ? [config.rpcOverrides[chainKey], ...chainMeta.rpcs]
    : chainMeta.rpcs;
  const viemChain = makeChainObj(chainMeta);
  const timeoutMs = config.scan?.rpcTimeoutMs ?? 15000;

  let rpcUrl = candidateRpcs[0];
  let publicClient = createPublicClient({
    chain: viemChain,
    transport: http(rpcUrl, { timeout: timeoutMs, retryCount: 1 }),
  });
  for (const cand of candidateRpcs) {
    try {
      const testClient = createPublicClient({
        chain: viemChain,
        transport: http(cand, { timeout: 6000, retryCount: 0 }),
      });
      await testClient.getBlockNumber();
      rpcUrl = cand;
      publicClient = createPublicClient({
        chain: viemChain,
        transport: http(rpcUrl, { timeout: timeoutMs, retryCount: 1 }),
      });
      break;
    } catch {
      // try fallback RPC
    }
  }
  const walletClient = createWalletClient({
    account,
    chain: viemChain,
    transport: http(rpcUrl, { timeout: timeoutMs, retryCount: 1 }),
  });

  const actions = [];
  const nativePrice = getSymbolPrice(prices, chainMeta.native);
  const minTokenUsd = config.sweep?.minTokenValueUsd ?? 0.15;
  const minNativeProfitUsd = config.sweep?.minNativeProfitUsd ?? 0.05;

  // 1. Sweep ERC-20 tokens first (while wallet still has native gas)
  for (const tok of tokensToSweep) {
    if (!tok.address || (tok.usd ?? 0) < minTokenUsd) continue;
    try {
      const freshRaw = await publicClient.readContract({
        address: tok.address,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [account.address],
      });
      if (freshRaw <= 0n) continue;

      const data = encodeFunctionData({
        abi: ERC20_ABI,
        functionName: 'transfer',
        args: [collectorAddress, freshRaw],
      });

      const [gasEstimate, feeParams, nativeBal] = await Promise.all([
        publicClient.estimateGas({ account: account.address, to: tok.address, data }),
        getFeeParams(publicClient),
        publicClient.getBalance({ address: account.address }),
      ]);

      const gasLimit = (gasEstimate * 120n) / 100n;
      let totalFeeWei = gasLimit * feeParams.effectivePrice;
      if (chainMeta.opStack) {
        const fakeTx = serializeTransaction({
          chainId: chainMeta.id,
          to: tok.address,
          data,
          gas: gasLimit,
          gasPrice: feeParams.effectivePrice,
          nonce: 0,
          type: 'legacy',
        });
        const l1Fee = await estimateOpL1Fee(publicClient, fakeTx);
        totalFeeWei += (l1Fee * 125n) / 100n;
      }

      const feeUsd = Number(formatUnits(totalFeeWei, 18)) * nativePrice;
      if (nativeBal < totalFeeWei) {
        actions.push({
          kind: 'erc20',
          symbol: tok.symbol,
          amount: tok.amount,
          usd: tok.usd,
          feeUsd,
          status: 'SKIP_NO_GAS',
          reason: `Need ~${formatUnits(totalFeeWei, 18)} ${chainMeta.native} for gas`,
        });
        continue;
      }

      if (tok.usd - feeUsd < 0.02) {
        actions.push({
          kind: 'erc20',
          symbol: tok.symbol,
          amount: tok.amount,
          usd: tok.usd,
          feeUsd,
          status: 'SKIP_UNPROFITABLE',
        });
        continue;
      }

      if (!execute) {
        actions.push({
          kind: 'erc20',
          symbol: tok.symbol,
          amount: tok.amount,
          usd: tok.usd,
          feeUsd,
          status: 'DRY_RUN_READY',
        });
      } else {
        const txParams = {
          account,
          chain: viemChain,
          to: tok.address,
          data,
          gas: gasLimit,
          ...(feeParams.type === 'eip1559'
            ? { maxFeePerGas: feeParams.maxFeePerGas, maxPriorityFeePerGas: feeParams.maxPriorityFeePerGas }
            : { gasPrice: feeParams.gasPrice }),
        };
        const hash = await walletClient.sendTransaction(txParams);
        await publicClient.waitForTransactionReceipt({ hash, timeout: 60000 });
        actions.push({
          kind: 'erc20',
          symbol: tok.symbol,
          amount: tok.amount,
          usd: tok.usd,
          feeUsd,
          status: 'SENT',
          txHash: hash,
        });
      }
    } catch (err) {
      actions.push({
        kind: 'erc20',
        symbol: tok.symbol,
        amount: tok.amount,
        usd: tok.usd,
        status: 'ERROR',
        reason: err?.shortMessage || err?.message?.slice(0, 120),
      });
    }
  }

  // 2. Sweep native gas token LAST (exact balance - gas - L1 fee)
  try {
    const nativeBal = await publicClient.getBalance({ address: account.address });
    if (nativeBal > 0n) {
      const [gasEstimate, feeParams] = await Promise.all([
        publicClient.estimateGas({ account: account.address, to: collectorAddress, value: 1n }),
        getFeeParams(publicClient),
      ]);

      // Add slight safety margin on gas limit for L2s like Arbitrum/zkSync where estimateGas varies
      const gasLimit = chainMeta.id === 1 ? gasEstimate : (gasEstimate * 115n) / 100n;
      let totalFeeWei = gasLimit * feeParams.effectivePrice;

      if (chainMeta.opStack) {
        const unsignedTx = serializeTransaction({
          chainId: chainMeta.id,
          to: collectorAddress,
          value: nativeBal,
          gas: gasLimit,
          gasPrice: feeParams.effectivePrice,
          nonce: 0,
          type: 'legacy',
        });
        const l1Fee = await estimateOpL1Fee(publicClient, unsignedTx);
        totalFeeWei += (l1Fee * 130n) / 100n;
      }

      const sendWei = nativeBal - totalFeeWei;
      const balAmount = Number(formatUnits(nativeBal, 18));
      const feeUsd = Number(formatUnits(totalFeeWei, 18)) * nativePrice;
      const netAmount = sendWei > 0n ? Number(formatUnits(sendWei, 18)) : 0;
      const netUsd = netAmount * nativePrice;

      if (sendWei <= 0n || netUsd < minNativeProfitUsd) {
        actions.push({
          kind: 'native',
          symbol: chainMeta.native,
          amount: balAmount,
          netAmount,
          usd: netUsd,
          feeUsd,
          status: sendWei <= 0n ? 'SKIP_GAS_EXCEEDS_BAL' : 'SKIP_BELOW_MIN',
        });
      } else if (!execute) {
        actions.push({
          kind: 'native',
          symbol: chainMeta.native,
          amount: balAmount,
          netAmount,
          usd: netUsd,
          feeUsd,
          status: 'DRY_RUN_READY',
        });
      } else {
        const txParams = {
          account,
          chain: viemChain,
          to: collectorAddress,
          value: sendWei,
          gas: gasLimit,
          ...(feeParams.type === 'eip1559'
            ? { maxFeePerGas: feeParams.maxFeePerGas, maxPriorityFeePerGas: feeParams.maxPriorityFeePerGas }
            : { gasPrice: feeParams.gasPrice }),
        };
        const hash = await walletClient.sendTransaction(txParams);
        await publicClient.waitForTransactionReceipt({ hash, timeout: 60000 });
        actions.push({
          kind: 'native',
          symbol: chainMeta.native,
          amount: balAmount,
          netAmount,
          usd: netUsd,
          feeUsd,
          status: 'SENT',
          txHash: hash,
        });
      }
    }
  } catch (err) {
    actions.push({
      kind: 'native',
      symbol: chainMeta.native,
      status: 'ERROR',
      reason: err?.shortMessage || err?.message?.slice(0, 120),
    });
  }

  return { chainKey, chainName: chainMeta.name, address: account.address, actions };
}

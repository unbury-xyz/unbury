import { createPublicClient, createWalletClient, http, fallback, parseAbi, formatUnits, parseGwei } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { EVM_CHAIN_BY_KEY } from '../chains/evm-chains.js';
import { fetchJson } from '../utils/http.js';
import { getSymbolPrice } from '../utils/prices.js';

const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/;
const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
const ALLOWED_GASZIP_ROUTERS = new Set([
  '0x391e7c679d29bd940d63be94ad22a25d25b5a604',
  '0x2a37d63eadfe4b4682a3c28c1c2cd4f109cc2762',
]);

const WETH_ABI = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function withdraw(uint256 wad) external',
]);

// Native-wrapped token contracts per chain that can be unwrapped 1:1 into native gas via withdraw(uint256)
export const WRAPPED_NATIVE_BY_CHAIN = {
  ethereum: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  arbitrum: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  base: '0x4200000000000000000000000000000000000006',
  optimism: '0x4200000000000000000000000000000000000006',
  polygon: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
  bsc: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  opbnb: '0x4200000000000000000000000000000000000006',
  avalanche: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
  linea: '0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f',
  scroll: '0x5300000000000000000000000000000000000004',
  mantle: '0x78c1b0C915c4FAA5FffA6CAbf0219DA63d7f4cb8',
  gnosis: '0xe91D153E0b41518A2Ce8Dd3D7944Fa863463a97d',
  taiko: '0xA51894664A773981C6C112C43ce576f315d5b1B6',
  robinhood: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
  apechain: '0x48b62137EdfA95a428D35C09E44256a739F6B557',
  ink: '0x4200000000000000000000000000000000000006',
  abstract: '0x3439153EB7AF838Ad19d56E1571FBD09333C2809',
  zetachain: '0x5F0b1a82749cb4E2278EC87F8BF6B618dC71a8bf',
};

function makeChainObj(ch) {
  return {
    id: ch.id,
    name: ch.name,
    nativeCurrency: { name: ch.native, symbol: ch.native, decimals: 18 },
    rpcUrls: { default: { http: ch.rpcs } },
  };
}

function makeTransport(ch, config) {
  const rpcs = config.rpcOverrides?.[ch.key] ? [config.rpcOverrides[ch.key], ...ch.rpcs] : ch.rpcs;
  return fallback(rpcs.map((u) => http(u, { timeout: 15000, retryCount: 1 })));
}

/**
 * Unwrap WETH/WPOL/WBNB/WAPE/etc. into native gas token using withdraw(balance) (~30-45k gas).
 */
export async function unwrapWrappedNative({ chainKey, privateKey, config, execute = false }) {
  const wrappedAddr = WRAPPED_NATIVE_BY_CHAIN[chainKey];
  const ch = EVM_CHAIN_BY_KEY.get(chainKey);
  if (!wrappedAddr || !ch) return null;

  const account = privateKeyToAccount(privateKey);
  const viemChain = makeChainObj(ch);
  const transport = makeTransport(ch, config);
  const publicClient = createPublicClient({ chain: viemChain, transport });

  try {
    const bal = await publicClient.readContract({
      address: wrappedAddr,
      abi: WETH_ABI,
      functionName: 'balanceOf',
      args: [account.address],
    });
    if (bal <= 0n) return null;

    if (!execute) {
      return { chainKey, chainName: ch.name, wrappedAddr, amount: formatUnits(bal, 18), status: 'DRY_RUN_UNWRAP' };
    }

    const walletClient = createWalletClient({ account, chain: viemChain, transport });
    const gasEst = await publicClient.estimateContractGas({
      account: account.address,
      address: wrappedAddr,
      abi: WETH_ABI,
      functionName: 'withdraw',
      args: [bal],
    });
    const gasPrice = await publicClient.getGasPrice();
    const nativeBal = await publicClient.getBalance({ address: account.address });
    if (nativeBal < gasEst * gasPrice) {
      return { chainKey, chainName: ch.name, amount: formatUnits(bal, 18), status: 'SKIP_NO_GAS_FOR_UNWRAP' };
    }

    const hash = await walletClient.writeContract({
      account,
      chain: viemChain,
      address: wrappedAddr,
      abi: WETH_ABI,
      functionName: 'withdraw',
      args: [bal],
      gas: (gasEst * 115n) / 100n,
      gasPrice,
    });
    await publicClient.waitForTransactionReceipt({ hash, timeout: 60000 });
    return { chainKey, chainName: ch.name, amount: formatUnits(bal, 18), status: 'UNWRAPPED', txHash: hash };
  } catch (err) {
    return { chainKey, chainName: ch.name, status: 'ERROR', reason: err?.shortMessage || err?.message?.slice(0, 120) };
  }
}

/**
 * Bridge native gas coin from originChainKey -> targetChainKey via Gas.zip v2!
 * Gas.zip uses a tiny ~21k-50k gas direct deposit tx and supports Taiko, Robinhood, Gnosis,
 * Polygon, opBNB, Avalanche, Mantle, ZetaChain, Celo, etc. with pennies of fees!
 */
export async function bridgeNativeViaGasZip({
  originChainKey,
  targetChainKey = 'arbitrum',
  privateKey,
  recipientAddress = null,
  prices,
  config,
  execute = false,
}) {
  const originChain = EVM_CHAIN_BY_KEY.get(originChainKey);
  const targetChain = EVM_CHAIN_BY_KEY.get(targetChainKey);
  if (!originChain || !targetChain || originChain.id === targetChain.id) {
    return { originChainKey, status: 'SKIP_INVALID_CHAIN' };
  }

  const account = privateKeyToAccount(privateKey);
  const recipient = recipientAddress || account.address;
  const viemChain = makeChainObj(originChain);
  const transport = makeTransport(originChain, config);
  const publicClient = createPublicClient({ chain: viemChain, transport });

  try {
    const [freshBal, rpcGasPrice] = await Promise.all([
      publicClient.getBalance({ address: account.address }),
      publicClient.getGasPrice(),
    ]);
    // Gnosis validators ignore < 1-2 gwei txs even if RPC reports 0.002 gwei!
    const gasPrice = originChain.id === 100 && rpcGasPrice < parseGwei('3') ? parseGwei('3') : rpcGasPrice;

    // Direct deposit to Gas.zip router takes ~25k-55k gas; reserve safely
    const reserve = gasPrice * 75_000n + (originChain.opStack ? 8_000_000_000_000n : 0n);
    const sendWei = freshBal - reserve;
    if (sendWei <= 0n) {
      return { originChainKey, originChainName: originChain.name, status: 'SKIP_INSUFFICIENT_FOR_GAS' };
    }

    const inAmount = Number(formatUnits(sendWei, 18));
    const inUsd = inAmount * getSymbolPrice(prices, originChain.native);

    const quoteUrl = `https://backend.gas.zip/v2/quotes/${originChain.id}/${sendWei.toString()}/${targetChain.id}?from=${account.address}&to=${recipient}`;
    let quote;
    try {
      quote = await fetchJson(quoteUrl, { timeoutMs: 12000, retries: 1 });
    } catch (qErr) {
      const msg = qErr?.message || '';
      if (/Below Minimum|unsupported|400/i.test(msg)) {
        return { originChainKey, originChainName: originChain.name, inUsd, status: 'GASZIP_BELOW_MIN', reason: msg.slice(0, 120) };
      }
      throw qErr;
    }

    const outItem = quote?.quotes?.[0];
    const contractTo = quote?.contractDepositTxn?.to;
    const contractData = quote?.contractDepositTxn?.data;
    const contractValue = quote?.contractDepositTxn?.value ? BigInt(quote.contractDepositTxn.value) : sendWei;

    if (!outItem || !contractTo || !contractData) {
      return { originChainKey, originChainName: originChain.name, inUsd, status: 'GASZIP_NO_ROUTE' };
    }

    // Sanity-check external Gas.zip router address, recipient bytes, and value before signing
    const recipientBytes = recipient.toLowerCase().slice(2);
    if (
      !EVM_ADDR_RE.test(contractTo) ||
      !ALLOWED_GASZIP_ROUTERS.has(contractTo.toLowerCase()) ||
      typeof contractData !== 'string' ||
      !/^0x([0-9a-f]{2})+$/i.test(contractData) ||
      !contractData.toLowerCase().includes(recipientBytes) ||
      contractValue !== sendWei
    ) {
      return {
        originChainKey,
        originChainName: originChain.name,
        inUsd,
        status: 'ERROR',
        reason: 'Gas.zip quote failed router/recipient/value sanity check',
      };
    }

    const outUsd = Number(outItem.usd || 0);
    const feeUsd = Math.max(0, inUsd - outUsd);

    if (outUsd < 0.03 || (inUsd > 0 && outUsd < inUsd * 0.45)) {
      return { originChainKey, originChainName: originChain.name, inUsd, outUsd, feeUsd, status: 'SKIP_UNPROFITABLE' };
    }

    if (!execute) {
      return {
        originChainKey,
        originChainName: originChain.name,
        targetChainKey,
        inAmount,
        inUsd,
        outUsd,
        feeUsd,
        to: contractTo,
        status: 'DRY_RUN_READY',
      };
    }

    // Re-check exact gas on the actual Gas.zip deposit calldata!
    const gasEst = await publicClient.estimateGas({
      account: account.address,
      to: contractTo,
      data: contractData,
      value: contractValue,
    });
    const gasLimit = (gasEst * 120n) / 100n;
    const exactGasCost = gasLimit * gasPrice + (originChain.opStack ? 8_000_000_000_000n : 0n);
    if (freshBal < contractValue + exactGasCost) {
      return {
        originChainKey,
        originChainName: originChain.name,
        inUsd,
        outUsd,
        status: 'SKIP_TIGHT_GAS',
        reason: `bal=${freshBal} < val+gas=${contractValue + exactGasCost}`,
      };
    }

    const walletClient = createWalletClient({ account, chain: viemChain, transport });
    const hash = await walletClient.sendTransaction({
      account,
      chain: viemChain,
      to: contractTo,
      data: contractData,
      value: contractValue,
      gas: gasLimit,
      gasPrice,
    });
    await publicClient.waitForTransactionReceipt({ hash, timeout: 90000 });

    return {
      originChainKey,
      originChainName: originChain.name,
      targetChainKey,
      inAmount,
      inUsd,
      outUsd,
      feeUsd,
      txHash: hash,
      status: 'BRIDGED_GASZIP',
    };
  } catch (err) {
    return {
      originChainKey,
      originChainName: originChain.name,
      status: 'ERROR',
      reason: err?.shortMessage || err?.message?.slice(0, 140),
    };
  }
}

/**
 * LI.FI fallback for native coins when both Gas.zip & Relay fail (e.g. Polygon POL, Mantle, etc.).
 */
export async function bridgeNativeViaLiFi({
  originChainKey,
  targetChainKey = 'arbitrum',
  privateKey,
  recipientAddress = null,
  config,
  execute = false,
}) {
  const originChain = EVM_CHAIN_BY_KEY.get(originChainKey);
  const targetChain = EVM_CHAIN_BY_KEY.get(targetChainKey);
  if (!originChain || !targetChain || originChain.id === targetChain.id) {
    return { originChainKey, status: 'SKIP_INVALID_CHAIN' };
  }
  const account = privateKeyToAccount(privateKey);
  const recipient = recipientAddress || account.address;
  const viemChain = makeChainObj(originChain);
  const transport = makeTransport(originChain, config);
  const publicClient = createPublicClient({ chain: viemChain, transport });

  try {
    const [freshBal, fees] = await Promise.all([
      publicClient.getBalance({ address: account.address }),
      publicClient.estimateFeesPerGas().catch(async () => ({ maxFeePerGas: (await publicClient.getGasPrice()) * 2n })),
    ]);
    let maxFee = ((fees.maxFeePerGas || parseGwei('30')) * 130n) / 100n;
    if (originChain.id === 100 && maxFee < parseGwei('3')) maxFee = parseGwei('3');
    const sendWei = freshBal - maxFee * 350_000n - (originChain.opStack ? 12_000_000_000_000n : 0n);
    if (sendWei <= 0n) return { originChainKey, originChainName: originChain.name, status: 'SKIP_INSUFFICIENT_FOR_GAS' };

    const qs = `fromChain=${originChain.id}&toChain=${targetChain.id}&fromToken=0x0000000000000000000000000000000000000000&toToken=0x0000000000000000000000000000000000000000&fromAmount=${sendWei.toString()}&fromAddress=${account.address}&toAddress=${recipient}`;
    const q = await fetchJson(`https://li.quest/v1/quote?${qs}`, { timeoutMs: 12000, retries: 0 });
    const inUsd = Number(q?.estimate?.fromAmountUSD || 0);
    const outUsd = Number(q?.estimate?.toAmountUSD || 0);
    const feeUsd = Math.max(0, inUsd - outUsd);
    if (outUsd < 0.04 || (inUsd > 0 && outUsd < inUsd * 0.45) || !q?.transactionRequest?.to) {
      return { originChainKey, originChainName: originChain.name, inUsd, outUsd, feeUsd, status: 'SKIP_LIFI_UNPROFITABLE' };
    }

    // Sanity-check external LI.FI quote metadata and transaction payload before signing
    const tr = q.transactionRequest;
    const trData = String(tr.data || '0x');
    const trValue = BigInt(tr.value || '0');
    if (
      Number(q?.action?.fromChainId) !== originChain.id ||
      Number(q?.action?.toChainId) !== targetChain.id ||
      String(q?.action?.toAddress || '').toLowerCase() !== recipient.toLowerCase() ||
      String(q?.action?.fromAmount || '') !== sendWei.toString() ||
      !EVM_ADDR_RE.test(String(tr.to || '')) ||
      String(tr.to).toLowerCase() === ZERO_ADDR ||
      (tr.chainId !== undefined && Number(tr.chainId) !== originChain.id) ||
      (tr.from && String(tr.from).toLowerCase() !== account.address.toLowerCase()) ||
      trValue !== sendWei ||
      !/^0x([0-9a-f]{2})*$/i.test(trData) ||
      /^0x(095ea7b3|a22cb465|23b872dd|a9059cbb)/i.test(trData)
    ) {
      return {
        originChainKey,
        originChainName: originChain.name,
        inUsd,
        outUsd,
        status: 'ERROR',
        reason: 'LI.FI quote failed recipient/chain/value/selector sanity check',
      };
    }

    if (!execute) {
      return { originChainKey, originChainName: originChain.name, targetChainKey, inUsd, outUsd, feeUsd, status: 'DRY_RUN_READY' };
    }
    const walletClient = createWalletClient({ account, chain: viemChain, transport });
    const hash = await walletClient.sendTransaction({
      account, chain: viemChain, to: tr.to, data: trData, value: trValue,
    });
    await publicClient.waitForTransactionReceipt({ hash, timeout: 90000 });
    return { originChainKey, originChainName: originChain.name, targetChainKey, inUsd, outUsd, feeUsd, txHash: hash, status: 'BRIDGED_LIFI' };
  } catch (err) {
    return { originChainKey, originChainName: originChain.name, status: 'ERROR', reason: err?.shortMessage || err?.message?.slice(0, 140) };
  }
}

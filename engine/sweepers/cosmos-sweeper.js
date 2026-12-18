import { DirectSecp256k1Wallet } from '@cosmjs/proto-signing';
import { SigningStargateClient, GasPrice } from '@cosmjs/stargate';
import { COSMOS_CHAIN_BY_KEY } from '../chains/cosmos-chains.js';
import { getSymbolPrice } from '../utils/prices.js';

function hexToUint8(hex) {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  return Uint8Array.from(Buffer.from(clean, 'hex'));
}

/**
 * Sweep standard secp256k1 Cosmos SDK chains (Cosmos Hub, Osmosis, Celestia, Neutron, Stride, etc.).
 * Note: ethsecp256k1 chains (Injective/Dymension) are flagged for manual/specialized signing.
 */
export async function sweepCosmosAccount({
  chainKey,
  privateKeyHex,
  collectorAddress,
  prices,
  config,
  execute = false,
}) {
  const chain = COSMOS_CHAIN_BY_KEY.get(chainKey);
  if (!chain) throw new Error(`Unknown Cosmos chain: ${chainKey}`);

  if (chain.algo !== 'secp256k1') {
    return {
      chainKey,
      actions: [{ kind: 'cosmos_native', symbol: chain.symbol, status: 'SKIP_MANUAL_ETHSECP256K1', reason: 'Use Keplr/Injective/Dymension UI for ethsecp256k1' }],
    };
  }

  const wallet = await DirectSecp256k1Wallet.fromKey(hexToUint8(privateKeyHex), chain.prefix);
  const [account] = await wallet.getAccounts();
  if (account.address.toLowerCase() === collectorAddress.toLowerCase()) {
    return { chainKey, address: account.address, skipped: 'Address is already the collector', actions: [] };
  }

  const rpcUrl = config.rpcOverrides?.[chainKey] || chain.rpcs[0];
  const gasPrice = GasPrice.fromString(chain.gasPrice);
  const unitPrice = getSymbolPrice(prices, chain.symbol);
  const minProfitUsd = config.sweep?.minNativeProfitUsd ?? 0.05;
  const actions = [];

  try {
    const client = await SigningStargateClient.connectWithSigner(rpcUrl, wallet, { gasPrice });
    const bal = await client.getBalance(account.address, chain.denom);
    const raw = BigInt(bal.amount || '0');

    // Standard bank MsgSend gas = ~100,000 units
    const gasUnits = 110_000n;
    const feeAmount = BigInt(Math.ceil(Number(gasPrice.amount.toString()) * Number(gasUnits)));
    const sendRaw = raw - feeAmount;
    const div = 10 ** chain.decimals;
    const netAmount = sendRaw > 0n ? Number(sendRaw) / div : 0;
    const netUsd = netAmount * unitPrice;

    if (sendRaw <= 0n || netUsd < minProfitUsd) {
      if (raw > 0n) {
        actions.push({
          kind: 'cosmos_native',
          symbol: chain.symbol,
          amount: Number(raw) / div,
          netAmount,
          usd: netUsd,
          status: sendRaw <= 0n ? 'SKIP_GAS_EXCEEDS_BAL' : 'SKIP_BELOW_MIN',
        });
      }
    } else if (!execute) {
      actions.push({
        kind: 'cosmos_native',
        symbol: chain.symbol,
        amount: Number(raw) / div,
        netAmount,
        usd: netUsd,
        status: 'DRY_RUN_READY',
      });
    } else {
      const fee = {
        amount: [{ denom: chain.denom, amount: feeAmount.toString() }],
        gas: gasUnits.toString(),
      };
      const res = await client.sendTokens(
        account.address,
        collectorAddress,
        [{ denom: chain.denom, amount: sendRaw.toString() }],
        fee,
        ''
      );
      actions.push({
        kind: 'cosmos_native',
        symbol: chain.symbol,
        amount: Number(raw) / div,
        netAmount,
        usd: netUsd,
        status: res.code === 0 ? 'SENT' : 'ERROR',
        txHash: res.transactionHash,
        reason: res.code === 0 ? undefined : res.rawLog?.slice(0, 120),
      });
    }
    client.disconnect();
  } catch (err) {
    actions.push({
      kind: 'cosmos_native',
      symbol: chain.symbol,
      status: 'ERROR',
      reason: err?.message?.slice(0, 140),
    });
  }

  return { chainKey, chainName: chain.name, address: account.address, actions };
}

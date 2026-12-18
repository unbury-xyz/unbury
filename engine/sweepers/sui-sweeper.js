import { Transaction } from '@mysten/sui/transactions';
import { getSuiClient } from '../scanners/sui-scanner.js';
import { getSymbolPrice } from '../utils/prices.js';

/**
 * Sweeps ALL SUI (and optional non-SUI coins) from a Sui keypair -> collectorAddress.
 * Uses `tx.transferObjects([tx.gas], collector)` so literally 100% of SUI minus exact gas is sent!
 */
export async function sweepSuiWallet({
  keypair,
  collectorAddress,
  prices,
  config,
  execute = false,
}) {
  const address = keypair.getPublicKey().toSuiAddress();
  if (address.toLowerCase() === collectorAddress.toLowerCase()) {
    return { address, skipped: 'Address is already the collector', actions: [] };
  }

  const client = getSuiClient(config);
  const suiPrice = getSymbolPrice(prices, 'SUI');
  const minProfitUsd = config.sweep?.minNativeProfitUsd ?? 0.05;
  const actions = [];

  try {
    const balances = await client.getAllBalances({ owner: address });
    const suiEntry = balances.find((b) => b.coinType === '0x2::sui::SUI');
    const suiRaw = BigInt(suiEntry?.totalBalance || '0');
    const otherCoins = balances.filter((b) => b.coinType !== '0x2::sui::SUI' && BigInt(b.totalBalance || '0') > 0n);

    // Typical Sui transfer gas is ~0.002 - 0.004 SUI (2,000,000 - 4,000,000 MIST)
    const estimatedGasMist = 4_000_000n;
    const suiAmount = Number(suiRaw) / 1e9;
    const netSui = suiRaw > estimatedGasMist ? Number(suiRaw - estimatedGasMist) / 1e9 : 0;
    const netUsd = netSui * suiPrice;

    // 1. Transfer valuable non-SUI coins first if wallet has gas (skip $0 spam meme coins!)
    const REAL_SUI_COIN_RE = /^(USDC|USDT|WETH|ETH|WBTC|BTC|DEEP|NS|CETUS|WAL|SCA|NAVX|BLUE|HASUI|VSUI|AFSUI|X_SUI|I_SUI|BUCK|AUSD|USDY|LBTC)$/i;
    const valuableCoins = otherCoins.filter((c) => {
      const sym = c.coinType.split('::').pop() || '';
      return REAL_SUI_COIN_RE.test(sym);
    });
    if (valuableCoins.length > 0 && suiRaw > estimatedGasMist * 2n) {
      for (const coin of valuableCoins) {
        const symbol = coin.coinType.split('::').pop() || 'COIN';
        if (!execute) {
          actions.push({
            kind: 'sui_coin',
            symbol,
            coinType: coin.coinType,
            status: 'DRY_RUN_READY',
          });
        } else {
          try {
            const allObjs = await client.getCoins({ owner: address, coinType: coin.coinType });
            const ids = allObjs.data.map((c) => c.coinObjectId);
            if (ids.length > 0) {
              const tx = new Transaction();
              const objs = ids.map((id) => tx.object(id));
              tx.transferObjects(objs, collectorAddress);
              const res = await client.signAndExecuteTransaction({ signer: keypair, transaction: tx });
              await client.waitForTransaction({ digest: res.digest });
              actions.push({ kind: 'sui_coin', symbol, status: 'SENT', txHash: res.digest });
            }
          } catch (err) {
            actions.push({ kind: 'sui_coin', symbol, status: 'ERROR', reason: err?.message?.slice(0, 120) });
          }
        }
      }
    }

    // 2. Sweep ALL remaining SUI using tx.gas (leaves exact 0 MIST!)
    if (suiRaw <= estimatedGasMist || netUsd < minProfitUsd) {
      if (suiRaw > 0n) {
        actions.push({
          kind: 'native_sui',
          amount: suiAmount,
          netAmount: netSui,
          usd: netUsd,
          status: suiRaw <= estimatedGasMist ? 'SKIP_GAS_EXCEEDS_BAL' : 'SKIP_BELOW_MIN',
        });
      }
    } else if (!execute) {
      actions.push({
        kind: 'native_sui',
        amount: suiAmount,
        netAmount: netSui,
        usd: netUsd,
        status: 'DRY_RUN_READY',
      });
    } else {
      const tx = new Transaction();
      tx.transferObjects([tx.gas], collectorAddress);
      const res = await client.signAndExecuteTransaction({ signer: keypair, transaction: tx });
      actions.push({
        kind: 'native_sui',
        amount: suiAmount,
        netAmount: netSui,
        usd: netUsd,
        status: 'SENT',
        txHash: res.digest,
      });
    }
  } catch (err) {
    actions.push({
      kind: 'native_sui',
      status: 'ERROR',
      reason: err?.message?.slice(0, 140),
    });
  }

  return { address, actions };
}

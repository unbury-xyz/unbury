import { Aptos, AptosConfig, Network } from '@aptos-labs/ts-sdk';
import { getSymbolPrice } from '../utils/prices.js';

export async function sweepAptosWallet({
  account,
  collectorAddress,
  assetsToSweep = [],
  keepGasApt = 0,
  prices,
  config,
  execute = false,
}) {
  const address = account.accountAddress.toStringLong();
  if (address.toLowerCase() === collectorAddress.toLowerCase()) {
    return { address, skipped: 'Address is already the collector', actions: [] };
  }

  const aptosConfig = new AptosConfig({
    network: Network.MAINNET,
    ...(config?.rpcOverrides?.aptos ? { fullnode: config.rpcOverrides.aptos } : {}),
  });
  const aptos = new Aptos(aptosConfig);
  const aptPrice = getSymbolPrice(prices, 'APT');
  const minProfitUsd = config.sweep?.minNativeProfitUsd ?? 0.05;
  const minTokenUsd = 0.05;
  const actions = [];

  try {
    // 1. Sweep valuable non-APT tokens FIRST (both legacy CoinStore "::" and Fungible Assets)
    const tokenList = (assetsToSweep || []).filter(
      (a) => a.assetType && !/aptos_coin::AptosCoin$/i.test(a.assetType) && BigInt(a.raw || '0') > 0n && (a.usd ?? 0) >= minTokenUsd
    );
    for (const tok of tokenList) {
      if (!execute) {
        actions.push({ kind: `apt_tok:${tok.symbol}`, amount: tok.amount, usd: tok.usd, status: 'DRY_RUN_READY' });
        continue;
      }
      try {
        const isLegacyCoin = tok.assetType.includes('::');
        const txn = isLegacyCoin
          ? await aptos.transaction.build.simple({
              sender: account.accountAddress,
              data: {
                function: '0x1::aptos_account::transfer_coins',
                typeArguments: [tok.assetType],
                functionArguments: [collectorAddress, BigInt(tok.raw)],
              },
            })
          : await aptos.transaction.build.simple({
              sender: account.accountAddress,
              data: {
                function: '0x1::primary_fungible_store::transfer',
                typeArguments: ['0x1::fungible_asset::Metadata'],
                functionArguments: [tok.assetType, collectorAddress, BigInt(tok.raw)],
              },
            });
        const committed = await aptos.signAndSubmitTransaction({ signer: account, transaction: txn });
        await aptos.waitForTransaction({ transactionHash: committed.hash });
        actions.push({ kind: `apt_tok:${tok.symbol}`, amount: tok.amount, usd: tok.usd, status: 'SENT', txHash: committed.hash });
      } catch (err) {
        actions.push({ kind: `apt_tok:${tok.symbol}`, amount: tok.amount, usd: tok.usd, status: 'ERROR', reason: err?.message?.slice(0, 120) });
      }
    }

    // 2. Re-read fresh APT balance and sweep native APT LAST
    const octas = BigInt(await aptos.getAccountAPTAmount({ accountAddress: account.accountAddress }));
    const keepOctas = BigInt(Math.round(keepGasApt * 1e8));
    // Typical Aptos transfer uses ~500-1500 gas units @ 100 octas = ~150,000 octas (~0.0015 APT)
    const gasBufferOctas = 250_000n + keepOctas;
    const sendOctas = octas - gasBufferOctas;
    const aptAmount = Number(octas) / 1e8;
    const netApt = sendOctas > 0n ? Number(sendOctas) / 1e8 : 0;
    const netUsd = netApt * aptPrice;

    if (sendOctas <= 0n || netUsd < minProfitUsd) {
      if (octas > 0n) {
        actions.push({
          kind: 'native_apt',
          amount: aptAmount,
          netAmount: netApt,
          usd: netUsd,
          status: sendOctas <= 0n ? 'SKIP_GAS_EXCEEDS_BAL' : 'SKIP_BELOW_MIN',
        });
      }
    } else if (!execute) {
      actions.push({
        kind: 'native_apt',
        amount: aptAmount,
        netAmount: netApt,
        usd: netUsd,
        status: 'DRY_RUN_READY',
      });
    } else {
      const txn = await aptos.transferCoinTransaction({
        sender: account.accountAddress,
        recipient: collectorAddress,
        amount: sendOctas,
      });
      const committed = await aptos.signAndSubmitTransaction({ signer: account, transaction: txn });
      await aptos.waitForTransaction({ transactionHash: committed.hash });
      actions.push({
        kind: 'native_apt',
        amount: aptAmount,
        netAmount: netApt,
        usd: netUsd,
        status: 'SENT',
        txHash: committed.hash,
      });
    }
  } catch (err) {
    actions.push({
      kind: 'native_apt',
      status: 'ERROR',
      reason: err?.message?.slice(0, 140),
    });
  }

  return { address, actions };
}

import * as btc from '@scure/btc-signer';
import { secp256k1 } from '@noble/curves/secp256k1';
import { getSymbolPrice } from '../utils/prices.js';

/**
 * Bitcoin UTXO Sweeper with STRICT Ordinals / Runes / Dust Protection.
 * NEVER spends UTXOs <= 1,000 sats (or <= 10,000 sats on Taproot bc1p) so
 * Ordinals inscriptions, .unisat domains, and Runes are never burned!
 */
export async function sweepBitcoinAddress({
  address,
  format,
  privateKeyBytes,
  collectorAddress,
  prices,
  minUsd = 0.5,
  execute = false,
}) {
  if (!collectorAddress || address === collectorAddress) {
    return { address, actions: [] };
  }

  const btcPrice = getSymbolPrice(prices, 'BTC');
  const isTaproot = address.toLowerCase().startsWith('bc1p');
  const isSegwit = address.toLowerCase().startsWith('bc1q');
  const protectThreshold = isTaproot ? 10_000 : 1_000;

  try {
    const [utxoRes, feeRes] = await Promise.all([
      fetch(`https://mempool.space/api/address/${encodeURIComponent(address)}/utxo`, {
        signal: AbortSignal.timeout(8000),
      }),
      fetch('https://mempool.space/api/v1/fees/recommended', {
        signal: AbortSignal.timeout(6000),
      }),
    ]);
    if (!utxoRes.ok) return { address, actions: [] };
    const utxos = await utxoRes.json();
    if (!Array.isArray(utxos) || utxos.length === 0) return { address, actions: [] };

    const feeRates = feeRes.ok ? await feeRes.json() : { halfHourFee: 4 };
    const satPerVb = Math.max(2, Math.min(25, Number(feeRates.halfHourFee || 4)));

    const spendable = utxos.filter(
      (u) => Number(u.value || 0) > protectThreshold && u.status?.confirmed !== false
    );
    if (spendable.length === 0) return { address, actions: [] };

    const totalSats = spendable.reduce((s, u) => s + Number(u.value), 0);
    const estVbytes = spendable.length * (isTaproot ? 58 : 68) + 43;
    const feeSats = estVbytes * satPerVb;
    const sendSats = totalSats - feeSats;
    const sendUsd = (sendSats / 1e8) * btcPrice;
    const feeUsd = (feeSats / 1e8) * btcPrice;

    if (sendSats <= 546 || sendUsd < minUsd) {
      return {
        address,
        actions: [
          {
            kind: 'btc_sweep',
            symbol: 'BTC',
            usd: Math.max(0, sendUsd),
            feeUsd,
            status: 'SKIPPED',
            reason:
              sendSats <= 546 ? 'Network fee exceeds spendable UTXOs' : `Below minUsd ($${minUsd})`,
          },
        ],
      };
    }

    if (!isSegwit && !isTaproot) {
      return {
        address,
        actions: [
          {
            kind: 'btc_sweep',
            symbol: 'BTC',
            usd: sendUsd,
            feeUsd,
            status: 'SKIPPED',
            reason: `Legacy/nested format (${format}) — sweep via UniSat/Electrum`,
          },
        ],
      };
    }

    if (!execute || !privateKeyBytes) {
      return {
        address,
        actions: [
          {
            kind: 'btc_sweep',
            symbol: 'BTC',
            usd: sendUsd,
            feeUsd,
            status: 'PLANNED',
          },
        ],
      };
    }

    const compressedPub = secp256k1.getPublicKey(privateKeyBytes, true);
    const spendScript = isTaproot
      ? btc.p2tr(compressedPub.slice(1))
      : btc.p2wpkh(compressedPub);

    const tx = new btc.Transaction();
    for (const u of spendable) {
      const inp = {
        txid: u.txid,
        index: u.vout,
        witnessUtxo: {
          script: spendScript.script,
          amount: BigInt(u.value),
        },
      };
      if (isTaproot) {
        inp.tapInternalKey = spendScript.tapInternalKey;
      }
      tx.addInput(inp);
    }

    tx.addOutputAddress(collectorAddress, BigInt(sendSats));
    tx.sign(privateKeyBytes);
    tx.finalize();
    const rawHex = Buffer.from(tx.extract()).toString('hex');

    const pushRes = await fetch('https://mempool.space/api/tx', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: rawHex,
      signal: AbortSignal.timeout(10000),
    });
    const pushTxt = await pushRes.text();
    if (!pushRes.ok) {
      throw new Error(pushTxt.slice(0, 140));
    }
    const txid = pushTxt.trim();
    return {
      address,
      actions: [
        {
          kind: 'btc_sweep',
          symbol: 'BTC',
          usd: sendUsd,
          feeUsd,
          status: 'SENT',
          txHash: txid,
          explorerUrl: `https://mempool.space/tx/${txid}`,
        },
      ],
    };
  } catch (err) {
    return {
      address,
      actions: [
        {
          kind: 'btc_sweep',
          symbol: 'BTC',
          usd: 0,
          feeUsd: 0,
          status: 'ERROR',
          reason: err?.message?.slice(0, 140),
        },
      ],
    };
  }
}

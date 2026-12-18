import { fetchJson } from '../utils/http.js';
import { getSymbolPrice } from '../utils/prices.js';

let cachedFeeRate = null;
let cachedFbPrice = null;

export async function getBtcRecommendedFeeRate() {
  if (cachedFeeRate !== null) return cachedFeeRate;
  try {
    const fees = await fetchJson('https://mempool.space/api/v1/fees/recommended', { timeoutMs: 8000, retries: 1 });
    cachedFeeRate = Number(fees?.hourFee || fees?.halfHourFee || 5);
  } catch {
    cachedFeeRate = 5;
  }
  return cachedFeeRate;
}

export async function getFractalBtcPriceUsd() {
  if (cachedFbPrice !== null) return cachedFbPrice;
  try {
    const res = await fetchJson(
      'https://api.coingecko.com/api/v3/simple/price?ids=fractal-bitcoin&vs_currencies=usd',
      { timeoutMs: 7000, retries: 1 },
    );
    cachedFbPrice = Number(res?.['fractal-bitcoin']?.usd || 0);
  } catch {
    cachedFbPrice = 0;
  }
  return cachedFbPrice;
}

/**
 * Decode x-only 32-byte taproot pubkey hex directly from a bc1p... bech32m address.
 */
function taprootXOnlyPubkeyHex(address) {
  if (!address || !address.toLowerCase().startsWith('bc1p')) return null;
  try {
    const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
    const lower = address.toLowerCase();
    const pos = lower.lastIndexOf('1');
    const data5 = [...lower.slice(pos + 1, -6)].map((c) => CHARSET.indexOf(c));
    if (data5.some((v) => v < 0) || data5[0] !== 1) return null;
    let acc = 0;
    let bits = 0;
    const out = [];
    for (const v of data5.slice(1)) {
      acc = (acc << 5) | v;
      bits += 5;
      while (bits >= 8) {
        bits -= 8;
        out.push((acc >> bits) & 0xff);
      }
    }
    return out.length === 32 ? Buffer.from(out).toString('hex') : null;
  } catch {
    return null;
  }
}

/**
 * Scan Bitcoin Mainnet (UTXOs, unlocked vs locked asset sats, Ordinals + floor prices,
 * Runes, BRC-20, Alkanes, Babylon Staking) AND Fractal Bitcoin (FB balance, Fractal Runes,
 * Fractal BRC-20, PizzaSwap balances & LP pools/rewards) using keyless live APIs.
 */
async function fetchBtcAddressAndUtxos(address) {
  const providers = ['https://mempool.space/api', 'https://blockstream.info/api'];
  let lastErr = null;
  for (const base of providers) {
    try {
      const [info, utxos] = await Promise.all([
        fetchJson(`${base}/address/${address}`, { timeoutMs: 12000, retries: 1 }),
        fetchJson(`${base}/address/${address}/utxo`, { timeoutMs: 12000, retries: 1 }).catch(() => []),
      ]);
      if (info && info.chain_stats) return { info, utxos };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All BTC Esplora providers failed');
}

export async function scanBtcAddress(address, format, prices, opts = {}) {
  try {
    const [{ info, utxos }, feeRate, fbPrice] = await Promise.all([
      fetchBtcAddressAndUtxos(address),
      getBtcRecommendedFeeRate(),
      getFractalBtcPriceUsd(),
    ]);

    const chainStats = info?.chain_stats || {};
    const mempoolStats = info?.mempool_stats || {};
    const confirmedSats = (chainStats.funded_txo_sum || 0) - (chainStats.spent_txo_sum || 0);
    const unconfirmedSats = (mempoolStats.funded_txo_sum || 0) - (mempoolStats.spent_txo_sum || 0);
    const totalSats = confirmedSats + unconfirmedSats;
    const btcAmount = totalSats / 1e8;
    const btcPrice = getSymbolPrice(prices, 'BTC');
    const usd = btcAmount * btcPrice;
    const txCount = (chainStats.tx_count || 0) + (mempoolStats.tx_count || 0);
    const utxoCount = Array.isArray(utxos) ? utxos.length : 0;

    // 1. Keyless UniSat v5 BTC Mainnet summary + Ordinals Wallet (collection floors & frozen sats)
    //    + Fractal Bitcoin balance + PizzaSwap (only skip extra detail calls if 0 activity everywhere)
    let unisatSummary = null;
    let ordWallet = null;
    let runesList = [];
    let brc20List = [];
    let alkanesList = [];
    let plainUtxos = [];
    let fractal = {
      totalFb: 0,
      liquidFb: 0,
      inscriptionFb: 0,
      usd: 0,
      inscriptionsCount: 0,
      runesCount: 0,
      brc20Count: 0,
      pizzaSwapUsd: 0,
      pizzaSwapLpUsd: 0,
      pizzaSwapBalances: [],
      pizzaSwapLps: [],
    };
    let babylonDelegations = [];

    const hasBtcHistoryOrUtxo = totalSats > 0 || txCount > 0;
    const [uSumRes, owRes, fbBalRes, fbSwapRes, fbLpRes] = await Promise.all([
      hasBtcHistoryOrUtxo
        ? fetchJson(`https://wallet-api.unisat.io/v5/address/summary?address=${address}`, { timeoutMs: 9000, retries: 1 }).catch(() => null)
        : Promise.resolve(null),
      totalSats > 0
        ? fetchJson(`https://turbo.ordinalswallet.com/wallet/${address}`, { timeoutMs: 9000, retries: 0 }).catch(() => null)
        : Promise.resolve(null),
      fetchJson(`https://wallet-api-fractal.unisat.io/v5/address/balance?address=${address}`, { timeoutMs: 8000, retries: 0 }).catch(() => null),
      fetchJson(`https://open-api-fractal.unisat.io/v1/brc20-swap/all_balance?address=${address}`, { timeoutMs: 8000, retries: 0 }).catch(() => null),
      fetchJson(`https://open-api-fractal.unisat.io/v1/brc20-swap/my_pool_list?address=${address}&start=0&limit=50`, { timeoutMs: 8000, retries: 0 }).catch(() => null),
    ]);

    if (uSumRes?.code === 0 && uSumRes?.data) {
      unisatSummary = uSumRes.data;
    }
    if (owRes && typeof owRes === 'object' && typeof owRes.frozen_balance === 'number') {
      ordWallet = owRes;
    }

    // Fetch Runes / BRC-20 / Alkanes / Plain UTXOs details only when UniSat flags them or sats > 0
    const needRunes = (unisatSummary?.runesCount || 0) > 0;
    const needBrc20 = (unisatSummary?.brc20Count || 0) > 0 || (unisatSummary?.brc20Count5Byte || 0) > 0;
    const needPlainUtxo = totalSats > 0 && (unisatSummary?.btcSatoshis || 0) > 0;
    const xOnlyPk = opts.xOnlyPubkeyHex || taprootXOnlyPubkeyHex(address);

    const [runesRes, brcRes, alkRes, plainRes, babRes] = await Promise.all([
      needRunes
        ? fetchJson(`https://wallet-api.unisat.io/v5/runes/list?address=${address}&cursor=0&size=50`, { timeoutMs: 8000, retries: 0 }).catch(() => null)
        : Promise.resolve(null),
      needBrc20
        ? fetchJson(`https://wallet-api.unisat.io/v5/brc20/list?address=${address}&cursor=0&size=50`, { timeoutMs: 8000, retries: 0 }).catch(() => null)
        : Promise.resolve(null),
      totalSats > 0
        ? fetchJson(`https://wallet-api.unisat.io/v5/alkanes/list?address=${address}&cursor=0&size=50`, { timeoutMs: 8000, retries: 0 }).catch(() => null)
        : Promise.resolve(null),
      needPlainUtxo
        ? fetchJson(`https://wallet-api.unisat.io/v5/address/btc-utxo?address=${address}`, { timeoutMs: 8000, retries: 0 }).catch(() => null)
        : Promise.resolve(null),
      xOnlyPk
        ? fetchJson(`https://staking-api.babylonlabs.io/v2/delegations?staker_pk_hex=${xOnlyPk}`, { timeoutMs: 8000, retries: 0 }).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (runesRes?.code === 0 && Array.isArray(runesRes.data?.list)) {
      runesList = runesRes.data.list.map((r) => ({
        rune: r.spacedRune || r.rune,
        runeid: r.runeid,
        amount: Number(r.amount || 0) / 10 ** Number(r.divisibility || 0),
        symbol: r.symbol || '',
      }));
    }
    if (brcRes?.code === 0 && Array.isArray(brcRes.data?.list)) {
      brc20List = brcRes.data.list
        .filter((b) => Number(b.overallBalance || 0) > 0)
        .map((b) => ({
          ticker: b.ticker,
          available: b.availableBalance,
          transferable: b.transferableBalance,
          overall: b.overallBalance,
        }));
    }
    if (alkRes?.code === 0 && Array.isArray(alkRes.data?.list)) {
      alkanesList = alkRes.data.list;
    }
    if (plainRes?.code === 0 && Array.isArray(plainRes.data)) {
      plainUtxos = plainRes.data.filter(
        (u) =>
          (!u.inscriptions || u.inscriptions.length === 0) &&
          (!u.runes || u.runes.length === 0) &&
          (!u.atomicals || u.atomicals.length === 0) &&
          Number(u.satoshis || 0) >= 600,
      );
    }
    if (Array.isArray(babRes?.data) && babRes.data.length > 0) {
      babylonDelegations = babRes.data.filter((d) => !['UNBONDED', 'WITHDRAWN', 'EXPIRED'].includes(String(d.state || '').toUpperCase()));
    }

    // Parse Ordinals Wallet collections & floor values
    const ordinalCollections = [];
    let ordinalFloorSatsTotal = 0;
    if (ordWallet && Array.isArray(ordWallet.inscriptions)) {
      for (const ins of ordWallet.inscriptions) {
        const floorSats = Number(ins.collection?.floor_price || 0);
        if (ins.collection?.name || ins.meta?.name || floorSats > 0) {
          ordinalFloorSatsTotal += floorSats;
          ordinalCollections.push({
            id: ins.id,
            num: ins.num,
            name: ins.meta?.name || ins.collection?.name || `#${ins.num}`,
            collection: ins.collection?.name || null,
            floorSats,
            floorUsd: (floorSats / 1e8) * btcPrice,
            contentType: ins.content_type || '',
          });
        }
      }
    }

    // Parse Fractal Bitcoin & PizzaSwap
    if (fbBalRes?.code === 0 && fbBalRes?.data) {
      fractal.totalFb = Number(fbBalRes.data.amount || 0);
      fractal.liquidFb = Number(fbBalRes.data.btc_amount || 0);
      fractal.inscriptionFb = Number(fbBalRes.data.inscription_amount || 0);
      fractal.usd = fractal.totalFb * fbPrice;
    }
    if (fbSwapRes?.code === 0 && fbSwapRes?.data && typeof fbSwapRes.data === 'object') {
      for (const [tick, infoObj] of Object.entries(fbSwapRes.data)) {
        const amt =
          Number(infoObj?.balance?.swap || 0) +
          Number(infoObj?.balance?.module || 0) +
          Number(infoObj?.balance?.pendingAvailable || 0);
        const price = Number(infoObj?.price || 0);
        const valUsd = amt * price;
        if (amt > 0) {
          fractal.pizzaSwapUsd += valUsd;
          fractal.pizzaSwapBalances.push({ tick, amount: amt, priceUsd: price, usd: valUsd });
        }
      }
    }
    if (fbLpRes?.code === 0 && fbLpRes?.data && Array.isArray(fbLpRes.data.list)) {
      fractal.pizzaSwapLpUsd = Number(fbLpRes.data.totalLpUSD || 0);
      for (const lp of fbLpRes.data.list) {
        const unclaimedFb = lp.tick0 === 'sFB___000' ? Number(lp.unclaimedReward0 || 0) : 0;
        const estUnclaimedUsd = unclaimedFb * fbPrice * 2; // symmetric 50/50 LP fee pair estimate
        fractal.pizzaSwapLpUsd += estUnclaimedUsd;
        fractal.pizzaSwapLps.push({
          pair: `${lp.tick0}/${lp.tick1}`,
          lpUsd: Number(lp.lpUSD || 0),
          unclaimedReward0: Number(lp.unclaimedReward0 || 0),
          unclaimedReward1: Number(lp.unclaimedReward1 || 0),
          estTotalUsd: Number(lp.lpUSD || 0) + estUnclaimedUsd,
        });
      }
    }
    if (fractal.totalFb > 0) {
      const [fbRunesRes, fbBrcRes] = await Promise.all([
        fetchJson(`https://wallet-api-fractal.unisat.io/v5/runes/list?address=${address}&cursor=0&size=50`, { timeoutMs: 7000, retries: 0 }).catch(() => null),
        fetchJson(`https://wallet-api-fractal.unisat.io/v5/brc20/list?address=${address}&cursor=0&size=50`, { timeoutMs: 7000, retries: 0 }).catch(() => null),
      ]);
      fractal.runesCount = Number(fbRunesRes?.data?.total || fbRunesRes?.data?.list?.length || 0);
      fractal.brc20Count = Number(fbBrcRes?.data?.total || fbBrcRes?.data?.list?.length || 0);
    }

    // Conservative locked vs spendable plain BTC calculation (NEVER spend locked UTXOs!)
    const unisatAssetSats = unisatSummary ? Number(unisatSummary.assetSatoshis || 0) : totalSats;
    const unisatPlainSats = unisatSummary ? Number(unisatSummary.btcSatoshis || 0) : 0;
    const owFrozenSats = ordWallet ? Number(ordWallet.frozen_balance || 0) : 0;
    const owUnlockedSats = ordWallet ? Number(ordWallet.balance || 0) : unisatPlainSats;

    const inscriptionsCount = Math.max(
      Number(unisatSummary?.inscriptionCount || 0),
      Array.isArray(ordWallet?.inscriptions) ? ordWallet.inscriptions.length : 0,
    );
    const runesCount = Math.max(Number(unisatSummary?.runesCount || 0), runesList.length);
    const brc20Count = Math.max(Number(unisatSummary?.brc20Count || 0), brc20List.length);
    const alkanesCount = alkanesList.length;

    const lockedAssetSats = Math.min(totalSats, Math.max(unisatAssetSats, owFrozenSats));
    const spendablePlainSats = Math.max(
      0,
      Math.min(
        totalSats - lockedAssetSats,
        unisatSummary ? unisatPlainSats : totalSats,
        ordWallet ? owUnlockedSats : totalSats,
      ),
    );
    const spendablePlainUsd = (spendablePlainSats / 1e8) * btcPrice;

    // Estimate 1-output sweep fee for plain UTXOs only (~68 vB per input + 43 vB overhead)
    const plainInputCount = plainUtxos.length || (spendablePlainSats > 0 ? Math.max(1, utxoCount) : 0);
    const estimatedVBytes = Math.max(110, plainInputCount * 68 + 43);
    const estimatedFeeSats = estimatedVBytes * feeRate;
    const estimatedFeeUsd = (estimatedFeeSats / 1e8) * btcPrice;
    const netProfitSats = spendablePlainSats - estimatedFeeSats;

    const hasOrdinalsOrRunes =
      inscriptionsCount > 0 ||
      runesCount > 0 ||
      brc20Count > 0 ||
      alkanesCount > 0 ||
      lockedAssetSats > 0;
    const fractalTotalUsd = fractal.usd + fractal.pizzaSwapUsd + fractal.pizzaSwapLpUsd;
    const ordinalFloorUsd = (ordinalFloorSatsTotal / 1e8) * btcPrice;

    return {
      ecosystem: 'btc',
      address,
      format,
      confirmedSats,
      unconfirmedSats,
      totalSats,
      spendablePlainSats,
      spendablePlainUsd,
      lockedAssetSats,
      btcAmount,
      usd,
      totalEstimatedUsd: usd + fractalTotalUsd + ordinalFloorUsd,
      utxoCount,
      plainUtxoCount: plainUtxos.length,
      feeRateSatVb: feeRate,
      estimatedFeeSats,
      estimatedFeeUsd,
      // Only plain, unlocked, non-inscription/non-rune UTXOs are ever sweep-eligible!
      profitableToSweep: netProfitSats > 0 && spendablePlainSats >= 1000 && unisatSummary !== null,
      inscriptionsCount,
      runesCount,
      brc20Count,
      alkanesCount,
      runesList,
      brc20List,
      ordinalCollections,
      ordinalFloorSatsTotal,
      ordinalFloorUsd,
      fractal,
      babylonDelegations,
      rareSatsChecked: false, // Keyless rare-sat satribute indexers currently require an API key (Ordiscan/UniSat OpenAPI)
      hasOrdinalsOrRunes,
      explorerUrl: `https://mempool.space/address/${address}`,
      error: null,
    };
  } catch (err) {
    return {
      ecosystem: 'btc',
      address,
      format,
      totalSats: 0,
      spendablePlainSats: 0,
      lockedAssetSats: 0,
      btcAmount: 0,
      usd: 0,
      utxoCount: 0,
      profitableToSweep: false,
      hasOrdinalsOrRunes: false,
      error: err?.message?.slice(0, 120) || 'BTC scan failed',
    };
  }
}

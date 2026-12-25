import { getCorePrices } from "@/lib/prices";
import type { BitcoinAddressScan } from "@/lib/types";

interface MempoolUtxo {
  txid: string;
  vout: number;
  value: number;
  status?: { confirmed?: boolean };
}

interface MempoolAddrInfo {
  chain_stats?: {
    funded_txo_sum?: number;
    spent_txo_sum?: number;
    tx_count?: number;
  };
}

const UNISAT_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  accept: "application/json",
};

let fractalPriceCache: { price: number; ts: number } | null = null;
const FRACTAL_PRICE_TTL_MS = 300_000;

async function getFractalBtcPriceUsd(corePrices: Record<string, number>): Promise<number> {
  if (typeof corePrices["fractal-bitcoin"] === "number" && corePrices["fractal-bitcoin"] > 0) {
    return corePrices["fractal-bitcoin"];
  }
  if (fractalPriceCache && Date.now() - fractalPriceCache.ts < FRACTAL_PRICE_TTL_MS) {
    return fractalPriceCache.price;
  }
  try {
    const res = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=fractal-bitcoin&vs_currencies=usd",
      { signal: AbortSignal.timeout(4000), cache: "no-store" }
    );
    if (res.ok) {
      const json = (await res.json()) as { "fractal-bitcoin"?: { usd?: number } };
      const px = Number(json?.["fractal-bitcoin"]?.usd || 0);
      if (Number.isFinite(px) && px > 0) {
        fractalPriceCache = { price: px, ts: Date.now() };
        return px;
      }
    }
  } catch {
    // ignore transient price hiccup
  }
  return fractalPriceCache?.price || 0;
}

/**
 * Confirmed outputs are checked against address totals when available.
 * Small-output thresholds are a precaution, not proof of inscription ownership.
 */
export async function scanBitcoinAddress(address: string): Promise<BitcoinAddressScan> {
  const prices = await getCorePrices();
  const btcPriceUsd = prices.bitcoin || 45_000;
  const errors: string[] = [];

  const lower = address.toLowerCase();
  const addressType: BitcoinAddressScan["addressType"] = lower.startsWith("bc1p")
    ? "taproot"
    : lower.startsWith("bc1q")
      ? "segwit"
      : address.startsWith("3")
        ? "nested_segwit"
        : "legacy";

  let utxos: MempoolUtxo[] = [];
  let txCount = 0;
  let knownBalance: number | undefined;
  let utxoSource: BitcoinAddressScan["utxoSource"] = "unavailable";
  let inscriptionsCount = 0;
  const runes: Array<{ name: string; amount: string }> = [];
  let fractalBtc = 0;
  let fractalBtcUsd: number | undefined;

  try {
    const [uRes, aRes, insRes, runesRes, fbRes] = await Promise.all([
      fetch(`https://mempool.space/api/address/${encodeURIComponent(address)}/utxo`, {
        signal: AbortSignal.timeout(6000),
        cache: "no-store",
      }).catch(() => null),
      fetch(`https://mempool.space/api/address/${encodeURIComponent(address)}`, {
        signal: AbortSignal.timeout(6000),
        cache: "no-store",
      }).catch(() => null),
      fetch(
        `https://wallet-api.unisat.io/v5/address/inscriptions?address=${encodeURIComponent(address)}&cursor=0&size=10`,
        { headers: UNISAT_HEADERS, signal: AbortSignal.timeout(4000), cache: "no-store" }
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(
        `https://wallet-api.unisat.io/v5/runes/list?address=${encodeURIComponent(address)}&cursor=0&size=10`,
        { headers: UNISAT_HEADERS, signal: AbortSignal.timeout(4000), cache: "no-store" }
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(
        `https://wallet-api-fractal.unisat.io/v5/address/balance?address=${encodeURIComponent(address)}`,
        { headers: UNISAT_HEADERS, signal: AbortSignal.timeout(3500), cache: "no-store" }
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);

    let info: MempoolAddrInfo | null = aRes?.ok ? await aRes.json().catch(() => null) : null;
    if (!info) {
      const bsInfoRes = await fetch(
        `https://blockstream.info/api/address/${encodeURIComponent(address)}`,
        { cache: "no-store", signal: AbortSignal.timeout(5000) }
      ).catch(() => null);
      if (bsInfoRes?.ok) info = await bsInfoRes.json().catch(() => null);
    }
    const stats = info?.chain_stats;
    txCount = stats?.tx_count || 0;
    if (typeof stats?.funded_txo_sum === "number" && typeof stats.spent_txo_sum === "number") {
      knownBalance = stats.funded_txo_sum - stats.spent_txo_sum;
    }
    // A capped or malformed UTXO response does not establish a zero balance.
    let hitUtxoLimit400 = false;
    for (const source of ["mempool", "blockstream"] as const) {
      const response = source === "mempool" ? uRes : await fetch(
        `https://blockstream.info/api/address/${encodeURIComponent(address)}/utxo`,
        { cache: "no-store", signal: AbortSignal.timeout(6000) }
      ).catch(() => null);
      if (response?.status === 400) {
        hitUtxoLimit400 = true;
        continue;
      }
      const rows: MempoolUtxo[] | null = response?.ok ? await response.json().catch(() => null) : null;
      if (!Array.isArray(rows) || !rows.every(u => Number.isSafeInteger(u?.value) && u.value >= 0)) continue;
      const confirmed = rows.filter(u => u.status?.confirmed !== false);
      const sum = confirmed.reduce((n,u) => n + u.value, 0);
      if (knownBalance !== undefined && sum !== knownBalance) continue;
      utxos = confirmed;
      utxoSource = source;
      break;
    }

    // Secondary fallback for high-UTXO addresses (>500 outputs where Esplora returns HTTP 400)
    if (utxoSource === "unavailable" && hitUtxoLimit400) {
      try {
        const bcRes = await fetch(
          `https://blockchain.info/unspent?active=${encodeURIComponent(address)}&limit=1000`,
          { cache: "no-store", signal: AbortSignal.timeout(5000) }
        ).catch(() => null);
        const bcJson = bcRes?.ok
          ? ((await bcRes.json().catch(() => null)) as {
              unspent_outputs?: Array<{
                tx_hash_big_endian?: string;
                tx_output_n?: number;
                value?: number;
                confirmations?: number;
              }>;
            } | null)
          : null;
        const outs = bcJson?.unspent_outputs;
        if (
          Array.isArray(outs) &&
          outs.every((o) => Number.isSafeInteger(o?.value) && (o.value as number) >= 0)
        ) {
          const confirmed: MempoolUtxo[] = outs
            .filter((o) => (o.confirmations ?? 1) > 0)
            .map((o) => ({
              txid: String(o.tx_hash_big_endian || ""),
              vout: Number(o.tx_output_n ?? 0),
              value: Number(o.value ?? 0),
              status: { confirmed: true },
            }));
          const sum = confirmed.reduce((n, u) => n + u.value, 0);
          if (knownBalance === undefined || sum === knownBalance) {
            utxos = confirmed;
            utxoSource = "blockstream";
          }
        }
      } catch {
        // leave unavailable
      }
    }

    if (utxoSource === "unavailable") {
      errors.push(
        hitUtxoLimit400
          ? "BTC address exceeds public UTXO index limit (>500 outputs). Confirmed total kept under review."
          : "BTC outputs unavailable or incomplete. Spendable amount unknown."
      );
    }

    if (insRes?.code === 0) {
      inscriptionsCount = Number(insRes.data?.total || insRes.data?.list?.length || 0);
    }

    if (runesRes?.code === 0 && Array.isArray(runesRes.data?.list)) {
      for (const r of runesRes.data.list.slice(0, 6)) {
        const amt = String(r?.amount || "0");
        if (amt !== "0") {
          runes.push({
            name: String(r?.spacedRune || r?.rune || "RUNE"),
            amount: amt,
          });
        }
      }
    }

    if (fbRes?.code === 0 && fbRes.data?.amount) {
      const fb = Number(fbRes.data.amount);
      if (Number.isFinite(fb) && fb > 0.0001) {
        fractalBtc = fb;
        const fbPrice = await getFractalBtcPriceUsd(prices);
        if (fbPrice > 0) {
          fractalBtcUsd = fractalBtc * fbPrice;
        }
      }
    }
  } catch (e) {
    errors.push(e instanceof Error ? e.message : "Bitcoin Mempool API timeout");
  }

  const ORDINAL_THRESHOLD_SATS = addressType === "taproot" ? 10_000 : 1_000;
  let totalSats = 0;
  let spendableSats = 0;
  let protectedOrdinalsSats = 0;
  let protectedUtxoCount = 0;

  for (const u of utxos) {
    const val = Number(u.value || 0);
    totalSats += val;
    if (val <= ORDINAL_THRESHOLD_SATS) {
      protectedOrdinalsSats += val;
      protectedUtxoCount++;
    } else {
      spendableSats += val;
    }
  }

  const spendableBtc = spendableSats / 1e8;
  const spendableUsd = spendableBtc * btcPriceUsd;
  const protectedUsd = (protectedOrdinalsSats / 1e8) * btcPriceUsd;

  return {
    address,
    addressType,
    totalSats: utxoSource === "unavailable" ? knownBalance ?? 0 : totalSats,
    confirmedSats: knownBalance,
    utxoSource,
    spendableSats,
    protectedOrdinalsSats,
    totalUtxos: utxos.length,
    protectedUtxoCount,
    spendableBtc,
    btcPriceUsd,
    spendableUsd,
    protectedUsd,
    oneClickBridgeable: spendableSats >= 15_000,
    txCount,
    inscriptionsCount,
    runes,
    fractalBtc,
    fractalBtcUsd,
    errors,
  };
}

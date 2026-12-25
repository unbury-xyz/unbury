// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Unbury contributors

type Network = "sui" | "aptos";

export interface MoveBalance {
  coinType: string;
  rawBalance: string;
  decimals?: number;
  symbol?: string;
  frozen?: boolean;
}

export const SUI_TYPE = "0x2::sui::SUI";
export const APT_TYPE = "0x1::aptos_coin::AptosCoin";
export const APTOS_USDC_FA = "0xbae207659db88bea0cbead6da0ed00aac12edcdda169e591cd41c94180b46f3b";
export const APTOS_USDT_FA = "0x357b0b74bc833e95a115ad22604854d6b0fca151cecd94111770e5d6ffc9dc2b";
const SUI_USDC = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";

// Move module and struct names are case-sensitive. Only normalize the package address.
export function normalizeMoveType(type: string) {
  return type.replace(/^0[xX]([a-fA-F0-9]{1,64})(?=::|$)/, (_, issuer: string) =>
    "0x" + BigInt("0x" + issuer).toString(16)
  );
}

interface Quote {
  price?: number;
  decimals?: number;
  confidence?: number;
}

function validDecimals(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 38;
}

// Generic Move types may contain delimiters. Keep those visible in base units
// if no metadata is known, but never use them as a list of price identifiers.
const SIMPLE_TYPE = /^0x[0-9a-f]{1,64}(?:::[A-Za-z_][A-Za-z_0-9]{0,127}::[A-Za-z_][A-Za-z_0-9]{0,127})?$/;
const QUOTE_LIMIT = 96;

export async function priceMoveBalances(
  network: Network,
  balances: MoveBalance[],
  prices: Record<string, number>,
  errors: string[]
) {
  const known = new Map<string, { price: number; decimals: number; symbol: string }>();
  if (network === "sui") {
    known.set(SUI_TYPE, { price: prices.sui, decimals: 9, symbol: "SUI" });
    known.set(SUI_USDC, { price: prices["usd-coin"], decimals: 6, symbol: "USDC" });
  } else {
    known.set(APT_TYPE, { price: prices.aptos, decimals: 8, symbol: "APT" });
    known.set(APTOS_USDC_FA, { price: prices["usd-coin"], decimals: 6, symbol: "USDC" });
    known.set(APTOS_USDT_FA, { price: prices.tether, decimals: 6, symbol: "USDT" });
  }

  const coins = new Map<string, MoveBalance>();
  let invalid = false;
  for (const row of balances) {
    if (typeof row.coinType !== "string" || !row.coinType ||
      typeof row.rawBalance !== "string" || !/^\d{1,78}$/.test(row.rawBalance)) {
      invalid = true;
      continue;
    }
    if (BigInt(row.rawBalance) === 0n) continue;
    const id = normalizeMoveType(row.coinType);
    if (coins.has(id)) {
      if (coins.get(id)!.rawBalance !== row.rawBalance) invalid = true;
      continue;
    }
    coins.set(id, row);
  }
  if (invalid) errors.push(`${network} returned malformed or inconsistent balances`);
  const requested = [...coins.keys()].filter(id => !known.has(id) && SIMPLE_TYPE.test(id));
  const quotes = new Map<string, Quote>();
  if (requested.length > QUOTE_LIMIT) errors.push(`${network} price lookup limited to ${QUOTE_LIMIT} additional assets`);
  const chunks: string[][] = [];
  for (let i = 0; i < Math.min(requested.length, QUOTE_LIMIT); i += 12) {
    chunks.push(requested.slice(i, i + 12));
  }
  let unavailable = false;
  await Promise.all(chunks.map(async ids => {
    try {
      const keys = ids.map(id => `${network}:${id}`).join(",");
      const res = await fetch(`https://coins.llama.fi/prices/current/${keys}`, {
        signal: AbortSignal.timeout(4000), cache: "no-store",
      });
      const data = res.ok ? await res.json() : null;
      if (!data?.coins || typeof data.coins !== "object" || Array.isArray(data.coins)) {
        unavailable = true;
        return;
      }
      for (const [key, quote] of Object.entries<Quote>(data.coins)) {
        if (!key.startsWith(network + ":") || !quote) continue;
        const id = normalizeMoveType(key.slice(network.length + 1));
        if (ids.includes(id)) quotes.set(id, quote);
      }
    } catch {
      unavailable = true;
    }
  }));
  if (unavailable) errors.push(`${network} token quotes unavailable. Unpriced balances excluded from USD totals.`);

  let mismatch = false;
  const tokens = [...coins].map(([coinType, row]) => {
    const canonical = known.get(coinType);
    const quote = quotes.get(coinType);
    const decimals = canonical?.decimals ?? (validDecimals(row.decimals) ? row.decimals :
      validDecimals(quote?.decimals) ? quote.decimals : undefined);
    const conflict = (validDecimals(row.decimals) && row.decimals !== decimals) ||
      (validDecimals(quote?.decimals) && quote.decimals !== decimals);
    if (conflict) mismatch = true;
    // When decimals are unknown, never present raw base units (e.g. 8354489682) as a formatted token balance.
    const balance = decimals != null ? Number(row.rawBalance) / 10 ** decimals : 0;
    const price = canonical?.price ?? (typeof quote?.confidence === "number" && quote.confidence >= 0.8
      ? quote.price : undefined);
    const usd = !row.frozen && !conflict && decimals != null && typeof price === "number" && price > 0
      ? price * balance : 0;
    const label = row.symbol || coinType.split("<")[0].split("::")[2] || "Asset";
    return {
      coinType,
      symbol: canonical?.symbol || label.slice(0, 40),
      rawBalance: row.rawBalance,
      decimals,
      balance,
      usdValue: Number.isFinite(usd) ? usd : 0,
    };
  });
  if (mismatch) errors.push(`${network} token metadata conflicts with the quote. Value excluded.`);
  return tokens.sort((a, b) => b.usdValue - a.usdValue);
}

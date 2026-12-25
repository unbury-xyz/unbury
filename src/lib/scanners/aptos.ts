import { pairedFaMetadataAddress } from "@aptos-labs/ts-sdk";
import { getCorePrices } from "@/lib/prices";
import type { AptosAddressScan } from "@/lib/types";
import {
  APT_TYPE,
  APTOS_USDC_FA,
  APTOS_USDT_FA,
  normalizeMoveType,
  priceMoveBalances,
  type MoveBalance,
} from "./move-pricing";

const APTOS_API = "https://api.mainnet.aptoslabs.com/v1";
const PAGE_LIMIT = 5;

interface AptosResource {
  type: string;
  data?: { coin?: { value?: string }; frozen?: boolean };
}

interface IndexedBalance {
  storage_id: string;
  owner_address: string;
  asset_type: string;
  amount: number | string;
  is_frozen?: boolean;
  metadata?: { decimals?: number; symbol?: string };
}

async function getResources(address: string, errors: string[]) {
  const resources: AptosResource[] = [];
  let cursor = "";
  for (let page = 0; page < PAGE_LIMIT; page++) {
    try {
      const suffix = cursor ? `?start=${encodeURIComponent(cursor)}` : "";
      const res = await fetch(`${APTOS_API}/accounts/${encodeURIComponent(address)}/resources${suffix}`, {
        signal: AbortSignal.timeout(5000), cache: "no-store",
      });
      if (res.status === 404 && !page) break;
      const json = res.ok ? await res.json() : null;
      if (!Array.isArray(json)) throw new Error();
      resources.push(...json);
      const next = res.headers.get("x-aptos-cursor");
      if (!next) break;
      if (next === cursor || page + 1 === PAGE_LIMIT) {
        errors.push("Aptos resource list truncated");
        break;
      }
      cursor = next;
    } catch {
      errors.push("Aptos resource list unavailable or incomplete");
      break;
    }
  }
  return resources;
}

// The unified index includes legacy CoinStores as well as FA stores. Sum distinct
// stores once and reconcile the REST representation below, never add both totals.
async function getIndexedBalances(address: string, errors: string[]) {
  const indexed = new Map<string, MoveBalance>();
  const stores = new Set<string>();
  const query = `query Balances($owner: String!, $offset: Int!) {
    current_fungible_asset_balances(
      where: {owner_address: {_eq: $owner}, amount: {_gt: "0"}}
      order_by: [{storage_id: asc}]
      limit: 100 offset: $offset
    ) {
      storage_id owner_address asset_type amount is_frozen metadata { decimals symbol }
    }
  }`;
  let invalid = false;
  for (let page = 0; page < PAGE_LIMIT; page++) {
    try {
      const res = await fetch(`${APTOS_API}/graphql`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, variables: { owner: address, offset: page * 100 } }),
        signal: AbortSignal.timeout(5000), cache: "no-store",
      });
      const json = res.ok ? await res.json() : null;
      const rows: IndexedBalance[] = json?.data?.current_fungible_asset_balances;
      if (!Array.isArray(rows)) throw new Error();
      if (json?.errors?.length) invalid = true;
      for (const row of rows) {
        if (
          !row?.storage_id || typeof row.asset_type !== "string" || !row.asset_type ||
          typeof row.owner_address !== "string" ||
          normalizeMoveType(row.owner_address) !== normalizeMoveType(address) ||
          (typeof row.amount !== "string" && !Number.isSafeInteger(row.amount)) ||
          !/^\d{1,39}$/.test(String(row.amount))
        ) {
          invalid = true;
          continue;
        }
        if (stores.has(row.storage_id)) {
          invalid = true;
          continue;
        }
        stores.add(row.storage_id);
        const coinType = normalizeMoveType(row.asset_type);
        const prev = indexed.get(coinType);
        indexed.set(coinType, {
          coinType,
          rawBalance: (BigInt(prev?.rawBalance || 0) + BigInt(row.amount)).toString(),
          symbol: typeof row.metadata?.symbol === "string" ? row.metadata.symbol : undefined,
          decimals: row.metadata?.decimals,
          frozen: prev?.frozen || row.is_frozen,
        });
      }
      if (rows.length < 100) break;
      if (page + 1 === PAGE_LIMIT) errors.push("Aptos fungible assets limited to 500 stores");
    } catch {
      errors.push("Aptos fungible asset index unavailable or incomplete. CoinStore checks retained.");
      break;
    }
  }
  if (invalid) errors.push("Aptos fungible asset data incomplete or inconsistent");
  return indexed;
}

async function callAptosViewU64(
  fn: string,
  typeArgs: string[],
  args: string[]
): Promise<bigint | null> {
  try {
    const res = await fetch(`${APTOS_API}/view`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ function: fn, type_arguments: typeArgs, arguments: args }),
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as unknown;
    const first = Array.isArray(json) ? String(json[0] ?? "") : "";
    if (!/^\d{1,39}$/.test(first)) return null;
    return BigInt(first);
  } catch {
    return null;
  }
}

/**
 * Direct on-chain REST `/v1/view` probes for APT (CoinStore + FA 0xa), native FA USDC, and native FA USDT.
 * Ensures modern Fungible Asset (FA) accounts still show exact balances even when Aptos GraphQL
 * times out or returns HTTP 429, while never double-counting APT across CoinStore and 0xa.
 */
async function getDirectViewBalances(address: string): Promise<{
  aptRaw: bigint | null;
  usdcRaw: bigint | null;
  usdtRaw: bigint | null;
}> {
  const [coinApt, faApt, usdcRaw, usdtRaw] = await Promise.all([
    callAptosViewU64("0x1::coin::balance", [APT_TYPE], [address]),
    callAptosViewU64(
      "0x1::primary_fungible_store::balance",
      ["0x1::fungible_asset::Metadata"],
      [address, "0xa"]
    ),
    callAptosViewU64(
      "0x1::primary_fungible_store::balance",
      ["0x1::fungible_asset::Metadata"],
      [address, APTOS_USDC_FA]
    ),
    callAptosViewU64(
      "0x1::primary_fungible_store::balance",
      ["0x1::fungible_asset::Metadata"],
      [address, APTOS_USDT_FA]
    ),
  ]);

  let aptRaw: bigint | null = null;
  if (coinApt !== null && faApt !== null) {
    // Post-AIP-63 both return the unified APT balance; never sum them.
    aptRaw = coinApt >= faApt ? coinApt : faApt;
  } else {
    aptRaw = faApt ?? coinApt;
  }
  return { aptRaw, usdcRaw, usdtRaw };
}

export async function scanAptosAddress(address: string): Promise<AptosAddressScan> {
  const errors: string[] = [];
  const [prices, resources, indexed, viewBalances] = await Promise.all([
    getCorePrices(),
    getResources(address, errors),
    getIndexedBalances(address, errors),
    getDirectViewBalances(address),
  ]);
  const protocolSet = new Set<string>();
  const balances = new Map<string, MoveBalance>();
  const aliases = new Map<string, string>([["0xa", APT_TYPE]]);
  function registerCoin(type: string) {
    if (!/^0x[0-9a-f]{1,64}::\w+::\w+/.test(type)) return;
    try {
      const metadata = pairedFaMetadataAddress(type as `0x${string}::${string}::${string}`);
      aliases.set(normalizeMoveType(metadata.toStringLong()), type);
    } catch {
      errors.push("Aptos paired asset identifier unavailable");
    }
  }

  for (const r of resources) {
    const t = typeof r?.type === "string" ? normalizeMoveType(r.type) : "";
    const m = t.match(/^0x1::coin::CoinStore<(.+)>$/);
    if (!m) {
      if (t && !/^0x1::(account|coin|guid)::|^0x3::token::/.test(t)) {
        const parts = t.split("<")[0].split("::");
        if (parts.length >= 3) protocolSet.add(`${parts[1]}::${parts[2]}`);
      }
      continue;
    }
    const coinType = normalizeMoveType(m[1]);
    const rawBalance = r.data?.coin?.value;
    if (!rawBalance || !/^\d{1,39}$/.test(rawBalance)) {
      errors.push("Aptos CoinStore balance unavailable");
      continue;
    }
    if (!BigInt(rawBalance)) continue;
    balances.set(coinType, { coinType, rawBalance, frozen: r.data?.frozen });
    registerCoin(coinType);
  }

  // Merge authoritative on-chain REST view balances (deduplicated against CoinStore & GraphQL)
  if (viewBalances.aptRaw !== null && viewBalances.aptRaw > 0n) {
    const existingApt = balances.get(APT_TYPE);
    balances.set(APT_TYPE, {
      coinType: APT_TYPE,
      rawBalance: viewBalances.aptRaw.toString(),
      symbol: "APT",
      decimals: 8,
      frozen: existingApt?.frozen,
    });
  }
  if (viewBalances.usdcRaw !== null && viewBalances.usdcRaw > 0n) {
    balances.set(APTOS_USDC_FA, {
      coinType: APTOS_USDC_FA,
      rawBalance: viewBalances.usdcRaw.toString(),
      symbol: "USDC",
      decimals: 6,
      frozen: balances.get(APTOS_USDC_FA)?.frozen,
    });
  }
  if (viewBalances.usdtRaw !== null && viewBalances.usdtRaw > 0n) {
    balances.set(APTOS_USDT_FA, {
      coinType: APTOS_USDT_FA,
      rawBalance: viewBalances.usdtRaw.toString(),
      symbol: "USDT",
      decimals: 6,
      frozen: balances.get(APTOS_USDT_FA)?.frozen,
    });
  }

  for (const id of indexed.keys()) registerCoin(id);
  let inconsistent = false;
  for (const [type, row] of indexed) {
    const coinType = aliases.get(type) || type;
    const old = balances.get(coinType);
    if (old && old.rawBalance !== row.rawBalance) inconsistent = true;
    // Retain the on-chain reading on disagreement, including during indexer lag.
    balances.set(coinType, {
      ...row, coinType, rawBalance: old?.rawBalance || row.rawBalance, frozen: old?.frozen || row.frozen,
    });
  }
  if (inconsistent) errors.push("Aptos index and CoinStore balances differ. Counted once.");
  const tokens = await priceMoveBalances("aptos", [...balances.values()], prices, errors);
  return {
    address,
    aptBalance: tokens.find(t => t.coinType === APT_TYPE)?.balance || 0,
    tokens,
    protocolResources: Array.from(protocolSet),
    totalUsd: tokens.reduce((s, t) => s + t.usdValue, 0),
    errors,
  };
}

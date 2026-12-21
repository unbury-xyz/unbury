import { getCorePrices } from "@/lib/prices";
import type { AptosAddressScan } from "@/lib/types";

const APTOS_API = "https://api.mainnet.aptoslabs.com/v1";

interface AptosResource {
  type: string;
  data?: { coin?: { value?: string } };
}

export async function scanAptosAddress(address: string): Promise<AptosAddressScan> {
  const prices = await getCorePrices();
  const aptPrice = prices.aptos || 3.0;
  const ethPrice = prices.ethereum || 1400;
  const errors: string[] = [];

  let resources: AptosResource[] = [];
  try {
    const res = await fetch(`${APTOS_API}/accounts/${encodeURIComponent(address)}/resources`, {
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json)) resources = json as AptosResource[];
      else errors.push("Aptos resource response incomplete");
      if (res.headers.get("x-aptos-cursor")) errors.push("Aptos resource list truncated");
    } else if (res.status !== 404) {
      errors.push(`Aptos resource service returned ${res.status}`);
    }
  } catch (e) {
    errors.push(e instanceof Error ? e.message : "Aptos API timeout");
  }

  let aptBalance = 0;
  const tokens: AptosAddressScan["tokens"] = [];
  const protocolSet = new Set<string>();

  for (const r of resources) {
    const t = r.type || "";
    const m = t.match(/^0x1::coin::CoinStore<(.+)>$/);
    if (!m) {
      if (
        t &&
        !t.startsWith("0x1::account::") &&
        !t.startsWith("0x1::coin::") &&
        !t.startsWith("0x1::guid::") &&
        !t.startsWith("0x3::token::")
      ) {
        const base = t.split("<")[0];
        const parts = base.split("::");
        if (parts.length >= 3) {
          protocolSet.add(`${parts[1]}::${parts[2]}`);
        }
      }
      continue;
    }
    const coinType = m[1];
    const raw = BigInt(r.data?.coin?.value || "0");
    if (raw <= 0n) continue;

    if (coinType === "0x1::aptos_coin::AptosCoin") {
      aptBalance = Number(raw) / 1e8;
      const usd = aptBalance * aptPrice;
      if (usd >= 0.005) {
        tokens.push({ symbol: "APT", coinType, balance: aptBalance, usdValue: usd });
      }
    } else if (/::(?:usdc|usdt|weth|eth)$/i.test(coinType)) {
      // Decimals belong to the asset, never infer them from the wallet's USD value.
      const issuer = coinType.split("::")[0];
      const info = await fetch(`${APTOS_API}/accounts/${issuer}/resource/${encodeURIComponent(`0x1::coin::CoinInfo<${coinType}>`)}`,
        {signal: AbortSignal.timeout(3500), cache: "no-store"}).then(r => r.ok ? r.json() : null).catch(()=>null);
      const decimals = info?.data?.decimals;
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
        errors.push("Token metadata unavailable. Amount excluded.");
        continue;
      }
      const symbol = coinType.split("::").pop()!.toUpperCase();
      const balance = Number(raw) / 10 ** decimals;
      const usdValue = balance * (symbol.endsWith("ETH") ? ethPrice : 1);
      if (usdValue >= 0.01) tokens.push({symbol, coinType, balance, usdValue});
    }
  }

  const totalUsd = tokens.reduce((s, t) => s + t.usdValue, 0);

  return {
    address,
    aptBalance,
    tokens,
    protocolResources: Array.from(protocolSet).slice(0, 15),
    totalUsd,
    errors,
  };
}

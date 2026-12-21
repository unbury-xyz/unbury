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
    } else if (/usdc/i.test(coinType)) {
      const bal = Number(raw) / 1e6;
      if (bal >= 0.01) tokens.push({ symbol: "USDC", coinType, balance: bal, usdValue: bal });
    } else if (/usdt/i.test(coinType)) {
      const bal = Number(raw) / 1e6;
      if (bal >= 0.01) tokens.push({ symbol: "USDT", coinType, balance: bal, usdValue: bal });
    } else if (/weth|eth/i.test(coinType)) {
      const bal = Number(raw) / 1e6;
      const usd = bal * ethPrice;
      // Handle both 6-dec LayerZero WETH and 8-dec Wormhole WETH cleanly
      const safeBal = usd > 50_000 ? Number(raw) / 1e8 : bal;
      const safeUsd = safeBal * ethPrice;
      if (safeUsd >= 0.05) {
        tokens.push({ symbol: "WETH", coinType, balance: safeBal, usdValue: safeUsd });
      }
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

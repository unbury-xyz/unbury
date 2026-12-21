import { getCorePrices } from "@/lib/prices";
import type { SuiAddressScan } from "@/lib/types";

const SUI_GRAPHQL_URL = "https://graphql.mainnet.sui.io/graphql";
const SUI_FALLBACK_RPC = "https://mainnet.suiet.app";

interface SuiGraphqlResponse {
  data?: {
    address?: {
      balances?: {
        nodes?: Array<{
          coinType?: { repr?: string };
          totalBalance?: string;
        }>;
      };
      objects?: {
        nodes?: Array<{
          contents?: {
            json?: { principal?: string };
          };
        }>;
      };
      kiosks?: {
        nodes?: Array<{
          contents?: {
            json?: { for?: string };
          };
        }>;
      };
      allObjects?: {
        nodes?: Array<{
          asMoveObject?: {
            contents?: {
              type?: { repr?: string };
            };
          };
        }>;
      };
    } | null;
  };
}

async function fetchSuiViaGraphql(address: string): Promise<{
  balances: Array<{ coinType: string; totalBalance: string }>;
  stakedMist: bigint;
  kioskProfitsMist: bigint;
  protocolObjects: Array<{ type: string; count: number }>;
} | null> {
  try {
    const query = `
      query ($addr: SuiAddress!) {
        address(address: $addr) {
          balances(first: 40) {
            nodes {
              coinType { repr }
              totalBalance
            }
          }
          objects(first: 30, filter: { type: "0x3::staking_pool::StakedSui" }) {
            nodes {
              contents { json }
            }
          }
          kiosks: objects(first: 10, filter: { type: "0x2::kiosk::KioskOwnerCap" }) {
            nodes {
              contents { json }
            }
          }
          allObjects: objects(first: 40) {
            nodes {
              asMoveObject {
                contents {
                  type { repr }
                }
              }
            }
          }
        }
      }
    `;
    const res = await fetch(SUI_GRAPHQL_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, variables: { addr: address } }),
      signal: AbortSignal.timeout(5500),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as SuiGraphqlResponse;
    const addrNode = json?.data?.address;
    if (!addrNode || !Array.isArray(addrNode.balances?.nodes) || (json as {errors?: unknown[]}).errors?.length) return null;

    const balances = (addrNode.balances?.nodes || [])
      .filter((n) => n?.coinType?.repr && n?.totalBalance)
      .map((n) => ({
        coinType: n.coinType!.repr!,
        totalBalance: n.totalBalance!,
      }));

    let stakedMist = 0n;
    for (const obj of addrNode.objects?.nodes || []) {
      const p = obj?.contents?.json?.principal;
      if (p) {
        try {
          stakedMist += BigInt(p);
        } catch {
          // ignore
        }
      }
    }

    // Check forgotten NFT sale proceeds sitting inside owned Sui Kiosks!
    let kioskProfitsMist = 0n;
    const kioskIds = (addrNode.kiosks?.nodes || [])
      .map((n) => n?.contents?.json?.for)
      .filter((id): id is string => typeof id === "string" && id.startsWith("0x"))
      .slice(0, 6);
    if (kioskIds.length > 0) {
      await Promise.all(
        kioskIds.map(async (kId) => {
          try {
            const kr = await fetch(SUI_GRAPHQL_URL, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                query: `query($id: SuiAddress!) { object(address: $id) { asMoveObject { contents { json } } } }`,
                variables: { id: kId },
              }),
              signal: AbortSignal.timeout(3500),
              cache: "no-store",
            });
            if (!kr.ok) return;
            const kj = (await kr.json()) as {
              data?: {
                object?: {
                  asMoveObject?: { contents?: { json?: { profits?: string } } };
                };
              };
            };
            const prof = kj?.data?.object?.asMoveObject?.contents?.json?.profits;
            if (prof && /^\d+$/.test(prof)) {
              kioskProfitsMist += BigInt(prof);
            }
          } catch {
            // ignore
          }
        })
      );
    }

    const objMap = new Map<string, number>();
    for (const node of addrNode.allObjects?.nodes || []) {
      const repr = node?.asMoveObject?.contents?.type?.repr;
      if (!repr) continue;
      if (/^0x0*2::coin::Coin</i.test(repr) || /^0x0*3::staking_pool::StakedSui$/i.test(repr)) {
        continue;
      }
      const base = repr.split("<")[0];
      const parts = base.split("::");
      const label = parts.length >= 3 ? `${parts[1]}::${parts[2]}` : base;
      objMap.set(label, (objMap.get(label) || 0) + 1);
    }
    const protocolObjects = Array.from(objMap.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    return { balances, stakedMist, kioskProfitsMist, protocolObjects };
  } catch {
    return null;
  }
}

async function fetchSuiViaFallbackRpc(address: string): Promise<{
  balances: Array<{ coinType: string; totalBalance: string }>;
  stakedMist: bigint;
  kioskProfitsMist: bigint;
  protocolObjects: Array<{ type: string; count: number }>;
} | null> {
  const rpcCall = async <T,>(method: string): Promise<T | null> => {
    try {
      const res = await fetch(SUI_FALLBACK_RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [address] }),
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      if (!res.ok) return null;
      const json = await res.json();
      if (json?.error) return null;
      return (json?.result ?? null) as T | null;
    } catch {
      return null;
    }
  };

  const [bals, stakes] = await Promise.all([
    rpcCall<Array<{ coinType: string; totalBalance: string }>>("suix_getAllBalances"),
    rpcCall<Array<{ stakes?: Array<{ principal?: string; estimatedReward?: string }> }>>(
      "suix_getStakes"
    ),
  ]);
  if (!bals && !stakes) return null;

  let stakedMist = 0n;
  for (const g of stakes || []) {
    for (const s of g.stakes || []) {
      stakedMist += BigInt(s.principal || "0") + BigInt(s.estimatedReward || "0");
    }
  }
  return { balances: bals || [], stakedMist, kioskProfitsMist: 0n, protocolObjects: [] };
}

export async function scanSuiAddress(address: string): Promise<SuiAddressScan> {
  const prices = await getCorePrices();
  const suiPrice = prices.sui || 1.5;
  const errors: string[] = [];

  // Primary: Official Sui Mainnet GraphQL (JSON-RPC deprecated on public fullnodes)
  let data = await fetchSuiViaGraphql(address);
  if (!data) {
    data = await fetchSuiViaFallbackRpc(address);
    if (data) errors.push("Sui RPC fallback. Kiosks and protocol objects unverified.");
  }
  if (!data) {
    errors.push("Sui endpoint temporarily unavailable");
    return { address, suiBalance: 0, stakedSui: 0, tokens: [], totalUsd: 0, errors };
  }

  let suiBalance = 0;
  const stakedSui = Number(data.stakedMist) / 1e9;
  const kioskProfitsSui = Number(data.kioskProfitsMist || 0n) / 1e9;
  const tokens: SuiAddressScan["tokens"] = [];

  for (const b of data.balances) {
    let raw = 0n;
    try {
      raw = BigInt(b.totalBalance || "0");
    } catch {
      continue;
    }
    if (raw <= 0n) continue;

    const ct = b.coinType || "";
    const parts = ct.split("::");
    const sym = parts[parts.length - 1] || "COIN";

    if (/^0x0*2::sui::SUI$/i.test(ct)) {
      suiBalance = Number(raw) / 1e9;
      const usd = suiBalance * suiPrice;
      if (usd >= 0.005) {
        tokens.push({ symbol: "SUI", coinType: ct, balance: suiBalance, usdValue: usd });
      }
    } else if (/usdc/i.test(sym)) {
      const bal = Number(raw) / 1e6;
      if (bal >= 0.01) tokens.push({ symbol: sym, coinType: ct, balance: bal, usdValue: bal });
    } else if (/usdt/i.test(sym)) {
      const bal = Number(raw) / 1e6;
      if (bal >= 0.01) tokens.push({ symbol: sym, coinType: ct, balance: bal, usdValue: bal });
    } else if (/weth|eth/i.test(sym)) {
      const bal = Number(raw) / 1e8;
      const usd = bal * (prices.ethereum || 1400);
      if (usd >= 0.05) tokens.push({ symbol: sym, coinType: ct, balance: bal, usdValue: usd });
    }
  }

  if (kioskProfitsSui >= 0.01) {
    tokens.push({
      symbol: "SUI (Kiosk profits)",
      coinType: "0x2::kiosk::Kiosk",
      balance: kioskProfitsSui,
      usdValue: kioskProfitsSui * suiPrice,
    });
  }

  const totalUsd =
    tokens.reduce((sum, t) => sum + t.usdValue, 0) + stakedSui * suiPrice;

  return {
    address,
    suiBalance,
    stakedSui,
    stakedUsd: stakedSui * suiPrice,
    kioskProfitsSui,
    tokens,
    protocolObjects: data.protocolObjects || [],
    totalUsd,
    errors,
  };
}

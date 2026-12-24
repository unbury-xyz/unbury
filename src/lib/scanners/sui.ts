import { getCorePrices } from "@/lib/prices";
import { priceMoveBalances, SUI_TYPE } from "./move-pricing";
import type { SuiAddressScan } from "@/lib/types";

const SUI_GRAPHQL_URL = "https://graphql.mainnet.sui.io/graphql";
const SUI_FALLBACK_RPC = "https://mainnet.suiet.app";

interface SuiGraphqlResponse {
  data?: {
    address?: {
      balances?: {
        pageInfo?: { hasNextPage?: boolean; endCursor?: string };
        nodes?: Array<{
          coinType?: { repr?: string };
          totalBalance?: string;
        }>;
      };
      objects?: {
        pageInfo?: { hasNextPage?: boolean; endCursor?: string };
        nodes?: Array<{
          contents?: {
            json?: { principal?: string };
          };
        }>;
      };
      kiosks?: {
        pageInfo?: { hasNextPage?: boolean; endCursor?: string };
        nodes?: Array<{
          contents?: {
            json?: { for?: string };
          };
        }>;
      };
      allObjects?: {
        pageInfo?: { hasNextPage?: boolean; endCursor?: string };
        nodes?: Array<{
          contents?: {
            type?: { repr?: string };
          };
        }>;
      };
    } | null;
  };
}

async function fetchSuiViaGraphql(address: string, errors: string[]): Promise<{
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
            pageInfo { hasNextPage endCursor }
            nodes {
              coinType { repr }
              totalBalance
            }
          }
          objects(first: 30, filter: { type: "0x3::staking_pool::StakedSui" }) {
            pageInfo { hasNextPage endCursor }
            nodes {
              contents { json }
            }
          }
          kiosks: objects(first: 10, filter: { type: "0x2::kiosk::KioskOwnerCap" }) {
            pageInfo { hasNextPage endCursor }
            nodes {
              contents { json }
            }
          }
          allObjects: objects(first: 40) {
            pageInfo { hasNextPage endCursor }
            nodes {
              contents { type { repr } }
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
    if (!addrNode || !Array.isArray(addrNode.balances?.nodes)) return null;
    if ((json as {errors?: unknown[]}).errors?.length) errors.push("Sui GraphQL returned partial data");

    const balances = [...addrNode.balances.nodes];
    let pageInfo = addrNode.balances.pageInfo;
    const cursors = new Set<string>();
    while (pageInfo?.hasNextPage) {
      const cursor = pageInfo.endCursor;
      if (!cursor || cursors.has(cursor) || cursors.size >= 9) {
        errors.push("Sui balance list truncated");
        break;
      }
      cursors.add(cursor);
      try {
        const response = await fetch(SUI_GRAPHQL_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            query: `query($addr: SuiAddress!, $cursor: String!) {
              address(address: $addr) {
                balances(first: 40, after: $cursor) {
                  pageInfo { hasNextPage endCursor }
                  nodes { coinType { repr } totalBalance }
                }
              }
            }`,
            variables: { addr: address, cursor },
          }),
          signal: AbortSignal.timeout(5500), cache: "no-store",
        });
        const page = response.ok ? await response.json() : null;
        const more = page?.data?.address?.balances;
        if (!Array.isArray(more?.nodes) || page?.errors?.length) throw new Error();
        balances.push(...more.nodes);
        pageInfo = more.pageInfo;
      } catch {
        errors.push("Sui balance pages incomplete");
        break;
      }
    }
    if (addrNode.objects?.pageInfo?.hasNextPage) errors.push("Sui stake list truncated");
    if (addrNode.allObjects?.pageInfo?.hasNextPage) errors.push("Sui protocol object list truncated");
    if (addrNode.kiosks?.pageInfo?.hasNextPage || (addrNode.kiosks?.nodes?.length || 0) > 6) {
      errors.push("Sui kiosk proceeds limited to 6 kiosks");
    }

    let stakedMist = 0n;
    for (const obj of addrNode.objects?.nodes || []) {
      const p = obj?.contents?.json?.principal;
      if (p) {
        try {
          stakedMist += BigInt(p);
        } catch {
          errors.push("Sui stake data incomplete");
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
            if (!kr.ok) throw new Error();
            const kj = (await kr.json()) as {
              data?: {
                object?: {
                  asMoveObject?: { contents?: { json?: { profits?: string } } };
                };
              };
            };
            const prof = kj?.data?.object?.asMoveObject?.contents?.json?.profits;
            if (prof == null || !/^\d+$/.test(prof)) throw new Error();
            kioskProfitsMist += BigInt(prof);
          } catch {
            if (!errors.includes("Sui kiosk profits unavailable")) errors.push("Sui kiosk profits unavailable");
          }
        })
      );
    }

    const objMap = new Map<string, number>();
    for (const node of addrNode.allObjects?.nodes || []) {
      const repr = node?.contents?.type?.repr;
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
      .sort((a, b) => b.count - a.count);

    return {
      balances: balances.map(n => ({ coinType: n?.coinType?.repr || "", totalBalance: n?.totalBalance || "" })),
      stakedMist, kioskProfitsMist, protocolObjects,
    };
  } catch {
    return null;
  }
}

async function fetchSuiViaFallbackRpc(address: string, errors: string[]): Promise<{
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
  if (!Array.isArray(bals) && !Array.isArray(stakes)) return null;
  if (!Array.isArray(bals)) errors.push("Sui RPC balances unavailable");

  let stakedMist = 0n;
  let incomplete = !Array.isArray(stakes);
  for (const g of Array.isArray(stakes) ? stakes : []) {
    if (!Array.isArray(g?.stakes)) {
      incomplete = true;
      continue;
    }
    for (const s of g.stakes) {
      const principal = s?.principal;
      const reward = s?.estimatedReward ?? "0";
      if (!principal || !/^\d{1,39}$/.test(principal) || !/^\d{1,39}$/.test(reward)) {
        incomplete = true;
        continue;
      }
      stakedMist += BigInt(principal) + BigInt(reward);
    }
  }
  if (incomplete) errors.push("Sui RPC stake data incomplete");
  return { balances: Array.isArray(bals) ? bals : [], stakedMist, kioskProfitsMist: 0n, protocolObjects: [] };
}

export async function scanSuiAddress(address: string): Promise<SuiAddressScan> {
  const prices = await getCorePrices();
  const suiPrice = prices.sui || 1.5;
  const errors: string[] = [];

  // Primary: Official Sui Mainnet GraphQL (JSON-RPC deprecated on public fullnodes)
  let data = await fetchSuiViaGraphql(address, errors);
  if (!data) {
    data = await fetchSuiViaFallbackRpc(address, errors);
    if (data) errors.push("Sui RPC fallback. Kiosks and protocol objects unverified.");
  }
  if (!data) {
    errors.push("Sui endpoint temporarily unavailable");
    return { address, suiBalance: 0, stakedSui: 0, tokens: [], totalUsd: 0, errors };
  }

  const stakedSui = Number(data.stakedMist) / 1e9;
  const kioskProfitsSui = Number(data.kioskProfitsMist || 0n) / 1e9;
  const tokens: SuiAddressScan["tokens"] = await priceMoveBalances(
    "sui",
    data.balances.map(b => ({ coinType: b?.coinType, rawBalance: b?.totalBalance })),
    prices,
    errors
  );
  const suiBalance = tokens.find(t => t.coinType === SUI_TYPE)?.balance || 0;

  if (kioskProfitsSui > 0) {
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

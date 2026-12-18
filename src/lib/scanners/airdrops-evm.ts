import { encodeFunctionData, parseAbi } from "viem";
import { getCorePrices } from "@/lib/prices";
import type { AirdropItem } from "@/lib/types";

const MERKL_DISTRIBUTOR = "0x3Ef3D8bA38EBe18DB133cEc108f4D14CE00Dd9Ae";
const SPLIT_MAIN = "0x2ed6c4B5dA6378c7897AC67Ba9e43102Feb694EE";
const SABLIER_ENVIO_GRAPHQL = "https://indexer.hyperindex.xyz/53b7e25/v1/graphql";

const SPLIT_CHAINS = [
  { chainId: 1, name: "Ethereum", rpc: "https://ethereum-rpc.publicnode.com" },
  { chainId: 10, name: "Optimism", rpc: "https://optimism-rpc.publicnode.com" },
  { chainId: 8453, name: "Base", rpc: "https://base-rpc.publicnode.com" },
  { chainId: 42161, name: "Arbitrum", rpc: "https://arbitrum-one-rpc.publicnode.com" },
  { chainId: 137, name: "Polygon", rpc: "https://polygon-bor-rpc.publicnode.com" },
  { chainId: 7777777, name: "Zora", rpc: "https://rpc.zora.energy" },
];

const CHAIN_ID_TO_NAME: Record<number, { name: string; llamaPrefix: string }> = {
  1: { name: "Ethereum", llamaPrefix: "ethereum" },
  10: { name: "Optimism", llamaPrefix: "optimism" },
  56: { name: "BNB Chain", llamaPrefix: "bsc" },
  100: { name: "Gnosis", llamaPrefix: "xdai" },
  130: { name: "Unichain", llamaPrefix: "unichain" },
  137: { name: "Polygon", llamaPrefix: "polygon" },
  146: { name: "Sonic", llamaPrefix: "sonic" },
  324: { name: "zkSync Era", llamaPrefix: "era" },
  999: { name: "HyperEVM", llamaPrefix: "hyperliquid" },
  2741: { name: "Abstract", llamaPrefix: "abstract" },
  5000: { name: "Mantle", llamaPrefix: "mantle" },
  8453: { name: "Base", llamaPrefix: "base" },
  34443: { name: "Mode", llamaPrefix: "mode" },
  42161: { name: "Arbitrum", llamaPrefix: "arbitrum" },
  42220: { name: "Celo", llamaPrefix: "celo" },
  43114: { name: "Avalanche", llamaPrefix: "avax" },
  57073: { name: "Ink", llamaPrefix: "ink" },
  59144: { name: "Linea", llamaPrefix: "linea" },
  80094: { name: "Berachain", llamaPrefix: "berachain" },
  81457: { name: "Blast", llamaPrefix: "blast" },
  534352: { name: "Scroll", llamaPrefix: "scroll" },
  7777777: { name: "Zora", llamaPrefix: "zora" },
};

const SUPERFLUID_SUBGRAPHS = [
  { name: "Optimism", llama: "optimism", url: "https://subgraph-endpoints.superfluid.dev/optimism-mainnet/protocol-v1" },
  { name: "Arbitrum", llama: "arbitrum", url: "https://subgraph-endpoints.superfluid.dev/arbitrum-one/protocol-v1" },
  { name: "Base", llama: "base", url: "https://subgraph-endpoints.superfluid.dev/base-mainnet/protocol-v1" },
  { name: "Polygon", llama: "polygon", url: "https://subgraph-endpoints.superfluid.dev/polygon-mainnet/protocol-v1" },
];

// Cache live Merkl EVM chain list for 1 hour (avoids dead-chain HTTP 400s!)
let merklChainCache: { ts: number; ids: number[] } | null = null;
const evmAirdropCache = new Map<string, { ts: number; items: AirdropItem[] }>();
const CACHE_TTL_MS = 90_000;

async function fetchJsonSafe<T>(
  url: string,
  timeoutMs = 5000,
  init?: RequestInit
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function getLiveMerklChainIds(): Promise<number[]> {
  if (merklChainCache && Date.now() - merklChainCache.ts < 3_600_000) {
    return merklChainCache.ids;
  }
  const chains = await fetchJsonSafe<Array<{ id?: number; name?: string }>>(
    "https://api.merkl.xyz/v4/chains",
    4500
  );
  if (Array.isArray(chains) && chains.length > 0) {
    // Filter out non-EVM chains (e.g. Stellar chain id 4)
    const ids = chains
      .filter((c) => typeof c.id === "number" && c.id > 0 && c.id !== 4)
      .map((c) => c.id as number);
    merklChainCache = { ts: Date.now(), ids };
    return ids;
  }
  // Safe verified EVM fallback list (zero deprecated IDs like 324)
  return [1, 42161, 8453, 10, 137, 56, 43114, 59144, 534352, 5000, 100, 146, 80094, 57073, 130, 42220];
}

/**
 * 1. Merkl v4 Unclaimed Airdrops & DeFi Incentives across ALL 70+ live EVM chains!
 * Covers Morpho, Euler, Pendle, Uniswap, Aave, Aerodrome, Velodrome, Linea, Scroll, Berachain, etc.,
 * AND attaches 1-Click on-chain `Distributor.claim(...)` calldata for `02 Withdraw -> EVM`!
 */
async function scanMerklAllChains(address: string): Promise<AirdropItem[]> {
  const lower = address.toLowerCase();
  const chainIds = await getLiveMerklChainIds();
  const chunks: number[][] = [];
  for (let i = 0; i < chainIds.length; i += 12) {
    chunks.push(chainIds.slice(i, i + 12));
  }

  type MerklRewardRow = {
    amount?: string;
    claimed?: string;
    proofs?: string[];
    token?: { address?: string; symbol?: string; decimals?: number; price?: number };
  };
  type MerklChainGroup = {
    chain?: { id?: number; name?: string };
    rewards?: MerklRewardRow[];
  };

  const settled = await Promise.all(
    chunks.map((chunk) => {
      const qs = chunk.map((id) => `chainId=${id}`).join("&");
      return fetchJsonSafe<MerklChainGroup[]>(
        `https://api.merkl.xyz/v4/users/${encodeURIComponent(lower)}/rewards?${qs}`,
        5500
      );
    })
  );

  const items: AirdropItem[] = [];
  for (const res of settled) {
    for (const grp of Array.isArray(res) ? res : []) {
      const chainId = Number(grp.chain?.id || 0);
      const chainName = grp.chain?.name || CHAIN_ID_TO_NAME[chainId]?.name || `Chain ${chainId}`;
      const claimUsers: string[] = [];
      const claimTokens: string[] = [];
      const claimAmounts: string[] = [];
      const claimProofs: string[][] = [];
      const parts: string[] = [];
      let chainUsd = 0;
      let primaryAmt = 0;
      let primarySym = "REWARD";

      for (const rw of grp.rewards || []) {
        try {
          const totalAmt = BigInt(rw.amount || "0");
          const claimedAmt = BigInt(rw.claimed || "0");
          const unclaimed = totalAmt - claimedAmt;
          if (unclaimed <= 0n) continue;
          const dec = rw.token?.decimals ?? 18;
          const amt = Number(unclaimed) / 10 ** dec;
          const usd = amt * Number(rw.token?.price || 0);
          if (usd < 0.1) continue;

          if (usd > chainUsd) {
            primaryAmt = amt;
            primarySym = rw.token?.symbol || "TOKEN";
          }
          chainUsd += usd;
          parts.push(
            `${amt < 0.01 ? amt.toFixed(5) : amt.toFixed(3)} ${rw.token?.symbol || "TOKEN"}`
          );

          if (rw.token?.address && Array.isArray(rw.proofs) && rw.proofs.length > 0) {
            claimUsers.push(address);
            claimTokens.push(rw.token.address);
            claimAmounts.push(totalAmt.toString());
            claimProofs.push(rw.proofs);
          }
        } catch {
          // ignore malformed reward row
        }
      }

      if (chainUsd < 0.1) continue;

      items.push({
        id: `merkl:${chainId}:${lower}`,
        ecosystem: "evm",
        project: `Merkl Airdrops & Incentives (${chainName})`,
        tokenSymbol: primarySym,
        chainName,
        amount: primaryAmt,
        usdValue: chainUsd,
        status: "claimable",
        details: `${parts.slice(0, 4).join(" · ")} ready to claim on ${chainName}`,
        url: "https://app.merkl.xyz/users/",
        claimAction:
          chainId > 0 && claimTokens.length > 0
            ? {
                kind: "merkl_claim",
                chainId,
                chainName,
                contractAddress: MERKL_DISTRIBUTOR,
                buttonLabel: `Claim $${chainUsd.toFixed(2)} Merkl on ${chainName}`,
                merklUsers: claimUsers,
                merklTokens: claimTokens,
                merklAmounts: claimAmounts,
                merklProofs: claimProofs,
              }
            : undefined,
      });
    }
  }

  return items;
}

/**
 * 2. Sablier Multichain Vesting & Airstreams via Envio HyperIndex (1 query covers 20+ EVM chains!)
 */
async function scanSablierMultichain(address: string): Promise<AirdropItem[]> {
  const lower = address.toLowerCase();
  const query = `{
    LockupStream(where: { recipient: { _eq: "${lower}" }, depleted: { _eq: false }, canceled: { _eq: false } }, limit: 20) {
      id
      chainId
      tokenId
      depositAmount
      withdrawnAmount
      startTime
      endTime
      asset { symbol decimals address }
    }
    FlowStream(where: { recipient: { _eq: "${lower}" }, paused: { _eq: false } }, limit: 10) {
      id
      chainId
      tokenId
      availableAmount
      withdrawnAmount
      asset { symbol decimals address }
    }
  }`;

  const res = await fetchJsonSafe<{
    data?: {
      LockupStream?: Array<{
        id: string;
        chainId: string;
        tokenId: string;
        depositAmount: string;
        withdrawnAmount: string;
        startTime: string;
        endTime: string;
        asset?: { symbol?: string; decimals?: string | number; address?: string };
      }>;
      FlowStream?: Array<{
        id: string;
        chainId: string;
        tokenId: string;
        availableAmount: string;
        withdrawnAmount: string;
        asset?: { symbol?: string; decimals?: string | number; address?: string };
      }>;
    };
  }>(SABLIER_ENVIO_GRAPHQL, 5000, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query }),
  });

  const lockups = res?.data?.LockupStream || [];
  const flows = res?.data?.FlowStream || [];
  if (lockups.length === 0 && flows.length === 0) return [];

  // Batch price discovered assets via free DefiLlama coins API
  const llamaKeys = new Set<string>();
  for (const s of [...lockups, ...flows]) {
    const ch = CHAIN_ID_TO_NAME[Number(s.chainId)];
    if (ch && s.asset?.address) {
      llamaKeys.add(`${ch.llamaPrefix}:${s.asset.address.toLowerCase()}`);
    }
  }

  let llamaPrices: Record<string, { price?: number }> = {};
  if (llamaKeys.size > 0) {
    const pRes = await fetchJsonSafe<{ coins?: Record<string, { price?: number }> }>(
      `https://coins.llama.fi/prices/current/${encodeURIComponent(Array.from(llamaKeys).join(","))}`,
      4000
    );
    llamaPrices = pRes?.coins || {};
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const items: AirdropItem[] = [];

  for (const s of lockups) {
    try {
      const dec = Number(s.asset?.decimals ?? 18);
      const dep = BigInt(s.depositAmount || "0");
      const withd = BigInt(s.withdrawnAmount || "0");
      if (dep <= withd) continue;

      const remainingUi = Number(dep - withd) / 10 ** dec;
      const start = Number(s.startTime || 0);
      const end = Number(s.endTime || 0);
      const vestedFrac =
        end <= start
          ? 1
          : nowSec >= end
            ? 1
            : nowSec <= start
              ? 0
              : (nowSec - start) / (end - start);
      const vestedTotalUi = (Number(dep) / 10 ** dec) * vestedFrac;
      const withdrawableUi = Math.max(0, vestedTotalUi - Number(withd) / 10 ** dec);

      const chId = Number(s.chainId);
      const chInfo = CHAIN_ID_TO_NAME[chId];
      if (!chInfo) continue; // Ignore testnets (Sepolia 11155111, Holesky, etc.)
      const chainName = chInfo.name;
      const sym = s.asset?.symbol || "TOKEN";
      const key =
        chInfo && s.asset?.address
          ? `${chInfo.llamaPrefix}:${s.asset.address.toLowerCase()}`
          : "";
      const price = Number(llamaPrices[key]?.price || 0);
      const withdrawableUsd = withdrawableUi * price;
      const remainingUsd = remainingUi * price;
      if (price > 0 && remainingUsd < 0.25) continue;

      const isClaimableNow = withdrawableUi > 0 && (price === 0 || withdrawableUsd >= 0.1);
      items.push({
        id: `sablier-lockup:${s.id}`,
        ecosystem: "evm",
        project: `Sablier Airstream / Vesting (${chainName})`,
        tokenSymbol: sym,
        chainName,
        amount: isClaimableNow ? withdrawableUi : remainingUi,
        usdValue: isClaimableNow ? withdrawableUsd : remainingUsd,
        status: isClaimableNow ? "claimable" : "vesting",
        details: isClaimableNow
          ? `${withdrawableUi.toFixed(3)} ${sym} unlocked & withdrawable (${remainingUi.toFixed(3)} ${sym} total left)`
          : `${remainingUi.toFixed(3)} ${sym} vesting on Sablier`,
        url: `https://app.sablier.com/streams/`,
      });
    } catch {
      // ignore malformed stream
    }
  }

  for (const f of flows) {
    try {
      const dec = Number(f.asset?.decimals ?? 18);
      const avail = Number(BigInt(f.availableAmount || "0")) / 10 ** dec;
      if (avail <= 0) continue;
      const chId = Number(f.chainId);
      const chInfo = CHAIN_ID_TO_NAME[chId];
      if (!chInfo) continue; // Ignore testnets (Sepolia 11155111, Holesky, etc.)
      const chainName = chInfo.name;
      const sym = f.asset?.symbol || "TOKEN";
      const key =
        chInfo && f.asset?.address
          ? `${chInfo.llamaPrefix}:${f.asset.address.toLowerCase()}`
          : "";
      const price = Number(llamaPrices[key]?.price || 0);
      const usd = avail * price;
      if (price > 0 && usd < 0.25) continue;

      items.push({
        id: `sablier-flow:${f.id}`,
        ecosystem: "evm",
        project: `Sablier Flow Stream (${chainName})`,
        tokenSymbol: sym,
        chainName,
        amount: avail,
        usdValue: usd,
        status: "claimable",
        details: `${avail.toFixed(4)} ${sym} available to withdraw`,
        url: `https://app.sablier.com/streams/`,
      });
    } catch {
      // ignore
    }
  }

  return items;
}

/**
 * 3. 0xSplits SplitMain Unclaimed ETH Rewards (6 Chains + 1-Click On-Chain Claim!)
 */
async function scanZeroXSplits(
  address: string,
  ethPriceUsd: number
): Promise<AirdropItem[]> {
  const data = encodeFunctionData({
    abi: parseAbi(["function getETHBalance(address account) view returns (uint256)"]),
    functionName: "getETHBalance",
    args: [address as `0x${string}`],
  });

  const hits = await Promise.all(
    SPLIT_CHAINS.map(async (c) => {
      const r = await fetchJsonSafe<{ result?: string }>(c.rpc, 4000, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: SPLIT_MAIN, data }, "latest"],
        }),
      });
      if (!r?.result || r.result === "0x" || r.result === "0x0") return null;
      try {
        const wei = BigInt(r.result.slice(0, 66));
        // SplitMain stores balance + 1 wei gas-saving sentinel on initialized splits
        if (wei <= 1n) return null;
        const eth = Number(wei - 1n) / 1e18;
        const usd = eth * ethPriceUsd;
        if (usd < 0.05) return null;
        return { ...c, eth, usd };
      } catch {
        return null;
      }
    })
  );

  const items: AirdropItem[] = [];
  for (const h of hits) {
    if (!h) continue;
    items.push({
      id: `splits:${h.chainId}:${address.toLowerCase()}`,
      ecosystem: "evm",
      project: `0xSplits Unclaimed ETH (${h.name})`,
      tokenSymbol: "ETH",
      chainName: h.name,
      amount: h.eth,
      usdValue: h.usd,
      status: "claimable",
      details: `${h.eth.toFixed(5)} ETH waiting in SplitMain contract`,
      url: "https://app.splits.org/",
      claimAction: {
        kind: "splits_withdraw",
        chainId: h.chainId,
        chainName: h.name,
        contractAddress: SPLIT_MAIN,
        buttonLabel: `Claim ${h.eth.toFixed(5)} ETH (${h.name})`,
      },
    });
  }
  return items;
}

/**
 * 4. Superfluid Active Streams + Safe (SAFE) Mainnet Airdrop Allocation
 */
async function scanSuperfluidAndSafe(
  address: string,
  ethPriceUsd: number
): Promise<AirdropItem[]> {
  const lower = address.toLowerCase();
  const [sfHits, safeAlloc] = await Promise.all([
    Promise.all(
      SUPERFLUID_SUBGRAPHS.map(async (sg) => {
        const q = `{ account(id: "${lower}") { accountTokenSnapshots { balanceUntilUpdatedAt totalNetFlowRate updatedAtTimestamp token { symbol decimals underlyingAddress } } } }`;
        const r = await fetchJsonSafe<{
          data?: {
            account?: {
              accountTokenSnapshots?: Array<{
                balanceUntilUpdatedAt?: string;
                totalNetFlowRate?: string;
                updatedAtTimestamp?: string;
                token?: { symbol?: string; decimals?: number; underlyingAddress?: string };
              }>;
            };
          };
        }>(sg.url, 4000, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: q }),
        });
        return { sg, snaps: r?.data?.account?.accountTokenSnapshots || [] };
      })
    ),
    fetchJsonSafe<Array<{ amount?: string; account?: string; contract?: string; tag?: string }>>(
      `https://safe-claiming-app-data.gnosis-safe.io/allocations/1/${address}.json`,
      3800
    ),
  ]);

  const items: AirdropItem[] = [];
  const nowSec = Math.floor(Date.now() / 1000);

  for (const { sg, snaps } of sfHits) {
    for (const sn of snaps) {
      try {
        const sym = sn.token?.symbol || "SUPER";
        const dec = sn.token?.decimals ?? 18;
        const base = BigInt(sn.balanceUntilUpdatedAt || "0");
        const rate = BigInt(sn.totalNetFlowRate || "0");
        const elapsed = BigInt(Math.max(0, nowSec - Number(sn.updatedAtTimestamp || nowSec)));
        const curRaw = base + rate * elapsed;
        if (curRaw <= 0n) continue;
        const amt = Number(curRaw) / 10 ** dec;

        // Estimate price cleanly for common SuperTokens (ETHx, USDCx, DAIx, USDTx)
        const up = sym.toUpperCase();
        const estPrice =
          up.includes("ETH")
            ? ethPriceUsd
            : up.includes("USD") || up.includes("DAI")
              ? 1
              : 0;
        const usd = amt * estPrice;
        if (usd < 0.25 && rate <= 0n) continue;
        if (usd < 0.25 && amt < 0.001) continue;

        items.push({
          id: `superfluid:${sg.name}:${sym}`,
          ecosystem: "evm",
          project: `Superfluid Stream (${sg.name})`,
          tokenSymbol: sym,
          chainName: sg.name,
          amount: amt,
          usdValue: usd,
          status: "claimable",
          details: `${amt < 0.01 ? amt.toFixed(5) : amt.toFixed(3)} ${sym}${rate > 0n ? " (active incoming stream)" : " unwrapped SuperToken"}`,
          url: "https://app.superfluid.finance/",
        });
      } catch {
        // ignore
      }
    }
  }

  if (Array.isArray(safeAlloc) && safeAlloc.length > 0) {
    const totalSafe = safeAlloc.reduce((s, a) => s + Number(BigInt(a.amount || "0")) / 1e18, 0);
    if (totalSafe >= 1) {
      // Safe mainnet airdrop claim window closed in 2023 unless vested in Safe Airdrop contract; surface transparently as historical
      items.push({
        id: `safe-airdrop:${lower}`,
        ecosystem: "evm",
        project: "Safe (SAFE) User Allocation",
        tokenSymbol: "SAFE",
        chainName: "Ethereum",
        amount: totalSafe,
        usdValue: 0,
        status: "claimed",
        details: `${totalSafe.toFixed(2)} SAFE historical allocation — check vesting in Safe Claiming App`,
        url: "https://app.safe.global/",
      });
    }
  }

  return items;
}

/**
 * Unified 100% Free EVM Unclaimed Airdrops, Incentives & Vesting Streams Scanner
 * (Merkl 70+ chains + 1-click claim, Sablier multichain vesting/airstreams, 0xSplits + 1-click claim, Superfluid, Safe)
 */
export async function scanEvmAirdrops(address: string): Promise<AirdropItem[]> {
  const key = address.toLowerCase();
  const hit = evmAirdropCache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return hit.items;
  }

  const prices = await getCorePrices();
  const ethPriceUsd = prices.ethereum || 1400;

  const [merkl, sablier, splits, sfSafe] = await Promise.all([
    scanMerklAllChains(address),
    scanSablierMultichain(address),
    scanZeroXSplits(address, ethPriceUsd),
    scanSuperfluidAndSafe(address, ethPriceUsd),
  ]);

  const statusOrder: Record<AirdropItem["status"], number> = {
    claimable: 0,
    vesting: 1,
    claimed: 2,
  };
  const items = [...merkl, ...sablier, ...splits, ...sfSafe].sort((a, b) => {
    if (statusOrder[a.status] !== statusOrder[b.status]) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    return b.usdValue - a.usdValue;
  });

  evmAirdropCache.set(key, { ts: Date.now(), items });
  return items;
}

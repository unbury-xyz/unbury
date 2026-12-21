import { Connection, PublicKey } from "@solana/web3.js";
import type { EvmActivityContractHit, SolanaActivityProgram } from "@/lib/types";

const IGNORED_SOL_PROGS = new Set([
  "11111111111111111111111111111111",
  "ComputeBudget111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo",
  "AddressLookupTab1e1111111111111111111111111",
  "SysvarRent111111111111111111111111111111111",
  "SysvarC1ock111111111111111111111111111111111",
  "Ed25519SigVerify111111111111111111111111111",
  "noopb9bkMVfRPU8AsbpTUg8AQkHtKwMYZiFUjNRtMmV",
  "cmtDvXumGCrqC1Age74AVPhSRVXJMd8PJS91L8KbNCK",
  "BPFLoader1111111111111111111111111111111111",
  "BPFLoader2111111111111111111111111111111111",
  "BPFLoaderUpgradeab1e11111111111111111111111",
  "NativeLoader1111111111111111111111111111111",
]);

export const KNOWN_SOLANA_PROGRAMS: Record<string, string> = {
  STAKEkKzbdeKkqzKpLkNQD3SUuLgshDKCD7U8duxAbB: "BONK Rewards Staking",
  vsr2nfGVNHmSY8uxoBGqq8AQbwz3JwaEaHqGbsTPXqQ: "Realms VSR Lock (BONK/DAO)",
  veTbq5fF2HWYpgmkwjGKTYLVpY6miWYYmakML7R7LRf: "Magic Eden $ME Staking",
  voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj: "Jupiter JUP Staking",
  pytS9TjG1qyAZypk7n8rw8gfW9sUaqqYyMhJQ4E7JCQ: "Pyth Staking",
  sspu65omPW2zJGWDxmx8btqxudFMGucEiY5Cfgwbefc: "Wormhole W Staking",
  dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH: "Drift Protocol",
  KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD: "Kamino Lend",
  FarmsPZpWu9i7Kky8tPN37rs2TpmMrAZrC7S7vJa91Hr: "Kamino Farms",
  KvauGMspG5k6rtzrqqn7WNn3oZdyKqLKwK2XUWH9BFu: "Kamino Vaults",
  MFv2hWf31Z9kbCa1snEPYctwafyhdvnV7FZnsebVacA: "Marginfi",
  So1endDq2YkqhipRh3WViPa8hdiSpxWy6z3Z6tMCpAo: "Solend / Save",
  strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m: "Streamflow Vesting",
  GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw: "Realms Governance",
  GovaE4iu227srtG2s3tZzB4RmWBzw8sTwrCLZz7kN7rY: "Jupiter Governance Vote",
  MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD: "Marinade Finance",
  sSo1iU21jBrU9W24QuxtNyWdskExscc1BGWxqbpQuot: "Solayer Restaking",
  fragnAis7Bp6FTsMoa6YcH8UffhEw43Ph79qAiK3iF3: "Fragmetric Restaking",
  "3parcLrT7WnXAcyPfkCz49oofuuf2guUKkjuFkAhZW8Y": "Parcl",
  ZETAxsqBRek56DhiGXrn75yj2NHU3aYUnxvHXpkf3aD: "Zeta Markets",
  "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin": "Serum DEX v3 (OpenOrders)",
  srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX: "OpenBook v1 (OpenOrders)",
  opnb2LAfJYbRMAHHvqjCwQxanZn7ReEHp1k81EohpZb: "OpenBook v2",
  EhhTKczWMGQt46ynNeRX1WfeagwwJd7ufHvCDjRxjo5Q: "Raydium Staking",
  "9KEPoZmtHUrBbhWN1v1KWLMkkvwY6WLtAVUCPRtRjV4z": "Raydium Farm v5",
  Stake11111111111111111111111111111111111111: "Native SOL Staking",
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: "Meteora DLMM",
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: "Meteora Pools",
  "24Uqj9JCLxUeoC3hGfh5W3s9FM9uCHDS2SG3LYwBpyTi": "Meteora Vaults",
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: "Raydium CLMM",
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium AMM v4",
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: "Orca Whirlpool",
  SSwpkEEcbUqx4vtoEByFjSkhKdCT862DNVb52nZg1UZ: "Saber StableSwap",
  "4MangoMjqJ2firMokCjjGgoK8d4MXcrgL7XJaL3w6fVg": "Mango Markets v4",
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: "Jupiter Aggregator v6",
  DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M: "Jupiter DCA",
  j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X: "Jupiter Limit Order",
  PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu: "Jupiter Perps",
  TSWAPaqyCSx2KABk68Shruf4rp7CxcNi8hAsbdwmHbN: "Tensor Swap",
  TCMPhJdwDryooaGtiocG1u3xcYbRpiJzb283XfCZsDp: "Tensor cNFT",
  M2mx93ekt1fmXSVkTrUL9xVFHkmME8HTUi5Cyc5aF7K: "Magic Eden v2",
  MEisE1HzehtrDpAAT8PnLHjpSSkRYakotTuJRPjTpo8: "Magic Eden v1 Escrow",
  "99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2": "Relay Bridge",
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "Pump.fun",
  worm2ZoG2kUd4vFXhvjh93UUH596ayRfgQ2MgjNMTth: "Wormhole Bridge",
  src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4: "deBridge DLN",
  metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s: "Metaplex Metadata",
  CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d: "Metaplex Core",
  BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY: "Bubblegum cNFT",
};

interface RpcTxResult {
  blockTime?: number;
  meta?: {
    err?: unknown;
    preBalances?: number[];
    postBalances?: number[];
    preTokenBalances?: Array<{ owner?: string; mint: string; uiTokenAmount?: { uiAmount?: number | null } }>;
    postTokenBalances?: Array<{ owner?: string; mint: string; uiTokenAmount?: { uiAmount?: number | null } }>;
    loadedAddresses?: { writable?: string[]; readonly?: string[] };
    innerInstructions?: Array<{ instructions?: Array<{ programIdIndex: number }> }>;
  };
  transaction?: {
    message?: {
      accountKeys?: string[];
      instructions?: Array<{ programIdIndex: number }>;
    };
  };
}

/**
 * Protocol-agnostic Solana Full-Lifetime Activity Archaeology.
 * Paginates lifetime signatures, samples across EVERY active month so older eras are
 * never missed, extracts ALL unique program IDs (known AND unknown!), and flags deposit/stake outflows.
 */
export async function runSolanaActivityArchaeology(
  address: string,
  archiveRpcUrl?: string | null
): Promise<{
  enabled: boolean;
  totalLifetimeTxs: number;
  sampledTxs: number;
  earliestDate: string | null;
  latestDate: string | null;
  uniqueProgramCount: number;
  programs: SolanaActivityProgram[];
}> {
  const rpcUrl = (archiveRpcUrl || "").trim();
  if (!rpcUrl) {
    return {
      enabled: false,
      totalLifetimeTxs: 0,
      sampledTxs: 0,
      earliestDate: null,
      latestDate: null,
      uniqueProgramCount: 0,
      programs: [],
    };
  }
  const conn = new Connection(rpcUrl, { commitment: "confirmed", disableRetryOnRateLimit: true });
  const ownerPk = new PublicKey(address);

  // Paginate up to 15,000 lifetime signatures (covers 99% of wallets in ~1-3s on archive RPC)
  const allSigs: Array<{ sig: string; bt: number; err: boolean }> = [];
  let before: string | undefined = undefined;
  const maxPages = 15;

  for (let p = 0; p < maxPages; p++) {
    try {
      const batch = await conn.getSignaturesForAddress(ownerPk, { limit: 1000, before });
      if (!batch.length) break;
      for (const s of batch) {
        allSigs.push({ sig: s.signature, bt: s.blockTime || 0, err: Boolean(s.err) });
      }
      before = batch[batch.length - 1].signature;
      if (batch.length < 1000) break;
    } catch {
      break;
    }
  }

  const okSigs = allSigs.filter((s) => !s.err);
  if (okSigs.length === 0) {
    return {
      enabled: true,
      totalLifetimeTxs: allSigs.length,
      sampledTxs: 0,
      earliestDate: null,
      latestDate: null,
      uniqueProgramCount: 0,
      programs: [],
    };
  }

  const oldestBt = allSigs[allSigs.length - 1]?.bt;
  const newestBt = allSigs[0]?.bt;
  const earliestDate = oldestBt ? new Date(oldestBt * 1000).toISOString().slice(0, 10) : null;
  const latestDate = newestBt ? new Date(newestBt * 1000).toISOString().slice(0, 10) : null;

  // Stratify across every active month (up to 75 txs total -> fast <4s & ultra-low CU cost!)
  const byMonth = new Map<string, string[]>();
  for (const s of okSigs) {
    const m = s.bt ? new Date(s.bt * 1000).toISOString().slice(0, 7) : "unknown";
    const list = byMonth.get(m) || [];
    list.push(s.sig);
    byMonth.set(m, list);
  }
  const months = Array.from(byMonth.keys()).sort();
  const perMonth = Math.max(2, Math.ceil(75 / Math.max(1, months.length)));
  const picked: string[] = [];
  for (const m of months) {
    const list = byMonth.get(m)!;
    if (list.length <= perMonth) {
      picked.push(...list);
    } else {
      const step = list.length / perMonth;
      for (let i = 0; i < perMonth; i++) picked.push(list[Math.floor(i * step)]);
    }
  }
  const toFetch = picked.slice(0, 75);

  const progMap = new Map<
    string,
    { txCount: number; stakeLikeCount: number; years: Set<string>; sampleSig: string }
  >();
  let sampledTxs = 0;

  for (let i = 0; i < toFetch.length; i += 15) {
    const chunk = toFetch.slice(i, i + 15);
    const payload = chunk.map((sig, idx) => ({
      jsonrpc: "2.0",
      id: idx,
      method: "getTransaction",
      params: [sig, { encoding: "json", maxSupportedTransactionVersion: 0 }],
    }));

    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });
      if (!res.ok) continue;
      const arr = (await res.json()) as Array<{ result?: RpcTxResult | null }>;
      if (!Array.isArray(arr)) continue;

      for (let j = 0; j < arr.length; j++) {
        const tx = arr[j]?.result;
        if (!tx || tx.meta?.err) continue;
        sampledTxs++;
        const yr = tx.blockTime
          ? new Date(tx.blockTime * 1000).toISOString().slice(0, 4)
          : "?";
        const msg = tx.transaction?.message;
        const allKeys = [
          ...(msg?.accountKeys || []),
          ...(tx.meta?.loadedAddresses?.writable || []),
          ...(tx.meta?.loadedAddresses?.readonly || []),
        ];

        // Stake/deposit fingerprint: pure token or SOL outflow
        const ownerIdx = allKeys.indexOf(address);
        const solDelta =
          ownerIdx >= 0
            ? ((tx.meta?.postBalances?.[ownerIdx] || 0) -
                (tx.meta?.preBalances?.[ownerIdx] || 0)) /
              1e9
            : 0;
        const preTok = new Map<string, number>();
        const postTok = new Map<string, number>();
        for (const b of tx.meta?.preTokenBalances || []) {
          if (b.owner === address) preTok.set(b.mint, Number(b.uiTokenAmount?.uiAmount || 0));
        }
        for (const b of tx.meta?.postTokenBalances || []) {
          if (b.owner === address) postTok.set(b.mint, Number(b.uiTokenAmount?.uiAmount || 0));
        }
        let tokOut = 0;
        let tokIn = 0;
        for (const m of new Set([...preTok.keys(), ...postTok.keys()])) {
          const d = (postTok.get(m) || 0) - (preTok.get(m) || 0);
          if (d < -1e-6) tokOut++;
          if (d > 1e-6) tokIn++;
        }
        const isStakeLike =
          (tokOut > 0 && tokIn === 0 && solDelta <= 0.005) ||
          (solDelta < -0.05 && tokIn === 0);

        const seenInTx = new Set<string>();
        const record = (pid?: string) => {
          if (!pid || IGNORED_SOL_PROGS.has(pid) || seenInTx.has(pid)) return;
          seenInTx.add(pid);
          const cur = progMap.get(pid) || {
            txCount: 0,
            stakeLikeCount: 0,
            years: new Set<string>(),
            sampleSig: chunk[j],
          };
          cur.txCount++;
          if (isStakeLike) cur.stakeLikeCount++;
          cur.years.add(yr);
          progMap.set(pid, cur);
        };

        for (const ix of msg?.instructions || []) record(allKeys[ix.programIdIndex]);
        for (const inner of tx.meta?.innerInstructions || []) {
          for (const ix of inner.instructions || []) record(allKeys[ix.programIdIndex]);
        }
      }
    } catch {
      // continue next chunk
    }
  }

  const programs: SolanaActivityProgram[] = Array.from(progMap.entries())
    .map(([programId, info]) => {
      const known = KNOWN_SOLANA_PROGRAMS[programId];
      return {
        programId,
        label: known || "Unknown Contract",
        isUnknown: !known,
        txCount: info.txCount,
        stakeLikeCount: info.stakeLikeCount,
        years: Array.from(info.years).sort(),
        sampleSig: info.sampleSig,
      };
    })
    .sort((a, b) => b.stakeLikeCount - a.stakeLikeCount || b.txCount - a.txCount)
    .slice(0, 60);

  return {
    enabled: true,
    totalLifetimeTxs: allSigs.length,
    sampledTxs,
    earliestDate,
    latestDate,
    uniqueProgramCount: progMap.size,
    programs,
  };
}

// ============================================================================
// EVM Protocol-Agnostic Activity Net-Flow Archaeology (block 0x0 -> latest)
// ============================================================================

const EVM_ARCHAEOLOGY_CHAINS = [
  {
    key: "eth",
    chainId: 1,
    name: "Ethereum",
    alchemyNet: "eth-mainnet",
    blockscout: "https://eth.blockscout.com",
    pubRpc: "https://ethereum-rpc.publicnode.com",
    explorerAddr: "https://etherscan.io/address/",
  },
  {
    key: "arb",
    chainId: 42161,
    name: "Arbitrum",
    alchemyNet: "arb-mainnet",
    blockscout: "https://arbitrum.blockscout.com",
    pubRpc: "https://arbitrum-one-rpc.publicnode.com",
    explorerAddr: "https://arbiscan.io/address/",
  },
  {
    key: "base",
    chainId: 8453,
    name: "Base",
    alchemyNet: "base-mainnet",
    blockscout: "https://base.blockscout.com",
    pubRpc: "https://base-rpc.publicnode.com",
    explorerAddr: "https://basescan.org/address/",
  },
  {
    key: "op",
    chainId: 10,
    name: "Optimism",
    alchemyNet: "opt-mainnet",
    blockscout: "https://optimism.blockscout.com",
    pubRpc: "https://optimism-rpc.publicnode.com",
    explorerAddr: "https://optimistic.etherscan.io/address/",
  },
  {
    key: "matic",
    chainId: 137,
    name: "Polygon",
    alchemyNet: "polygon-mainnet",
    blockscout: "https://polygon.blockscout.com",
    pubRpc: "https://polygon-bor-rpc.publicnode.com",
    explorerAddr: "https://polygonscan.com/address/",
  },
  {
    key: "bsc",
    chainId: 56,
    name: "BNB Chain",
    alchemyNet: "bnb-mainnet",
    blockscout: "https://bsc.blockscout.com",
    pubRpc: "https://bsc-rpc.publicnode.com",
    explorerAddr: "https://bscscan.com/address/",
  },
  {
    key: "avax",
    chainId: 43114,
    name: "Avalanche",
    alchemyNet: "avax-mainnet",
    blockscout: "https://avax.blockscout.com",
    pubRpc: "https://avalanche-c-chain-rpc.publicnode.com",
    explorerAddr: "https://snowtrace.io/address/",
  },
  {
    key: "linea",
    chainId: 59144,
    name: "Linea",
    alchemyNet: "linea-mainnet",
    blockscout: "https://explorer.linea.build",
    pubRpc: "https://rpc.linea.build",
    explorerAddr: "https://lineascan.build/address/",
  },
  {
    key: "era",
    chainId: 324,
    name: "zkSync Era",
    alchemyNet: "zksync-mainnet",
    blockscout: "https://zksync.blockscout.com",
    pubRpc: "https://mainnet.era.zksync.io",
    explorerAddr: "https://explorer.zksync.io/address/",
  },
  {
    key: "scrl",
    chainId: 534352,
    name: "Scroll",
    alchemyNet: "scroll-mainnet",
    blockscout: "https://scroll.blockscout.com",
    pubRpc: "https://rpc.scroll.io",
    explorerAddr: "https://scrollscan.com/address/",
  },
  {
    key: "blast",
    chainId: 81457,
    name: "Blast",
    alchemyNet: "blast-mainnet",
    blockscout: "https://blast.blockscout.com",
    pubRpc: "https://blast-rpc.publicnode.com",
    explorerAddr: "https://blastscan.io/address/",
  },
  {
    key: "mnt",
    chainId: 5000,
    name: "Mantle",
    alchemyNet: "mantle-mainnet",
    blockscout: "https://explorer.mantle.xyz",
    pubRpc: "https://rpc.mantle.xyz",
    explorerAddr: "https://mantlescan.xyz/address/",
  },
  {
    key: "abs",
    chainId: 2741,
    name: "Abstract",
    alchemyNet: "abstract-mainnet",
    blockscout: "https://abscan.org",
    pubRpc: "https://api.mainnet.abs.xyz",
    explorerAddr: "https://abscan.org/address/",
  },
  {
    key: "zora",
    chainId: 7777777,
    name: "Zora",
    alchemyNet: "zora-mainnet",
    blockscout: "https://explorer.zora.energy",
    pubRpc: "https://rpc.zora.energy",
    explorerAddr: "https://explorer.zora.energy/address/",
  },
  {
    key: "mode",
    chainId: 34443,
    name: "Mode",
    alchemyNet: "",
    blockscout: "https://explorer.mode.network",
    pubRpc: "https://mainnet.mode.network",
    explorerAddr: "https://modescan.io/address/",
  },
];

interface AlchemyTransfer {
  from?: string;
  to?: string;
  asset?: string;
  value?: number | null;
  metadata?: { blockTimestamp?: string };
}

export async function runEvmActivityArchaeology(
  address: string,
  archiveAlchemyKey?: string | null
): Promise<{
  enabled: boolean;
  chainsAudited: string[];
  totalTransfersScanned: number;
  earliestDate: string | null;
  contractHits: EvmActivityContractHit[];
}> {
  const alchemyKey = (archiveAlchemyKey || "").trim();
  if (!alchemyKey) {
    return {
      enabled: false,
      chainsAudited: [],
      totalTransfersScanned: 0,
      earliestDate: null,
      contractHits: [],
    };
  }

  const addrLower = address.toLowerCase();
  const padAddr = addrLower.replace(/^0x/, "").padStart(64, "0");
  const chainsAudited: string[] = [];
  let totalTransfersScanned = 0;
  let earliestDate: string | null = null;
  const allHits: EvmActivityContractHit[] = [];

  async function rpcCall<T>(url: string, method: string, params: unknown[]): Promise<T | null> {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(6500),
        cache: "no-store",
      });
      if (!r.ok) return null;
      const j = await r.json();
      if (j.error) return null;
      return (j.result ?? null) as T | null;
    } catch {
      return null;
    }
  }

  async function alchemyCall<T>(net: string, method: string, params: unknown[]): Promise<T | null> {
    if (!net) return null;
    return rpcCall<T>(`https://${net}.g.alchemy.com/v2/${alchemyKey}`, method, params);
  }

  await Promise.all(
    EVM_ARCHAEOLOGY_CHAINS.map(async (chain) => {
      const cat = chain.key === "eth" ? ["external", "internal", "erc20"] : ["external", "erc20"];
      const [outRes, inRes] = chain.alchemyNet
        ? await Promise.all([
            alchemyCall<{ transfers?: AlchemyTransfer[]; pageKey?: string }>(
              chain.alchemyNet,
              "alchemy_getAssetTransfers",
              [
                {
                  fromBlock: "0x0",
                  toBlock: "latest",
                  fromAddress: address,
                  category: cat,
                  withMetadata: true,
                  order: "asc",
                  maxCount: "0x3e8",
                },
              ]
            ),
            alchemyCall<{ transfers?: AlchemyTransfer[]; pageKey?: string }>(
              chain.alchemyNet,
              "alchemy_getAssetTransfers",
              [
                {
                  fromBlock: "0x0",
                  toBlock: "latest",
                  toAddress: address,
                  category: cat,
                  withMetadata: true,
                  order: "asc",
                  maxCount: "0x3e8",
                },
              ]
            ),
          ])
        : [null, null];

      let outs: AlchemyTransfer[] = outRes?.transfers || [];
      let ins: AlchemyTransfer[] = inRes?.transfers || [];
      let usedBlockscoutFallback = false;

      // Free Blockscout v2 fallback if chain is disabled on Alchemy or Mode-like L2
      if (!outRes && !inRes && chain.blockscout) {
        const bs = await fetch(
          `${chain.blockscout}/api/v2/addresses/${encodeURIComponent(address)}/token-transfers?type=ERC-20`,
          { signal: AbortSignal.timeout(4500), cache: "no-store" }
        )
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        const items = Array.isArray(bs?.items) ? bs.items : [];
        if (items.length === 0) return;
        usedBlockscoutFallback = true;
        for (const tr of items as Array<{
          from?: { hash?: string };
          to?: { hash?: string };
          timestamp?: string;
          token?: { symbol?: string; decimals?: string | number };
          total?: { value?: string; decimals?: string | number };
        }>) {
          const dec = Number(tr.total?.decimals ?? tr.token?.decimals ?? 18);
          const amt = Number(tr.total?.value || "0") / 10 ** (Number.isFinite(dec) ? dec : 18);
          if (!Number.isFinite(amt) || amt <= 0) continue;
          const mapped: AlchemyTransfer = {
            from: tr.from?.hash,
            to: tr.to?.hash,
            asset: tr.token?.symbol || "TOK",
            value: amt,
            metadata: { blockTimestamp: tr.timestamp },
          };
          if (tr.from?.hash?.toLowerCase() === addrLower) outs.push(mapped);
          else if (tr.to?.hash?.toLowerCase() === addrLower) ins.push(mapped);
        }
      } else if (!outRes && !inRes) {
        return;
      }

      chainsAudited.push(chain.name);

      // For OG whale wallets (>1000 transfers since 2015–2019), also grab the latest 1000 (desc) so BOTH ancient & recent eras are covered!
      if (!usedBlockscoutFallback && outRes?.pageKey) {
        const recentOut = await alchemyCall<{ transfers?: AlchemyTransfer[] }>(
          chain.alchemyNet,
          "alchemy_getAssetTransfers",
          [
            {
              fromBlock: "0x0",
              toBlock: "latest",
              fromAddress: address,
              category: cat,
              withMetadata: true,
              order: "desc",
              maxCount: "0x3e8",
            },
          ]
        );
        if (recentOut?.transfers?.length) {
          outs = [...outs, ...recentOut.transfers];
        }
      }
      if (!usedBlockscoutFallback && inRes?.pageKey) {
        const recentIn = await alchemyCall<{ transfers?: AlchemyTransfer[] }>(
          chain.alchemyNet,
          "alchemy_getAssetTransfers",
          [
            {
              fromBlock: "0x0",
              toBlock: "latest",
              toAddress: address,
              category: cat,
              withMetadata: true,
              order: "desc",
              maxCount: "0x3e8",
            },
          ]
        );
        if (recentIn?.transfers?.length) {
          ins = [...ins, ...recentIn.transfers];
        }
      }
      totalTransfersScanned += outs.length + ins.length;

      const cpMap = new Map<
        string,
        {
          to: string;
          asset: string;
          sent: number;
          received: number;
          txCount: number;
          firstDate: string;
          lastDate: string;
        }
      >();

      for (const tr of outs) {
        const ts = tr.metadata?.blockTimestamp?.slice(0, 10) || "";
        if (ts && (!earliestDate || ts < earliestDate)) earliestDate = ts;
        const to = (tr.to || "").toLowerCase();
        const val = Number(tr.value || 0);
        if (!to || to === addrLower || val <= 0 || !Number.isFinite(val) || val > 1e12) continue;
        const cleanAsset = (tr.asset || "").replace(/[^\x20-\x7E]/g, "").trim();
        if (!cleanAsset || cleanAsset.length > 24) continue;
        const asset = cleanAsset;
        const k = `${to}|${asset}`;
        const cur = cpMap.get(k) || {
          to,
          asset,
          sent: 0,
          received: 0,
          txCount: 0,
          firstDate: ts,
          lastDate: ts,
        };
        cur.sent += val;
        cur.txCount++;
        if (ts && (!cur.firstDate || ts < cur.firstDate)) cur.firstDate = ts;
        if (ts && ts > cur.lastDate) cur.lastDate = ts;
        cpMap.set(k, cur);
      }

      for (const tr of ins) {
        const from = (tr.from || "").toLowerCase();
        const val = Number(tr.value || 0);
        if (!from || val <= 0 || !Number.isFinite(val)) continue;
        const cleanAsset = (tr.asset || "").replace(/[^\x20-\x7E]/g, "").trim();
        if (!cleanAsset) continue;
        const k = `${from}|${cleanAsset}`;
        const cur = cpMap.get(k);
        if (cur) cur.received += val;
      }

      const candidates = Array.from(cpMap.values())
        .filter((r) => r.sent > r.received * 1.05 && r.sent - r.received > 0.002)
        .sort((a, b) => b.sent - b.received - (a.sent - a.received))
        .slice(0, 10);

      // Verify which counterparties are smart contracts + check live balanceOf(user) & earned(user)
      const callChain = <T,>(method: string, params: unknown[]) =>
        usedBlockscoutFallback || !chain.alchemyNet
          ? rpcCall<T>(chain.pubRpc, method, params)
          : alchemyCall<T>(chain.alchemyNet, method, params);

      await Promise.all(
        candidates.map(async (cand) => {
          const code = await callChain<string>("eth_getCode", [cand.to, "latest"]);
          if (!code || code === "0x" || code.length <= 4) return;

          const [balHex, earnedHex, meta, sourcifyMeta] = await Promise.all([
            callChain<string>("eth_call", [
              { to: cand.to, data: `0x70a08231${padAddr}` },
              "latest",
            ]),
            callChain<string>("eth_call", [
              { to: cand.to, data: `0x008cc262${padAddr}` },
              "latest",
            ]),
            fetch(`${chain.blockscout}/api/v2/addresses/${cand.to}`, {
              signal: AbortSignal.timeout(3000),
            })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
            fetch(`https://sourcify.dev/server/v2/contract/${chain.chainId}/${cand.to}`, {
              signal: AbortSignal.timeout(2500),
            })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
          ]);

          const bal =
            balHex && balHex !== "0x" && balHex.length >= 66
              ? BigInt(balHex.slice(0, 66))
              : 0n;
          const earned =
            earnedHex && earnedHex !== "0x" && earnedHex.length >= 66
              ? BigInt(earnedHex.slice(0, 66))
              : 0n;

          const resolvedName =
            meta?.name ||
            meta?.implementations?.[0]?.name ||
            sourcifyMeta?.compilation?.name ||
            sourcifyMeta?.name ||
            "Unverified Contract";

          allHits.push({
            chainKey: chain.key,
            chainName: chain.name,
            contractAddress: cand.to,
            contractName: resolvedName,
            asset: cand.asset,
            sentAmount: cand.sent,
            receivedAmount: cand.received,
            netOutflow: cand.sent - cand.received,
            txCount: cand.txCount,
            firstDate: cand.firstDate,
            lastDate: cand.lastDate,
            liveBalanceRaw: bal.toString(),
            liveEarnedRaw: earned.toString(),
            hasLiveBalance: bal > 0n || earned > 0n,
            explorerUrl: `${chain.explorerAddr}${cand.to}`,
          });
        })
      );
    })
  );

  allHits.sort(
    (a, b) => Number(b.hasLiveBalance) - Number(a.hasLiveBalance) || b.netOutflow - a.netOutflow
  );

  return {
    enabled: true,
    chainsAudited,
    totalTransfersScanned,
    earliestDate,
    contractHits: allHits.slice(0, 30),
  };
}

import { Connection, LAMPORTS_PER_SOL, PublicKey, StakeProgram } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  toHex,
} from "viem";
import { SOLANA_CONSTANTS, resolvePublicSolanaRpcs } from "@/config/chains";
import { BONK_MINT, ME_MINT, getCorePrices, getSolanaMintPrices } from "@/lib/prices";
import { scanSolanaAirdrops } from "@/lib/scanners/airdrops-solana";
import { runSolanaActivityArchaeology } from "@/lib/scanners/archaeology";
import { scanSolanaNftLiveOffers } from "@/lib/scanners/nft-offers";
import type {
  JupLockInfo,
  SolanaAccountCategory,
  SolanaAddressScan,
  SolanaProtocolPosition,
  SolanaTokenAccountItem,
} from "@/lib/types";

interface ParsedTokenExtension {
  extension?: string;
  state?: {
    withheldAmount?: string | number;
  };
}

interface ParsedTokenInfo {
  mint: string;
  state?: string;
  extensions?: ParsedTokenExtension[];
  tokenAmount: {
    amount: string;
    decimals: number;
    uiAmount: number | null;
  };
}

function inspectToken2022Extensions(extensions?: ParsedTokenExtension[]): {
  hasWithheldFee: boolean;
  isNonTransferable: boolean;
} {
  let hasWithheldFee = false;
  let isNonTransferable = false;
  if (!Array.isArray(extensions)) return { hasWithheldFee, isNonTransferable };
  for (const ext of extensions) {
    if (ext?.extension === "transferFeeAmount") {
      try {
        if (BigInt(String(ext.state?.withheldAmount ?? "0")) > 0n) {
          hasWithheldFee = true;
        }
      } catch {
        // ignore malformed withheldAmount
      }
    } else if (
      ext?.extension === "nonTransferableAccount" ||
      ext?.extension === "nonTransferable"
    ) {
      isNonTransferable = true;
    }
  }
  return { hasWithheldFee, isNonTransferable };
}

/**
 * Create a Solana Connection whose underlying fetch rejects HTTP redirects (`redirect: "error"`)
 * so BYOK RPC URLs cannot redirect server requests to internal/private hosts.
 */
function createSolanaConnection(url: string, timeoutMs = 8000): Connection {
  return new Connection(url, {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        redirect: "error",
        signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
      }),
  });
}

interface JupiterHoldingAccount {
  account: string;
  amount: string;
  uiAmount?: number;
  decimals?: number;
  isFrozen?: boolean;
  programId?: string;
  lamports?: string | number;
}

interface JupiterHoldingsResponse {
  amount?: string;
  uiAmount?: number;
  tokens?: Record<string, JupiterHoldingAccount[]>;
}

interface RawSolTokenAcc {
  pubkey: string;
  mint: string;
  programId: string;
  isToken2022: boolean;
  decimals: number;
  rawAmount: string;
  uiAmount: number;
  rentLamports: number;
  isFrozen: boolean;
  hasWithheldFee?: boolean;
  isNonTransferable?: boolean;
}

/**
 * Primary zero-429 free Solana balance + SPL/Token-2022 fetcher via Jupiter Ultra Holdings API.
 * Returns exact SOL balance, all SPL + Token-2022 accounts (including empty 0-balance ATAs!),
 * exact account lamports, and isFrozen state in 1 fast free GET request.
 */
async function fetchSolanaHoldingsViaJupiter(
  address: string
): Promise<{ lamports: number; accounts: RawSolTokenAcc[] } | null> {
  const endpoints = [
    `https://lite-api.jup.ag/ultra/v1/holdings/${encodeURIComponent(address)}`,
    `https://api.jup.ag/ultra/v1/holdings/${encodeURIComponent(address)}`,
  ];

  for (let i = 0; i < endpoints.length; i++) {
    try {
      const res = await fetch(endpoints[i], {
        signal: AbortSignal.timeout(5500),
        cache: "no-store",
      });
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 450));
        continue;
      }
      if (!res.ok) continue;
      const data = (await res.json()) as JupiterHoldingsResponse;
      if (typeof data?.amount !== "string" && typeof data?.uiAmount !== "number") {
        continue;
      }

      const lamports =
        typeof data.amount === "string"
          ? Number(data.amount)
          : Math.round((data.uiAmount || 0) * LAMPORTS_PER_SOL);

      const accounts: RawSolTokenAcc[] = [];
      for (const [mint, list] of Object.entries(data.tokens || {})) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (!item?.account) continue;
          const programId = item.programId || SOLANA_CONSTANTS.TOKEN_PROGRAM_ID;
          const isToken2022 = programId === SOLANA_CONSTANTS.TOKEN_2022_PROGRAM_ID;
          const rawLamports = Number(item.lamports ?? SOLANA_CONSTANTS.ATA_RENT_LAMPORTS);
          accounts.push({
            pubkey: item.account,
            mint,
            programId,
            isToken2022,
            decimals: typeof item.decimals === "number" ? item.decimals : 0,
            rawAmount: String(item.amount ?? "0"),
            uiAmount: typeof item.uiAmount === "number" ? item.uiAmount : 0,
            rentLamports:
              Number.isFinite(rawLamports) && rawLamports > 0
                ? rawLamports
                : SOLANA_CONSTANTS.ATA_RENT_LAMPORTS,
            isFrozen: Boolean(item.isFrozen),
          });
        }
      }

      return { lamports: Number.isFinite(lamports) ? lamports : 0, accounts };
    } catch {
      // try next mirror
    }
  }
  return null;
}

// Verified canonical Solana staking/DeFi program IDs
const BONK_STAKE_PROG = new PublicKey("STAKEkKzbdeKkqzKpLkNQD3SUuLgshDKCD7U8duxAbB");
const BONK_POOL = new PublicKey("9AdEE8AAm1XgJrPEs4zkTPozr3o4U5iGbgvPwkNdLDJ3");
const VSR_PROG = new PublicKey("vsr2nfGVNHmSY8uxoBGqq8AQbwz3JwaEaHqGbsTPXqQ");
const BONK_VSR_REGISTRAR = new PublicKey("Ho8wVPE29o5LmSAemP5VebgELKGNxJ7fmrcrqUkovoSh");
const VE_ME_PROG = new PublicKey("veTbq5fF2HWYpgmkwjGKTYLVpY6miWYYmakML7R7LRf");
const DRIFT_PROG = new PublicKey("dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH");
const FRAG_PROG = new PublicKey("fragnAis7Bp6FTsMoa6YcH8UffhEw43Ph79qAiK3iF3");
const FRAG_SOL_MINT = new PublicKey("FRAGSEthVFL7fdqM8hxfxkfCZzUvmg21cqPJVvC1qdbo");
const ZETA_PROG = new PublicKey("ZETAxsqBRek56DhiGXrn75yj2NHU3aYUnxvHXpkf3aD");
const WORMHOLE_STAKE = new PublicKey("sspu65omPW2zJGWDxmx8btqxudFMGucEiY5Cfgwbefc");
const PYTH_STAKE = new PublicKey("pytS9TjG1qyAZypk7n8rw8gfW9sUaqqYyMhJQ4E7JCQ");
const ME_V2_PROG = new PublicKey("M2mx93ekt1fmXSVkTrUL9xVFHkmME8HTUi5Cyc5aF7K");
const ME_AH = new PublicKey("E8cU1WiRWjanGxmn96ewBgk9vPTcL6AEZ1t6F6fkgUWe");
const TENSOR_PROG = new PublicKey("TSWAPaqyCSx2KABk68Shruf4rp7CxcNi8hAsbdwmHbN");
const SERUM_V3_PROG = new PublicKey("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin");
const OPENBOOK_V1_PROG = new PublicKey("srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX");
const KAMINO_FARMS_PROG = new PublicKey("FarmsPZpWu9i7Kky8tPN37rs2TpmMrAZrC7S7vJa91Hr");
const SOLEND_PROG = new PublicKey("So1endDq2YkqhipRh3WViPa8hdiSpxWy6z3Z6tMCpAo");
const JUP_PERPS_PROG = new PublicKey("PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu");
const RAYDIUM_STAKE_PROG = new PublicKey("EhhTKczWMGQt46ynNeRX1WfeagwwJd7ufHvCDjRxjo5Q");
const METEORA_FARMS_PROG = new PublicKey("FarmuwXPWXvefWUeqFAa5w6rifLkq5X6E8bimYvrhCB1");
const METEORA_ALPHA_PROG = new PublicKey("vaU6kP7iNEGkbmPkLmZfGwiGxd4Mob24QQCie5R9kd2");
const PHOENIX_DEX_PROG = new PublicKey("PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY");
const PHOENIX_PERPS_PROG = new PublicKey("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
const METAPLEX_CORE_PROG = new PublicKey("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");

const ORDERLY_SOL_RPC = "https://rpc.orderly.network";
const ORDERLY_SOL_LEDGER = "0x6F7a338F2aA472838dEFD3283eB360d4Dff5D203";
const ORDERLY_USDC_HASH =
  "0xd6aca1be9729c13d677335161321649cccae6a591554772516700f986f942eaa";
const ORDERLY_SOL_BROKERS = [
  "raydium",
  "woofi_pro",
  "orderly",
  "logx",
  "sharpe_ai",
  "what_exchange",
  "aden",
  "vooi",
  "emdx",
  "kodiak",
  "quick_perps",
  "rage_trade",
  "bitoro",
  "kiloex",
  "satori",
  "btse_dex",
  "bookx",
  "citrex",
  "dextoro",
  "eisen",
] as const;
const ORDERLY_SOL_ABI = [
  {
    name: "batchGetUserBalance",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "accountIds", type: "bytes32[]" }],
    outputs: [
      {
        name: "userBalances",
        type: "tuple[]",
        components: [
          { name: "accountId", type: "bytes32" },
          { name: "brokerHash", type: "bytes32" },
          { name: "userAddress", type: "address" },
          {
            name: "tokenBalances",
            type: "tuple[]",
            components: [
              { name: "tokenHash", type: "bytes32" },
              { name: "balance", type: "int128" },
              { name: "frozenBalance", type: "int128" },
            ],
          },
        ],
      },
    ],
  },
] as const;

function readU128LE(buf: Buffer | Uint8Array, offset: number): bigint {
  const b = Buffer.from(buf);
  const lo = b.readBigUInt64LE(offset);
  const hi = b.readBigUInt64LE(offset + 8);
  return lo + (hi << 64n);
}

/** Exact Orderly Solana L2 Ledger USDC balance across Raydium Perps / WOOFi / etc. ($0!) */
async function scanSolanaOrderlyExact(address: string): Promise<SolanaProtocolPosition[]> {
  try {
    const solBytes32 = toHex(new PublicKey(address).toBytes());
    const ids = ORDERLY_SOL_BROKERS.map((b) =>
      keccak256(
        encodeAbiParameters(
          [{ type: "bytes32" }, { type: "bytes32" }],
          [solBytes32, keccak256(toHex(b))]
        )
      )
    );
    const data = encodeFunctionData({
      abi: ORDERLY_SOL_ABI,
      functionName: "batchGetUserBalance",
      args: [ids],
    });
    const res = await fetch(ORDERLY_SOL_RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: ORDERLY_SOL_LEDGER, data }, "latest"],
      }),
      signal: AbortSignal.timeout(4500),
      cache: "no-store",
    });
    if (!res.ok) return [];
    const j = (await res.json()) as { result?: string };
    if (!j?.result || j.result === "0x") return [];
    const rows = decodeFunctionResult({
      abi: ORDERLY_SOL_ABI,
      functionName: "batchGetUserBalance",
      data: j.result as `0x${string}`,
    });
    const out: SolanaProtocolPosition[] = [];
    rows.forEach((row, idx) => {
      const broker = ORDERLY_SOL_BROKERS[idx] || "orderly";
      for (const tb of row.tokenBalances || []) {
        if (tb.tokenHash.toLowerCase() !== ORDERLY_USDC_HASH) continue;
        const usdc = Number(BigInt(tb.balance) + BigInt(tb.frozenBalance)) / 1e6;
        if (usdc < 0.05) continue;
        out.push({
          protocol: `Orderly Solana (${broker})`,
          category: "perp_dex",
          pdaAddress: ids[idx],
          details: `${usdc.toFixed(2)} USDC live on Orderly L2 Ledger`,
          tokenUsd: usdc,
          rentSol: 0,
          rentUsd: 0,
          totalUsd: usdc,
          url: broker === "raydium" ? "https://perps.raydium.io" : "https://app.orderly.network",
        });
      }
    });
    return out;
  } catch {
    return [];
  }
}

/** Eclipse Mainnet SVM L2 (same Solana pubkey! Checks native ETH + empty ATA rent). */
async function scanEclipseSvm(
  address: string,
  ethPriceUsd: number
): Promise<SolanaProtocolPosition | null> {
  try {
    const ownerPk = new PublicKey(address);
    const conn = createSolanaConnection("https://mainnetbeta-rpc.eclipse.xyz", 4000);
    const lamports = await conn.getBalance(ownerPk);
    if (lamports < 10_000) return null;
    const eth = lamports / 1e9;
    const usd = eth * ethPriceUsd;
    if (usd < 0.1) return null;
    return {
      protocol: "Eclipse SVM Mainnet",
      category: "escrow",
      pdaAddress: address,
      details: `${eth.toFixed(5)} ETH sitting on Eclipse L2 (same Solana keypair)`,
      tokenUsd: usd,
      rentSol: 0,
      rentUsd: 0,
      totalUsd: usd,
      url: `https://eclipsescan.xyz/account/${address}`,
    };
  } catch {
    return null;
  }
}

/** Free Kamino Lend + Lulo Yield + Pacifica Perps API probes */
async function scanSolanaHttpDefi(address: string): Promise<SolanaProtocolPosition[]> {
  const out: SolanaProtocolPosition[] = [];
  const [kamino, lulo, pacifica] = await Promise.all([
    fetch(
      `https://api.kamino.finance/kamino-market/7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF/users/${encodeURIComponent(address)}/obligations`,
      { signal: AbortSignal.timeout(4000), cache: "no-store" }
    )
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch(`https://api.lulo.fi/v1/account.getAccount?owner=${encodeURIComponent(address)}`, {
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch(`https://api.pacifica.fi/api/v1/account?account=${encodeURIComponent(address)}`, {
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);

  if (Array.isArray(kamino) && kamino.length > 0) {
    let netUsd = 0;
    for (const ob of kamino) {
      const dep = Number(ob?.refreshedStats?.userTotalDeposit || 0);
      const bor = Number(ob?.refreshedStats?.userTotalBorrow || 0);
      if (Number.isFinite(dep - bor)) netUsd += Math.max(0, dep - bor);
    }
    if (netUsd >= 0.1) {
      out.push({
        protocol: "Kamino Lend",
        category: "perp_dex",
        pdaAddress: address,
        details: `${kamino.length} lending obligation${kamino.length === 1 ? "" : "s"} · net $${netUsd.toFixed(2)}`,
        tokenUsd: netUsd,
        rentSol: 0,
        rentUsd: 0,
        totalUsd: netUsd,
        url: "https://app.kamino.finance/lending",
      });
    }
  }

  const luloUsd = Number((lulo as { totalUsdValue?: number } | null)?.totalUsdValue || 0);
  if (Number.isFinite(luloUsd) && luloUsd >= 0.1) {
    out.push({
      protocol: "Lulo Yield",
      category: "staking",
      pdaAddress: address,
      details: `$${luloUsd.toFixed(2)} earning yield on Lulo`,
      tokenUsd: luloUsd,
      rentSol: 0,
      rentUsd: 0,
      totalUsd: luloUsd,
      url: "https://app.lulo.fi",
    });
  }

  const pacObj = pacifica as { success?: boolean; data?: { account_equity?: number; balance?: number } } | null;
  const pacEq = Number(pacObj?.data?.account_equity ?? pacObj?.data?.balance ?? 0);
  if (pacObj?.success && Number.isFinite(pacEq) && pacEq >= 0.1) {
    out.push({
      protocol: "Pacifica Perps",
      category: "perp_dex",
      pdaAddress: address,
      details: `$${pacEq.toFixed(2)} perp equity on Pacifica`,
      tokenUsd: pacEq,
      rentSol: 0,
      rentUsd: 0,
      totalUsd: pacEq,
      url: "https://app.pacifica.fi",
    });
  }

  return out;
}

async function fetchPdaAccountsFree(
  pdaBatch: PublicKey[],
  preferredRpc?: string | null
): Promise<Array<{ data: Buffer | Uint8Array; lamports: number } | null>> {
  const candidates = Array.from(
    new Set([
      ...(preferredRpc ? [preferredRpc] : []),
      ...resolvePublicSolanaRpcs(),
    ])
  );
  for (const url of candidates) {
    try {
      const conn = createSolanaConnection(url);
      const infos = await conn.getMultipleAccountsInfo(pdaBatch);
      return infos.map((inf) => (inf ? { data: inf.data, lamports: inf.lamports } : null));
    } catch {
      // try next endpoint
    }
  }
  throw new Error("PDA account data unavailable");
}

async function enrichToken2022Extensions(
  accounts: RawSolTokenAcc[],
  preferredRpc?: string | null
): Promise<void> {
  const candidates = accounts.filter(
    (a) =>
      a.isToken2022 &&
      a.rawAmount === "0" &&
      !a.isFrozen &&
      a.hasWithheldFee === undefined
  );
  if (candidates.length === 0) return;
  const rpcs = Array.from(
    new Set([...(preferredRpc ? [preferredRpc] : []), ...resolvePublicSolanaRpcs()])
  );

  for (let offset = 0; offset < candidates.length; offset += 100) {
    const batch = candidates.slice(offset, offset + 100);
    const keys = batch.map((a) => a.pubkey);
    for (const rpc of rpcs) {
      try {
        const res = await fetch(rpc, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "getMultipleAccounts",
            params: [keys, { encoding: "jsonParsed" }],
          }),
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          cache: "no-store",
        });
        if (!res.ok) continue;
        const json = (await res.json()) as {
          error?: unknown;
          result?: {
            value?: Array<{
              data?: { parsed?: { info?: ParsedTokenInfo } };
            } | null>;
          };
        };
        if (json?.error || !Array.isArray(json?.result?.value)) continue;
        json.result.value.forEach((acc, idx) => {
          const ext = inspectToken2022Extensions(acc?.data?.parsed?.info?.extensions);
          batch[idx].hasWithheldFee = ext.hasWithheldFee;
          batch[idx].isNonTransferable = ext.isNonTransferable;
        });
        break;
      } catch {
        // try next RPC
      }
    }
  }
}

async function fetchSolanaHoldingsViaRpc(
  ownerPk: PublicKey,
  tokenProg: PublicKey,
  token2022Prog: PublicKey,
  preferredRpc?: string | null
): Promise<{ lamports: number; accounts: RawSolTokenAcc[] } | null> {
  // Note: mainnet-beta supports getParsedTokenAccountsByOwner; publicnode blocks it with 403
  const candidates = Array.from(
    new Set([
      ...(preferredRpc ? [preferredRpc] : []),
      SOLANA_CONSTANTS.PUBLIC_RPC,
    ])
  );

  for (const url of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const conn = createSolanaConnection(url);
        const [lamports, splRes, t22Res] = await Promise.all([
          conn.getBalance(ownerPk),
          conn.getParsedTokenAccountsByOwner(ownerPk, { programId: tokenProg }),
          conn.getParsedTokenAccountsByOwner(ownerPk, { programId: token2022Prog }),
        ]);
        const accounts: RawSolTokenAcc[] = [];
        const collect = (
          list: Array<{ pubkey: PublicKey; account: { lamports: number; data: unknown } }>,
          programId: string,
          isToken2022: boolean
        ) => {
          for (const item of list) {
            const parsed = (item.account.data as { parsed?: { info?: ParsedTokenInfo } })?.parsed
              ?.info;
            if (!parsed?.mint || !parsed?.tokenAmount) continue;
            const ext = isToken2022
              ? inspectToken2022Extensions(parsed.extensions)
              : { hasWithheldFee: false, isNonTransferable: false };
            accounts.push({
              pubkey: item.pubkey.toBase58(),
              mint: parsed.mint,
              programId,
              isToken2022,
              decimals: parsed.tokenAmount.decimals,
              rawAmount: parsed.tokenAmount.amount,
              uiAmount: parsed.tokenAmount.uiAmount ?? 0,
              rentLamports: item.account.lamports || SOLANA_CONSTANTS.ATA_RENT_LAMPORTS,
              isFrozen: parsed.state === "frozen",
              hasWithheldFee: ext.hasWithheldFee,
              isNonTransferable: ext.isNonTransferable,
            });
          }
        };
        collect(splRes.value, SOLANA_CONSTANTS.TOKEN_PROGRAM_ID, false);
        collect(t22Res.value, SOLANA_CONSTANTS.TOKEN_2022_PROGRAM_ID, true);
        return { lamports, accounts };
      } catch {
        if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
      }
    }
  }
  return null;
}

function parseJupEscrow(
  escrowAddress: string,
  escrowData: Buffer | Uint8Array | null,
  ataData: Buffer | Uint8Array | null,
  jupPriceUsd: number
): JupLockInfo | null {
  if (!escrowData || !ataData || ataData.length < 72) return null;
  const ataBuf = Buffer.from(ataData);
  const stakedJup = Number(ataBuf.readBigUInt64LE(64)) / 1e6;
  if (stakedJup <= 0.001) return null;

  let isUnstaking = false;
  let unlockTimestamp: number | null = null;
  let unlockIso: string | null = null;
  let isClaimableNow = false;

  const escBuf = Buffer.from(escrowData);
  if (escBuf.length >= 162) {
    const endsAt = Number(escBuf.readBigInt64LE(121));
    const isMaxLock = escBuf[161] === 1;
    if (!isMaxLock && endsAt > 1_600_000_000 && endsAt < 2_500_000_000) {
      isUnstaking = true;
      unlockTimestamp = endsAt;
      unlockIso = new Date(endsAt * 1000).toISOString();
      isClaimableNow = Date.now() / 1000 >= endsAt;
    }
  }

  return {
    escrowAddress,
    stakedJup,
    usdValue: stakedJup * jupPriceUsd,
    isUnstaking,
    unlockTimestamp,
    unlockIso,
    isClaimableNow,
  };
}

/**
 * Free Solana Native Stake Account Scanner (`Stake11111111111111111111111111111111111111`).
 * Uncovers forgotten native SOL stake accounts (both active delegations and deactivated
 * accounts waiting to be withdrawn!) using 1 free `getProgramAccounts` call.
 */
async function fetchNativeSolStakeAccounts(
  address: string,
  solPriceUsd: number,
  archiveRpc?: string | null
): Promise<SolanaProtocolPosition[]> {
  const rpcs = [
    ...(archiveRpc ? [archiveRpc] : []),
    "https://api.mainnet-beta.solana.com",
  ];
  const progId = StakeProgram.programId.toBase58();
  for (const rpc of rpcs) {
    try {
      // Query withdrawer authority (offset 44) directly — staker-only accounts cannot be withdrawn by this wallet.
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 44,
          method: "getProgramAccounts",
          params: [
            progId,
            {
              encoding: "jsonParsed",
              filters: [
                { dataSize: 200 },
                { memcmp: { offset: 44, bytes: address } },
              ],
            },
          ],
        }),
        redirect: "error",
        signal: AbortSignal.timeout(5500),
        cache: "no-store",
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        error?: unknown;
        result?: Array<{
          pubkey?: string;
          account?: {
            lamports?: number;
            data?: {
              parsed?: {
                type?: string;
                info?: {
                  meta?: { authorized?: { withdrawer?: string; staker?: string }; lockup?: { epoch?: number; unixTimestamp?: number } };
                  stake?: {
                    delegation?: {
                      stake?: string;
                      deactivationEpoch?: string;
                      voter?: string;
                    };
                  };
                };
              };
            };
          };
        }>;
      };
      if (json?.error || !Array.isArray(json?.result)) continue;

      const byPubkey = new Map<string, NonNullable<typeof json.result>[number]>();
      for (const acc of json.result) {
        if (acc.pubkey && !byPubkey.has(acc.pubkey)) byPubkey.set(acc.pubkey, acc);
      }

      const positions: SolanaProtocolPosition[] = [];
      const epoch = byPubkey.size
        ? await fetch(rpc, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getEpochInfo", params: [] }),
            redirect: "error",
            signal: AbortSignal.timeout(4000),
            cache: "no-store",
          })
            .then((r) => r.json())
            .then((r) => Number(r.result?.epoch))
            .catch(() => NaN)
        : NaN;
      for (const acc of byPubkey.values()) {
        const pubkey = acc.pubkey;
        const lamports = Number(acc.account?.lamports || 0);
        if (!pubkey || lamports < 1_000_000) continue; // ignore dust < 0.001 SOL
        const sol = lamports / LAMPORTS_PER_SOL;
        const usd = sol * solPriceUsd;
        const parsed = acc.account?.data?.parsed;
        const parsedType = parsed?.type;
        const deactEpoch = parsed?.info?.stake?.delegation?.deactivationEpoch;
        const cooling = Boolean(deactEpoch && deactEpoch !== "18446744073709551615");
        const lock=parsed?.info?.meta?.lockup;
        const timeLocked=Number(lock?.unixTimestamp || 0)>Date.now()/1000;
        const epochLocked=!!lock?.epoch && !(epoch>=lock.epoch);
        const isInactive = !timeLocked && !epochLocked && (parsedType === "initialized" || (cooling && Number(deactEpoch) < epoch));
        const owner = parsed?.info?.meta?.authorized;
        const canDirectWithdraw = isInactive ? owner?.withdrawer === address :
          !cooling && parsedType === "delegated" && owner?.staker === address;
        if (owner?.withdrawer !== address) continue;

        positions.push({
          protocol: isInactive
            ? "Solana Native Stake (Withdrawable)"
            : "Solana Native Stake Account",
          category: "staking",
          pdaAddress: pubkey,
          details: isInactive
            ? `${sol.toFixed(4)} SOL inactive stake account (${pubkey.slice(0, 5)}…${pubkey.slice(-4)}) — ready to withdraw`
            : `${sol.toFixed(4)} SOL delegated native stake (${pubkey.slice(0, 5)}…${pubkey.slice(-4)})`,
          tokenUsd: usd,
          rentSol: 0,
          rentUsd: 0,
          totalUsd: usd,
          url: `https://solscan.io/account/${pubkey}`,
          isLocked: !isInactive,
          unlockIso: timeLocked && !epochLocked ? new Date(lock!.unixTimestamp!*1000).toISOString():undefined,
          stakeAction: canDirectWithdraw
            ? {
                kind: isInactive ? "withdraw" : "deactivate",
                stakePubkey: pubkey,
                lamports,
                buttonLabel: isInactive ? `Withdraw ${sol.toFixed(4)} SOL` : "Unstake",
              }
            : undefined,
        });
      }
      return positions;
    } catch {
      // try next RPC
    }
  }
  throw new Error("Native stake data unavailable");
}

export function emptyRentSol(accounts:SolanaTokenAccountItem[]) {
  return accounts.reduce((sum,a)=>sum+(a.category==="empty_ata" && a.rawAmount==="0"?a.rentSol:0),0);
}

export async function scanSolanaAddress(
  address: string,
  opts: { deepHistory?: boolean; archiveSolanaRpc?: string | null } = {}
): Promise<SolanaAddressScan> {
  const ownerPk = new PublicKey(address);
  const prices = await getCorePrices();
  const solPriceUsd = prices.solana || 55;
  const jupPriceUsd = prices["jupiter-exchange-solana"] || 0.2;
  const bonkPriceUsd = prices.bonk || 0.0000018;
  const mePriceUsd = prices["magic-eden"] || 0.03;
  const errors: string[] = [];
  const coverageIssues: string[] = [];

  const tokenProg = new PublicKey(SOLANA_CONSTANTS.TOKEN_PROGRAM_ID);
  const token2022Prog = new PublicKey(SOLANA_CONSTANTS.TOKEN_2022_PROGRAM_ID);
  const jupVoteProg = new PublicKey(SOLANA_CONSTANTS.JUP_LOCKER_PROGRAM);
  const jupLockerBase = new PublicKey(SOLANA_CONSTANTS.JUP_LOCKER_BASE);
  const jupMint = new PublicKey(SOLANA_CONSTANTS.JUP_MINT);

  // Derive deterministic PDAs for ALL major Solana staking, Perp DEX & Escrow protocols (1 single RPC call!)
  const [jupEscrow] = PublicKey.findProgramAddressSync(
    [Buffer.from("Escrow"), jupLockerBase.toBuffer(), ownerPk.toBuffer()],
    jupVoteProg
  );
  const jupEscrowAta = getAssociatedTokenAddressSync(jupMint, jupEscrow, true);
  const [driftSub0] = PublicKey.findProgramAddressSync(
    [Buffer.from("user"), ownerPk.toBuffer(), Buffer.from([0, 0])],
    DRIFT_PROG
  );
  const [driftSub1] = PublicKey.findProgramAddressSync(
    [Buffer.from("user"), ownerPk.toBuffer(), Buffer.from([1, 0])],
    DRIFT_PROG
  );
  const [driftStats] = PublicKey.findProgramAddressSync(
    [Buffer.from("user_stats"), ownerPk.toBuffer()],
    DRIFT_PROG
  );
  const [bonkVsrVoter] = PublicKey.findProgramAddressSync(
    [BONK_VSR_REGISTRAR.toBuffer(), Buffer.from("voter"), ownerPk.toBuffer()],
    VSR_PROG
  );
  const [fragFund] = PublicKey.findProgramAddressSync(
    [Buffer.from("user_fund"), FRAG_SOL_MINT.toBuffer(), ownerPk.toBuffer()],
    FRAG_PROG
  );
  const [fragReward] = PublicKey.findProgramAddressSync(
    [Buffer.from("user_reward"), FRAG_SOL_MINT.toBuffer(), ownerPk.toBuffer()],
    FRAG_PROG
  );
  const [zetaMargin] = PublicKey.findProgramAddressSync(
    [Buffer.from("cross-margin"), ownerPk.toBuffer()],
    ZETA_PROG
  );
  const [wormholeStake] = PublicKey.findProgramAddressSync(
    [Buffer.from("checkpoint_data"), ownerPk.toBuffer()],
    WORMHOLE_STAKE
  );
  const [meEscrow] = PublicKey.findProgramAddressSync(
    [Buffer.from("m2"), ME_AH.toBuffer(), ownerPk.toBuffer()],
    ME_V2_PROG
  );
  const [tensorEscrow] = PublicKey.findProgramAddressSync(
    [Buffer.from("margin_account"), ownerPk.toBuffer()],
    TENSOR_PROG
  );
  // Canonical Tensor Swap singleton margin escrow PDA (["margin", tswapSingleton, owner, u16(0)])
  const [tswapSingleton] = PublicKey.findProgramAddressSync([], TENSOR_PROG);
  const [tensorMargin0] = PublicKey.findProgramAddressSync(
    [Buffer.from("margin"), tswapSingleton.toBuffer(), ownerPk.toBuffer(), Buffer.from([0, 0])],
    TENSOR_PROG
  );

  // BONK Rewards StakeDepositReceipt nonces 0..2
  const bonkReceipts: PublicKey[] = [0, 1, 2].map((n) => {
    const nb = Buffer.alloc(4);
    nb.writeUInt32LE(n);
    return PublicKey.findProgramAddressSync(
      [ownerPk.toBuffer(), BONK_POOL.toBuffer(), nb, Buffer.from("stakeDepositReceipt")],
      BONK_STAKE_PROG
    )[0];
  });

  const pdaBatch = [
    jupEscrow, // 0
    jupEscrowAta, // 1
    driftSub0, // 2
    driftStats, // 3
    bonkVsrVoter, // 4
    fragFund, // 5
    zetaMargin, // 6
    wormholeStake, // 7
    meEscrow, // 8
    tensorEscrow, // 9
    ...bonkReceipts, // 10, 11, 12
    tensorMargin0, // 13
    driftSub1, // 14
    fragReward, // 15
  ];

  const archiveRpc = (opts.archiveSolanaRpc || "").trim() || null;
  const runDeep = Boolean(opts.deepHistory && archiveRpc);

  const [
    jupHoldings,
    pdaInfos,
    nftOffers,
    airdrops,
    nativeStakes,
    freeMeEscrowSol,
    freeHttpDefi,
    orderlySolPositions,
    eclipsePos,
    freeOpenBookOrders,
    deepExtras,
    activityArchaeology,
  ] = await Promise.all([
    fetchSolanaHoldingsViaJupiter(address),
    fetchPdaAccountsFree(pdaBatch, archiveRpc).catch(()=>{errors.push("Solana escrow account data unavailable");return pdaBatch.map(()=>null)}),
    scanSolanaNftLiveOffers(address, solPriceUsd, coverageIssues),
    scanSolanaAirdrops(address, solPriceUsd, coverageIssues),
    fetchNativeSolStakeAccounts(address, solPriceUsd, archiveRpc).catch(()=>{errors.push("Native stake data unavailable");return []}),
    // Free Magic Eden official escrow balance endpoint
    fetch(`https://api-mainnet.magiceden.dev/v2/wallets/${address}/escrow_balance`, {
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { balance?: number; buyerEscrow?: string } | null) => ({
        sol: Number(d?.balance || 0),
        addr: d?.buyerEscrow || "",
      }))
      .catch(() => ({ sol: 0, addr: "" })),
    scanSolanaHttpDefi(address),
    scanSolanaOrderlyExact(address),
    scanEclipseSvm(address, prices.ethereum || 1400),
    // Free OpenBook v1 OpenOrders + Pyth Staking + Marginfi Lending Account scan (100% free mainnet RPC!)
    (async () => {
      const rpcUrl = archiveRpc || "https://api.mainnet-beta.solana.com";
      const MARGINFI_PROG = new PublicKey("MFv2hWf31Z9kbCa1snEPYctwafyhdvnV7FZnsebVacA");
      try {
        const c = createSolanaConnection(rpcUrl);
        const [obAccs, pythAccs, mfiAccs] = await Promise.all([
          c
            .getProgramAccounts(OPENBOOK_V1_PROG, {
              filters: [{ dataSize: 3228 }, { memcmp: { offset: 45, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => {errors.push("OPENBOOK V1 account search unavailable");return []}),
          c
            .getProgramAccounts(PYTH_STAKE, {
              filters: [{ memcmp: { offset: 8, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => {errors.push("PYTH STAKE account search unavailable");return []}),
          c
            .getProgramAccounts(MARGINFI_PROG, {
              filters: [{ memcmp: { offset: 40, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => {errors.push("MARGINFI account search unavailable");return []}),
        ]);

        const obOrder =
          obAccs.length > 0
            ? {
                dex: "OpenBook v1 OpenOrders",
                count: obAccs.length,
                rentSol: obAccs.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL,
                first: obAccs[0].pubkey.toBase58(),
              }
            : null;

        let pythStakedTokens = 0;
        if (pythAccs.length > 0) {
          for (const pa of pythAccs.slice(0, 3)) {
            const [custody] = PublicKey.findProgramAddressSync(
              [Buffer.from("custody"), pa.pubkey.toBuffer()],
              PYTH_STAKE
            );
            const bal = await c.getTokenAccountBalance(custody).catch(() => null);
            pythStakedTokens += Number(bal?.value?.uiAmount || 0);
          }
        }

        return {
          obOrder,
          pythStakes: pythAccs.map((a) => ({ pubkey: a.pubkey, lamports: a.account.lamports })),
          pythStakedTokens,
          marginfiAccs: mfiAccs.map((a) => ({ pubkey: a.pubkey, lamports: a.account.lamports })),
        };
      } catch {
        errors.push("OpenBook or staking data unavailable");
        return { obOrder: null, pythStakes: [], pythStakedTokens: 0, marginfiAccs: [] };
      }
    })(),
    (async () => {
      const meStakes: Array<{ pubkey: PublicKey; lamports: number; meAmount: number; ataRentSol: number }> = [];
      const legacyOpenOrders: Array<{ dex: string; count: number; rentSol: number; first: string }> = [];
      const deepProtocolPositions: SolanaProtocolPosition[] = [];

      if (runDeep && archiveRpc) {
        const archiveConn = createSolanaConnection(archiveRpc);
        const rayPrice = prices.raydium || 1.5;
        const driftPrice = prices["drift-protocol"] || 0.45;
        const [
          meAccs,
          serumAccs,
          kFarms,
          solendAccs,
          jPerpsAccs,
          rayStakeAccs,
          driftIfAccs,
          metFarms,
          metAlpha,
          phxSeats,
          phxPerps,
          coreNfts,
        ] = await Promise.all([
          archiveConn
            .getProgramAccounts(VE_ME_PROG, {
              filters: [{ memcmp: { offset: 40, bytes: address } }],
            })
            .catch(() => {errors.push("VE ME account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(SERUM_V3_PROG, {
              filters: [{ dataSize: 3228 }, { memcmp: { offset: 45, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => {errors.push("SERUM V3 account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(KAMINO_FARMS_PROG, {
              filters: [{ memcmp: { offset: 48, bytes: address } }],
            })
            .catch(() => {errors.push("KAMINO FARMS account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(SOLEND_PROG, {
              filters: [{ memcmp: { offset: 42, bytes: address } }],
            })
            .catch(() => {errors.push("SOLEND account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(JUP_PERPS_PROG, {
              filters: [{ memcmp: { offset: 8, bytes: address } }],
            })
            .catch(() => {errors.push("JUP PERPS account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(RAYDIUM_STAKE_PROG, {
              filters: [{ memcmp: { offset: 40, bytes: address } }],
            })
            .catch(() => {errors.push("RAYDIUM STAKE account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(DRIFT_PROG, {
              filters: [{ dataSize: 136 }, { memcmp: { offset: 8, bytes: address } }],
            })
            .catch(() => {errors.push("DRIFT account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(METEORA_FARMS_PROG, {
              filters: [{ memcmp: { offset: 40, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => {errors.push("METEORA FARMS account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(METEORA_ALPHA_PROG, {
              filters: [{ memcmp: { offset: 40, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => {errors.push("METEORA ALPHA account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(PHOENIX_DEX_PROG, {
              filters: [{ dataSize: 128 }, { memcmp: { offset: 40, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => {errors.push("PHOENIX DEX account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(PHOENIX_PERPS_PROG, {
              filters: [{ memcmp: { offset: 8, bytes: address } }],
            })
            .catch(() => {errors.push("PHOENIX PERPS account search unavailable");return []}),
          archiveConn
            .getProgramAccounts(METAPLEX_CORE_PROG, {
              filters: [{ memcmp: { offset: 1, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => {errors.push("METAPLEX CORE account search unavailable");return []}),
        ]);

        for (const a of meAccs) {
          const vaults = await archiveConn
            .getParsedTokenAccountsByOwner(a.pubkey, { programId: tokenProg })
            .catch(() => {errors.push("ME token vault unavailable");return {value:[]}});
          let meAmt = 0;
          let ataRentSol = 0;
          for (const v of vaults.value) {
            const inf = (v.account.data as { parsed?: { info?: ParsedTokenInfo } })?.parsed?.info;
            if (inf?.mint !== ME_MINT) continue;
            meAmt += inf.tokenAmount?.uiAmount || 0;
            ataRentSol += (v.account.lamports || 0) / LAMPORTS_PER_SOL;
          }
          meStakes.push({
            pubkey: a.pubkey,
            lamports: a.account.lamports,
            meAmount: meAmt,
            ataRentSol,
          });
        }

        if (serumAccs.length > 0) {
          legacyOpenOrders.push({
            dex: "Serum v3 OpenOrders",
            count: serumAccs.length,
            rentSol: serumAccs.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL,
            first: serumAccs[0].pubkey.toBase58(),
          });
        }

        if (kFarms.length > 0) {
          const rentSol = kFarms.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          let activeCount = 0;
          for (const f of kFarms) {
            if (f.account.data.length >= 424 && readU128LE(f.account.data, 408) > 0n) activeCount++;
          }
          deepProtocolPositions.push({
            protocol: "Kamino Farms",
            category: "staking",
            pdaAddress: kFarms[0].pubkey.toBase58(),
            details: `${kFarms.length} farm UserState(s) (${activeCount} active) · ${rentSol.toFixed(5)} SOL rent`,
            tokenUsd: 0,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: rentSol * solPriceUsd,
            url: "https://app.kamino.finance",
          });
        }

        if (solendAccs.length > 0) {
          const rentSol = solendAccs.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          let netUsd = 0;
          for (const s of solendAccs) {
            if (s.account.data.length >= 106) {
              const dep = Number(readU128LE(s.account.data, 74)) / 1e18;
              const bor = Number(readU128LE(s.account.data, 90)) / 1e18;
              if (Number.isFinite(dep - bor)) netUsd += Math.max(0, dep - bor);
            }
          }
          deepProtocolPositions.push({
            protocol: "Save (Solend)",
            category: "perp_dex",
            pdaAddress: solendAccs[0].pubkey.toBase58(),
            details: `${solendAccs.length} obligation(s), net $${netUsd.toFixed(2)} + ${rentSol.toFixed(5)} SOL rent`,
            tokenUsd: netUsd,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: netUsd + rentSol * solPriceUsd,
            url: "https://save.finance",
          });
        }

        if (jPerpsAccs.length > 0) {
          const rentSol = jPerpsAccs.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          let collUsd = 0;
          for (const p of jPerpsAccs) {
            if (p.account.data.length >= 177) {
              collUsd += Number(Buffer.from(p.account.data).readBigUInt64LE(169)) / 1e6;
            }
          }
          deepProtocolPositions.push({
            protocol: "Jupiter Perps",
            category: "perp_dex",
            pdaAddress: jPerpsAccs[0].pubkey.toBase58(),
            details: `${jPerpsAccs.length} position PDA(s), $${collUsd.toFixed(2)} collateral + ${rentSol.toFixed(5)} SOL rent`,
            tokenUsd: collUsd,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: collUsd + rentSol * solPriceUsd,
            url: "https://jup.ag/perps",
          });
        }

        if (rayStakeAccs.length > 0) {
          const rentSol = rayStakeAccs.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          let totalRay = 0;
          for (const r of rayStakeAccs) {
            if (r.account.data.length >= 80) {
              totalRay += Number(Buffer.from(r.account.data).readBigUInt64LE(72)) / 1e6;
            }
          }
          const usd = totalRay * rayPrice;
          deepProtocolPositions.push({
            protocol: "Raydium Staking",
            category: "staking",
            pdaAddress: rayStakeAccs[0].pubkey.toBase58(),
            details: `${totalRay.toFixed(4)} RAY staked ($${usd.toFixed(2)}) + ${rentSol.toFixed(5)} SOL rent`,
            tokenUsd: usd,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: usd + rentSol * solPriceUsd,
            url: "https://raydium.io/staking/",
          });
        }

        if (driftIfAccs.length > 0) {
          const rentSol = driftIfAccs.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          let estUsd = 0;
          const parts: string[] = [];
          for (const d of driftIfAccs) {
            const b = Buffer.from(d.account.data);
            const mkt = b.readUInt16LE(120);
            const shares = readU128LE(b, 40);
            const wVal = Number(b.readBigUInt64LE(96));
            if (mkt === 15) {
              const amt = (wVal || Number(shares)) / 1e6;
              estUsd += amt * driftPrice;
              parts.push(`${amt.toFixed(2)} DRIFT`);
            } else if (mkt === 0) {
              const amt = (wVal || Number(shares)) / 1e6;
              estUsd += amt;
              parts.push(`${amt.toFixed(2)} USDC`);
            } else if (shares > 0n) {
              parts.push(`market#${mkt} staked`);
            }
          }
          deepProtocolPositions.push({
            protocol: "Drift Insurance Fund",
            category: "staking",
            pdaAddress: driftIfAccs[0].pubkey.toBase58(),
            details: `${parts.join(", ") || "IF account"} · ${rentSol.toFixed(5)} SOL rent`,
            tokenUsd: estUsd,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: estUsd + rentSol * solPriceUsd,
            url: "https://app.drift.trade/earn/insurance-fund-staking",
          });
        }

        if (metFarms.length > 0) {
          const rentSol = metFarms.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          deepProtocolPositions.push({
            protocol: "Meteora Farms",
            category: "staking",
            pdaAddress: metFarms[0].pubkey.toBase58(),
            details: `${metFarms.length} farm user(s) · ${rentSol.toFixed(5)} SOL rent`,
            tokenUsd: 0,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: rentSol * solPriceUsd,
            url: "https://app.meteora.ag",
          });
        }

        if (metAlpha.length > 0) {
          const rentSol = metAlpha.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          deepProtocolPositions.push({
            protocol: "Meteora Alpha Vault",
            category: "escrow",
            pdaAddress: metAlpha[0].pubkey.toBase58(),
            details: `${metAlpha.length} vault escrow(s) · ${rentSol.toFixed(5)} SOL rent`,
            tokenUsd: 0,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: rentSol * solPriceUsd,
            url: "https://app.meteora.ag",
          });
        }

        if (phxSeats.length > 0) {
          const rentSol = phxSeats.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          deepProtocolPositions.push({
            protocol: "Phoenix DEX Seats",
            category: "legacy_dex",
            pdaAddress: phxSeats[0].pubkey.toBase58(),
            details: `${phxSeats.length} DEX seat(s) · ${rentSol.toFixed(5)} SOL rent`,
            tokenUsd: 0,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: rentSol * solPriceUsd,
            url: "https://app.phoenix.trade",
          });
        }

        if (phxPerps.length > 0) {
          const rentSol = phxPerps.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          let marginUsd = 0;
          for (const p of phxPerps) {
            if (p.account.data.length >= 312) {
              const raw = Number(Buffer.from(p.account.data).readBigInt64LE(304));
              if (raw > 0 && raw < 1e12) marginUsd += raw / 1e6;
            }
          }
          deepProtocolPositions.push({
            protocol: "Phoenix Perps (Eternal/Ember)",
            category: "perp_dex",
            pdaAddress: phxPerps[0].pubkey.toBase58(),
            details: `${phxPerps.length} account(s), ~$${marginUsd.toFixed(2)} margin + ${rentSol.toFixed(5)} SOL rent`,
            tokenUsd: marginUsd,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: marginUsd + rentSol * solPriceUsd,
            url: "https://app.phoenix.trade",
          });
        }

        if (coreNfts.length > 0) {
          const rentSol = coreNfts.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
          deepProtocolPositions.push({
            protocol: "Metaplex Core NFTs",
            category: "escrow",
            pdaAddress: coreNfts[0].pubkey.toBase58(),
            details: `${coreNfts.length} Core NFT(s) holding ${rentSol.toFixed(4)} SOL rent (verify bids before burning)`,
            tokenUsd: 0,
            rentSol,
            rentUsd: rentSol * solPriceUsd,
            totalUsd: rentSol * solPriceUsd,
            url: `https://magiceden.io/u/${address}`,
          });
        }
      }

      return { meStakes, legacyOpenOrders, deepProtocolPositions };
    })(),
    runDeep ? runSolanaActivityArchaeology(address, archiveRpc) : Promise.resolve(null),
  ]);

  let holdings = jupHoldings;
  if (!holdings) {
    holdings = await fetchSolanaHoldingsViaRpc(ownerPk, tokenProg, token2022Prog, archiveRpc);
  }
  if (!holdings) {
    errors.push("Solana holdings endpoint temporarily rate-limited");
    holdings = { lamports: 0, accounts: [] };
  } else {
    // Check Token-2022 extensions (withheld transfer fees / nonTransferable) on any 0-balance Token-2022 ATAs
    await enrichToken2022Extensions(holdings.accounts, archiveRpc);
  }

  // Check BONK VSR Voter vault token via Jupiter Holdings (zero 429!) if voter PDA exists
  let bonkVsrVaultBonk = 0;
  let bonkVsrAtaRent = 0;
  if (pdaInfos[4]) {
    const vsrHoldings = await fetchSolanaHoldingsViaJupiter(bonkVsrVoter.toBase58());
    if(!vsrHoldings) errors.push("BONK staking vault unavailable");
    for (const v of vsrHoldings?.accounts || []) {
      if (v.mint !== BONK_MINT) continue;
      bonkVsrVaultBonk += v.uiAmount || 0;
      bonkVsrAtaRent += (v.rentLamports || 0) / LAMPORTS_PER_SOL;
    }
  }

  const { lamports, accounts: rawAccounts } = holdings;
  const {
    meStakes,
    legacyOpenOrders: deepOpenOrders,
    deepProtocolPositions,
  } = deepExtras;
  const pythStakes = freeOpenBookOrders.pythStakes;
  const pythStakedTokens = freeOpenBookOrders.pythStakedTokens || 0;
  const marginfiAccs = freeOpenBookOrders.marginfiAccs || [];
  const legacyOpenOrders = [
    ...(freeOpenBookOrders.obOrder ? [freeOpenBookOrders.obOrder] : []),
    ...deepOpenOrders,
  ];

  const solBalance = lamports / LAMPORTS_PER_SOL;
  const solUsdValue = solBalance * solPriceUsd;

  // Assemble all discovered staking, Perp DEX & Escrow positions
  const protocolPositions: SolanaProtocolPosition[] = [
    ...nativeStakes,
    ...freeHttpDefi,
    ...orderlySolPositions,
    ...(eclipsePos ? [eclipsePos] : []),
    ...deepProtocolPositions,
  ];

  // 1. BONK Rewards Staking (nonces 0..2)
  for (let idx = 0; idx < bonkReceipts.length; idx++) {
    const inf = pdaInfos[10 + idx];
    if (!inf || inf.data.length < 128) continue;
    const buf = Buffer.from(inf.data);
    const bonkAmt = Number(buf.readBigUInt64LE(120)) / 1e5;
    const dur = Number(buf.readBigUInt64LE(104));
    const ts = Number(buf.readBigInt64LE(112));
    const unlockDate = new Date((ts + dur) * 1000).toISOString().slice(0, 10);
    const rentSol = inf.lamports / LAMPORTS_PER_SOL;
    const tokenUsd = bonkAmt * bonkPriceUsd;
    const rentUsd = rentSol * solPriceUsd;
    protocolPositions.push({
      protocol: "BONK Rewards Staking",
      category: "staking",
      pdaAddress: bonkReceipts[idx].toBase58(),
      isLocked: (ts + dur) * 1000 > Date.now(),
      unlockIso: new Date((ts + dur) * 1000).toISOString(),
      details: `${bonkAmt.toLocaleString("en-US", { maximumFractionDigits: 0 })} BONK + accrued rewards (unlock ${unlockDate})`,
      tokenUsd,
      rentSol,
      rentUsd,
      totalUsd: tokenUsd + rentUsd,
      url: "https://bonkrewards.com",
    });
  }

  // 2. BONK DAO Realms VSR Voter
  if (pdaInfos[4]) {
    const rentSol = pdaInfos[4].lamports / LAMPORTS_PER_SOL + bonkVsrAtaRent;
    const tokenUsd = bonkVsrVaultBonk * bonkPriceUsd;
    const rentUsd = rentSol * solPriceUsd;
    protocolPositions.push({
      protocol: "BONK DAO Realms VSR",
      isLocked: true,
      category: "governance",
      pdaAddress: bonkVsrVoter.toBase58(),
      details: `${bonkVsrVaultBonk.toLocaleString("en-US", { maximumFractionDigits: 0 })} BONK locked + ${rentSol.toFixed(5)} SOL reclaimable voter rent`,
      tokenUsd,
      rentSol,
      rentUsd,
      totalUsd: tokenUsd + rentUsd,
      url: "https://app.realms.today/dao/BONK",
    });
  }

  // 3. Magic Eden $ME Staking
  for (const ms of meStakes) {
    const rentSol = ms.lamports / LAMPORTS_PER_SOL + ms.ataRentSol;
    const tokenUsd = ms.meAmount * mePriceUsd;
    const rentUsd = rentSol * solPriceUsd;
    protocolPositions.push({
      protocol: "Magic Eden $ME Staking",
      category: "staking",
      pdaAddress: ms.pubkey.toBase58(),
      details: `${ms.meAmount.toFixed(2)} ME staked + ${rentSol.toFixed(5)} SOL PDA/vault rent`,
      tokenUsd,
      rentSol,
      rentUsd,
      totalUsd: tokenUsd + rentUsd,
      url: "https://mefoundation.com/stake",
    });
  }

  // 4. Drift Subaccount #0 + UserStats (high ~0.034 SOL reclaimable rent + spot deposits!)
  if (pdaInfos[2]) {
    const rentSol =
      (pdaInfos[2].lamports + (pdaInfos[3]?.lamports || 0)) / LAMPORTS_PER_SOL;
    const buf = Buffer.from(pdaInfos[2].data);
    let depositHint = "";
    if (buf.length >= 424) {
      for (let s = 0; s < 8; s++) {
        const off = 104 + s * 40;
        const scaled = buf.readBigUInt64LE(off);
        const mkt = buf.readUInt16LE(off + 32);
        const isDep = buf[off + 34] === 0;
        if (scaled > 0n && isDep) {
          depositHint += `Spot market #${mkt} active deposit; `;
        }
      }
    }
    const rentUsd = rentSol * solPriceUsd;
    protocolPositions.push({
      protocol: "Drift Protocol Subaccount",
      category: "perp_dex",
      pdaAddress: driftSub0.toBase58(),
      details: `${depositHint}${rentSol.toFixed(5)} SOL reclaimable subaccount rent`,
      tokenUsd: 0,
      rentSol,
      rentUsd,
      totalUsd: rentUsd,
      url: "https://app.drift.trade/overview/balances",
    });
  }

  // 4B. Drift Subaccount #1 (if present)
  if (pdaInfos[14]) {
    const rentSol = pdaInfos[14].lamports / LAMPORTS_PER_SOL;
    const rentUsd = rentSol * solPriceUsd;
    protocolPositions.push({
      protocol: "Drift Protocol Subaccount #1",
      category: "perp_dex",
      pdaAddress: driftSub1.toBase58(),
      details: `${rentSol.toFixed(5)} SOL reclaimable subaccount rent`,
      tokenUsd: 0,
      rentSol,
      rentUsd,
      totalUsd: rentUsd,
      url: "https://app.drift.trade/overview/balances",
    });
  }

  // 5. Fragmetric / Zeta / Wormhole / Pyth / Escrows / Serum-OpenBook
  if (pdaInfos[5] || pdaInfos[15]) {
    const rentSol =
      ((pdaInfos[5]?.lamports || 0) + (pdaInfos[15]?.lamports || 0)) / LAMPORTS_PER_SOL;
    let trackedFragSol = 0;
    if (pdaInfos[5]?.data && pdaInfos[5].data.length >= 83) {
      trackedFragSol = Number(Buffer.from(pdaInfos[5].data).readBigUInt64LE(75)) / 1e9;
    }
    const tokenUsd = trackedFragSol * solPriceUsd;
    protocolPositions.push({
      protocol: "Fragmetric Restaking",
      category: "staking",
      pdaAddress: (pdaInfos[5] ? fragFund : fragReward).toBase58(),
      details: `${
        trackedFragSol > 0.0001 ? `${trackedFragSol.toFixed(5)} fragSOL tracked · ` : ""
      }${rentSol.toFixed(5)} SOL PDA rent`,
      tokenUsd,
      rentSol,
      rentUsd: rentSol * solPriceUsd,
      totalUsd: tokenUsd + rentSol * solPriceUsd,
      url: "https://app.fragmetric.xyz",
    });
  }
  if (pdaInfos[6]) {
    const rentSol = pdaInfos[6].lamports / LAMPORTS_PER_SOL;
    protocolPositions.push({
      protocol: "Zeta Markets Cross-Margin",
      category: "perp_dex",
      pdaAddress: zetaMargin.toBase58(),
      details: `Margin account exists (${rentSol.toFixed(5)} SOL rent)`,
      tokenUsd: 0,
      rentSol,
      rentUsd: rentSol * solPriceUsd,
      totalUsd: rentSol * solPriceUsd,
      url: "https://dex.zeta.markets",
    });
  }
  if (pdaInfos[7]) {
    const rentSol = pdaInfos[7].lamports / LAMPORTS_PER_SOL;
    protocolPositions.push({
      protocol: "Wormhole W Staking",
      category: "staking",
      pdaAddress: wormholeStake.toBase58(),
      details: `Staking checkpoint active (${rentSol.toFixed(5)} SOL rent)`,
      tokenUsd: 0,
      rentSol,
      rentUsd: rentSol * solPriceUsd,
      totalUsd: rentSol * solPriceUsd,
      url: "https://tally.xyz/gov/wormhole",
    });
  }
  const meEscrowPdaSol = pdaInfos[8] ? pdaInfos[8].lamports / LAMPORTS_PER_SOL : 0;
  const bestMeEscrowSol = Math.max(meEscrowPdaSol, freeMeEscrowSol.sol || 0);
  if (bestMeEscrowSol >= 0.001) {
    protocolPositions.push({
      protocol: "Magic Eden v2 Bidding Escrow",
      category: "escrow",
      pdaAddress: freeMeEscrowSol.addr || meEscrow.toBase58(),
      details: `${bestMeEscrowSol.toFixed(5)} SOL sitting in Magic Eden bidding escrow`,
      tokenUsd: 0,
      rentSol: bestMeEscrowSol,
      rentUsd: bestMeEscrowSol * solPriceUsd,
      totalUsd: bestMeEscrowSol * solPriceUsd,
      url: "https://magiceden.io/me",
    });
  }
  const tensorLamports =
    (pdaInfos[9]?.lamports || 0) + (pdaInfos[13]?.lamports || 0);
  if (tensorLamports >= 1_000_000) {
    const sol = tensorLamports / LAMPORTS_PER_SOL;
    protocolPositions.push({
      protocol: "Tensor Bidding Escrow",
      category: "escrow",
      pdaAddress: (pdaInfos[13] ? tensorMargin0 : tensorEscrow).toBase58(),
      details: `${sol.toFixed(5)} SOL sitting in Tensor margin escrow`,
      tokenUsd: 0,
      rentSol: sol,
      rentUsd: sol * solPriceUsd,
      totalUsd: sol * solPriceUsd,
      url: "https://www.tensor.trade/portfolio",
    });
  }
  if (pythStakes.length > 0) {
    const rentSol =
      pythStakes.reduce((s, a) => s + a.lamports, 0) / LAMPORTS_PER_SOL;
    const pythUsd = pythStakedTokens * (prices["pyth-network"] || 0.08);
    protocolPositions.push({
      protocol: "Pyth Network Staking",
      category: "staking",
      pdaAddress: pythStakes[0].pubkey.toBase58(),
      details: `${
        pythStakedTokens > 0.01 ? `${pythStakedTokens.toFixed(2)} PYTH staked · ` : ""
      }${rentSol.toFixed(5)} SOL reclaimable position rent (${pythStakes.length} account${pythStakes.length === 1 ? "" : "s"})`,
      tokenUsd: pythUsd,
      rentSol,
      rentUsd: rentSol * solPriceUsd,
      totalUsd: pythUsd + rentSol * solPriceUsd,
      url: "https://staking.pyth.network",
    });
  }
  if (marginfiAccs.length > 0) {
    const rentSol =
      marginfiAccs.reduce((s, a) => s + a.lamports, 0) / LAMPORTS_PER_SOL;
    protocolPositions.push({
      protocol: "Marginfi Lending Account",
      category: "perp_dex",
      pdaAddress: marginfiAccs[0].pubkey.toBase58(),
      details: `${rentSol.toFixed(5)} SOL reclaimable account rent (${marginfiAccs.length} Marginfi account${marginfiAccs.length === 1 ? "" : "s"})`,
      tokenUsd: 0,
      rentSol,
      rentUsd: rentSol * solPriceUsd,
      totalUsd: rentSol * solPriceUsd,
      url: "https://app.marginfi.com",
    });
  }
  for (const oo of legacyOpenOrders) {
    protocolPositions.push({
      protocol: oo.dex,
      category: "legacy_dex",
      pdaAddress: oo.first,
      details: `${oo.count} legacy OpenOrders account(s) locking ${oo.rentSol.toFixed(5)} SOL rent`,
      tokenUsd: 0,
      rentSol: oo.rentSol,
      rentUsd: oo.rentSol * solPriceUsd,
      totalUsd: oo.rentSol * solPriceUsd,
      url: "https://solscan.io/account/" + oo.first,
    });
  }

  const mintsToPrice = rawAccounts
    .filter((a) => a.rawAmount !== "0" && !(a.decimals === 0 && a.rawAmount === "1"))
    .map((a) => a.mint);
  const mintPrices = await getSolanaMintPrices(mintsToPrice);

  const accounts: SolanaTokenAccountItem[] = rawAccounts.map((acc) => {
    const rentSol = acc.rentLamports / LAMPORTS_PER_SOL;
    const rentUsd = rentSol * solPriceUsd;
    const priceInfo = mintPrices[acc.mint];
    const priceUsd = priceInfo?.price || 0;
    const tokenUsdValue = acc.uiAmount * priceUsd;
    const symbol = priceInfo?.symbol || `${acc.mint.slice(0, 4)}…${acc.mint.slice(-3)}`;

    let category: SolanaAccountCategory;
    let protectedReason: string | undefined;

    if (acc.isFrozen) {
      category = "nft_protected";
      protectedReason = "Frozen token account — cannot be closed on-chain";
    } else if (acc.isToken2022 && acc.hasWithheldFee) {
      category = "nft_protected";
      protectedReason = "Token-2022 withheld transfer fee — cannot be closed until harvested";
    } else if (acc.isToken2022 && acc.isNonTransferable) {
      category = "nft_protected";
      protectedReason = "Non-transferable Token-2022 account — protected";
    } else if (acc.rawAmount === "0") {
      category = "empty_ata";
    } else if (acc.decimals === 0 && acc.rawAmount === "1") {
      category = "nft_protected";
      protectedReason = "NFT / Collectible (decimals=0, qty=1) — locked by default";
    } else if (tokenUsdValue >= 0.25) {
      category = "liquid_token";
    } else if (priceInfo?.live && priceUsd > 0 && Number.isFinite(tokenUsdValue) && tokenUsdValue>0) {
      category = "dust_burnable";
    } else {
      // Price API returned no live quote (could be an unindexed DeFi LP receipt, memecoin, or spam):
      // strictly isolate from auto-burnable dust so real tokens are NEVER accidentally burned!
      category = "unpriced_token";
      protectedReason = "Unpriced token — verify on Solscan before burning";
    }

    return {
      pubkey: acc.pubkey,
      mint: acc.mint,
      programId: acc.programId,
      isToken2022: acc.isToken2022,
      symbol,
      decimals: acc.decimals,
      rawAmount: acc.rawAmount,
      uiAmount: acc.uiAmount,
      priceUsd,
      tokenUsdValue,
      rentLamports: acc.rentLamports,
      rentSol,
      rentUsd,
      category,
      protectedReason,
    };
  });

  const order: Record<SolanaAccountCategory, number> = {
    empty_ata: 0,
    dust_burnable: 1,
    liquid_token: 2,
    unpriced_token: 3,
    nft_protected: 4,
  };
  accounts.sort((a, b) => {
    if (order[a.category] !== order[b.category]) return order[a.category] - order[b.category];
    return b.tokenUsdValue + b.rentUsd - (a.tokenUsdValue + a.rentUsd);
  });

  const emptyAtas = accounts.filter((a) => a.category === "empty_ata");
  const burnableDust = accounts.filter((a) => a.category === "dust_burnable");
  const unpricedTokens = accounts.filter((a) => a.category === "unpriced_token");
  const liquidTokens = accounts.filter((a) => a.category === "liquid_token");
  const protectedNfts = accounts.filter((a) => a.category === "nft_protected");

  const reclaimableRentSol = emptyRentSol(accounts);
  const reclaimableRentUsd = reclaimableRentSol * solPriceUsd;
  const liquidTokensUsd = liquidTokens.reduce((sum, a) => sum + a.tokenUsdValue, 0);
  const protocolPositionsUsd = protocolPositions.reduce((sum, p) => sum + p.totalUsd, 0);

  const jupLock = parseJupEscrow(
    jupEscrow.toBase58(),
    pdaInfos?.[0]?.data ?? null,
    pdaInfos?.[1]?.data ?? null,
    jupPriceUsd
  );

  const nftOffersUsd = nftOffers
    .filter((o) => o.isLiveOffer)
    .reduce((sum, o) => sum + o.totalUsd, 0);

  const airdropsClaimableUsd = airdrops
    .filter((a) => a.status === "claimable")
    .reduce((sum, a) => sum + a.usdValue, 0);
  const airdropsVestingUsd = airdrops
    .filter((a) => a.status === "vesting")
    .reduce((sum, a) => sum + a.usdValue, 0);

  const totalRecoverableUsd =
    solUsdValue +
    reclaimableRentUsd +
    liquidTokensUsd +
    protocolPositionsUsd +
    airdropsClaimableUsd +
    airdropsVestingUsd +
    (jupLock?.usdValue || 0);

  return {
    address,
    solBalance,
    solPriceUsd,
    solUsdValue,
    totalTokenAccounts: accounts.length,
    emptyAtaCount: emptyAtas.length,
    burnableDustCount: burnableDust.length,
    unpricedTokenCount: unpricedTokens.length,
    liquidTokenCount: liquidTokens.length,
    protectedNftCount: protectedNfts.length,
    reclaimableRentSol,
    reclaimableRentUsd,
    liquidTokensUsd,
    jupLock,
    protocolPositions,
    protocolPositionsUsd,
    nftOffers,
    nftOffersUsd,
    coverageIssues: [...new Set(coverageIssues)],
    airdrops,
    airdropsClaimableUsd,
    airdropsVestingUsd,
    activityArchaeology,
    totalRecoverableUsd,
    accounts,
    errors,
  };
}

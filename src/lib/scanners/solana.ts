import { Connection, LAMPORTS_PER_SOL, PublicKey, StakeProgram } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { SOLANA_CONSTANTS, resolvePublicSolanaRpcs } from "@/config/chains";
import { getCorePrices, getSolanaMintPrices } from "@/lib/prices";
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

interface ParsedTokenInfo {
  mint: string;
  state?: string;
  tokenAmount: {
    amount: string;
    decimals: number;
    uiAmount: number | null;
  };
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
      const conn = new Connection(url, {
        commitment: "confirmed",
        disableRetryOnRateLimit: true,
      });
      const infos = await conn.getMultipleAccountsInfo(pdaBatch);
      return infos.map((inf) => (inf ? { data: inf.data, lamports: inf.lamports } : null));
    } catch {
      // try next endpoint
    }
  }
  return pdaBatch.map(() => null);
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
        const conn = new Connection(url, {
          commitment: "confirmed",
          disableRetryOnRateLimit: true,
        });
        const [lamports, splRes, t22Res] = await Promise.all([
          conn.getBalance(ownerPk),
          conn.getParsedTokenAccountsByOwner(ownerPk, { programId: tokenProg }),
          conn
            .getParsedTokenAccountsByOwner(ownerPk, { programId: token2022Prog })
            .catch(() => ({ value: [] })),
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
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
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

      const positions: SolanaProtocolPosition[] = [];
      for (const acc of json.result) {
        const pubkey = acc.pubkey;
        const lamports = Number(acc.account?.lamports || 0);
        if (!pubkey || lamports < 1_000_000) continue; // ignore dust < 0.001 SOL
        const sol = lamports / LAMPORTS_PER_SOL;
        const usd = sol * solPriceUsd;
        const parsed = acc.account?.data?.parsed;
        const parsedType = parsed?.type || "initialized";
        const deactEpoch = parsed?.info?.stake?.delegation?.deactivationEpoch;
        const isInactive =
          parsedType === "initialized" ||
          (Boolean(deactEpoch) && deactEpoch !== "18446744073709551615");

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
          stakeAction: {
            kind: isInactive ? "withdraw" : "deactivate",
            stakePubkey: pubkey,
            lamports,
            buttonLabel: isInactive ? `Withdraw ${sol.toFixed(4)} SOL` : "Unstake",
          },
        });
      }
      return positions;
    } catch {
      // try next RPC
    }
  }
  return [];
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
    freeOpenBookOrders,
    deepExtras,
    activityArchaeology,
  ] = await Promise.all([
    fetchSolanaHoldingsViaJupiter(address),
    fetchPdaAccountsFree(pdaBatch, archiveRpc),
    scanSolanaNftLiveOffers(address, solPriceUsd),
    scanSolanaAirdrops(address, solPriceUsd),
    fetchNativeSolStakeAccounts(address, solPriceUsd, archiveRpc),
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
    // Free OpenBook v1 OpenOrders + Pyth Staking + Marginfi Lending Account scan (100% free mainnet RPC!)
    (async () => {
      const rpcUrl = archiveRpc || "https://api.mainnet-beta.solana.com";
      const MARGINFI_PROG = new PublicKey("MFv2hWf31Z9kbCa1snEPYctwafyhdvnV7FZnsebVacA");
      try {
        const c = new Connection(rpcUrl, { commitment: "confirmed", disableRetryOnRateLimit: true });
        const [obAccs, pythAccs, mfiAccs] = await Promise.all([
          c
            .getProgramAccounts(OPENBOOK_V1_PROG, {
              filters: [{ dataSize: 3228 }, { memcmp: { offset: 45, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => []),
          c
            .getProgramAccounts(PYTH_STAKE, {
              filters: [{ memcmp: { offset: 8, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => []),
          c
            .getProgramAccounts(MARGINFI_PROG, {
              filters: [{ memcmp: { offset: 40, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => []),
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
        return { obOrder: null, pythStakes: [], pythStakedTokens: 0, marginfiAccs: [] };
      }
    })(),
    (async () => {
      const meStakes: Array<{ pubkey: PublicKey; lamports: number; meAmount: number; ataRentSol: number }> = [];
      let pythStakes: Array<{ pubkey: PublicKey; lamports: number }> = [];
      const legacyOpenOrders: Array<{ dex: string; count: number; rentSol: number; first: string }> = [];

      if (runDeep && archiveRpc) {
        const archiveConn = new Connection(archiveRpc, {
          commitment: "confirmed",
          disableRetryOnRateLimit: true,
        });
        const [meAccs, pythAccs, serumAccs] = await Promise.all([
          archiveConn
            .getProgramAccounts(VE_ME_PROG, {
              filters: [{ memcmp: { offset: 40, bytes: address } }],
            })
            .catch(() => []),
          archiveConn
            .getProgramAccounts(PYTH_STAKE, {
              filters: [{ memcmp: { offset: 8, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => []),
          archiveConn
            .getProgramAccounts(SERUM_V3_PROG, {
              filters: [{ dataSize: 3228 }, { memcmp: { offset: 45, bytes: address } }],
              dataSlice: { offset: 0, length: 0 },
            })
            .catch(() => []),
        ]);

        for (const a of meAccs) {
          const vaults = await archiveConn
            .getParsedTokenAccountsByOwner(a.pubkey, { programId: tokenProg })
            .catch(() => ({ value: [] }));
          let meAmt = 0;
          let ataRentSol = 0;
          for (const v of vaults.value) {
            const inf = (v.account.data as { parsed?: { info?: ParsedTokenInfo } })?.parsed?.info;
            meAmt += inf?.tokenAmount?.uiAmount || 0;
            ataRentSol += (v.account.lamports || 0) / LAMPORTS_PER_SOL;
          }
          meStakes.push({
            pubkey: a.pubkey,
            lamports: a.account.lamports,
            meAmount: meAmt,
            ataRentSol,
          });
        }

        pythStakes = pythAccs.map((a) => ({ pubkey: a.pubkey, lamports: a.account.lamports }));
        if (serumAccs.length > 0) {
          legacyOpenOrders.push({
            dex: "Serum v3 OpenOrders",
            count: serumAccs.length,
            rentSol: serumAccs.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL,
            first: serumAccs[0].pubkey.toBase58(),
          });
        }
      }

      return { meStakes, pythStakes, legacyOpenOrders };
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
  }

  // Check BONK VSR Voter vault token via Jupiter Holdings (zero 429!) if voter PDA exists
  let bonkVsrVaultBonk = 0;
  let bonkVsrAtaRent = 0;
  if (pdaInfos[4]) {
    const vsrHoldings = await fetchSolanaHoldingsViaJupiter(bonkVsrVoter.toBase58());
    for (const v of vsrHoldings?.accounts || []) {
      bonkVsrVaultBonk += v.uiAmount || 0;
      bonkVsrAtaRent += (v.rentLamports || 0) / LAMPORTS_PER_SOL;
    }
  }

  const { lamports, accounts: rawAccounts } = holdings;
  const { meStakes, pythStakes: deepPythStakes, legacyOpenOrders: deepOpenOrders } = deepExtras;
  const pythStakes =
    freeOpenBookOrders.pythStakes.length > 0 ? freeOpenBookOrders.pythStakes : deepPythStakes;
  const pythStakedTokens = freeOpenBookOrders.pythStakedTokens || 0;
  const marginfiAccs = freeOpenBookOrders.marginfiAccs || [];
  const legacyOpenOrders = [
    ...(freeOpenBookOrders.obOrder ? [freeOpenBookOrders.obOrder] : []),
    ...deepOpenOrders,
  ];

  const solBalance = lamports / LAMPORTS_PER_SOL;
  const solUsdValue = solBalance * solPriceUsd;

  // Assemble all discovered staking, Perp DEX & Escrow positions
  const protocolPositions: SolanaProtocolPosition[] = [...nativeStakes];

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
      details: `${bonkAmt.toLocaleString("en-US", { maximumFractionDigits: 0 })} BONK + accrued rewards (unlock ${unlockDate}, penalty-free withdraw live)`,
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

  // 5. Fragmetric / Zeta / Wormhole / Pyth / Escrows / Serum-OpenBook
  if (pdaInfos[5]) {
    const rentSol = pdaInfos[5].lamports / LAMPORTS_PER_SOL;
    protocolPositions.push({
      protocol: "Fragmetric Restaking",
      category: "staking",
      pdaAddress: fragFund.toBase58(),
      details: `Active Fragmetric fund PDA (${rentSol.toFixed(5)} SOL rent)`,
      tokenUsd: 0,
      rentSol,
      rentUsd: rentSol * solPriceUsd,
      totalUsd: rentSol * solPriceUsd,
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
    } else if (acc.rawAmount === "0") {
      category = "empty_ata";
    } else if (acc.decimals === 0 && acc.rawAmount === "1") {
      category = "nft_protected";
      protectedReason = "NFT / Collectible (decimals=0, qty=1) — locked by default";
    } else if (tokenUsdValue >= 0.25) {
      category = "liquid_token";
    } else {
      category = "dust_burnable";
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
    nft_protected: 3,
  };
  accounts.sort((a, b) => {
    if (order[a.category] !== order[b.category]) return order[a.category] - order[b.category];
    return b.tokenUsdValue + b.rentUsd - (a.tokenUsdValue + a.rentUsd);
  });

  const emptyAtas = accounts.filter((a) => a.category === "empty_ata");
  const burnableDust = accounts.filter((a) => a.category === "dust_burnable");
  const liquidTokens = accounts.filter((a) => a.category === "liquid_token");
  const protectedNfts = accounts.filter((a) => a.category === "nft_protected");

  const reclaimableRentSol = [...emptyAtas, ...burnableDust].reduce(
    (sum, a) => sum + a.rentSol,
    0
  );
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
    nftOffersUsd +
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
    airdrops,
    airdropsClaimableUsd,
    airdropsVestingUsd,
    activityArchaeology,
    totalRecoverableUsd,
    accounts,
    errors,
  };
}

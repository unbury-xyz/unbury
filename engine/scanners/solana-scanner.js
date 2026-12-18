import { Connection, PublicKey, StakeProgram, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { createPublicClient, http, keccak256, encodeAbiParameters, toHex } from 'viem';
import { getSymbolPrice, lookupContractPrices } from '../utils/prices.js';

const ORDERLY_L2_RPC = 'https://rpc.orderly.network';
const ORDERLY_LEDGER = '0x6F7a338F2aA472838dEFD3283eB360d4Dff5D203';
const ORDERLY_USDC_HASH = '0xd6aca1be9729c13d677335161321649cccae6a591554772516700f986f942eaa';
const ORDERLY_BATCH_BAL_ABI = [{
  name: 'batchGetUserBalance',
  type: 'function',
  stateMutability: 'view',
  inputs: [{ name: 'accountIds', type: 'bytes32[]' }],
  outputs: [{
    name: 'userBalances',
    type: 'tuple[]',
    components: [
      { name: 'accountId', type: 'bytes32' },
      { name: 'brokerHash', type: 'bytes32' },
      { name: 'userAddress', type: 'address' },
      {
        name: 'tokenBalances',
        type: 'tuple[]',
        components: [
          { name: 'tokenHash', type: 'bytes32' },
          { name: 'balance', type: 'int128' },
          { name: 'frozenBalance', type: 'int128' },
        ],
      },
    ],
  }],
}];
const TOP_SOLANA_ORDERLY_BROKERS = [
  'raydium', 'woofi_pro', 'orderly', 'logx', 'sharpe_ai', 'what_exchange', 'aden', 'vooi',
  'emdx', 'kodiak', 'quick_perps', 'rage_trade', 'bitoro', 'kiloex', 'satori', 'btse_dex',
  'bookx', 'citrex', 'dextoro', 'eisen', 'empyreal', 'filament', 'funl', 'ibx', 'jojo',
];
let cachedOrderlyBrokers = null;

/**
 * Check Orderly Network on-chain USDC balance across Solana perp brokers (Raydium Perps, WOOFi Pro, etc.)
 * directly from Orderly L2 Ledger contract — 0 API keys, exact live 6-decimal USDC balance!
 */
export async function scanSolanaOrderlyBalances(address, { allBrokers = false } = {}) {
  try {
    const solBytes32 = toHex(new PublicKey(address).toBytes());
    let brokers = TOP_SOLANA_ORDERLY_BROKERS;
    if (allBrokers) {
      if (!cachedOrderlyBrokers) {
        const res = await fetch('https://api-evm.orderly.org/v1/public/broker/name', { signal: AbortSignal.timeout(7000) });
        if (res.ok) {
          const j = await res.json();
          cachedOrderlyBrokers = (j?.data?.rows || []).map((r) => r.broker_id).filter(Boolean);
        }
      }
      if (cachedOrderlyBrokers?.length) brokers = cachedOrderlyBrokers;
    }
    const client = createPublicClient({ transport: http(ORDERLY_L2_RPC, { timeout: 8000, retryCount: 0 }) });
    const hits = [];
    for (let i = 0; i < brokers.length; i += 60) {
      const chunk = brokers.slice(i, i + 60);
      const ids = chunk.map((b) => keccak256(encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }],
        [solBytes32, keccak256(toHex(b))]
      )));
      const rows = await client.readContract({
        address: ORDERLY_LEDGER,
        abi: ORDERLY_BATCH_BAL_ABI,
        functionName: 'batchGetUserBalance',
        args: [ids],
      }).catch(() => []);
      for (let j = 0; j < rows.length; j++) {
        for (const tb of rows[j]?.tokenBalances || []) {
          const bal = BigInt(tb.balance || 0);
          const frz = BigInt(tb.frozenBalance || 0);
          if (bal === 0n && frz === 0n) continue;
          const isUsdc = String(tb.tokenHash || '').toLowerCase() === ORDERLY_USDC_HASH;
          const usd = isUsdc ? Number(bal + frz) / 1e6 : 0;
          hits.push({
            broker: chunk[j],
            accountId: ids[j],
            token: isUsdc ? 'USDC' : tb.tokenHash.slice(0, 10),
            balanceRaw: (bal + frz).toString(),
            usd,
          });
        }
      }
    }
    return hits;
  } catch {
    return [];
  }
}

// api.mainnet-beta.solana.com supports getParsedTokenAccountsByOwner + getProgramAccounts;
// solana-rpc.publicnode.com blocks getParsedTokenAccountsByOwner (403) but is fast for getBalance / getMultipleAccountsInfo (<=10/batch).
const DEFAULT_SOLANA_RPCS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
];

const FAST_PDA_RPC = 'https://solana-rpc.publicnode.com';
const ECLIPSE_MAINNET_RPC = 'https://mainnetbeta-rpc.eclipse.xyz';

const PROTECTED_DUST_EXCLUDE = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  '27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4',
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',
  'BNso1VUJnh4zcfpZa6986Ea66P6TCp59hvtNJ8b1X85',
  'FRAGSEthVFL7fdqM8hxfxkfCZzUvmg21cqPJVvC1qdbo',
  'WFRGSWjaz8tbAxsJitmbfRuFV2mSNwy7BMWcCwaA28U',
  'WFRGB49tP8CdKubqCdt5Spo2BdGS4BpgoinNER5TYUm',
]);

async function lookupSolanaDexScreenerPrices(mints) {
  const out = new Map();
  if (!mints.length) return out;
  // DexScreener supports up to 30 comma-separated mints per request
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    try {
      const res = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${chunk.join(',')}`, {
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) continue;
      const pairs = await res.json();
      if (!Array.isArray(pairs)) continue;
      for (const p of pairs) {
        const mint = p?.baseToken?.address;
        const price = Number(p?.priceUsd || 0);
        const liq = Number(p?.liquidity?.usd || 0);
        if (!mint || price <= 0 || liq < 500) continue; // ignore fake/zero-liq pairs
        const prev = out.get(mint);
        if (!prev || liq > prev.liq) {
          out.set(mint, { price, symbol: p.baseToken.symbol || null, liq });
        }
      }
    } catch {
      // ignore chunk timeout
    }
  }
  return out;
}

function makeTimedFetch(timeoutMs = 7000) {
  return (url, opts = {}) => fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
}

/**
 * Scan Eclipse Mainnet (SVM L2 on Ethereum, native gas = ETH with 9 decimals / lamports).
 */
export async function scanEclipseAddress(address, prices) {
  try {
    const pubkey = new PublicKey(address);
    const conn = new Connection(ECLIPSE_MAINNET_RPC, {
      commitment: 'confirmed',
      disableRetryOnRateLimit: true,
      fetch: makeTimedFetch(5000),
    });
    const [lamports, splRes, spl2022Res] = await Promise.all([
      conn.getBalance(pubkey),
      conn.getParsedTokenAccountsByOwner(pubkey, { programId: TOKEN_PROGRAM_ID }).catch(() => ({ value: [] })),
      conn.getParsedTokenAccountsByOwner(pubkey, { programId: TOKEN_2022_PROGRAM_ID }).catch(() => ({ value: [] })),
    ]);

    const ethPrice = getSymbolPrice(prices, 'ETH');
    const ethBalance = lamports / 1e9;
    const ethUsd = ethBalance * ethPrice;

    let emptyAccountsCount = 0;
    let reclaimableRentLamports = 0;
    let nonEmptyTokensCount = 0;

    for (const item of [...(splRes.value || []), ...(spl2022Res.value || [])]) {
      const parsed = item.account.data?.parsed?.info;
      if (!parsed) continue;
      const rawAmount = BigInt(parsed.tokenAmount?.amount || '0');
      if (rawAmount === 0n) {
        if (parsed.state !== 'frozen') {
          emptyAccountsCount++;
          reclaimableRentLamports += item.account.lamports || 0;
        }
      } else {
        nonEmptyTokensCount++;
      }
    }

    const reclaimableRentEth = reclaimableRentLamports / 1e9;
    const reclaimableRentUsd = reclaimableRentEth * ethPrice;

    return {
      active: lamports > 0 || emptyAccountsCount > 0 || nonEmptyTokensCount > 0,
      ethBalance,
      ethUsd,
      emptyAccountsCount,
      reclaimableRentEth,
      reclaimableRentUsd,
      nonEmptyTokensCount,
      totalUsd: ethUsd + reclaimableRentUsd,
    };
  } catch {
    return {
      active: false,
      ethBalance: 0,
      ethUsd: 0,
      emptyAccountsCount: 0,
      reclaimableRentEth: 0,
      reclaimableRentUsd: 0,
      nonEmptyTokensCount: 0,
      totalUsd: 0,
    };
  }
}

export async function getSolanaConnection(config) {
  const override = config?.rpcOverrides?.solana;
  const rpcs = override ? [override, ...DEFAULT_SOLANA_RPCS] : DEFAULT_SOLANA_RPCS;
  for (const rpc of rpcs) {
    try {
      const conn = new Connection(rpc, { commitment: 'confirmed', disableRetryOnRateLimit: true });
      await conn.getSlot();
      return conn;
    } catch {
      // try next RPC
    }
  }
  return new Connection(rpcs[0], { commitment: 'confirmed', disableRetryOnRateLimit: true });
}

export async function scanSolanaAddress(address, prices, config) {
  const pubkey = new PublicKey(address);
  const override = config?.rpcOverrides?.solana;
  const rpcs = override ? [override, ...DEFAULT_SOLANA_RPCS] : DEFAULT_SOLANA_RPCS;

  let lastErr;
  for (const rpc of rpcs) {
    try {
      const conn = new Connection(rpc, {
        commitment: 'confirmed',
        disableRetryOnRateLimit: true,
        fetch: makeTimedFetch(7000),
      });
      const [lamports, splRes, spl2022Res, eclipse] = await Promise.all([
        conn.getBalance(pubkey),
        conn.getParsedTokenAccountsByOwner(pubkey, { programId: TOKEN_PROGRAM_ID }),
        conn.getParsedTokenAccountsByOwner(pubkey, { programId: TOKEN_2022_PROGRAM_ID }).catch(() => ({ value: [] })),
        scanEclipseAddress(address, prices),
      ]);
      const solBalance = lamports / LAMPORTS_PER_SOL;
      const solPrice = getSymbolPrice(prices, 'SOL');

      const emptyAccounts = [];
      const nonEmptyTokens = [];

      const processList = (list, programId) => {
        for (const item of list) {
          const parsed = item.account.data?.parsed?.info;
          if (!parsed) continue;
          const amountStr = parsed.tokenAmount?.amount || '0';
          const rawAmount = BigInt(amountStr);
          const uiAmount = Number(parsed.tokenAmount?.uiAmount || 0);
          const decimals = Number(parsed.tokenAmount?.decimals || 0);
          const accountLamports = item.account.lamports || 0;
          const state = parsed.state; // 'initialized' | 'frozen'

          if (rawAmount === 0n) {
            if (state !== 'frozen') {
              emptyAccounts.push({
                pubkey: item.pubkey.toBase58(),
                mint: parsed.mint,
                programId: programId.toBase58(),
                rentLamports: accountLamports,
                rentSol: accountLamports / LAMPORTS_PER_SOL,
              });
            }
          } else {
            nonEmptyTokens.push({
              pubkey: item.pubkey.toBase58(),
              mint: parsed.mint,
              programId: programId.toBase58(),
              rawAmount: amountStr,
              decimals,
              amount: uiAmount,
              rentLamports: accountLamports,
              frozen: state === 'frozen',
            });
          }
        }
      };

      processList(splRes.value || [], TOKEN_PROGRAM_ID);
      processList(spl2022Res.value || [], TOKEN_2022_PROGRAM_ID);

      // Price SPL tokens via DefiLlama + DexScreener fallback for unlisted tokens
      const priceMap = await lookupContractPrices(
        nonEmptyTokens.map((t) => ({ llamaChain: 'solana', address: t.mint }))
      );
      const unpricedFungibleMints = nonEmptyTokens
        .filter((t) => !(priceMap.get(`solana:${t.mint.toLowerCase()}`) > 0) && !(t.decimals === 0 && t.rawAmount === '1'))
        .map((t) => t.mint);
      const dexMap = unpricedFungibleMints.length > 0 && unpricedFungibleMints.length <= 150
        ? await lookupSolanaDexScreenerPrices(unpricedFungibleMints)
        : new Map();

      let tokensUsd = 0;
      let burnableDustCount = 0;
      let burnableDustRentLamports = 0;
      let nftLikeCount = 0;
      let nftLikeRentLamports = 0;

      for (const t of nonEmptyTokens) {
        let p = priceMap.get(`solana:${t.mint.toLowerCase()}`) ?? 0;
        if (p <= 0 && dexMap.has(t.mint)) {
          const d = dexMap.get(t.mint);
          p = d.price;
          if (!t.symbol && d.symbol) t.symbol = d.symbol;
        }
        t.unitPrice = p;
        t.usd = t.amount * p;
        tokensUsd += t.usd;

        if (t.decimals === 0 && t.rawAmount === '1') {
          nftLikeCount++;
          nftLikeRentLamports += t.rentLamports || 0;
        } else if (!t.frozen && !PROTECTED_DUST_EXCLUDE.has(t.mint) && t.usd < 0.01) {
          burnableDustCount++;
          burnableDustRentLamports += t.rentLamports || 0;
        }
      }
      nonEmptyTokens.sort((a, b) => b.usd - a.usd);

      const reclaimableRentLamports = emptyAccounts.reduce((s, a) => s + a.rentLamports, 0);
      const reclaimableRentSol = reclaimableRentLamports / LAMPORTS_PER_SOL;
      const reclaimableRentUsd = reclaimableRentSol * solPrice;
      const burnableDustRentSol = burnableDustRentLamports / LAMPORTS_PER_SOL;
      const burnableDustRentUsd = burnableDustRentSol * solPrice;
      const nftLikeRentSol = nftLikeRentLamports / LAMPORTS_PER_SOL;
      const solUsd = solBalance * solPrice;

      return {
        ecosystem: 'solana',
        address,
        lamports,
        solBalance,
        solUsd,
        emptyAccounts,
        emptyAccountsCount: emptyAccounts.length,
        reclaimableRentLamports,
        reclaimableRentSol,
        reclaimableRentUsd,
        burnableDustCount,
        burnableDustRentSol,
        burnableDustRentUsd,
        nftLikeCount,
        nftLikeRentSol,
        tokens: nonEmptyTokens,
        tokensUsd,
        eclipse,
        totalUsd: solUsd + tokensUsd + reclaimableRentUsd + burnableDustRentUsd + (eclipse?.totalUsd || 0),
        explorerUrl: `https://solscan.io/account/${address}`,
        error: null,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  return {
    ecosystem: 'solana',
    address,
    solBalance: 0,
    solUsd: 0,
    emptyAccounts: [],
    emptyAccountsCount: 0,
    reclaimableRentSol: 0,
    reclaimableRentUsd: 0,
    tokens: [],
    tokensUsd: 0,
    totalUsd: 0,
    error: lastErr?.message?.slice(0, 120) || 'Solana RPC failed',
  };
}

const readU128LE = (buf, off) => buf.readBigUInt64LE(off) + (buf.readBigUInt64LE(off + 8) << 64n);
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Scan Solana hidden DeFi / Staking / Perp / Rent / Metaplex Core positions discovered
 * from flagship reference wallet X-Ray audits.
 * - fast mode (default, deep=false): 1 batched PDA lookup + Lulo API (~300ms per wallet, safe for 100+ wallets)
 * - deep mode (deep=true): adds full GPA sweep across Stake, Kamino Farms, Marginfi, Solend/Save,
 *   Jupiter Perps, Pyth Staking, Raydium Staking, Drift IF Staker, Meteora Farms, Phoenix, Metaplex Core NFTs.
 */
export async function scanSolanaHiddenPositions(address, prices, config, opts = {}) {
  const deep = opts.deep ?? false;
  const ownerPk = new PublicKey(address);
  const solPrice = getSymbolPrice(prices, 'SOL');
  const mainRpc = config?.rpcOverrides?.solana || 'https://api.mainnet-beta.solana.com';
  const mainConn = new Connection(mainRpc, {
    commitment: 'confirmed',
    disableRetryOnRateLimit: true,
    fetch: makeTimedFetch(9000),
  });
  const pdaConn = new Connection(config?.rpcOverrides?.solana || FAST_PDA_RPC, {
    commitment: 'confirmed',
    disableRetryOnRateLimit: true,
    fetch: makeTimedFetch(7000),
  });

  const findings = [];
  let totalAssetUsd = 0;
  let totalPdaRentSol = 0;

  // --- PART A: Fast Deterministic PDAs (single batch <= 10 accounts) ---
  const JUP_VOTE = new PublicKey('voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj');
  const JUP_LOCKER = new PublicKey('CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN');
  const JUP_MINT = new PublicKey('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
  const DRIFT = new PublicKey('dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH');
  const FRAG = new PublicKey('fragnAis7Bp6FTsMoa6YcH8UffhEw43Ph79qAiK3iF3');
  const FRAG_SOL_MINT = new PublicKey('FRAGSEthVFL7fdqM8hxfxkfCZzUvmg21cqPJVvC1qdbo');
  const ZETA = new PublicKey('ZETAxsqBRek56DhiGXrn75yj2NHU3aYUnxvHXpkf3aD');

  const [jupEscrow] = PublicKey.findProgramAddressSync(
    [Buffer.from('Escrow'), JUP_LOCKER.toBuffer(), ownerPk.toBuffer()],
    JUP_VOTE
  );
  const jupEscrowAta = getAssociatedTokenAddressSync(JUP_MINT, jupEscrow, true);
  const [driftSub0] = PublicKey.findProgramAddressSync([Buffer.from('user'), ownerPk.toBuffer(), Buffer.from([0, 0])], DRIFT);
  const [driftSub1] = PublicKey.findProgramAddressSync([Buffer.from('user'), ownerPk.toBuffer(), Buffer.from([1, 0])], DRIFT);
  const [driftStats] = PublicKey.findProgramAddressSync([Buffer.from('user_stats'), ownerPk.toBuffer()], DRIFT);
  const [fragFund] = PublicKey.findProgramAddressSync([Buffer.from('user_fund'), FRAG_SOL_MINT.toBuffer(), ownerPk.toBuffer()], FRAG);
  const [fragReward] = PublicKey.findProgramAddressSync([Buffer.from('user_reward'), FRAG_SOL_MINT.toBuffer(), ownerPk.toBuffer()], FRAG);
  const [zetaPda] = PublicKey.findProgramAddressSync([Buffer.from('cross-margin'), ownerPk.toBuffer()], ZETA);

  const pdaKeys = [jupEscrow, jupEscrowAta, driftSub0, driftSub1, driftStats, fragFund, fragReward, zetaPda];
  const [pdaInfos, luloRes, pacificaRes, orderlyHits] = await Promise.all([
    pdaConn.getMultipleAccountsInfo(pdaKeys).catch(() => mainConn.getMultipleAccountsInfo(pdaKeys).catch(() => [])),
    fetch(`https://api.lulo.fi/v1/account.getAccount?owner=${address}`, { signal: AbortSignal.timeout(5000) })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch(`https://api.pacifica.fi/api/v1/account?account=${address}`, { signal: AbortSignal.timeout(5000) })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    scanSolanaOrderlyBalances(address, { allBrokers: deep }),
  ]);

  const tokenPrices = await lookupContractPrices([
    { llamaChain: 'solana', address: JUP_MINT.toBase58() },
    { llamaChain: 'solana', address: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R' }, // RAY
    { llamaChain: 'solana', address: 'DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7' }, // DRIFT
    { llamaChain: 'solana', address: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3' }, // PYTH
  ]);
  const jupPrice = tokenPrices.get(`solana:${JUP_MINT.toBase58().toLowerCase()}`) || 0;
  const rayPrice = tokenPrices.get('solana:4k3dyjzvzp8emzwuxbbcjevwskkk59s5icnly3qrkx6r') || 0;
  const driftPrice = tokenPrices.get('solana:driftupjyltosbwoN8koMbEYSx54aFAVLddWsbksjwg7'.toLowerCase()) || 0;

  // 1) Jupiter JUP Staking
  if (pdaInfos[0]) {
    const rentSol = ((pdaInfos[0].lamports || 0) + (pdaInfos[1]?.lamports || 0)) / LAMPORTS_PER_SOL;
    let stakedJup = 0;
    if (pdaInfos[1]?.data?.length >= 72) {
      stakedJup = Number(pdaInfos[1].data.readBigUInt64LE(64)) / 1e6;
    }
    const usd = stakedJup * jupPrice;
    totalAssetUsd += usd;
    totalPdaRentSol += rentSol;
    findings.push({
      protocol: 'Jupiter JUP Staking',
      account: jupEscrow.toBase58(),
      assetUsd: usd,
      rentSol,
      details: `${stakedJup.toFixed(4)} JUP staked`,
      url: 'https://vote.jup.ag',
    });
  }

  // 2) Drift Subaccount 0 / 1 + UserStats
  for (const [idx, label, pk] of [[2, 'Drift User #0', driftSub0], [3, 'Drift User #1', driftSub1], [4, 'Drift UserStats', driftStats]]) {
    const info = pdaInfos[idx];
    if (!info) continue;
    const rentSol = info.lamports / LAMPORTS_PER_SOL;
    totalPdaRentSol += rentSol;
    findings.push({
      protocol: label,
      account: pk.toBase58(),
      assetUsd: 0,
      rentSol,
      details: `PDA exists (reclaimable rent ${rentSol.toFixed(5)} SOL; check spot/perp margin on app.drift.trade)`,
      url: 'https://app.drift.trade/overview/balances',
    });
  }

  // 3) Fragmetric fragSOL UserFund & UserReward
  if (pdaInfos[5] || pdaInfos[6]) {
    const rentSol = ((pdaInfos[5]?.lamports || 0) + (pdaInfos[6]?.lamports || 0)) / LAMPORTS_PER_SOL;
    let trackedFragSol = 0;
    if (pdaInfos[5]?.data?.length >= 83) {
      trackedFragSol = Number(pdaInfos[5].data.readBigUInt64LE(75)) / 1e9;
    }
    const usd = trackedFragSol * solPrice;
    totalPdaRentSol += rentSol;
    findings.push({
      protocol: 'Fragmetric (fragSOL)',
      account: (pdaInfos[5] ? fragFund : fragReward).toBase58(),
      assetUsd: usd,
      rentSol,
      details: `tracked ${trackedFragSol.toFixed(5)} fragSOL + ${rentSol.toFixed(5)} SOL PDA rent (check pending rewards/unstake)`,
      url: 'https://app.fragmetric.xyz',
    });
  }

  // 4) Zeta Markets
  if (pdaInfos[7]) {
    const rentSol = pdaInfos[7].lamports / LAMPORTS_PER_SOL;
    totalPdaRentSol += rentSol;
    findings.push({
      protocol: 'Zeta Markets Cross-Margin',
      account: zetaPda.toBase58(),
      assetUsd: 0,
      rentSol,
      details: `PDA exists (${rentSol.toFixed(5)} SOL rent)`,
      url: 'https://dex.zeta.markets',
    });
  }

  // 5) Lulo
  const luloUsd = Number(luloRes?.totalUsdValue || 0);
  if (luloUsd >= 0.01) {
    totalAssetUsd += luloUsd;
    findings.push({
      protocol: 'Lulo Yield',
      account: address,
      assetUsd: luloUsd,
      rentSol: 0,
      details: `$${luloUsd.toFixed(2)} deposited`,
      url: 'https://app.lulo.fi',
    });
  }

  // 5B) Pacifica Perp DEX
  const pacEq = Number(pacificaRes?.data?.account_equity ?? pacificaRes?.data?.balance ?? 0);
  if (pacificaRes?.success && (pacEq >= 0.01 || pacificaRes?.data)) {
    totalAssetUsd += pacEq;
    findings.push({
      protocol: 'Pacifica Perps',
      account: address,
      assetUsd: pacEq,
      rentSol: 0,
      details: `equity $${pacEq.toFixed(2)}`,
      url: 'https://app.pacifica.fi',
    });
  }

  // 5C) Orderly Solana Perp DEXes (Raydium Perps, WOOFi Pro, etc. — exact live Orderly L2 Ledger balance!)
  for (const oh of orderlyHits || []) {
    totalAssetUsd += oh.usd;
    findings.push({
      protocol: `Orderly Solana (${oh.broker})`,
      account: oh.accountId,
      assetUsd: oh.usd,
      rentSol: 0,
      details: `${oh.usd.toFixed(2)} ${oh.token} on-chain Ledger balance`,
      url: oh.broker === 'raydium' ? 'https://perps.raydium.io' : 'https://app.orderly.network',
    });
  }

  // --- PART B: Deep GPA Sweep (for active wallets or single-wallet audit) ---
  if (deep) {
    const gpaSafe = async (progId, filters, dataSlice = undefined) => {
      try {
        const res = await mainConn.getProgramAccounts(new PublicKey(progId), { filters, ...(dataSlice ? { dataSlice } : {}) });
        await sleepMs(650);
        return res || [];
      } catch {
        await sleepMs(650);
        return [];
      }
    };

    // 6) Native SOL Stakes
    const stakes = await gpaSafe(StakeProgram.programId.toBase58(), [{ memcmp: { offset: 12, bytes: address } }], { offset: 0, length: 0 });
    if (stakes.length > 0) {
      const solSum = stakes.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      const usd = solSum * solPrice;
      totalAssetUsd += usd;
      findings.push({
        protocol: 'Native SOL Staking',
        account: stakes[0].pubkey.toBase58(),
        count: stakes.length,
        assetUsd: usd,
        rentSol: 0,
        details: `${stakes.length} stake account(s) totaling ${solSum.toFixed(5)} SOL`,
      });
    }

    // 7) Kamino Farms UserState (KMNO staking + LP farms)
    const kFarms = await gpaSafe('FarmsPZpWu9i7Kky8tPN37rs2TpmMrAZrC7S7vJa91Hr', [{ memcmp: { offset: 48, bytes: address } }]);
    if (kFarms.length > 0) {
      const rentSol = kFarms.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      let activeCount = 0;
      for (const f of kFarms) {
        if (f.account.data.length >= 424 && readU128LE(f.account.data, 408) > 0n) activeCount++;
      }
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Kamino Farms',
        account: kFarms[0].pubkey.toBase58(),
        count: kFarms.length,
        assetUsd: 0,
        rentSol,
        details: `${kFarms.length} farm UserState(s) (${activeCount} with active stake), ${rentSol.toFixed(5)} SOL rent`,
        url: 'https://app.kamino.finance',
      });
    }

    // 8) Marginfi v2 Accounts
    const mfi = await gpaSafe('MFv2hWf31Z9kbCa1snEPYctwafyhdvnV7FZnsebVacA', [{ memcmp: { offset: 40, bytes: address } }], { offset: 0, length: 0 });
    if (mfi.length > 0) {
      const rentSol = mfi.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Marginfi v2',
        account: mfi[0].pubkey.toBase58(),
        count: mfi.length,
        assetUsd: 0,
        rentSol,
        details: `${mfi.length} account(s), ${rentSol.toFixed(5)} SOL rent`,
        url: 'https://app.marginfi.com',
      });
    }

    // 9) Pyth Staking
    const pythAccs = await gpaSafe('pytS9TjG1qyAZypk7n8rw8gfW9sUaqqYyMhJQ4E7JCQ', [{ memcmp: { offset: 8, bytes: address } }], { offset: 0, length: 0 });
    if (pythAccs.length > 0) {
      const rentSol = pythAccs.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Pyth Staking',
        account: pythAccs[0].pubkey.toBase58(),
        count: pythAccs.length,
        assetUsd: 0,
        rentSol,
        details: `${pythAccs.length} position account(s), ${rentSol.toFixed(5)} SOL rent`,
        url: 'https://staking.pyth.network',
      });
    }

    // 10) Solend / Save Obligations
    const solend = await gpaSafe('So1endDq2YkqhipRh3WViPa8hdiSpxWy6z3Z6tMCpAo', [{ memcmp: { offset: 42, bytes: address } }]);
    if (solend.length > 0) {
      const rentSol = solend.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      let netUsd = 0;
      for (const s of solend) {
        if (s.account.data.length >= 106) {
          const dep = Number(readU128LE(s.account.data, 74)) / 1e18;
          const bor = Number(readU128LE(s.account.data, 90)) / 1e18;
          netUsd += Math.max(0, dep - bor);
        }
      }
      totalAssetUsd += netUsd;
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Save (Solend)',
        account: solend[0].pubkey.toBase58(),
        count: solend.length,
        assetUsd: netUsd,
        rentSol,
        details: `${solend.length} obligation(s), net $${netUsd.toFixed(2)}, ${rentSol.toFixed(5)} SOL rent`,
        url: 'https://save.finance',
      });
    }

    // 11) Jupiter Perps Positions
    const jPerps = await gpaSafe('PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu', [{ memcmp: { offset: 8, bytes: address } }]);
    if (jPerps.length > 0) {
      const rentSol = jPerps.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      let collUsd = 0;
      for (const p of jPerps) {
        if (p.account.data.length >= 177) collUsd += Number(p.account.data.readBigUInt64LE(169)) / 1e6;
      }
      totalAssetUsd += collUsd;
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Jupiter Perps',
        account: jPerps[0].pubkey.toBase58(),
        count: jPerps.length,
        assetUsd: collUsd,
        rentSol,
        details: `${jPerps.length} position PDA(s), collateral $${collUsd.toFixed(2)}, ${rentSol.toFixed(5)} SOL rent`,
        url: 'https://jup.ag/perps',
      });
    }

    // 12) Raydium Staking v3/v5
    const rayStake = await gpaSafe('EhhTKczWMGQt46ynNeRX1WfeagwwJd7ufHvCDjRxjo5Q', [{ memcmp: { offset: 40, bytes: address } }]);
    if (rayStake.length > 0) {
      const rentSol = rayStake.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      let totalRay = 0;
      for (const r of rayStake) {
        if (r.account.data.length >= 80) totalRay += Number(r.account.data.readBigUInt64LE(72)) / 1e6;
      }
      const usd = totalRay * rayPrice;
      totalAssetUsd += usd;
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Raydium Staking',
        account: rayStake[0].pubkey.toBase58(),
        count: rayStake.length,
        assetUsd: usd,
        rentSol,
        details: `${totalRay.toFixed(4)} RAY staked ($${usd.toFixed(2)}), ${rentSol.toFixed(5)} SOL rent`,
        url: 'https://raydium.io/staking/',
      });
    }

    // 13) Drift Insurance Fund Staker
    const driftIf = await gpaSafe('dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH', [{ dataSize: 136 }, { memcmp: { offset: 8, bytes: address } }]);
    if (driftIf.length > 0) {
      const rentSol = driftIf.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      let estUsd = 0;
      const parts = [];
      for (const d of driftIf) {
        const b = d.account.data;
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
          parts.push(`market#${mkt} shares=${shares}`);
        }
      }
      totalAssetUsd += estUsd;
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Drift Insurance Fund',
        account: driftIf[0].pubkey.toBase58(),
        count: driftIf.length,
        assetUsd: estUsd,
        rentSol,
        details: `${parts.join(', ') || 'empty'}, ${rentSol.toFixed(5)} SOL rent`,
        url: 'https://app.drift.trade/earn/insurance-fund-staking',
      });
    }

    // 14) Meteora Farms, Phoenix Seats, Phoenix Perps (Eternal/Ember), Meteora Alpha Vault (sequential to avoid 429)
    const metFarms = await gpaSafe('FarmuwXPWXvefWUeqFAa5w6rifLkq5X6E8bimYvrhCB1', [{ memcmp: { offset: 40, bytes: address } }], { offset: 0, length: 0 });
    const phxSeats = await gpaSafe('PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY', [{ dataSize: 128 }, { memcmp: { offset: 40, bytes: address } }], { offset: 0, length: 0 });
    const phxPerps = await gpaSafe('EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih', [{ memcmp: { offset: 8, bytes: address } }]);
    const alphaVaults = await gpaSafe('vaU6kP7iNEGkbmPkLmZfGwiGxd4Mob24QQCie5R9kd2', [{ memcmp: { offset: 40, bytes: address } }], { offset: 0, length: 0 });
    if (metFarms.length > 0) {
      const rentSol = metFarms.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      totalPdaRentSol += rentSol;
      findings.push({ protocol: 'Meteora Farms', account: metFarms[0].pubkey.toBase58(), count: metFarms.length, assetUsd: 0, rentSol, details: `${metFarms.length} farm user(s), ${rentSol.toFixed(5)} SOL rent` });
    }
    if (phxSeats.length > 0) {
      const rentSol = phxSeats.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      totalPdaRentSol += rentSol;
      findings.push({ protocol: 'Phoenix DEX Seats', account: phxSeats[0].pubkey.toBase58(), count: phxSeats.length, assetUsd: 0, rentSol, details: `${phxSeats.length} seat(s), ${rentSol.toFixed(5)} SOL rent` });
    }
    if (phxPerps.length > 0) {
      const rentSol = phxPerps.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      let marginUsd = 0;
      for (const p of phxPerps) {
        if (p.account.data.length >= 312) {
          const raw = Number(p.account.data.readBigInt64LE(304));
          if (raw > 0 && raw < 1e12) marginUsd += raw / 1e6;
        }
      }
      totalAssetUsd += marginUsd;
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Phoenix Perps (Eternal/Ember)',
        account: phxPerps[0].pubkey.toBase58(),
        count: phxPerps.length,
        assetUsd: marginUsd,
        rentSol,
        details: `${phxPerps.length} account(s), ~$${marginUsd.toFixed(2)} USDC margin + ${rentSol.toFixed(5)} SOL rent`,
        url: 'https://app.phoenix.trade',
      });
    }
    if (alphaVaults.length > 0) {
      const rentSol = alphaVaults.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Meteora Alpha Vault',
        account: alphaVaults[0].pubkey.toBase58(),
        count: alphaVaults.length,
        assetUsd: 0,
        rentSol,
        details: `${alphaVaults.length} escrow(s), ${rentSol.toFixed(5)} SOL rent`,
        url: 'https://app.meteora.ag',
      });
    }

    // 15) Metaplex Core NFTs (separate from SPL token accounts!)
    const coreNfts = await gpaSafe('CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d', [{ memcmp: { offset: 1, bytes: address } }], { offset: 0, length: 0 });
    if (coreNfts.length > 0) {
      const rentSol = coreNfts.reduce((s, a) => s + a.account.lamports, 0) / LAMPORTS_PER_SOL;
      totalPdaRentSol += rentSol;
      findings.push({
        protocol: 'Metaplex Core NFTs',
        account: coreNfts[0].pubkey.toBase58(),
        count: coreNfts.length,
        assetUsd: 0,
        rentSol,
        details: `${coreNfts.length} Core NFTs (${rentSol.toFixed(4)} SOL burnable rent; check Magic Eden top bids before burning)`,
      });
    }
  }

  return {
    address,
    deep,
    findings,
    totalAssetUsd,
    totalPdaRentSol,
    totalPdaRentUsd: totalPdaRentSol * solPrice,
  };
}

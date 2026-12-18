import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
  LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import {
  createBurnInstruction,
  createCloseAccountInstruction,
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
} from '@solana/spl-token';
import { getSolanaConnection } from '../scanners/solana-scanner.js';
import { getSymbolPrice } from '../utils/prices.js';

const BASE_TX_FEE_LAMPORTS = 5000;
const CLOSE_BATCH_SIZE = 14;
const BURN_CLOSE_BATCH_SIZE = 7;

// Hardcoded safety whitelist: NEVER burn these mints even if price API fails!
export const SOLANA_PROTECTED_MINTS = new Set([
  'So11111111111111111111111111111111111111112',  // WSOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',  // JUP
  '27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4', // JLP
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', // jitoSOL
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',  // mSOL
  'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1',  // bSOL (legacy)
  'BLZsAUk4wRWFtmgYDdrLqarUMAUfNzv2hdTjzJRZ6Uvv', // bSOL
  'BNso1VUJnh4zcfpZa6986Ea66P6TCp59hvtNJ8b1X85',  // BNSOL
  'ezSoL6fY1PVdJcJsUpe5CM3xkfmy3zoVCABybm5WtiC',  // ezSOL
  '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm', // INF
  'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij',  // cbBTC
  'zBTCug3er3tLyffELcvDNrKkCymbPWysGcWihESYfLg',  // zBTC
  '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', // wBTC
  '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', // wETH
  'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', // PYTH
  '85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ', // W
  'DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7', // DRIFT
  'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS',  // KMNO
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', // BONK
  'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', // WIF
  '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', // RAY
  'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',  // ORCA
  'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',  // JTO
  'METAewgxyPbgwsseH8T16a39CQ5VyVxZi9zXiDPY18m',  // META
  'ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82',  // BOME
  '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH', // USDG
  'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA',  // USDS
  'FRAGSEthVFL7fdqM8hxfxkfCZzUvmg21cqPJVvC1qdbo', // fragSOL
  'WFRGSWjaz8tbAxsJitmbfRuFV2mSNwy7BMWcCwaA28U',  // wfragSOL
  'WFRGB49tP8CdKubqCdt5Spo2BdGS4BpgoinNER5TYUm',  // wfragBTC
  'kySo1nETpsZE2NWe5vj2C64mPSciH1SppmHb4XieQ7B',  // kySOL
  'LAYER4xPpTCb3QL8S9u41EAhAX7mhBn8Q6xMTwY2Yzc',  // LAYER
  'MEFNBXixkEbait3xn9bkm8WsJzXtVsaJEn4c8Sam21u',  // ME
  'TNSRxcUxoT9xBG3de7PiJyTDYu7kskLqcpddxnEJAS6',  // TNSR
  'CLoUDKc4Ane7HeQcPpE3YHnznRxhMimJ4MyaUqyHFzAu', // CLOUD
  'ZEUS1aR7aX8DFFJf5QjWj2ftDDdNTroMNGo8YoQm3Gq',  // ZEUS
  '2zMMhcVQEXDtdECLnfKXzg3gS5nW6Y579oR34q5a2t8B', // PENGU
  'DBRiDgJAMsM95moTzJs7M9LnkGErpbv9v6CUR1DXnUu5', // DBR
]);

/**
 * 1) Closes ALL empty SPL & Token-2022 accounts to reclaim locked rent SOL (~0.002039 SOL each!).
 * 2) Optional burnDust=true: burns worthless unfrozen spam tokens (< maxBurnUsd, excluding protected mints)
 *    and closes their token accounts in the same tx (0% fee local Sol Incinerator!).
 * 3) Sweeps ALL remaining SOL (exact balance - 5000 lamports = 0 lamports left) unless keepSol=true!
 */
export async function sweepSolanaWallet({
  secretKey,
  collectorAddress,
  feePayerSecretKey = null,
  emptyAccounts = [],
  nonEmptyTokens = [],
  burnDust = false,
  maxBurnUsd = 0.01,
  keepSol = false,
  prices,
  config,
  execute = false,
}) {
  const kp = Keypair.fromSecretKey(secretKey);
  const ownerPubkey = kp.publicKey;
  const collectorPubkey = new PublicKey(collectorAddress || ownerPubkey.toBase58());
  const feePayerKp = feePayerSecretKey ? Keypair.fromSecretKey(feePayerSecretKey) : null;

  if (!keepSol && !burnDust && ownerPubkey.toBase58() === collectorPubkey.toBase58() && emptyAccounts.length === 0) {
    return { address: ownerPubkey.toBase58(), skipped: 'Address is already the collector', actions: [] };
  }

  const conn = await getSolanaConnection(config);
  const solPrice = getSymbolPrice(prices, 'SOL');
  const actions = [];

  // Step 1: Close empty token accounts to reclaim rent SOL
  const closeEnabled = config.sweep?.closeEmptySolanaTokenAccounts !== false;
  const initialLamports = await conn.getBalance(ownerPubkey);

  if (closeEnabled && emptyAccounts.length > 0) {
    const batches = [];
    for (let i = 0; i < emptyAccounts.length; i += CLOSE_BATCH_SIZE) {
      batches.push(emptyAccounts.slice(i, i + CLOSE_BATCH_SIZE));
    }

    const totalRentLamports = emptyAccounts.reduce((s, a) => s + (a.rentLamports || 2039280), 0);
    const totalRentSol = totalRentLamports / LAMPORTS_PER_SOL;
    const totalRentUsd = totalRentSol * solPrice;
    const needsExternalFeePayer = initialLamports < BASE_TX_FEE_LAMPORTS * batches.length;

    if (needsExternalFeePayer && !feePayerKp) {
      actions.push({
        kind: 'close_empty_accounts',
        count: emptyAccounts.length,
        reclaimSol: totalRentSol,
        usd: totalRentUsd,
        status: 'SKIP_NEEDS_SOL_FEE',
        reason: 'Wallet has < 0.00001 SOL for tx fee (add collector key to vault/keys.txt so it pays fees automatically)',
      });
    } else if (!execute) {
      actions.push({
        kind: 'close_empty_accounts',
        count: emptyAccounts.length,
        batches: batches.length,
        reclaimSol: totalRentSol,
        usd: totalRentUsd,
        sponsoredByCollector: needsExternalFeePayer && !!feePayerKp,
        status: 'DRY_RUN_READY',
      });
    } else {
      for (const batch of batches) {
        try {
          const tx = new Transaction();
          const payer = needsExternalFeePayer && feePayerKp ? feePayerKp : kp;
          tx.feePayer = payer.publicKey;
          for (const acc of batch) {
            const progId = acc.programId === TOKEN_2022_PROGRAM_ID.toBase58()
              ? TOKEN_2022_PROGRAM_ID
              : TOKEN_PROGRAM_ID;
            tx.add(
              createCloseAccountInstruction(
                new PublicKey(acc.pubkey),
                collectorPubkey,
                ownerPubkey,
                [],
                progId
              )
            );
          }
          const signers = payer === kp ? [kp] : [payer, kp];
          const sig = await sendAndConfirmTransaction(conn, tx, signers, { commitment: 'confirmed' });
          const batchRent = batch.reduce((s, a) => s + (a.rentLamports || 2039280), 0);
          actions.push({
            kind: 'close_empty_accounts',
            count: batch.length,
            reclaimSol: batchRent / LAMPORTS_PER_SOL,
            usd: (batchRent / LAMPORTS_PER_SOL) * solPrice,
            status: 'SENT',
            txHash: sig,
          });
        } catch (err) {
          actions.push({
            kind: 'close_empty_accounts',
            count: batch.length,
            status: 'ERROR',
            reason: err?.message?.slice(0, 140),
          });
        }
      }
    }
  }

  // Step 1B: Burn worthless unfrozen dust tokens (< maxBurnUsd) & close their accounts to reclaim rent!
  // Safety: never burn dec=0 amt=1 NFTs unless caller explicitly passes burnNfts=true!
  if (burnDust && nonEmptyTokens.length > 0) {
    const burnable = nonEmptyTokens.filter((t) => {
      if (t.frozen) return false;
      if (t.decimals === 0 && String(t.rawAmount) === '1') return false;
      if (SOLANA_PROTECTED_MINTS.has(t.mint)) return false;
      if ((t.usd ?? 0) >= maxBurnUsd) return false;
      try {
        return BigInt(t.rawAmount || '0') > 0n;
      } catch {
        return false;
      }
    });

    if (burnable.length > 0) {
      const batches = [];
      for (let i = 0; i < burnable.length; i += BURN_CLOSE_BATCH_SIZE) {
        batches.push(burnable.slice(i, i + BURN_CLOSE_BATCH_SIZE));
      }
      const totalRentLamports = burnable.reduce((s, a) => s + (a.rentLamports || 2039280), 0);
      const totalRentSol = totalRentLamports / LAMPORTS_PER_SOL;
      const totalRentUsd = totalRentSol * solPrice;
      const currentLamports = await conn.getBalance(ownerPubkey);
      const needsExternalFeePayer = currentLamports < BASE_TX_FEE_LAMPORTS * batches.length;

      if (needsExternalFeePayer && !feePayerKp) {
        actions.push({
          kind: 'burn_and_close_dust',
          count: burnable.length,
          reclaimSol: totalRentSol,
          usd: totalRentUsd,
          status: 'SKIP_NEEDS_SOL_FEE',
        });
      } else if (!execute) {
        actions.push({
          kind: 'burn_and_close_dust',
          count: burnable.length,
          batches: batches.length,
          reclaimSol: totalRentSol,
          usd: totalRentUsd,
          maxBurnUsd,
          status: 'DRY_RUN_READY',
        });
      } else {
        const rentRecipient = keepSol ? ownerPubkey : collectorPubkey;
        for (const batch of batches) {
          try {
            const tx = new Transaction();
            const payer = needsExternalFeePayer && feePayerKp ? feePayerKp : kp;
            tx.feePayer = payer.publicKey;
            for (const tok of batch) {
              const progId = tok.programId === TOKEN_2022_PROGRAM_ID.toBase58()
                ? TOKEN_2022_PROGRAM_ID
                : TOKEN_PROGRAM_ID;
              const accPub = new PublicKey(tok.pubkey);
              const mintPub = new PublicKey(tok.mint);
              tx.add(
                createBurnInstruction(accPub, mintPub, ownerPubkey, BigInt(tok.rawAmount), [], progId),
                createCloseAccountInstruction(accPub, rentRecipient, ownerPubkey, [], progId)
              );
            }
            const signers = payer === kp ? [kp] : [payer, kp];
            const sig = await sendAndConfirmTransaction(conn, tx, signers, { commitment: 'confirmed' });
            const batchRent = batch.reduce((s, a) => s + (a.rentLamports || 2039280), 0);
            actions.push({
              kind: 'burn_and_close_dust',
              count: batch.length,
              reclaimSol: batchRent / LAMPORTS_PER_SOL,
              usd: (batchRent / LAMPORTS_PER_SOL) * solPrice,
              status: 'SENT',
              txHash: sig,
            });
          } catch (err) {
            // If a batch fails (e.g. one Token-2022 transfer-hook/fee account), retry 1-by-1 so valid accounts still close!
            for (const tok of batch) {
              try {
                const tx = new Transaction();
                const payer = needsExternalFeePayer && feePayerKp ? feePayerKp : kp;
                tx.feePayer = payer.publicKey;
                const progId = tok.programId === TOKEN_2022_PROGRAM_ID.toBase58()
                  ? TOKEN_2022_PROGRAM_ID
                  : TOKEN_PROGRAM_ID;
                const accPub = new PublicKey(tok.pubkey);
                const mintPub = new PublicKey(tok.mint);
                tx.add(
                  createBurnInstruction(accPub, mintPub, ownerPubkey, BigInt(tok.rawAmount), [], progId),
                  createCloseAccountInstruction(accPub, rentRecipient, ownerPubkey, [], progId)
                );
                const signers = payer === kp ? [kp] : [payer, kp];
                const sig = await sendAndConfirmTransaction(conn, tx, signers, { commitment: 'confirmed' });
                const rSol = (tok.rentLamports || 2039280) / LAMPORTS_PER_SOL;
                actions.push({
                  kind: 'burn_and_close_dust',
                  count: 1,
                  reclaimSol: rSol,
                  usd: rSol * solPrice,
                  status: 'SENT',
                  txHash: sig,
                });
              } catch (singleErr) {
                actions.push({
                  kind: 'burn_and_close_dust',
                  count: 1,
                  mint: tok.mint,
                  status: 'SKIP_UNCLOSABLE',
                  reason: singleErr?.message?.slice(0, 100),
                });
              }
            }
          }
        }
      }
    }
  }

  if (keepSol || ownerPubkey.toBase58() === collectorPubkey.toBase58()) {
    return { address: ownerPubkey.toBase58(), actions };
  }

  // Step 2: Sweep ALL remaining SOL -> collector (leaving exact 0 lamports so rent-exempt check passes!)
  try {
    const freshLamports = await conn.getBalance(ownerPubkey);
    const sendLamports = freshLamports - BASE_TX_FEE_LAMPORTS;
    const sendSol = sendLamports > 0 ? sendLamports / LAMPORTS_PER_SOL : 0;
    const sendUsd = sendSol * solPrice;
    const minProfitUsd = config.sweep?.minNativeProfitUsd ?? 0.05;

    if (sendLamports <= 0 || sendUsd < minProfitUsd) {
      if (freshLamports > 0) {
        actions.push({
          kind: 'native_sol',
          sol: sendSol,
          usd: sendUsd,
          status: sendLamports <= 0 ? 'SKIP_GAS_EXCEEDS_BAL' : 'SKIP_BELOW_MIN',
        });
      }
    } else if (!execute) {
      actions.push({
        kind: 'native_sol',
        sol: sendSol,
        usd: sendUsd,
        status: 'DRY_RUN_READY',
      });
    } else {
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: ownerPubkey,
          toPubkey: collectorPubkey,
          lamports: sendLamports,
        })
      );
      const sig = await sendAndConfirmTransaction(conn, tx, [kp], { commitment: 'confirmed' });
      actions.push({
        kind: 'native_sol',
        sol: sendSol,
        usd: sendUsd,
        status: 'SENT',
        txHash: sig,
      });
    }
  } catch (err) {
    actions.push({
      kind: 'native_sol',
      status: 'ERROR',
      reason: err?.message?.slice(0, 140),
    });
  }

  return { address: ownerPubkey.toBase58(), actions };
}

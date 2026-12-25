import { Keypair, VersionedTransaction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { getSolanaConnection } from '../scanners/solana-scanner.js';
import { getSymbolPrice } from '../utils/prices.js';

const WSOL_MINT = 'So11111111111111111111111111111111111111112';

/**
 * Local Farm Jupiter Swap v1 (SPL Token -> Native SOL).
 * Converts leftover liquid SPL tokens (>= minUsd) into SOL before draining SOL to collector!
 */
export async function swapSolanaTokensToSol({
  secretKey,
  tokens = [],
  prices,
  config,
  minUsd = 0.3,
  execute = false,
}) {
  const kp = Keypair.fromSecretKey(secretKey);
  const owner = kp.publicKey.toBase58();
  const solPrice = getSymbolPrice(prices, 'SOL');
  const actions = [];

  const swappable = tokens.filter(
    (t) =>
      t?.mint &&
      t.mint !== WSOL_MINT &&
      !t.frozen &&
      !(t.decimals === 0 && String(t.rawAmount) === '1') &&
      Number(t.usd || 0) >= minUsd &&
      BigInt(String(t.rawAmount || '0')) > 0n
  );
  if (swappable.length === 0) return { address: owner, actions };

  const conn = execute ? await getSolanaConnection(config) : null;

  for (const tok of swappable) {
    try {
      const qUrl =
        `https://lite-api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(tok.mint)}` +
        `&outputMint=${WSOL_MINT}&amount=${encodeURIComponent(String(tok.rawAmount))}&slippageBps=200`;
      const qRes = await fetch(qUrl, { signal: AbortSignal.timeout(8000) });
      if (!qRes.ok) {
        actions.push({
          kind: 'solana_jupiter_swap',
          symbol: tok.symbol || tok.mint.slice(0, 6),
          usd: Number(tok.usd || 0),
          feeUsd: 0,
          status: 'SKIPPED',
          reason: 'No Jupiter route',
        });
        continue;
      }
      const quoteResponse = await qRes.json();
      if (
        quoteResponse?.inputMint !== tok.mint ||
        quoteResponse?.outputMint !== WSOL_MINT ||
        String(quoteResponse?.inAmount || '') !== String(tok.rawAmount)
      ) {
        throw new Error('Jupiter quote input/output mint or amount mismatch');
      }
      const outLamports = Number(quoteResponse?.outAmount || 0);
      const outSol = outLamports / LAMPORTS_PER_SOL;
      const outUsd = outSol * solPrice;
      const inUsd = Number(tok.usd || outUsd);
      const feeUsd = Math.max(0, inUsd - outUsd);

      if (outUsd < minUsd * 0.5) {
        actions.push({
          kind: 'solana_jupiter_swap',
          symbol: tok.symbol || tok.mint.slice(0, 6),
          usd: outUsd,
          feeUsd,
          status: 'SKIPPED',
          reason: 'Swap output below threshold',
        });
        continue;
      }

      if (!execute) {
        actions.push({
          kind: 'solana_jupiter_swap',
          symbol: `${tok.symbol || tok.mint.slice(0, 6)}->SOL`,
          usd: outUsd,
          feeUsd,
          status: 'PLANNED',
        });
        continue;
      }

      const sRes = await fetch('https://lite-api.jup.ag/swap/v1/swap', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          quoteResponse,
          userPublicKey: owner,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
          prioritizationFeeLamports: 'auto',
        }),
      });
      if (!sRes.ok) throw new Error('Jupiter swap build failed');
      const swapData = await sRes.json();
      if (!swapData?.swapTransaction) throw new Error('Missing swapTransaction');

      const vtx = VersionedTransaction.deserialize(Buffer.from(swapData.swapTransaction, 'base64'));
      const feePayer = vtx.message.staticAccountKeys?.[0]?.toBase58?.();
      if (feePayer !== owner) {
        throw new Error(`Unexpected Jupiter swap fee payer: ${feePayer || 'unknown'}`);
      }
      // Simulate transaction on-chain BEFORE signing and broadcasting!
      const sim = await conn.simulateTransaction(vtx, { sigVerify: false, commitment: 'confirmed' });
      if (sim?.value?.err !== null) {
        throw new Error(`Jupiter swap simulation failed: ${JSON.stringify(sim?.value?.err)}`);
      }
      vtx.sign([kp]);
      const sig = await conn.sendRawTransaction(vtx.serialize(), { skipPreflight: false });
      await conn.confirmTransaction(sig, 'confirmed');
      actions.push({
        kind: 'solana_jupiter_swap',
        symbol: `${tok.symbol || tok.mint.slice(0, 6)}->SOL`,
        usd: outUsd,
        feeUsd,
        status: 'SENT',
        txHash: sig,
        explorerUrl: `https://solscan.io/tx/${sig}`,
      });
    } catch (err) {
      actions.push({
        kind: 'solana_jupiter_swap',
        symbol: `${tok.symbol || tok.mint.slice(0, 6)}->SOL`,
        usd: Number(tok.usd || 0),
        feeUsd: 0,
        status: 'ERROR',
        reason: err?.message?.slice(0, 140),
      });
    }
  }

  return { address: owner, actions };
}

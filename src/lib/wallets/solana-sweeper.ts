"use client";

import {
  ComputeBudgetProgram,
  LAMPORTS_PER_SOL,
  PublicKey,
  StakeProgram,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";
import { createBurnInstruction, createCloseAccountInstruction } from "@solana/spl-token";
import { FEE_CONFIG, computeFeeSplit } from "@/config/fees";
import type {
  SolanaStakeAction,
  SolanaTokenAccountItem,
  TxConfirmHandler,
  TxReviewDetails,
} from "@/lib/types";

function formatSolReviewText(details: TxReviewDetails): string {
  const lines = [details.title];
  if (details.subtitle) lines.push(details.subtitle);
  if (details.grossLabel) lines.push(`Gross: ${details.grossLabel}`);
  if (details.feeLabel) lines.push(`App fee: ${details.feeLabel}`);
  if (details.gasLabel) lines.push(`Network fee: ${details.gasLabel}`);
  if (details.netLabel) lines.push(`Estimated net: ${details.netLabel}`);
  if (details.steps?.length) {
    details.steps.forEach((s) => lines.push(`• ${s}`));
  }
  if (details.warning) lines.push(`Warning: ${details.warning}`);
  lines.push(details.confirmLabel ? `${details.confirmLabel}?` : "Review in wallet?");
  return lines.join("\n");
}

async function confirmOrPrompt(
  details: TxReviewDetails,
  confirmHandler?: TxConfirmHandler,
): Promise<boolean> {
  if (confirmHandler) return await confirmHandler(details);
  if (typeof window !== "undefined" && typeof window.confirm === "function") {
    return window.confirm(formatSolReviewText(details));
  }
  return false;
}

export interface SolanaWalletProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  isBackpack?: boolean;
  publicKey?: { toBase58: () => string } | null;
  connect: () => Promise<{ publicKey?: { toBase58: () => string } }>;
  disconnect?: () => Promise<void>;
  signTransaction?: <T extends Transaction | VersionedTransaction>(tx: T) => Promise<T>;
  signAllTransactions?: (txs: Transaction[]) => Promise<Transaction[]>;
}

export interface DiscoveredSolanaWallet {
  id: string;
  name: string;
  provider: SolanaWalletProvider;
}

export function discoverSolanaWallets(): DiscoveredSolanaWallet[] {
  if (typeof window === "undefined") return [];
  const win = window as unknown as {
    phantom?: { solana?: SolanaWalletProvider };
    solflare?: SolanaWalletProvider;
    backpack?: { solana?: SolanaWalletProvider };
    okxwallet?: { solana?: SolanaWalletProvider };
    solana?: SolanaWalletProvider;
  };

  const list: DiscoveredSolanaWallet[] = [];
  if (win.phantom?.solana) {
    list.push({ id: "phantom", name: "Phantom", provider: win.phantom.solana });
  }
  if (win.solflare) {
    list.push({ id: "solflare", name: "Solflare", provider: win.solflare });
  }
  if (win.backpack?.solana) {
    list.push({ id: "backpack", name: "Backpack", provider: win.backpack.solana });
  }
  if (win.okxwallet?.solana) {
    list.push({ id: "okx", name: "OKX Wallet", provider: win.okxwallet.solana });
  }
  if (list.length === 0 && win.solana) {
    list.push({ id: "solana", name: "Solana Wallet", provider: win.solana });
  }
  return list;
}

export async function connectSolanaWallet(provider: SolanaWalletProvider): Promise<string> {
  const res = await provider.connect();
  const pk = res?.publicKey?.toBase58?.() || provider.publicKey?.toBase58?.();
  if (!pk) throw new Error("Solana wallet did not return a public key");
  return pk;
}

/** Browser-native Uint8Array -> base64 (never depends on Node global Buffer polyfill!) */
function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Browser-native base64 -> Uint8Array (for Jupiter VersionedTransaction deserialization) */
function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function safeBigInt(val: string | number | undefined): bigint {
  try {
    const s = String(val ?? "0").trim();
    if (!/^\d+$/.test(s)) return 0n;
    return BigInt(s);
  } catch {
    return 0n;
  }
}

async function solanaRpcCall<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch("/api/solana-rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (!res.ok || json.error) {
    throw new Error(json?.error?.message || json?.error || `Solana RPC ${method} failed`);
  }
  return json.result as T;
}

async function waitForSolanaConfirmation(signature: string, timeoutMs = 35_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const statusRes = await solanaRpcCall<{
        value?: Array<{
          err?: unknown;
          confirmationStatus?: string;
        } | null>;
      }>("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
      const st = statusRes?.value?.[0];
      if (st?.err) {
        throw new Error(`Transaction failed on-chain: ${JSON.stringify(st.err)}`);
      }
      if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") {
        return;
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Transaction failed on-chain")) {
        throw e;
      }
    }
    await new Promise((r) => setTimeout(r, 1400));
  }
  throw new Error(`Confirmation pending. Check ${signature} on Solscan before retrying.`);
}

async function estimateFee(message: Uint8Array) {
  const res = await solanaRpcCall<{ value: number | null }>("getFeeForMessage", [
    uint8ToBase64(message),
    { commitment: "confirmed" },
  ]);
  if (!res?.value || !Number.isSafeInteger(res.value) || res.value < 0)
    throw new Error("No valid network fee. Refresh the quote.");
  return BigInt(res.value);
}

export interface SolanaBatchReclaimResult {
  signatures: string[];
  accountsClosed: number;
  skippedAccounts: number;
  grossReclaimedSol: number;
  protocolFeeSol: number;
  networkFeeSol: number;
  netUserSol: number;
  effectiveFeeBps: number;
  confirmed: boolean;
}

const ACCOUNTS_PER_TX = 8; // Safe packet & compute headroom for SPL + Token-2022 + priority fee

/**
 * Non-custodial Batched Solana ATA Rent Reclaimer & Dust Burner.
 * - Batches up to 8 accounts per tx (signed in ONE signAllTransactions popup!).
 * - Hard-refuses NFT-protected and frozen accounts so transactions never burn NFTs or fail.
 * - Uses browser-native base64 encoding (zero Node Buffer polyfill dependency).
 * - Adds a tiny 50k microLamport priority fee (~$0.0001) and waits for on-chain confirmation.
 */
export async function executeSolanaBatchedReclaim(params: {
  provider: SolanaWalletProvider;
  ownerAddress: string;
  selectedAccounts: SolanaTokenAccountItem[];
  allowBurnDust?: boolean;
  confirmHandler?: TxConfirmHandler;
}): Promise<SolanaBatchReclaimResult> {
  const { provider, ownerAddress, selectedAccounts, allowBurnDust = false, confirmHandler } = params;
  const ownerPk = new PublicKey(ownerAddress);

  const safeAccounts = selectedAccounts.filter((acc) => {
    if (acc.protectedReason && /frozen|withheld|non-transferable/i.test(acc.protectedReason)) {
      return false;
    }
    return (
      (acc.category === "empty_ata" && acc.rawAmount === "0") ||
      (allowBurnDust &&
        acc.category === "dust_burnable" &&
        acc.priceUsd > 0 &&
        safeBigInt(acc.rawAmount) > 0n)
    );
  });

  if (safeAccounts.length === 0) {
    throw new Error("No eligible Solana token accounts selected.");
  }

  const balance = await solanaRpcCall<{ value: number }>("getBalance", [
    ownerAddress,
    { commitment: "confirmed" },
  ]);
  const simLatest = await solanaRpcCall<{ value: { blockhash: string } }>("getLatestBlockhash", [
    { commitment: "confirmed" },
  ]);
  const simBlockhash = simLatest?.value?.blockhash;
  if (!simBlockhash) throw new Error("Failed to fetch Solana blockhash");

  const buildChunkTx = (chunk: SolanaTokenAccountItem[], blockhash: string) => {
    let chunkRentLamports = 0n;
    let burnCount = 0;
    let t22Count = 0;
    const bodyIxs: TransactionInstruction[] = [];

    for (const acc of chunk) {
      const ataPk = new PublicKey(acc.pubkey);
      const mintPk = new PublicKey(acc.mint);
      const progPk = new PublicKey(acc.programId);
      const rawAmt = safeBigInt(acc.rawAmount);
      if (acc.isToken2022) t22Count++;

      if (rawAmt > 0n) {
        burnCount++;
        bodyIxs.push(createBurnInstruction(ataPk, mintPk, ownerPk, rawAmt, [], progPk));
      }
      bodyIxs.push(createCloseAccountInstruction(ataPk, ownerPk, ownerPk, [], progPk));
      chunkRentLamports += safeBigInt(acc.rentLamports);
    }

    const split = computeFeeSplit(chunkRentLamports, "solana");
    const hasFeeTransfer = split.feeAmount > 0n && Boolean(FEE_CONFIG.treasury.solana);
    if (hasFeeTransfer) {
      bodyIxs.push(
        SystemProgram.transfer({
          fromPubkey: ownerPk,
          toPubkey: new PublicKey(FEE_CONFIG.treasury.solana),
          lamports: Number(split.feeAmount),
        }),
      );
    }

    // Set a tight ComputeUnitLimit so priority fee is billed on actual CU, avoiding 10-14x default-CU overpay
    const computeUnits = Math.min(
      400_000,
      15_000 + chunk.length * 12_000 + burnCount * 15_000 + t22Count * 6_000 + (hasFeeTransfer ? 5_000 : 0),
    );
    const ixList: TransactionInstruction[] = [
      ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
      ...bodyIxs,
    ];

    const tx = new Transaction();
    tx.recentBlockhash = blockhash;
    tx.feePayer = ownerPk;
    for (const ix of ixList) tx.add(ix);
    return { tx, chunkRentLamports, split };
  };

  // Preflight Guard #2: Simulate each batch with sigVerify:false BEFORE Phantom pops up!
  // Auto-filters out Token-2022 accounts with withheld transfer fees or non-closeable extensions
  // so one bad token account NEVER fails the entire batch!
  const simulateUnsigned = async (tx: Transaction): Promise<boolean> => {
    try {
      const raw = uint8ToBase64(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
      const sim = await solanaRpcCall<{ value?: { err?: unknown } }>("simulateTransaction", [
        raw,
        { encoding: "base64", sigVerify: false, commitment: "confirmed" },
      ]);
      return sim?.value?.err === null;
    } catch {
      throw new Error("Solana simulation unavailable. Retry before signing.");
    }
  };

  const txs: Transaction[] = [];
  let totalGrossLamports = 0n;
  let totalFeeLamports = 0n;
  let effectiveFeeBps = 0;
  const included: SolanaTokenAccountItem[] = [];
  const returns: bigint[] = [];
  let closedCount = 0;
  let skippedAccounts = 0;

  for (let i = 0; i < safeAccounts.length; i += ACCOUNTS_PER_TX) {
    const chunk = safeAccounts.slice(i, i + ACCOUNTS_PER_TX);
    const built = buildChunkTx(chunk, simBlockhash);
    const chunkOk = await simulateUnsigned(built.tx);

    if (chunkOk) {
      returns.push(built.chunkRentLamports - built.split.feeAmount);
      included.push(...chunk);
      txs.push(built.tx);
      effectiveFeeBps = built.split.effectiveBps;
      totalGrossLamports += built.chunkRentLamports;
      if (built.split.feeAmount > 0n && FEE_CONFIG.treasury.solana) {
        totalFeeLamports += built.split.feeAmount;
      }
      closedCount += chunk.length;
    } else {
      // Isolate the exact failing ATA(s) (e.g. Token-2022 withheld transfer fee) and keep the good ones!
      const validSubset: SolanaTokenAccountItem[] = [];
      for (const acc of chunk) {
        const single = buildChunkTx([acc], simBlockhash);
        if (await simulateUnsigned(single.tx)) {
          validSubset.push(acc);
        } else {
          skippedAccounts++;
        }
      }
      if (validSubset.length > 0) {
        const rebuilt = buildChunkTx(validSubset, simBlockhash);
        if (!(await simulateUnsigned(rebuilt.tx)))
          throw new Error("Rebuilt batch did not simulate. Refresh and try again.");
        returns.push(rebuilt.chunkRentLamports - rebuilt.split.feeAmount);
        included.push(...validSubset);
        txs.push(rebuilt.tx);
        effectiveFeeBps = rebuilt.split.effectiveBps;
        totalGrossLamports += rebuilt.chunkRentLamports;
        if (rebuilt.split.feeAmount > 0n && FEE_CONFIG.treasury.solana) {
          totalFeeLamports += rebuilt.split.feeAmount;
        }
        closedCount += validSubset.length;
      }
    }
  }

  if (txs.length === 0) {
    throw new Error(
      "All selected accounts failed on-chain preflight (frozen or Token-2022 withheld transfer fee).",
    );
  }

  const fees = await Promise.all(txs.map((tx) => estimateFee(tx.serializeMessage())));
  const networkFee = fees.reduce((n, v) => n + v, 0n);
  const net = totalGrossLamports - totalFeeLamports - networkFee;
  if (net <= 0n || fees.some((fee, i) => fee >= returns[i]))
    throw new Error("Network fees exceed reclaimable rent.");
  if (BigInt(balance.value) < networkFee)
    throw new Error("Insufficient SOL for network fees before rent is returned.");
  const burns = included.filter((a) => a.category === "dust_burnable");
  const sol = (v: bigint) => Number(v) / LAMPORTS_PER_SOL;
  const approved = await confirmOrPrompt(
    {
      title: `Close ${closedCount} Solana token account(s)`,
      subtitle: `${txs.length} transaction(s)${skippedAccounts ? ` · ${skippedAccounts} incompatible account(s) skipped` : ""}`,
      chainName: "Solana",
      grossLabel: `${sol(totalGrossLamports).toFixed(6)} SOL`,
      feeLabel: totalFeeLamports > 0n ? `${sol(totalFeeLamports).toFixed(6)} SOL (${(effectiveFeeBps / 100).toFixed(1)}%)` : "0 SOL",
      gasLabel: `~${sol(networkFee).toFixed(6)} SOL`,
      netLabel: `${sol(net).toFixed(6)} SOL`,
      steps: burns.map((a) => `Permanently burn ${a.uiAmount} ${a.symbol} (${a.mint})`),
      warning: burns.length > 0 ? `${burns.length} dust token balance(s) will be permanently burned.` : undefined,
      confirmLabel: "Review rent reclaim in wallet",
    },
    confirmHandler,
  );
  if (!approved) throw new Error("Cancelled before signing.");

  // Fetch a FRESH blockhash right before wallet signing so simulations + user review never expire it!
  const freshLatest = await solanaRpcCall<{ value: { blockhash: string } }>("getLatestBlockhash", [
    { commitment: "confirmed" },
  ]);
  const freshBlockhash = freshLatest?.value?.blockhash;
  if (!freshBlockhash) throw new Error("Failed to refresh Solana blockhash before signing");
  for (const tx of txs) {
    tx.recentBlockhash = freshBlockhash;
  }

  let signedTxs: Transaction[];
  if (typeof provider.signAllTransactions === "function") {
    signedTxs = await provider.signAllTransactions(txs);
  } else if (typeof provider.signTransaction === "function") {
    signedTxs = [];
    for (const tx of txs) {
      signedTxs.push(await provider.signTransaction(tx));
    }
  } else {
    throw new Error("Connected Solana wallet does not support transaction signing");
  }

  const signatures: string[] = [];
  for (const signed of signedTxs) {
    const rawBase64 = uint8ToBase64(signed.serialize());
    const sig = await solanaRpcCall<string>("sendTransaction", [
      rawBase64,
      { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed" },
    ]);
    signatures.push(sig);
  }

  await Promise.all(signatures.map((sig) => waitForSolanaConfirmation(sig)));

  const grossReclaimedSol = Number(totalGrossLamports) / LAMPORTS_PER_SOL;
  const protocolFeeSol = Number(totalFeeLamports) / LAMPORTS_PER_SOL;

  return {
    signatures,
    accountsClosed: closedCount,
    skippedAccounts,
    grossReclaimedSol,
    protocolFeeSol,
    networkFeeSol: sol(networkFee),
    netUserSol: sol(net),
    effectiveFeeBps,
    confirmed: true,
  };
}

export interface SolanaSwapResult {
  signature: string;
  outSol: number;
  symbol: string;
}

/**
 * 1-Click Safe SPL Token -> Native SOL Swap via Jupiter Swap v1.
 * Lets users recover leftover liquid/small SPL tokens directly into SOL without burning!
 */
export async function executeSolanaTokenSwapToSol(params: {
  provider: SolanaWalletProvider;
  ownerAddress: string;
  account: SolanaTokenAccountItem;
  confirmHandler?: TxConfirmHandler;
}): Promise<SolanaSwapResult> {
  const { provider, ownerAddress, account, confirmHandler } = params;
  if (typeof provider.signTransaction !== "function") {
    throw new Error("Connected Solana wallet does not support swap transaction signing");
  }

  const res = await fetch("/api/quote/jupiter", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      inputMint: account.mint,
      amount: account.rawAmount,
      userPublicKey: ownerAddress,
      slippageBps: 150,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data?.swapTransaction) {
    throw new Error(data?.error || `No Jupiter swap route for ${account.symbol}`);
  }

  const txBytes = base64ToUint8(String(data.swapTransaction));
  const vtx = VersionedTransaction.deserialize(txBytes);
  if (vtx.message.staticAccountKeys[0].toBase58() !== ownerAddress)
    throw new Error("Unexpected swap fee payer.");
  const fee = await estimateFee(vtx.message.serialize());
  const min = safeBigInt(data.minimumLamports);
  if (min <= fee) throw new Error("Minimum output does not cover network fees.");
  const ok = await confirmOrPrompt(
    {
      title: `Swap ${account.uiAmount} ${account.symbol} → SOL via Jupiter`,
      subtitle: `Mint: ${account.mint}`,
      chainName: "Solana",
      grossLabel: `${Number(data.outSol || 0).toFixed(6)} SOL expected`,
      feeLabel: `${(Number(data.platformFeeBps || 0) / 100).toFixed(2)}% app fee (included)`,
      gasLabel: `~${(Number(fee) / LAMPORTS_PER_SOL).toFixed(6)} SOL`,
      netLabel: `>= ${(Number(min - fee) / LAMPORTS_PER_SOL).toFixed(6)} SOL minimum`,
      confirmLabel: "Review swap in wallet",
    },
    confirmHandler,
  );
  if (!ok) throw new Error("Cancelled before signing.");
  const signed = await provider.signTransaction(vtx);
  const rawBase64 = uint8ToBase64(signed.serialize());

  const sig = await solanaRpcCall<string>("sendTransaction", [
    rawBase64,
    { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed" },
  ]);
  await waitForSolanaConfirmation(sig);

  return {
    signature: sig,
    outSol: Number(data.outSol || 0),
    symbol: account.symbol,
  };
}

/**
 * 1-Click Native Solana Stake Withdraw / Deactivate directly inside Unbury.
 * - `withdraw`: calls StakeProgram.withdraw() on an inactive stake account -> SOL lands straight in wallet!
 * - `deactivate`: calls StakeProgram.deactivate() on a delegated stake account so it unlocks next epoch.
 */
export async function executeSolanaStakeAction(params: {
  provider: SolanaWalletProvider;
  ownerAddress: string;
  action: SolanaStakeAction;
  confirmHandler?: TxConfirmHandler;
}): Promise<{ signature: string }> {
  const { provider, ownerAddress, action, confirmHandler } = params;
  if (typeof provider.signTransaction !== "function") {
    throw new Error("Connected Solana wallet does not support transaction signing");
  }
  const ownerPk = new PublicKey(ownerAddress);
  const stakePk = new PublicKey(action.stakePubkey);

  const baseTx =
    action.kind === "withdraw"
      ? StakeProgram.withdraw({
          stakePubkey: stakePk,
          authorizedPubkey: ownerPk,
          toPubkey: ownerPk,
          lamports: action.lamports,
        })
      : StakeProgram.deactivate({
          stakePubkey: stakePk,
          authorizedPubkey: ownerPk,
        });

  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 40_000 }));
  tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 25_000 }));
  for (const ix of baseTx.instructions) tx.add(ix);

  const [balance, simLatest] = await Promise.all([
    solanaRpcCall<{ value: number }>("getBalance", [ownerAddress, { commitment: "confirmed" }]),
    solanaRpcCall<{ value: { blockhash: string } }>("getLatestBlockhash", [
      { commitment: "confirmed" },
    ]),
  ]);
  if (!simLatest?.value?.blockhash) throw new Error("Failed to fetch Solana blockhash");
  tx.recentBlockhash = simLatest.value.blockhash;
  tx.feePayer = ownerPk;

  // Preflight simulation before prompting wallet
  const simRaw = uint8ToBase64(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
  const sim = await solanaRpcCall<{ value?: { err?: unknown } }>("simulateTransaction", [
    simRaw,
    { encoding: "base64", sigVerify: false, commitment: "confirmed" },
  ]);
  if (sim?.value?.err !== null) {
    throw new Error(`Stake ${action.kind} simulation failed on-chain: ${JSON.stringify(sim?.value?.err)}`);
  }

  const fee = await estimateFee(tx.serializeMessage());
  if (BigInt(balance.value) < fee) {
    throw new Error("Insufficient SOL balance to pay transaction fee.");
  }

  const stakeSol = action.lamports / LAMPORTS_PER_SOL;
  const feeSol = Number(fee) / LAMPORTS_PER_SOL;
  if (action.kind === "withdraw" && BigInt(action.lamports) <= fee) {
    throw new Error("Network fee exceeds withdrawable stake balance.");
  }

  const approved = await confirmOrPrompt(
    {
      title:
        action.kind === "withdraw"
          ? `Withdraw ${stakeSol.toFixed(4)} SOL from inactive stake account`
          : `Deactivate ${stakeSol.toFixed(4)} SOL native stake`,
      subtitle: `Stake account: ${action.stakePubkey}`,
      chainName: "Solana",
      contractAddress: action.stakePubkey,
      explorerUrl: `https://solscan.io/account/${action.stakePubkey}`,
      grossLabel: `${stakeSol.toFixed(4)} SOL`,
      gasLabel: `~${feeSol.toFixed(6)} SOL`,
      netLabel:
        action.kind === "withdraw"
          ? `~${Math.max(0, stakeSol - feeSol).toFixed(4)} SOL`
          : "Unlocks at next epoch boundary",
      steps: [
        action.kind === "withdraw"
          ? `Withdraw ${stakeSol.toFixed(4)} SOL directly to ${ownerAddress}`
          : `Deactivate stake delegation (${action.stakePubkey}) — withdrawable after cooldown`,
      ],
      confirmLabel: "Review stake transaction in wallet",
    },
    confirmHandler,
  );
  if (!approved) throw new Error("Cancelled before signing.");

  // Refresh blockhash right before signing so user review time never causes blockhash expiry
  const freshLatest = await solanaRpcCall<{ value: { blockhash: string } }>("getLatestBlockhash", [
    { commitment: "confirmed" },
  ]);
  if (!freshLatest?.value?.blockhash) throw new Error("Failed to refresh Solana blockhash");
  tx.recentBlockhash = freshLatest.value.blockhash;

  const signed = await provider.signTransaction(tx);
  const rawBase64 = uint8ToBase64(signed.serialize());
  const sig = await solanaRpcCall<string>("sendTransaction", [
    rawBase64,
    { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed" },
  ]);
  await waitForSolanaConfirmation(sig);
  return { signature: sig };
}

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
import type { SolanaStakeAction, SolanaTokenAccountItem } from "@/lib/types";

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
}): Promise<SolanaBatchReclaimResult> {
  const { provider, ownerAddress, selectedAccounts, allowBurnDust = false } = params;
  const ownerPk = new PublicKey(ownerAddress);

  const safeAccounts = selectedAccounts.filter((acc) => {
    if (acc.protectedReason && /frozen/i.test(acc.protectedReason)) return false;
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
  const latest = await solanaRpcCall<{ value: { blockhash: string } }>("getLatestBlockhash", [
    { commitment: "finalized" },
  ]);
  const blockhash = latest?.value?.blockhash;
  if (!blockhash) throw new Error("Failed to fetch Solana blockhash");

  const buildChunkTx = (chunk: SolanaTokenAccountItem[]) => {
    const ixList: TransactionInstruction[] = [
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
    ];
    let chunkRentLamports = 0n;

    for (const acc of chunk) {
      const ataPk = new PublicKey(acc.pubkey);
      const mintPk = new PublicKey(acc.mint);
      const progPk = new PublicKey(acc.programId);
      const rawAmt = safeBigInt(acc.rawAmount);

      if (rawAmt > 0n) {
        ixList.push(createBurnInstruction(ataPk, mintPk, ownerPk, rawAmt, [], progPk));
      }
      ixList.push(createCloseAccountInstruction(ataPk, ownerPk, ownerPk, [], progPk));
      chunkRentLamports += safeBigInt(acc.rentLamports);
    }

    const split = computeFeeSplit(chunkRentLamports, "solana");
    if (split.feeAmount > 0n && FEE_CONFIG.treasury.solana) {
      ixList.push(
        SystemProgram.transfer({
          fromPubkey: ownerPk,
          toPubkey: new PublicKey(FEE_CONFIG.treasury.solana),
          lamports: Number(split.feeAmount),
        }),
      );
    }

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
    const built = buildChunkTx(chunk);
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
        const single = buildChunkTx([acc]);
        if (await simulateUnsigned(single.tx)) {
          validSubset.push(acc);
        } else {
          skippedAccounts++;
        }
      }
      if (validSubset.length > 0) {
        const rebuilt = buildChunkTx(validSubset);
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
  if (
    !window.confirm(
      [
        `Close ${closedCount} accounts · ${txs.length} transaction(s)`,
        ...burns.map((a) => `Permanently burn ${a.uiAmount} ${a.symbol} (${a.mint})`),
        `Gross ${sol(totalGrossLamports)} SOL · App fee ${sol(totalFeeLamports)} SOL · Network ≈ ${sol(networkFee)} SOL`,
        `Estimated rent returned after fees: ${sol(net)} SOL. Review in wallet?`,
      ].join("\n"),
    )
  )
    throw new Error("Cancelled before signing.");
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
}): Promise<SolanaSwapResult> {
  const { provider, ownerAddress, account } = params;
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
  if (
    !window.confirm(
      `Swap ${account.uiAmount} ${account.symbol} (${account.mint}) via Jupiter?\nExpected ${data.outSol} SOL · App fee ${Number(data.platformFeeBps) / 100}% included.\nMinimum after estimated network fee: ${Number(min - fee) / LAMPORTS_PER_SOL} SOL. Review in wallet?`,
    )
  )
    throw new Error("Cancelled before signing.");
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
}): Promise<{ signature: string }> {
  const { provider, ownerAddress, action } = params;
  if (typeof provider.signTransaction !== "function") {
    throw new Error("Connected Solana wallet does not support transaction signing");
  }
  const ownerPk = new PublicKey(ownerAddress);
  const stakePk = new PublicKey(action.stakePubkey);

  const tx =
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

  const latest = await solanaRpcCall<{ value: { blockhash: string } }>("getLatestBlockhash", [
    { commitment: "confirmed" },
  ]);
  tx.recentBlockhash = latest.value.blockhash;
  tx.feePayer = ownerPk;

  const signed = await provider.signTransaction(tx);
  const rawBase64 = uint8ToBase64(signed.serialize());
  const sig = await solanaRpcCall<string>("sendTransaction", [
    rawBase64,
    { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed" },
  ]);
  await waitForSolanaConfirmation(sig);
  return { signature: sig };
}

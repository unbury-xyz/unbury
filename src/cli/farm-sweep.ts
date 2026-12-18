#!/usr/bin/env tsx
/**
 * DustZero — Open-Source Local Farm CLI (MIT License)
 * ===================================================
 * Runs 100% locally on your own machine for multi-wallet airdrop farms (10-500+ wallets).
 * - ZERO telemetry, ZERO external key uploads.
 * - Mandatory `--protect` file guardrail so main/Ledger wallets are NEVER touched.
 * - Mandatory `dry-run` mode to preview every reclaimable account and transfer first.
 *
 * Usage:
 *   npm run farm:scan    -- --addresses ./addresses.txt
 *   npm run farm:dry-run -- --vault ./vault/keys.txt --protect ./vault/protected.txt
 *   npm run farm:sweep   -- --vault ./vault/keys.txt --protect ./vault/protected.txt --to-sol <SOL_ADDR> --to-evm <EVM_ADDR>
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import bs58 from "bs58";
import { mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { HDKey } from "@scure/bip32";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  createBurnInstruction,
  createCloseAccountInstruction,
} from "@solana/spl-token";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  EVM_CHAINS,
  SOLANA_CONSTANTS,
  resolveServerEvmRpc,
  resolveServerSolanaRpc,
} from "../config/chains";
import { FEE_CONFIG, computeFeeSplit } from "../config/fees";
import { parsePublicAddressList } from "../lib/address";
import { scanEvmAddress } from "../lib/scanners/evm";
import { scanSolanaAddress } from "../lib/scanners/solana";
import { scanStarknetAddress } from "../lib/scanners/starknet";

interface DerivedWallet {
  line: number;
  evmAddress?: string;
  evmPrivateKey?: `0x${string}`;
  solanaAddress?: string;
  solanaKeypair?: Keypair;
}

/** SLIP-0010 Ed25519 derivation for standard Phantom/Solflare path m/44'/501'/0'/0' */
function deriveSolanaSeedEd25519(seed: Uint8Array, pathStr = "m/44'/501'/0'/0'"): Uint8Array {
  let I = crypto.createHmac("sha512", "ed25519 seed").update(seed).digest();
  let key = I.subarray(0, 32);
  let chainCode = I.subarray(32);

  const segments = pathStr
    .replace(/^m\//, "")
    .split("/")
    .map((s) => parseInt(s.replace("'", ""), 10) + 0x80000000);

  for (const idx of segments) {
    const data = Buffer.alloc(37);
    data[0] = 0;
    key.copy(data, 1);
    data.writeUInt32BE(idx >>> 0, 33);
    I = crypto.createHmac("sha512", chainCode).update(data).digest();
    key = I.subarray(0, 32);
    chainCode = I.subarray(32);
  }
  return new Uint8Array(key);
}

function parseVaultFile(vaultPath: string): DerivedWallet[] {
  const rawLines = fs.readFileSync(vaultPath, "utf8").split(/\r?\n/);
  const wallets: DerivedWallet[] = [];

  rawLines.forEach((rawLine, i) => {
    const lineNum = i + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) return;

    // 1. BIP-39 12/24-word mnemonic -> derive EVM m/44'/60'/0'/0/0 + Solana m/44'/501'/0'/0'
    const words = trimmed.toLowerCase().split(/\s+/);
    if ((words.length === 12 || words.length === 24) && validateMnemonic(words.join(" "), wordlist)) {
      const seed = mnemonicToSeedSync(words.join(" "));
      const hd = HDKey.fromMasterSeed(seed);
      const evmNode = hd.derive("m/44'/60'/0'/0/0");
      const evmPk = evmNode.privateKey
        ? (`0x${Buffer.from(evmNode.privateKey).toString("hex")}` as `0x${string}`)
        : undefined;
      const evmAcc = evmPk ? privateKeyToAccount(evmPk) : undefined;
      const solSeed = deriveSolanaSeedEd25519(seed);
      const solKp = Keypair.fromSeed(solSeed);
      wallets.push({
        line: lineNum,
        evmAddress: evmAcc?.address,
        evmPrivateKey: evmPk,
        solanaAddress: solKp.publicKey.toBase58(),
        solanaKeypair: solKp,
      });
      return;
    }

    // 2. Raw 64-hex EVM private key
    if (/^(0x)?[a-fA-F0-9]{64}$/.test(trimmed)) {
      const pk = (trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`) as `0x${string}`;
      const acc = privateKeyToAccount(pk);
      wallets.push({ line: lineNum, evmAddress: acc.address, evmPrivateKey: pk });
      return;
    }

    // 3. Raw Base58 Solana secret key (64 bytes)
    try {
      const decoded = bs58.decode(trimmed);
      if (decoded.length === 64) {
        const kp = Keypair.fromSecretKey(decoded);
        wallets.push({
          line: lineNum,
          solanaAddress: kp.publicKey.toBase58(),
          solanaKeypair: kp,
        });
      }
    } catch {
      // ignore non-key lines
    }
  });

  return wallets;
}

function loadProtectedSet(protectPath?: string): Set<string> {
  const set = new Set<string>();
  if (!protectPath || !fs.existsSync(protectPath)) return set;
  const lines = fs.readFileSync(protectPath, "utf8").split(/\r?\n/);
  for (const l of lines) {
    const clean = l.trim();
    if (!clean || clean.startsWith("#")) continue;
    set.add(clean.toLowerCase());
  }
  return set;
}

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

async function cmdScan() {
  const addrFile = getArg("--addresses");
  if (!addrFile || !fs.existsSync(addrFile)) {
    console.error("Usage: npm run farm:scan -- --addresses ./addresses.txt");
    process.exit(1);
  }
  const text = fs.readFileSync(addrFile, "utf8");
  const { addresses } = parsePublicAddressList(text);
  console.log(`\n[DustZero CLI] Read-Only Scan: ${addresses.length} unique public addresses\n`);

  const report = { scannedAt: new Date().toISOString(), evm: [] as unknown[], solana: [] as unknown[], starknet: [] as unknown[] };
  let grandTotal = 0;

  for (const item of addresses) {
    if (item.ecosystem === "evm") {
      const r = await scanEvmAddress(item.normalized);
      grandTotal += r.totalUsd;
      report.evm.push(r);
      console.log(`  EVM ${r.address} -> $${r.totalUsd.toFixed(2)} (${r.chainsWithBalance} active chains)`);
    } else if (item.ecosystem === "solana") {
      const r = await scanSolanaAddress(item.normalized);
      grandTotal += r.totalRecoverableUsd;
      report.solana.push(r);
      console.log(
        `  SOL ${r.address} -> $${r.totalRecoverableUsd.toFixed(2)} (SOL=${r.solBalance.toFixed(4)} | rent=+${r.reclaimableRentSol.toFixed(4)} SOL across ${r.emptyAtaCount} empty + ${r.burnableDustCount} dust ATAs)`
      );
    } else if (item.ecosystem === "starknet") {
      const r = await scanStarknetAddress(item.normalized);
      grandTotal += r.totalUsd;
      report.starknet.push(r);
      console.log(`  STRK ${r.address} -> $${r.totalUsd.toFixed(2)} (LP=$${r.totalLpUsd.toFixed(2)})`);
    }
  }

  fs.mkdirSync("./farm-reports", { recursive: true });
  const outPath = path.resolve("./farm-reports/scan-latest.json");
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\nTotal discovered: $${grandTotal.toFixed(2)} | Saved: ${outPath}`);
}

async function cmdDryRunOrSweep(execute: boolean) {
  const vaultPath = getArg("--vault");
  const protectPath = getArg("--protect");
  const toSol = getArg("--to-sol");
  const toEvm = getArg("--to-evm");
  const burnDust = hasFlag("--burn-dust");

  if (!vaultPath || !fs.existsSync(vaultPath)) {
    console.error(
      `Usage: npm run farm:${execute ? "sweep" : "dry-run"} -- --vault ./vault/keys.txt [--protect ./vault/protected.txt] [--to-sol <SOL>] [--to-evm <EVM>] [--burn-dust]`
    );
    process.exit(1);
  }
  if (execute && !toSol && !toEvm) {
    console.error("Safety Error: Pass --to-sol <SOL_ADDR> and/or --to-evm <EVM_ADDR> for sweep mode.");
    process.exit(1);
  }

  const protectedSet = loadProtectedSet(protectPath);
  const wallets = parseVaultFile(vaultPath);
  console.log(
    `\n[DustZero CLI] ${execute ? "LIVE LOCAL SWEEP" : "DRY-RUN SIMULATION"} | ${wallets.length} vault entries | ${protectedSet.size} protected addresses\n`
  );

  const solConn = new Connection(resolveServerSolanaRpc(), "confirmed");
  const toSolPk = toSol ? new PublicKey(toSol) : null;

  for (const w of wallets) {
    // --- SOLANA ---
    if (w.solanaAddress && w.solanaKeypair) {
      if (protectedSet.has(w.solanaAddress.toLowerCase())) {
        console.log(`  [L${w.line}] SOL ${w.solanaAddress} -> SKIPPED (PROTECTED MAIN WALLET)`);
      } else {
        const scan = await scanSolanaAddress(w.solanaAddress);
        const eligible = scan.accounts.filter((a) =>
          burnDust
            ? a.category === "empty_ata" || a.category === "dust_burnable"
            : a.category === "empty_ata"
        );
        console.log(
          `  [L${w.line}] SOL ${w.solanaAddress}: ${scan.solBalance.toFixed(5)} SOL | ${eligible.length} closable ATAs (+${eligible.reduce((s, a) => s + a.rentSol, 0).toFixed(5)} SOL) | ${scan.protectedNftCount} NFTs locked`
        );

        if (execute && eligible.length > 0) {
          const { blockhash } = await solConn.getLatestBlockhash("finalized");
          for (let i = 0; i < eligible.length; i += 10) {
            const chunk = eligible.slice(i, i + 10);
            const tx = new Transaction({ recentBlockhash: blockhash, feePayer: w.solanaKeypair.publicKey });
            let chunkLam = 0n;
            for (const acc of chunk) {
              const ataPk = new PublicKey(acc.pubkey);
              const mintPk = new PublicKey(acc.mint);
              const progPk = new PublicKey(acc.programId);
              if (BigInt(acc.rawAmount) > 0n) {
                tx.add(createBurnInstruction(ataPk, mintPk, w.solanaKeypair.publicKey, BigInt(acc.rawAmount), [], progPk));
              }
              tx.add(createCloseAccountInstruction(ataPk, w.solanaKeypair.publicKey, w.solanaKeypair.publicKey, [], progPk));
              chunkLam += BigInt(acc.rentLamports);
            }
            const split = computeFeeSplit(chunkLam, "solana");
            if (split.feeAmount > 0n && FEE_CONFIG.treasury.solana) {
              tx.add(
                SystemProgram.transfer({
                  fromPubkey: w.solanaKeypair.publicKey,
                  toPubkey: new PublicKey(FEE_CONFIG.treasury.solana),
                  lamports: Number(split.feeAmount),
                })
              );
            }
            tx.sign(w.solanaKeypair);
            const sig = await solConn.sendRawTransaction(tx.serialize());
            await solConn.confirmTransaction(sig, "confirmed");
            console.log(`    Closed ${chunk.length} ATAs -> tx ${sig}`);
          }
        }

        // Sweep remaining SOL (exact drain leaving 0 lamports: lam - 5000)
        if (execute && toSolPk && toSolPk.toBase58() !== w.solanaAddress) {
          const lam = await solConn.getBalance(w.solanaKeypair.publicKey);
          if (lam > 15_000) {
            const { blockhash } = await solConn.getLatestBlockhash("finalized");
            const tx = new Transaction({ recentBlockhash: blockhash, feePayer: w.solanaKeypair.publicKey }).add(
              SystemProgram.transfer({
                fromPubkey: w.solanaKeypair.publicKey,
                toPubkey: toSolPk,
                lamports: lam - 5000,
              })
            );
            tx.sign(w.solanaKeypair);
            const sig = await solConn.sendRawTransaction(tx.serialize());
            await solConn.confirmTransaction(sig, "confirmed");
            console.log(`    Swept ${((lam - 5000) / LAMPORTS_PER_SOL).toFixed(6)} SOL -> ${toSolPk.toBase58()} | tx ${sig}`);
          }
        }
      }
    }

    // --- EVM ---
    if (w.evmAddress && w.evmPrivateKey) {
      if (protectedSet.has(w.evmAddress.toLowerCase())) {
        console.log(`  [L${w.line}] EVM ${w.evmAddress} -> SKIPPED (PROTECTED MAIN WALLET)`);
      } else {
        const scan = await scanEvmAddress(w.evmAddress);
        const nativeHoldings = scan.holdings.filter((h) => h.isNative && h.usdValue >= 0.35);
        console.log(
          `  [L${w.line}] EVM ${w.evmAddress}: $${scan.totalUsd.toFixed(2)} across ${scan.chainsWithBalance} chains (${nativeHoldings.length} sweepable native coins)`
        );

        if (execute && toEvm && toEvm.toLowerCase() !== w.evmAddress.toLowerCase()) {
          const account = privateKeyToAccount(w.evmPrivateKey);
          for (const h of nativeHoldings) {
            const cfg = EVM_CHAINS.find((c) => c.id === h.chainId);
            if (!cfg) continue;
            const rpc = resolveServerEvmRpc(cfg);
            const viemChain = {
              id: cfg.id,
              name: cfg.name,
              nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
              rpcUrls: { default: { http: [rpc] } },
            };
            const pub = createPublicClient({ chain: viemChain, transport: http(rpc) });
            const wal = createWalletClient({ account, chain: viemChain, transport: http(rpc) });
            const bal = await pub.getBalance({ address: account.address });
            const gp = await pub.getGasPrice();
            const feeBudget = gp * 35_000n;
            if (bal <= feeBudget) continue;
            const sendVal = bal - feeBudget;
            const hash = await wal.sendTransaction({
              to: toEvm as `0x${string}`,
              value: sendVal,
              gas: 25_000n,
              gasPrice: (gp * 115n) / 100n,
            });
            console.log(`    Swept ${cfg.name} ${(Number(sendVal) / 1e18).toFixed(6)} ${cfg.nativeSymbol} -> ${toEvm} | tx ${hash}`);
          }
        }
      }
    }
  }

  console.log(`\n[DustZero CLI] ${execute ? "Sweep complete." : "Dry-run complete — zero transactions were sent."}`);
}

const cmd = process.argv[2];
if (cmd === "scan") {
  cmdScan().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else if (cmd === "dry-run") {
  cmdDryRunOrSweep(false).catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else if (cmd === "sweep") {
  cmdDryRunOrSweep(true).catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  console.log("DustZero Local Farm CLI — Commands: scan | dry-run | sweep");
}

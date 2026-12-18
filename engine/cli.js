#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_FARM_CONFIG,
  decryptVault,
  encryptVault,
  isEncryptedVaultBlob,
  previewVault,
  runFarm,
} from './index.js';

function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) {
        args.flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
        args.flags[a.slice(2)] = argv[++i];
      } else {
        args.flags[a.slice(2)] = true;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function readVaultText(vaultPath, password) {
  if (!vaultPath || !fs.existsSync(vaultPath)) {
    throw new Error(`Vault file not found: ${vaultPath || '(pass --vault <path>)'}`);
  }
  const raw = fs.readFileSync(vaultPath, 'utf8');
  if (isEncryptedVaultBlob(raw)) {
    const pw = password || process.env.DUSTZERO_VAULT_PASSWORD || '';
    if (!pw) {
      throw new Error('Encrypted vault requires --password <pw> or DUSTZERO_VAULT_PASSWORD env.');
    }
    return decryptVault(raw, pw);
  }
  return raw;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || 'help';

  if (cmd === 'encrypt') {
    const inPath = args.flags.in;
    const outPath = args.flags.out || './vault/farm-vault.enc';
    const pw = args.flags.password || process.env.DUSTZERO_VAULT_PASSWORD || '';
    if (!inPath || !fs.existsSync(inPath)) {
      console.error('Usage: node engine/cli.js encrypt --in keys.txt --out vault.enc --password <pw>');
      process.exit(1);
    }
    const plain = fs.readFileSync(inPath, 'utf8');
    const enc = encryptVault(plain, pw);
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, enc, { mode: 0o600 });
    console.log(`Encrypted vault written to ${outPath} (chmod 600).`);
    return;
  }

  if (cmd === 'preview') {
    const text = readVaultText(args.flags.vault, args.flags.password);
    const prev = previewVault(text);
    console.log(JSON.stringify(prev, null, 2));
    return;
  }

  if (cmd === 'scan' || cmd === 'dry-run' || cmd === 'execute') {
    if (cmd === 'execute' && args.flags.confirm !== 'SWEEP') {
      console.error('Safety Guard: real transactions require `--confirm SWEEP`.');
      process.exit(1);
    }

    const keysText = readVaultText(args.flags.vault, args.flags.password);
    let userCfg = {};
    if (args.flags.config) {
      if (!fs.existsSync(args.flags.config)) {
        throw new Error(`Config file not found: ${args.flags.config}`);
      }
      userCfg = JSON.parse(fs.readFileSync(args.flags.config, 'utf8'));
    }
    if (args.flags.limit) {
      userCfg.limitEntries = Number(args.flags.limit);
    }
    if (args.flags['burn-dust']) {
      userCfg.burnDust = true;
    }

    const report = await runFarm({
      keysText,
      config: { ...DEFAULT_FARM_CONFIG, ...userCfg },
      mode: cmd,
      onEvent: (evt) => {
        if (evt.type === 'phase') {
          console.log(`\n=== [${evt.phase.toUpperCase()}] ${evt.label} ===`);
        } else if (evt.type === 'log') {
          console.log(`  [${evt.level}] ${evt.message}`);
        } else if (evt.type === 'wallet') {
          console.log(`  [WALLET] ${evt.ecosystem.toUpperCase().padEnd(8)} ${evt.address} -> $${evt.usd.toFixed(2)}`);
        } else if (evt.type === 'action') {
          const tx = evt.txHash ? ` tx=${evt.txHash.slice(0, 12)}...` : '';
          const rsn = evt.reason ? ` (${evt.reason})` : '';
          console.log(
            `  [${evt.status.padEnd(7)}] ${evt.chain} ${evt.address.slice(0, 10)}.. ${evt.kind}:${evt.symbol} $${evt.usd.toFixed(2)} (fee $${evt.feeUsd.toFixed(2)})${tx}${rsn}`
          );
        }
      },
    });

    console.log('\n=== SUMMARY ===');
    console.log(
      JSON.stringify(
        {
          mode: report.mode,
          totals: report.totals,
          byEcosystem: report.byEcosystem,
          actionsCount: report.actions.length,
        },
        null,
        2
      )
    );
    if (args.flags.out) {
      fs.mkdirSync(path.dirname(path.resolve(args.flags.out)), { recursive: true });
      fs.writeFileSync(args.flags.out, JSON.stringify(report, null, 2));
      console.log(`Saved full report to ${args.flags.out}`);
    }
    return;
  }

  console.log(`DustZero Farm Engine CLI (100% local, zero keys leave your machine)

Commands:
  encrypt   Encrypt plaintext keys.txt with AES-256-GCM + scrypt
            node engine/cli.js encrypt --in ./vault/keys.txt --out ./vault/farm-vault.enc --password <pw>
  preview   Derive & display PUBLIC addresses only from a vault
            node engine/cli.js preview --vault ./vault/farm-vault.enc
  scan      Read-only balance + DeFi + rent scan across 7 ecosystems
            node engine/cli.js scan --vault ./vault/farm-vault.enc --config ./engine/farm.example.json
  dry-run   Full simulation with LIVE Relay/Gas.zip/Jupiter/DeFi quotes (ZERO txs broadcast)
            node engine/cli.js dry-run --vault ./vault/farm-vault.enc --config ./farm.json [--limit 10]
  execute   Broadcast full multi-chain cleanup (requires --confirm SWEEP)
            node engine/cli.js execute --vault ./vault/farm-vault.enc --config ./farm.json --confirm SWEEP
`);
}

main().catch((err) => {
  console.error('Error:', err?.message || err);
  process.exit(1);
});

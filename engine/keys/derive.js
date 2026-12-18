import { mnemonicToSeedSync } from '@scure/bip39';
import { HDKey } from '@scure/bip32';
import { secp256k1 } from '@noble/curves/secp256k1';
import { hmac } from '@noble/hashes/hmac';
import { sha512 } from '@noble/hashes/sha512';
import { sha256 } from '@noble/hashes/sha256';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { bech32, bech32m } from 'bech32';
import bs58 from 'bs58';
import { privateKeyToAccount } from 'viem/accounts';
import { Keypair as SolanaKeypair } from '@solana/web3.js';
import { Ed25519Keypair as SuiEd25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Secp256k1Keypair as SuiSecp256k1Keypair } from '@mysten/sui/keypairs/secp256k1';
import { Secp256r1Keypair as SuiSecp256r1Keypair } from '@mysten/sui/keypairs/secp256r1';
import { decodeSuiPrivateKey } from '@mysten/sui/cryptography';
import { Account as AptosAccount, Ed25519PrivateKey as AptosEd25519PrivateKey } from '@aptos-labs/ts-sdk';

export const COSMOS_PREFIXES_118 = [
  { chain: 'cosmoshub', prefix: 'cosmos' },
  { chain: 'osmosis', prefix: 'osmo' },
  { chain: 'celestia', prefix: 'celestia' },
  { chain: 'neutron', prefix: 'neutron' },
  { chain: 'stride', prefix: 'stride' },
  { chain: 'stargaze', prefix: 'stars' },
  { chain: 'akash', prefix: 'akash' },
  { chain: 'juno', prefix: 'juno' },
  { chain: 'kujira', prefix: 'kujira' },
  { chain: 'sei', prefix: 'sei' },
  { chain: 'saga', prefix: 'saga' },
  { chain: 'axelar', prefix: 'axelar' },
  { chain: 'noble', prefix: 'noble' },
];

export const COSMOS_PREFIXES_ETH = [
  { chain: 'injective', prefix: 'inj' },
  { chain: 'dymension', prefix: 'dym' },
];

function utf8(str) {
  return new TextEncoder().encode(str);
}

function concatBytes(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function bytesToHex(bytes) {
  return '0x' + Buffer.from(bytes).toString('hex');
}

function hexToBytes(hex) {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  return Uint8Array.from(Buffer.from(clean, 'hex'));
}

function bytesToBigInt(bytes) {
  return BigInt('0x' + Buffer.from(bytes).toString('hex'));
}

function hash160(bytes) {
  return ripemd160(sha256(bytes));
}

function base58CheckEncode(payload) {
  const checksum = sha256(sha256(payload)).slice(0, 4);
  return bs58.encode(concatBytes(payload, checksum));
}

/**
 * SLIP-0010 Ed25519 hierarchical hardened key derivation (Solana, Sui, Aptos).
 */
export function deriveEd25519Slip0010(seedBytes, path) {
  let I = hmac(sha512, utf8('ed25519 seed'), seedBytes);
  let key = I.slice(0, 32);
  let chainCode = I.slice(32);

  const segments = path
    .replace(/^m\/?/, '')
    .split('/')
    .filter(Boolean);

  for (const seg of segments) {
    const idx = parseInt(seg.replace("'", ''), 10);
    const hardened = (idx + 0x80000000) >>> 0;
    const indexBytes = new Uint8Array(4);
    new DataView(indexBytes.buffer).setUint32(0, hardened, false);
    const data = concatBytes(new Uint8Array([0]), key, indexBytes);
    I = hmac(sha512, chainCode, data);
    key = I.slice(0, 32);
    chainCode = I.slice(32);
  }
  return key;
}

/**
 * Bitcoin BIP-84 (bc1q), BIP-86 Taproot (bc1p), BIP-49 (3...), BIP-44 (1...) from a 32-byte secp256k1 privkey.
 */
export function btcAddressesFromPrivKey(privBytes, opts = {}) {
  const pubCompressed = secp256k1.getPublicKey(privBytes, true);
  const h160 = hash160(pubCompressed);

  // Native SegWit P2WPKH (bc1q...)
  const p2wpkh = bech32.encode('bc', [0, ...bech32.toWords(h160)]);

  // Taproot P2TR (bc1p...) per BIP-341 / BIP-86
  let point = secp256k1.ProjectivePoint.fromPrivateKey(privBytes);
  if (!point.hasEvenY()) {
    point = point.negate();
  }
  const internalXOnly = point.toRawBytes(true).slice(1);
  const tagHash = sha256(utf8('TapTweak'));
  const tweak = bytesToBigInt(sha256(concatBytes(tagHash, tagHash, internalXOnly))) % secp256k1.CURVE.n;
  const outputPoint = point.add(secp256k1.ProjectivePoint.BASE.multiply(tweak));
  const outputXOnly = outputPoint.toRawBytes(true).slice(1);
  const p2tr = bech32m.encode('bc', [1, ...bech32m.toWords(outputXOnly)]);

  // Nested SegWit P2SH-P2WPKH (3...)
  const redeemScript = concatBytes(new Uint8Array([0x00, 0x14]), h160);
  const p2shP2wpkh = base58CheckEncode(concatBytes(new Uint8Array([0x05]), hash160(redeemScript)));

  // Legacy P2PKH (1...)
  const pubForLegacy = opts.uncompressed ? secp256k1.getPublicKey(privBytes, false) : pubCompressed;
  const p2pkh = base58CheckEncode(concatBytes(new Uint8Array([0x00]), hash160(pubForLegacy)));

  return { p2wpkh, p2tr, p2shP2wpkh, p2pkh };
}

function cosmosBech32FromSecp256k1Priv(privBytes, prefix) {
  const pubCompressed = secp256k1.getPublicKey(privBytes, true);
  const h160 = hash160(pubCompressed);
  return bech32.encode(prefix, bech32.toWords(h160));
}

function cosmosBech32FromEvmAddr(evmAddress, prefix) {
  const addrBytes = hexToBytes(evmAddress);
  return bech32.encode(prefix, bech32.toWords(addrBytes));
}

/**
 * Derive all wallet candidates across EVM, Solana, Sui, Aptos, Cosmos, and Bitcoin
 * from a single parsed key entry.
 */
export function deriveAllFromEntry(entry, opts = {}) {
  const evmCount = opts.evmAccountCount ?? 3;
  const solCount = opts.solanaAccountCount ?? 2;
  const suiCount = opts.suiAccountCount ?? 1;
  const aptosCount = opts.aptosAccountCount ?? 1;

  const result = {
    keyId: entry.id,
    line: entry.line,
    label: entry.label,
    kind: entry.kind,
    evm: [],
    solana: [],
    sui: [],
    aptos: [],
    cosmos: [],
    btc: [],
  };

  if (entry.kind === 'mnemonic') {
    const seed = mnemonicToSeedSync(entry.secret);
    const root = HDKey.fromMasterSeed(seed);

    // 1. EVM: m/44'/60'/0'/0/i
    for (let i = 0; i < evmCount; i++) {
      const path = `m/44'/60'/0'/0/${i}`;
      const child = root.derive(path);
      const privHex = bytesToHex(child.privateKey);
      const account = privateKeyToAccount(privHex);
      result.evm.push({
        address: account.address,
        path,
        privateKey: privHex,
        keyId: entry.id,
        label: entry.label,
      });

      // Ethsecp256k1 Cosmos chains (Injective, Dymension) for index 0
      if (i === 0) {
        for (const c of COSMOS_PREFIXES_ETH) {
          result.cosmos.push({
            chain: c.chain,
            prefix: c.prefix,
            address: cosmosBech32FromEvmAddr(account.address, c.prefix),
            path,
            algo: 'ethsecp256k1',
            privateKey: privHex,
            mnemonic: entry.secret,
            keyId: entry.id,
            label: entry.label,
          });
        }
      }
    }

    // 2. Solana: Phantom/Backpack standard m/44'/501'/i'/0' + legacy m/44'/501'/0'
    const seenSol = new Set();
    const solPaths = [];
    for (let i = 0; i < solCount; i++) solPaths.push(`m/44'/501'/${i}'/0'`);
    solPaths.push(`m/44'/501'/0'`);
    for (const path of solPaths) {
      const priv32 = deriveEd25519Slip0010(seed, path);
      const kp = SolanaKeypair.fromSeed(priv32);
      const address = kp.publicKey.toBase58();
      if (seenSol.has(address)) continue;
      seenSol.add(address);
      result.solana.push({
        address,
        path,
        secretKey: kp.secretKey,
        keyId: entry.id,
        label: entry.label,
      });
    }

    // 3. Sui: m/44'/784'/0'/0'/i'
    for (let i = 0; i < suiCount; i++) {
      const path = `m/44'/784'/0'/0'/${i}'`;
      const priv32 = deriveEd25519Slip0010(seed, path);
      const kp = SuiEd25519Keypair.fromSecretKey(priv32);
      result.sui.push({
        address: kp.getPublicKey().toSuiAddress(),
        path,
        keypair: kp,
        keyId: entry.id,
        label: entry.label,
      });
    }

    // 4. Aptos: m/44'/637'/0'/0'/i'
    for (let i = 0; i < aptosCount; i++) {
      const path = `m/44'/637'/0'/0'/${i}'`;
      const priv32 = deriveEd25519Slip0010(seed, path);
      const pk = new AptosEd25519PrivateKey(priv32);
      const acc = AptosAccount.fromPrivateKey({ privateKey: pk });
      result.aptos.push({
        address: acc.accountAddress.toStringLong(),
        path,
        account: acc,
        keyId: entry.id,
        label: entry.label,
      });
    }

    // 5. Cosmos standard secp256k1 (Keplr): m/44'/118'/0'/0/0
    const cosmosPath = `m/44'/118'/0'/0/0`;
    const cosmosChild = root.derive(cosmosPath);
    const cosmosPrivHex = bytesToHex(cosmosChild.privateKey);
    for (const c of COSMOS_PREFIXES_118) {
      result.cosmos.push({
        chain: c.chain,
        prefix: c.prefix,
        address: cosmosBech32FromSecp256k1Priv(cosmosChild.privateKey, c.prefix),
        path: cosmosPath,
        algo: 'secp256k1',
        privateKey: cosmosPrivHex,
        mnemonic: entry.secret,
        keyId: entry.id,
        label: entry.label,
      });
    }

    // 6. Bitcoin: BIP-84 (bc1q), BIP-86 (bc1p), BIP-49 (3...), BIP-44 (1...)
    const b84 = root.derive(`m/84'/0'/0'/0/0`);
    const b86 = root.derive(`m/86'/0'/0'/0/0`);
    const b49 = root.derive(`m/49'/0'/0'/0/0`);
    const b44 = root.derive(`m/44'/0'/0'/0/0`);
    result.btc.push(
      { address: btcAddressesFromPrivKey(b84.privateKey).p2wpkh, format: 'p2wpkh (bc1q)', path: `m/84'/0'/0'/0/0`, privateKeyBytes: b84.privateKey, keyId: entry.id, label: entry.label },
      { address: btcAddressesFromPrivKey(b86.privateKey).p2tr, format: 'p2tr (bc1p)', path: `m/86'/0'/0'/0/0`, privateKeyBytes: b86.privateKey, keyId: entry.id, label: entry.label },
      { address: btcAddressesFromPrivKey(b49.privateKey).p2shP2wpkh, format: 'p2sh-p2wpkh (3...)', path: `m/49'/0'/0'/0/0`, privateKeyBytes: b49.privateKey, keyId: entry.id, label: entry.label },
      { address: btcAddressesFromPrivKey(b44.privateKey).p2pkh, format: 'p2pkh (1...)', path: `m/44'/0'/0'/0/0`, privateKeyBytes: b44.privateKey, keyId: entry.id, label: entry.label },
    );
  } else if (entry.kind === 'raw_hex') {
    const privBytes = hexToBytes(entry.secret);

    // Candidate 1: EVM
    try {
      const evmAcc = privateKeyToAccount(entry.secret);
      result.evm.push({
        address: evmAcc.address,
        path: 'raw_hex',
        privateKey: entry.secret,
        keyId: entry.id,
        label: entry.label,
      });
      // Ethsecp256k1 Cosmos
      for (const c of COSMOS_PREFIXES_ETH) {
        result.cosmos.push({
          chain: c.chain,
          prefix: c.prefix,
          address: cosmosBech32FromEvmAddr(evmAcc.address, c.prefix),
          path: 'raw_hex',
          algo: 'ethsecp256k1',
          privateKey: entry.secret,
          keyId: entry.id,
          label: entry.label,
        });
      }
    } catch {
      // invalid secp256k1 scalar
    }

    // Candidate 2: Cosmos secp256k1
    try {
      for (const c of COSMOS_PREFIXES_118) {
        result.cosmos.push({
          chain: c.chain,
          prefix: c.prefix,
          address: cosmosBech32FromSecp256k1Priv(privBytes, c.prefix),
          path: 'raw_hex',
          algo: 'secp256k1',
          privateKey: entry.secret,
          keyId: entry.id,
          label: entry.label,
        });
      }
    } catch {
      // ignore
    }

    // Candidate 3: Sui Ed25519
    try {
      const suiKp = SuiEd25519Keypair.fromSecretKey(privBytes);
      result.sui.push({
        address: suiKp.getPublicKey().toSuiAddress(),
        path: 'raw_hex',
        keypair: suiKp,
        keyId: entry.id,
        label: entry.label,
      });
    } catch {
      // ignore
    }

    // Candidate 4: Aptos Ed25519
    try {
      const aptPk = new AptosEd25519PrivateKey(privBytes);
      const aptAcc = AptosAccount.fromPrivateKey({ privateKey: aptPk });
      result.aptos.push({
        address: aptAcc.accountAddress.toStringLong(),
        path: 'raw_hex',
        account: aptAcc,
        keyId: entry.id,
        label: entry.label,
      });
    } catch {
      // ignore
    }

    // Candidate 5: Solana (32-byte seed)
    try {
      const solKp = SolanaKeypair.fromSeed(privBytes);
      result.solana.push({
        address: solKp.publicKey.toBase58(),
        path: 'raw_hex',
        secretKey: solKp.secretKey,
        keyId: entry.id,
        label: entry.label,
      });
    } catch {
      // ignore
    }
  } else if (entry.kind === 'sui_bech32') {
    const decoded = decodeSuiPrivateKey(entry.secret);
    let kp;
    if (decoded.schema === 'ED25519') {
      kp = SuiEd25519Keypair.fromSecretKey(decoded.secretKey);
    } else if (decoded.schema === 'Secp256k1') {
      kp = SuiSecp256k1Keypair.fromSecretKey(decoded.secretKey);
    } else if (decoded.schema === 'Secp256r1') {
      kp = SuiSecp256r1Keypair.fromSecretKey(decoded.secretKey);
    }
    if (kp) {
      result.sui.push({
        address: kp.getPublicKey().toSuiAddress(),
        path: `sui_bech32:${decoded.schema}`,
        keypair: kp,
        keyId: entry.id,
        label: entry.label,
      });
    }
  } else if (entry.kind === 'aptos_hex') {
    const privBytes = hexToBytes(entry.secret);
    const pk = new AptosEd25519PrivateKey(privBytes);
    const acc = AptosAccount.fromPrivateKey({ privateKey: pk });
    result.aptos.push({
      address: acc.accountAddress.toStringLong(),
      path: 'aptos_ed25519',
      account: acc,
      keyId: entry.id,
      label: entry.label,
    });
  } else if (entry.kind === 'solana_secret') {
    const kp = SolanaKeypair.fromSecretKey(entry.secretBytes);
    result.solana.push({
      address: kp.publicKey.toBase58(),
      path: 'solana_secret',
      secretKey: kp.secretKey,
      keyId: entry.id,
      label: entry.label,
    });
  } else if (entry.kind === 'btc_wif') {
    const privBytes = hexToBytes(entry.secretHex);
    const addrs = btcAddressesFromPrivKey(privBytes, { uncompressed: !entry.compressed });
    result.btc.push(
      { address: addrs.p2wpkh, format: 'p2wpkh (bc1q)', path: 'btc_wif', privateKeyBytes: privBytes, keyId: entry.id, label: entry.label },
      { address: addrs.p2tr, format: 'p2tr (bc1p)', path: 'btc_wif', privateKeyBytes: privBytes, keyId: entry.id, label: entry.label },
      { address: addrs.p2shP2wpkh, format: 'p2sh-p2wpkh (3...)', path: 'btc_wif', privateKeyBytes: privBytes, keyId: entry.id, label: entry.label },
      { address: addrs.p2pkh, format: 'p2pkh (1...)', path: 'btc_wif', privateKeyBytes: privBytes, keyId: entry.id, label: entry.label },
    );
  }

  return result;
}

/**
 * Build a deduplicated multi-chain wallet index from all parsed key entries.
 */
export function buildWalletIndex(entries, opts = {}) {
  const index = {
    entriesCount: entries.length,
    evm: new Map(),     // lowercase addr -> record
    solana: new Map(),  // base58 addr -> record
    sui: new Map(),     // lowercase addr -> record
    aptos: new Map(),   // lowercase normalized 64-hex addr -> record
    cosmos: new Map(),  // lowercase bech32 addr -> record
    btc: new Map(),     // exact addr -> record
    byAddress: new Map(), // normalized lookup key -> { ecosystem, ... }
  };

  const add = (map, key, ecosystem, rec) => {
    if (!map.has(key)) {
      map.set(key, rec);
      index.byAddress.set(key, { ecosystem, ...rec });
    }
  };

  for (const entry of entries) {
    const derived = deriveAllFromEntry(entry, opts);
    for (const r of derived.evm) add(index.evm, r.address.toLowerCase(), 'evm', r);
    for (const r of derived.solana) add(index.solana, r.address, 'solana', r);
    for (const r of derived.sui) add(index.sui, normalizeHexAddr(r.address), 'sui', r);
    for (const r of derived.aptos) add(index.aptos, normalizeHexAddr(r.address), 'aptos', r);
    for (const r of derived.cosmos) add(index.cosmos, r.address.toLowerCase(), 'cosmos', r);
    for (const r of derived.btc) add(index.btc, r.address, 'btc', r);
  }

  return index;
}

export function normalizeHexAddr(addr) {
  if (!addr) return '';
  const clean = addr.toLowerCase().replace(/^0x/, '');
  if (clean.length === 40) return '0x' + clean;
  if (clean.length <= 64 && /^[0-9a-f]+$/.test(clean)) {
    return '0x' + clean.padStart(64, '0');
  }
  return addr.toLowerCase();
}

export function lookupAddressInIndex(index, rawAddr) {
  const trimmed = rawAddr.trim();
  const matches = [];
  const lower = trimmed.toLowerCase();

  if (index.solana.has(trimmed)) matches.push({ ecosystem: 'solana', ...index.solana.get(trimmed) });
  if (index.btc.has(trimmed)) matches.push({ ecosystem: 'btc', ...index.btc.get(trimmed) });
  if (index.cosmos.has(lower)) matches.push({ ecosystem: 'cosmos', ...index.cosmos.get(lower) });

  if (/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    if (index.evm.has(lower)) matches.push({ ecosystem: 'evm', ...index.evm.get(lower) });
  } else if (/^0x[0-9a-fA-F]{1,64}$/.test(trimmed)) {
    const norm = normalizeHexAddr(trimmed);
    if (index.sui.has(norm)) matches.push({ ecosystem: 'sui', ...index.sui.get(norm) });
    if (index.aptos.has(norm)) matches.push({ ecosystem: 'aptos', ...index.aptos.get(norm) });
  }

  return matches;
}

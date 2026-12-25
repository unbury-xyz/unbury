import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Stronger default scrypt cost for newly encrypted vaults (N=131072 -> ~128 MB RAM).
const SCRYPT_N = 131072;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
// Legacy defaults preserved for existing v1 vaults written before `kdfParams` header was added.
const LEGACY_SCRYPT_N = 16384;
const LEGACY_SCRYPT_R = 8;
const LEGACY_SCRYPT_P = 1;
const KEY_LEN = 32;

function resolveScryptParams(kdfParams) {
  if (!kdfParams || typeof kdfParams !== 'object') {
    return { N: LEGACY_SCRYPT_N, r: LEGACY_SCRYPT_R, p: LEGACY_SCRYPT_P };
  }
  const N = Number(kdfParams.N);
  const r = Number(kdfParams.r);
  const p = Number(kdfParams.p);
  const isPowerOfTwo = Number.isInteger(N) && N >= 16384 && N <= 1048576 && (N & (N - 1)) === 0;
  if (!isPowerOfTwo || !Number.isInteger(r) || r < 1 || r > 32 || !Number.isInteger(p) || p < 1 || p > 16) {
    throw new Error('Unsupported or invalid vault KDF parameters.');
  }
  return { N, r, p };
}

function deriveVaultKey(password, salt, { N, r, p }) {
  // Node.js scrypt requires maxmem > 128 * N * r; allocate 256 * N * r headroom for N=131072+
  const maxmem = Math.max(64 * 1024 * 1024, 256 * N * r);
  return crypto.scryptSync(password, salt, KEY_LEN, { N, r, p, maxmem });
}

/**
 * Encrypts plaintext seed/key vault with AES-256-GCM + scrypt KDF (N=131072, r=8, p=1).
 * Stores `{ kdfParams: { N, r, p } }` in the header while remaining compatible with legacy v1 vaults.
 * Zero external dependencies — built purely on Node.js `node:crypto`.
 */
export function encryptVault(plainText, password) {
  if (typeof plainText !== 'string' || !plainText.trim()) {
    throw new Error('Cannot encrypt an empty vault.');
  }
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('Vault password must be at least 8 characters.');
  }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const kdfParams = { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P };
  const key = deriveVaultKey(password, salt, kdfParams);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return JSON.stringify(
    {
      v: 1,
      alg: 'aes-256-gcm',
      kdf: 'scrypt',
      kdfParams,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64'),
    },
    null,
    2
  );
}

/**
 * Decrypts a DustZero AES-256-GCM encrypted vault JSON string.
 * Supports both modern `N=131072` vaults (via `kdfParams` header) and legacy `N=16384` vaults.
 * Throws cleanly on wrong password or tampered ciphertext.
 */
export function decryptVault(blobString, password) {
  if (typeof password !== 'string' || !password) {
    throw new Error('Password is required to unlock vault.');
  }
  let parsed;
  try {
    parsed = typeof blobString === 'string' ? JSON.parse(blobString) : blobString;
  } catch {
    throw new Error('Invalid encrypted vault format.');
  }
  if (!parsed || parsed.v !== 1 || !parsed.salt || !parsed.iv || !parsed.tag || !parsed.data) {
    throw new Error('Unsupported or corrupted vault file.');
  }

  const salt = Buffer.from(parsed.salt, 'base64');
  const iv = Buffer.from(parsed.iv, 'base64');
  const tag = Buffer.from(parsed.tag, 'base64');
  const data = Buffer.from(parsed.data, 'base64');

  const kdfParams = resolveScryptParams(parsed.kdfParams);
  const key = deriveVaultKey(password, salt, kdfParams);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Atomically writes an encrypted vault file using a chmod-0600 sibling temp file + renameSync
 * so interrupted writes can never leave a truncated or half-written vault on disk.
 */
export function writeVaultFileAtomic(filePath, content) {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(resolved)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  try {
    fs.writeFileSync(tmpPath, content, { mode: 0o600, flag: 'wx' });
    fs.chmodSync(tmpPath, 0o600);
    fs.renameSync(tmpPath, resolved);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function isEncryptedVaultBlob(text) {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return false;
  try {
    const p = JSON.parse(trimmed);
    return p?.v === 1 && p?.alg === 'aes-256-gcm' && Boolean(p?.salt && p?.iv && p?.tag && p?.data);
  } catch {
    return false;
  }
}

import crypto from 'node:crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;

/**
 * Encrypts plaintext seed/key vault with AES-256-GCM + scrypt KDF.
 * Returns a portable JSON string `{ v: 1, salt, iv, tag, data }` (base64).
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
  const key = crypto.scryptSync(password, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return JSON.stringify(
    {
      v: 1,
      alg: 'aes-256-gcm',
      kdf: 'scrypt',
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

  const key = crypto.scryptSync(password, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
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

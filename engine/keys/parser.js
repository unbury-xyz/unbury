import fs from 'node:fs';
import { validateMnemonic } from '@scure/bip39';
import { wordlist as englishWordlist } from '@scure/bip39/wordlists/english';
import bs58 from 'bs58';
import { sha256 } from '@noble/hashes/sha256';
import { bech32 } from 'bech32';

const WORD_SET = new Set(englishWordlist);

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function decodeBase58Check(str) {
  try {
    const raw = bs58.decode(str);
    if (raw.length < 5) return null;
    const payload = raw.slice(0, raw.length - 4);
    const checksum = raw.slice(raw.length - 4);
    const hash = sha256(sha256(payload));
    if (!bytesEqual(checksum, hash.slice(0, 4))) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseBitcoinWif(token) {
  if (!/^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(token)) return null;
  const payload = decodeBase58Check(token);
  if (!payload) return null;
  if (payload[0] !== 0x80) return null;
  if (payload.length === 33) {
    return { privateKey: payload.slice(1, 33), compressed: false };
  }
  if (payload.length === 34 && payload[33] === 0x01) {
    return { privateKey: payload.slice(1, 33), compressed: true };
  }
  return null;
}

function extractSingleBip39Word(line) {
  const cleaned = line
    .trim()
    .replace(/^\d{1,2}\s*[\.\)\-:]\s*/, '')
    .replace(/^\d{1,2}\s+/, '')
    .replace(/["'`,;]+/g, '')
    .trim()
    .toLowerCase();
  if (cleaned && /^[a-z]+$/.test(cleaned) && WORD_SET.has(cleaned)) return cleaned;
  return null;
}

function tryExtractMnemonic(line) {
  // Strip quotes, numbering ("1. word 2. word"), and common CSV/pipe separators, scan for longest valid 12/15/18/21/24-word BIP39 sequence
  const cleaned = line
    .replace(/["'`]/g, ' ')
    .replace(/[|,;\t]/g, ' ')
    .replace(/(?:^|\s)\d{1,2}\s*[\.\)\-:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(' ').map((w) => w.toLowerCase());
  const validLengths = [24, 21, 18, 15, 12];

  for (const len of validLengths) {
    if (words.length < len) continue;
    for (let i = 0; i <= words.length - len; i++) {
      let allInWordlist = true;
      for (let j = 0; j < len; j++) {
        if (!WORD_SET.has(words[i + j])) {
          allInWordlist = false;
          break;
        }
      }
      if (!allInWordlist) continue;
      const candidate = words.slice(i, i + len).join(' ');
      if (validateMnemonic(candidate, englishWordlist)) {
        const before = words.slice(0, i).join(' ').trim();
        return { mnemonic: candidate, prefixLabel: before };
      }
    }
  }
  return null;
}

function extractLabel(line, matchedText) {
  const without = line.replace(matchedText, ' ').replace(/[|,;\t#]+/g, ' ').trim();
  const tokens = without
    .split(/\s+/)
    .filter((t) => t.length > 0 && t.length <= 40 && !/^0x[0-9a-fA-F]{40,}$/.test(t));
  if (!tokens.length) return '';
  return tokens.slice(0, 3).join('_').slice(0, 48);
}

/**
 * Parse a messy text/CSV file of mixed seed phrases and private keys.
 * Returns normalized entries with safe IDs (never leak raw secrets in reports!).
 */
export function parseKeysText(content) {
  const lines = content.split(/\r?\n/);
  const entries = [];
  const seen = new Set();
  let pendingLabel = '';

  const sanitizePendingLabel = (line) => {
    const cleaned = line.replace(/^[\s#/*\-:>]+/, '').replace(/[|,;\t]+/g, ' ').trim();
    if (!cleaned || cleaned.length > 48) return '';
    if (cleaned.includes('...') || /suiprivkey|ed25519/i.test(cleaned)) return '';
    // Never capture hex keys, long base58 strings, or partial BIP-39 word runs as a label
    if (/[0-9a-fA-F]{32,}/.test(cleaned) || /[1-9A-HJ-NP-Za-km-z]{36,}/.test(cleaned)) return '';
    const words = cleaned.split(/\s+/);
    if (words.length > 5) return '';
    const bip39Matches = words.filter((w) => WORD_SET.has(w.toLowerCase())).length;
    if (words.length >= 4 && bip39Matches >= 4) return '';
    return cleaned.replace(/\s+/g, '_').slice(0, 40);
  };

  const isPureIndexLine = (line) => /^\d{1,2}\s*[\.\)\-:]?$/.test(line.trim());

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const rawLine = lines[idx].trim();
    if (!rawLine) {
      // Keep pendingLabel if the very next non-empty line starts a numbered vertical seed ("1.")
      const nextNonEmpty = lines.slice(idx + 1).find((l) => l.trim());
      if (!nextNonEmpty || !isPureIndexLine(nextNonEmpty)) pendingLabel = '';
      continue;
    }
    if (isPureIndexLine(rawLine)) {
      continue;
    }
    if (rawLine.startsWith('#') || rawLine.startsWith('//')) {
      // Allow short comment headers unless they look like template instructions
      const cand = sanitizePendingLabel(rawLine);
      if (cand && !/^(формат|пример|ключ|файл|очищено|wallet|example)/i.test(cand)) {
        pendingLabel = cand;
      }
      continue;
    }

    // 0. Vertical / multi-line BIP-39 Mnemonic (12 or 24 words stacked 1 word per line, optionally with "1." index lines between them)
    const firstVertWord = extractSingleBip39Word(rawLine);
    if (firstVertWord) {
      const vertWords = [firstVertWord];
      let look = idx + 1;
      let lastMatchedLineIdx = idx;
      while (look < lines.length && vertWords.length < 24) {
        const lTrim = lines[look].trim();
        if (!lTrim || isPureIndexLine(lTrim)) {
          look++;
          continue;
        }
        const w = extractSingleBip39Word(lTrim);
        if (!w) break;
        vertWords.push(w);
        lastMatchedLineIdx = look;
        look++;
      }
      let matchedVertLen = 0;
      for (const vLen of [24, 21, 18, 15, 12]) {
        if (vertWords.length >= vLen && validateMnemonic(vertWords.slice(0, vLen).join(' '), englishWordlist)) {
          matchedVertLen = vLen;
          break;
        }
      }
      if (matchedVertLen > 0) {
        const candidate = vertWords.slice(0, matchedVertLen).join(' ');
        const fp = `mnemonic:${candidate}`;
        if (!seen.has(fp)) {
          seen.add(fp);
          entries.push({
            id: `key#${lineNum}`,
            line: lineNum,
            label: pendingLabel || `line_${lineNum}`,
            kind: 'mnemonic',
            secret: candidate,
          });
        }
        // Advance idx to the exact line of the matchedVertLen-th word
        let seenWords = 1;
        let adv = idx;
        while (seenWords < matchedVertLen && adv + 1 < lines.length) {
          adv++;
          const lt = lines[adv].trim();
          if (!lt || isPureIndexLine(lt)) continue;
          if (extractSingleBip39Word(lt)) seenWords++;
        }
        idx = Math.min(adv, lastMatchedLineIdx);
        pendingLabel = '';
        continue;
      }
    }

    // 1. BIP-39 Mnemonic (12 / 15 / 18 / 21 / 24 words)
    const mn = tryExtractMnemonic(rawLine);
    if (mn) {
      const fingerprint = `mnemonic:${mn.mnemonic}`;
      if (!seen.has(fingerprint)) {
        seen.add(fingerprint);
        const label = mn.prefixLabel
          ? mn.prefixLabel.replace(/\s+/g, '_').slice(0, 40)
          : (pendingLabel || `line_${lineNum}`);
        entries.push({
          id: `key#${lineNum}`,
          line: lineNum,
          label,
          kind: 'mnemonic',
          secret: mn.mnemonic,
        });
      }
      pendingLabel = '';
      continue;
    }

    // 2. Solana JSON byte array [12, 34, ..., 255] (64 bytes)
    const arrMatch = rawLine.match(/\[\s*(\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/);
    if (arrMatch) {
      try {
        const nums = JSON.parse(arrMatch[0]);
        if (Array.isArray(nums) && nums.length === 64 && nums.every((n) => n >= 0 && n <= 255)) {
          const bytes = Uint8Array.from(nums);
          const b58 = bs58.encode(bytes);
          const fp = `solana_b58:${b58}`;
          if (!seen.has(fp)) {
            seen.add(fp);
            entries.push({
              id: `key#${lineNum}`,
              line: lineNum,
              label: extractLabel(rawLine, arrMatch[0]) || `line_${lineNum}`,
              kind: 'solana_secret',
              secret: b58,
              secretBytes: bytes,
            });
          }
          continue;
        }
      } catch {
        // fall through
      }
    }

    // Split line into tokens for single-token keys
    const tokens = rawLine
      .replace(/["'`]/g, ' ')
      .split(/[\s,;|]+/)
      .filter(Boolean);

    let matchedOnLine = false;

    for (const tok of tokens) {
      // 3. Sui bech32 private key (suiprivkey1...)
      if (/^suiprivkey1[0-9a-z]+$/i.test(tok)) {
        try {
          bech32.decode(tok.toLowerCase());
          const fp = `sui_bech32:${tok}`;
          if (!seen.has(fp)) {
            seen.add(fp);
            entries.push({
              id: `key#${lineNum}`,
              line: lineNum,
              label: extractLabel(rawLine, tok) || `line_${lineNum}`,
              kind: 'sui_bech32',
              secret: tok,
            });
          }
          matchedOnLine = true;
          continue;
        } catch {
          // invalid bech32
        }
      }

      // 4. Aptos AIP-80 private key (ed25519-priv-0x...)
      const aptMatch = tok.match(/^ed25519-priv-(0x[0-9a-fA-F]{64})$/i);
      if (aptMatch) {
        const hex = aptMatch[1].toLowerCase();
        const fp = `aptos_ed25519:${hex}`;
        if (!seen.has(fp)) {
          seen.add(fp);
          entries.push({
            id: `key#${lineNum}`,
            line: lineNum,
            label: extractLabel(rawLine, tok) || `line_${lineNum}`,
            kind: 'aptos_hex',
            secret: hex,
          });
        }
        matchedOnLine = true;
        continue;
      }

      // 5. Bitcoin WIF (K..., L..., 5...)
      const wif = parseBitcoinWif(tok);
      if (wif) {
        const hex = '0x' + Buffer.from(wif.privateKey).toString('hex');
        const fp = `btc_wif:${hex}`;
        if (!seen.has(fp)) {
          seen.add(fp);
          entries.push({
            id: `key#${lineNum}`,
            line: lineNum,
            label: extractLabel(rawLine, tok) || `line_${lineNum}`,
            kind: 'btc_wif',
            secret: tok,
            secretHex: hex,
            compressed: wif.compressed,
          });
        }
        matchedOnLine = true;
        continue;
      }

      // 6. Solana 64-byte Base58 secret key (typically 84-90 chars)
      if (/^[1-9A-HJ-NP-Za-km-z]{80,96}$/.test(tok)) {
        try {
          const decoded = bs58.decode(tok);
          if (decoded.length === 64) {
            const fp = `solana_b58:${tok}`;
            if (!seen.has(fp)) {
              seen.add(fp);
              entries.push({
                id: `key#${lineNum}`,
                line: lineNum,
                label: extractLabel(rawLine, tok) || `line_${lineNum}`,
                kind: 'solana_secret',
                secret: tok,
                secretBytes: decoded,
              });
            }
            matchedOnLine = true;
            continue;
          }
        } catch {
          // not valid base58
        }
      }

      // 7. Raw 64-hex private key (0x... or plain 64 hex chars)
      // Note: Skip 40-hex EVM addresses automatically.
      const hexMatch = tok.match(/^(?:0x)?([0-9a-fA-F]{64})$/);
      if (hexMatch) {
        const hex = '0x' + hexMatch[1].toLowerCase();
        // Skip all-zero dummy keys
        if (/^0x0{64}$/.test(hex)) continue;
        const fp = `raw_hex:${hex}`;
        if (!seen.has(fp)) {
          seen.add(fp);
          entries.push({
            id: `key#${lineNum}`,
            line: lineNum,
            label: extractLabel(rawLine, tok) || pendingLabel || `line_${lineNum}`,
            kind: 'raw_hex',
            secret: hex,
          });
        }
        matchedOnLine = true;
        continue;
      }
    }

    if (matchedOnLine) {
      pendingLabel = '';
    } else {
      // Remember short human wallet headings placed directly above a seed/private key
      const cand = sanitizePendingLabel(rawLine);
      if (cand) pendingLabel = cand;
    }
  }

  return entries;
}

export function loadKeysFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Файл ключей не найден: ${filePath}\nСкопируй vault/keys.example.txt в vault/keys.txt и вставь свои ключи/сидки.`);
  }
  const text = fs.readFileSync(filePath, 'utf8');
  return parseKeysText(text);
}

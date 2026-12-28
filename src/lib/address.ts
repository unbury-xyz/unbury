import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import type { ParsedAddress } from "./types";

const EVM_REGEX = /^0x[a-fA-F0-9]{40}$/;
const EXPLICIT_HEX_REGEX = /^0x[a-fA-F0-9]{1,64}$/;
const HEX64_REGEX = /^0x[a-fA-F0-9]{50,64}$/;
const BTC_BECH32_REGEX = /^bc1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{38,62}$/i;
const BTC_LEGACY_REGEX = /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/;
const SOL_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const COSMOS_PREFIX_MAP: Record<string, string> = {
  cosmos1: "cosmoshub",
  celestia1: "celestia",
  osmo1: "osmosis",
  inj1: "injective",
  sei1: "sei",
  neutron1: "neutron",
};

export const STARKNET_FIELD_PRIME =
  0x0800000000000011000000000000000000000000000000000000000000000001n;

export function isValidStarknetFelt(hex: string): boolean {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(hex)) return false;
  try {
    return BigInt(hex) < STARKNET_FIELD_PRIME;
  } catch {
    return false;
  }
}

export function normalizeHex64Address(addr: string): string {
  const clean = addr.trim().toLowerCase().replace(/^0x/, "");
  return "0x" + clean.padStart(64, "0");
}

export function normalizeStarknetAddress(addr: string): string {
  return normalizeHex64Address(addr);
}

export function detectAddress(rawInput: string): ParsedAddress | null {
  const raw = rawInput.trim();
  if (!raw) return null;

  // Optional explicit prefixes: sui:0x..., apt:0x..., strk:0x...
  const lower = raw.toLowerCase();
  if (lower.startsWith("strk:") && isValidStarknetFelt(raw.slice(5))) {
    return {
      raw,
      normalized: normalizeHex64Address(raw.slice(5)),
      ecosystem: "starknet",
    };
  }
  if (lower.startsWith("sui:") && EXPLICIT_HEX_REGEX.test(raw.slice(4))) {
    return {
      raw,
      normalized: normalizeHex64Address(raw.slice(4)),
      ecosystem: "sui",
    };
  }
  if (lower.startsWith("apt:") && EXPLICIT_HEX_REGEX.test(raw.slice(4))) {
    return {
      raw,
      normalized: normalizeHex64Address(raw.slice(4)),
      ecosystem: "aptos",
    };
  }

  // 1. EVM (0x + 40 hex)
  if (EVM_REGEX.test(raw)) {
    return { raw, normalized: raw.toLowerCase(), ecosystem: "evm" };
  }

  // 2. 64-hex Move / Starknet (auto-probes Starknet + Sui + Aptos!)
  if (HEX64_REGEX.test(raw)) {
    return {
      raw,
      normalized: normalizeHex64Address(raw),
      ecosystem: "hex64",
    };
  }

  // 3. Bitcoin SegWit / Taproot (bc1q... / bc1p...)
  if (BTC_BECH32_REGEX.test(raw)) {
    return { raw, normalized: raw.toLowerCase(), ecosystem: "bitcoin" };
  }

  // 4. Cosmos IBC chains by bech32 prefix
  for (const [prefix, chainKey] of Object.entries(COSMOS_PREFIX_MAP)) {
    if (lower.startsWith(prefix) && /^[a-z0-9]{38,54}$/.test(lower)) {
      return {
        raw,
        normalized: lower,
        ecosystem: "cosmos",
        cosmosChainKey: chainKey,
      };
    }
  }

  // 5. Disambiguate Base58: Legacy/Nested-SegWit BTC (25 bytes) vs Solana Pubkey (32 bytes)
  if (BTC_LEGACY_REGEX.test(raw)) {
    try {
      const decoded = bs58.decode(raw);
      if (decoded.length === 25) {
        return { raw, normalized: raw, ecosystem: "bitcoin" };
      }
    } catch {
      // fall through to Solana check
    }
  }

  if (SOL_REGEX.test(raw)) {
    try {
      const decoded = bs58.decode(raw);
      if (decoded.length === 32) {
        const pk = new PublicKey(raw);
        return { raw, normalized: pk.toBase58(), ecosystem: "solana" };
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Parse arbitrary pasted text into validated public addresses across all 7 ecosystems.
 * Strictly blocks accidental seed phrases, raw EVM/Solana/BTC private keys, JSON keypair arrays, and xprv keys!
 */
export function parsePublicAddressList(text: string): {
  addresses: ParsedAddress[];
  rejectedCount: number;
  seedWarning: boolean;
} {
  const trimmed = text.trim();
  // Detect Solana CLI JSON keypair byte array e.g. [12, 234, 56, ...] (32..64 byte ints)
  const jsonKeypairArray = /\[\s*(?:\d{1,3}\s*,\s*){31,127}\d{1,3}\s*\]/.test(trimmed);

  const tokens = text
    .split(/[\s,;|\t\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const wordCount = tokens.filter((t) => /^[a-z]{3,10}$/.test(t.toLowerCase())).length;
  let secretKeyDetected = jsonKeypairArray;

  if (!secretKeyDetected) {
    for (const tok of tokens) {
      // Raw 64-hex EVM/Move private key WITHOUT 0x prefix (never a valid public address!)
      if (/^[a-fA-F0-9]{64}$/.test(tok)) {
        secretKeyDetected = true;
        break;
      }
      // Extended private keys / Nostr private keys
      if (/^(xprv|yprv|zprv|tprv|Lprv|nsec1)[a-zA-Z0-9]{20,}$/.test(tok)) {
        secretKeyDetected = true;
        break;
      }
      // 64-byte Base58 Solana private key (~85-90 chars) or Bitcoin WIF private key (0x80 prefix)
      if (/^[1-9A-HJ-NP-Za-km-z]{50,96}$/.test(tok)) {
        try {
          const decoded = bs58.decode(tok);
          if (decoded.length === 64) {
            secretKeyDetected = true;
            break;
          }
          if ((decoded.length === 37 || decoded.length === 38) && decoded[0] === 0x80) {
            secretKeyDetected = true;
            break;
          }
        } catch {
          // ignore non-base58 token
        }
      }
    }
  }

  const seedWarning = wordCount >= 11 || secretKeyDetected;

  const seen = new Set<string>();
  const addresses: ParsedAddress[] = [];
  let rejectedCount = 0;

  for (const tok of tokens) {
    const parsed = detectAddress(tok);
    if (!parsed) {
      if (tok.length > 6) rejectedCount++;
      continue;
    }
    const key = `${parsed.ecosystem}:${parsed.normalized}`;
    if (!seen.has(key)) {
      seen.add(key);
      addresses.push(parsed);
    }
  }

  // An unqualified Move address already requests all three probes.
  const auto = new Set(addresses.filter(a => a.ecosystem === "hex64").map(a => a.normalized));
  return { addresses: addresses.filter(a => a.ecosystem === "hex64" || !auto.has(a.normalized)), rejectedCount, seedWarning };
}

export function shortAddr(addr: string, head = 6, tail = 4): string {
  if (!addr || addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

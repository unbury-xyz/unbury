/**
 * Unbury — Single Source of Truth for Transparent Protocol & Integrator Fees
 * ============================================================================
 * Every fee is 100% open-source, deterministic, and shown to the user BEFORE
 * any wallet signature prompt. Self-hosters can set NEXT_PUBLIC_PROTOCOL_FEE_BPS=0.
 */

export interface FeeConfig {
  /** Flat fee on reclaimed Solana ATA rent & micro-sweeps in basis points (150 = 1.50%) */
  protocolFeeBps: number;
  /** Human-readable percentage string, e.g. "1.5%" */
  protocolFeePercent: string;
  /** User receives (10000 - protocolFeeBps) / 100 % */
  userSharePercent: string;
  /** Optional bridge/DEX integrator bps (0.20% = 20 bps) */
  integratorFeeBps: number;
  /** Treasury addresses (disabled automatically if left as zero/placeholder) */
  treasury: {
    evm: string;
    solana: string;
    starknet: string;
  };
  /** Official partner identifiers for LI.FI, AVNU, Jupiter, Relay */
  integrators: {
    lifi: string;
    avnuName: string;
    jupiterFeeAccount: string;
  };
}

const rawBps = Number(process.env.NEXT_PUBLIC_PROTOCOL_FEE_BPS ?? "150");
// Hard safety cap: protocol fee can NEVER exceed 5.00% (500 bps) even by misconfiguration
const protocolFeeBps = Number.isFinite(rawBps)
  ? Math.max(0, Math.min(500, Math.round(rawBps)))
  : 150;

const rawIntegratorBps = Number(process.env.NEXT_PUBLIC_INTEGRATOR_FEE_BPS ?? "50");
// Hard safety cap: native swap/bridge integrator fee can NEVER exceed 1.00% (100 bps)
const integratorFeeBps = Number.isFinite(rawIntegratorBps)
  ? Math.max(0, Math.min(100, Math.round(rawIntegratorBps)))
  : 50;

export const FEE_CONFIG: FeeConfig = {
  protocolFeeBps,
  protocolFeePercent: `${(protocolFeeBps / 100).toFixed(protocolFeeBps % 100 === 0 ? 0 : 1)}%`,
  userSharePercent: `${((10_000 - protocolFeeBps) / 100).toFixed(1)}%`,
  integratorFeeBps, // 0.50% default (configurable 0–1.00%) native fee baked into Relay / LI.FI / Jupiter quotes
  treasury: {
    evm: (process.env.NEXT_PUBLIC_TREASURY_EVM || "").trim(),
    solana: (process.env.NEXT_PUBLIC_TREASURY_SOL || "").trim(),
    starknet: (process.env.NEXT_PUBLIC_TREASURY_STARKNET || "").trim(),
  },
  integrators: {
    lifi: (process.env.NEXT_PUBLIC_LIFI_INTEGRATOR || "unbury").trim(),
    avnuName: (process.env.NEXT_PUBLIC_AVNU_INTEGRATOR_NAME || "unbury").trim(),
    jupiterFeeAccount: (process.env.NEXT_PUBLIC_JUPITER_FEE_ACCOUNT || "").trim(),
  },
};

const ZERO_EVM = "0x0000000000000000000000000000000000000000";
const SYSTEM_SOL = "11111111111111111111111111111111";

export function hasTreasuryAddress(chain: "evm" | "solana" | "starknet"): boolean {
  const addr = FEE_CONFIG.treasury[chain];
  if (!addr) return false;
  if (chain === "evm") return /^0x[a-fA-F0-9]{40}$/.test(addr) && addr.toLowerCase() !== ZERO_EVM;
  if (chain === "solana") return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr) && addr !== SYSTEM_SOL;
  if (chain === "starknet") return /^0x[a-fA-F0-9]{50,66}$/.test(addr);
  return false;
}

export function isTreasuryConfigured(chain: "evm" | "solana" | "starknet"): boolean {
  return FEE_CONFIG.protocolFeeBps > 0 && hasTreasuryAddress(chain);
}

export function hasIntegratorFee(chain: "evm" | "solana" | "starknet"): boolean {
  return FEE_CONFIG.integratorFeeBps > 0 && hasTreasuryAddress(chain);
}

/**
 * Deterministic fee split calculator (bigint-safe, zero rounding leaks).
 * If treasury is not configured or feeBps === 0, feeAmount is strictly 0n.
 */
export function computeFeeSplit(
  grossAmount: bigint,
  chain: "evm" | "solana" | "starknet",
  overrideFeeBps?: number
): { userAmount: bigint; feeAmount: bigint; effectiveBps: number } {
  if (grossAmount <= 0n || !isTreasuryConfigured(chain)) {
    return { userAmount: grossAmount, feeAmount: 0n, effectiveBps: 0 };
  }
  const bps = Math.max(0, Math.min(500, overrideFeeBps ?? FEE_CONFIG.protocolFeeBps));
  if (bps === 0) return { userAmount: grossAmount, feeAmount: 0n, effectiveBps: 0 };

  const feeAmount = (grossAmount * BigInt(bps)) / 10_000n;
  const userAmount = grossAmount - feeAmount;
  return { userAmount, feeAmount, effectiveBps: bps };
}

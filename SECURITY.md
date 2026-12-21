# Security Policy — Unbury

## Core Security Guarantees

1. **Zero Private Keys on the Web:**
   - The web application (`Unbury` and `Empty Wallet — 1 Wallet (Browser)`) never asks for, stores, transmits, or logs private keys or BIP-39 recovery phrases.
   - Client-side and server-side heuristics (`parsePublicAddressList`) explicitly reject submissions resembling 12/24-word seed phrases, raw 64-hex EVM private keys, 64-byte Base58 Solana secret keys, JSON keypair byte arrays, Bitcoin WIF keys, and extended private keys (`xprv`/`nsec1`).

2. **Non-Custodial Signing &amp; Wallet Simulation:**
   - Every transaction in Web Mode is constructed transparently on the client and handed to the user's own wallet (Phantom, Solflare, Backpack, Rabby, MetaMask, Argent X, Braavos) for full pre-sign balance simulation.
   - Protocol fees (`src/config/fees.ts`) are hard-capped in code (`500 bps` max for Solana rent, `100 bps` max for swap/bridge integrator), default to `150 bps` (`1.5%`) and `50 bps` (`0.5%`), and automatically drop to `0%` when treasury addresses are unset.

3. **Asset, NFT &amp; Contract Safeguards:**
   - Solana accounts with `decimals === 0` and `amount === 1` are locked as `nft_protected`, and non-zero SPL tokens without a verified live DEX price are isolated as `unpriced_token` (locked from burning in both Safe Mode and Pro Burn Mode).
   - Safe Mode (`Unbury`) never exposes token burning or main-wallet draining.
   - 1-click EVM DeFi withdrawals strictly allowlist safe withdraw/claim/exit/unstake function signatures (blocking `approve`/`transfer`/`multicall`) and execute preflight `eth_call` simulation before prompting the wallet.
   - OpenSea 1-click instant-sell transactions strictly validate canonical Seaport 1.4/1.5/1.6 contract addresses on the server and verify buyer WETH/USDC balance + conduit allowance on-chain.
   - Local Batch mode (`engine/`) is hard-disabled on any public deployment (`DUSTZERO_LOCAL_MODE !== "1"`) and enforces loopback-only host + origin checks plus `--protect` allowlists.

4. **Server-Side Isolation &amp; Anti-Abuse:**
   - `ALCHEMY_API_KEY`, `OPENSEA_API_KEY`, `SOLANA_RPC_URL`, `PRO_PASS_SECRET`, `TURNSTILE_SECRET_KEY`, and `UPSTASH_REDIS_REST_TOKEN` are read strictly inside Next.js server routes and never exposed in client bundles.
   - User-supplied BYOK RPC URLs pass a strict HTTPS public-host SSRF filter (blocking localhost, private IP ranges, metadata IPs, and non-443 ports).
   - On-chain Pass payments enforce 30-minute block freshness, exact payment amount bounds, atomic replay locks (`SET ... NX`), and race-free atomic credit consumption (`DECRBY` with automatic rollback) + distributed rate limits and daily AI/CCTP spend caps in Upstash Redis.

## 60-Second Self-Audit Checklist

Inspect these 4 compact files (or paste them into any AI code reviewer):
- `src/config/fees.ts` — fee split math, caps, and treasury validation
- `src/lib/wallets/solana-sweeper.ts` — `closeAccount`, `StakeProgram.withdraw/deactivate`, and Jupiter swap logic
- `src/lib/wallets/evm-connector.ts` — Relay/LI.FI bridges, EIP-5792 batching, OpenSea sell, and 1-click claims
- `src/lib/wallets/starknet-sweeper.ts` — JediSwap LP exit, AVNU swap, and Layerswap calls

## Reporting a Vulnerability

Please open a private GitHub Security Advisory rather than posting exploitable details in public issues.

# Security Policy — Unbury

## Core Security Guarantees

1. **Zero Private Keys on the Web:**
   - The web application (`Unbury` and `Empty Wallet — 1 Wallet (Browser)`) never asks for, stores, transmits, or logs private keys or BIP-39 recovery phrases.
   - Client-side and server-side heuristics (`parsePublicAddressList`) explicitly reject submissions resembling 12/24-word seed phrases, raw 64-hex EVM private keys, 64-byte Base58 Solana secret keys, JSON keypair byte arrays, Bitcoin WIF keys, and extended private keys (`xprv`/`nsec1`).

2. **Non-Custodial Signing &amp; Wallet Simulation:**
   - The connected wallet handles signing. Some providers supply transaction data. Inspect the wallet simulation, network, recipient and approval amount before signing. Exchange deposits use a direct native or ERC-20 transfer. Exchange availability, minimums and memo requirements must be verified on the exchange itself.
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
   - Pass payments use a 30-minute freshness window and an atomic transaction claim, pass creation and credit initialization. During retries the same tab can recover its activation using a random attempt identifier. Upstash Lua settles successful archive wallets with a 24-hour per-job receipt. Production requires persistent storage. The local file store is for single-process development.
   - Browser history is opt-in. Public addresses and result metadata can still be sensitive. Clear saved scans and dismiss interrupted jobs when using a shared device. The optional AI reviewer receives a limited set of record labels and signals. URLs, amounts and actions are derived locally.

## 60-Second Self-Audit Checklist

Inspect these 4 compact files (or paste them into any AI code reviewer):
- `src/config/fees.ts` — fee split math, caps, and treasury validation
- `src/lib/wallets/solana-sweeper.ts` — `closeAccount`, `StakeProgram.withdraw/deactivate`, and Jupiter swap logic
- `src/lib/wallets/evm-connector.ts` — Relay/LI.FI bridges, EIP-5792 batching, OpenSea sell, and 1-click claims
- `src/lib/wallets/starknet-sweeper.ts` — JediSwap LP exit, AVNU swap, and Layerswap calls

## Reporting a Vulnerability

Please open a private GitHub Security Advisory rather than posting exploitable details in public issues.

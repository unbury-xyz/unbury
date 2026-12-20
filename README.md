<p align="center">
  <img src="./public/unbury-logo.png" width="84" height="84" alt="Unbury logo" />
</p>

<h1 align="center">Unbury</h1>

<p align="center">
  <strong>Open-Source Multi-Chain Forgotten Crypto Excavator &amp; Non-Custodial Wallet Sweeper</strong>
</p>

<p align="center">
  <a href="https://unbury-xyz.vercel.app"><img src="https://img.shields.io/badge/Live%20App-unbury--xyz.vercel.app-10b981?style=flat" alt="Live App" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-34d399.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Ecosystems-7%20(100%2B%20Chains)-38bdf8.svg" alt="7 Ecosystems" />
  <img src="https://img.shields.io/badge/Web%20Mode-0%20Private%20Keys-10b981.svg" alt="Zero Private Keys" />
  <img src="https://img.shields.io/badge/Solana%20Rent%20Fee-1.5%25%20(0%25%20Self--Host)-a1a1aa.svg" alt="Transparent Fee" />
</p>

<p align="center">
  <a href="https://unbury-xyz.vercel.app"><strong>Launch Live App →</strong></a>
</p>

**Unbury** digs up forgotten crypto that standard wallet UIs hide — unclaimed airdrops, stuck cross-chain bridges, owned Gnosis Safes, Blur/Magic Eden/Tensor escrows, Lido &amp; EigenLayer withdrawal queues, Uniswap v3 uncollected fees, Pendle positions, Solana native stakes, Pyth/Marginfi/Drift/OpenBook rent, and verified live NFT instant-sell bids across **7 ecosystems**.

---

## Two Clear Modes

1. **`Unbury` *(Safe for main wallets)*** — Read-only scan on public addresses only. Surfaces buried funds separately from your regular wallet tokens and provides 1-click on-chain claims &amp; safe empty-account rent reclaim without ever touching main holdings.
2. **`Empty Wallet` *(For old or burner wallets)*** — Consolidate everything into 1 destination address either via **`1 Wallet (Browser)`** (non-custodial Phantom / Rabby / MetaMask / Argent X with EIP-5792 batching, Relay v2 / LI.FI bridges, Jupiter swaps, Starknet 1-click multicall) or **`Batch 2–50 (Local)`** (runs 100% locally on `127.0.0.1` with AES-256-GCM encrypted vault).

---

## What Unbury Scans (Free Public RPCs First)

- **EVM (100+ Chains &amp; DeFi):**
  - Unclaimed **Circle CCTP** unminted USDC (6 chains, 1-click `receiveMessage`), **Wormhole** live VAA verifier (1-click `completeTransfer`), **LayerZero**, **Across**, **zkSync Lite v1**, **Polygon zkEVM**
  - **Airdrops &amp; Rewards:** **Merkl** (70+ chains, 1-click `claim`), **Sablier**, **0xSplits** (1-click `withdraw`), **Superfluid**, **Zora ProtocolRewards** (1-click `withdraw`)
  - **Hidden Accounts &amp; Escrows:** **Polymarket Proxy Safe**, **Owned Gnosis Safes** (Ethereum, Polygon, Arbitrum, Optimism, Base), **Hyperliquid** (Perp, Spot, Vaults, Staked HYPE, HIP-3), **Blur Bidding Pool** (1-click `withdraw`), **Lido Withdrawal Queue** (1-click `claimWithdrawals`), **EigenLayer Withdrawal Queue**, **Uniswap v3 uncollected LP fees**, **Pendle PT/YT/LP**, **Legacy token migration detector** (`MATIC → POL`, `RNDR → RENDER`, `MKR → SKY`, `FTM → S`, `ANT → ETH`)
  - **Live NFT Instant-Sell Bids:** OpenSea v2 Seaport 1.6 with on-chain buyer balance &amp; allowance verification + 1-click Seaport sell
  - **Stuck Nonce Unblocker:** Detects `pendingNonce > latestNonce` across 6 top EVM chains with 1-click cancel
- **Solana:**
  - **Empty ATA &amp; Dust Rent Reclaim:** Batches up to 8 closes per transaction with hard NFT protection (`decimals === 0 && amount === 1`)
  - **1-Click Native Stake Actions:** Detects delegated &amp; withdrawable `StakeProgram` accounts with inline **`Withdraw SOL`** &amp; **`Unstake`** signing
  - **Hidden PDAs &amp; Airdrops:** **Streamflow** vesting &amp; drops, **Jupiter JUP Escrow &amp; ASR/Genesis** (on-chain PDA verified), **Pyth Network Staking**, **Marginfi**, **Drift Subaccount**, **BONK Rewards &amp; VSR**, **Fragmetric**, **Zeta**, **Wormhole W**, **OpenBook v1 OpenOrders**, **Magic Eden &amp; Tensor Bidding Escrows**, **Pump.fun Creator Vault**
  - **Live NFT Instant-Sell Bids:** Magic Eden MMM pool offers with artwork cards &amp; real pool liquidity checks
- **Bitcoin, Starknet, Sui, Aptos &amp; Cosmos IBC:**
  - **Bitcoin:** SegWit / Taproot / Legacy UTXOs with strict Ordinals &amp; Runes dust guard + Fractal Bitcoin
  - **Starknet:** 13 tokens, **Ekubo**, **zkLend**, **Nostra**, **JediSwap LP**, 1-click Account Abstraction exit via AVNU Paymaster + Layerswap
  - **Sui:** SUI, staked SUI, and **Sui Kiosk** unwithdrawn NFT sale profits
  - **Aptos &amp; Cosmos IBC:** Liquid balances, delegated stake, unclaimed validator rewards &amp; unbonding timers (`ATOM`, `TIA`, `OSMO`, `INJ`, `SEI`, `NTRN`)
- **Deep Research Pass (`2015–2026` Activity Archaeology):**
  - Replays full wallet lifetime history (`fromBlock: "0x0"`) to discover dead, delisted, and unindexed contracts/programs and queries live on-chain `balanceOf` / `earned`.

---

## Security Architecture (Zero-Trust &amp; AI-Auditable)

- **Web Mode NEVER asks for seed phrases or private keys.** Mnemonic-like input is explicitly blocked client-side and server-side.
- **Non-custodial browser execution:** Every claim, swap, bridge, and stake withdrawal is built transparently and verified inside your own wallet simulator (Phantom, Rabby, MetaMask, Argent X, Braavos).
- **Hardened server routes:** Strict SSRF URL validation, Seaport canonical contract allowlist, Solana JSON-RPC method allowlist, atomic txHash replay lock + 30-minute block freshness check on passes, CSP/HSTS headers, and optional Cloudflare Turnstile shield.
- **60-Second Self-Audit:** Inspect [`src/config/fees.ts`](./src/config/fees.ts), [`src/lib/wallets/solana-sweeper.ts`](./src/lib/wallets/solana-sweeper.ts), [`src/lib/wallets/evm-connector.ts`](./src/lib/wallets/evm-connector.ts), and [`src/lib/wallets/starknet-sweeper.ts`](./src/lib/wallets/starknet-sweeper.ts). See [`SECURITY.md`](./SECURITY.md).

---

## Quick Start (Local Development or Self-Hosting)

```bash
git clone https://github.com/unbury-xyz/unbury.git
cd unbury
npm install
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3030](http://localhost:3030). Standard multi-chain scans work out of the box with zero paid API keys.

For local `Batch 2–50` wallet sweeping (`127.0.0.1` only, AES-256-GCM encrypted vault):

```bash
npm run local
```

For production deployment on Vercel (Upstash Redis + Cloudflare Turnstile + env checklist), see [`DEPLOY.md`](./DEPLOY.md).

---

## Transparent Fee Model

Defined openly in [`src/config/fees.ts`](./src/config/fees.ts):
- **Read-Only Multi-Chain Scan &amp; 1-Click Claims:** Free (`0%`)
- **Deep Research Pass (`2015–2026` Activity Archaeology):** `3 USDC` (Base / Arbitrum / Solana) unlocks all 7 ecosystems &amp; 50 deep wallet credits for 30 days
- **Solana ATA Rent Reclaim:** `1.5%` of reclaimed rent (`0%` when self-hosted with treasury unset or `NEXT_PUBLIC_PROTOCOL_FEE_BPS=0`)
- **Swap / Bridge Integrator:** `0.50%` native partner fee baked into Relay / LI.FI / Jupiter quotes (`0` extra wallet popups)

---

## License

MIT — see [`LICENSE`](./LICENSE).

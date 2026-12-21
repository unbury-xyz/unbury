<p align="center">
  <img src="./public/unbury-logo.png" width="84" height="84" alt="Unbury logo" />
</p>

<h1 align="center">Unbury</h1>

<p align="center">
  <strong>Open-Source Multi-Chain On-Chain Recovery Terminal &amp; AI Wallet Auditor</strong>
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

## Scan and recover

**Recover** checks public addresses. The result splits the portfolio into available wallet and DeFi balances, potential claims before fees, locked funds and amounts requiring review. Unpriced assets and missing data have separate coverage warnings. Retry affected wallets from the coverage panel.

**Local history** is optional. It keeps up to 20 scans in this browser, including public addresses, totals, claim identifiers and unlock dates. Changes compare complete scans for the same address set and mode. Standard rechecks can run every 15 minutes while the Recover tab is visible. An interrupted job keeps a separate tab checkpoint for up to 24 hours, including completed results. Dismiss it to remove the checkpoint. Export reported unlock dates to a calendar with the ICS download.

**Empty Wallet** supports a browser wallet or local batch mode at `127.0.0.1`. For EVM consolidation, use **Preview net**. Supported quotes are ranked by estimated output after network gas. Fees already included in the quoted output are counted once. On Solana, check the fee preview and any explicit burn list before signing.

**Cash Out** prepares one same-network EVM deposit to an exchange such as Bybit, Binance or OKX. Use the current deposit page to verify the asset, exact token contract, network, minimum and personal deposit address. Confirm that deposits are enabled and no tag or memo is required. Supported sender networks are Ethereum, Arbitrum One, Base, Optimism, BNB Smart Chain and Polygon. This list does not establish exchange support. Bridge to your own wallet first. The app checks gas and available balance twice. Only the exchange can confirm the credit.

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
  - **Bitcoin:** SegWit / Taproot / Legacy UTXOs with a small-output precaution for potential inscriptions and dust + Fractal Bitcoin
  - **Starknet:** 13 tokens, **Ekubo**, **zkLend**, **Nostra**, **JediSwap LP**, 1-click Account Abstraction exit via AVNU Paymaster + Layerswap
  - **Sui:** SUI, staked SUI, and **Sui Kiosk** unwithdrawn NFT sale profits
  - **Aptos &amp; Cosmos IBC:** Liquid balances, delegated stake, unclaimed validator rewards &amp; unbonding timers (`ATOM`, `TIA`, `OSMO`, `INJ`, `SEI`, `NTRN`)
- **Deep Research Pass** adds bounded EVM and Solana archive checks. The EVM scanner requests up to 12 pages of 1,000 transfers per direction per supported network within its retrieval window. It inspects up to ten candidate contracts per network. Blockscout fallback covers token transfers. Solana samples up to 150 transactions across up to 15,000 signatures. The report marks limited coverage and source errors. Optional AI can prioritize observed records only.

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
- **Deep Research Pass** costs 3 USDC on Base, Arbitrum or Solana, or the quoted SOL equivalent if enabled. It includes 50 archive credits for 30 days. A successful sampled archive check costs one credit per EVM or Solana address. Wallets with reported scan errors are skipped at settlement. Resuming the same job within 24 hours avoids a second debit for an already settled wallet. Standard checks use no archive credits.
- **Solana ATA Rent Reclaim:** `1.5%` of reclaimed rent (`0%` when self-hosted with treasury unset or `NEXT_PUBLIC_PROTOCOL_FEE_BPS=0`)
- **Swap / Bridge Integrator:** `0.50%` native partner fee baked into Relay / LI.FI / Jupiter quotes (`0` extra wallet popups)

---

## License

MIT — see [`LICENSE`](./LICENSE).

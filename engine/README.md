# DustZero Local Farm Engine

Open-source, 100% local multi-chain wallet sweeper for 5–500+ wallets.
Seed phrases and private keys stay strictly on your own computer (`127.0.0.1` / CLI) and can be stored encrypted with AES-256-GCM + scrypt.

## Pipeline
1. **Derive** — BIP-39 mnemonics, EVM hex, Solana Base58/array, Sui `suiprivkey1...`, Aptos hex, BTC WIF, Starknet `starknet:0xADDR:0xPRIV`. Skips all addresses listed in `protect`.
2. **Scan** — 55+ EVM chains, Solana (SOL + SPL + reclaimable ATA rent), Starknet, Sui, Aptos, Cosmos IBC, Bitcoin.
3. **Unlock** — EVM DeFi auto-withdraw (Rabby `withdraw_actions`, simulated via `estimateGas` first) + Solana ATA rent closing (optional dust burn with 38-mint safety whitelist & NFT lock).
4. **Convert** — EVM unwrap wrapped native (`WETH`/`WPOL`/`WBNB`) + Solana Jupiter Swap v1 (`SPL -> SOL`).
5. **Consolidate** — Per-wallet EVM bridging directly to your target chain/token via **Relay v2 -> Gas.zip v2 -> LI.FI**; Solana exact 0-lamport drain; Starknet AVNU Paymaster + Layerswap -> Arbitrum ETH; Sui, Aptos, Cosmos, and Ordinals-safe Bitcoin.

## Usage
```bash
# Option A — Local Visual Studio UI (at http://127.0.0.1:3030 -> 03 Multi-Wallet)
npm run local

# Option B — Headless CLI
npm run farm -- encrypt --in ./vault/keys.txt --out ./vault/farm-vault.enc --password "your-strong-pass"
npm run farm:dry-run -- --vault ./vault/farm-vault.enc --config ./farm.json
npm run farm:sweep -- --vault ./vault/farm-vault.enc --config ./farm.json --confirm SWEEP
```

# Deploying Unbury to Production (Vercel)

Unbury deploys cleanly to **Vercel** in ~5 minutes with zero custom infrastructure.

## 1. Create Free Backing Services

1. **Upstash Redis (Required for persistent `$3` Deep Research Passes on serverless):**
   - Create a free Redis database at [console.upstash.com](https://console.upstash.com).
   - Copy **`UPSTASH_REDIS_REST_URL`** and **`UPSTASH_REDIS_REST_TOKEN`**.
2. **Cloudflare Turnstile (Recommended anti-bot shield — free up to 1M checks/mo):**
   - Go to [Cloudflare Turnstile](https://dash.cloudflare.com/?to=/:account/turnstile), add your domain (e.g. `unbury.xyz` and `*.vercel.app`), choose **Managed**.
   - Copy **`NEXT_PUBLIC_TURNSTILE_SITE_KEY`** and **`TURNSTILE_SECRET_KEY`**.
3. **Alchemy Spend Cap (Safety guardrail):**
   - In your Alchemy dashboard, set a hard monthly alert/cap (e.g. `$10–$20/mo`) on your API key. With `DEEP_HISTORY_DAILY_LIMIT_PER_IP=0`, each `$3` Deep Pass costs `< $0.20` worst-case (~93%+ margin).

## 2. Import Repo into Vercel &amp; Set Environment Variables

Import your GitHub repo on [vercel.com/new](https://vercel.com/new) (Framework Preset: **Next.js** — auto-detected) and add these Environment Variables for **Production**:

| Variable | Value / Notes | Scope |
| :--- | :--- | :--- |
| `UPSTASH_REDIS_REST_URL` | From Upstash console (passes, rate limits, spend caps) | Server only |
| `UPSTASH_REDIS_REST_TOKEN` | From Upstash console | Server only |
| `PRO_PASS_SECRET` | 64-char random hex (`openssl rand -hex 32`) | Server only |
| `ALCHEMY_API_KEY` | Your Alchemy API key | Server only |
| `OPENSEA_API_KEY` | Free OpenSea v2 developer key | Server only |
| `DEEPSEEK_API_KEY` | DeepSeek API key for paid AI On-Chain Detective (`~$0.0013/audit`) | Server only |
| `MAX_DAILY_AI_AUDITS` | `300` *(Redis daily cap so LLM spend stays `<$0.40/day`)* | Server only |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | From Cloudflare Turnstile | Public |
| `TURNSTILE_SECRET_KEY` | From Cloudflare Turnstile | Server only |
| `DEEP_HISTORY_DAILY_LIMIT_PER_IP` | `0` *(strictly paid/BYOK Deep Research)* | Server only |
| `MAX_DAILY_SERVER_CCTP_SCANS` | `1500` *(caps CCTP spend at ~$0.60/day)* | Server only |
| `NEXT_PUBLIC_PROTOCOL_FEE_BPS` | `150` *(1.5% Solana ATA rent reclaim)* | Public |
| `NEXT_PUBLIC_INTEGRATOR_FEE_BPS` | `50` *(0.50% Relay/LI.FI/Jupiter, up to 100)* | Public |
| `NEXT_PUBLIC_TREASURY_EVM` | Your EVM treasury `0x...` (Base/Arb USDC + Relay fees) | Public |
| `NEXT_PUBLIC_TREASURY_SOL` | Your Solana treasury address (Solana USDC + SOL rent fees) | Public |
| `NEXT_PUBLIC_JUPITER_FEE_ACCOUNT` | *(Optional)* Initialized `wSOL` ATA of your Solana treasury | Public |
| `NEXT_PUBLIC_GITHUB_URL` | `https://github.com/unbury-xyz/unbury` | Public |

> **Important:** Do **NOT** set `DUSTZERO_LOCAL_MODE=1` on Vercel. Leaving it unset guarantees all `/api/farm/*` local-key endpoints return `HTTP 403` in production and disables sandbox passes.

## 3. Post-Deploy Smoke Checks (60 seconds)

1. Visit `https://your-domain.com/api/health` → confirm `"app": "Unbury"`, `"localFarmMode": false`, `"turnstileEnabled": true`, `"treasuryActive": { "evm": true, "solana": true }`.
2. Visit `https://your-domain.com/api/pro/status` → confirm `"sandboxAvailable": false` and all 3 `3 USDC` rails (`base_usdc`, `arb_usdc`, `solana_usdc`) show your treasury address.
3. Run a test scan on a public address and verify Cloudflare Turnstile appears and completes cleanly.
4. Confirm `https://your-domain.com/api/farm/vault` returns `HTTP 403`.

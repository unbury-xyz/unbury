import { createPublicClient, http, parseAbi, formatUnits } from 'viem';
import { EVM_CHAINS } from '../chains/evm-chains.js';
import { fetchJson, mapWithConcurrency } from '../utils/http.js';
import { getSymbolPrice, lookupContractPrices } from '../utils/prices.js';

const NATIVE_MIRROR_PRECOMPILES = new Set([
  '0x471ece3750da237f93b8e339c536989b8978a438', // Celo native CELO ERC-20 mirror
  '0xdeaddeaddeaddeaddeaddeaddeaddeaddead0000', // Mantle native MNT ERC-20 mirror
  '0x0000000000000000000000000000000000001010', // Polygon native POL ERC-20 mirror
  '0x000000000000000000000000000000000000800a', // zkSync native ETH mirror
]);

function isSpamTokenSymbol(sym = '') {
  return /(https?:\/\/|www\.|t\.ly|\.com|\.top|\.club|\.cfd|\.bond|\.sbs|\.rest|\.ink|\.lol|\.supply|\.website|claim\s|airdrop|voucher|visit\s)/i.test(sym);
}

const ERC20_ABI = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
]);

function makeClient(chain, rpcOverride, timeoutMs) {
  const rpcUrl = rpcOverride || chain.rpcs[0];
  return createPublicClient({
    transport: http(rpcUrl, { timeout: timeoutMs, retryCount: 1 }),
  });
}

async function getNativeAndCurated(chain, address, config) {
  const override = config.rpcOverrides?.[chain.key];
  const rpcs = override ? [override, ...chain.rpcs] : chain.rpcs;
  const timeoutMs = config.scan?.rpcTimeoutMs ?? 12000;

  let lastErr;
  for (const rpcUrl of rpcs) {
    try {
      const client = createPublicClient({
        transport: http(rpcUrl, { timeout: timeoutMs, retryCount: 0 }),
      });

      const nativeRaw = await client.getBalance({ address });
      const tokensFound = [];

      if (chain.tokens?.length) {
        const calls = chain.tokens.map(async (tok) => {
          try {
            const raw = await client.readContract({
              address: tok.address,
              abi: ERC20_ABI,
              functionName: 'balanceOf',
              args: [address],
            });
            if (raw > 0n) {
              return {
                symbol: tok.symbol,
                address: tok.address,
                decimals: tok.decimals,
                raw: raw.toString(),
                amount: Number(formatUnits(raw, tok.decimals)),
                source: 'curated',
              };
            }
          } catch {
            // token read failed on this RPC
          }
          return null;
        });
        const res = await Promise.all(calls);
        for (const r of res) if (r) tokensFound.push(r);
      }

      return { nativeRaw, tokensFound, rpcUsed: rpcUrl };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`RPC failed for ${chain.key}`);
}

async function discoverUnknownErc20(chain, address) {
  const discovered = [];

  // 1. Keyless Blockscout v2 API
  if (chain.blockscout) {
    try {
      const data = await fetchJson(
        `${chain.blockscout}/api/v2/addresses/${address}/tokens?type=ERC-20`,
        { timeoutMs: 8000, retries: 0 }
      );
      for (const item of data?.items || []) {
        const tok = item.token || {};
        const decimals = Number(tok.decimals ?? 18);
        const rawStr = String(item.value || '0');
        if (rawStr === '0') continue;
        const raw = BigInt(rawStr);
        if (raw <= 0n) continue;
        const amount = Number(formatUnits(raw, Number.isFinite(decimals) ? decimals : 18));
        const rate = tok.exchange_rate ? Number(tok.exchange_rate) : null;
        discovered.push({
          symbol: tok.symbol || 'UNKNOWN',
          name: tok.name || '',
          address: tok.address || tok.address_hash,
          decimals: Number.isFinite(decimals) ? decimals : 18,
          raw: rawStr,
          amount,
          explorerPrice: Number.isFinite(rate) ? rate : null,
          source: 'blockscout',
        });
      }
      return discovered;
    } catch {
      // ignore explorer hiccup
    }
  }

  // 2. Keyless Routescan API
  if (chain.routescan) {
    try {
      const data = await fetchJson(
        `https://api.routescan.io/v2/network/mainnet/evm/${chain.id}/address/${address}/erc20-holdings?limit=50`,
        { timeoutMs: 8000, retries: 0 }
      );
      for (const item of data?.items || []) {
        const rawStr = String(item.tokenQuantity || '0');
        if (rawStr === '0') continue;
        const decimals = Number(item.tokenDecimals ?? 18);
        const raw = BigInt(rawStr);
        if (raw <= 0n) continue;
        const amount = Number(formatUnits(raw, Number.isFinite(decimals) ? decimals : 18));
        const rate = item.tokenPrice ? Number(item.tokenPrice) : null;
        discovered.push({
          symbol: item.tokenSymbol || 'UNKNOWN',
          name: item.tokenName || '',
          address: item.tokenAddress,
          decimals: Number.isFinite(decimals) ? decimals : 18,
          raw: rawStr,
          amount,
          explorerPrice: Number.isFinite(rate) ? rate : null,
          source: 'routescan',
        });
      }
      return discovered;
    } catch {
      // ignore explorer hiccup
    }
  }

  return discovered;
}

export async function scanEvmAddress(address, prices, config, chainFilter = null) {
  const chains = chainFilter?.length
    ? EVM_CHAINS.filter((c) => chainFilter.includes(c.key) || chainFilter.includes(String(c.id)))
    : EVM_CHAINS;

  const concurrency = config.scan?.evmConcurrency ?? 10;
  const discover = config.scan?.discoverUnknownErc20 !== false;

  // Keyless Rabby 140+ chain overview (1 single call) -> tells us exact chains with >= $0.01
  // so we can auto-discover verified ERC-20s even on chains where Blockscout returns 403 (Base, Arb, Polygon, Robinhood, HyperEVM, etc.)
  const rabbyChainsById = new Map();
  let rabbyExtraChains = [];
  let rabbyFetched = false;
  if (discover) {
    try {
      const tb = await fetchJson(`https://api.rabby.io/v1/user/total_balance?id=${address}`, { timeoutMs: 8000, retries: 1 });
      if (tb && Array.isArray(tb.chain_list)) {
        rabbyFetched = true;
        const knownIds = new Set(chains.map((c) => c.id));
        for (const rc of tb.chain_list) {
          const usd = Number(rc.usd_value || 0);
          if (usd >= 0.01) {
            rabbyChainsById.set(Number(rc.community_id), rc);
            if (!knownIds.has(Number(rc.community_id))) {
              rabbyExtraChains.push({
                chainId: Number(rc.community_id),
                rabbyId: rc.id,
                chainName: rc.name,
                usd,
              });
            }
          }
        }
      }
    } catch {
      // Rabby optional; direct RPC scan still works 100% independently
    }
  }

  const chainResults = await mapWithConcurrency(chains, concurrency, async (chain) => {
    try {
      const { nativeRaw, tokensFound } = await getNativeAndCurated(chain, address, config);
      const nativeAmount = Number(formatUnits(nativeRaw, 18));
      const nativePrice = getSymbolPrice(prices, chain.native);
      const nativeUsd = nativeAmount * nativePrice;

      // Merge curated + discovered unknown ERC-20s
      const tokenMap = new Map();
      for (const t of tokensFound) {
        tokenMap.set(t.address.toLowerCase(), t);
      }

      const shouldDiscoverExplorer =
        discover &&
        (chain.blockscout || chain.routescan) &&
        (!rabbyFetched || rabbyChainsById.has(chain.id) || nativeRaw > 0n || tokensFound.length > 0);

      if (shouldDiscoverExplorer) {
        const extra = await discoverUnknownErc20(chain, address);
        for (const t of extra) {
          if (!t.address) continue;
          const k = t.address.toLowerCase();
          if (!tokenMap.has(k)) {
            tokenMap.set(k, t);
          } else if (t.explorerPrice && !tokenMap.get(k).explorerPrice) {
            tokenMap.get(k).explorerPrice = t.explorerPrice;
          }
        }
      }

      return {
        chainKey: chain.key,
        chainId: chain.id,
        chainName: chain.name,
        llama: chain.llama,
        nativeSymbol: chain.native,
        nativeRaw: nativeRaw.toString(),
        nativeAmount,
        nativeUsd,
        tokens: [...tokenMap.values()],
        relaySupported: !!chain.relay,
        bybitDirect: !!chain.bybitDirect,
        error: null,
      };
    } catch (err) {
      return {
        chainKey: chain.key,
        chainId: chain.id,
        chainName: chain.name,
        llama: chain.llama,
        nativeSymbol: chain.native,
        nativeRaw: '0',
        nativeAmount: 0,
        nativeUsd: 0,
        tokens: [],
        relaySupported: !!chain.relay,
        bybitDirect: !!chain.bybitDirect,
        error: err?.message?.slice(0, 120) || 'RPC error',
      };
    }
  });

  // Polite Rabby verified ERC-20 gap-filler: only queries chains where Rabby total > RPC native + found tokens
  // (avoids 429 rate-limits while catching GOOGL on Robinhood, ZRO on Base, EURA on Gnosis, etc.)
  if (discover && rabbyChainsById.size > 0) {
    const gapChains = chainResults.filter((cr) => {
      if (cr.error) return false;
      const rc = rabbyChainsById.get(cr.chainId);
      if (!rc?.id) return false;
      const roughKnownUsd = cr.nativeUsd + cr.tokens.reduce((s, t) => s + t.amount * (t.explorerPrice || getSymbolPrice(prices, t.symbol) || 0), 0);
      return Number(rc.usd_value || 0) - roughKnownUsd >= 0.03;
    });
    for (const cr of gapChains) {
      const rc = rabbyChainsById.get(cr.chainId);
      const url = `https://api.rabby.io/v1/user/token_list?id=${address}&chain_id=${rc.id}&is_all=false`;
      let rTokens = null;
      try {
        rTokens = await fetchJson(url, { timeoutMs: 8000, retries: 0 });
      } catch (err) {
        if (/429/.test(err?.message || '')) {
          await new Promise((r) => setTimeout(r, 1500));
          rTokens = await fetchJson(url, { timeoutMs: 8000, retries: 0 }).catch(() => null);
        }
      }
      if (Array.isArray(rTokens)) {
        const existing = new Map(cr.tokens.map((t) => [t.address.toLowerCase(), t]));
        for (const rt of rTokens) {
          if (!rt?.id || !/^0x[0-9a-fA-F]{40}$/.test(rt.id)) continue;
          if (rt.is_verified === false) continue;
          const amt = Number(rt.amount || 0);
          const price = Number(rt.price || 0);
          if (amt <= 0 || amt * price < 0.01) continue;
          const k = rt.id.toLowerCase();
          const dec = Number(rt.decimals ?? 18);
          const rawStr = rt.raw_amount ? String(rt.raw_amount) : String(BigInt(Math.floor(amt * 10 ** Math.min(dec, 9))) * (dec > 9 ? 10n ** BigInt(dec - 9) : 1n));
          if (!existing.has(k)) {
            cr.tokens.push({
              symbol: rt.optimized_symbol || rt.symbol || 'UNKNOWN',
              name: rt.name || '',
              address: rt.id,
              decimals: Number.isFinite(dec) ? dec : 18,
              raw: rawStr,
              amount: amt,
              explorerPrice: Number.isFinite(price) && price > 0 ? price : null,
              source: 'rabby',
            });
          } else if (price > 0 && !existing.get(k).explorerPrice) {
            existing.get(k).explorerPrice = price;
          }
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  // Batch DefiLlama contract pricing for any discovered ERC-20 tokens
  const priceQueries = [];
  for (const cr of chainResults) {
    for (const tok of cr.tokens) {
      if (tok.address && cr.llama) {
        priceQueries.push({ llamaChain: cr.llama, address: tok.address });
      }
    }
  }
  const contractPrices = await lookupContractPrices(priceQueries);

  const activeChains = [];
  let totalUsd = 0;
  let failedChains = 0;

  for (const cr of chainResults) {
    if (cr.error) {
      failedChains++;
      continue;
    }

    let chainTokensUsd = 0;
    const pricedTokens = [];
    for (const tok of cr.tokens) {
      if (!tok.address) continue;
      if (NATIVE_MIRROR_PRECOMPILES.has(tok.address.toLowerCase())) continue;
      if (isSpamTokenSymbol(tok.symbol) || isSpamTokenSymbol(tok.name)) continue;

      const llamaKey = `${cr.llama}:${tok.address.toLowerCase()}`;
      const llamaPrice = contractPrices.get(llamaKey);
      // Prefer DefiLlama price (avoids fake spam token prices on explorers!)
      let unitPrice = 0;
      let priceSource = 'none';
      if (llamaPrice !== undefined) {
        unitPrice = llamaPrice;
        priceSource = 'defillama';
      } else if (tok.source === 'curated') {
        unitPrice = getSymbolPrice(prices, tok.symbol);
        priceSource = 'symbol';
      } else if (tok.explorerPrice && tok.explorerPrice < 1e6) {
        unitPrice = tok.explorerPrice;
        priceSource = 'explorer';
      }

      const usd = tok.amount * unitPrice;
      // Filter obvious spam airdrops (huge supply or unpriced $0 dust from explorer)
      const isSuspiciousSpam = priceSource === 'none' && tok.source !== 'curated' && (tok.amount > 100000 || usd === 0);
      if (isSuspiciousSpam) continue;

      chainTokensUsd += usd;
      pricedTokens.push({
        ...tok,
        unitPrice,
        usd,
        priceSource,
      });
    }

    const chainTotalUsd = cr.nativeUsd + chainTokensUsd;
    const hasNonZero = BigInt(cr.nativeRaw) > 0n || pricedTokens.length > 0;
    if (hasNonZero) {
      totalUsd += chainTotalUsd;
      activeChains.push({
        ...cr,
        tokens: pricedTokens.sort((a, b) => b.usd - a.usd),
        chainTotalUsd,
      });
    }
  }

  activeChains.sort((a, b) => b.chainTotalUsd - a.chainTotalUsd);

  return {
    ecosystem: 'evm',
    address,
    chainsScanned: chains.length,
    failedChains,
    totalUsd,
    activeChains,
    rabbyExtraChains,
    defiAuditUrl: `https://debank.com/profile/${address}`,
  };
}

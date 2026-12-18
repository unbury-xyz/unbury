import { fetchJson } from './http.js';

// Map uppercase ticker -> DefiLlama coingecko key
const COINGECKO_IDS = {
  ETH: 'coingecko:ethereum',
  WETH: 'coingecko:weth',
  STETH: 'coingecko:staked-ether',
  WSTETH: 'coingecko:wrapped-steth',
  CBETH: 'coingecko:coinbase-wrapped-staked-eth',
  WEETH: 'coingecko:wrapped-eeth',
  BTC: 'coingecko:bitcoin',
  WBTC: 'coingecko:wrapped-bitcoin',
  CBBTC: 'coingecko:coinbase-wrapped-btc',
  SOL: 'coingecko:solana',
  WSOL: 'coingecko:solana',
  SUI: 'coingecko:sui',
  APT: 'coingecko:aptos',
  BNB: 'coingecko:binancecoin',
  POL: 'coingecko:polygon-ecosystem-token',
  MATIC: 'coingecko:polygon-ecosystem-token',
  AVAX: 'coingecko:avalanche-2',
  ARB: 'coingecko:arbitrum',
  OP: 'coingecko:optimism',
  MNT: 'coingecko:mantle',
  XDAI: 'coingecko:xdai',
  DAI: 'coingecko:dai',
  USDC: 'coingecko:usd-coin',
  'USDC.E': 'coingecko:usd-coin',
  USDBC: 'coingecko:usd-coin',
  USDT: 'coingecko:tether',
  USDB: 'coingecko:usdb',
  ZETA: 'coingecko:zetachain',
  CELO: 'coingecko:celo',
  APE: 'coingecko:apecoin',
  KAVA: 'coingecko:kava',
  G: 'coingecko:g-token',
  FTM: 'coingecko:fantom',
  S: 'coingecko:sonic-3',
  BERA: 'coingecko:berachain-bera',
  PLUME: 'coingecko:plume',
  IP: 'coingecko:story-2',
  HYPE: 'coingecko:hyperliquid',
  SEI: 'coingecko:sei-network',
  RON: 'coingecko:ronin',
  METIS: 'coingecko:metis-token',
  GLMR: 'coingecko:moonbeam',
  CRO: 'coingecko:crypto-com-chain',
  STRK: 'coingecko:starknet',
  ZK: 'coingecko:zksync',
  SCR: 'coingecko:scroll',
  TAIKO: 'coingecko:taiko',
  MANTA: 'coingecko:manta-network',
  ATOM: 'coingecko:cosmos',
  OSMO: 'coingecko:osmosis',
  TIA: 'coingecko:celestia',
  NTRN: 'coingecko:neutron-3',
  STRD: 'coingecko:stride',
  STARS: 'coingecko:stargaze',
  AKT: 'coingecko:akash-network',
  JUNO: 'coingecko:juno-network',
  INJ: 'coingecko:injective-protocol',
  DYM: 'coingecko:dymension',
  KUJI: 'coingecko:kujira',
  SAGA: 'coingecko:saga-2',
  AXL: 'coingecko:axelar',
  AERO: 'coingecko:aerodrome-finance',
  CAKE: 'coingecko:pancakeswap-token',
  LINK: 'coingecko:chainlink',
  UNI: 'coingecko:uniswap',
  AAVE: 'coingecko:aave',
  CRV: 'coingecko:curve-dao-token',
  PENDLE: 'coingecko:pendle',
  EIGEN: 'coingecko:eigenlayer',
  ENA: 'coingecko:ethena',
  USDE: 'coingecko:ethena-usde',
  FRAX: 'coingecko:frax',
  FRXETH: 'coingecko:frax-ether',
  METH: 'coingecko:mantle-staked-ether',
  MON: 'coingecko:monad',
  XDC: 'coingecko:xdce-crowd-sale',
  FLR: 'coingecko:flare-networks',
  KLAY: 'coingecko:kaia',
  KAIA: 'coingecko:kaia',
  CHZ: 'coingecko:chiliz',
  CORE: 'coingecko:coredaoorg',
  CFX: 'coingecko:conflux-token',
  OKB: 'coingecko:okb',
  GHO: 'coingecko:gho',
  CRVUSD: 'coingecko:crvusd',
  LUSD: 'coingecko:liquity-usd',
  PYUSD: 'coingecko:paypal-usd',
  WLD: 'coingecko:worldcoin-wld',
  MODE: 'coingecko:mode',
  BLAST: 'coingecko:blast',
  CYBER: 'coingecko:cyberconnect',
  FLOW: 'coingecko:flow',
  RBTC: 'coingecko:rootstock',
  WAPE: 'coingecko:apecoin',
  WPOL: 'coingecko:polygon-ecosystem-token',
  WBNB: 'coingecko:binancecoin',
  WAVAX: 'coingecko:avalanche-2',
  WMNT: 'coingecko:mantle',
  WS: 'coingecko:sonic-3',
  WBERA: 'coingecko:berachain-bera',
  BGT: 'coingecko:berachain-bera',
  IBGT: 'coingecko:berachain-bera',
  WZETA: 'coingecko:zetachain',
  MITO: 'coingecko:mitosis',
  WMITO: 'coingecko:mitosis',
  TMITO: 'coingecko:mitosis',
  L3: 'coingecko:layer3',
  KAITO: 'coingecko:kaito',
  WCT: 'coingecko:walletconnect',
  ZRO: 'coingecko:layerzero',
  SOMI: 'coingecko:somnia',
  XPL: 'coingecko:plasma',
  CETUS: 'coingecko:cetus-protocol',
  DEEP: 'coingecko:deep',
  WAL: 'coingecko:walrus-2',
  NS: 'coingecko:suins-token',
  SCA: 'coingecko:scallop-2',
  NAVX: 'coingecko:navi',
  BLUE: 'coingecko:bluefin',
  HASUI: 'coingecko:haedal-staked-sui',
  VSUI: 'coingecko:volo-staked-sui',
  AFSUI: 'coingecko:aftermath-staked-sui',
  STAPT: 'coingecko:amnis-staked-aptos-coin',
  AMAPT: 'coingecko:amnis-aptos',
  THL: 'coingecko:thala',
  MOD: 'coingecko:move-dollar',
  CELL: 'coingecko:cellana-finance',
  GUI: 'coingecko:gui-inu',
  MKL: 'coingecko:merkle-trade',
};

const STABLES = new Set([
  'USDC', 'USDC.E', 'USDBC', 'USDT', 'USDT0', 'USDCE', 'DAI', 'XDAI', 'USDB', 'USDE', 'FDUSD', 'TUSD', 'FRAX', 'LUSD', 'PYUSD', 'GHO', 'CRVUSD', 'HONEY', 'AXLUSDC',
]);

// Emergency fallback estimates only used if DefiLlama is unreachable
const FALLBACK_PRICES = {
  ETH: 2500, WETH: 2500, BTC: 85000, WBTC: 85000, SOL: 150, SUI: 2.5, APT: 7,
  BNB: 600, POL: 0.35, MATIC: 0.35, AVAX: 25, ARB: 0.5, OP: 1.0, MNT: 0.8,
  ATOM: 5, OSMO: 0.35, TIA: 3.5, INJ: 15, SEI: 0.3, STRK: 0.3, ZETA: 0.4,
};

let cachedPrices = null;

export async function loadPrices() {
  if (cachedPrices) return cachedPrices;
  const prices = {};
  for (const s of STABLES) prices[s] = 1.0;

  const uniqueKeys = [...new Set(Object.values(COINGECKO_IDS))];
  const chunkSize = 40;
  try {
    for (let i = 0; i < uniqueKeys.length; i += chunkSize) {
      const chunk = uniqueKeys.slice(i, i + chunkSize).join(',');
      const data = await fetchJson(`https://coins.llama.fi/prices/current/${chunk}`, { timeoutMs: 10000, retries: 1 });
      const coins = data?.coins || {};
      for (const [sym, key] of Object.entries(COINGECKO_IDS)) {
        if (coins[key]?.price !== undefined) {
          prices[sym] = Number(coins[key].price);
        }
      }
    }
  } catch {
    // Use fallbacks silently if offline
  }

  for (const [sym, val] of Object.entries(FALLBACK_PRICES)) {
    if (prices[sym] === undefined) prices[sym] = val;
  }

  cachedPrices = prices;
  return prices;
}

export async function lookupContractPrices(items) {
  // items: [{ llamaChain: 'arbitrum', address: '0x...' }]
  const map = new Map();
  if (!items.length) return map;
  const keys = [...new Set(items.filter((x) => x.llamaChain && x.address).map((x) => `${x.llamaChain}:${x.address.toLowerCase()}`))];
  const chunkSize = 40;
  for (let i = 0; i < keys.length; i += chunkSize) {
    const chunk = keys.slice(i, i + chunkSize).join(',');
    try {
      const data = await fetchJson(`https://coins.llama.fi/prices/current/${chunk}`, { timeoutMs: 10000, retries: 1 });
      for (const [k, v] of Object.entries(data?.coins || {})) {
        if (v?.price !== undefined) map.set(k.toLowerCase(), Number(v.price));
      }
    } catch {
      // ignore missing
    }
  }
  return map;
}

export function getSymbolPrice(prices, symbol) {
  if (!symbol) return 0;
  const up = symbol.toUpperCase().trim();
  if (prices[up] !== undefined) return prices[up];
  if (STABLES.has(up)) return 1.0;
  // Handle wrapped/bridged/LST variants
  if (/^(W|M|B|E|AXL|BRIDGED)?USD[CT](\.E)?$/i.test(up)) return 1.0;
  if (/^(W|M|CB|ST|R|WE|EZ|RS)?ETH(\.E)?$/i.test(up) && prices.ETH) return prices.ETH;
  if (/^(W|F|L|T|K|CB|SOLV|UNI|PUMP)?BTC(\.B)?$/i.test(up) && prices.BTC) return prices.BTC;
  if (/^(W|L|ST|WST|BE|K)?HYPE$/i.test(up) && prices.HYPE) return prices.HYPE;
  if (/^(W|SH|APR|G)?MON$/i.test(up) && prices.MON) return prices.MON;
  if (/^(W|T|G|L)?MITO$/i.test(up) && prices.MITO) return prices.MITO;
  if (/^(W|I)?B(ERA|GT)$/i.test(up) && prices.BERA) return prices.BERA;
  if (/^(ST|AM|T|D)?APT$/i.test(up) && prices.APT) return prices.APT;
  if (/^(HA|V|AF|S|I_)?SUI$/i.test(up) && prices.SUI) return prices.SUI;
  return 0;
}

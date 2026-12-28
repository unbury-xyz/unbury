/**
 * DustZero — Multi-Chain Registry
 * Covers 28 high-signal EVM networks (L1 + L2 + airdrop chains), Solana, and Starknet.
 * Supports optional server-side Alchemy PAYG acceleration with automatic public RPC fallback.
 */

export interface EvmChainConfig {
  id: number;
  key: string;
  name: string;
  nativeSymbol: string;
  coingeckoId: string;
  /** Public fallback RPC (works with zero API keys) */
  publicRpc: string;
  /** Ordered secondary public RPCs used automatically on failover */
  fallbackRpcs?: string[];
  /** True when free keyless public RPCs are offline; direct-RPC fallback only queries when an Alchemy key is available */
  publicRpcDead?: boolean;
  /** Optional Alchemy network subdomain (used ONLY server-side when ALCHEMY_API_KEY is set) */
  alchemySubdomain?: string;
  explorerTx: string;
  explorerAddr: string;
  relaySupported: boolean;
  category: "major" | "l2" | "airdrop" | "alt";
}

export const EVM_CHAINS: EvmChainConfig[] = [
  {
    id: 1,
    key: "eth",
    name: "Ethereum",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://ethereum-rpc.publicnode.com",
    fallbackRpcs: ["https://eth.drpc.org", "https://1rpc.io/eth"],
    alchemySubdomain: "eth-mainnet",
    explorerTx: "https://etherscan.io/tx/",
    explorerAddr: "https://etherscan.io/address/",
    relaySupported: true,
    category: "major",
  },
  {
    id: 42161,
    key: "arb",
    name: "Arbitrum One",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://arb1.arbitrum.io/rpc",
    fallbackRpcs: ["https://arbitrum-one-rpc.publicnode.com", "https://arbitrum.drpc.org"],
    alchemySubdomain: "arb-mainnet",
    explorerTx: "https://arbiscan.io/tx/",
    explorerAddr: "https://arbiscan.io/address/",
    relaySupported: true,
    category: "l2",
  },
  {
    id: 8453,
    key: "base",
    name: "Base",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://mainnet.base.org",
    fallbackRpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org"],
    alchemySubdomain: "base-mainnet",
    explorerTx: "https://basescan.org/tx/",
    explorerAddr: "https://basescan.org/address/",
    relaySupported: true,
    category: "l2",
  },
  {
    id: 10,
    key: "op",
    name: "Optimism",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://mainnet.optimism.io",
    fallbackRpcs: ["https://optimism-rpc.publicnode.com", "https://optimism.drpc.org"],
    alchemySubdomain: "opt-mainnet",
    explorerTx: "https://optimistic.etherscan.io/tx/",
    explorerAddr: "https://optimistic.etherscan.io/address/",
    relaySupported: true,
    category: "l2",
  },
  {
    id: 56,
    key: "bsc",
    name: "BNB Chain",
    nativeSymbol: "BNB",
    coingeckoId: "binancecoin",
    publicRpc: "https://bsc-rpc.publicnode.com",
    fallbackRpcs: ["https://bsc.drpc.org", "https://1rpc.io/bnb"],
    alchemySubdomain: "bnb-mainnet",
    explorerTx: "https://bscscan.com/tx/",
    explorerAddr: "https://bscscan.com/address/",
    relaySupported: true,
    category: "major",
  },
  {
    id: 137,
    key: "matic",
    name: "Polygon",
    nativeSymbol: "POL",
    coingeckoId: "polygon-ecosystem-token",
    publicRpc: "https://polygon.drpc.org",
    fallbackRpcs: ["https://1rpc.io/matic", "https://polygon-rpc.com"],
    alchemySubdomain: "polygon-mainnet",
    explorerTx: "https://polygonscan.com/tx/",
    explorerAddr: "https://polygonscan.com/address/",
    relaySupported: true,
    category: "major",
  },
  {
    id: 59144,
    key: "linea",
    name: "Linea",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://rpc.linea.build",
    alchemySubdomain: "linea-mainnet",
    explorerTx: "https://lineascan.build/tx/",
    explorerAddr: "https://lineascan.build/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 324,
    key: "era",
    name: "zkSync Era",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://mainnet.era.zksync.io",
    alchemySubdomain: "zksync-mainnet",
    explorerTx: "https://explorer.zksync.io/tx/",
    explorerAddr: "https://explorer.zksync.io/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 534352,
    key: "scrl",
    name: "Scroll",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://rpc.scroll.io",
    alchemySubdomain: "scroll-mainnet",
    explorerTx: "https://scrollscan.com/tx/",
    explorerAddr: "https://scrollscan.com/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 81457,
    key: "blast",
    name: "Blast",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://rpc.blast.io",
    fallbackRpcs: ["https://blast.drpc.org"],
    publicRpcDead: true,
    alchemySubdomain: "blast-mainnet",
    explorerTx: "https://blastscan.io/tx/",
    explorerAddr: "https://blastscan.io/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 5000,
    key: "mnt",
    name: "Mantle",
    nativeSymbol: "MNT",
    coingeckoId: "mantle",
    publicRpc: "https://rpc.mantle.xyz",
    alchemySubdomain: "mantle-mainnet",
    explorerTx: "https://mantlescan.xyz/tx/",
    explorerAddr: "https://mantlescan.xyz/address/",
    relaySupported: true,
    category: "l2",
  },
  {
    id: 34443,
    key: "mode",
    name: "Mode",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://mainnet.mode.network",
    explorerTx: "https://modescan.io/tx/",
    explorerAddr: "https://modescan.io/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 167000,
    key: "taiko",
    name: "Taiko",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://rpc.mainnet.taiko.xyz",
    explorerTx: "https://taikoscan.io/tx/",
    explorerAddr: "https://taikoscan.io/address/",
    relaySupported: false,
    category: "airdrop",
  },
  {
    id: 43114,
    key: "avax",
    name: "Avalanche",
    nativeSymbol: "AVAX",
    coingeckoId: "avalanche-2",
    publicRpc: "https://avalanche-c-chain-rpc.publicnode.com",
    fallbackRpcs: ["https://api.avax.network/ext/bc/C/rpc", "https://avalanche.drpc.org"],
    alchemySubdomain: "avax-mainnet",
    explorerTx: "https://snowtrace.io/tx/",
    explorerAddr: "https://snowtrace.io/address/",
    relaySupported: true,
    category: "major",
  },
  {
    id: 100,
    key: "xdai",
    name: "Gnosis",
    nativeSymbol: "xDAI",
    coingeckoId: "xdai",
    publicRpc: "https://gnosis-rpc.publicnode.com",
    alchemySubdomain: "gnosis-mainnet",
    explorerTx: "https://gnosisscan.io/tx/",
    explorerAddr: "https://gnosisscan.io/address/",
    relaySupported: true,
    category: "alt",
  },
  {
    id: 42170,
    key: "nova",
    name: "Arbitrum Nova",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://nova.arbitrum.io/rpc",
    alchemySubdomain: "arbnova-mainnet",
    explorerTx: "https://nova.arbiscan.io/tx/",
    explorerAddr: "https://nova.arbiscan.io/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 130,
    key: "uni",
    name: "Unichain",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://mainnet.unichain.org",
    alchemySubdomain: "unichain-mainnet",
    explorerTx: "https://uniscan.xyz/tx/",
    explorerAddr: "https://uniscan.xyz/address/",
    relaySupported: true,
    category: "l2",
  },
  {
    id: 57073,
    key: "ink",
    name: "Ink",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://rpc-gel.inkonchain.com",
    alchemySubdomain: "ink-mainnet",
    explorerTx: "https://explorer.inkonchain.com/tx/",
    explorerAddr: "https://explorer.inkonchain.com/address/",
    relaySupported: true,
    category: "l2",
  },
  {
    id: 2741,
    key: "abs",
    name: "Abstract",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://api.mainnet.abs.xyz",
    alchemySubdomain: "abstract-mainnet",
    explorerTx: "https://abscan.org/tx/",
    explorerAddr: "https://abscan.org/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 7777777,
    key: "zora",
    name: "Zora",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://rpc.zora.energy",
    alchemySubdomain: "zora-mainnet",
    explorerTx: "https://explorer.zora.energy/tx/",
    explorerAddr: "https://explorer.zora.energy/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 252,
    key: "fraxtal",
    name: "Fraxtal",
    nativeSymbol: "frxETH",
    coingeckoId: "ethereum",
    publicRpc: "https://rpc.frax.com",
    explorerTx: "https://fraxscan.com/tx/",
    explorerAddr: "https://fraxscan.com/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 360,
    key: "shape",
    name: "Shape",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://mainnet.shape.network",
    alchemySubdomain: "shape-mainnet",
    explorerTx: "https://shapescan.xyz/tx/",
    explorerAddr: "https://shapescan.xyz/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 204,
    key: "opbnb",
    name: "opBNB",
    nativeSymbol: "BNB",
    coingeckoId: "binancecoin",
    publicRpc: "https://opbnb-mainnet-rpc.bnbchain.org",
    alchemySubdomain: "opbnb-mainnet",
    explorerTx: "https://opbnbscan.com/tx/",
    explorerAddr: "https://opbnbscan.com/address/",
    relaySupported: false,
    category: "alt",
  },
  {
    id: 169,
    key: "manta",
    name: "Manta Pacific",
    nativeSymbol: "ETH",
    coingeckoId: "ethereum",
    publicRpc: "https://pacific-rpc.manta.network/http",
    explorerTx: "https://pacific-explorer.manta.network/tx/",
    explorerAddr: "https://pacific-explorer.manta.network/address/",
    relaySupported: true,
    category: "airdrop",
  },
  {
    id: 999,
    key: "hyperevm",
    name: "HyperEVM",
    nativeSymbol: "HYPE",
    coingeckoId: "hyperliquid",
    publicRpc: "https://rpc.hyperliquid.xyz/evm",
    explorerTx: "https://purrsec.com/tx/",
    explorerAddr: "https://purrsec.com/address/",
    relaySupported: true,
    category: "alt",
  },
  {
    id: 196,
    key: "xlayer",
    name: "X Layer",
    nativeSymbol: "OKB",
    coingeckoId: "okb",
    publicRpc: "https://rpc.xlayer.tech",
    explorerTx: "https://www.oklink.com/xlayer/tx/",
    explorerAddr: "https://www.oklink.com/xlayer/address/",
    relaySupported: false,
    category: "alt",
  },
  {
    id: 1116,
    key: "core",
    name: "Core",
    nativeSymbol: "CORE",
    coingeckoId: "coredaoorg",
    publicRpc: "https://rpc.coredao.org",
    explorerTx: "https://scan.coredao.org/tx/",
    explorerAddr: "https://scan.coredao.org/address/",
    relaySupported: false,
    category: "alt",
  },
  {
    id: 42220,
    key: "celo",
    name: "Celo",
    nativeSymbol: "CELO",
    coingeckoId: "celo",
    publicRpc: "https://forno.celo.org",
    alchemySubdomain: "celo-mainnet",
    explorerTx: "https://celoscan.io/tx/",
    explorerAddr: "https://celoscan.io/address/",
    relaySupported: true,
    category: "alt",
  },
];

/** High-liquidity ERC-20 stables & wrapped tokens scanned directly on major L2s */
export const POPULAR_ERC20_BY_CHAIN: Record<
  number,
  Array<{ symbol: string; address: `0x${string}`; decimals: number; coingeckoId: string }>
> = {
  1: [
    { symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDT", address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6, coingeckoId: "tether" },
    { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18, coingeckoId: "ethereum" },
  ],
  42161: [
    { symbol: "USDC", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDC.e", address: "0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDT", address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", decimals: 6, coingeckoId: "tether" },
    { symbol: "WETH", address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", decimals: 18, coingeckoId: "ethereum" },
    { symbol: "ARB", address: "0x912CE59144191C1204E64559FE8253a0e49E6548", decimals: 18, coingeckoId: "arbitrum" },
  ],
  8453: [
    { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDbC", address: "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "WETH", address: "0x4200000000000000000000000000000000000006", decimals: 18, coingeckoId: "ethereum" },
  ],
  10: [
    { symbol: "USDC", address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDC.e", address: "0x7F5c764cBc14f9669B88837ca1490cCa17c31607", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDT", address: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", decimals: 6, coingeckoId: "tether" },
    { symbol: "OP", address: "0x4200000000000000000000000000000000000042", decimals: 18, coingeckoId: "optimism" },
  ],
  56: [
    { symbol: "USDT", address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18, coingeckoId: "tether" },
    { symbol: "USDC", address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimals: 18, coingeckoId: "usd-coin" },
  ],
  137: [
    { symbol: "USDC", address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDC.e", address: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDT", address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", decimals: 6, coingeckoId: "tether" },
  ],
  59144: [
    { symbol: "USDC", address: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDT", address: "0xA219439258ca9da29E9Cc4cE5596924745e12B93", decimals: 6, coingeckoId: "tether" },
  ],
  324: [
    { symbol: "USDC", address: "0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDC.e", address: "0x3355df6D4c9C3035724Fd0e3914dE96A5a83aaf4", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "ZK", address: "0x5A7d6b2F92C77FAD6CCaBd7EE0624E64907Eaf3E", decimals: 18, coingeckoId: "zksync" },
  ],
  534352: [
    { symbol: "USDC", address: "0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4", decimals: 6, coingeckoId: "usd-coin" },
    { symbol: "USDT", address: "0xf55BEC9cafDbE8730f096Aa55dad6D22d44099Df", decimals: 6, coingeckoId: "tether" },
  ],
  81457: [
    { symbol: "USDB", address: "0x4300000000000000000000000000000000000003", decimals: 18, coingeckoId: "usd-coin" },
  ],
};

/** Starknet canonical tokens & popular forgotten LP pairs */
export const STARKNET_TOKENS = [
  {
    symbol: "ETH",
    address: "0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7",
    decimals: 18,
    coingeckoId: "ethereum",
    layerswapSymbol: "ETH",
  },
  {
    symbol: "STRK",
    address: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d",
    decimals: 18,
    coingeckoId: "starknet",
    layerswapSymbol: "STRK",
  },
  {
    symbol: "USDC",
    address: "0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb",
    decimals: 6,
    coingeckoId: "usd-coin",
    layerswapSymbol: "USDC",
  },
  {
    symbol: "USDC.e",
    address: "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8",
    decimals: 6,
    coingeckoId: "usd-coin",
    layerswapSymbol: null,
  },
  {
    symbol: "USDT",
    address: "0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8",
    decimals: 6,
    coingeckoId: "tether",
    layerswapSymbol: "USDT",
  },
  {
    symbol: "DAIv0",
    address: "0x00da114221cb83fa859dbdb4c44beeaa0bb37c7537ad5ae66fe5e0efd20e6eb3",
    decimals: 18,
    coingeckoId: "dai",
    layerswapSymbol: null,
  },
  {
    symbol: "DAI",
    address: "0x05574eb6b8789a91466f902c380d978e472db68170ff82a5b650b95a58ddf4ad",
    decimals: 18,
    coingeckoId: "dai",
    layerswapSymbol: null,
  },
  {
    symbol: "wstETH",
    address: "0x042b8f0484674ca266ac5d08e4ac6a3fe65bd3129795def2dca5c34ecc5f96d2",
    decimals: 18,
    coingeckoId: "wrapped-steth",
    layerswapSymbol: null,
  },
  {
    symbol: "WBTC",
    address: "0x03fe2b97c1fd336e750087d68b9b867997fd64a2661ff3ca5a7c771641e8e7ac",
    decimals: 8,
    coingeckoId: "bitcoin",
    layerswapSymbol: null,
  },
  {
    symbol: "EKUBO",
    address: "0x075afe6402ad5a5c20dd25e10ec3b3986acaa647b77e4ae24b0cbc9a54a27a87",
    decimals: 18,
    coingeckoId: "ekubo-protocol",
    layerswapSymbol: null,
  },
  {
    symbol: "LORDS",
    address: "0x0124aeb495b947201f5fac96fd1138e326ad86195b98df6dec9009158a533b49",
    decimals: 18,
    coingeckoId: "lords",
    layerswapSymbol: null,
  },
  {
    symbol: "NSTR",
    address: "0x00c530f2c0aa4c16a0806365b0898499fba372e5df7a7172dc6fe9ba777e8007",
    decimals: 18,
    coingeckoId: "nostra",
    layerswapSymbol: null,
  },
  {
    symbol: "xSTRK",
    address: "0x028d709c875c0ceac3dce7065bec5328186dc89fe254527084d1689910954b0a",
    decimals: 18,
    coingeckoId: "starknet",
    layerswapSymbol: null,
  },
] as const;

/** Verified Starknet Mainnet DeFi contracts (Ekubo Positions NFT, zkLend zTokens, Nostra iTokens) */
export const STARKNET_EKUBO_POSITIONS_NFT =
  "0x07b696af58c967c1b14c9dde0ace001720635a660a8e90c565ea459345318b30";

export const STARKNET_LENDING_RECEIPTS = [
  {
    protocol: "zkLend",
    symbol: "zETH",
    address: "0x01b5bd713e72fdc5d63ffd83762f81297f6175a5e0a4771cdadbc1dd5fe72cb1",
    decimals: 18,
    coingeckoId: "ethereum",
    url: "https://app.zklend.com",
  },
  {
    protocol: "zkLend",
    symbol: "zUSDC",
    address: "0x047ad51726d891f972e74e4ad858a261b43869f7126ce7436ee0b2529a98f486",
    decimals: 6,
    coingeckoId: "usd-coin",
    url: "https://app.zklend.com",
  },
  {
    protocol: "zkLend",
    symbol: "zUSDT",
    address: "0x00811d8da5dc8a2206ea7fd0b28627c2d77280a515126e62baa4d78e22714c4a",
    decimals: 6,
    coingeckoId: "tether",
    url: "https://app.zklend.com",
  },
  {
    protocol: "zkLend",
    symbol: "zSTRK",
    address: "0x06d8fa671ef84f791b7f601fa79fea8f6ceb70b5fa84189e3159d532162efc21",
    decimals: 18,
    coingeckoId: "starknet",
    url: "https://app.zklend.com",
  },
  {
    protocol: "zkLend",
    symbol: "zWBTC",
    address: "0x02b9ea3acdb23da566cee8e8beae3125a1458e720dea68c4a9a7a2d8eb5bbb4a",
    decimals: 8,
    coingeckoId: "bitcoin",
    url: "https://app.zklend.com",
  },
  {
    protocol: "Nostra",
    symbol: "iETH",
    address: "0x057146f6409deb4c9fa12866915dd952aa07c1eb2752e451d7f3b042086bdeb8",
    decimals: 18,
    coingeckoId: "ethereum",
    url: "https://app.nostra.finance",
  },
  {
    protocol: "Nostra",
    symbol: "iUSDC",
    address: "0x029959a546dda754dc823a7b8aa65862c5825faeaaf7938741d8ca6bfdc69e4e",
    decimals: 6,
    coingeckoId: "usd-coin",
    url: "https://app.nostra.finance",
  },
] as const;

export const STARKNET_JEDISWAP_LPS = [
  {
    name: "JediSwap USDC.e/USDT LP",
    pairAddress: "0x05801bdad32f343035fb242e98d1e9371ae85bc1543962fedea16c59b35bd19b",
    routerAddress: "0x041fd22b238fa21cfcf5dd45a8548974d8263b3a531a60388411c5e230f97023",
    token0: "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8",
    token1: "0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8",
    token0Decimals: 6,
    token1Decimals: 6,
    token0Symbol: "USDC.e",
    token1Symbol: "USDT",
  },
  {
    name: "JediSwap ETH/USDC.e LP",
    pairAddress: "0x04d0390b777b424e43839cd1e744799f3de6c176c7e32c1812a41dbd9c19db6a",
    routerAddress: "0x041fd22b238fa21cfcf5dd45a8548974d8263b3a531a60388411c5e230f97023",
    token0: "0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7",
    token1: "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8",
    token0Decimals: 18,
    token1Decimals: 6,
    token0Symbol: "ETH",
    token1Symbol: "USDC.e",
  },
] as const;

export const SOLANA_CONSTANTS = {
  PUBLIC_RPC: "https://api.mainnet-beta.solana.com",
  FALLBACK_RPCS: [
    "https://solana-rpc.publicnode.com",
    "https://api.mainnet-beta.solana.com",
  ],
  TOKEN_PROGRAM_ID: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  TOKEN_2022_PROGRAM_ID: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  JUP_MINT: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  JUP_LOCKER_PROGRAM: "voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj",
  JUP_LOCKER_BASE: "CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN",
  ATA_RENT_LAMPORTS: 2_039_280,
};

export const AVNU_PAYMASTER_URL = "https://starknet.paymaster.avnu.fi";
export const AVNU_API_URL = "https://starknet.api.avnu.fi";
export const LAYERSWAP_API_URL = "https://api.layerswap.io/api/v2";
export const RELAY_API_URL = "https://api.relay.link";

/**
 * Native gas token & public RPC metadata for additional 2025-2026 EVM chains
 * beyond the core 28 RPC-fallback networks (used for gasPricesUsd & Merkl/bridge checks).
 */
export interface ExtraEvmChainMeta {
  id: number;
  key: string;
  name: string;
  nativeSymbol: string;
  coingeckoId: string;
  rpcs: string[];
}

export const EXTRA_EVM_CHAINS: readonly ExtraEvmChainMeta[] = [
  { id: 146, key: "sonic", name: "Sonic", nativeSymbol: "S", coingeckoId: "sonic-3", rpcs: ["https://rpc.soniclabs.com", "https://sonic.drpc.org"] },
  { id: 80094, key: "bera", name: "Berachain", nativeSymbol: "BERA", coingeckoId: "berachain-bera", rpcs: ["https://rpc.berachain.com", "https://berachain.drpc.org"] },
  { id: 480, key: "world", name: "World Chain", nativeSymbol: "ETH", coingeckoId: "ethereum", rpcs: ["https://worldchain-mainnet.g.alchemy.com/public", "https://worldchain.drpc.org"] },
  { id: 1868, key: "soneium", name: "Soneium", nativeSymbol: "ETH", coingeckoId: "ethereum", rpcs: ["https://rpc.soneium.org", "https://soneium.drpc.org"] },
  { id: 33139, key: "ape", name: "ApeChain", nativeSymbol: "APE", coingeckoId: "apecoin", rpcs: ["https://rpc.apechain.com"] },
  { id: 1329, key: "sei", name: "Sei", nativeSymbol: "SEI", coingeckoId: "sei-network", rpcs: ["https://evm-rpc.sei-apis.com", "https://sei.drpc.org"] },
  { id: 14, key: "flr", name: "Flare", nativeSymbol: "FLR", coingeckoId: "flare-networks", rpcs: ["https://flare-api.flare.network/ext/C/rpc"] },
  { id: 25, key: "cro", name: "Cronos", nativeSymbol: "CRO", coingeckoId: "crypto-com-chain", rpcs: ["https://evm.cronos.org", "https://cronos.drpc.org"] },
  { id: 250, key: "ftm", name: "Fantom", nativeSymbol: "FTM", coingeckoId: "fantom", rpcs: ["https://fantom-rpc.publicnode.com", "https://fantom.drpc.org"] },
  { id: 1088, key: "metis", name: "Metis", nativeSymbol: "METIS", coingeckoId: "metis-token", rpcs: ["https://andromeda.metis.io/?owner=1088", "https://metis.drpc.org"] },
  { id: 1101, key: "pze", name: "Polygon zkEVM", nativeSymbol: "ETH", coingeckoId: "ethereum", rpcs: ["https://zkevm-rpc.com", "https://polygon-zkevm.drpc.org"] },
  { id: 143, key: "monad", name: "Monad", nativeSymbol: "MON", coingeckoId: "monad", rpcs: ["https://rpc.monad.xyz"] },
] as const;

export const EVM_NATIVE_COINGECKO_BY_CHAIN_ID: Record<number, string> = {
  ...Object.fromEntries(EVM_CHAINS.map((c) => [c.id, c.coingeckoId])),
  ...Object.fromEntries(EXTRA_EVM_CHAINS.map((c) => [c.id, c.coingeckoId])),
};

const EVM_NATIVE_COINGECKO_BY_KEY: Record<string, string> = {
  ...Object.fromEntries(EVM_CHAINS.map((c) => [c.key.toLowerCase(), c.coingeckoId])),
  ...Object.fromEntries(EXTRA_EVM_CHAINS.map((c) => [c.key.toLowerCase(), c.coingeckoId])),
  wc: "ethereum",
  worldchain: "ethereum",
  hyper: "hyperliquid",
  berachain: "berachain-bera",
  apechain: "apecoin",
  flare: "flare-networks",
  cronos: "crypto-com-chain",
  fantom: "fantom",
  polygon: "polygon-ecosystem-token",
  pol: "polygon-ecosystem-token",
  arbitrum: "ethereum",
  optimism: "ethereum",
  scroll: "ethereum",
  zksync: "ethereum",
  mon: "monad",
};

export function getEvmNativeCoingeckoId(
  chainId?: number,
  chainKey?: string,
  nativeTokenId?: string
): string | null {
  if (typeof chainId === "number" && chainId > 0 && EVM_NATIVE_COINGECKO_BY_CHAIN_ID[chainId]) {
    return EVM_NATIVE_COINGECKO_BY_CHAIN_ID[chainId];
  }
  const key = (chainKey || "").toLowerCase().trim();
  if (key && EVM_NATIVE_COINGECKO_BY_KEY[key]) {
    return EVM_NATIVE_COINGECKO_BY_KEY[key];
  }
  const nativeId = (nativeTokenId || "").toLowerCase().trim();
  if (nativeId === "eth" || nativeId === "weth") return "ethereum";
  if (nativeId === "pol" || nativeId === "matic") return "polygon-ecosystem-token";
  if (nativeId === "bnb") return "binancecoin";
  if (nativeId === "avax") return "avalanche-2";
  if (nativeId === "mnt") return "mantle";
  if (nativeId === "xdai" || nativeId === "dai") return "xdai";
  if (nativeId === "hype") return "hyperliquid";
  if (nativeId === "s" || nativeId === "sonic") return "sonic-3";
  if (nativeId === "bera") return "berachain-bera";
  if (nativeId === "ape") return "apecoin";
  if (nativeId === "sei") return "sei-network";
  if (nativeId === "flr") return "flare-networks";
  if (nativeId === "cro") return "crypto-com-chain";
  if (nativeId === "ftm") return "fantom";
  if (nativeId === "metis") return "metis-token";
  if (nativeId === "mon" || nativeId === "monad") return "monad";
  if (nativeId === "celo") return "celo";
  if (nativeId === "core") return "coredaoorg";
  if (nativeId === "okb") return "okb";
  return null;
}

const EVM_CHAIN_BY_ID = new Map<number, EvmChainConfig>(EVM_CHAINS.map((c) => [c.id, c]));
const EXTRA_CHAIN_BY_ID = new Map<number, ExtraEvmChainMeta>(EXTRA_EVM_CHAINS.map((c) => [c.id, c]));

/**
 * Returns ordered RPC URLs for an EVM chain ID (primary first, then fallbacks).
 * Chains flagged `publicRpcDead` (e.g. Blast, where keyless public RPCs are offline) only
 * return an Alchemy endpoint when an Alchemy key is configured, avoiding guaranteed dead-DNS errors.
 */
export function getEvmRpcUrls(chainId: number, alchemyKey?: string | null): string[] {
  const cfg = EVM_CHAIN_BY_ID.get(chainId);
  if (cfg) {
    if (cfg.publicRpcDead) {
      const key = (alchemyKey ?? process.env.ALCHEMY_API_KEY ?? "").trim();
      if (key && cfg.alchemySubdomain) {
        return [`https://${cfg.alchemySubdomain}.g.alchemy.com/v2/${key}`];
      }
      return [];
    }
    return [...new Set([cfg.publicRpc, ...(cfg.fallbackRpcs || [])].filter(Boolean))];
  }
  const extra = EXTRA_CHAIN_BY_ID.get(chainId);
  if (extra) {
    return [...new Set(extra.rpcs.filter(Boolean))];
  }
  return [];
}

function isProviderLevelRpcError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = Number((err as { code?: unknown }).code);
  const msg = String((err as { message?: unknown }).message || "");
  // Contract execution reverts should NOT trigger fallback to another node
  if (/execution reverted|revert/i.test(msg)) return false;
  if ([35, 429, -32005, -32016, -32051, -32603].includes(code)) return true;
  return /rate limit|too many|free plan|disabled|not available|unauthorized|forbidden|upgrade/i.test(msg);
}

/**
 * Shared JSON-RPC POST helper with automatic multi-RPC failover across `getEvmRpcUrls(chainId)`.
 * Supports both single JSON-RPC objects and batch arrays.
 */
export async function ethRpcCallWithFailover<T = unknown>(
  chainId: number,
  body: unknown,
  timeoutMs = 4500
): Promise<T | null> {
  const urls = getEvmRpcUrls(chainId);
  if (urls.length === 0) return null;
  const isBatch = Array.isArray(body);
  const payload = JSON.stringify(body);

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      if (!res.ok) continue;
      const json = await res.json();
      if (isBatch) {
        if (!Array.isArray(json) || json.length === 0) continue;
        if (json.every((item) => item?.result === undefined && isProviderLevelRpcError(item?.error))) {
          continue;
        }
        return json as T;
      }
      if (!json || typeof json !== "object" || Array.isArray(json)) continue;
      const obj = json as { result?: unknown; error?: unknown };
      if (obj.result === undefined && isProviderLevelRpcError(obj.error)) {
        continue;
      }
      return json as T;
    } catch {
      // try next fallback RPC
    }
  }
  return null;
}

/**
 * Shared process-wide Rabby API pacing queue so concurrent EVM scans (`token_list`,
 * `complex_protocol_list`, `collection_list`, AGW probes) never burst into IP-wide 429s.
 */
const RABBY_PACER_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  accept: "application/json",
};
const RABBY_MIN_SPACING_MS = 95;
let rabbyNextSlotAt = 0;
let rabbyCooldownUntil = 0;
let rabbyQueueTail: Promise<void> = Promise.resolve();

function acquireRabbySlot(): Promise<void> {
  const ticket = rabbyQueueTail.then(async () => {
    const now = Date.now();
    const target = Math.max(now, rabbyNextSlotAt, rabbyCooldownUntil);
    rabbyNextSlotAt = target + RABBY_MIN_SPACING_MS;
    const waitMs = target - now;
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
  });
  rabbyQueueTail = ticket.catch(() => undefined);
  return ticket;
}

export async function rabbyFetch<T>(
  url: string,
  timeoutMs = 5500,
  maxRetriesOn429 = 1
): Promise<T | null> {
  const isCoreEndpoint =
    url.includes("/user/total_balance") || url.includes("/user/complex_protocol_list");
  for (let attempt = 0; attempt <= maxRetriesOn429; attempt++) {
    await acquireRabbySlot();
    try {
      const res = await fetch(url, {
        headers: RABBY_PACER_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 429) {
        const retryAfterRaw = res.headers.get("retry-after");
        const after = retryAfterRaw ? Number(retryAfterRaw) : 0;
        const maxAllowedAfter = isCoreEndpoint ? 6 : 4;
        if (Number.isFinite(after) && after > maxAllowedAfter) {
          rabbyCooldownUntil = Math.max(
            rabbyCooldownUntil,
            Date.now() + Math.min(after * 1000, 3500)
          );
          return null;
        }
        if (attempt >= maxRetriesOn429) {
          rabbyCooldownUntil = Math.max(rabbyCooldownUntil, Date.now() + 1100);
          return null;
        }
        const gentleJitterMs = 600 + Math.random() * 300;
        const waitMs =
          Number.isFinite(after) && after > 0
            ? Math.min(after * 1000, 2500) + Math.random() * 200
            : isCoreEndpoint && attempt === 0
              ? gentleJitterMs
              : 1100 * (attempt + 1) + Math.random() * 250;
        rabbyCooldownUntil = Math.max(rabbyCooldownUntil, Date.now() + waitMs);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (res.status >= 500 && attempt === 0 && maxRetriesOn429 > 0) {
        await new Promise((r) => setTimeout(r, 600 + Math.random() * 300));
        continue;
      }
      return null;
    } catch {
      if (attempt === 0 && maxRetriesOn429 > 0 && isCoreEndpoint) {
        await new Promise((r) => setTimeout(r, 600 + Math.random() * 300));
        continue;
      }
      return null;
    }
  }
  return null;
}

/**
 * Free-first RPC resolvers — standard scans cost $0 on public RPCs and NEVER drain host Alchemy CUs.
 * Paid archive keys are ONLY used when explicitly requested via BYOK or quota-guarded Deep History.
 */
export function resolvePublicEvmRpc(chain: EvmChainConfig): string {
  return chain.publicRpc;
}

export function resolvePublicSolanaRpcs(): string[] {
  return [...SOLANA_CONSTANTS.FALLBACK_RPCS];
}

export function resolvePublicStarknetRpc(): string {
  const custom = (process.env.STARKNET_RPC_URL || "").trim();
  if (custom) return custom;
  return "https://starknet-rpc.publicnode.com";
}

export function resolveArchiveAlchemyKey(
  userAlchemyKey?: string | null,
  allowServerFallback = false
): string {
  const userKey = (userAlchemyKey || "").trim();
  if (userKey && /^[a-zA-Z0-9_-]{12,128}$/.test(userKey)) {
    return userKey;
  }
  if (allowServerFallback) {
    return (process.env.ALCHEMY_API_KEY || "").trim();
  }
  return "";
}

const PRIVATE_OR_LOCAL_HOST_RE =
  /^(localhost|.*\.local|.*\.internal|.*\.localhost|.*\.nip\.io|nip\.io|.*\.sslip\.io|sslip\.io|.*\.xip\.io|xip\.io|.*\.localtest\.me|localtest\.me|.*\.lvh\.me|lvh\.me|.*\.home\.arpa|.*\.lan|.*\.corp|.*\.intranet|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[?::1\]?|\[?fc[0-9a-f]{2}:.*|\[?fd[0-9a-f]{2}:.*|\[?fe80:.*)$/i;

const ALLOWED_SOLANA_RPC_HOST_SUFFIXES = [
  "helius-rpc.com",
  "g.alchemy.com",
  "quiknode.pro",
  "triton.one",
  "ankr.com",
  "chainstack.com",
  "publicnode.com",
  "drpc.org",
  "mainnet-beta.solana.com",
  "rpcpool.com",
  "shyft.to",
  "syndica.io",
  "hellomoon.io",
  "extrnode.com",
  "getblock.io",
  "blockpi.network",
  "tatum.io",
  "quicknode.com",
] as const;

export function isSafePublicHttpsRpcUrl(raw: string): boolean {
  if (!raw || raw.length < 12 || raw.length > 300) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    if (u.port && u.port !== "443") return false;
    const host = u.hostname.toLowerCase().replace(/\.+$/, "");
    if (!host || !host.includes(".")) return false;
    // Block raw IPv4, hex/octal/decimal integer IP encodings, and IPv6 literals
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^\d+$/.test(host) || host.startsWith("[")) {
      return false;
    }
    if (PRIVATE_OR_LOCAL_HOST_RE.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

function isAllowedSolanaRpcHost(raw: string): boolean {
  if (!isSafePublicHttpsRpcUrl(raw)) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/\.+$/, "");
    return ALLOWED_SOLANA_RPC_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

export function resolveArchiveSolanaRpc(
  userSolanaRpc?: string | null,
  userAlchemyKey?: string | null,
  allowServerFallback = false
): string | null {
  const rawUserRpc = (userSolanaRpc || "").trim();
  if (rawUserRpc && isAllowedSolanaRpcHost(rawUserRpc)) {
    return rawUserRpc;
  }
  const userAlch = (userAlchemyKey || "").trim();
  if (userAlch && /^[a-zA-Z0-9_-]{12,128}$/.test(userAlch)) {
    return `https://solana-mainnet.g.alchemy.com/v2/${userAlch}`;
  }
  if (allowServerFallback) {
    const custom = (process.env.SOLANA_RPC_URL || "").trim();
    if (custom) return custom;
    const serverAlch = (process.env.ALCHEMY_API_KEY || "").trim();
    if (serverAlch) return `https://solana-mainnet.g.alchemy.com/v2/${serverAlch}`;
  }
  return null;
}

/** Legacy helpers kept for CLI / relay routes — free public RPC first */
export function resolveServerEvmRpc(chain: EvmChainConfig): string {
  return resolvePublicEvmRpc(chain);
}

export function resolveServerSolanaRpc(): string {
  const custom = (process.env.SOLANA_RPC_URL || "").trim();
  if (custom) return custom;
  return SOLANA_CONSTANTS.FALLBACK_RPCS[0];
}

export function resolveServerStarknetRpc(): string {
  return resolvePublicStarknetRpc();
}

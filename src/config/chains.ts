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
    publicRpc: "https://polygon-bor-rpc.publicnode.com",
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
    publicRpc: "https://blast-rpc.publicnode.com",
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
  {
    name: "JediSwap ETH/STRK LP",
    pairAddress: "0x05726725e9507c3586cc0516449e2c74d9b201ab2747752bb0251aaa263c9a2",
    routerAddress: "0x041fd22b238fa21cfcf5dd45a8548974d8263b3a531a60388411c5e230f97023",
    token0: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d",
    token1: "0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7",
    token0Decimals: 18,
    token1Decimals: 18,
    token0Symbol: "STRK",
    token1Symbol: "ETH",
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
  /^(localhost|.*\.local|.*\.internal|.*\.localhost|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|\[?::1\]?|\[?fc[0-9a-f]{2}:.*|\[?fd[0-9a-f]{2}:.*|\[?fe80:.*)$/i;

function isSafePublicHttpsRpcUrl(raw: string): boolean {
  if (!raw || raw.length < 12 || raw.length > 300) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    if (u.port && u.port !== "443") return false;
    const host = u.hostname.toLowerCase();
    if (!host || !host.includes(".")) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")) return false;
    if (PRIVATE_OR_LOCAL_HOST_RE.test(host)) return false;
    return true;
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
  if (rawUserRpc && isSafePublicHttpsRpcUrl(rawUserRpc)) {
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

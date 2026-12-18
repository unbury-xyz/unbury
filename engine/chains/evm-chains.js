/**
 * Comprehensive registry of 55+ EVM L1/L2/sub-network chains.
 * Includes:
 * - Public RPC + fallback RPC
 * - Native gas symbol & DefiLlama chain slug
 * - opStack flag (for accurate L1 data fee estimation during sweeps)
 * - Free keyless Blockscout v2 / Routescan API URLs for unknown ERC-20 discovery
 * - Curated major ERC-20 tokens (always checked via RPC even if explorer API rate-limits)
 */
export const EVM_CHAINS = [
  {
    id: 1, key: 'ethereum', name: 'Ethereum', native: 'ETH', llama: 'ethereum',
    rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'],
    blockscout: 'https://eth.blockscout.com',
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
      { symbol: 'USDT', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
      { symbol: 'WETH', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', decimals: 18 },
      { symbol: 'DAI',  address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', decimals: 18 },
      { symbol: 'WBTC', address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', decimals: 8 },
    ],
  },
  {
    id: 42161, key: 'arbitrum', name: 'Arbitrum One', native: 'ETH', llama: 'arbitrum',
    rpcs: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com'],
    blockscout: 'https://arbitrum.blockscout.com',
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC',   address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
      { symbol: 'USDC.e', address: '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', decimals: 6 },
      { symbol: 'USDT',   address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6 },
      { symbol: 'WETH',   address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', decimals: 18 },
      { symbol: 'ARB',    address: '0x912CE59144191C1204E64559FE8253a0e49E6548', decimals: 18 },
      { symbol: 'WBTC',   address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 },
      { symbol: 'DAI',    address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', decimals: 18 },
    ],
  },
  {
    id: 42170, key: 'arb-nova', name: 'Arbitrum Nova', native: 'ETH', llama: 'arbitrum_nova',
    rpcs: ['https://nova.arbitrum.io/rpc', 'https://arbitrum-nova-rpc.publicnode.com'],
    blockscout: 'https://arbitrum-nova.blockscout.com',
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0x750ba8b76187092B0D1E87E28daaf484d1b5273b', decimals: 6 },
      { symbol: 'WETH', address: '0x722E8BdD2ce80A4422E880164f2079488e115365', decimals: 18 },
      { symbol: 'ARB',  address: '0xf823C3cD3CeBE0a1fA952ba88Dc9EEf8e0Bf46AD', decimals: 18 },
    ],
  },
  {
    id: 8453, key: 'base', name: 'Base', native: 'ETH', llama: 'base', opStack: true,
    rpcs: ['https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://mainnet.base.org'],
    blockscout: 'https://base.blockscout.com',
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC',  address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
      { symbol: 'USDbC', address: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA', decimals: 6 },
      { symbol: 'WETH',  address: '0x4200000000000000000000000000000000000006', decimals: 18 },
      { symbol: 'cbBTC', address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', decimals: 8 },
      { symbol: 'AERO',  address: '0x940181a94A35A4569E4529A3CDfB74e38FD98631', decimals: 18 },
      { symbol: 'DAI',   address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', decimals: 18 },
    ],
  },
  {
    id: 10, key: 'optimism', name: 'Optimism', native: 'ETH', llama: 'optimism', opStack: true,
    rpcs: ['https://optimism-rpc.publicnode.com', 'https://optimism.drpc.org', 'https://mainnet.optimism.io'],
    blockscout: 'https://optimism.blockscout.com',
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC',   address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6 },
      { symbol: 'USDC.e', address: '0x7F5c764cBc14f9669B88837ca1490cCa17c31607', decimals: 6 },
      { symbol: 'USDT',   address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', decimals: 6 },
      { symbol: 'OP',     address: '0x4200000000000000000000000000000000000042', decimals: 18 },
      { symbol: 'WETH',   address: '0x4200000000000000000000000000000000000006', decimals: 18 },
      { symbol: 'DAI',    address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', decimals: 18 },
    ],
  },
  {
    id: 137, key: 'polygon', name: 'Polygon', native: 'POL', llama: 'polygon',
    rpcs: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org'],
    blockscout: 'https://polygon.blockscout.com',
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC',   address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 },
      { symbol: 'USDC.e', address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', decimals: 6 },
      { symbol: 'USDT',   address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6 },
      { symbol: 'WETH',   address: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', decimals: 18 },
      { symbol: 'WBTC',   address: '0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6', decimals: 8 },
      { symbol: 'WPOL',   address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', decimals: 18 },
      { symbol: 'DAI',    address: '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063', decimals: 18 },
    ],
  },
  {
    id: 1101, key: 'polygon-zkevm', name: 'Polygon zkEVM', native: 'ETH', llama: 'polygon_zkevm',
    rpcs: ['https://zkevm-rpc.com', 'https://polygon-zkevm.drpc.org'],
    blockscout: 'https://zkevm.blockscout.com',
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0xA8CE8aee21bC2A48a5EF670afCc9274C7bbbC035', decimals: 6 },
      { symbol: 'USDT', address: '0x1E4a5963aBFD975d8c9021ce480b42188849D41d', decimals: 6 },
    ],
  },
  {
    id: 56, key: 'bsc', name: 'BNB Smart Chain', native: 'BNB', llama: 'bsc',
    rpcs: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.binance.org'],
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
      { symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
      { symbol: 'WBNB', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimals: 18 },
      { symbol: 'ETH',  address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', decimals: 18 },
      { symbol: 'CAKE', address: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', decimals: 18 },
    ],
  },
  {
    id: 204, key: 'opbnb', name: 'opBNB', native: 'BNB', llama: 'op_bnb', opStack: true,
    rpcs: ['https://opbnb-mainnet-rpc.bnbchain.org', 'https://opbnb-rpc.publicnode.com'],
    relay: false, bybitDirect: true,
    tokens: [
      { symbol: 'USDT', address: '0x9e5AAC1Ba1a2e6aEd6b32689DFcF62A509Ca96f3', decimals: 18 },
      { symbol: 'WBNB', address: '0x4200000000000000000000000000000000000006', decimals: 18 },
    ],
  },
  {
    id: 43114, key: 'avalanche', name: 'Avalanche C-Chain', native: 'AVAX', llama: 'avax',
    rpcs: ['https://avalanche-c-chain-rpc.publicnode.com', 'https://api.avax.network/ext/bc/C/rpc'],
    routescan: true,
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC',   address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', decimals: 6 },
      { symbol: 'USDT',   address: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', decimals: 6 },
      { symbol: 'WAVAX',  address: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', decimals: 18 },
      { symbol: 'WETH.e', address: '0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB', decimals: 18 },
    ],
  },
  {
    id: 59144, key: 'linea', name: 'Linea', native: 'ETH', llama: 'linea',
    rpcs: ['https://rpc.linea.build', 'https://linea-rpc.publicnode.com'],
    blockscout: 'https://explorer.linea.build',
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC', address: '0x176211869cA2b568f2A7D4EE941E073a821EE1ff', decimals: 6 },
      { symbol: 'USDT', address: '0xA219439258ca9da29E9Cc4cE5596924745e12B93', decimals: 6 },
      { symbol: 'WETH', address: '0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f', decimals: 18 },
    ],
  },
  {
    id: 324, key: 'zksync', name: 'zkSync Era', native: 'ETH', llama: 'era',
    rpcs: ['https://mainnet.era.zksync.io', 'https://zksync.drpc.org'],
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC',   address: '0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4', decimals: 6 },
      { symbol: 'USDC.e', address: '0x3355df6D4c9C3035724Fd0e3914dE96A5a83aaf4', decimals: 6 },
      { symbol: 'USDT',   address: '0x493257fD37EDB34451f62EDf8D2a0C418852bA4C', decimals: 6 },
      { symbol: 'ZK',     address: '0x5A7d6b2F92C77FAD6CCaBd7EE0624E64907Eaf3E', decimals: 18 },
      { symbol: 'WETH',   address: '0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91', decimals: 18 },
    ],
  },
  {
    id: 534352, key: 'scroll', name: 'Scroll', native: 'ETH', llama: 'scroll',
    rpcs: ['https://rpc.scroll.io', 'https://scroll-rpc.publicnode.com'],
    blockscout: 'https://scroll.blockscout.com',
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC', address: '0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4', decimals: 6 },
      { symbol: 'USDT', address: '0xf55BEC9cafDbE8730f096Aa55dad6D22d44099Df', decimals: 6 },
      { symbol: 'SCR',  address: '0xd29687c813D741E2F938F4aC377128810E217b1b', decimals: 18 },
      { symbol: 'WETH', address: '0x5300000000000000000000000000000000000004', decimals: 18 },
    ],
  },
  {
    id: 81457, key: 'blast', name: 'Blast', native: 'ETH', llama: 'blast', opStack: true,
    rpcs: ['https://rpc.blast.io', 'https://blast-rpc.publicnode.com'],
    routescan: true,
    relay: true,
    tokens: [
      { symbol: 'USDB',  address: '0x4300000000000000000000000000000000000003', decimals: 18 },
      { symbol: 'WETH',  address: '0x4300000000000000000000000000000000000004', decimals: 18 },
      { symbol: 'BLAST', address: '0xb1a5700fA2358173Fe465e6eA4Ff52E36e88E2ad', decimals: 18 },
    ],
  },
  {
    id: 5000, key: 'mantle', name: 'Mantle', native: 'MNT', llama: 'mantle', opStack: true,
    rpcs: ['https://rpc.mantle.xyz', 'https://mantle-rpc.publicnode.com'],
    routescan: true,
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC', address: '0x09Bc4E0D864854c6aFB6eB9A9cdF58aC190D0dF9', decimals: 6 },
      { symbol: 'USDT', address: '0x201EBa5CC46D216Ce6DC03F6a759e8E766e956aE', decimals: 6 },
      { symbol: 'WETH', address: '0xdEAddEaDdeadDEadDEADDEAddEADDEAddead1111', decimals: 18 },
      { symbol: 'mETH', address: '0xcDA86A272531e8640cD7F1a92c01839911B90bb0', decimals: 18 },
    ],
  },
  {
    id: 169, key: 'manta', name: 'Manta Pacific', native: 'ETH', llama: 'manta', opStack: true,
    rpcs: ['https://pacific-rpc.manta.network/http', 'https://manta-pacific.drpc.org'],
    blockscout: 'https://pacific-explorer.manta.network',
    relay: true, bybitDirect: true,
    tokens: [
      { symbol: 'USDC',  address: '0xb73603C5d87fA094B7314C74ACE2e64D165016fb', decimals: 6 },
      { symbol: 'USDT',  address: '0xf417F5A458eC102B90352F697D6e2Ac3A3d2851f', decimals: 6 },
      { symbol: 'MANTA', address: '0x95CeF13441Be50d20cA4558CC0a27B601aC544E5', decimals: 18 },
    ],
  },
  {
    id: 100, key: 'gnosis', name: 'Gnosis', native: 'XDAI', llama: 'xdai',
    rpcs: ['https://rpc.gnosischain.com', 'https://gnosis-rpc.publicnode.com'],
    blockscout: 'https://gnosis.blockscout.com',
    relay: true,
    tokens: [
      { symbol: 'USDC',  address: '0xDDAfbb505ad214D7b80b1f830fcCc89B60fb7A83', decimals: 6 },
      { symbol: 'USDC.e',address: '0x2a22f9c3b484c3629090FeED35F17Ff8F88f76F0', decimals: 6 },
      { symbol: 'WETH',  address: '0x6A023CCd1ff6F2045C3309768eAd9E68F978f6e1', decimals: 18 },
      { symbol: 'WXDAI', address: '0xe91D153E0b41518A2Ce8Dd3D7944Fa863463a97d', decimals: 18 },
    ],
  },
  {
    id: 7000, key: 'zetachain', name: 'ZetaChain', native: 'ZETA', llama: 'zetachain',
    rpcs: ['https://zetachain-evm.blockpi.network/v1/rpc/public', 'https://zetachain-mainnet.g.allthatnode.com/archive/evm'],
    blockscout: 'https://zetachain.blockscout.com',
    relay: false, bybitDirect: true,
    tokens: [
      { symbol: 'WZETA', address: '0x5F0b1a82749cb4E2278EC87F8BF6B618dC71a8bf', decimals: 18 },
      { symbol: 'USDC',  address: '0x0cbe0dF132a6c6B4a2974Fa1b7Fb953CF0Cc798a', decimals: 6 },
    ],
  },
  {
    id: 7777777, key: 'zora', name: 'Zora', native: 'ETH', llama: 'zora', opStack: true,
    rpcs: ['https://rpc.zora.energy', 'https://zora.drpc.org'],
    blockscout: 'https://explorer.zora.energy',
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0xCccCCccc7021b32EBb4e8C08314bD62F7c653EC4', decimals: 6 },
      { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', decimals: 18 },
    ],
  },
  {
    id: 34443, key: 'mode', name: 'Mode', native: 'ETH', llama: 'mode', opStack: true,
    rpcs: ['https://mainnet.mode.network', 'https://mode.drpc.org'],
    blockscout: 'https://explorer.mode.network',
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0xd988097fb8612cc24eeC14542bC03424c656005f', decimals: 6 },
      { symbol: 'USDT', address: '0xf0F161fDA2712DB8b566946122a5af183995e2eD', decimals: 6 },
      { symbol: 'MODE', address: '0xDfc7C877a950e49D2610114102175A06C2e3167a', decimals: 18 },
    ],
  },
  {
    id: 167000, key: 'taiko', name: 'Taiko', native: 'ETH', llama: 'taiko',
    rpcs: ['https://rpc.mainnet.taiko.xyz', 'https://taiko-rpc.publicnode.com'],
    routescan: true,
    relay: true,
    tokens: [
      { symbol: 'WETH',   address: '0xA51894664A773981C6C112C43ce576f315d5b1B6', decimals: 18 },
      { symbol: 'USDC',   address: '0x07d83526730c7438048D55A4fc0b850e2aaB6f0b', decimals: 6 },
      { symbol: 'USDC.e', address: '0x19e26B0638bf63aa9fa4d14c6baF8D52eBE86C5C', decimals: 6 },
      { symbol: 'USDT',   address: '0x9c2dc7377717603eB92b2655c5f2E7997a4945BD', decimals: 6 },
      { symbol: 'TAIKO',  address: '0xA9d23408b9bA935c230493c40C73824Df71A0975', decimals: 18 },
    ],
  },
  {
    id: 2741, key: 'abstract', name: 'Abstract', native: 'ETH', llama: 'abstract',
    rpcs: ['https://api.mainnet.abs.xyz'],
    relay: true,
    tokens: [
      { symbol: 'USDC.e', address: '0x84A71ccD554Cc1b02749b35d22F684CC8ec987e1', decimals: 6 },
      { symbol: 'WETH',   address: '0x3439153EB7AF838Ad19d56E1571FBD09333C2809', decimals: 18 },
    ],
  },
  {
    id: 57073, key: 'ink', name: 'Ink', native: 'ETH', llama: 'ink', opStack: true,
    rpcs: ['https://rpc-qnd.inkonchain.com', 'https://ink.drpc.org', 'https://rpc-gel.inkonchain.com'],
    blockscout: 'https://explorer.inkonchain.com',
    relay: true,
    tokens: [
      { symbol: 'USDT0', address: '0x0200C29006150606B650577BBE7B6248F58470c1', decimals: 6 },
      { symbol: 'USDC',  address: '0xF1815bd50389c46847f0Bda824eC8da914045D14', decimals: 6 },
      { symbol: 'WETH',  address: '0x4200000000000000000000000000000000000006', decimals: 18 },
    ],
  },
  {
    id: 1868, key: 'soneium', name: 'Soneium', native: 'ETH', llama: 'soneium', opStack: true,
    rpcs: ['https://soneium-rpc.publicnode.com', 'https://rpc.soneium.org'],
    blockscout: 'https://soneium.blockscout.com',
    relay: true,
    tokens: [
      { symbol: 'USDC.e', address: '0xbA9986D2381edf1DA03B0B9c1f8b00dc4AacC369', decimals: 6 },
      { symbol: 'WETH',   address: '0x4200000000000000000000000000000000000006', decimals: 18 },
    ],
  },
  {
    id: 130, key: 'unichain', name: 'Unichain', native: 'ETH', llama: 'unichain', opStack: true,
    rpcs: ['https://unichain-rpc.publicnode.com', 'https://mainnet.unichain.org'],
    blockscout: 'https://unichain.blockscout.com',
    relay: true,
    tokens: [
      { symbol: 'USDC',  address: '0x078D782b760474a361dDA0AF3839290b0EF57AD6', decimals: 6 },
      { symbol: 'USDT0', address: '0x9151434b16b9763660705744891fA906F660EcC5', decimals: 6 },
      { symbol: 'WETH',  address: '0x4200000000000000000000000000000000000006', decimals: 18 },
    ],
  },
  {
    id: 80094, key: 'berachain', name: 'Berachain', native: 'BERA', llama: 'berachain',
    rpcs: ['https://rpc.berachain.com', 'https://berachain-rpc.publicnode.com'],
    routescan: true,
    relay: true,
    tokens: [
      { symbol: 'HONEY', address: '0xFCBD14DC51f0A4d49d5E53C2E0950e0bC26d0Dce', decimals: 18 },
      { symbol: 'USDC',  address: '0x549943e04f40284185054145c6E4e9568C1D3241', decimals: 6 },
      { symbol: 'WBERA', address: '0x6969696969696969696969696969696969696969', decimals: 18 },
      { symbol: 'iBGT',  address: '0xac03CABA51e17c86c921E1f6CBFBdC91F8BB2E6b', decimals: 18 },
    ],
  },
  {
    id: 146, key: 'sonic', name: 'Sonic', native: 'S', llama: 'sonic',
    rpcs: ['https://rpc.soniclabs.com', 'https://sonic-rpc.publicnode.com'],
    relay: true,
    tokens: [
      { symbol: 'USDC.e', address: '0x29219dd400f2Bf60E5a23d13Be72B486D4038894', decimals: 6 },
      { symbol: 'wS',     address: '0x039e2fB66102314Ce7b64Ce5Ce3E5183bc94aD38', decimals: 18 },
      { symbol: 'WETH',   address: '0x50c42dEAcD8Fc9773493ED674b675bE577f2634b', decimals: 18 },
    ],
  },
  {
    id: 98866, key: 'plume', name: 'Plume', native: 'PLUME', llama: 'plume_mainnet',
    rpcs: ['https://rpc.plume.org'],
    blockscout: 'https://explorer.plume.org',
    relay: true,
    tokens: [
      { symbol: 'pUSD',  address: '0xdddD73F5df1F0DC31373357beAC77545dC5A6f3F', decimals: 6 },
      { symbol: 'USDC',  address: '0x78adD880A697070c1e765Ac44D65323a0DcCE913', decimals: 6 },
      { symbol: 'WETH',  address: '0xca59cA09E5602fAe8B629DeE83FfA819741f14be', decimals: 18 },
    ],
  },
  {
    id: 1625, key: 'gravity', name: 'Gravity Alpha', native: 'G', llama: 'gravity',
    rpcs: ['https://rpc.gravity.xyz'],
    blockscout: 'https://explorer.gravity.xyz',
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0xFBf489bb4783D4B1B2e7D07ba39873Fb8068507D', decimals: 6 },
      { symbol: 'WETH', address: '0x02a0778F7941f9B1E7795c03C19C2A748c6fD1C6', decimals: 18 },
    ],
  },
  {
    id: 33139, key: 'apechain', name: 'ApeChain', native: 'APE', llama: 'apechain',
    rpcs: ['https://rpc.apechain.com', 'https://apechain.calderachain.xyz/http'],
    relay: true,
    tokens: [
      { symbol: 'WAPE', address: '0x48b62137EdfA95a428D35C09E44256a739F6B557', decimals: 18 },
    ],
  },
  {
    id: 42220, key: 'celo', name: 'Celo', native: 'CELO', llama: 'celo',
    rpcs: ['https://forno.celo.org', 'https://celo.drpc.org'],
    blockscout: 'https://celo.blockscout.com',
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C', decimals: 6 },
      { symbol: 'USDT', address: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e', decimals: 6 },
      { symbol: 'cUSD', address: '0x765DE816845861e75A25fCA122bb6898B8B1282a', decimals: 18 },
    ],
  },
  {
    id: 2222, key: 'kava', name: 'Kava EVM', native: 'KAVA', llama: 'kava',
    rpcs: ['https://evm.kava.io', 'https://kava-evm-rpc.publicnode.com'],
    relay: false,
    tokens: [
      { symbol: 'USDT', address: '0x919C1c267BC06a7039e03fcc2eF738525769109c', decimals: 6 },
    ],
  },
  {
    id: 252, key: 'fraxtal', name: 'Fraxtal', native: 'frxETH', llama: 'fraxtal', opStack: true,
    rpcs: ['https://rpc.frax.com', 'https://fraxtal-rpc.publicnode.com'],
    relay: true,
    tokens: [
      { symbol: 'FRAX', address: '0xFc00000000000000000000000000000000000001', decimals: 18 },
    ],
  },
  {
    id: 60808, key: 'bob', name: 'BOB', native: 'ETH', llama: 'bob', opStack: true,
    rpcs: ['https://rpc.gobob.xyz'],
    blockscout: 'https://explorer.gobob.xyz',
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0xe75D0fB2C24A55cA1e3F96781a2bCC7bdba058F0', decimals: 6 },
      { symbol: 'USDT', address: '0x05D032ac25d322df992303dCa074EE7392C117b9', decimals: 6 },
    ],
  },
  {
    id: 7560, key: 'cyber', name: 'Cyber', native: 'ETH', llama: 'cyber', opStack: true,
    rpcs: ['https://cyber.alt.technology'],
    relay: true,
    tokens: [
      { symbol: 'CYBER', address: '0x14778860E937f509e651192a90589dE711Fb88a9', decimals: 18 },
    ],
  },
  {
    id: 888888888, key: 'ancient8', name: 'Ancient8', native: 'ETH', llama: 'ancient8', opStack: true,
    rpcs: ['https://rpc.ancient8.gg'],
    blockscout: 'https://scan.ancient8.gg',
    relay: true,
    tokens: [],
  },
  {
    id: 1514, key: 'story', name: 'Story', native: 'IP', llama: 'story',
    rpcs: ['https://mainnet.storyrpc.io'],
    blockscout: 'https://www.storyscan.io',
    relay: true,
    tokens: [],
  },
  {
    id: 999, key: 'hyperevm', name: 'HyperEVM', native: 'HYPE', llama: 'hyperliquid',
    rpcs: ['https://rpc.hyperliquid.xyz/evm'],
    relay: true,
    tokens: [
      { symbol: 'USDC',    address: '0xb88339CB7199b77E23DB6E890353E22632Ba630f', decimals: 6 },
      { symbol: 'USDT0',   address: '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', decimals: 6 },
      { symbol: 'WHYPE',   address: '0x5555555555555555555555555555555555555555', decimals: 18 },
      { symbol: 'LHYPE',   address: '0x5748ae796AE46A4F1348a1693de4b50560485562', decimals: 18 },
      { symbol: 'stHYPE',  address: '0xfFaa4a3D97fE9107Cef8a3F48c069F577Ff76cC1', decimals: 18 },
      { symbol: 'wstHYPE', address: '0x94e8396e0869c9F2200760aF0621aFd240E1CF38', decimals: 18 },
      { symbol: 'beHYPE',  address: '0x96c6cbb6251ee1c257b2162ca0f39aa5fa44b1fb', decimals: 18 },
    ],
  },
  {
    id: 480, key: 'worldchain', name: 'World Chain', native: 'ETH', llama: 'wc', opStack: true,
    rpcs: ['https://worldchain-mainnet.g.alchemy.com/public', 'https://worldchain.drpc.org'],
    relay: true,
    tokens: [
      { symbol: 'WLD',  address: '0x2cFc85d8E48F8EAB294be644d9E25C3030863003', decimals: 18 },
      { symbol: 'USDC', address: '0x79A02482A880bCE3F13e09Da970dC34db4CD24d1', decimals: 6 },
    ],
  },
  {
    id: 1329, key: 'sei-evm', name: 'Sei EVM', native: 'SEI', llama: 'sei',
    rpcs: ['https://evm-rpc.sei-apis.com'],
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0x3894085Ef7Ff0f0aeDf52E2A2704928d1Ec074F1', decimals: 6 },
    ],
  },
  {
    id: 250, key: 'fantom', name: 'Fantom Opera', native: 'FTM', llama: 'fantom',
    rpcs: ['https://fantom-rpc.publicnode.com', 'https://rpcapi.fantom.network'],
    relay: false,
    tokens: [
      { symbol: 'USDC', address: '0x04068DA6C83AFCFA0e13ba15A6696662335D5B75', decimals: 6 },
    ],
  },
  {
    id: 1088, key: 'metis', name: 'Metis', native: 'METIS', llama: 'metis',
    rpcs: ['https://andromeda.metis.io/?owner=1088', 'https://metis.drpc.org'],
    relay: false,
    tokens: [
      { symbol: 'm.USDC', address: '0xEA32A96608495e54156Ae48931A7c20f0dcc1a21', decimals: 6 },
      { symbol: 'm.USDT', address: '0xbB06DCA3AE6887fAbF931640f67cab3e3a16F4dC', decimals: 6 },
    ],
  },
  {
    id: 1284, key: 'moonbeam', name: 'Moonbeam', native: 'GLMR', llama: 'moonbeam',
    rpcs: ['https://rpc.api.moonbeam.network', 'https://moonbeam-rpc.publicnode.com'],
    relay: false,
    tokens: [],
  },
  {
    id: 25, key: 'cronos', name: 'Cronos', native: 'CRO', llama: 'cronos',
    rpcs: ['https://evm.cronos.org', 'https://cronos-evm-rpc.publicnode.com'],
    relay: false,
    tokens: [
      { symbol: 'USDC', address: '0xc21223249CA28397B4B6541dfFaEcC539BfF0c59', decimals: 6 },
    ],
  },
  {
    id: 2020, key: 'ronin', name: 'Ronin', native: 'RON', llama: 'ronin',
    rpcs: ['https://api.roninchain.com/rpc'],
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0x0B7007c13325C48911F73A2daD5FA5dCBf808aDc', decimals: 6 },
      { symbol: 'WETH', address: '0xc99a6a985ed2cac1ef41640596c5a5f9f4e19ef5', decimals: 18 },
    ],
  },
  {
    id: 1135, key: 'lisk', name: 'Lisk', native: 'ETH', llama: 'lisk', opStack: true,
    rpcs: ['https://rpc.api.lisk.com'],
    blockscout: 'https://blockscout.lisk.com',
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0xF242275d3a6527d877f2c927a82D9b057609cc71', decimals: 6 },
      { symbol: 'USDT', address: '0x05D032ac25d322df992303dCa074EE7392C117b9', decimals: 6 },
    ],
  },
  {
    id: 2818, key: 'morph', name: 'Morph', native: 'ETH', llama: 'morph',
    rpcs: ['https://rpc-quicknode.morphl2.io', 'https://rpc.morphl2.io'],
    blockscout: 'https://explorer-api.morphl2.io',
    relay: true,
    tokens: [
      { symbol: 'USDC', address: '0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B', decimals: 6 },
      { symbol: 'USDT', address: '0xc7D67A9cBB121b3b0b9c053DD9f469523243379A', decimals: 6 },
    ],
  },
  {
    id: 196, key: 'xlayer', name: 'X Layer', native: 'OKB', llama: 'xlayer',
    rpcs: ['https://rpc.xlayer.tech'],
    relay: false,
    tokens: [
      { symbol: 'USDT', address: '0x1E4a5963aBFD975d8c9021ce480b42188849D41d', decimals: 6 },
      { symbol: 'USDC', address: '0x74b7F16337b8972027F6196A17a631aC6dE26d22', decimals: 6 },
    ],
  },
  {
    id: 1116, key: 'core', name: 'Core DAO', native: 'CORE', llama: 'core',
    rpcs: ['https://rpc.coredao.org'],
    relay: false,
    tokens: [
      { symbol: 'USDT', address: '0x900101d06A7426441Ae63e9AB3B9b0F63Be145F1', decimals: 6 },
      { symbol: 'USDC', address: '0xa4151B2B3e269645181dCcF2D426cE75fcbDeca9', decimals: 6 },
    ],
  },
  {
    id: 8217, key: 'kaia', name: 'Kaia (Klaytn)', native: 'KAIA', llama: 'klaytn',
    rpcs: ['https://public-en.node.kaia.io'],
    relay: false,
    tokens: [],
  },
  {
    id: 14, key: 'flare', name: 'Flare', native: 'FLR', llama: 'flare',
    rpcs: ['https://flare-api.flare.network/ext/C/rpc'],
    blockscout: 'https://flare-explorer.flare.network',
    relay: false,
    tokens: [],
  },
  {
    id: 43111, key: 'hemi', name: 'Hemi', native: 'ETH', llama: 'hemi', opStack: true,
    rpcs: ['https://rpc.hemi.network/rpc'],
    blockscout: 'https://explorer.hemi.xyz',
    relay: true,
    tokens: [],
  },
  {
    id: 5330, key: 'superseed', name: 'Superseed', native: 'ETH', llama: 'superseed', opStack: true,
    rpcs: ['https://mainnet.superseed.xyz'],
    blockscout: 'https://explorer.superseed.xyz',
    relay: true,
    tokens: [],
  },
  {
    id: 232, key: 'lens', name: 'Lens', native: 'GHO', llama: 'lens',
    rpcs: ['https://rpc.lens.xyz'],
    relay: true,
    tokens: [],
  },
  {
    id: 543210, key: 'zero', name: 'Zero Network', native: 'ETH', llama: 'zero',
    rpcs: ['https://rpc.zerion.io/v1/zero'],
    relay: true,
    tokens: [],
  },
  {
    id: 288, key: 'boba', name: 'Boba Network', native: 'ETH', llama: 'boba', opStack: true,
    rpcs: ['https://mainnet.boba.network'],
    relay: false,
    tokens: [],
  },
  {
    id: 30, key: 'rootstock', name: 'Rootstock (RSK)', native: 'RBTC', llama: 'rsk',
    rpcs: ['https://public-node.rsk.co'],
    blockscout: 'https://rootstock.blockscout.com',
    relay: false,
    tokens: [],
  },
  {
    id: 747, key: 'flow-evm', name: 'Flow EVM', native: 'FLOW', llama: 'flow',
    rpcs: ['https://mainnet.evm.nodes.onflow.org'],
    blockscout: 'https://evm.flowscan.io',
    relay: true,
    tokens: [],
  },
  {
    id: 143, key: 'monad', name: 'Monad', native: 'MON', llama: 'monad',
    rpcs: ['https://rpc.monad.xyz'],
    relay: true,
    tokens: [
      { symbol: 'WMON',  address: '0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A', decimals: 18 },
      { symbol: 'shMON', address: '0x1ce060d47a0fd08b0869748fd7eccf151f4ec5d1', decimals: 18 },
    ],
  },
  {
    id: 4663, key: 'robinhood', name: 'Robinhood Chain', native: 'ETH', llama: 'robinhood',
    rpcs: ['https://rpc.mainnet.chain.robinhood.com'],
    relay: true,
    tokens: [
      { symbol: 'WETH', address: '0x0bd7d308f8e1639fab988df18a8011f41eacad73', decimals: 18 },
      { symbol: 'USDG', address: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', decimals: 6 },
    ],
  },
  {
    id: 4326, key: 'megaeth', name: 'MegaETH', native: 'ETH', llama: 'megaeth',
    rpcs: ['https://mainnet.megaeth.com/rpc'],
    relay: true,
    tokens: [],
  },
  {
    id: 48900, key: 'zircuit', name: 'Zircuit', native: 'ETH', llama: 'zircuit', opStack: true,
    rpcs: ['https://zircuit1-mainnet.p2pify.com'],
    relay: true,
    tokens: [],
  },
  {
    id: 747474, key: 'katana', name: 'Katana', native: 'ETH', llama: 'katana',
    rpcs: ['https://rpc.katana.network'],
    relay: true,
    tokens: [],
  },
  {
    id: 5031, key: 'somnia', name: 'Somnia', native: 'SOMI', llama: 'somnia',
    rpcs: ['https://api.infra.mainnet.somnia.network'],
    relay: true,
    tokens: [],
  },
  {
    id: 9745, key: 'plasma', name: 'Plasma', native: 'XPL', llama: 'plasma',
    rpcs: ['https://rpc.plasma.to'],
    relay: true,
    tokens: [],
  },
  {
    id: 360, key: 'shape', name: 'Shape', native: 'ETH', llama: 'shape', opStack: true,
    rpcs: ['https://mainnet.shape.network'],
    blockscout: 'https://shapescan.xyz',
    relay: true,
    tokens: [],
  },
  {
    id: 4200, key: 'merlin', name: 'Merlin Chain', native: 'BTC', llama: 'merlin',
    rpcs: ['https://rpc.merlinchain.io', 'https://merlin.blockpi.network/v1/rpc/public'],
    blockscout: 'https://scan.merlinchain.io',
    relay: false,
    tokens: [
      { symbol: 'WBTC', address: '0xF6D226f9Dc15d9bB51182815b320D3fBE324e1bA', decimals: 18 },
      { symbol: 'USDT', address: '0x967aec3276b63c5e2262da9641db9dbafe07afc9', decimals: 6 },
      { symbol: 'MERL', address: '0x5c46bFF4B38dc1EAE09C5BAc65872a1D8bc87378', decimals: 18 },
    ],
  },
  {
    id: 5042, key: 'arc', name: 'Arc', native: 'USDC', llama: 'arc',
    rpcs: ['https://rpc.mainnet.arc.io'],
    relay: true,
    tokens: [],
  },
  {
    id: 124816, key: 'mitosis', name: 'Mitosis', native: 'MITO', llama: 'mitosis',
    rpcs: ['https://rpc.mitosis.org'],
    relay: false,
    tokens: [
      { symbol: 'tMITO', address: '0x8f3bcf26e63417c4ac1194ae086409e33b75d3f3', decimals: 18 },
      { symbol: 'WMITO', address: '0x124816325006f97e7136942b134a9545d95b05fa', decimals: 18 },
    ],
  },
];

export const EVM_CHAIN_BY_KEY = new Map(EVM_CHAINS.map((ch) => [ch.key, ch]));
export const EVM_CHAIN_BY_ID = new Map(EVM_CHAINS.map((ch) => [ch.id, ch]));

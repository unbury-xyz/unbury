export const COSMOS_CHAINS = [
  {
    key: 'cosmoshub', name: 'Cosmos Hub', prefix: 'cosmos', denom: 'uatom', symbol: 'ATOM', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.025uatom',
    lcds: ['https://cosmos-rest.publicnode.com', 'https://rest.cosmos.directory/cosmoshub'],
    rpcs: ['https://cosmos-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/cosmoshub'],
  },
  {
    key: 'osmosis', name: 'Osmosis', prefix: 'osmo', denom: 'uosmo', symbol: 'OSMO', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.025uosmo',
    lcds: ['https://osmosis-rest.publicnode.com', 'https://rest.cosmos.directory/osmosis'],
    rpcs: ['https://osmosis-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/osmosis'],
  },
  {
    key: 'celestia', name: 'Celestia', prefix: 'celestia', denom: 'utia', symbol: 'TIA', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.02utia',
    lcds: ['https://celestia-rest.publicnode.com', 'https://rest.cosmos.directory/celestia'],
    rpcs: ['https://celestia-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/celestia'],
  },
  {
    key: 'neutron', name: 'Neutron', prefix: 'neutron', denom: 'untrn', symbol: 'NTRN', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.01untrn',
    lcds: ['https://neutron-rest.publicnode.com', 'https://rest.cosmos.directory/neutron'],
    rpcs: ['https://neutron-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/neutron'],
  },
  {
    key: 'stride', name: 'Stride', prefix: 'stride', denom: 'ustrd', symbol: 'STRD', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.01ustrd',
    lcds: ['https://stride-rest.publicnode.com', 'https://rest.cosmos.directory/stride'],
    rpcs: ['https://stride-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/stride'],
  },
  {
    key: 'stargaze', name: 'Stargaze', prefix: 'stars', denom: 'ustars', symbol: 'STARS', decimals: 6,
    algo: 'secp256k1', gasPrice: '1.1ustars',
    lcds: ['https://stargaze-rest.publicnode.com', 'https://rest.cosmos.directory/stargaze'],
    rpcs: ['https://stargaze-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/stargaze'],
  },
  {
    key: 'akash', name: 'Akash', prefix: 'akash', denom: 'uakt', symbol: 'AKT', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.025uakt',
    lcds: ['https://akash-rest.publicnode.com', 'https://rest.cosmos.directory/akash'],
    rpcs: ['https://akash-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/akash'],
  },
  {
    key: 'juno', name: 'Juno', prefix: 'juno', denom: 'ujuno', symbol: 'JUNO', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.075ujuno',
    lcds: ['https://juno-rest.publicnode.com', 'https://rest.cosmos.directory/juno'],
    rpcs: ['https://juno-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/juno'],
  },
  {
    key: 'kujira', name: 'Kujira', prefix: 'kujira', denom: 'ukuji', symbol: 'KUJI', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.005ukuji',
    lcds: ['https://kujira-rest.publicnode.com', 'https://rest.cosmos.directory/kujira'],
    rpcs: ['https://kujira-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/kujira'],
  },
  {
    key: 'sei', name: 'Sei (Cosmos)', prefix: 'sei', denom: 'usei', symbol: 'SEI', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.02usei',
    lcds: ['https://sei-rest.publicnode.com', 'https://rest.cosmos.directory/sei'],
    rpcs: ['https://sei-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/sei'],
  },
  {
    key: 'saga', name: 'Saga', prefix: 'saga', denom: 'usaga', symbol: 'SAGA', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.01usaga',
    lcds: ['https://rest.cosmos.directory/saga'],
    rpcs: ['https://rpc.cosmos.directory/saga'],
  },
  {
    key: 'axelar', name: 'Axelar', prefix: 'axelar', denom: 'uaxl', symbol: 'AXL', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.007uaxl',
    lcds: ['https://axelar-rest.publicnode.com', 'https://rest.cosmos.directory/axelar'],
    rpcs: ['https://axelar-rpc.publicnode.com:443', 'https://rpc.cosmos.directory/axelar'],
  },
  {
    key: 'noble', name: 'Noble (USDC)', prefix: 'noble', denom: 'uusdc', symbol: 'USDC', decimals: 6,
    algo: 'secp256k1', gasPrice: '0.1uusdc',
    lcds: ['https://noble-api.polkachu.com', 'https://rest.cosmos.directory/noble'],
    rpcs: ['https://noble-rpc.polkachu.com', 'https://rpc.cosmos.directory/noble'],
  },
  {
    key: 'injective', name: 'Injective', prefix: 'inj', denom: 'inj', symbol: 'INJ', decimals: 18,
    algo: 'ethsecp256k1', gasPrice: '500000000inj',
    lcds: ['https://injective-rest.publicnode.com', 'https://sentry.lcd.injective.network'],
    rpcs: ['https://injective-rpc.publicnode.com:443'],
  },
  {
    key: 'dymension', name: 'Dymension', prefix: 'dym', denom: 'adym', symbol: 'DYM', decimals: 18,
    algo: 'ethsecp256k1', gasPrice: '20000000000adym',
    lcds: ['https://dymension-rest.publicnode.com', 'https://rest.cosmos.directory/dymension'],
    rpcs: ['https://dymension-rpc.publicnode.com:443'],
  },
];

export const COSMOS_CHAIN_BY_KEY = new Map(COSMOS_CHAINS.map((c) => [c.key, c]));

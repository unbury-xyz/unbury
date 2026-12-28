export type Ecosystem =
  | "evm"
  | "solana"
  | "starknet"
  | "bitcoin"
  | "sui"
  | "aptos"
  | "cosmos"
  | "hex64"; // 0x + 50..64 hex -> auto-probes Starknet, Sui, and Aptos in parallel

export interface ParsedAddress {
  raw: string;
  normalized: string;
  ecosystem: Ecosystem;
  cosmosChainKey?: string;
}

export interface EvmTokenHolding {
  chainId: number;
  chainKey: string;
  chainName: string;
  symbol: string;
  tokenAddress: string | null;
  decimals: number;
  rawBalance: string;
  balance: number;
  priceUsd: number;
  nativePriceUsd?:number;
  usdValue: number;
  isNative: boolean;
  isUnverified?: boolean;
  relaySupported: boolean;
  explorerAddr: string;
}

export interface HyperliquidSummary {
  perpAccountUsd: number;
  perpWithdrawableUsd: number;
  spotBalances: Array<{ coin: string; total: number; usdValue: number }>;
  vaultsUsd: number;
  stakedHype: number;
  stakedHypeUsd: number;
  stakedHypeUndelegated?: number;
  stakedHypeUndelegatedUsd?: number;
  hip3Dexs: Array<{ dex: string; usdValue: number }>;
  totalUsd: number;
}

export interface EvmHiddenClaimAction {
  kind:
    | "cctp_mint"
    | "zora_withdraw"
    | "merkl_claim"
    | "splits_withdraw"
    | "wormhole_redeem"
    | "lido_claim"
    | "blur_withdraw";
  chainId: number;
  chainName: string;
  contractAddress: string;
  buttonLabel: string;
  // For Circle CCTP MessageTransmitter.receiveMessage(message, attestation)
  messageBytes?: string;
  attestation?: string;
  // For Zora ProtocolRewards.withdraw(to, amount)
  amountWei?: string;
  // For Merkl Distributor.claim(users, tokens, amounts, proofs)
  merklUsers?: string[];
  merklTokens?: string[];
  merklAmounts?: string[];
  merklProofs?: string[][];
  // For Wormhole TokenBridge.completeTransfer(bytes encodedVm)
  vaaHex?: string;
  // For Lido WithdrawalQueueERC721.claimWithdrawals(uint256[] requestIds, uint256[] hints)
  lidoRequestIds?: string[];
  lidoHints?: string[];
}

export interface AirdropItem {
  id: string;
  ecosystem: "solana" | "evm";
  project: string;
  tokenSymbol: string;
  chainName: string;
  amount: number;
  usdValue: number;
  status: "claimable" | "vesting" | "claimed";
  details: string;
  url: string;
  feeWarning?: string;
  claimAction?: EvmHiddenClaimAction;
}

export interface EvmHiddenFinding {
  id: string;
  protocol: string;
  category:
    | "prediction"
    | "perp_dex"
    | "legacy_l2"
    | "rewards"
    | "smart_wallet"
    | "staking"
    | "stuck_bridge";
  details: string;
  usdValue: number;
  url: string;
  readyUsd?: number;
  lockedUsd?: number;
  proxyAddress?: string;
  isSummary?: boolean;
  claimAction?: EvmHiddenClaimAction;
}

export interface EvmActivityContractHit {
  chainKey: string;
  chainName: string;
  contractAddress: string;
  contractName: string;
  asset: string;
  sentAmount: number;
  receivedAmount: number;
  netOutflow: number;
  txCount: number;
  firstDate: string;
  lastDate: string;
  liveBalanceRaw: string;
  liveEarnedRaw: string;
  hasLiveBalance: boolean;
  explorerUrl: string;
}

export interface EvmDefiWithdrawAction {
  chainId: number;
  chainName: string;
  contractAddress: string;
  func: string;
  params: unknown[];
  label: string;
  actionType?: "withdraw" | "claim";
  needApprove?: {
    tokenAddress: string;
    spender: string;
    rawAmount: string;
  };
  deadlineParamIndex?: number;
}

export interface TxReviewDetails {
  title: string;
  subtitle?: string;
  chainName: string;
  chainId?: number;
  fromAddress?: string;
  toAddress?: string;
  assetLabel?: string;
  approvalScope?: string;
  contractAddress?: string;
  explorerUrl?: string;
  grossLabel?: string;
  gasLabel?: string;
  feeLabel?: string;
  netLabel?: string;
  steps?: string[];
  warning?: string;
  confirmLabel?: string;
}

export type TxConfirmHandler = (details: TxReviewDetails) => Promise<boolean>;

export interface EvmProtocolPosition {
  id: string;
  chainKey: string;
  chainName: string;
  name: string;
  siteUrl: string | null;
  category: string;
  usdValue: number;
  isLocked?: boolean;
  lockedUsd?: number;
  actionUsd?: number;
  unlockIso?: string | null;
  unlockDates?:string[];
  withdrawAction?: EvmDefiWithdrawAction;
}

export interface NftOfferItem {
  id: string;
  ecosystem: "solana" | "evm";
  chainName: string;
  collectionName: string;
  marketplace: "Magic Eden" | "OpenSea" | "Floor Reference";
  ownedCount: number;
  sellableCount: number;
  unitOfferNative: number;
  nativeSymbol: string;
  totalUsd: number;
  floorNative?: number;
  isLiveOffer: boolean;
  feePercent?: number;
  buyerFundedVerified?: boolean;
  chainId?: number;
  osChain?: string;
  contractAddress?: string;
  tokenId?: string;
  orderHash?: string;
  protocolAddress?: string;
  imageUrl?: string;
  url: string;
}

export interface StuckNonceItem {
  chainId: number;
  chainName: string;
  latestNonce: number;
  pendingNonce: number;
  stuckCount: number;
  explorerAddr: string;
}

export interface EvmAddressScan {
  address: string;
  chainsScanned: number;
  gasPricesUsd?:Record<number,number>;
  chainsWithBalance: number;
  totalUsd: number;
  holdings: EvmTokenHolding[];
  protocols: EvmProtocolPosition[];
  protocolsUsd: number;
  hyperliquid: HyperliquidSummary | null;
  hiddenPositions: EvmHiddenFinding[];
  hiddenUsd: number;
  stuckNonces: StuckNonceItem[];
  nftOffers: NftOfferItem[];
  nftOffersUsd: number;
  airdrops: AirdropItem[];
  airdropsClaimableUsd: number;
  airdropsVestingUsd: number;
  activityArchaeology: {
    enabled: boolean;
    partial?: boolean;
    issues?: string[];
    requests?: number;
    chainsAudited: string[];
    totalTransfersScanned: number;
    earliestDate: string | null;
    contractHits: EvmActivityContractHit[];
  } | null;
  dataSource: "rabby" | "rpc";
  usedAlchemy: boolean;
  coverageIssues?: string[];
  errors: string[];
}

export type SolanaAccountCategory =
  | "empty_ata"
  | "dust_burnable"
  | "unpriced_token"
  | "liquid_token"
  | "nft_protected";

export interface SolanaTokenAccountItem {
  pubkey: string;
  mint: string;
  programId: string;
  isToken2022: boolean;
  symbol: string;
  decimals: number;
  rawAmount: string;
  uiAmount: number;
  priceUsd: number;
  tokenUsdValue: number;
  rentLamports: number;
  rentSol: number;
  rentUsd: number;
  category: SolanaAccountCategory;
  protectedReason?: string;
}

export interface JupLockInfo {
  escrowAddress: string;
  stakedJup: number;
  usdValue: number;
  isUnstaking: boolean;
  unlockTimestamp: number | null;
  unlockIso: string | null;
  isClaimableNow: boolean;
}

export interface SolanaStakeAction {
  kind: "withdraw" | "deactivate";
  stakePubkey: string;
  lamports: number;
  buttonLabel: string;
}

export interface SolanaProtocolPosition {
  protocol: string;
  category: "staking" | "perp_dex" | "escrow" | "governance" | "legacy_dex";
  pdaAddress: string;
  details: string;
  tokenUsd: number;
  rentSol: number;
  rentUsd: number;
  totalUsd: number;
  url: string;
  isLocked?: boolean;
  unlockIso?: string;
  stakeAction?: SolanaStakeAction;
}

export interface SolanaActivityProgram {
  programId: string;
  label: string;
  isUnknown: boolean;
  txCount: number;
  stakeLikeCount: number;
  years: string[];
  sampleSig: string;
}

export interface SolanaAddressScan {
  address: string;
  solBalance: number;
  solPriceUsd: number;
  solUsdValue: number;
  totalTokenAccounts: number;
  emptyAtaCount: number;
  burnableDustCount: number;
  unpricedTokenCount?: number;
  liquidTokenCount: number;
  protectedNftCount: number;
  reclaimableRentSol: number;
  reclaimableRentUsd: number;
  liquidTokensUsd: number;
  jupLock: JupLockInfo | null;
  protocolPositions: SolanaProtocolPosition[];
  protocolPositionsUsd: number;
  nftOffers: NftOfferItem[];
  nftOffersUsd: number;
  airdrops: AirdropItem[];
  airdropsClaimableUsd: number;
  airdropsVestingUsd: number;
  activityArchaeology: {
    enabled: boolean;
    partial?: boolean;
    issues?: string[];
    requests?: number;
    totalLifetimeTxs: number;
    sampledTxs: number;
    earliestDate: string | null;
    latestDate: string | null;
    uniqueProgramCount: number;
    programs: SolanaActivityProgram[];
  } | null;
  totalRecoverableUsd: number;
  accounts: SolanaTokenAccountItem[];
  coverageIssues?: string[];
  errors: string[];
}

export interface StarknetTokenHolding {
  symbol: string;
  address: string;
  decimals: number;
  rawBalance: string;
  balance: number;
  priceUsd: number;
  usdValue: number;
  layerswapSymbol: string | null;
}

export interface StarknetLpPosition {
  name: string;
  pairAddress: string;
  routerAddress: string;
  rawLpBalance: string;
  token0Symbol: string;
  token1Symbol: string;
  token0Amount: number;
  token1Amount: number;
  usdValue: number;
}

export interface StarknetDefiPosition {
  protocol: string;
  symbol: string;
  kind: "lending" | "lp_nft";
  amount: number;
  usdValue: number;
  details: string;
  url: string;
}

export interface StarknetAddressScan {
  address: string;
  strkGasBalance: number;
  needsPaymaster: boolean;
  tokens: StarknetTokenHolding[];
  lpPositions: StarknetLpPosition[];
  defiPositions: StarknetDefiPosition[];
  totalLiquidUsd: number;
  totalLpUsd: number;
  totalDefiUsd: number;
  totalUsd: number;
  errors: string[];
}

export interface BitcoinAddressScan {
  address: string;
  addressType: "taproot" | "segwit" | "nested_segwit" | "legacy";
  totalSats: number;
  confirmedSats?: number;
  utxoSource?: "mempool" | "blockstream" | "unavailable";
  spendableSats: number;
  protectedOrdinalsSats: number;
  totalUtxos: number;
  protectedUtxoCount: number;
  spendableBtc: number;
  btcPriceUsd: number;
  spendableUsd: number;
  protectedUsd: number;
  oneClickBridgeable: boolean;
  txCount: number;
  inscriptionsCount: number;
  runes: Array<{ name: string; amount: string }>;
  fractalBtc: number;
  fractalBtcUsd?: number;
  errors: string[];
}

export interface MoveToken {
  symbol: string;
  coinType: string;
  balance: number;
  rawBalance?: string;
  decimals?: number;
  usdValue: number;
}

export interface SuiAddressScan {
  address: string;
  suiBalance: number;
  stakedSui: number;
  stakingRewardsSui?: number;
  stakedUsd?: number;
  kioskProfitsSui?: number;
  tokens: MoveToken[];
  protocolObjects?: Array<{ type: string; count: number }>;
  totalUsd: number;
  errors: string[];
}

export interface AptosAddressScan {
  address: string;
  aptBalance: number;
  tokens: MoveToken[];
  protocolResources?: string[];
  totalUsd: number;
  errors: string[];
}

export interface CosmosAddressScan {
  address: string;
  chainKey: string;
  chainName: string;
  symbol: string;
  liquidAmount: number;
  stakedAmount: number;
  unclaimedRewardsAmount: number;
  unbondingAmount: number;
  nextUnbondCompletionIso: string | null;
  priceUsd: number;
  totalUsd: number;
  needsGasToClaim: boolean;
  otherBalances?: { denom: string; amount: string }[];
  errors: string[];
}

export type RecoveryActionPriority =
  | "claim_now"
  | "investigate"
  | "locked"
  | "warning"
  | "dust_skip";

export interface RecoveryActionItem {
  id: string;
  priority: RecoveryActionPriority;
  ecosystem: string;
  title: string;
  usdValue: number;
  guidance: string;
  url?: string;
  ctaLabel?: string;
  internalAction?:
    | { kind: "claim"; eco: "evm" | "solana"; address?: string }
    | { kind: "nfts" }
    | { kind: "scroll"; targetId: string };
}

export interface AiContractVerdict {
  chain: string;
  address: string;
  protocolName: string;
  risk: "legit_protocol" | "likely_scam" | "dust_or_router" | "needs_check";
  summary: string;
  action: string;
  explorerUrl?: string;
}

export interface AiDetectiveReport {
  mode: "deepseek_ai" | "deterministic";
  model?: string;
  tokens?: {input:number;output:number};
  headline: string;
  verdict: "high_value" | "recoverable" | "locked_only" | "clean" | "incomplete";
  priorityActions: RecoveryActionItem[];
  contractVerdicts: AiContractVerdict[];
  scamWarnings: string[];
  aiNote?: string;
  generatedAt: string;
}

export interface UnifiedScanSummary {
  scannedAt: string;
  deepHistoryEnabled: boolean;
  rpcMode: "free" | "byok" | "server_quota" | "pro_pass";
  deepHistoryNote?: string;
  recoveryReport?: AiDetectiveReport;
  totalAddresses: number;
  hiddenUsd: number;
  claimableUsd: number;
  reviewUsd: number;
  regularLiquidUsd: number;
  creditsUsed?: number;
  retryAddresses?: string[];
  totalFoundUsd: number;
  withdrawableNowUsd: number;
  lockedUsd: number;
  lockedHiddenUsd?: number;
  lockedRegularUsd?: number;
  evmUsd: number;
  evmProtocolsUsd: number;
  evmHiddenUsd: number;
  hyperliquidUsd: number;
  solanaLiquidUsd: number;
  solanaRentUsd: number;
  solanaRentSol: number;
  solanaEmptyAtas: number;
  solanaBurnableDust: number;
  solanaJupLockedUsd: number;
  solanaProtocolsUsd: number;
  nftOffersUsd: number;
  airdropsUsd: number;
  starknetLiquidUsd: number;
  starknetLpUsd: number;
  starknetDefiUsd: number;
  bitcoinUsd: number;
  suiUsd: number;
  aptosUsd: number;
  cosmosUsd: number;
  evm: EvmAddressScan[];
  solana: SolanaAddressScan[];
  starknet: StarknetAddressScan[];
  bitcoin: BitcoinAddressScan[];
  sui: SuiAddressScan[];
  aptos: AptosAddressScan[];
  cosmos: CosmosAddressScan[];
}

import type {
  AptosAddressScan,
  BitcoinAddressScan,
  CosmosAddressScan,
  EvmAddressScan,
  EvmHiddenFinding,
  NftOfferItem,
  HyperliquidSummary,
  SolanaAddressScan,
  StarknetAddressScan,
  SuiAddressScan,
  UnifiedScanSummary,
} from "@/lib/types";

export function marginAvailable(h: HyperliquidSummary) {
  return Math.max(0, Math.min(h.totalUsd, h.perpAccountUsd, h.perpWithdrawableUsd));
}

export function hiddenAmounts(h: EvmHiddenFinding) {
  const total = Math.max(0, h.usdValue);
  const locked = Math.max(0, Math.min(total, h.lockedUsd ?? 0));
  const ready = h.claimAction ? Math.max(0, Math.min(total - locked, h.readyUsd ?? total)) : 0;
  return { ready, locked, review: total - locked - ready };
}

// Multiple wallets can compete for the same pool or order. Keep the largest
// executable quote observed for each collection, never add it to wallet funds.
export function indicativeBids(offers: NftOfferItem[]) {
  const best = new Map<string, NftOfferItem>();
  for (const offer of offers) {
    if (!offer.isLiveOffer || !Number.isFinite(offer.totalUsd) || offer.totalUsd <= 0) continue;
    const key = offer.ecosystem === "evm"
      ? `evm:${offer.chainId}:${(offer.contractAddress || offer.id).toLowerCase()}`
      : offer.id;
    if (offer.totalUsd > (best.get(key)?.totalUsd || 0)) best.set(key, offer);
  }
  return [...best.values()];
}

export function buildSummary(params: {
  totalAddresses: number;
  deepHistoryEnabled: boolean;
  rpcMode: "free" | "byok" | "server_quota" | "pro_pass";
  deepHistoryNote?: string;
  evm: EvmAddressScan[];
  solana: SolanaAddressScan[];
  starknet: StarknetAddressScan[];
  bitcoin: BitcoinAddressScan[];
  sui: SuiAddressScan[];
  aptos: AptosAddressScan[];
  cosmos: CosmosAddressScan[];
}): UnifiedScanSummary {
  const {
    totalAddresses,
    deepHistoryEnabled,
    rpcMode,
    deepHistoryNote,
    evm,
    solana,
    starknet,
    bitcoin,
    sui,
    aptos,
    cosmos,
  } = params;

  const hyperliquidUsd = evm.reduce((s, r) => s + (r.hyperliquid?.totalUsd || 0), 0);
  const evmProtocolsUsd = evm.reduce((s, r) => s + (r.protocolsUsd || 0), 0);
  const evmHiddenUsd = evm.reduce((s, r) => s + (r.hiddenUsd || 0), 0);
  const nftOffersUsd = indicativeBids([...evm, ...solana].flatMap((r) => r.nftOffers || []))
    .reduce((sum, offer) => sum + offer.totalUsd, 0);
  const evmAirdropsUsd = evm.reduce(
    (s, r) => s + (r.airdropsClaimableUsd || 0) + (r.airdropsVestingUsd || 0),
    0,
  );
  const solanaAirdropsUsd = solana.reduce(
    (s, r) => s + (r.airdropsClaimableUsd || 0) + (r.airdropsVestingUsd || 0),
    0,
  );
  const airdropsUsd = evmAirdropsUsd + solanaAirdropsUsd;
  // Build from positions, including when resuming old scans whose totals included bids.
  const evmUsd = evmProtocolsUsd + evmHiddenUsd +
    evm.reduce((sum, r) => sum + r.holdings.reduce((n, h) => n + h.usdValue, 0), 0);
  const solanaLiquidUsd = solana.reduce((s, r) => s + r.solUsdValue + r.liquidTokensUsd, 0);
  const solanaRentUsd = solana.reduce((s, r) => s + r.reclaimableRentUsd, 0);
  const solanaRentSol = solana.reduce((s, r) => s + r.reclaimableRentSol, 0);
  const solanaEmptyAtas = solana.reduce((s, r) => s + r.emptyAtaCount, 0);
  const solanaBurnableDust = solana.reduce((s, r) => s + r.burnableDustCount, 0);
  const solanaJupLockedUsd = solana.reduce((s, r) => s + (r.jupLock?.usdValue || 0), 0);
  const solanaProtocolsUsd = solana.reduce((s, r) => s + r.protocolPositionsUsd, 0);
  const starknetLiquidUsd = starknet.reduce((s, r) => s + r.totalLiquidUsd, 0);
  const starknetLpUsd = starknet.reduce((s, r) => s + r.totalLpUsd, 0);
  const starknetDefiUsd = starknet.reduce((s, r) => s + r.totalDefiUsd, 0);
  const bitcoinReview = bitcoin.reduce(
    (s, r) => s + (Math.max(0, r.totalSats - r.spendableSats) / 1e8) * r.btcPriceUsd,
    0,
  );
  const bitcoinUsd = bitcoin.reduce((s, r) => s + r.spendableUsd, bitcoinReview);
  const suiUsd = sui.reduce((s, r) => s + r.totalUsd, 0);
  const aptosUsd = aptos.reduce((s, r) => s + r.totalUsd, 0);
  const cosmosUsd = cosmos.reduce((s, r) => s + r.totalUsd, 0);

  const totalFoundUsd =
    evmUsd +
    hyperliquidUsd +
    solanaLiquidUsd +
    solanaRentUsd +
    solanaJupLockedUsd +
    solanaProtocolsUsd +
    airdropsUsd +
    starknetLiquidUsd +
    starknetLpUsd +
    starknetDefiUsd +
    bitcoinUsd +
    suiUsd +
    aptosUsd +
    cosmosUsd;

  // Split locked funds cleanly between Hidden/Unburied vs Regular Wallet/DeFi
  const evmVestingLockedUsd = evm.reduce((s, r) => s + (r.airdropsVestingUsd || 0), 0);
  const hlLockedUsd = evm.reduce(
    (s, r) =>
      s +
      (r.hyperliquid
        ? r.hyperliquid.vaultsUsd +
          r.hyperliquid.stakedHypeUsd +
          Math.max(0, r.hyperliquid.perpAccountUsd - marginAvailable(r.hyperliquid))
        : 0),
    0,
  );
  const solHiddenLockedUsd = solana.reduce(
    (s, r) =>
      s +
      (r.jupLock && !r.jupLock.isClaimableNow ? r.jupLock.usdValue : 0) +
      (r.airdropsVestingUsd || 0) +
      r.protocolPositions
        .filter((p) => p.isLocked || p.stakeAction?.kind === "deactivate")
        .reduce((a, p) => a + p.totalUsd, 0),
    0,
  );
  const evmHiddenLockedUsd = evm.reduce((sum, r) =>
    sum + (r.hiddenPositions || []).reduce((n, h) => n + hiddenAmounts(h).locked, 0), 0);
  const lockedHiddenUsd = evmHiddenLockedUsd + evmVestingLockedUsd + hlLockedUsd + solHiddenLockedUsd;

  const evmDefiLockedUsd = evm.reduce(
    (s, r) => s + r.protocols.reduce((a, p) => a + (p.lockedUsd ?? (p.isLocked ? p.usdValue : 0)), 0),
    0,
  );
  const cosmosLockedUsd = cosmos.reduce(
    (s, r) => s + (r.stakedAmount + r.unbondingAmount) * r.priceUsd,
    0,
  );
  const suiLockedUsd = sui.reduce((s, r) => s + (r.stakedUsd ?? 0), 0);
  const lockedRegularUsd = evmDefiLockedUsd + cosmosLockedUsd + suiLockedUsd;

  const lockedUsd = Math.min(totalFoundUsd, lockedHiddenUsd + lockedRegularUsd);
  const hiddenUsd =
    airdropsUsd +
    evmHiddenUsd +
    hyperliquidUsd +
    solanaRentUsd +
    solanaJupLockedUsd +
    solanaProtocolsUsd;
  // Offers require selling an asset. External protocol hints, unverified collateral and
  // synthetic balances are kept in the portfolio but never counted as available cash.
  const directHidden = evm.reduce(
    (sum, r) =>
      sum +
      (r.hiddenPositions || []).reduce((n, h) => n + hiddenAmounts(h).ready, 0) +
      (r.hyperliquid ? marginAvailable(r.hyperliquid) : 0),
    0,
  );
  const solReady = solana.reduce(
    (sum, r) =>
      sum +
      (r.jupLock?.isClaimableNow ? r.jupLock.usdValue : 0) +
      r.protocolPositions.reduce(
        (n, p) => n + (!p.isLocked && p.stakeAction?.kind === "withdraw" ? p.totalUsd : 0),
        0,
      ),
    0,
  );
  const dropsReady = [...evm, ...solana].reduce(
    (sum, r) =>
      sum +
      (r.airdrops || []).reduce(
        (n, d) => n + (d.status === "claimable" && !d.feeWarning && d.claimAction ? d.usdValue : 0),
        0,
      ),
    0,
  );
  const claimableUsd = Math.max(
    0,
    Math.min(hiddenUsd - lockedHiddenUsd, directHidden + solReady + solanaRentUsd + dropsReady),
  );
  const pendingRegular =
    evm.reduce(
      (sum, r) =>
        sum +
        r.holdings.reduce((n, h) => n + (h.rawBalance === "0" ? h.usdValue : 0), 0) +
        r.protocols.reduce(
          (n, p) =>
            n +
            Math.max(
              0,
              p.usdValue - (p.lockedUsd ?? (p.isLocked ? p.usdValue : 0)) - (p.actionUsd || 0),
            ),
          0,
        ),
      0,
    ) +
    starknetLpUsd +
    starknetDefiUsd +
    bitcoinReview;
  const regularLiquidUsd = Math.max(0, totalFoundUsd - hiddenUsd - lockedRegularUsd - pendingRegular);
  const withdrawableNowUsd = regularLiquidUsd + claimableUsd;
  const reviewUsd = Math.max(0, totalFoundUsd - withdrawableNowUsd - lockedUsd);

  return {
    scannedAt: new Date().toISOString(),
    deepHistoryEnabled,
    rpcMode,
    deepHistoryNote,
    totalAddresses,
    totalFoundUsd,
    hiddenUsd,
    claimableUsd,
    regularLiquidUsd,
    reviewUsd,
    withdrawableNowUsd,
    lockedUsd,
    lockedHiddenUsd,
    lockedRegularUsd,
    evmUsd,
    evmProtocolsUsd,
    evmHiddenUsd,
    hyperliquidUsd,
    solanaLiquidUsd,
    solanaRentUsd,
    solanaRentSol,
    solanaEmptyAtas,
    solanaBurnableDust,
    solanaJupLockedUsd,
    solanaProtocolsUsd,
    nftOffersUsd,
    airdropsUsd,
    starknetLiquidUsd,
    starknetLpUsd,
    starknetDefiUsd,
    bitcoinUsd,
    suiUsd,
    aptosUsd,
    cosmosUsd,
    evm,
    solana,
    starknet,
    bitcoin,
    sui,
    aptos,
    cosmos,
  };
}

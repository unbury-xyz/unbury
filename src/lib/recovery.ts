import {
  buildSummary,
  hiddenAmounts,
  hyperliquidLiquidSpotBalances,
  indicativeBids,
  marginAvailable,
} from "./summary";
import type {
  AiContractVerdict,
  AiDetectiveReport,
  RecoveryActionItem,
  UnifiedScanSummary,
} from "@/lib/types";

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return "$0.00";
  return n >= 1000
    ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `$${n.toFixed(2)}`;
}

function ensureSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function formatDropTitle(prefix: string, project: string, tokenSymbol: string, suffix = ""): string {
  const cleanProject = project.trim();
  const sym = tokenSymbol.trim();
  const escapedSym = sym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hasSymbol =
    sym.length > 0 && new RegExp(`(^|[^a-z0-9])${escapedSym}($|[^a-z0-9])`, "i").test(cleanProject);
  const extraSuffix =
    suffix && !new RegExp(`\\b${suffix.trim()}\\b`, "i").test(cleanProject) ? ` ${suffix.trim()}` : "";
  const head = [prefix.trim(), `${cleanProject}${extraSuffix}`].filter(Boolean).join(" ");
  if (!sym || hasSymbol) return head;
  if (/\([^)]+\)$/.test(head)) return `${head} · ${sym}`;
  return `${head} (${sym})`;
}

/**
 * Deterministic Smart Recovery Plan ($0 cost — runs on EVERY scan, Free & Pro).
 * Gives every user clear, prioritized guidance: what to claim now, what is locked,
 * which small-chain dust costs more in gas than it's worth, and which old contracts need inspection.
 */
export function buildDeterministicRecoveryReport(summary: UnifiedScanSummary): AiDetectiveReport {
  const actions: RecoveryActionItem[] = [];
  const scamWarnings: string[] = [];
  const contractVerdicts: AiContractVerdict[] = [];

  // 1. Stuck EVM nonces (urgent — blocks all transactions on that chain)
  for (const e of summary.evm) {
    for (const st of e.stuckNonces || []) {
      actions.push({
        id: `nonce-${e.address}-${st.chainId}`,
        priority: "warning",
        ecosystem: st.chainName,
        title: `Unblock ${st.stuckCount} stuck pending tx on ${st.chainName}`,
        usdValue: 0,
        guidance: `Pending nonce ${st.pendingNonce} > confirmed ${st.latestNonce}. Cancel or speed up in 1 click before claiming or bridging on ${st.chainName}.`,
        url: st.explorerAddr,
        ctaLabel: "Fix nonce",
        internalAction: { kind: "claim", eco: "evm", address: e.address },
      });
    }
  }

  // 2. Unclaimed Airdrops (Solana + EVM)
  const allAirdrops = [
    ...summary.evm.flatMap((e) =>
      (e.airdrops || []).map((d) => ({ ...d, id: e.address + ":" + d.id, ownerAddress: e.address })),
    ),
    ...summary.solana.flatMap((s) =>
      (s.airdrops || []).map((d) => ({ ...d, id: s.address + ":" + d.id, ownerAddress: s.address })),
    ),
  ];
  for (const drop of allAirdrops) {
    if (drop.status === "claimable" && drop.usdValue >= 0.05) {
      const canOneClick = Boolean(drop.claimAction && !drop.feeWarning);
      const detailsSentence = ensureSentence(drop.details);
      actions.push({
        id: `drop-${drop.id}`,
        priority: canOneClick ? "claim_now" : "investigate",
        ecosystem: drop.chainName,
        title: formatDropTitle(canOneClick ? "Claim" : "Review", drop.project, drop.tokenSymbol),
        usdValue: drop.usdValue,
        guidance: canOneClick
          ? `${detailsSentence} Verify the claim in your wallet.`
          : `${detailsSentence} Open official claim portal and verify the contract before signing.`,
        url: drop.url,
        ctaLabel: canOneClick ? drop.claimAction!.buttonLabel : "Review",
        ...(drop.ecosystem === "evm" && canOneClick
          ? { internalAction: { kind: "claim" as const, eco: "evm" as const, address: drop.ownerAddress } }
          : {}),
      });
    } else if (drop.status === "vesting" && drop.usdValue >= 0.05) {
      const detailsSentence = ensureSentence(drop.details);
      actions.push({
        id: `vest-${drop.id}`,
        priority: "locked",
        ecosystem: drop.chainName,
        title: formatDropTitle("", drop.project, drop.tokenSymbol, "vesting"),
        usdValue: drop.usdValue,
        guidance: `${detailsSentence} Not withdrawable yet — track unlock schedule and claim once vested.`,
        url: drop.url,
        ctaLabel: "View schedule",
      });
    }
  }

  // 3. Hidden EVM findings (CCTP, Wormhole, Safes, Blur, Lido, Zora, 0xSplits, Polymarket)
  for (const e of summary.evm) {
    for (const h of e.hiddenPositions || []) {
      if (h.isSummary) continue;
      if (
        h.category === "smart_wallet" &&
        h.usdValue <= 0 &&
        !h.claimAction &&
        /\b(not checked|unavailable)\b/i.test(h.details)
      ) {
        continue;
      }
      const { ready, locked, review } = hiddenAmounts(h);
      const base = { ecosystem: "EVM", url: h.url, title: h.protocol };
      const id = `hidden-${e.address}-${h.id}`;
      if (h.claimAction && (ready > 0 || (h.readyUsd === undefined && h.usdValue === 0))) {
        actions.push({
          ...base,
          id,
          priority: "claim_now",
          usdValue: ready,
          guidance: h.details,
          ctaLabel: h.claimAction.buttonLabel,
          internalAction: { kind: "claim", eco: "evm", address: e.address },
        });
      }
      if (locked > 0) {
        actions.push({
          ...base,
          id: id + "-locked",
          priority: "locked",
          usdValue: locked,
          title: `${h.protocol} · pending`,
          guidance: h.details,
          ctaLabel: "Track status",
        });
      }
      if (review > 0 || (!h.claimAction && !locked)) {
        actions.push({
          ...base,
          id: id + "-review",
          priority: "investigate",
          usdValue: review,
          guidance: h.details,
          ctaLabel: "Review",
        });
      }
    }
    if (e.hyperliquid && e.hyperliquid.totalUsd >= 1.5) {
      const hl = e.hyperliquid;
      const available = marginAvailable(hl);
      const liquidSpots = hyperliquidLiquidSpotBalances(hl);
      const liquidSpotUsd = liquidSpots.reduce((s, b) => s + b.usdValue, 0);
      const undelegatedUsd = Math.max(0, hl.stakedHypeUndelegatedUsd || 0);
      const spotBreakdown = liquidSpots
        .slice(0, 3)
        .map(
          (b) =>
            `${b.total < 0.01 ? b.total.toFixed(5) : b.total.toFixed(2)} ${b.coin} (${fmtUsd(b.usdValue)})`,
        )
        .join(", ");
      const canWithdrawMargin = available >= 1.5;
      const hasLiquidSpot = liquidSpotUsd >= 0.05;
      const hasSignificantSpot = liquidSpotUsd >= 1.5;
      const undelegatedNote =
        undelegatedUsd >= 0.05
          ? ` plus ${fmtUsd(undelegatedUsd)} undelegated HYPE ready to transfer to Spot`
          : "";

      if (canWithdrawMargin && hasLiquidSpot) {
        actions.push({
          id: `hl-${e.address}`,
          priority: "claim_now",
          ecosystem: "Hyperliquid",
          title: "Hyperliquid · available margin & spot",
          usdValue: available + liquidSpotUsd,
          guidance: `${fmtUsd(available)} perp margin withdrawable to Arbitrum USDC (flat $1 bridge fee), plus ${fmtUsd(liquidSpotUsd)} liquid spot (${spotBreakdown})${undelegatedNote}.`,
          url: "https://app.hyperliquid.xyz",
          ctaLabel: "Open Hyperliquid",
        });
      } else if (canWithdrawMargin) {
        actions.push({
          id: `hl-${e.address}`,
          priority: "claim_now",
          ecosystem: "Hyperliquid",
          title: "Hyperliquid · available margin",
          usdValue: available,
          guidance: `${fmtUsd(hl.perpWithdrawableUsd)} withdrawable to Arbitrum USDC (Hyperliquid charges flat $1 bridge fee)${undelegatedNote}.`,
          url: "https://app.hyperliquid.xyz",
          ctaLabel: "Open Hyperliquid",
        });
      } else if (hasSignificantSpot) {
        actions.push({
          id: `hl-${e.address}`,
          priority: "investigate",
          ecosystem: "Hyperliquid",
          title: "Hyperliquid · liquid spot balances",
          usdValue: liquidSpotUsd + available,
          guidance: `${fmtUsd(liquidSpotUsd)} liquid spot (${spotBreakdown})${available >= 0.05 ? ` and ${fmtUsd(available)} withdrawable perp margin` : ""}${undelegatedNote} on Hyperliquid — transfer USDC to Perp or bridge via HyperEVM to withdraw (flat $1 Arbitrum bridge fee).`,
          url: "https://app.hyperliquid.xyz",
          ctaLabel: "Open Hyperliquid",
        });
      } else {
        const extraParts: string[] = [];
        if (available >= 0.05) extraParts.push(`${fmtUsd(available)} withdrawable perp margin`);
        if (hasLiquidSpot) extraParts.push(`${fmtUsd(liquidSpotUsd)} liquid spot (${spotBreakdown})`);
        if (undelegatedUsd >= 0.05) extraParts.push(`${fmtUsd(undelegatedUsd)} undelegated HYPE`);
        actions.push({
          id: `hl-${e.address}`,
          priority: "investigate",
          ecosystem: "Hyperliquid",
          title: "Hyperliquid · account balance",
          usdValue:
            available + liquidSpotUsd + (undelegatedUsd >= 0.05 ? undelegatedUsd : 0) || hl.totalUsd,
          guidance: extraParts.length
            ? `${extraParts.join(", ")} detected. Check margin, vaults, staking, and open positions before moving funds.`
            : `Check margin, vaults, staking, and open positions before moving funds.`,
          url: "https://app.hyperliquid.xyz",
          ctaLabel: "Open Hyperliquid",
        });
      }
    } else if (e.hyperliquid && e.hyperliquid.totalUsd > 0.05 && e.hyperliquid.totalUsd < 1.5) {
      actions.push({
        id: `hl-dust-${e.address}`,
        priority: "dust_skip",
        ecosystem: "Hyperliquid",
        title: `Hyperliquid dust (${fmtUsd(e.hyperliquid.totalUsd)})`,
        usdValue: e.hyperliquid.totalUsd,
        guidance: `Below Hyperliquid's $1.00 Arbitrum bridge fee — skip unless you deposit more to consolidate.`,
      });
    }
  }

  // 4. Solana Rent + Native Stakes + DeFi PDAs + JUP Lock
  if (summary.solanaRentUsd > 0) {
    const rentWallets = summary.solana.filter((s) => s.reclaimableRentUsd > 0);
    const rentAddress =
      rentWallets.length === 1
        ? rentWallets[0].address
        : summary.solana.length === 1
          ? summary.solana[0].address
          : undefined;
    actions.push({
      id: "sol-rent-batch",
      priority: "claim_now",
      ecosystem: "Solana",
      title: `Reclaim +${summary.solanaRentSol.toFixed(4)} SOL rent (${summary.solanaEmptyAtas} accounts)`,
      usdValue: summary.solanaRentUsd,
      guidance: `Close empty token accounts in batched transactions (8 per tx). NFTs are strictly protected (decimals=0, amount=1).`,
      ctaLabel: "Reclaim SOL",
      internalAction: {
        kind: "claim",
        eco: "solana",
        ...(rentAddress ? { address: rentAddress } : {}),
      },
    });
  }

  for (const s of summary.solana) {
    for (const p of s.protocolPositions || []) {
      if (p.stakeAction?.kind === "withdraw") {
        actions.push({
          id: `sol-stake-wd-${p.pdaAddress}`,
          priority: "claim_now",
          ecosystem: "Solana",
          title: `Withdraw deactivated SOL stake (${fmtUsd(p.totalUsd)})`,
          usdValue: p.totalUsd,
          guidance: `Cooldown finished! Withdraw directly to your wallet in 1 click from the Solana section below.`,
          ctaLabel: "Withdraw SOL",
          internalAction: { kind: "claim", eco: "solana", address: s.address },
        });
      } else if (p.stakeAction?.kind === "deactivate") {
        actions.push({
          id: `sol-stake-deact-${p.pdaAddress}`,
          priority: "locked",
          ecosystem: "Solana",
          title: `Active SOL stake (${fmtUsd(p.totalUsd)})`,
          usdValue: p.totalUsd,
          guidance: `Currently delegated. Click "Unstake" below to start cooldown (~2–3 days / 1 epoch), then withdraw.`,
          ctaLabel: "Unstake",
          internalAction: { kind: "claim", eco: "solana", address: s.address },
        });
      } else if (p.totalUsd >= 0.25) {
        actions.push({
          id: `sol-pda-${p.pdaAddress}`,
          priority: p.isLocked ? "locked" : "investigate",
          ecosystem: "Solana",
          title: `${p.protocol} (${fmtUsd(p.totalUsd)})`,
          usdValue: p.totalUsd,
          guidance: `${ensureSentence(p.details)} Close unused subaccount or withdraw margin/escrow to recover SOL rent + tokens.`,
          url: p.url,
          ctaLabel: "Open protocol",
        });
      }
    }
    if (s.jupLock && s.jupLock.usdValue >= 0.1) {
      actions.push({
        id: `sol-jup-${s.address}`,
        priority: s.jupLock.isClaimableNow ? "claim_now" : "locked",
        ecosystem: "Solana",
        title: `Jupiter JUP Staking (${s.jupLock.stakedJup.toFixed(1)} JUP)`,
        usdValue: s.jupLock.usdValue,
        guidance: s.jupLock.isClaimableNow
          ? `30-day unstake cooldown completed — ready to withdraw JUP at vote.jup.ag.`
          : s.jupLock.unlockIso
            ? `Unstaking in progress — unlocks on ${s.jupLock.unlockIso.slice(0, 10)}.`
            : `Staked in Jupiter DAO escrow. Requires a 30-day cooldown via vote.jup.ag before withdrawal.`,
        url: "https://vote.jup.ag",
        ctaLabel: "Open vote.jup.ag",
      });
    }
  }

  // 5. Optional NFT sales, excluded from wallet balances.
  const liveNftBids = indicativeBids([...summary.evm, ...summary.solana].flatMap((r) => r.nftOffers || []));
  if (liveNftBids.length > 0 && summary.nftOffersUsd >= 0.1) {
    actions.push({
      id: "nft-live-bids",
      priority: "investigate",
      ecosystem: "NFTs",
      title: `Review ${liveNftBids.length} NFT collection${liveNftBids.length === 1 ? "" : "s"} with live bids`,
      usdValue: summary.nftOffersUsd,
      guidance: `Indicative bids only. The estimate uses the best wallet quote per collection. Check fees and current liquidity before selling.`,
      ctaLabel: "View NFT bids",
      internalAction: { kind: "nfts" },
    });
  }

  // 6. Cosmos staking / gas warning
  for (const c of summary.cosmos) {
    if (c.needsGasToClaim && c.totalUsd >= 0.5) {
      actions.push({
        id: `cosmos-gas-${c.address}`,
        priority: "warning",
        ecosystem: c.chainName,
        title: `${c.chainName} needs tiny gas to claim/unstake (${fmtUsd(c.totalUsd)})`,
        usdValue: c.totalUsd,
        guidance: `Send ~0.01 ${c.symbol} for gas so you can claim rewards or unstake.`,
      });
    }
    if ((c.stakedAmount + c.unbondingAmount) * c.priceUsd >= 0.5) {
      actions.push({
        id: `cosmos-lock-${c.address}`,
        priority: "locked",
        ecosystem: c.chainName,
        title: `${c.chainName} staked / unbonding`,
        usdValue: (c.stakedAmount + c.unbondingAmount) * c.priceUsd,
        guidance: c.nextUnbondCompletionIso
          ? `Unbonding finishes ${c.nextUnbondCompletionIso.slice(0, 10)}.`
          : `Staked natively on ${c.chainName} (standard 14–21 day unbonding cooldown).`,
      });
    }
  }

  // 7. Small-chain dust where bridge/gas > balance (honest guidance!)
  const smallDustChains: Array<{ chain: string; usd: number }> = [];
  for (const e of summary.evm) {
    const byChain = new Map<string, number>();
    for (const h of e.holdings) {
      byChain.set(h.chainName, (byChain.get(h.chainName) || 0) + h.usdValue);
    }
    for (const [chain, usd] of byChain.entries()) {
      if (usd >= 0.05 && usd < 1.25) {
        smallDustChains.push({ chain, usd });
      }
    }
  }
  if (smallDustChains.length > 0) {
    const dustSum = smallDustChains.reduce((s, x) => s + x.usd, 0);
    const names = smallDustChains
      .slice(0, 4)
      .map((x) => `${x.chain} (${fmtUsd(x.usd)})`)
      .join(", ");
    actions.push({
      id: "evm-small-dust",
      priority: "dust_skip",
      ecosystem: "EVM L2s",
      title: `Low-value dust on ${smallDustChains.length} chain${smallDustChains.length === 1 ? "" : "s"} (${fmtUsd(dustSum)})`,
      usdValue: dustSum,
      guidance: `${names}${smallDustChains.length > 4 ? "…" : ""}. Bridge fees may exceed balance — skip on main wallets or consolidate via CEX deposit / Empty Wallet mode.`,
    });
  }

  // 8. Genesis-2026 Historical Contracts (when Deep Research ran)
  for (const e of summary.evm) {
    const hits = e.activityArchaeology?.contractHits || [];
    for (const hit of hits.slice(0, 8)) {
      const isLive = hit.hasLiveBalance;
      contractVerdicts.push({
        chain: hit.chainName,
        address: hit.contractAddress,
        protocolName: hit.contractName,
        risk: isLive
          ? "needs_check"
          : hit.contractName === "Unverified Contract"
            ? "needs_check"
            : "dust_or_router",
        summary: isLive
          ? `Active on-chain balanceOf/earned detected on ${hit.chainName} (first tx ${hit.firstDate || "legacy"}).`
          : `Historical net outflow of ${hit.netOutflow.toFixed(3)} ${hit.asset} since ${hit.firstDate || "early era"}; no positive balance verified.`,
        action: isLive
          ? `Confirm ownership and withdrawal terms on the ${hit.chainName} explorer.`
          : `Low priority unless this was a custom staking/vesting contract without standard balanceOf().`,
        explorerUrl: hit.explorerUrl,
      });
      if (isLive) {
        actions.push({
          id: `arch-evm-${e.address}-${hit.chainKey}-${hit.contractAddress}-${hit.asset}`,
          priority: "investigate",
          ecosystem: hit.chainName,
          title: `Live balance on legacy contract: ${hit.contractName}`,
          usdValue: 0,
          guidance: `Archived activity detected active on-chain balance/rewards on ${hit.chainName} (${hit.asset}, since ${hit.firstDate || "legacy"}).`,
          url: hit.explorerUrl,
          ctaLabel: "Inspect contract",
        });
      }
    }
  }

  for (const s of summary.solana) {
    const unknownStakeProgs = (s.activityArchaeology?.programs || [])
      .filter((p) => p.isUnknown && p.stakeLikeCount > 0)
      .slice(0, 6);
    for (const p of unknownStakeProgs) {
      contractVerdicts.push({
        chain: "Solana",
        address: p.programId,
        protocolName: "Unindexed Solana Program",
        risk: "needs_check",
        summary: `${p.stakeLikeCount} deposit/stake-like outflow tx(s) across ${p.years.join(", ")} (${p.txCount} total txs).`,
        action: `Open sample tx on Solscan to verify if funds or rent remain locked in a PDA.`,
        explorerUrl: `https://solscan.io/tx/${p.sampleSig}`,
      });
    }
  }

  // Sort actions by priority tier then USD descending
  const tierWeight: Record<RecoveryActionItem["priority"], number> = {
    warning: 0,
    claim_now: 1,
    investigate: 2,
    locked: 3,
    dust_skip: 4,
  };
  actions.sort((a, b) => tierWeight[a.priority] - tierWeight[b.priority] || b.usdValue - a.usdValue);

  const isPartial = scanIssues(summary).length > 0;
  const claimNowUsd = summary.claimableUsd;
  const lockedTotalUsd = summary.lockedUsd;
  const hasClaim = claimNowUsd >= 0.01;
  const hasLocked = lockedTotalUsd >= 0.05;

  let verdict: AiDetectiveReport["verdict"] = "clean";
  if (claimNowUsd >= 25) verdict = "high_value";
  else if (hasClaim || actions.some((a) => a.priority === "investigate")) {
    verdict = "recoverable";
  } else if (hasLocked) {
    verdict = "locked_only";
  } else if (isPartial && summary.totalFoundUsd === 0) {
    verdict = "incomplete";
  }

  let headline = "No hidden claims or stuck escrows detected on the scanned addresses.";
  if (hasClaim && hasLocked) {
    headline = `${fmtUsd(claimNowUsd)} potentially recoverable before fees, plus ${fmtUsd(lockedTotalUsd)} currently locked or staking.`;
  } else if (hasClaim) {
    headline = `${fmtUsd(claimNowUsd)} potentially recoverable before fees.`;
  } else if (hasLocked) {
    headline = `No instant claims, but ${fmtUsd(lockedTotalUsd)} found in staked/vesting locks with cooldowns.`;
  } else if (summary.reviewUsd > 0.01) {
    headline = `${fmtUsd(summary.reviewUsd)} requires review before withdrawal.`;
  } else if (summary.totalFoundUsd >= 1) {
    headline = `${fmtUsd(summary.totalFoundUsd)} detected in standard wallet balances — no stuck bridges or hidden escrows found.`;
  }

  return {
    mode: "deterministic",
    headline: isPartial
      ? "Partial scan · " +
        (summary.totalFoundUsd ? headline : "Balance unknown. Retry unavailable sources.")
      : headline,
    verdict,
    priorityActions: actions,
    contractVerdicts: contractVerdicts.slice(0, 12),
    scamWarnings,
    generatedAt: new Date().toISOString(),
  };
}

export const networks = ["evm", "solana", "starknet", "sui", "aptos", "bitcoin", "cosmos"] as const;
export function unpricedCount(s: UnifiedScanSummary) {
  return (
    s.evm.reduce(
      (n, r) =>
        n +
        (r.holdings || []).filter((h) => h.usdValue === 0 && h.balance > 0 && !h.isUnverified)
          .length,
      0,
    ) +
    s.solana.reduce((n, r) => n + (r.unpricedTokenCount || 0), 0) +
    [...s.sui, ...s.aptos].reduce((n, r) => n + (r.tokens || []).filter((t) => !t.usdValue).length, 0) +
    s.cosmos.reduce((n, r) => n + (r.otherBalances?.length || 0), 0)
  );
}

export function scanIssues(s: UnifiedScanSummary) {
  return networks.flatMap((network) =>
    s[network].flatMap((row) => {
      const arch = "activityArchaeology" in row ? row.activityArchaeology : null;
      const extra = "coverageIssues" in row ? row.coverageIssues : undefined;
      const details = [...new Set([...(row.errors || []), ...(extra || []), ...(arch?.issues || [])])];
      const prefix =
        network === "starknet"
          ? "strk:"
          : network === "aptos"
            ? "apt:"
            : network === "sui"
              ? "sui:"
              : "";
      return details.length ? [{ network, address: prefix + row.address, details }] : [];
    }),
  );
}

// Recompute the plan from all wallet positions. Never concatenate already ranked wave excerpts.
export function mergeSummaries(chunks: UnifiedScanSummary[]): UnifiedScanSummary {
  if (chunks.length === 1) return chunks[0];
  const s = buildSummary({
    ...chunks[0],
    rpcMode: chunks.some((c) => c.rpcMode === "pro_pass")
      ? "pro_pass"
      : chunks.find((c) => c.rpcMode !== "free")?.rpcMode || "free",
    totalAddresses: chunks.reduce((n, c) => n + c.totalAddresses, 0),
    deepHistoryEnabled: chunks.some((c) => c.deepHistoryEnabled),
    deepHistoryNote:
      [...new Set(chunks.map((c) => c.deepHistoryNote).filter(Boolean))].join(" ") || undefined,
    evm: chunks.flatMap((c) => c.evm),
    solana: chunks.flatMap((c) => c.solana),
    bitcoin: chunks.flatMap((c) => c.bitcoin),
    sui: chunks.flatMap((c) => c.sui),
    aptos: chunks.flatMap((c) => c.aptos),
    cosmos: chunks.flatMap((c) => c.cosmos),
    starknet: chunks.flatMap((c) => c.starknet),
  });
  s.creditsUsed = chunks.reduce((sum, c) => sum + (c.creditsUsed || 0), 0);
  const reports = chunks.flatMap((c) =>
    c.recoveryReport?.mode === "deepseek_ai" ? [c.recoveryReport] : [],
  );
  const report = buildDeterministicRecoveryReport(s);
  if (reports.length) {
    report.mode = "deepseek_ai";
    report.model = reports[0].model;
    report.aiNote = `AI reviewed ${reports.length} of ${chunks.length} batches. Amounts are calculated from scan data.`;
    report.contractVerdicts = [
      ...reports.flatMap((r) => r.contractVerdicts),
      ...report.contractVerdicts,
    ].filter((v, i, all) => all.findIndex((x) => x.chain === v.chain && x.address === v.address) === i);
    report.scamWarnings = [
      ...new Set([...report.scamWarnings, ...reports.flatMap((r) => r.scamWarnings)]),
    ];
  } else {
    report.aiNote =
      [...new Set(chunks.map((c) => c.recoveryReport?.aiNote).filter(Boolean))].join(" ") || undefined;
  }
  s.recoveryReport = report;
  return s;
}

import type {
  AiContractVerdict,
  AiDetectiveReport,
  RecoveryActionItem,
  UnifiedScanSummary,
} from "@/lib/types";

const dailyAiCounter = {
  day: new Date().toISOString().slice(0, 10),
  count: 0,
};

function checkDailyAiBudget(): boolean {
  const today = new Date().toISOString().slice(0, 10);
  if (dailyAiCounter.day !== today) {
    dailyAiCounter.day = today;
    dailyAiCounter.count = 0;
  }
  const limit = Math.max(0, Number(process.env.MAX_DAILY_AI_AUDITS || "300") || 300);
  if (dailyAiCounter.count >= limit) return false;
  dailyAiCounter.count += 1;
  return true;
}

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return "$0.00";
  return n >= 1000
    ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `$${n.toFixed(2)}`;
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
      });
    }
  }

  // 2. Unclaimed Airdrops (Solana + EVM)
  const allAirdrops = [
    ...summary.evm.flatMap((e) => e.airdrops || []),
    ...summary.solana.flatMap((s) => s.airdrops || []),
  ];
  for (const drop of allAirdrops) {
    if (drop.status === "claimable" && drop.usdValue >= 0.05) {
      actions.push({
        id: `drop-${drop.id}`,
        priority: "claim_now",
        ecosystem: drop.chainName,
        title: `Claim ${drop.project} (${drop.tokenSymbol})`,
        usdValue: drop.usdValue,
        guidance: drop.claimAction
          ? `Verified unclaimed reward ready for 1-click on-chain claim. ${drop.details}`
          : `${drop.details} Open official claim portal and verify the contract before signing.`,
        url: drop.url,
        ctaLabel: drop.claimAction ? drop.claimAction.buttonLabel : "Claim",
      });
    } else if (drop.status === "vesting" && drop.usdValue >= 0.05) {
      actions.push({
        id: `vest-${drop.id}`,
        priority: "locked",
        ecosystem: drop.chainName,
        title: `${drop.project} vesting (${drop.tokenSymbol})`,
        usdValue: drop.usdValue,
        guidance: `${drop.details} Not withdrawable yet — track unlock schedule and claim once vested.`,
        url: drop.url,
        ctaLabel: "View schedule",
      });
    }
  }

  // 3. Hidden EVM findings (CCTP, Wormhole, Safes, Blur, Lido, Zora, 0xSplits, Polymarket)
  for (const e of summary.evm) {
    for (const h of e.hiddenPositions || []) {
      actions.push({
        id: `hidden-${e.address}-${h.id}`,
        priority: h.usdValue >= 0.1 || Boolean(h.claimAction) ? "claim_now" : "investigate",
        ecosystem: "EVM",
        title: `${h.protocol}`,
        usdValue: h.usdValue,
        guidance: h.claimAction
          ? `${h.details} Ready for direct 1-click withdrawal right here.`
          : `${h.details} Review position on official protocol interface.`,
        url: h.url,
        ctaLabel: h.claimAction ? h.claimAction.buttonLabel : "Open",
      });
    }
    if (e.hyperliquid && e.hyperliquid.totalUsd >= 1.5) {
      const canWithdraw = e.hyperliquid.perpWithdrawableUsd >= 1.5;
      actions.push({
        id: `hl-${e.address}`,
        priority: canWithdraw ? "claim_now" : "locked",
        ecosystem: "Hyperliquid",
        title: `Hyperliquid account (${fmtUsd(e.hyperliquid.totalUsd)})`,
        usdValue: e.hyperliquid.totalUsd,
        guidance: canWithdraw
          ? `${fmtUsd(e.hyperliquid.perpWithdrawableUsd)} withdrawable to Arbitrum USDC (Hyperliquid charges flat $1 bridge fee).`
          : `Balance held in Spot/Vaults/Staked HYPE. Remember Hyperliquid charges $1 withdrawal fee to Arbitrum.`,
        url: "https://app.hyperliquid.xyz",
        ctaLabel: "Open Hyperliquid",
      });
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
  if (summary.solanaRentUsd >= 0.1) {
    actions.push({
      id: "sol-rent-batch",
      priority: "claim_now",
      ecosystem: "Solana",
      title: `Reclaim +${summary.solanaRentSol.toFixed(4)} SOL rent (${summary.solanaEmptyAtas + summary.solanaBurnableDust} accounts)`,
      usdValue: summary.solanaRentUsd,
      guidance: `Close empty token accounts in batched transactions (8 per tx). NFTs are strictly protected (decimals=0, amount=1).`,
      ctaLabel: "Reclaim SOL",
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
        });
      } else if (p.totalUsd >= 0.25) {
        actions.push({
          id: `sol-pda-${p.pdaAddress}`,
          priority: p.category === "escrow" ? "claim_now" : "investigate",
          ecosystem: "Solana",
          title: `${p.protocol} (${fmtUsd(p.totalUsd)})`,
          usdValue: p.totalUsd,
          guidance: `${p.details} Close unused subaccount or withdraw margin/escrow to recover SOL rent + tokens.`,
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

  // 5. Verified Live NFT Instant-Sell Bids
  const liveNftBids = [
    ...summary.evm.flatMap((e) => (e.nftOffers || []).filter((o) => o.isLiveOffer)),
    ...summary.solana.flatMap((s) => (s.nftOffers || []).filter((o) => o.isLiveOffer)),
  ];
  if (liveNftBids.length > 0 && summary.nftOffersUsd >= 0.1) {
    actions.push({
      id: "nft-live-bids",
      priority: "claim_now",
      ecosystem: "NFTs",
      title: `Instant-sell ${liveNftBids.length} NFT collection${liveNftBids.length === 1 ? "" : "s"} with live bids`,
      usdValue: summary.nftOffersUsd,
      guidance: `Live funded OpenSea / Magic Eden bids verified on-chain. Only sell collections you no longer want to keep.`,
      ctaLabel: "View NFT bids",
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
        risk: isLive ? "legit_protocol" : hit.contractName === "Unverified Contract" ? "needs_check" : "dust_or_router",
        summary: isLive
          ? `Active on-chain balanceOf/earned detected on ${hit.chainName} (first tx ${hit.firstDate || "legacy"}).`
          : `Historical net outflow of ${hit.netOutflow.toFixed(3)} ${hit.asset} since ${hit.firstDate || "early era"}; live balanceOf = 0 (likely DEX router or withdrawn).`,
        action: isLive
          ? `Inspect contract on ${hit.chainName} explorer & withdraw active balance.`
          : `Low priority unless this was a custom staking/vesting contract without standard balanceOf().`,
        explorerUrl: hit.explorerUrl,
      });
      if (isLive) {
        actions.push({
          id: `arch-evm-${hit.chainKey}-${hit.contractAddress}`,
          priority: "investigate",
          ecosystem: hit.chainName,
          title: `Live balance on legacy contract: ${hit.contractName}`,
          usdValue: 0,
          guidance: `Genesis–2026 history detected active on-chain balance/rewards on ${hit.chainName} (${hit.asset}, since ${hit.firstDate || "legacy"}).`,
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

  const claimNowUsd = actions
    .filter((a) => a.priority === "claim_now")
    .reduce((s, a) => s + a.usdValue, 0);
  const lockedTotalUsd = actions
    .filter((a) => a.priority === "locked")
    .reduce((s, a) => s + a.usdValue, 0);

  let verdict: AiDetectiveReport["verdict"] = "clean";
  if (claimNowUsd >= 25) verdict = "high_value";
  else if (claimNowUsd >= 0.25 || actions.some((a) => a.priority === "investigate")) {
    verdict = "recoverable";
  } else if (lockedTotalUsd >= 0.25) {
    verdict = "locked_only";
  }

  let headline = "No hidden claims or stuck escrows detected on the scanned addresses.";
  if (claimNowUsd >= 0.25 && lockedTotalUsd >= 0.25) {
    headline = `${fmtUsd(claimNowUsd)} ready to recover right now, plus ${fmtUsd(lockedTotalUsd)} currently locked or staking.`;
  } else if (claimNowUsd >= 0.25) {
    headline = `${fmtUsd(claimNowUsd)} recoverable right now across ${actions.filter((a) => a.priority === "claim_now").length} action${actions.filter((a) => a.priority === "claim_now").length === 1 ? "" : "s"}.`;
  } else if (lockedTotalUsd >= 0.25) {
    headline = `No instant claims, but ${fmtUsd(lockedTotalUsd)} found in staked/vesting locks with cooldowns.`;
  } else if (summary.totalFoundUsd >= 1) {
    headline = `${fmtUsd(summary.totalFoundUsd)} detected in standard wallet balances — no stuck bridges or hidden escrows found.`;
  }

  return {
    mode: "deterministic",
    headline,
    verdict,
    priorityActions: actions.slice(0, 14),
    contractVerdicts: contractVerdicts.slice(0, 12),
    scamWarnings,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * DeepSeek AI On-Chain Detective (OpenAI-compatible).
 * STRICT COST SAFETY:
 *  - Runs ONLY when deepHistoryEnabled === true AND (rpcMode === "pro_pass" OR local dev OR user BYOK AI key).
 *  - Never runs on free public scans ($0 bot cost!).
 *  - Ultra-compact digest (~1,500 input tokens, max_tokens=700) -> ~$0.001 per audit on deepseek-chat (~93%+ margin on $3 Pass).
 *  - Hard daily safety circuit breaker (`MAX_DAILY_AI_AUDITS`, default 300/day).
 */
export async function runAiOnChainDetective(
  summary: UnifiedScanSummary,
  opts?: { userAiKey?: string | null }
): Promise<AiDetectiveReport> {
  const base = buildDeterministicRecoveryReport(summary);

  const isLocalDev = process.env.DUSTZERO_LOCAL_MODE === "1";
  const allowPaidAi =
    summary.deepHistoryEnabled &&
    (summary.rpcMode === "pro_pass" || isLocalDev || Boolean(opts?.userAiKey?.trim()));

  if (!allowPaidAi) {
    return base;
  }

  const apiKey = (
    opts?.userAiKey?.trim() ||
    process.env.DEEPSEEK_API_KEY?.trim() ||
    process.env.AI_API_KEY?.trim() ||
    ""
  );
  if (!apiKey) {
    return {
      ...base,
      aiNote:
        "Deterministic Genesis–2026 analysis complete. Add DEEPSEEK_API_KEY on server for LLM contract triage.",
    };
  }

  if (!opts?.userAiKey?.trim() && !checkDailyAiBudget()) {
    return {
      ...base,
      aiNote: "Daily AI detective safety ceiling reached — showing deterministic Genesis–2026 plan.",
    };
  }

  const baseUrl = (
    process.env.DEEPSEEK_BASE_URL?.trim() ||
    process.env.AI_BASE_URL?.trim() ||
    "https://api.deepseek.com/v1"
  ).replace(/\/+$/, "");
  const model = (
    process.env.DEEPSEEK_MODEL?.trim() ||
    process.env.AI_MODEL?.trim() ||
    "deepseek-chat"
  );

  // Build ultra-lean digest so token cost stays ~$0.001/audit
  const compactEvmContracts = summary.evm
    .flatMap((e) => e.activityArchaeology?.contractHits || [])
    .slice(0, 10)
    .map((c) => ({
      chain: c.chainName,
      addr: c.contractAddress,
      name: c.contractName,
      asset: c.asset,
      netOut: Number(c.netOutflow.toFixed(4)),
      first: c.firstDate,
      liveBal: c.hasLiveBalance,
      url: c.explorerUrl,
    }));

  const compactSolProgs = summary.solana
    .flatMap((s) => s.activityArchaeology?.programs || [])
    .filter((p) => p.isUnknown || p.stakeLikeCount > 0)
    .slice(0, 10)
    .map((p) => ({
      programId: p.programId,
      label: p.label,
      unknown: p.isUnknown,
      outflows: p.stakeLikeCount,
      txs: p.txCount,
      years: p.years,
      sig: p.sampleSig,
    }));

  const digest = {
    wallets: summary.totalAddresses,
    totalFoundUsd: Number(summary.totalFoundUsd.toFixed(2)),
    withdrawableNowUsd: Number(summary.withdrawableNowUsd.toFixed(2)),
    lockedUsd: Number(summary.lockedUsd.toFixed(2)),
    airdropsUsd: Number(summary.airdropsUsd.toFixed(2)),
    solanaRentSol: Number(summary.solanaRentSol.toFixed(4)),
    nftOffersUsd: Number(summary.nftOffersUsd.toFixed(2)),
    topDeterministicActions: base.priorityActions.slice(0, 8).map((a) => ({
      priority: a.priority,
      eco: a.ecosystem,
      title: a.title,
      usd: Number(a.usdValue.toFixed(2)),
    })),
    evmHistoricalContracts: compactEvmContracts,
    solanaHistoricalPrograms: compactSolProgs,
  };

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.15,
        max_tokens: 720,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You are an elite crypto on-chain security & asset-recovery analyst. Analyze the wallet scan digest and Genesis-2026 historical contracts. Return ONLY valid JSON with keys: " +
              '{"headline": string (<=180 chars, concrete net-USD verdict), ' +
              '"extraActions": [{"priority": "claim_now"|"investigate"|"locked"|"warning"|"dust_skip", "ecosystem": string, "title": string, "usdValue": number, "guidance": string}] (max 3 high-value insights not already obvious), ' +
              '"contractVerdicts": [{"chain": string, "address": string, "protocolName": string, "risk": "legit_protocol"|"likely_scam"|"dust_or_router"|"needs_check", "summary": string, "action": string}] (triage up to 8 historical contracts/programs), ' +
              '"scamWarnings": [string] (max 3 concise warnings about honeypots, gas traps, or fake tokens)}. Never hallucinate balances not present in the digest.',
          },
          {
            role: "user",
            content: JSON.stringify(digest),
          },
        ],
      }),
      signal: AbortSignal.timeout(14000),
      cache: "no-store",
    });

    if (!res.ok) {
      return base;
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = json.choices?.[0]?.message?.content?.trim();
    if (!rawContent) return base;

    const parsed = JSON.parse(rawContent) as {
      headline?: string;
      extraActions?: Array<{
        priority?: RecoveryActionItem["priority"];
        ecosystem?: string;
        title?: string;
        usdValue?: number;
        guidance?: string;
      }>;
      contractVerdicts?: Array<{
        chain?: string;
        address?: string;
        protocolName?: string;
        risk?: AiContractVerdict["risk"];
        summary?: string;
        action?: string;
      }>;
      scamWarnings?: string[];
    };

    const explorerLookup = new Map<string, string>();
    for (const c of compactEvmContracts) explorerLookup.set(c.addr.toLowerCase(), c.url);
    for (const p of compactSolProgs) {
      explorerLookup.set(p.programId.toLowerCase(), `https://solscan.io/tx/${p.sig}`);
    }

    const aiActions: RecoveryActionItem[] = Array.isArray(parsed.extraActions)
      ? parsed.extraActions
          .filter((a) => a && typeof a.title === "string" && typeof a.guidance === "string")
          .slice(0, 3)
          .map((a, idx) => ({
            id: `ai-act-${idx}`,
            priority: a.priority || "investigate",
            ecosystem: a.ecosystem || "Multi-Chain",
            title: a.title!,
            usdValue: Number.isFinite(Number(a.usdValue)) ? Number(a.usdValue) : 0,
            guidance: a.guidance!,
          }))
      : [];

    const aiVerdicts: AiContractVerdict[] = Array.isArray(parsed.contractVerdicts)
      ? parsed.contractVerdicts
          .filter((v) => v && typeof v.address === "string" && typeof v.summary === "string")
          .slice(0, 8)
          .map((v) => ({
            chain: v.chain || "Unknown",
            address: v.address!,
            protocolName: v.protocolName || "Contract",
            risk: v.risk || "needs_check",
            summary: v.summary!,
            action: v.action || "Verify on explorer before interacting.",
            explorerUrl: explorerLookup.get(v.address!.toLowerCase()),
          }))
      : base.contractVerdicts;

    return {
      ...base,
      mode: "deepseek_ai",
      model,
      headline:
        typeof parsed.headline === "string" && parsed.headline.trim().length > 8
          ? parsed.headline.trim()
          : base.headline,
      priorityActions: [...aiActions, ...base.priorityActions].slice(0, 14),
      contractVerdicts: aiVerdicts.length > 0 ? aiVerdicts : base.contractVerdicts,
      scamWarnings: Array.isArray(parsed.scamWarnings)
        ? parsed.scamWarnings.filter((w) => typeof w === "string" && w.trim()).slice(0, 4)
        : base.scamWarnings,
    };
  } catch {
    return base;
  }
}

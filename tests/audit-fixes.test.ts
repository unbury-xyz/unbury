import test from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, parseAbi } from "viem";
import { extractClientIp } from "../src/lib/rate-limit";
import { parsePublicAddressList, isValidStarknetFelt, STARKNET_FIELD_PRIME } from "../src/lib/address";
import { getEvmRpcUrls, isSafePublicHttpsRpcUrl, resolveArchiveSolanaRpc } from "../src/config/chains";
import {
  PRO_PLAN,
  canRenewOrPurchasePass,
  getPaidScanResult,
  isWithinRecentSolQuotes,
  recordIssuedSolQuote,
  storePaidScanResult,
} from "../src/lib/pro-pass";
import { isValidStarknetFelt252 } from "../src/lib/scan-core";
import { buildDeterministicRecoveryReport } from "../src/lib/recovery";
import { buildSummary } from "../src/lib/summary";
import { routeTransactions } from "../src/lib/wallets/routes";
import type { EvmAddressScan, SolanaAddressScan } from "../src/lib/types";

test("extractClientIp ignores spoofed cf-connecting-ip unless TRUST_CLOUDFLARE_IP=1", () => {
  const prevTrust = process.env.TRUST_CLOUDFLARE_IP;
  const prevVercel = process.env.VERCEL;
  try {
    delete process.env.TRUST_CLOUDFLARE_IP;
    process.env.VERCEL = "1";
    const h = new Headers({
      "cf-connecting-ip": "198.51.100.99",
      "x-vercel-forwarded-for": "203.0.113.10",
    });
    assert.equal(extractClientIp(h), "203.0.113.10");

    process.env.TRUST_CLOUDFLARE_IP = "1";
    assert.equal(extractClientIp(h), "198.51.100.99");
  } finally {
    if (prevTrust === undefined) delete process.env.TRUST_CLOUDFLARE_IP;
    else process.env.TRUST_CLOUDFLARE_IP = prevTrust;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});

test("parsePublicAddressList blocks UPPERCASE and Title-Case BIP-39 seed phrases", () => {
  const upper =
    "ABANDON ABILITY ABLE ABOUT ABOVE ABSENT ABSORB ABSTRACT ABSURD ABUSE ACCESS ACCIDENT";
  const title =
    "Abandon Ability Able About Above Absent Absorb Abstract Absurd Abuse Access Accident";
  assert.equal(parsePublicAddressList(upper).seedWarning, true);
  assert.equal(parsePublicAddressList(title).seedWarning, true);
});

test("BYOK Solana RPC validator blocks DNS-rebinding/private hosts and arbitrary origins", () => {
  assert.equal(isSafePublicHttpsRpcUrl("https://127.0.0.1.nip.io/rpc"), false);
  assert.equal(isSafePublicHttpsRpcUrl("https://evil.example.com/rpc"), true);
  // Server-side Solana archive RPC requires allowlisted RPC provider suffix
  assert.equal(resolveArchiveSolanaRpc("https://127.0.0.1.nip.io/rpc", null, false), null);
  assert.equal(resolveArchiveSolanaRpc("https://evil.example.com/rpc", null, false), null);
  assert.equal(
    resolveArchiveSolanaRpc("https://mainnet.helius-rpc.com/?api-key=test", null, false),
    "https://mainnet.helius-rpc.com/?api-key=test",
  );
});

test("recovery headline ignores dust locks, skips summary Safes, and wires internalAction CTAs", () => {
  const evm: EvmAddressScan = {
    address: "0x020ca66c30bec2c4fe3861a94e4db4a498a35872",
    chainsScanned: 26,
    chainsWithBalance: 2,
    totalUsd: 21163.35,
    holdings: [],
    protocols: [
      {
        id: "eth:baseline",
        chainKey: "eth",
        chainName: "Ethereum",
        name: "Baseline",
        siteUrl: "https://baseline.markets",
        category: "Lending",
        usdValue: 21133,
      },
    ],
    protocolsUsd: 21133,
    hyperliquid: {
      perpAccountUsd: 0,
      perpWithdrawableUsd: 0,
      spotBalances: [],
      vaultsUsd: 0,
      stakedHype: 0.000001,
      stakedHypeUsd: 0.00008,
      hip3Dexs: [],
      totalUsd: 0.00008,
    },
    hiddenPositions: [
      {
        id: "safe-extra-eth",
        protocol: "Safe{Wallet} (Ethereum)",
        category: "smart_wallet",
        details: "170 additional Safe(s) on Ethereum not checked.",
        usdValue: 0,
        url: "https://app.safe.global",
        isSummary: true,
      },
    ],
    hiddenUsd: 0,
    stuckNonces: [],
    nftOffers: [],
    nftOffersUsd: 0,
    airdrops: [],
    airdropsClaimableUsd: 0,
    airdropsVestingUsd: 0,
    activityArchaeology: null,
    dataSource: "rabby",
    usedAlchemy: false,
    errors: [],
  };

  const sol: SolanaAddressScan = {
    address: "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg",
    solBalance: 0.04,
    solPriceUsd: 60,
    solUsdValue: 2.4,
    totalTokenAccounts: 1,
    emptyAtaCount: 1,
    burnableDustCount: 0,
    liquidTokenCount: 0,
    protectedNftCount: 0,
    reclaimableRentSol: 0.00203928,
    reclaimableRentUsd: 0.12,
    liquidTokensUsd: 0,
    jupLock: null,
    protocolPositions: [],
    protocolPositionsUsd: 0,
    nftOffers: [],
    nftOffersUsd: 0,
    airdrops: [],
    airdropsClaimableUsd: 0,
    airdropsVestingUsd: 0,
    activityArchaeology: null,
    totalRecoverableUsd: 0.12,
    accounts: [],
    errors: [],
  };

  const summary = buildSummary({
    totalAddresses: 2,
    deepHistoryEnabled: false,
    rpcMode: "free",
    evm: [evm],
    solana: [sol],
    starknet: [],
    bitcoin: [],
    sui: [],
    aptos: [],
    cosmos: [],
  });
  const report = buildDeterministicRecoveryReport(summary);
  assert.doesNotMatch(report.headline, /\$0\.00 found in staked/);
  assert.equal(
    report.priorityActions.some((a) => a.id.includes("safe-extra-eth")),
    false,
  );
  const rentAction = report.priorityActions.find((a) => a.id === "sol-rent-batch");
  assert.deepEqual(rentAction?.internalAction, {
    kind: "claim",
    eco: "solana",
    address: sol.address,
  });
});

test("routeTransactions allows mainnet USDT 2-step approve(0) + approve(exact) and blocks non-USDT", () => {
  const erc20 = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]);
  const usdt = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
  const usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
  const spender = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
  const user = "0x1111111111111111111111111111111111111111";

  const approve0 = encodeFunctionData({ abi: erc20, functionName: "approve", args: [spender, 0n] });
  const approveExact = encodeFunctionData({
    abi: erc20,
    functionName: "approve",
    args: [spender, 10_000_000n],
  });
  const deposit = {
    to: spender,
    data: "0xdeadbeef",
    value: "0",
    chainId: 1,
  };

  const usdtSteps = routeTransactions(
    {
      routeProvider: "relay",
      details: { currencyOut: { amountUsd: 9.95 } },
      steps: [
        { id: "approve", kind: "transaction", items: [{ data: { to: usdt, data: approve0, value: "0", chainId: 1 } }] },
        { id: "approve", kind: "transaction", items: [{ data: { to: usdt, data: approveExact, value: "0", chainId: 1 } }] },
        { id: "deposit", kind: "transaction", items: [{ data: deposit }] },
      ],
    },
    {
      user,
      recipient: user,
      originChainId: 1,
      destinationChainId: 8453,
      originCurrency: usdt,
      amount: "10000000",
    },
  );
  assert.equal(usdtSteps.length, 3);

  assert.throws(() =>
    routeTransactions(
      {
        routeProvider: "relay",
        details: { currencyOut: { amountUsd: 9.95 } },
        steps: [
          { id: "approve", kind: "transaction", items: [{ data: { to: usdc, data: approve0, value: "0", chainId: 1 } }] },
          { id: "approve", kind: "transaction", items: [{ data: { to: usdc, data: approveExact, value: "0", chainId: 1 } }] },
          { id: "deposit", kind: "transaction", items: [{ data: deposit }] },
        ],
      },
      {
        user,
        recipient: user,
        originChainId: 1,
        destinationChainId: 8453,
        originCurrency: usdc,
        amount: "10000000",
      },
    ),
  );
});

test("Starknet felt252 range filter excludes out-of-range 64-hex Sui/Aptos addresses", () => {
  const maxValid = `0x${(STARKNET_FIELD_PRIME - 1n).toString(16).padStart(64, "0")}`;
  const atPrime = `0x${STARKNET_FIELD_PRIME.toString(16).padStart(64, "0")}`;
  const highSui = "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
  assert.equal(isValidStarknetFelt(maxValid), true);
  assert.equal(isValidStarknetFelt(atPrime), false);
  assert.equal(isValidStarknetFelt(highSui), false);
  assert.equal(isValidStarknetFelt252(maxValid), true);
  assert.equal(isValidStarknetFelt252(atPrime), false);
  assert.equal(isValidStarknetFelt252(highSui), false);
});

test("empty scan with provider errors produces incomplete verdict instead of clean", () => {
  const emptyPartialEvm: EvmAddressScan = {
    address: "0x1111111111111111111111111111111111111111",
    chainsScanned: 0,
    chainsWithBalance: 0,
    totalUsd: 0,
    holdings: [],
    protocols: [],
    protocolsUsd: 0,
    hyperliquid: null,
    hiddenPositions: [],
    hiddenUsd: 0,
    stuckNonces: [],
    nftOffers: [],
    nftOffersUsd: 0,
    airdrops: [],
    airdropsClaimableUsd: 0,
    airdropsVestingUsd: 0,
    activityArchaeology: null,
    dataSource: "rpc",
    usedAlchemy: false,
    errors: ["Base: RPC connection unavailable"],
  };
  const summary = buildSummary({
    totalAddresses: 1,
    deepHistoryEnabled: false,
    rpcMode: "free",
    evm: [emptyPartialEvm],
    solana: [],
    starknet: [],
    bitcoin: [],
    sui: [],
    aptos: [],
    cosmos: [],
  });
  const report = buildDeterministicRecoveryReport(summary);
  assert.equal(report.verdict, "incomplete");
});

test("Deep Pass 24h recovery, renewal policy, SOL quote grace cache, and paid result cache work", async () => {
  assert.equal(PRO_PLAN.maxPaymentAgeSec, 86_400);
  assert.equal(canRenewOrPurchasePass(null), true);
  assert.equal(canRenewOrPurchasePass({ creditsRemaining: 0 }), true);
  assert.equal(canRenewOrPurchasePass({ creditsRemaining: 12 }), false);

  await recordIssuedSolQuote(0.0365);
  assert.equal(await isWithinRecentSolQuotes(0.0365, 0.041), true);
  assert.equal(await isWithinRecentSolQuotes(0.01, 0.041), false);

  await storePaidScanResult("pass_test_1", "evm", "0xAbCdEf0123456789012345678901234567890123", {
    totalUsd: 123.45,
  });
  const cached = await getPaidScanResult<{ totalUsd: number }>(
    "pass_test_1",
    "evm",
    "0xabcdef0123456789012345678901234567890123",
  );
  assert.deepEqual(cached, { totalUsd: 123.45 });
});

test("Blast RPC uses live public endpoint and avoids dead rpc.blast.io / blast-mainnet Alchemy host", () => {
  const urls = getEvmRpcUrls(81457, "demo-alchemy-key-123456");
  assert.equal(urls.length > 0, true);
  assert.equal(urls[0], "https://blast.api.pocket.network");
  assert.equal(urls.some((u) => /rpc\.blast\.io|blast-mainnet\.g\.alchemy\.com/.test(u)), false);
});

test("Sui GraphQL balance query omits coinMetadata to stay under Sui 21-query backing-store limit", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const suiSrc = readFileSync(resolve(process.cwd(), "src/lib/scanners/sui.ts"), "utf8");
  assert.equal(suiSrc.includes("coinMetadata {"), false);
});

import test from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, parseAbi } from "viem";
import { extractClientIp } from "../src/lib/rate-limit";
import { parsePublicAddressList } from "../src/lib/address";
import { isSafePublicHttpsRpcUrl, resolveArchiveSolanaRpc } from "../src/config/chains";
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

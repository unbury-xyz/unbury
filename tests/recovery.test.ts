import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { scanBitcoinAddress } from "../src/lib/scanners/bitcoin";
import { scanAptosAddress } from "../src/lib/scanners/aptos";
import { scanSuiAddress } from "../src/lib/scanners/sui";
import { runEvmActivityArchaeology } from "../src/lib/scanners/archaeology";
import { assembleUnifiedSummary } from "../src/lib/scan-core";
import { buildDeterministicRecoveryReport } from "../src/lib/ai-detective";
import type { EvmAddressScan } from "../src/lib/types";
import { buildSummary } from "../src/lib/summary";
import { EVM_CHAINS } from "../src/config/chains";
import { scanSingleEvmChainFallback, scanViaRabbyApi } from "../src/lib/scanners/evm";
import { emptyRentSol } from "../src/lib/scanners/solana";
import { mergeSummaries } from "../src/lib/recovery";
import { completedWallets, estimateScanCost } from "../src/lib/scan-core";
import { retryJob, type ScanJob } from "../src/lib/scan-session";
import { snapshot, diff, calendar, unlocks } from "../src/lib/history";
import { runAiOnChainDetective } from "../src/lib/ai-detective";
import { parsePublicAddressList } from "../src/lib/address";
import type { SolanaTokenAccountItem } from "../src/lib/types";

const original = global.fetch;
afterEach(() => {
  global.fetch = original;
});
const unavailable = () => new Response(null, { status: 503 });
const who = "0x" + "1".repeat(40);
const target = "0x" + "2".repeat(40);
const opts = {
  totalAddresses: 1,
  deepHistoryEnabled: false,
  rpcMode: "free" as const,
  solana: [],
  bitcoin: [],
  starknet: [],
  sui: [],
  aptos: [],
  cosmos: [],
};

test("BTC failover checks totals and separates protected outputs", async () => {
  global.fetch = async (u) => {
    const url = String(u);
    if (url.includes("blockstream.info") && url.endsWith("/utxo"))
      return Response.json([{ value: 500 }, { value: 6300 }]);
    if (url.endsWith("/address/demo"))
      return Response.json({ chain_stats: { funded_txo_sum: 7000, spent_txo_sum: 200 } });
    return unavailable();
  };
  const b = await scanBitcoinAddress("demo");
  assert.equal(b.totalSats, 6800);
  assert.equal(b.spendableSats, 6300);
  assert.equal(b.protectedOrdinalsSats, 500);
  assert.deepEqual(b.errors, []);
});
test("provider failures are different from empty accounts", async () => {
  global.fetch = async (_, init) =>
    init?.body?.toString().includes("query")
      ? Response.json({ data: null, errors: [{ message: "unavailable" }] })
      : unavailable();
  for (const r of await Promise.all([
    scanBitcoinAddress("demo"),
    scanAptosAddress(who),
    scanSuiAddress(who),
  ]))
    assert.ok(r.errors.length > 0);
});
test("available margin is not account equity or vault value", async () => {
  global.fetch = async () => unavailable();
  const evm = [
    {
      address: who,
      totalUsd: 150,
      protocols: [],
      holdings: [],
      hyperliquid: {
        perpAccountUsd: 100,
        perpWithdrawableUsd: 8,
        totalUsd: 150,
        vaultsUsd: 50,
        stakedHypeUsd: 0,
      },
    } as unknown as EvmAddressScan,
  ];
  const s = await assembleUnifiedSummary({ ...opts, evm });
  assert.equal(s.withdrawableNowUsd, 8);
  assert.match(buildDeterministicRecoveryReport(s).headline, /\$8\.00/);
});
for (const count of [1001, 1500, 2500])
  test("EVM cursor " + count, async () => {
    global.fetch = async (u, init) => {
      if (!String(u).includes("eth-mainnet.g.alchemy.com")) return unavailable();
      const {
        method,
        params: [p],
      } = JSON.parse(String(init?.body));
      if (method === "eth_getCode") return Response.json({ result: "0x60016000" });
      if (method !== "alchemy_getAssetTransfers") return Response.json({ result: "0x" });
      const offset = Number(p.pageKey || 0),
        length = p.fromAddress ? Math.min(count - offset, 1000) : 0;
      const transfers = Array.from({ length }, (_, i) => ({
        uniqueId: String(p.order === "desc" ? count - i - 1 : offset + i),
        from: who,
        to: target,
        value: 1,
        asset: "TEST",
      }));
      return Response.json({
        result: {
          transfers,
          pageKey: length + offset < count && length ? String(length + offset) : undefined,
        },
      });
    };
    const r = await runEvmActivityArchaeology(who, "mock");
    assert.equal(r.totalTransfersScanned, count);
    assert.equal(r.contractHits[0].netOutflow, count);
  });

function row(address: string, amount = 1) {
  return {
    address,
    totalUsd: amount,
    hiddenUsd: amount,
    protocols: [],
    holdings: [],
    errors: [],
    hiddenPositions: [
      {
        id: "drop",
        protocol: "Test",
        usdValue: amount,
        details: "Fixture",
        claimAction: { buttonLabel: "Test" },
      },
    ],
  } as unknown as EvmAddressScan;
}
const job: ScanJob = {
  id: "test",
  created: 1,
  inputs: [who, target],
  remaining: [],
  deep: false,
  results: [],
};

test("Global rankings and totals span all seven waves and all 50 wallets", () => {
  const rows = Array.from({ length: 50 }, (_, i) =>
    row("0x" + i.toString(16).padStart(40, "0"), i < 48 ? 1 : 100),
  );
  const waves = Array.from({ length: 7 }, (_, i) => rows.slice(i * 8, i * 8 + 8)).map((evm) =>
    buildSummary({ ...opts, totalAddresses: evm.length, evm }),
  );
  const s = mergeSummaries(waves);
  assert.equal(s.totalAddresses, 50);
  assert.equal(s.claimableUsd, 248);
  assert.equal(s.recoveryReport?.priorityActions[0].usdValue, 100);
  assert.match(s.recoveryReport!.headline, /\$248\.00/);
});
test("Failed wallets alone are retried. All archive sources down means no billable wallets", async () => {
  global.fetch = async () => unavailable();
  const archive = await runEvmActivityArchaeology(who, "mock");
  assert.equal(archive.enabled, false);
  const a = row(who),
    b = row(target, 4);
  a.activityArchaeology = archive;
  const s = buildSummary({ ...opts, totalAddresses: 2, evm: [a, b] });
  assert.deepEqual(completedWallets(s), []);
  const retry = retryJob(job, s);
  assert.deepEqual(retry.remaining, [who]);
  assert.equal(retry.results[0].totalFoundUsd, 4);
  const merged = mergeSummaries([...retry.results, buildSummary({ ...opts, evm: [row(who, 2)] })]);
  assert.equal(merged.totalAddresses, 2);
  assert.equal(merged.totalFoundUsd, 6);
});
test("DeFi preserves partial locks, separate timed tranches, and exact raw balances", async () => {
  const future = Math.floor(Date.now() / 1000) + 604800;
  global.fetch = async (u) => {
    const url = String(u);
    if (url.includes("complex_protocol"))
      return Response.json([
        {
          chain: "eth",
          id: "staking",
          portfolio_item_list: [
            { stats: { net_usd_value: 20 }, detail: { unlock_at: future + 600 } },
            { stats: { net_usd_value: 10 }, detail: { unlock_at: future } },
            {
              stats: { net_usd_value: 70 },
              withdraw_actions: [{ type: "withdraw", contract_id: target, func: "withdraw()" }],
            },
          ],
        },
      ]);
    if (url.includes("token_list"))
      return Response.json([
        {
          id: "eth",
          symbol: "ETH",
          amount: 1,
          price: 1000,
          raw_amount: 1e18,
          raw_amount_hex_str: "0xde0b6b3a7640001",
        },
      ]);
    return Response.json({ chain_list: [{ id: "eth", community_id: 1, usd_value: 1100 }] });
  };
  const result = await scanViaRabbyApi(who);
  assert.equal(result.holdings[0].rawBalance, "1000000000000000001");
  const evm = [{ ...row(who, 0), protocols: result.protocols, protocolsUsd: 100, totalUsd: 100 }];
  const s = buildSummary({ ...opts, evm });
  assert.equal(s.lockedUsd, 30);
  assert.equal(s.withdrawableNowUsd, 70);
  assert.deepEqual(
    unlocks(s).map((e) => Date.parse(e.date) / 1000),
    [future, future + 600],
  );
});
test("Empty rent excludes non-empty dust, frozen, and unpriced accounts", () => {
  const accounts = ["empty_ata", "dust_burnable", "unpriced_token", "nft_protected", "empty_ata"].map(
    (category, i) => ({ category, rawAmount: i ? "1" : "0", rentSol: 0.00203928 }),
  ) as SolanaTokenAccountItem[];
  assert.equal(emptyRentSol(accounts), 0.00203928);
});
test("Known BTC balance stays under review when UTXOs cannot be checked", async () => {
  global.fetch = async (u) =>
    String(u).endsWith("/address/test")
      ? Response.json({ chain_stats: { funded_txo_sum: 100000000, spent_txo_sum: 0 } })
      : unavailable();
  const btc = await scanBitcoinAddress("test");
  const s = buildSummary({ ...opts, evm: [], bitcoin: [btc] });
  assert.equal(s.reviewUsd, btc.btcPriceUsd);
  assert.equal(s.withdrawableNowUsd, 0);
});
test("History compares only matching complete scans and exports escaped events", () => {
  const s = buildSummary({ ...opts, totalAddresses: 2, evm: [row(who), row(target, 4)] });
  s.recoveryReport = buildDeterministicRecoveryReport(s);
  const now = snapshot({ ...job, inputs: [target, who] }, s)!;
  const before = {
    ...now,
    id: "old",
    date: "2025-01-01T00:00:00Z",
    claims: now.claims.slice(0, 1),
    total: 3,
  };
  assert.equal(diff(now, [before])?.newClaims, 1);
  assert.equal(diff(now, [before])?.total, 2);
  assert.equal(diff(now, [{ ...before, deep: true }]), null);
  assert.equal(diff({ ...now, partial: true }, [before]), null);
  assert.equal(snapshot({ ...job, remaining: [who] }, s), null);
  assert.doesNotMatch(
    calendar([{ date: now.date, label: "Stake\r\nBEGIN:VALARM", address: who }]),
    /\r\nBEGIN:VALARM/,
  );
  const addr = "0x" + "b".repeat(64);
  assert.equal(parsePublicAddressList(`sui:${addr} ${addr} apt:${addr}`).addresses.length, 1);
});
test("AI may prioritize observed evidence only and cannot change balances, instructions or links", async () => {
  const w = row(who, 10);
  w.activityArchaeology = {
    enabled: true,
    chainsAudited: ["Test"],
    totalTransfersScanned: 1,
    earliestDate: null,
    contractHits: [
      {
        contractAddress: target,
        chainName: "Test",
        contractName: "Test",
        asset: "ETH",
        netOutflow: 4,
        hasLiveBalance: true,
        explorerUrl: "https://etherscan.io",
      },
    ],
  } as EvmAddressScan["activityArchaeology"];
  const s = buildSummary({ ...opts, deepHistoryEnabled: true, evm: [w] });
  global.fetch = async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              checks: [
                { id: 0, reason: "live_balance" },
                { id: 10, reason: "unverified" },
              ],
              headline: "$9999",
              extraActions: [{ guidance: "bad.link" }],
            }),
          },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 50 },
    });
  const result = await runAiOnChainDetective(s, { userAiKey: "mock" });
  assert.equal(result.mode, "deepseek_ai");
  assert.doesNotMatch(JSON.stringify(result), /9999|bad\.link/);
  assert.equal(result.contractVerdicts.length, 1);
  assert.equal(estimateScanCost(10, result.tokens, [0.1, 2, 4]), 1.0004);
  assert.equal(estimateScanCost(10, result.tokens, [NaN, 2, 4]), null);
});

test("A failed EVM token index keeps independently retrieved protocol positions", async () => {
  global.fetch = async (u) =>
    String(u).includes("complex_protocol")
      ? Response.json([
          {
            id: "vault",
            chain: "eth",
            portfolio_item_list: [{ name: "Vesting", stats: { net_usd_value: 52 } }],
          },
        ])
      : new Response(null, { status: 403 });
  const data = await scanViaRabbyApi(target);
  assert.equal(data.ok, false);
  assert.equal(data.protocols[0].lockedUsd, 52);
});

test("RPC failures distinguish HTTP status, incomplete replies and invalid payloads", async () => {
  const chain = EVM_CHAINS[0];
  global.fetch = async () => new Response(null, { status: 403 });
  assert.match((await scanSingleEvmChainFallback(chain, who, {})).error!, /HTTP 403/);
  global.fetch = async () => Response.json([{ id: 0, result: "0x0" }]);
  assert.match((await scanSingleEvmChainFallback(chain, who, {})).error!, /partial RPC/);
  global.fetch = async () => new Response("<html>");
  assert.match((await scanSingleEvmChainFallback(chain, who, {})).error!, /Invalid RPC/);
});

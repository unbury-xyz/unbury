import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { zeroAddress } from "viem";
import { checkDeposit, prepareDeposit, sendDeposit } from "../src/lib/cash-out";
import { compareRoutes, routeTransactions } from "../src/lib/wallets/routes";
import {
  executeEvmDefiWithdraw,
  executeEvmRelaySweep,
  type EIP1193Provider,
} from "../src/lib/wallets/evm-connector";
import type { EvmTokenHolding } from "../src/lib/types";

const from = "0x" + "1".repeat(40),
  recipient = "0x" + "2".repeat(40),
  router = "0x" + "3".repeat(40);
const deposit = { from, recipient, amount: "2.01", minimum: "2.01", chainId: 42161, symbol: "USDC" };
const original = global.fetch;
afterEach(() => {
  global.fetch = original;
});
function mockWallet() {
  const sent: unknown[] = [];
  const answers: Record<string, unknown> = {
    eth_chainId: "0xa4b1",
    eth_accounts: [from],
    eth_getBalance: "0x10000000000000000",
    eth_estimateGas: "0x5208",
    eth_gasPrice: "0x3b9aca00",
    wallet_switchEthereumChain: null,
  };
  const wallet: EIP1193Provider = {
    request: async ({ method, params }) => {
      if (method === "eth_sendTransaction") {
        sent.push(params);
        return "test-hash";
      }
      if (method === "eth_call") {
        const tx = params?.[0] as { data: string };
        return "0x" + (tx.data.startsWith("0x70a08231") ? "ffffffff" : "1").padStart(64, "0");
      }
      if (method in answers) return answers[method];
      throw new Error("Unexpected request: " + method);
    },
  };
  return { sent, wallet, answers };
}
test("Deposit minimum uses exact units on different token networks", () => {
  assert.equal(prepareDeposit(deposit).amount, 2010000n);
  assert.equal(prepareDeposit({ ...deposit, chainId: 56 }).amount, 2010000000000000000n);
  for (const change of [
    { amount: "2.009999" },
    { amount: "2.0100001" },
    { amount: "1e9" },
    { minimum: "0" },
    { minimum: "" },
    { recipient: zeroAddress },
    { recipient: from },
    { recipient: prepareDeposit(deposit).tx.to },
    { symbol: "USDC.e" },
    { chainId: 9 },
  ])
    assert.throws(() => prepareDeposit({ ...deposit, ...change }));
});
test("Preview is read-only and changed sender, chain, gas, stale or edited transfer cannot submit", async () => {
  const { wallet, answers, sent } = mockWallet();
  const preview = await checkDeposit(wallet, deposit);
  assert.equal(preview.gas, 21000000000000n);
  assert.equal(preview.tx.value, "0x0");
  assert.equal(preview.tx.data.slice(34, 74), recipient.slice(2));
  for (const change of [
    { eth_accounts: [recipient] },
    { eth_chainId: "0x1" },
    { eth_getBalance: "0x1" },
    { eth_gasPrice: "0x100000000" },
  ]) {
    const initial = { ...answers };
    Object.assign(answers, change);
    await assert.rejects(sendDeposit(wallet, deposit, preview));
    Object.assign(answers, initial);
  }
  await assert.rejects(sendDeposit(wallet, { ...deposit, recipient: router }, preview));
  await assert.rejects(sendDeposit(wallet, deposit, { ...preview, created: 0 }));
  assert.equal(sent.length, 0);
  assert.equal(await sendDeposit(wallet, deposit, preview), "test-hash");
  assert.equal(sent.length, 1);
});
const input = {
  user: from,
  recipient,
  originChainId: 42161,
  destinationChainId: 8453,
  originCurrency: zeroAddress,
  amount: "1000000000000000",
};
function quote(name: string, out: number, gas: number, value = input.amount) {
  return {
    routeProvider: name,
    steps: [
      {
        id: "deposit",
        kind: "transaction",
        items: [{ data: { from, chainId: 42161, to: router, data: "0x1234", value } }],
      },
    ],
    details: { currencyOut: { amountUsd: out } },
    fees: { app: { amountUsd: 0.15 }, gas: { amountUsd: gas } },
  };
}
test("Net ranking counts included app fees once, excludes negative routes and rejects wrong chain/value", async () => {
  const { wallet, sent } = mockWallet();
  const options: Record<string, ReturnType<typeof quote>> = {
    "relay-only": quote("relay", 1.7, 0.3),
    lifi: quote("lifi", 1.6, 0.1),
    "gas.zip": quote("gas.zip", 0.1, 0.2),
  };
  global.fetch = async (_, init) => Response.json(options[JSON.parse(String(init?.body)).provider]);
  const routes = await compareRoutes(wallet, input, 1500);
  assert.deepEqual(
    routes.map((r) => r.name),
    ["lifi", "relay"],
  );
  assert.equal(routes[0].netUsd, 1.5);
  assert.equal(sent.length, 0);
  assert.throws(() => routeTransactions(quote("bad", 2, 1, "300"), input));
  assert.throws(() => routeTransactions(options.lifi, { ...input, originChainId: 56 }));
  const extra = quote("bad", 2, 1);
  extra.steps.push(extra.steps[0]);
  assert.throws(() => routeTransactions(extra, input));
});
test("Cancellation and uneconomic native sends never reach wallet signing", async () => {
  const { wallet, sent } = mockWallet();
  const holding = {
    chainId: 42161,
    chainName: "Arbitrum",
    symbol: "ETH",
    rawBalance: input.amount,
    isNative: true,
    priceUsd: 1500,
    decimals: 18,
  } as EvmTokenHolding;
  const args = {
    provider: wallet,
    userAddress: from,
    destinationAddress: recipient,
    destinationChainId: 42161,
    holding,
    nativeUsd: 1500,
    review: () => false,
  };
  await assert.rejects(executeEvmRelaySweep(args), /Cancelled/);
  await assert.rejects(
    executeEvmRelaySweep({ ...args, holding: { ...holding, rawBalance: "241000000000000" } }),
    /uneconomic/,
  );
  assert.equal(sent.length, 0);
});

test("DeFi payout below gas never opens the signing prompt", async () => {
  const { wallet, sent } = mockWallet();
  await assert.rejects(
    executeEvmDefiWithdraw({
      provider: wallet,
      userAddress: from,
      action: {
        chainId: 42161,
        chainName: "Arbitrum",
        contractAddress: router,
        func: "withdraw()",
        params: [],
        label: "Test",
      },
      grossUsd: 0.01,
      nativeUsd: 1500,
    }),
    /fees exceed/,
  );
  assert.equal(sent.length, 0);
});

test("Route approvals are bound to the exact input, token and source network", () => {
  const q = quote("example", 2, 0.1, "0");
  const token = "0x" + "4".repeat(40);
  const approve = {
    id: "approve",
    kind: "transaction",
    items: [
      {
        data: {
          from,
          chainId: 42161,
          to: token,
          data:
            "0x095ea7b3" +
            router.slice(2).padStart(64, "0") +
            BigInt(input.amount).toString(16).padStart(64, "0"),
          value: "0",
        },
      },
    ],
  };
  q.steps.unshift(approve);
  assert.equal(routeTransactions(q, { ...input, originCurrency: token }).length, 2);
  assert.throws(() => routeTransactions(q, { ...input, originCurrency: token, amount: "1" }));
  assert.throws(() => routeTransactions(q, { ...input, originCurrency: from }));
});

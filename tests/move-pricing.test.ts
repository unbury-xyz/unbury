// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Unbury contributors

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { scanAptosAddress } from "../src/lib/scanners/aptos";
import { scanSuiAddress } from "../src/lib/scanners/sui";
import { priceMoveBalances } from "../src/lib/scanners/move-pricing";

const original = global.fetch;
afterEach(() => { global.fetch = original; });
const owner = "0x" + "1".repeat(64);
const unavailable = () => new Response(null, { status: 503 });
const suiUsdc = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";

test("Sui queries MoveObject contents directly, reads later pages and ignores ticker lookalikes", async () => {
  let first = "";
  const coin = (repr: string, totalBalance: string) => ({ coinType: { repr }, totalBalance });
  global.fetch = async (u, init) => {
    if (String(u).includes("coins.llama.fi")) return Response.json({ coins: {} });
    if (!String(u).includes("graphql.mainnet.sui.io")) return unavailable();
    const { query, variables } = JSON.parse(String(init?.body));
    if (variables.cursor === "page-2") return Response.json({ data: { address: {
      balances: { nodes: [coin(suiUsdc, "1000000")], pageInfo: { hasNextPage: false } },
    } } });
    first = query;
    return Response.json({ data: { address: {
      balances: {
        nodes: [
          coin("0x0002::sui::SUI", "1000000000"),
          coin("0x3::usdc::USDC", "100000000000"),
          coin("0x2::sui::sui", "100000000000"),
          coin("0x3::other::WETH", "200000000000"),
          coin("0x3::coin::RANDOM", "1"),
        ],
        pageInfo: { hasNextPage: true, endCursor: "page-2" },
      },
      allObjects: { nodes: [{ contents: { type: { repr: "0x34::farm::Position" } } }] },
      objects: { nodes: [], pageInfo: { hasNextPage: true } },
      kiosks: { nodes: [] },
    } } });
  };
  const result = await scanSuiAddress(owner);
  assert.doesNotMatch(first, /asMoveObject/);
  assert.deepEqual(result.protocolObjects, [{ type: "farm::Position", count: 1 }]);
  assert.equal(result.suiBalance, 1);
  assert.equal(result.tokens.find(t => t.coinType === suiUsdc)?.usdValue, 1);
  assert.equal(result.tokens.filter(t => t.usdValue === 0).length, 4);
  assert.equal(result.tokens.find(t => t.symbol === "RANDOM")?.rawBalance, "1");
  assert.match(result.errors.join(), /stake list truncated/);
});

test("Sui retains the successful page if the next page or pricing fails", async () => {
  global.fetch = async (u, init) => {
    if (String(u).includes("graphql.mainnet.sui.io") && !JSON.parse(String(init?.body)).variables.cursor) {
      return Response.json({ data: { address: {
        balances: {
          nodes: [{ coinType: { repr: "0x12::module::USDT" }, totalBalance: "12345678901234567890" }],
          pageInfo: { hasNextPage: true, endCursor: "cursor" },
        },
      } } });
    }
    return unavailable();
  };
  const result = await scanSuiAddress(owner);
  assert.equal(result.tokens.length, 1);
  assert.equal(result.tokens[0].rawBalance, "12345678901234567890");
  assert.equal(result.totalUsd, 0);
  assert.match(result.errors.join(), /pages incomplete/);
  assert.match(result.errors.join(), /quotes unavailable/);
});

test("Move quotes require matching chain, issuer, case, precision and confidence", async () => {
  const rows = [
    { coinType: "0x00AB::token::USDC", rawBalance: "7000000" },
    { coinType: "0xab::token::usdc", rawBalance: "7000000" },
    { coinType: "0xbb::token::USDC", rawBalance: "8000000" },
    { coinType: "0xcc::token::USDC", rawBalance: "9000000" },
    { coinType: "0xdd::token::USDC", rawBalance: "9000000", decimals: 8 },
  ];
  const quote = { decimals: 6, price: 0.5, confidence: 0.95 };
  global.fetch = async () => Response.json({ coins: {
    "aptos:0x00AB::token::USDC": quote,
    "sui:0xbb::token::USDC": quote,
    "aptos:0xcc::token::USDC": { ...quote, confidence: 0.1 },
    "aptos:0xdd::token::USDC": quote,
  } });
  const issues: string[] = [];
  const priced = await priceMoveBalances("aptos", rows, {}, issues);
  assert.equal(priced[0].coinType, "0xab::token::USDC");
  assert.deepEqual(priced.map(t => t.usdValue), [3.5, 0, 0, 0, 0]);
  assert.match(issues.join(), /metadata conflicts/);
});

test("Aptos unified stores reconcile with CoinStore APT and preserve unpriced foreign assets", async () => {
  global.fetch = async (u) => {
    const url = String(u);
    if (url.includes("coins.llama.fi")) return Response.json({ coins: {} });
    if (url.endsWith("/resources")) return Response.json([
      { type: "0x001::coin::CoinStore<0x0001::aptos_coin::AptosCoin>", data: { coin: { value: "100000000" } } },
      { type: "0x1::coin::CoinStore<0x2::fake::ETH>", data: { coin: { value: "999999999999" } } },
    ]);
    const store = (storage_id: string, asset_type: string, amount: string) => ({
      owner_address: owner, storage_id, asset_type, amount, metadata: { symbol: "USDC", decimals: 8 },
    });
    if (url.endsWith("/graphql")) return Response.json({ data: {
      current_fungible_asset_balances: [
        store("one", "0x000a", "100000000"),
        store("two", "0x123", "100000000"),
        store("three", "0x123", "50000000"),
      ],
    } });
    return unavailable();
  };
  const result = await scanAptosAddress(owner);
  assert.deepEqual(result.errors, []);
  assert.equal(result.aptBalance, 1);
  assert.equal(result.tokens.filter(t => t.symbol === "APT").length, 1);
  assert.equal(result.tokens.find(t => t.coinType === "0x123")?.balance, 1.5);
  assert.equal(result.tokens.filter(t => t.usdValue === 0).length, 2);
  assert.equal(result.totalUsd, result.tokens.find(t => t.symbol === "APT")?.usdValue);
});

test("Aptos retains CoinStore balances when the FA index and later resource pages are unavailable", async () => {
  global.fetch = async (u) => String(u).endsWith("/resources")
    ? Response.json([
      { type: "0x1::coin::CoinStore<0x1::aptos_coin::AptosCoin>", data: { coin: { value: "300000000" } } },
      { type: "0x1::coin::CoinStore<0x1::m::USDT>", data: { coin: { value: "bad" } } },
    ], { headers: { "x-aptos-cursor": "next" } })
    : unavailable();
  const result = await scanAptosAddress(owner);
  assert.equal(result.aptBalance, 3);
  assert.match(result.errors.join(), /resource list unavailable/);
  assert.match(result.errors.join(), /CoinStore balance unavailable/);
  assert.match(result.errors.join(), /index unavailable/);
});

test("Sui RPC retains valid balances when its stake list contains malformed data", async () => {
  global.fetch = async (u, init) => {
    if (!String(u).includes("mainnet.suiet.app")) return unavailable();
    const { method } = JSON.parse(String(init?.body));
    return Response.json({
      result: method === "suix_getAllBalances"
        ? [{ coinType: "0x2::sui::SUI", totalBalance: "5000000000" }]
        : [{ stakes: [{ principal: "invalid" }, { principal: "1000000000" }] }],
    });
  };
  const result = await scanSuiAddress(owner);
  assert.equal(result.suiBalance, 5);
  assert.equal(result.stakedSui, 1);
  assert.match(result.errors.join(), /stake data incomplete/);
});

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Unbury contributors

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { scanEvmNftLiveOffers, scanSolanaNftLiveOffers } from "../src/lib/scanners/nft-offers";

const original = global.fetch;
afterEach(() => {
  global.fetch = original;
});

const sol = 1_000_000_000;
const pool = {
  poolKey: "pool1",
  poolType: "buy_sided",
  spotPrice: sol,
  buysidePaymentAmount: sol,
  lpFeeBp: 0,
  expiry: 0,
  curveDelta: 0,
};

function mockMagicEden(collection: string, mintIds: string[], pools: unknown[]) {
  global.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/tokens"))
      return Response.json(mintIds.map((mintAddress) => ({ mintAddress, collection, sellerFeeBasisPoints: 500 })));
    if (url.pathname.endsWith("/stats")) return Response.json({ floorPrice: sol });
    if (url.pathname.endsWith("/pools")) return Response.json({ results: pools });
    throw new Error("Unexpected request");
  };
}

test("Magic Eden allocates distinct mints to funded levels after fees", async () => {
  mockMagicEden("levels", ["a", "a", "b"], [
    { ...pool, poolKey: "small", spotPrice: sol / 10 },
    pool,
    pool,
    { ...pool, poolKey: "expired", expiry: 1 },
    { ...pool, poolKey: "short", buysidePaymentAmount: sol - 1 },
  ]);
  const issues: string[] = [];
  const [bid] = await scanSolanaNftLiveOffers("wallet1", 100, issues);
  assert.deepEqual(issues, []);
  assert.equal(bid.ownedCount, 2);
  assert.equal(bid.sellableCount, 2);
  assert.equal(bid.unitOfferNative, 0.539);
  assert.ok(Math.abs(bid.totalUsd - 107.8) < 1e-9);
});

test("Magic Eden respects decreasing prices, LP fees, and remaining liquidity", async () => {
  mockMagicEden("curve", ["a", "b", "c", "d"], [
    { ...pool, curveType: "linear", curveDelta: sol / 4, buysidePaymentAmount: 2 * sol, lpFeeBp: 2000 },
    { ...pool, poolKey: "flat", spotPrice: sol / 2, buysidePaymentAmount: sol / 2 },
  ]);
  const [bid] = await scanSolanaNftLiveOffers("wallet2", 100);
  // (1 + 0.75) × 0.78 + 0.5 × 0.98 SOL. The remaining 0.25 cannot fill another order.
  assert.equal(bid.sellableCount, 3);
  assert.equal(bid.totalUsd, 185.5);
});

test("Unknown pool curves contribute only one funded quote, never projected capacity", async () => {
  mockMagicEden("unknown", ["a", "b", "c"], [
    { ...pool, curveDelta: undefined, buysidePaymentAmount: 3 * sol },
    { ...pool, poolKey: "invalid", lpFeeBp: -100 },
    { ...pool, poolKey: "zero-net", lpFeeBp: 9800 },
  ]);
  const issues: string[] = [];
  const [bid] = await scanSolanaNftLiveOffers("wallet3", 100, issues);
  assert.equal(bid.sellableCount, 1);
  assert.equal(bid.totalUsd, 98);
  assert.match(issues.join(" "), /depth unavailable/);
});

test("Magic Eden exponential levels include the pool's share of creator royalties", async () => {
  mockMagicEden("exponential", ["a", "b"], [
    {
      ...pool, curveType: "exponential", curveDelta: 2500, buysidePaymentAmount: 2 * sol,
      buysideCreatorRoyaltyBp: 5000,
    },
  ]);
  const [bid] = await scanSolanaNftLiveOffers("wallet8", 100);
  // (1 + 0.8) × (100% − 2% − half of the 5% creator royalty)
  assert.equal(bid.sellableCount, 2);
  assert.ok(Math.abs(bid.totalUsd - 171.9) < 1e-9);
});

test("Magic Eden keeps known holdings but reports a failed second inventory page", async () => {
  mockMagicEden("pages", Array(100).fill("a"), [pool]);
  const firstPage = global.fetch;
  global.fetch = async (url) => String(url).includes("offset=100")
    ? new Response(null, { status: 503 })
    : firstPage(url);
  const issues: string[] = [];
  const [bid] = await scanSolanaNftLiveOffers("wallet9", 100, issues);
  assert.equal(bid.ownedCount, 1);
  assert.match(issues.join(" "), /list incomplete/);
});

test("A failed Magic Eden pool request is reported and can be retried immediately", async () => {
  mockMagicEden("retry", ["a"], [pool]);
  const success = global.fetch;
  global.fetch = async (url) => String(url).includes("/pools?")
    ? new Response(null, { status: 503 })
    : success(url);
  const issues: string[] = [];
  assert.deepEqual(await scanSolanaNftLiveOffers("wallet4", 100, issues), []);
  assert.match(issues.join(" "), /pool list unavailable/);
  global.fetch = success;
  const [bid] = await scanSolanaNftLiveOffers("wallet4", 100);
  assert.equal(bid.totalUsd, 98);
});

const nft = "0x" + "8".repeat(40);
const weth = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
const one = 10n ** 18n;
const word = (n: bigint) => "0x" + n.toString(16).padStart(64, "0");
const item = (token: string, n: bigint, itemType: number) => ({
  itemType, token, identifierOrCriteria: "0", startAmount: String(n), endAmount: String(n),
});
const order = {
  status: "ACTIVE",
  order_hash: word(4n),
  protocol_address: "0x0000000000000068f116a894984e2db1123eb395",
  remaining_quantity: 2,
  price_per_item: { currency: "WETH", value: String(one), decimals: 18 },
  protocol_data: {
    parameters: {
      offerer: "0x" + "2".repeat(40),
      conduitKey: word(0n),
      orderType: 1,
      endTime: Math.floor(Date.now() / 1000) + 3600,
      offer: [item(weth, 3n * one, 1)],
      consideration: [item(nft, 3n, 4), item(weth, 3n * one / 50n, 1)],
    },
  },
};

function mockOpenSea(offers: unknown[], rpc: () => Response) {
  const collection = {
    id: nft, chain: "eth", logo_url: "https://example.org/nft.png",
    credit_score: 100, floor_price: 1,
    nft_list: [{ inner_id: "1" }, { inner_id: "01" }, { inner_id: "2" }],
  };
  global.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/collection_list"))
      return Response.json(url.searchParams.get("chain_id") === "eth" ? [collection, collection] : []);
    if (url.pathname.includes("/contract/")) return Response.json({ collection: "test" });
    if (url.pathname.includes("/offers/")) return Response.json({ offers });
    if (url.hostname === "ethereum-rpc.publicnode.com") return rpc();
    throw new Error("Unexpected request");
  };
}
const funded = () => Response.json([
  { id: 2, result: word(2n * one) }, { id: 1, result: word(2n * one) },
]);

test("OpenSea prices the original quantity once, checks only unfilled funding and deduplicates IDs", async () => {
  mockOpenSea([order], funded);
  const issues: string[] = [];
  const offers = await scanEvmNftLiveOffers("wallet5", { ethereum: 1000 }, "mock", issues);
  assert.deepEqual(issues, []);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].ownedCount, 2);
  assert.equal(offers[0].sellableCount, 2);
  assert.equal(offers[0].unitOfferNative, 0.98);
  assert.equal(offers[0].totalUsd, 1960);
  assert.equal(offers[0].buyerFundedVerified, true);
});

test("OpenSea rejects inconsistent prices, currencies, filters, quantities and collection bundles", async () => {
  const params = order.protocol_data.parameters;
  const withParams = (override: object) => ({
    ...order, protocol_data: { parameters: { ...params, ...override } },
  });
  mockOpenSea([
    { ...order, price_per_item: { ...order.price_per_item, value: String(3n * one) } },
    { ...order, price_per_item: { ...order.price_per_item, decimals: 6 } },
    { ...order, remaining_quantity: 4 },
    withParams({ offer: [item(nft, 3n * one, 1)], consideration: [item(nft, 3n, 4)] }),
    withParams({ consideration: [item(weth, 3n, 4)] }),
    withParams({ consideration: [{ ...item(nft, 3n, 4), identifierOrCriteria: "1" }] }),
    withParams({ consideration: [item(nft, 3n, 4), item(nft, 3n, 4)] }),
    withParams({ offer: [{ ...item(weth, 3n * one, 1), endAmount: String(one) }] }),
  ], funded);
  assert.deepEqual(await scanEvmNftLiveOffers("wallet6", { ethereum: 1000 }, "mock"), []);
});

test("OpenSea funding checks fail closed on network errors and incomplete RPC batches", async () => {
  const responses = [
    () => new Response(null, { status: 503 }),
    () => Response.json([{ id: 1, result: word(3n * one) }]),
    () => { throw new Error("offline"); },
  ];
  mockOpenSea([1n, 2n, 3n].map((id) => ({ ...order, order_hash: word(id) })), () => responses.shift()!());
  const issues: string[] = [];
  assert.deepEqual(await scanEvmNftLiveOffers("wallet7", { ethereum: 1000 }, "mock", issues), []);
  assert.equal(responses.length, 0);
  assert.deepEqual(issues, ["OpenSea buyer funding check unavailable."]);
});

test("OpenSea skips repeated and underfunded orders without losing a funded alternative", async () => {
  let calls = 0;
  mockOpenSea([order, order, order, { ...order, order_hash: word(5n) }], () => {
    if (++calls > 1) return funded();
    return Response.json([{ id: 1, result: word(3n * one) }, { id: 2, result: word(one) }]);
  });
  const [bid] = await scanEvmNftLiveOffers("wallet10", { ethereum: 1000 }, "mock");
  assert.equal(calls, 2);
  assert.equal(bid.orderHash, word(5n));
});

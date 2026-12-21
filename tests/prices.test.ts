import { test } from "node:test";
import assert from "node:assert/strict";
import { getCorePrices, hasLiveSolPrice, getSolanaMintPrices } from "../src/lib/prices";

test("A cold batch shares one price refresh. Fallback prices cannot qualify SOL payments or burns", async () => {
  const original = global.fetch;
  let calls = 0;
  try {
    global.fetch = async () => {
      calls++;
      return new Response(null, { status: 503 });
    };
    const result = await Promise.all(Array.from({ length: 50 }, () => getCorePrices()));
    assert.equal(calls, 3);
    assert.ok(result.every((p) => p === result[0]));
    assert.equal(hasLiveSolPrice(), false);
    const mint = "So11111111111111111111111111111111111111112";
    assert.ok(!(await getSolanaMintPrices([mint]))[mint].live);
  } finally {
    global.fetch = original;
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Isolated pass issue and settlement reject duplicate payments and debit completed wallets once", async () => {
  const original = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), "unbury-test-"));
  const vars = ["UPSTASH_REDIS_REST_URL", "KV_REST_API_URL"];
  const initial = vars.map((k) => process.env[k]);
  try {
    process.chdir(temp);
    for (const key of vars) delete process.env[key];
    const {
      createPassRecord,
      issuePass,
      settleCompleted,
      unpaidCount,
      getProPass,
      activationDigest,
      recoverActivation,
    } = await import("../src/lib/pro-pass");
    const pass = createPassRecord("local_sandbox", "fixture");
    const attempt = crypto.randomUUID();
    const payment = createPassRecord("base_usdc", "payment-fixture");
    payment.activationDigest = activationDigest(attempt);
    assert.ok(await issuePass(payment));
    assert.equal(
      (await recoverActivation("base_usdc", "payment-fixture", attempt))?.passId,
      payment.passId,
    );
    assert.equal(await recoverActivation("base_usdc", "payment-fixture", crypto.randomUUID()), null);
    assert.equal(await recoverActivation("arb_usdc", "payment-fixture", attempt), null);
    pass.creditsRemaining = 3;
    assert.ok(await issuePass(pass));
    assert.equal(await issuePass(createPassRecord("local_sandbox", "fixture")), false);
    const id = pass.passId;
    assert.equal(await settleCompleted(id, "job", []), 0);
    assert.equal(await settleCompleted(id, "job", ["a", "b", "b"]), 2);
    assert.equal(await unpaidCount(id, "job", ["a", "c"]), 1);
    assert.equal(await settleCompleted(id, "job", ["b", "a"]), 0);
    await assert.rejects(settleCompleted(id, "other", ["a", "b"]), /Insufficient/);
    assert.equal((await getProPass(id))?.creditsRemaining, 1);
    const charged = await Promise.all([1, 2].map(() => settleCompleted(id, "job", ["c"])));
    assert.equal(
      charged.reduce((a, b) => a + b),
      1,
    );
    assert.equal((await getProPass(id))?.creditsRemaining, 0);
  } finally {
    process.chdir(original);
    rmSync(temp, { recursive: true, force: true });
    vars.forEach((k, i) => {
      if (initial[i] !== undefined) process.env[k] = initial[i];
    });
  }
});

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Unbury contributors

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodePacked,
  padHex,
  parseAbi,
  parseAbiParameters,
  toEventSelector,
  toHex,
  type Hex,
} from "viem";
import { probeLidoWithdrawals, probeOwnedGnosisSafes } from "../src/lib/scanners/evm-hidden";
import { scanCircleCctpUnclaimed, scanWormholePortalUnclaimed } from "../src/lib/scanners/stuck-bridges";

const original = global.fetch;
afterEach(() => { global.fetch = original; });

const owner = "0x1111111111111111111111111111111111111111";
const other = "0x2222222222222222222222222222222222222222";
const zero = toHex(0, { size: 32 });
const wei = 10n ** 18n;
const words = (values: bigint[]) => encodeAbiParameters([{ type: "uint256[]" }], [values]);

function mockLido(count: number, quoteAvailable: boolean) {
  const abi = parseAbi([
    "function getWithdrawalRequests(address) view returns (uint256[])",
    "function getWithdrawalStatus(uint256[]) view returns ((uint256,uint256,address,uint256,bool,bool)[])",
    "function getLastCheckpointIndex() view returns (uint256)",
    "function findCheckpointHints(uint256[],uint256,uint256) view returns (uint256[])",
    "function getClaimableEther(uint256[],uint256[]) view returns (uint256[])",
  ]);
  const ids = Array.from({ length: count }, (_, i) => BigInt(count - i));
  const calls: number[] = [];
  function result(data: Hex) {
    const decoded = decodeFunctionData({ abi, data });
    switch (decoded.functionName) {
      case "getWithdrawalRequests": return words(ids);
      case "getLastCheckpointIndex": return toHex(100, { size: 32 });
      case "getWithdrawalStatus": {
        const batch = decoded.args[0];
        calls.push(batch.length);
        return encodeAbiParameters(parseAbiParameters("(uint256,uint256,address,uint256,bool,bool)[]"), [
          batch.map(id => [wei, wei, id === 3n ? other : owner, 0n, id !== 2n, id > 3n && id < 21n] as const),
        ]);
      }
      case "findCheckpointHints": return words(decoded.args[0].map(id => id + 1n));
      case "getClaimableEther": return quoteAvailable ? words(decoded.args[0].map(() => wei / 2n)) : "0x";
    }
  }
  global.fetch = async (_, init) => {
    const payload = JSON.parse(String(init?.body));
    const rpc = (call: { id: number; params: [{ data: Hex }] }) => ({
      id: call.id,
      result: result(call.params[0].data),
    });
    return Response.json(Array.isArray(payload) ? payload.map(rpc).reverse() : rpc(payload));
  };
  return calls;
}

test("Lido checks later batches, ownership, actual payout and pending amounts independently", async () => {
  const calls = mockLido(21, true);
  const issues: string[] = [];
  const row = await probeLidoWithdrawals(owner, { ethereum: 2000 }, issues);
  assert.deepEqual(calls, [20, 1]);
  assert.deepEqual(row?.claimAction?.lidoRequestIds, ["1", "21"]);
  assert.deepEqual(row?.claimAction?.lidoHints, ["2", "22"]);
  assert.equal(row?.readyUsd, 2000);
  assert.equal(row?.lockedUsd, 2000);
  assert.equal(row?.usdValue, 4000);
  assert.match(issues.join(), /ownership/);
});

test("a missing Lido quote leaves a visible unverified request without an action", async () => {
  mockLido(1, false);
  const issues: string[] = [];
  const row = await probeLidoWithdrawals(owner, { ethereum: 2000 }, issues);
  assert.equal(row?.readyUsd, 0);
  assert.equal(row?.claimAction, undefined);
  assert.match(issues.join(), /payout unverified/);
});

test("Lido distinguishes unavailable RPC from an empty queue and marks truncated lists", async () => {
  const issues: string[] = [];
  mockLido(0, true);
  assert.equal(await probeLidoWithdrawals(owner, {}, issues), null);
  assert.deepEqual(issues, []);
  global.fetch = async () => new Response(null, { status: 503 });
  assert.equal(await probeLidoWithdrawals(owner, {}, issues), null);
  assert.match(issues.join(), /unavailable/);
  mockLido(501, false);
  await probeLidoWithdrawals(owner, {}, issues);
  assert.match(issues.join(), /500 of 501/);
});

test("Safe funds stay outside signer totals, even for a token named USDC", async () => {
  const issues: string[] = [];
  global.fetch = async (u) => {
    const url = String(u);
    if (url.includes("safe-transaction-polygon")) return new Response(null, { status: 503 });
    if (url.endsWith("/safes/")) return Response.json({ safes: url.includes("mainnet") ? [other] : [] });
    return Response.json([{ tokenAddress: owner, balance: "9000000000", token: { symbol: "USDC", decimals: 6 } }]);
  };
  const rows = await probeOwnedGnosisSafes(owner, new Set(), issues);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].usdValue, 0);
  assert.equal(rows[0].proxyAddress, other);
  assert.match(rows[0].details, /Signer/);
  assert.doesNotMatch(rows[0].details, /USDC|9000/);
  assert.match(issues.join(), /Polygon/);
});

const transmitter = "0x0a992d191deec32afe36203ad87d7d289a738f81";
const ethMessenger = "0xBd3fa81B58Ba92a82136038B25aDec7066af3155";
const baseMessenger = "0x1682ae6375c4e4a97e4b583bC394c861A46a8962";
const usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const hash = toHex(123, { size: 32 });
const proof = "0x" + "01".repeat(130);

function burn(nonce: bigint, mintRecipient: Hex, token: Hex = usdc, domain = 0, caller: Hex = zero) {
  return encodePacked(
    ["uint32","uint32","uint32","uint64","bytes32","bytes32","bytes32","uint32","bytes32","bytes32","uint256","bytes32"],
    [0, domain, 6, nonce, padHex(ethMessenger), padHex(baseMessenger), padHex(caller), 0, padHex(token),
      padHex(mintRecipient), 12345000n, padHex(owner)],
  );
}

function mockCircle(messages: Hex[], iris: Hex[], redeemed = false) {
  global.fetch = async (u, init) => {
    if (String(u).includes("iris-api.circle.com")) {
      return Response.json({ messages: iris.map(message => ({ message, attestation: proof })) });
    }
    const req = JSON.parse(String(init?.body));
    if (req.method === "alchemy_getAssetTransfers") {
      return Response.json({ result: { transfers: String(u).includes("eth-mainnet") ? [{ hash }] : [] } });
    }
    if (req.method === "eth_getTransactionReceipt") {
      const logs = messages.map((message, i) => ({
        address: i === 0 ? other : transmitter,
        topics: [toEventSelector("MessageSent(bytes)")],
        data: encodeAbiParameters([{ type: "bytes" }], [message]),
      }));
      return Response.json({ result: { transactionHash: hash, logs } });
    }
    if (req.method === "eth_call") return Response.json({ result: redeemed ? toHex(1, { size: 32 }) : zero });
    return new Response(null, { status: 503 });
  };
}

test("CCTP validates source log, domain, USDC, beneficiary and specific attested message", async () => {
  const messages = [
    burn(1n, owner), burn(2n, other), burn(3n, owner, other),
    burn(4n, owner, usdc, 2), burn(5n, owner), burn(5n, owner),
  ];
  mockCircle(messages, messages.slice().reverse());
  const issues: string[] = [];
  const rows = await scanCircleCctpUnclaimed(owner, "mock", issues);
  assert.deepEqual(issues, []);
  assert.deepEqual(rows.map(r => r.id), ["cctp:0:5"]);
  assert.equal(rows[0].claimAction?.messageBytes, messages[4].toLowerCase());
  assert.equal(rows[0].claimAction?.chainId, 8453);
  assert.equal(rows[0].usdValue, 12.345);
});

test("CCTP never offers a mismatched attestation, restricted caller or already redeemed message", async () => {
  const messages = [burn(1n, owner), burn(2n, owner), burn(3n, owner, usdc, 0, other)];
  const issues: string[] = [];
  mockCircle(messages, [burn(2n, other), messages[2]]);
  const rows = await scanCircleCctpUnclaimed(owner, "mock", issues);
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => !r.claimAction));
  assert.match(issues.join(), /attestation/);
  mockCircle(messages, messages, true);
  assert.deepEqual(await scanCircleCctpUnclaimed(owner, "mock"), []);
});

function mockWormhole(recipient: Hex, unavailable = false) {
  const body = Buffer.alloc(51 + 133);
  body.writeUInt16BE(2, 8);
  body.write(padHex("0x3ee18B2214AFF97000D974cf647E7C347E8fa585").slice(2), 10, "hex");
  body[51] = 1;
  body.write(padHex(recipient).slice(2), 51 + 67, "hex");
  body.writeUInt16BE(30, 51 + 99);
  const header = Buffer.alloc(6 + 66);
  header[0] = 1;
  header.writeUInt32BE(17, 1);
  header[5] = 1;
  const raw = Buffer.concat([header, body]).toString("base64");
  global.fetch = async (u, init) => {
    if (String(u).includes("wormholescan.io")) return Response.json({
      operations: [{
        id: "case", content: { standarizedProperties: { appIds: ["PORTAL_TOKEN_BRIDGE"], fromChain: 2, toChain: 30 } },
        vaa: { raw }, data: { usdAmount: "12" },
      }],
    });
    if (unavailable) return new Response(null, { status: 503 });
    const to = JSON.parse(String(init?.body)).params[0].to;
    return Response.json({ result: to.startsWith("0xbebd") ? toHex(17, { size: 32 }) : zero });
  };
}

test("Wormhole only offers transfers addressed to this wallet with verified destination reads", async () => {
  mockWormhole(other);
  assert.deepEqual((await scanWormholePortalUnclaimed(owner)).findings, []);
  mockWormhole(owner, true);
  const failed = await scanWormholePortalUnclaimed(owner);
  assert.equal(failed.ok, false);
  assert.equal(failed.findings[0].claimAction, undefined);
  assert.equal(failed.findings[0].usdValue, 0);
  mockWormhole(owner);
  assert.equal((await scanWormholePortalUnclaimed(owner)).findings[0].claimAction?.kind, "wormhole_redeem");
});

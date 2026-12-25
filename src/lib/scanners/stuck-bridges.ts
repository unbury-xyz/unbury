import { decodeAbiParameters, encodeFunctionData, encodePacked, keccak256, parseAbi } from "viem";
import { ethRpcCallWithFailover } from "@/config/chains";
import type { EvmHiddenFinding } from "@/lib/types";

const MT_ABI = parseAbi(["function usedNonces(bytes32) view returns (uint256)"]);
const MSG_SENT_TOPIC =
  "0x8c5261668696ce22758910d05bab8f186d6eb247ceac2af2e82c7dc17669b036";

interface CctpDomainCfg {
  domain: number;
  chainId: number;
  name: string;
  alchemySubdomain: string;
  minter: string;
  messenger: string;
  transmitter: string;
  usdc: string;
  blockscout?: string;
  explorerTx: string;
}

const CCTP_DOMAINS: Record<number, CctpDomainCfg> = {
  0: {
    domain: 0,
    chainId: 1,
    name: "Ethereum",
    alchemySubdomain: "eth-mainnet",
    minter: "0xc4922d64a24675e16e1586e3e3aa56c06fabe907",
    messenger: "0xBd3fa81B58Ba92a82136038B25aDec7066af3155",
    transmitter: "0x0a992d191deec32afe36203ad87d7d289a738f81",
    usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    blockscout: "https://eth.blockscout.com",
    explorerTx: "https://etherscan.io/tx/",
  },
  1: {
    domain: 1,
    chainId: 43114,
    name: "Avalanche",
    alchemySubdomain: "avax-mainnet",
    minter: "0xfd78ee919681417d192449715b2594ab58f5d002",
    messenger: "0x6B25532e1060CE10cc3B0A99e5683b91BFDe6982",
    transmitter: "0x8186359af5f57fbb40c6b14a588d2a59c0c29880",
    usdc: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
    explorerTx: "https://snowtrace.io/tx/",
  },
  2: {
    domain: 2,
    chainId: 10,
    name: "Optimism",
    alchemySubdomain: "opt-mainnet",
    minter: "0x33e76c5c31cb928dc6fe6487ab3b2c0769b1a1e3",
    messenger: "0x2B4069517957735bE00cee0FAA4C9848c2b40b46",
    transmitter: "0x4d41f22c5a0e5c74090899e5a8fb597a8842b3e8",
    usdc: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
    blockscout: "https://optimism.blockscout.com",
    explorerTx: "https://optimistic.etherscan.io/tx/",
  },
  3: {
    domain: 3,
    chainId: 42161,
    name: "Arbitrum",
    alchemySubdomain: "arb-mainnet",
    minter: "0xE7Ed1fa7f45D05C508232aa32649D89b73b8bA48",
    messenger: "0x19330d10D9Cc8751218eaf51E8885D058642E08A",
    transmitter: "0xC30362313FBBA5cf9163F0bb16a0e01f01A896ca",
    usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    explorerTx: "https://arbiscan.io/tx/",
  },
  6: {
    domain: 6,
    chainId: 8453,
    name: "Base",
    alchemySubdomain: "base-mainnet",
    minter: "0xe45B133ddc64bE80252b0e9c75A8E74EF280eEd6",
    messenger: "0x1682ae6375c4e4a97e4b583bC394c861A46a8962",
    transmitter: "0xAD09780d193884d503182aD4588450C416D6F9D4",
    usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    explorerTx: "https://basescan.org/tx/",
  },
  7: {
    domain: 7,
    chainId: 137,
    name: "Polygon",
    alchemySubdomain: "polygon-mainnet",
    minter: "0xb39a409a8948f60a569c92a25517a65c1b7e60b7",
    messenger: "0x9daEc768DE470Dfc564d44b0523B2AD7D3fda25f",
    transmitter: "0xF3be9355363857F3e001be68856A2f96b4C39Ba9",
    usdc: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
    explorerTx: "https://polygonscan.com/tx/",
  },
};

const WORMHOLE_CHAIN_NAMES: Record<number, string> = {
  1: "Solana",
  2: "Ethereum",
  4: "BNB Chain",
  5: "Polygon",
  6: "Avalanche",
  14: "Celo",
  23: "Arbitrum",
  24: "Optimism",
  30: "Base",
  34: "Scroll",
  36: "Blast",
};

const WORMHOLE_EVM_DEST: Record<
  number,
  { chainId: number; name: string; tokenBridge: string; core: string }
> = {
  2: {
    chainId: 1,
    name: "Ethereum",
    tokenBridge: "0x3ee18B2214AFF97000D974cf647E7C347E8fa585",
    core: "0x98f3c9e6E3fAce36bAAd05FE09d375Ef1464288B",
  },
  4: {
    chainId: 56,
    name: "BNB Chain",
    tokenBridge: "0xB6F6D86a8f9879A9c87f643768d9efc38c1Da6E7",
    core: "0x98f3c9e6E3fAce36bAAd05FE09d375Ef1464288B",
  },
  5: {
    chainId: 137,
    name: "Polygon",
    tokenBridge: "0x5a58505a96D1dbf8dF91cB21B54419FC36e93fdE",
    core: "0x7A4B5a56256163F07b2C80A7cA55aBE66c4ec4d7",
  },
  6: {
    chainId: 43114,
    name: "Avalanche",
    tokenBridge: "0x0e082F06FF657D94310cB8cE8B0D9a04541d8052",
    core: "0x54a8e5f9c4CbA08F9943965859F6c34eAF03E26c",
  },
  14: {
    chainId: 42220,
    name: "Celo",
    tokenBridge: "0x796Dff6D74F3E27060B71255Fe517BFb23C93eed",
    core: "0xa321448d90d4e5b0A732867c18eA198e75CAC48E",
  },
  23: {
    chainId: 42161,
    name: "Arbitrum",
    tokenBridge: "0x0b2402144Bb366A632D14B83F244D2e0e21bD39c",
    core: "0xa5f208e072434bC67592E4C49C1B991BA79BCA46",
  },
  24: {
    chainId: 10,
    name: "Optimism",
    tokenBridge: "0x1D68124e65faFC907325e3EDbF8c4d84499DAa8b",
    core: "0xEe91C335eab126dF5fDB3797EA9d6aD93aeC9722",
  },
  30: {
    chainId: 8453,
    name: "Base",
    tokenBridge: "0x8d2de8d2f73F1F4cAB472AC9A881C9b123C79627",
    core: "0xbebdb6C8ddC678FfA9f8748f85C815C556Dd8ac6",
  },
};

const WH_TB_ABI = parseAbi(["function isTransferCompleted(bytes32 hash) view returns (bool)"]);
const WH_CORE_ABI = parseAbi(["function getCurrentGuardianSetIndex() view returns (uint32)"]);
const guardianSetCache = new Map<number, { ts: number; index: number }>();

const MAX_CACHE_ENTRIES = 500;
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, max = MAX_CACHE_ENTRIES) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

async function getLiveGuardianSetIndex(whChainId: number): Promise<number | null> {
  const cached = guardianSetCache.get(whChainId);
  if (cached && Date.now() - cached.ts < 600_000) return cached.index;
  const cfg = WORMHOLE_EVM_DEST[whChainId];
  if (!cfg) return null;
  const data = encodeFunctionData({ abi: WH_CORE_ABI, functionName: "getCurrentGuardianSetIndex" });
  const res = await ethRpcCallWithFailover<{ result?: string }>(
    cfg.chainId,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to: cfg.core, data }, "latest"],
    },
    4000
  );
  if (!res?.result || !/^0x[0-9a-f]{64}$/i.test(res.result)) return null;
  const idx = Number(BigInt(res.result.slice(0, 66)));
  if (Number.isFinite(idx) && idx > 0) {
    setBoundedCache(guardianSetCache, whChainId, { ts: Date.now(), index: idx }, 50);
    return idx;
  }
  return null;
}

const ZORA_REWARDS_CONTRACT = "0x7777777F279eba3d3Ad8F4E708545291A6fDBA8B";
const ZORA_CHAINS = [
  { chainId: 7777777, name: "Zora" },
  { chainId: 8453, name: "Base" },
  { chainId: 1, name: "Ethereum" },
  { chainId: 10, name: "Optimism" },
  { chainId: 42161, name: "Arbitrum" },
];

// Short 90s cache so rapid re-scans of the same address hit memory in 0ms
const bridgeCache = new Map<string, { ts: number; findings: EvmHiddenFinding[] }>();
const CACHE_TTL_MS = 90_000;

async function fetchJsonSafe<T>(
  url: string,
  timeoutMs = 5000,
  init?: RequestInit
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function evmWord(address: string) {
  return address.slice(2).toLowerCase().padStart(64, "0");
}

// CCTP v1 Message (116-byte header) + BurnMessage (132 bytes). Header recipient
// is the TokenMessenger. Only the inner mintRecipient receives the USDC.
function parseCctpBurn(message: string, src: CctpDomainCfg, address: string) {
  if (!/^0x[0-9a-f]{496}$/i.test(message)) return null;
  const bytes = Buffer.from(message.slice(2), "hex");
  const word = (offset: number) => bytes.toString("hex", offset, offset + 32);
  const dst = CCTP_DOMAINS[bytes.readUInt32BE(8)];
  if (
    bytes.readUInt32BE(0) !== 0 || bytes.readUInt32BE(116) !== 0 ||
    bytes.readUInt32BE(4) !== src.domain || !dst || dst.domain === src.domain ||
    word(20) !== evmWord(src.messenger) || word(52) !== evmWord(dst.messenger) ||
    word(120) !== evmWord(src.usdc) || word(152) !== evmWord(address)
  ) return null;
  const caller = word(84);
  return {
    dst,
    nonce: bytes.readBigUInt64BE(12),
    amount: Number(BigInt("0x" + word(184))) / 1e6,
    canRelay: caller === "0".repeat(64) || caller === evmWord(address),
  };
}

type CircleAttestation = { message?: string; attestation?: string; eventNonce?: string };
type CircleLog = { address?: string; topics?: string[]; data?: string; removed?: boolean };

export async function scanCircleCctpUnclaimed(
  address: string,
  alchemyKey?: string | null,
  issues: string[] = []
): Promise<EvmHiddenFinding[]> {
  const key = (alchemyKey || "").trim();
  const findings = new Map<string, EvmHiddenFinding>();
  await Promise.all(Object.values(CCTP_DOMAINS).map(async (d) => {
    const warn = (detail: string) => {
      const message = `CCTP v1 (${d.name}): ${detail}`;
      if (!issues.includes(message)) issues.push(message);
    };
    const alchemyRpc = key ? `https://${d.alchemySubdomain}.g.alchemy.com/v2/${key}` : "";
    let hashes: (string | undefined)[];
    if (key) {
      const res = await fetchJsonSafe<{
        result?: { transfers?: Array<{ hash?: string }>; pageKey?: string };
      }>(alchemyRpc, 6000, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "alchemy_getAssetTransfers",
          params: [{
            fromAddress: address, toAddress: d.minter, contractAddresses: [d.usdc],
            category: ["erc20"], maxCount: "0x32", order: "desc",
          }],
        }),
      });
      if (!Array.isArray(res?.result?.transfers)) return warn("transfer index unavailable");
      if (res.result.pageKey) warn("transfer history limited to the first page");
      hashes = res.result.transfers.map(t => t?.hash);
    } else if (d.blockscout) {
      const bs = await fetchJsonSafe<{
        items?: Array<{ transaction_hash?: string; to?: { hash?: string } }>;
        next_page_params?: unknown;
      }>(
        `${d.blockscout}/api/v2/addresses/${encodeURIComponent(address)}/token-transfers?type=ERC-20&filter=from&token=${d.usdc}`,
        5500
      );
      if (!Array.isArray(bs?.items)) return warn("transfer index unavailable");
      if (bs.next_page_params) warn("transfer history limited to the first page");
      hashes = bs.items.filter(x => x?.to?.hash?.toLowerCase() === d.minter.toLowerCase()).map(x => x.transaction_hash);
    } else return;

    const txHashes = [...new Set(hashes.filter((h): h is string => typeof h === "string" && /^0x[0-9a-f]{64}$/i.test(h)))];
    if (txHashes.length > 12) warn("limited to 12 transactions");
    for (const hash of txHashes.slice(0, 12)) {
      const receiptBody = {
        jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash],
      };
      const [iris, rec] = await Promise.all([
        fetchJsonSafe<{ messages?: CircleAttestation[] }>(
          `https://iris-api.circle.com/v1/messages/${d.domain}/${hash}`, 5000
        ),
        alchemyRpc
          ? fetchJsonSafe<{ result?: { logs?: CircleLog[]; transactionHash?: string } }>(alchemyRpc, 5500, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(receiptBody),
            })
          : ethRpcCallWithFailover<{ result?: { logs?: CircleLog[]; transactionHash?: string } }>(
              d.chainId,
              receiptBody,
              5500
            ),
      ]);
      const receipt = rec?.result;
      if (!Array.isArray(receipt?.logs) || receipt.transactionHash?.toLowerCase() !== hash.toLowerCase()) {
        warn("transaction receipt unavailable");
        continue;
      }
      for (const log of receipt.logs) {
        if (
          log?.removed || log?.address?.toLowerCase() !== d.transmitter.toLowerCase() ||
          log.topics?.[0]?.toLowerCase() !== MSG_SENT_TOPIC || !log.data
        ) continue;
        let message: `0x${string}`;
        try {
          [message] = decodeAbiParameters([{ type: "bytes" }], log.data as `0x${string}`);
        } catch {
          warn("invalid MessageSent data");
          continue;
        }
        const burn = parseCctpBurn(message, d, address);
        if (!burn || burn.amount <= 0) continue;
        const { dst, nonce, amount, canRelay } = burn;
        const id = `cctp:${d.domain}:${nonce}`;
        if (findings.has(id)) continue;
        const nonceHash = keccak256(encodePacked(["uint32", "uint64"], [d.domain, nonce]));
        const usedData = encodeFunctionData({ abi: MT_ABI, functionName: "usedNonces", args: [nonceHash] });
        const used = await ethRpcCallWithFailover<{ result?: string }>(
          dst.chainId,
          {
            jsonrpc: "2.0", id: 1, method: "eth_call",
            params: [{ to: dst.transmitter, data: usedData }, "latest"],
          },
          4500
        );
        if (!used?.result || !/^0x[0-9a-f]{64}$/i.test(used.result)) {
          warn(`mint status unknown on ${dst.name}`);
          continue;
        }
        if (BigInt(used.result) !== 0n) continue;

        // A single transaction can emit multiple messages. Never pair by array order.
        const match = Array.isArray(iris?.messages) && iris.messages.find(m =>
          typeof m?.message === "string" && m.message.toLowerCase() === message.toLowerCase() &&
          (m.eventNonce == null || (/^\d+$/.test(m.eventNonce) && BigInt(m.eventNonce) === nonce))
        );
        const att = match && match.attestation;
        const ready = canRelay && typeof att === "string" && /^0x(?:[0-9a-f]{130})+$/i.test(att);
        if (canRelay && !ready) warn("matching attestation unavailable or pending");
        const status = !canRelay ? "requires a designated relay" : ready ? "ready to mint" : "attestation unverified";
        findings.set(id, {
          id,
          protocol: "Circle CCTP (Unminted USDC)",
          category: "stuck_bridge",
          details: `${amount} USDC from ${d.name} to ${dst.name} · ${status} (nonce #${nonce})`,
          usdValue: amount,
          url: `${d.explorerTx}${hash}`,
          claimAction: ready ? {
            kind: "cctp_mint",
            chainId: dst.chainId,
            chainName: dst.name,
            contractAddress: dst.transmitter,
            buttonLabel: `Claim ${amount} USDC on ${dst.name}`,
            messageBytes: message,
            attestation: att,
          } : undefined,
        });
      }
    }
  }));
  return [...findings.values()];
}

// Standard Token Bridge Transfer (payload ID 1) has a fixed 133-byte payload.
// TransferWithPayload (ID 3) targets a contract and cannot be redeemed this way.
export async function scanWormholePortalUnclaimed(
  address: string,
  issues: string[] = []
): Promise<{ findings: EvmHiddenFinding[]; ok: boolean }> {
  const res = await fetchJsonSafe<{
    operations?: Array<{
      id?: string;
      targetChain?: unknown;
      vaa?: { raw?: string };
      content?: {
        standarizedProperties?: {
          appIds?: string[] | null;
          fromChain?: number;
          toChain?: number;
        };
      };
      data?: { symbol?: string; usdAmount?: string | number };
      sourceChain?: { transaction?: { txHash?: string } };
    }>;
  }>(
    `https://api.wormholescan.io/api/v1/operations?address=${encodeURIComponent(address)}&pageSize=50`,
    8500,
    { headers: { accept: "application/json", "user-agent": "Unbury/6.1" } }
  );

  if (!Array.isArray(res?.operations)) {
    issues.push("Wormhole transfer index unavailable");
    return { findings: [], ok: false };
  }
  const failures = new Set<string>();
  if (res.operations.length >= 50) failures.add("Wormhole history limited to the first 50 operations");
  const seen = new Set<string>();
  const resolved = await Promise.all(
    res.operations.map(async (op): Promise<EvmHiddenFinding | null> => {
      const props = op?.content?.standarizedProperties;
      if (op?.targetChain || !Array.isArray(props?.appIds) || !props.appIds.includes("PORTAL_TOKEN_BRIDGE")) return null;
      const usd = Number(op.data?.usdAmount || 0);
      if (!Number.isFinite(usd) || usd < 0.25) return null;
      const fromChain = props.fromChain || 0;
      const toChain = props.toChain || 0;
      const dstCfg = WORMHOLE_EVM_DEST[toChain];
      const sym = op.data?.symbol || "Tokens";
      const txHash = op.sourceChain?.transaction?.txHash || "";
      const url = txHash
        ? `https://wormholescan.io/#/tx/${txHash}`
        : "https://portalbridge.com/usdc-bridge/";
      const route = `${sym} (${WORMHOLE_CHAIN_NAMES[fromChain] || "Source"} → ${WORMHOLE_CHAIN_NAMES[toChain] || "Dest"})`;
      const review = (why: string): EvmHiddenFinding => ({
        id: `wormhole:${op.id || txHash}`,
        protocol: "Wormhole Portal Bridge",
        category: "stuck_bridge",
        details: `${route} · ${why}. Check the transfer on Wormholescan.`,
        usdValue: 0,
        url,
      });
      if (!dstCfg || !op.vaa?.raw) return review("Recipient unverified");
      const raw = Buffer.from(op.vaa.raw, "base64");
      const body = raw.subarray(6 + 66 * raw[5]);
      const payload = body.subarray(51);
      if (raw[0] !== 1 || !raw[5] || body.length < 51 || body.readUInt16BE(8) !== fromChain) {
        failures.add("Wormhole transfer data incomplete");
        return review("Invalid VAA header");
      }
      if (payload[0] !== 1 || payload.length !== 133) return review("Unsupported transfer type");
      if (payload.toString("hex", 67, 99) !== evmWord(address)) return null;
      const src = WORMHOLE_EVM_DEST[fromChain];
      if (payload.readUInt16BE(99) !== toChain || (src && body.toString("hex", 10, 42) !== evmWord(src.tokenBridge))) {
        failures.add("Wormhole transfer route mismatch");
        return review("Route unverified");
      }
      const vaaHash = keccak256(keccak256(`0x${body.toString("hex")}`));
      if (seen.has(vaaHash)) return null;
      seen.add(vaaHash);
      const completedData = encodeFunctionData({
        abi: WH_TB_ABI, functionName: "isTransferCompleted", args: [vaaHash],
      });
      const [compRes, currentSet] = await Promise.all([
        ethRpcCallWithFailover<{ result?: string }>(
          dstCfg.chainId,
          {
            jsonrpc: "2.0", id: 1, method: "eth_call",
            params: [{ to: dstCfg.tokenBridge, data: completedData }, "latest"],
          },
          4000
        ),
        getLiveGuardianSetIndex(toChain),
      ]);
      if (!compRes?.result || !/^0x0{63}[01]$/.test(compRes.result)) {
        failures.add("Wormhole redemption status unavailable");
        return review("Redemption status unknown");
      }
      if (BigInt(compRes.result) !== 0n) return null;
      if (currentSet === null || currentSet !== raw.readUInt32BE(1)) {
        if (currentSet === null) failures.add("Wormhole guardian set unavailable");
        return review("Guardian set requires verification");
      }
      return {
        id: `wormhole:${op.id || txHash}`,
        protocol: "Wormhole Portal Bridge",
        category: "stuck_bridge",
        details: `${route} unredeemed VAA for this address`,
        usdValue: usd,
        url,
        claimAction: {
          kind: "wormhole_redeem",
          chainId: dstCfg.chainId,
          chainName: dstCfg.name,
          contractAddress: dstCfg.tokenBridge,
          buttonLabel: `Claim $${usd.toFixed(2)} ${sym} on ${dstCfg.name}`,
          vaaHex: `0x${raw.toString("hex")}`,
        },
      };
    })
  );
  issues.push(...failures);
  return {
    findings: resolved.filter((f): f is EvmHiddenFinding => f !== null),
    ok: !failures.size,
  };
}

/**
 * 3. LayerZero / Stargate Stuck Messages + Across Expired Deposits (100% Free!)
 */
async function scanLayerZeroAndAcrossStuck(address: string): Promise<EvmHiddenFinding[]> {
  const findings: EvmHiddenFinding[] = [];
  const addrLower = address.toLowerCase();
  const [lz, across] = await Promise.all([
    fetchJsonSafe<{
      data?: Array<{
        status?: { name?: string };
        source?: { tx?: { txHash?: string } };
        pathway?: { srcEid?: number; dstEid?: number };
      }>;
    }>(`https://scan.layerzero-api.com/v1/messages/wallet/${encodeURIComponent(address)}?limit=25`, 4500),
    fetchJsonSafe<
      Array<{
        depositId?: string | number;
        status?: string;
        depositTxHash?: string;
        depositor?: string | null;
        recipient?: string | null;
        depositRefundAddress?: string | null;
        inputAmount?: string | null;
        inputPriceUsd?: string | number | null;
        outputPriceUsd?: string | number | null;
        swapTokenPriceUsd?: string | number | null;
      }>
    >(`https://app.across.to/api/deposits?address=${encodeURIComponent(address)}`, 4500),
  ]);

  const stuckLz = (lz?.data || []).filter((m) =>
    ["FAILED", "PAYLOAD_STORED", "BLOCKED"].includes(String(m.status?.name || "").toUpperCase())
  );
  if (stuckLz.length > 0) {
    const firstHash = stuckLz[0]?.source?.tx?.txHash;
    findings.push({
      id: `lz-stuck:${address}`,
      protocol: "LayerZero / Stargate Stuck Message",
      category: "stuck_bridge",
      details: `${stuckLz.length} failed/stored cross-chain message(s) — retry execution on LayerZero Scan`,
      usdValue: 0,
      url: firstHash
        ? `https://layerzeroscan.com/tx/${firstHash}`
        : `https://layerzeroscan.com/address/${address}`,
    });
  }

  const ACROSS_IGNORED_STATUSES = new Set([
    "filled",
    "completed",
    "refunded",
    "expired",
    "refund-failed",
  ]);
  const stuckAcross = (Array.isArray(across) ? across : []).filter((d) => {
    const status = String(d?.status || "").toLowerCase().trim();
    if (!status || ACROSS_IGNORED_STATUSES.has(status)) return false;

    const rec = d.recipient ? d.recipient.toLowerCase() : "";
    const refundAddr = d.depositRefundAddress ? d.depositRefundAddress.toLowerCase() : "";
    const dep = d.depositor ? d.depositor.toLowerCase() : "";
    const ownsDeposit =
      rec === addrLower ||
      refundAddr === addrLower ||
      (!refundAddr && dep === addrLower);
    if (!ownsDeposit) return false;

    // Ignore unpriced or zero-value spam deposits
    const priceUsd = Number(d.inputPriceUsd ?? d.outputPriceUsd ?? d.swapTokenPriceUsd ?? 0);
    const rawAmtStr = String(d.inputAmount || "").trim();
    if (!Number.isFinite(priceUsd) || priceUsd <= 0 || !/^\d+$/.test(rawAmtStr) || BigInt(rawAmtStr) <= 0n) {
      return false;
    }
    return true;
  });
  if (stuckAcross.length > 0) {
    findings.push({
      id: `across-stuck:${address}`,
      protocol: "Across Bridge Pending/Refund",
      category: "stuck_bridge",
      details: `${stuckAcross.length} unfilled Across deposit(s) — check refund status`,
      usdValue: 0,
      url: `https://app.across.to/transactions`,
    });
  }

  return findings;
}

/**
 * 4. Zora ProtocolRewards (5 Chains, 1-Click Withdraw!) + Polygon zkEVM Sunset Balances (100% Free!)
 */
async function scanZoraRewardsAndSunsetL2s(
  address: string,
  prices: Record<string, number>
): Promise<EvmHiddenFinding[]> {
  const pad = address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const ethPrice = prices.ethereum || 1560;
  const polPrice = prices["polygon-ecosystem-token"] || 0.06;
  const findings: EvmHiddenFinding[] = [];

  const [zoraHits, zkevmEthRes, zkevmPolRes] = await Promise.all([
    Promise.all(
      ZORA_CHAINS.map(async (c) => {
        const r = await ethRpcCallWithFailover<{ result?: string }>(
          c.chainId,
          {
            jsonrpc: "2.0",
            id: 1,
            method: "eth_call",
            params: [{ to: ZORA_REWARDS_CONTRACT, data: `0x70a08231${pad}` }, "latest"],
          },
          4500
        );
        if (!r?.result || r.result === "0x" || r.result === "0x0") return null;
        try {
          const wei = BigInt(r.result.slice(0, 66));
          if (wei <= 0n) return null;
          const eth = Number(wei) / 1e18;
          const usd = eth * ethPrice;
          if (usd < 0.01) return null;
          return { ...c, wei, eth, usd };
        } catch {
          return null;
        }
      })
    ),
    // Polygon zkEVM rejects JSON-RPC batch arrays — query native ETH and wrapped POL as separate calls
    ethRpcCallWithFailover<{ result?: string }>(
      1101,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "eth_getBalance",
        params: [address, "latest"],
      },
      5000
    ),
    ethRpcCallWithFailover<{ result?: string }>(
      1101,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "eth_call",
        params: [
          { to: "0x22b21beddef74fe62f031d2c5c8f7a9f8a4b304d", data: `0x70a08231${pad}` },
          "latest",
        ],
      },
      5000
    ),
  ]);

  for (const hit of zoraHits) {
    if (!hit) continue;
    findings.push({
      id: `zora-rewards:${hit.chainId}`,
      protocol: `Zora Protocol Rewards (${hit.name})`,
      category: "rewards",
      details: `${hit.eth.toFixed(5)} ETH unclaimed creator/mint rewards`,
      usdValue: hit.usd,
      url: "https://zora.co/settings/rewards",
      claimAction: {
        kind: "zora_withdraw",
        chainId: hit.chainId,
        chainName: hit.name,
        contractAddress: ZORA_REWARDS_CONTRACT,
        buttonLabel: `Claim ${hit.eth.toFixed(5)} ETH (${hit.name})`,
        amountWei: hit.wei.toString(),
      },
    });
  }

  const ethHex = zkevmEthRes?.result;
  const polHex = zkevmPolRes?.result;
  if (ethHex || polHex) {
    const ethBal = ethHex && ethHex !== "0x" ? Number(BigInt(ethHex)) / 1e18 : 0;
    const polBal = polHex && polHex !== "0x" ? Number(BigInt(polHex.slice(0, 66))) / 1e18 : 0;
    const totalUsd = ethBal * ethPrice + polBal * polPrice;
    if (totalUsd >= 0.05) {
      const parts: string[] = [];
      if (ethBal >= 0.00001) parts.push(`${ethBal.toFixed(5)} ETH`);
      if (polBal >= 0.05) parts.push(`${polBal.toFixed(2)} POL`);
      findings.push({
        id: `polygon-zkevm:${address}`,
        protocol: "Polygon zkEVM (Legacy L2)",
        category: "legacy_l2",
        details: `${parts.join(" + ")} remaining on Polygon zkEVM`,
        usdValue: totalUsd,
        url: "https://portal.polygon.technology/bridge",
      });
    }
  }

  return findings;
}

/**
 * Unified Stuck Bridges, Circle CCTP Unminted Burns, Wormhole Portal, LayerZero, Across,
 * Zora ProtocolRewards & Legacy Sunset L2 Scanner!
 */
export async function scanStuckBridgesAndRewards(
  address: string,
  prices: Record<string, number>,
  alchemyKey?: string | null,
  issues: string[] = []
): Promise<EvmHiddenFinding[]> {
  const cacheKey = `${address.toLowerCase()}:${alchemyKey ? "alch" : "free"}`;
  const hit = bridgeCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return hit.findings;
  }

  const failures: string[] = [];
  const [cctp, wormholeRes, lzAcross, zoraZkevm] = await Promise.all([
    scanCircleCctpUnclaimed(address, alchemyKey, failures),
    scanWormholePortalUnclaimed(address, failures),
    scanLayerZeroAndAcrossStuck(address),
    scanZoraRewardsAndSunsetL2s(address, prices),
  ]);

  const findings = [...cctp, ...wormholeRes.findings, ...lzAcross, ...zoraZkevm].sort(
    (a, b) => b.usdValue - a.usdValue
  );
  issues.push(...failures);
  if (!failures.length) {
    setBoundedCache(bridgeCache, cacheKey, { ts: Date.now(), findings });
  }
  return findings;
}

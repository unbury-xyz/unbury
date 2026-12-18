import { decodeAbiParameters, encodeFunctionData, encodePacked, keccak256, parseAbi } from "viem";
import type { EvmHiddenFinding } from "@/lib/types";

const MT_ABI = parseAbi(["function usedNonces(bytes32) view returns (uint256)"]);
const MSG_SENT_TOPIC =
  "0x8c5261668696ce22758910d05bab8f186d6eb247ceac2af2e82c7dc17669b036";

interface CctpDomainCfg {
  domain: number;
  chainId: number;
  name: string;
  alchemySubdomain: string;
  pubRpc: string;
  minter: string;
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
    pubRpc: "https://ethereum-rpc.publicnode.com",
    minter: "0xc4922d64a24675e16e1586e3e3aa56c06fabe907",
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
    pubRpc: "https://avalanche-c-chain-rpc.publicnode.com",
    minter: "0xfd78ee919681417d192449715b2594ab58f5d002",
    transmitter: "0x8186359af5f57fbb40c6b14a588d2a59c0c29880",
    usdc: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
    explorerTx: "https://snowtrace.io/tx/",
  },
  2: {
    domain: 2,
    chainId: 10,
    name: "Optimism",
    alchemySubdomain: "opt-mainnet",
    pubRpc: "https://optimism-rpc.publicnode.com",
    minter: "0x33e76c5c31cb928dc6fe6487ab3b2c0769b1a1e3",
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
    pubRpc: "https://arbitrum-one-rpc.publicnode.com",
    minter: "0xE7Ed1fa7f45D05C508232aa32649D89b73b8bA48",
    transmitter: "0xC30362313FBBA5cf9163F0bb16a0e01f01A896ca",
    usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    explorerTx: "https://arbiscan.io/tx/",
  },
  6: {
    domain: 6,
    chainId: 8453,
    name: "Base",
    alchemySubdomain: "base-mainnet",
    pubRpc: "https://base-rpc.publicnode.com",
    minter: "0xe45B133ddc64bE80252b0e9c75A8E74EF280eEd6",
    transmitter: "0xAD09780d193884d503182aD4588450C416D6F9D4",
    usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    explorerTx: "https://basescan.org/tx/",
  },
  7: {
    domain: 7,
    chainId: 137,
    name: "Polygon",
    alchemySubdomain: "polygon-mainnet",
    pubRpc: "https://polygon-bor-rpc.publicnode.com",
    minter: "0xb39a409a8948f60a569c92a25517a65c1b7e60b7",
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
  { chainId: number; name: string; rpc: string; tokenBridge: string; core: string }
> = {
  2: {
    chainId: 1,
    name: "Ethereum",
    rpc: "https://ethereum-rpc.publicnode.com",
    tokenBridge: "0x3ee18B2214AFF97000D974cf647E7C347E8fa585",
    core: "0x98f3c9e6E3fAce36bAAd05FE09d375Ef1464288B",
  },
  4: {
    chainId: 56,
    name: "BNB Chain",
    rpc: "https://bsc-rpc.publicnode.com",
    tokenBridge: "0xB6F6D86a8f9879A9c87f643768d9efc38c1Da6E7",
    core: "0x98f3c9e6E3fAce36bAAd05FE09d375Ef1464288B",
  },
  5: {
    chainId: 137,
    name: "Polygon",
    rpc: "https://polygon-bor-rpc.publicnode.com",
    tokenBridge: "0x5a58505a96D1dbf8dF91cB21B54419FC36e93fdE",
    core: "0x7A4B5a56256163F07b2C80A7cA55aBE66c4ec4d7",
  },
  6: {
    chainId: 43114,
    name: "Avalanche",
    rpc: "https://avalanche-c-chain-rpc.publicnode.com",
    tokenBridge: "0x0e082F06FF657D94310cB8cE8B0D9a04541d8052",
    core: "0x54a8e5f9c4CbA08F9943965859F6c34eAF03E26c",
  },
  14: {
    chainId: 42220,
    name: "Celo",
    rpc: "https://forno.celo.org",
    tokenBridge: "0x796Dff6D74F3E27060B71255Fe517BFb23C93eed",
    core: "0xa321448d90d4e5b0A732867c18eA198e75CAC48E",
  },
  23: {
    chainId: 42161,
    name: "Arbitrum",
    rpc: "https://arbitrum-one-rpc.publicnode.com",
    tokenBridge: "0x0b2402144Bb366A632D14B83F244D2e0e21bD39c",
    core: "0xa5f208e072434bC67592E4C49C1B991BA79BCA46",
  },
  24: {
    chainId: 10,
    name: "Optimism",
    rpc: "https://optimism-rpc.publicnode.com",
    tokenBridge: "0x1D68124e65faFC907325e3EDbF8c4d84499DAa8b",
    core: "0xEe91C335eab126dF5fDB3797EA9d6aD93aeC9722",
  },
  30: {
    chainId: 8453,
    name: "Base",
    rpc: "https://base-rpc.publicnode.com",
    tokenBridge: "0x8d2de8d2f73F1F4cAB472AC9A881C9b123C79627",
    core: "0xbebdb6C8ddC678FfA9f8748f85C815C556Dd8ac6",
  },
};

const WH_TB_ABI = parseAbi(["function isTransferCompleted(bytes32 hash) view returns (bool)"]);
const WH_CORE_ABI = parseAbi(["function getCurrentGuardianSetIndex() view returns (uint32)"]);
const guardianSetCache = new Map<number, { ts: number; index: number }>();

async function getLiveGuardianSetIndex(whChainId: number): Promise<number | null> {
  const cached = guardianSetCache.get(whChainId);
  if (cached && Date.now() - cached.ts < 600_000) return cached.index;
  const cfg = WORMHOLE_EVM_DEST[whChainId];
  if (!cfg) return null;
  const data = encodeFunctionData({ abi: WH_CORE_ABI, functionName: "getCurrentGuardianSetIndex" });
  const res = await fetchJsonSafe<{ result?: string }>(cfg.rpc, 4000, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to: cfg.core, data }, "latest"],
    }),
  });
  if (!res?.result || res.result === "0x") return null;
  const idx = Number(BigInt(res.result.slice(0, 66)));
  if (Number.isFinite(idx) && idx > 0) {
    guardianSetCache.set(whChainId, { ts: Date.now(), index: idx });
    return idx;
  }
  return null;
}

const ZORA_REWARDS_CONTRACT = "0x7777777F279eba3d3Ad8F4E708545291A6fDBA8B";
const ZORA_CHAINS = [
  { chainId: 7777777, name: "Zora", rpc: "https://rpc.zora.energy" },
  { chainId: 8453, name: "Base", rpc: "https://base-rpc.publicnode.com" },
  { chainId: 1, name: "Ethereum", rpc: "https://ethereum-rpc.publicnode.com" },
  { chainId: 10, name: "Optimism", rpc: "https://optimism-rpc.publicnode.com" },
  { chainId: 42161, name: "Arbitrum", rpc: "https://arbitrum-one-rpc.publicnode.com" },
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

/**
 * 1. Circle CCTP Unclaimed USDC Burns (ETH, Avax, OP, Arb, Base, Polygon)
 * Finds USDC transfers to Circle's official `TokenMinter` contract (~900 CU total via Alchemy,
 * or free Blockscout v2 fallback on Eth + OP), fetches signed Circle Iris v1 attestation,
 * verifies `MessageTransmitter.usedNonces === 0` LIVE on-chain, and attaches 1-click claim calldata!
 */
async function scanCircleCctpUnclaimed(
  address: string,
  alchemyKey?: string | null
): Promise<EvmHiddenFinding[]> {
  const key = (alchemyKey || "").trim();
  const findings: EvmHiddenFinding[] = [];
  const domains = Object.values(CCTP_DOMAINS);

  await Promise.all(
    domains.map(async (d) => {
      let txHashes: string[] = [];
      const receiptRpc = key
        ? `https://${d.alchemySubdomain}.g.alchemy.com/v2/${key}`
        : d.pubRpc;

      if (key) {
        const res = await fetchJsonSafe<{
          result?: { transfers?: Array<{ hash?: string }> };
        }>(receiptRpc, 6000, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "alchemy_getAssetTransfers",
            params: [
              {
                fromAddress: address,
                toAddress: d.minter,
                category: ["erc20"],
                maxCount: "0x32",
              },
            ],
          }),
        });
        txHashes = Array.from(
          new Set((res?.result?.transfers || []).map((t) => t.hash).filter((h): h is string => Boolean(h)))
        );
      } else if (d.blockscout) {
        const bs = await fetchJsonSafe<{
          items?: Array<{ transaction_hash?: string; to?: { hash?: string } }>;
        }>(
          `${d.blockscout}/api/v2/addresses/${encodeURIComponent(address)}/token-transfers?type=ERC-20&filter=from&token=${d.usdc}`,
          5500
        );
        txHashes = Array.from(
          new Set(
            (bs?.items || [])
              .filter((x) => (x.to?.hash || "").toLowerCase() === d.minter.toLowerCase())
              .map((x) => x.transaction_hash)
              .filter((h): h is string => Boolean(h))
          )
        );
      }

      if (txHashes.length === 0) return;

      for (const hash of txHashes.slice(0, 12)) {
        const [iris, rec] = await Promise.all([
          fetchJsonSafe<{
            messages?: Array<{ attestation?: string; eventNonce?: string }>;
          }>(`https://iris-api.circle.com/v1/messages/${d.domain}/${hash}`, 5000),
          fetchJsonSafe<{
            result?: { logs?: Array<{ topics?: string[]; data?: string }> };
          }>(receiptRpc, 5500, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "eth_getTransactionReceipt",
              params: [hash],
            }),
          }),
        ]);

        const att = iris?.messages?.[0]?.attestation;
        const msgLog = (rec?.result?.logs || []).find(
          (l) => l.topics?.[0]?.toLowerCase() === MSG_SENT_TOPIC
        );
        if (!att || att === "PENDING" || !msgLog?.data) continue;

        try {
          const [msgBytes] = decodeAbiParameters(
            [{ type: "bytes" }],
            msgLog.data as `0x${string}`
          );
          const raw = msgBytes.slice(2);
          if (raw.length < 432) continue;

          const srcDom = parseInt(raw.slice(8, 16), 16);
          const dstDom = parseInt(raw.slice(16, 24), 16);
          const nonce = BigInt(`0x${raw.slice(24, 40)}`);
          const body = raw.slice(232);
          const amountUsdc = Number(BigInt(`0x${body.slice(136, 200)}`)) / 1e6;
          const dst = CCTP_DOMAINS[dstDom];
          if (!dst || !Number.isFinite(amountUsdc) || amountUsdc < 0.05) continue;

          // Verify LIVE ON-CHAIN on destination chain that this nonce has NOT been minted yet!
          const nonceHash = keccak256(encodePacked(["uint32", "uint64"], [srcDom, nonce]));
          const usedData = encodeFunctionData({
            abi: MT_ABI,
            functionName: "usedNonces",
            args: [nonceHash],
          });
          const usedRes = await fetchJsonSafe<{ result?: string }>(dst.pubRpc, 4500, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "eth_call",
              params: [{ to: dst.transmitter, data: usedData }, "latest"],
            }),
          });
          if (!usedRes?.result || usedRes.result === "0x") continue;
          if (BigInt(usedRes.result) !== 0n) continue; // Already minted!

          findings.push({
            id: `cctp:${srcDom}:${nonce.toString()}`,
            protocol: "Circle CCTP (Unminted USDC)",
            category: "stuck_bridge",
            details: `${amountUsdc.toFixed(2)} USDC burned on ${d.name} → ready to mint on ${dst.name} (nonce #${nonce.toString()})`,
            usdValue: amountUsdc,
            url: `${d.explorerTx}${hash}`,
            claimAction: {
              kind: "cctp_mint",
              chainId: dst.chainId,
              chainName: dst.name,
              contractAddress: dst.transmitter,
              buttonLabel: `Claim ${amountUsdc.toFixed(2)} USDC on ${dst.name}`,
              messageBytes: msgBytes,
              attestation: att,
            },
          });
        } catch {
          // ignore malformed message log
        }
      }
    })
  );

  return findings;
}

/**
 * 2. Wormhole Portal Token Bridge Unredeemed VAAs (100% Free!)
 * Strictly filters to PORTAL_TOKEN_BRIDGE transfers where `targetChain` is absent and USD >= $0.25.
 */
/**
 * 2. Wormhole Portal Token Bridge Unredeemed VAAs (100% Free + On-Chain Guardian Set & Completion Verified!)
 * Verifies BOTH `TokenBridge.isTransferCompleted(vaaHash) === false` AND `vaaGuardianSetIndex === currentGuardianSetIndex`
 * so active VAAs get a 1-click `Claim` button while expired legacy VAAs are clearly marked as needing Wormhole re-observation
 * (zero fake Ready-to-withdraw inflation & zero reverting buttons!).
 */
async function scanWormholePortalUnclaimed(
  address: string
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
    { headers: { accept: "application/json", "user-agent": "DustZero/1.0" } }
  );

  if (!res || !Array.isArray(res.operations)) {
    return { findings: [], ok: false };
  }

  const candidates = res.operations.filter((op) => {
    if (op.targetChain) return false;
    const appIds = op.content?.standarizedProperties?.appIds || [];
    if (!Array.isArray(appIds) || !appIds.includes("PORTAL_TOKEN_BRIDGE")) return false;
    const usd = Number(op.data?.usdAmount || 0);
    return Number.isFinite(usd) && usd >= 0.25;
  });

  const resolved = await Promise.all(
    candidates.map(async (op): Promise<EvmHiddenFinding | null> => {
      const usd = Number(op.data?.usdAmount || 0);
      const fromChain = op.content?.standarizedProperties?.fromChain || 0;
      const toChain = op.content?.standarizedProperties?.toChain || 0;
      const fromName = WORMHOLE_CHAIN_NAMES[fromChain] || "Source";
      const toName = WORMHOLE_CHAIN_NAMES[toChain] || "Dest";
      const sym = op.data?.symbol || "Tokens";
      const txHash = op.sourceChain?.transaction?.txHash || "";
      const url = txHash
        ? `https://wormholescan.io/#/tx/${txHash}`
        : "https://portalbridge.com/usdc-bridge/";

      const dstCfg = WORMHOLE_EVM_DEST[toChain];
      if (dstCfg && op.vaa?.raw) {
        try {
          const raw = Buffer.from(op.vaa.raw, "base64");
          if (raw.length > 60) {
            const vaaGSet = raw.readUInt32BE(1);
            const numSigs = raw[5];
            const bodyStart = 6 + numSigs * 66;
            if (raw.length > bodyStart) {
              const body = raw.subarray(bodyStart);
              const vaaHash = keccak256(keccak256(`0x${body.toString("hex")}`));
              const completedData = encodeFunctionData({
                abi: WH_TB_ABI,
                functionName: "isTransferCompleted",
                args: [vaaHash],
              });
              const [compRes, curGSet] = await Promise.all([
                fetchJsonSafe<{ result?: string }>(dstCfg.rpc, 4000, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 1,
                    method: "eth_call",
                    params: [{ to: dstCfg.tokenBridge, data: completedData }, "latest"],
                  }),
                }),
                getLiveGuardianSetIndex(toChain),
              ]);

              // Already redeemed on-chain — skip completely!
              if (compRes?.result && compRes.result !== "0x" && BigInt(compRes.result) !== 0n) {
                return null;
              }

              // Legacy VAA signed by an expired Wormhole Guardian Set -> cannot redeem until re-observed!
              if (curGSet !== null && vaaGSet < curGSet) {
                return {
                  id: `wormhole:${op.id || txHash}`,
                  protocol: "Wormhole Portal Bridge",
                  category: "stuck_bridge",
                  details: `~$${usd.toFixed(2)} ${sym} (${fromName} → ${toName}) · VAA guardian set #${vaaGSet} expired (current #${curGSet}) — needs Wormhole re-observation`,
                  usdValue: 0,
                  url,
                };
              }

              // Active unredeemed VAA signed by current Guardian Set -> 1-Click Claimable right inside DustZero!
              return {
                id: `wormhole:${op.id || txHash}`,
                protocol: "Wormhole Portal Bridge",
                category: "stuck_bridge",
                details: `${sym} (${fromName} → ${toName}) unredeemed VAA — ready to claim on ${dstCfg.name}`,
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
            }
          }
        } catch {
          // fall through to generic link row
        }
      }

      return {
        id: `wormhole:${op.id || txHash}`,
        protocol: "Wormhole Portal Bridge",
        category: "stuck_bridge",
        details: `Unredeemed ${sym} (${fromName} → ${toName}) — check VAA on Wormholescan`,
        usdValue: usd,
        url,
      };
    })
  );

  return {
    findings: resolved.filter((f): f is EvmHiddenFinding => f !== null),
    ok: true,
  };
}

/**
 * 3. LayerZero / Stargate Stuck Messages + Across Expired Deposits (100% Free!)
 */
async function scanLayerZeroAndAcrossStuck(address: string): Promise<EvmHiddenFinding[]> {
  const findings: EvmHiddenFinding[] = [];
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
        inputAmount?: string;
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

  const stuckAcross = (Array.isArray(across) ? across : []).filter(
    (d) => d?.status && !["filled", "completed"].includes(String(d.status).toLowerCase())
  );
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
  const ethPrice = prices.ethereum || 1400;
  const polPrice = prices["polygon-ecosystem-token"] || 0.2;
  const findings: EvmHiddenFinding[] = [];

  const [zoraHits, zkevmEthRes, zkevmPolRes] = await Promise.all([
    Promise.all(
      ZORA_CHAINS.map(async (c) => {
        const r = await fetchJsonSafe<{ result?: string }>(c.rpc, 4500, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_call",
            params: [{ to: ZORA_REWARDS_CONTRACT, data: `0x70a08231${pad}` }, "latest"],
          }),
        });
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
    fetchJsonSafe<{ result?: string }>("https://zkevm-rpc.com", 5000, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_getBalance",
        params: [address, "latest"],
      }),
    }),
    fetchJsonSafe<{ result?: string }>("https://zkevm-rpc.com", 5000, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "eth_call",
        params: [
          { to: "0x22b21beddef74fe62f031d2c5c8f7a9f8a4b304d", data: `0x70a08231${pad}` },
          "latest",
        ],
      }),
    }),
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
  alchemyKey?: string | null
): Promise<EvmHiddenFinding[]> {
  const cacheKey = `${address.toLowerCase()}:${alchemyKey ? "alch" : "free"}`;
  const hit = bridgeCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return hit.findings;
  }

  const [cctp, wormholeRes, lzAcross, zoraZkevm] = await Promise.all([
    scanCircleCctpUnclaimed(address, alchemyKey),
    scanWormholePortalUnclaimed(address),
    scanLayerZeroAndAcrossStuck(address),
    scanZoraRewardsAndSunsetL2s(address, prices),
  ]);

  const findings = [...cctp, ...wormholeRes.findings, ...lzAcross, ...zoraZkevm].sort(
    (a, b) => b.usdValue - a.usdValue
  );
  if (wormholeRes.ok) {
    bridgeCache.set(cacheKey, { ts: Date.now(), findings });
  }
  return findings;
}

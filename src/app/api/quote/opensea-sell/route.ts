import { NextRequest, NextResponse } from "next/server";
import { encodeFunctionData, type Abi } from "viem";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OPENSEA_CONDUIT = "0x1E0049783F008A0085193E00003D00cd54003c71";
// Canonical OpenSea Seaport 1.5 / 1.6 contract addresses (prevents arbitrary `to` redirection)
const ALLOWED_SEAPORT_CONTRACTS = new Set([
  "0x0000000000000068f116a894984e2db1123eb395", // Seaport 1.6
  "0x00000000000000adc04c56bf30ac9d3c0aaf14dc", // Seaport 1.5
  "0x00000000000001ad428e4906ae43d8f9852d0dd6", // Seaport 1.4
]);

const CHAIN_RPC: Record<string, string> = {
  ethereum: "https://ethereum-rpc.publicnode.com",
  base: "https://base-rpc.publicnode.com",
  arbitrum: "https://arbitrum-one-rpc.publicnode.com",
  optimism: "https://optimism-rpc.publicnode.com",
  matic: "https://polygon-bor-rpc.publicnode.com",
  avalanche: "https://avalanche-c-chain-rpc.publicnode.com",
  blast: "https://blast-rpc.publicnode.com",
  zora: "https://rpc.zora.energy",
};

const SEAPORT_ORDER_COMPONENTS = [
  { name: "offerer", type: "address" },
  { name: "zone", type: "address" },
  {
    name: "offer",
    type: "tuple[]",
    components: [
      { name: "itemType", type: "uint8" },
      { name: "token", type: "address" },
      { name: "identifierOrCriteria", type: "uint256" },
      { name: "startAmount", type: "uint256" },
      { name: "endAmount", type: "uint256" },
    ],
  },
  {
    name: "consideration",
    type: "tuple[]",
    components: [
      { name: "itemType", type: "uint8" },
      { name: "token", type: "address" },
      { name: "identifierOrCriteria", type: "uint256" },
      { name: "startAmount", type: "uint256" },
      { name: "endAmount", type: "uint256" },
      { name: "recipient", type: "address" },
    ],
  },
  { name: "orderType", type: "uint8" },
  { name: "startTime", type: "uint256" },
  { name: "endTime", type: "uint256" },
  { name: "zoneHash", type: "bytes32" },
  { name: "salt", type: "uint256" },
  { name: "conduitKey", type: "bytes32" },
  { name: "totalOriginalConsiderationItems", type: "uint256" },
] as const;

const ADVANCED_ORDER_TYPE = {
  name: "advancedOrder",
  type: "tuple",
  components: [
    { name: "parameters", type: "tuple", components: SEAPORT_ORDER_COMPONENTS },
    { name: "numerator", type: "uint120" },
    { name: "denominator", type: "uint120" },
    { name: "signature", type: "bytes" },
    { name: "extraData", type: "bytes" },
  ],
} as const;

const CRITERIA_RESOLVER_TYPE = {
  name: "criteriaResolvers",
  type: "tuple[]",
  components: [
    { name: "orderIndex", type: "uint256" },
    { name: "side", type: "uint8" },
    { name: "index", type: "uint256" },
    { name: "identifier", type: "uint256" },
    { name: "criteriaProof", type: "bytes32[]" },
  ],
} as const;

const FULFILLMENT_TYPE = {
  name: "fulfillments",
  type: "tuple[]",
  components: [
    {
      name: "offerComponents",
      type: "tuple[]",
      components: [
        { name: "orderIndex", type: "uint256" },
        { name: "itemIndex", type: "uint256" },
      ],
    },
    {
      name: "considerationComponents",
      type: "tuple[]",
      components: [
        { name: "orderIndex", type: "uint256" },
        { name: "itemIndex", type: "uint256" },
      ],
    },
  ],
} as const;

const SEAPORT_ABI: Abi = [
  {
    name: "matchAdvancedOrders",
    type: "function",
    stateMutability: "payable",
    inputs: [
      { ...ADVANCED_ORDER_TYPE, name: "orders", type: "tuple[]" },
      CRITERIA_RESOLVER_TYPE,
      FULFILLMENT_TYPE,
      { name: "recipient", type: "address" },
    ],
    outputs: [],
  },
  {
    name: "fulfillAdvancedOrder",
    type: "function",
    stateMutability: "payable",
    inputs: [
      ADVANCED_ORDER_TYPE,
      CRITERIA_RESOLVER_TYPE,
      { name: "fulfillerConduitKey", type: "bytes32" },
      { name: "recipient", type: "address" },
    ],
    outputs: [],
  },
];

function normalizeOrder(o: Record<string, unknown>) {
  const p = (o.parameters || {}) as Record<string, unknown>;
  const offer = ((p.offer || []) as Array<Record<string, unknown>>).map((it) => ({
    itemType: Number(it.itemType),
    token: String(it.token) as `0x${string}`,
    identifierOrCriteria: BigInt(String(it.identifierOrCriteria ?? "0")),
    startAmount: BigInt(String(it.startAmount ?? "0")),
    endAmount: BigInt(String(it.endAmount ?? "0")),
  }));
  const consideration = ((p.consideration || []) as Array<Record<string, unknown>>).map((it) => ({
    itemType: Number(it.itemType),
    token: String(it.token) as `0x${string}`,
    identifierOrCriteria: BigInt(String(it.identifierOrCriteria ?? "0")),
    startAmount: BigInt(String(it.startAmount ?? "0")),
    endAmount: BigInt(String(it.endAmount ?? "0")),
    recipient: String(it.recipient) as `0x${string}`,
  }));
  return {
    parameters: {
      offerer: String(p.offerer) as `0x${string}`,
      zone: String(p.zone) as `0x${string}`,
      offer,
      consideration,
      orderType: Number(p.orderType),
      startTime: BigInt(String(p.startTime ?? "0")),
      endTime: BigInt(String(p.endTime ?? "0")),
      zoneHash: String(p.zoneHash) as `0x${string}`,
      salt: BigInt(String(p.salt ?? "0")),
      conduitKey: String(p.conduitKey) as `0x${string}`,
      totalOriginalConsiderationItems: BigInt(
        String(p.totalOriginalConsiderationItems ?? consideration.length)
      ),
    },
    numerator: BigInt(String(o.numerator ?? 1)),
    denominator: BigInt(String(o.denominator ?? 1)),
    signature: (String(o.signature || "0x") || "0x") as `0x${string}`,
    extraData: (String(o.extraData || "0x") || "0x") as `0x${string}`,
  };
}

function normalizeCriteriaResolvers(arr: unknown) {
  return ((Array.isArray(arr) ? arr : []) as Array<Record<string, unknown>>).map((r) => ({
    orderIndex: BigInt(String(r.orderIndex ?? 0)),
    side: Number(r.side ?? 1),
    index: BigInt(String(r.index ?? 0)),
    identifier: BigInt(String(r.identifier ?? 0)),
    criteriaProof: ((Array.isArray(r.criteriaProof) ? r.criteriaProof : []) as string[]).map(
      (p) => p as `0x${string}`
    ),
  }));
}

function normalizeFulfillments(arr: unknown) {
  return ((Array.isArray(arr) ? arr : []) as Array<Record<string, unknown>>).map((f) => ({
    offerComponents: ((f.offerComponents || []) as Array<Record<string, unknown>>).map((c) => ({
      orderIndex: BigInt(String(c.orderIndex ?? 0)),
      itemIndex: BigInt(String(c.itemIndex ?? 0)),
    })),
    considerationComponents: (
      (f.considerationComponents || []) as Array<Record<string, unknown>>
    ).map((c) => ({
      orderIndex: BigInt(String(c.orderIndex ?? 0)),
      itemIndex: BigInt(String(c.itemIndex ?? 0)),
    })),
  }));
}

async function checkIsApprovedForAll(
  rpcUrl: string,
  nftContract: string,
  owner: string,
  operator: string
): Promise<boolean> {
  const ownerPad = owner.toLowerCase().slice(2).padStart(64, "0");
  const opPad = operator.toLowerCase().slice(2).padStart(64, "0");
  try {
    const r = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: nftContract, data: `0xe985e9c5${ownerPad}${opPad}` }, "latest"],
      }),
      signal: AbortSignal.timeout(3500),
      cache: "no-store",
    });
    if (!r.ok) return false;
    const j = (await r.json()) as { result?: string };
    return Boolean(j.result && BigInt(j.result.slice(0, 66)) === 1n);
  } catch {
    return false;
  }
}

/**
 * Server-side 1-Click OpenSea v2 Instant-Sell Transaction Builder.
 * Keeps OPENSEA_API_KEY strictly server-side, requests signed Seaport 1.6 fulfillment
 * data, ABI-encodes ready-to-sign calldata via viem, and checks ERC-721 conduit approval.
 */
export async function POST(req: NextRequest) {
  const ip = extractClientIp(req.headers);
  const rl = await checkRateLimit(`os-sell:${ip}`);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const osKey =
    req.headers.get("x-user-opensea-key")?.trim() ||
    process.env.OPENSEA_API_KEY?.trim() ||
    "";
  if (!osKey) {
    return NextResponse.json(
      { error: "OpenSea API key is not configured on this server." },
      { status: 400 }
    );
  }

  let body: {
    orderHash?: string;
    chain?: string;
    protocolAddress?: string;
    fulfillerAddress?: string;
    contractAddress?: string;
    tokenId?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { orderHash, chain, protocolAddress, fulfillerAddress, contractAddress, tokenId } = body;
  if (
    !orderHash ||
    !/^0x[a-fA-F0-9]{64}$/.test(orderHash) ||
    !chain ||
    !CHAIN_RPC[chain] ||
    !protocolAddress ||
    !ALLOWED_SEAPORT_CONTRACTS.has(protocolAddress.toLowerCase()) ||
    !fulfillerAddress ||
    !contractAddress ||
    !tokenId ||
    !/^\d{1,80}$/.test(String(tokenId)) ||
    !/^0x[a-fA-F0-9]{40}$/.test(fulfillerAddress) ||
    !/^0x[a-fA-F0-9]{40}$/.test(contractAddress)
  ) {
    return NextResponse.json(
      { error: "Missing or invalid OpenSea fulfillment parameters" },
      { status: 400 }
    );
  }

  try {
    const [osRes, alreadyApproved] = await Promise.all([
      fetch("https://api.opensea.io/api/v2/offers/fulfillment_data", {
        method: "POST",
        headers: {
          "x-api-key": osKey,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          offer: {
            hash: orderHash,
            chain,
            protocol_address: protocolAddress,
          },
          fulfiller: { address: fulfillerAddress },
          consideration: {
            asset_contract_address: contractAddress,
            token_id: String(tokenId),
          },
        }),
        signal: AbortSignal.timeout(7000),
        cache: "no-store",
      }),
      checkIsApprovedForAll(CHAIN_RPC[chain], contractAddress, fulfillerAddress, OPENSEA_CONDUIT),
    ]);

    const osJson = (await osRes.json()) as {
      errors?: string[];
      protocol?: string;
      fulfillment_data?: {
        transaction?: {
          function?: string;
          to?: string;
          value?: string | number;
          input_data?: Record<string, unknown>;
        };
      };
    };

    if (!osRes.ok || !osJson?.fulfillment_data?.transaction) {
      return NextResponse.json(
        { error: osJson?.errors?.[0] || "Offer is no longer active or eligible" },
        { status: 400 }
      );
    }

    const tx = osJson.fulfillment_data.transaction;
    if (!tx.to || !ALLOWED_SEAPORT_CONTRACTS.has(String(tx.to).toLowerCase())) {
      return NextResponse.json(
        { error: "OpenSea returned an unverified settlement contract address." },
        { status: 400 }
      );
    }
    const fn = String(tx.function || "");
    const input = tx.input_data || {};

    let data: `0x${string}`;
    const expectedSeller = fulfillerAddress.toLowerCase();
    if (fn.startsWith("matchAdvancedOrders")) {
      const orders = ((input.orders || []) as Array<Record<string, unknown>>).map(normalizeOrder);
      const criteriaResolvers = normalizeCriteriaResolvers(input.criteriaResolvers);
      const fulfillments = normalizeFulfillments(input.fulfillments);
      const recipient = String(input.recipient || fulfillerAddress) as `0x${string}`;

      // Verify Seaport matchAdvancedOrders routes currency consideration payout directly to fulfillerAddress
      if (recipient.toLowerCase() !== expectedSeller) {
        return NextResponse.json(
          { error: "Seaport fulfillment recipient does not match seller wallet." },
          { status: 400 }
        );
      }
      const hasSellerPayout = orders.some((o) =>
        o.parameters.consideration.some(
          (c) =>
            (c.itemType === 0 || c.itemType === 1) &&
            c.recipient.toLowerCase() === expectedSeller &&
            c.startAmount > 0n &&
            c.endAmount > 0n
        )
      );
      if (!hasSellerPayout) {
        return NextResponse.json(
          { error: "Seaport order consideration does not include a payout to the seller." },
          { status: 400 }
        );
      }

      data = encodeFunctionData({
        abi: SEAPORT_ABI,
        functionName: "matchAdvancedOrders",
        args: [orders, criteriaResolvers, fulfillments, recipient],
      });
    } else if (fn.startsWith("fulfillAdvancedOrder")) {
      const adv = normalizeOrder((input.advancedOrder || {}) as Record<string, unknown>);
      const criteriaResolvers = normalizeCriteriaResolvers(input.criteriaResolvers);
      const conduitKey = String(input.fulfillerConduitKey || "0x" + "0".repeat(64)) as `0x${string}`;
      const recipient = String(input.recipient || fulfillerAddress) as `0x${string}`;

      // Verify Seaport fulfillAdvancedOrder sends positive net currency payout to fulfillerAddress
      if (recipient.toLowerCase() !== expectedSeller) {
        return NextResponse.json(
          { error: "Seaport fulfillment recipient does not match seller wallet." },
          { status: 400 }
        );
      }
      const currencyOffer = adv.parameters.offer.filter(
        (it) => (it.itemType === 0 || it.itemType === 1) && it.startAmount > 0n && it.endAmount > 0n
      );
      const explicitSellerConsideration = adv.parameters.consideration.some(
        (c) =>
          (c.itemType === 0 || c.itemType === 1) &&
          c.recipient.toLowerCase() === expectedSeller &&
          c.startAmount > 0n &&
          c.endAmount > 0n
      );
      const hasNetOfferPayout = currencyOffer.some((offerItem) => {
        const feeTaken = adv.parameters.consideration
          .filter(
            (c) =>
              c.itemType === offerItem.itemType &&
              c.token.toLowerCase() === offerItem.token.toLowerCase() &&
              c.recipient.toLowerCase() !== expectedSeller
          )
          .reduce((sum, c) => sum + (c.startAmount > c.endAmount ? c.startAmount : c.endAmount), 0n);
        const minOffer = offerItem.startAmount < offerItem.endAmount ? offerItem.startAmount : offerItem.endAmount;
        return minOffer > feeTaken;
      });
      if (!explicitSellerConsideration && !hasNetOfferPayout) {
        return NextResponse.json(
          { error: "Seaport order does not deliver a positive payout to the seller." },
          { status: 400 }
        );
      }

      data = encodeFunctionData({
        abi: SEAPORT_ABI,
        functionName: "fulfillAdvancedOrder",
        args: [adv, criteriaResolvers, conduitKey, recipient],
      });
    } else {
      return NextResponse.json(
        { error: `Unsupported Seaport entrypoint: ${fn.slice(0, 40)}` },
        { status: 400 }
      );
    }

    return NextResponse.json({
      to: tx.to,
      data,
      value: tx.value ? `0x${BigInt(String(tx.value)).toString(16)}` : "0x0",
      protocol: osJson.protocol || "seaport1.6",
      conduitAddress: OPENSEA_CONDUIT,
      needsApproval: !alreadyApproved,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to build OpenSea fulfillment tx" },
      { status: 500 }
    );
  }
}

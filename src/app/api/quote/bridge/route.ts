import { NextRequest, NextResponse } from "next/server";
import { LAYERSWAP_API_URL, RELAY_API_URL } from "@/config/chains";
import { FEE_CONFIG, hasIntegratorFee } from "@/config/fees";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/;
// Canonical Gas.zip v2 deposit routers (Direct Deposit v2 + Contract Deposit v2)
const ALLOWED_GASZIP_ROUTERS = new Set([
  "0x391e7c679d29bd940d63be94ad22a25d25b5a604",
  "0x2a37d63eadfe4b4682a3c28c1c2cd4f109cc2762",
]);

function safeBigInt(val: unknown): bigint {
  try {
    const s = String(val ?? "0").trim();
    if (!/^\d+$/.test(s)) return 0n;
    return BigInt(s);
  } catch {
    return 0n;
  }
}

/**
 * Unified Bridge & Cross-Chain Quote Endpoint
 * Supports:
 * - provider="relay": EVM -> EVM instant cross-chain swaps/bridges via Relay /quote/v3
 *   (when RELAY_API_KEY is configured, ahead of /quote/v2 throttling on Jan 9, 2027) or
 *   keyless /quote/v2, with automatic LI.FI /v1/quote and Gas.zip v2 fallback!
 * - provider="layerswap": Starknet (USDC/ETH/USDT) -> Arbitrum/Base ETH via Layerswap v2
 */
export async function POST(req: NextRequest) {
  const ip = extractClientIp(req.headers);
  const rl = await checkRateLimit(`quote:${ip}`);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const provider = String(body.provider || "relay");

  if (["relay", "relay-only", "lifi", "gas.zip"].includes(provider)) {
    const user = String(body.user || "").trim();
    const recipient = String(body.recipient || user).trim();
    const originChainId = Number(body.originChainId);
    const destinationChainId = Number(body.destinationChainId || 42161);
    const originCurrency = String(
      body.originCurrency || "0x0000000000000000000000000000000000000000",
    ).trim();
    const destinationCurrency = String(
      body.destinationCurrency || "0x0000000000000000000000000000000000000000",
    ).trim();
    const amountBig = safeBigInt(body.amount);

    if (
      !EVM_ADDR_RE.test(user) ||
      !EVM_ADDR_RE.test(recipient) ||
      !EVM_ADDR_RE.test(originCurrency) ||
      !EVM_ADDR_RE.test(destinationCurrency) ||
      !Number.isInteger(originChainId) ||
      originChainId <= 0 ||
      !Number.isInteger(destinationChainId) ||
      destinationChainId <= 0 ||
      amountBig <= 0n ||
      amountBig >= 2n ** 256n
    ) {
      return NextResponse.json(
        { error: "Invalid EVM user, recipient, chain ID, or amount" },
        { status: 400 },
      );
    }

    const amount = amountBig.toString();
    const relayApiKey = (process.env.RELAY_API_KEY || "").trim();
    const payload: Record<string, unknown> = {
      user,
      recipient,
      originChainId,
      destinationChainId,
      originCurrency,
      destinationCurrency,
      amount,
      tradeType: "EXACT_INPUT",
    };

    // Relay supports native `appFees` baked directly into the bridge quote (0 extra popups!)
    if (hasIntegratorFee("evm")) {
      payload.appFees = [
        {
          recipient: FEE_CONFIG.treasury.evm,
          fee: String(FEE_CONFIG.integratorFeeBps),
        },
      ];
    }

    const isValidRelayQuote = (json: Record<string, unknown> | null): boolean => {
      if (!json || !Array.isArray(json.steps) || json.steps.length === 0) return false;
      const d = json.details as
        | {
            sender?: string;
            recipient?: string;
            currencyIn?: { amount?: string; currency?: { chainId?: unknown; address?: string } };
            currencyOut?: { currency?: { chainId?: unknown; address?: string } };
          }
        | undefined;
      return Boolean(
        d?.sender?.toLowerCase() === user.toLowerCase() &&
          d?.recipient?.toLowerCase() === recipient.toLowerCase() &&
          d?.currencyIn?.amount === amount &&
          Number(d?.currencyIn?.currency?.chainId) === originChainId &&
          Number(d?.currencyOut?.currency?.chainId) === destinationChainId &&
          d?.currencyIn?.currency?.address?.toLowerCase() === originCurrency.toLowerCase() &&
          d?.currencyOut?.currency?.address?.toLowerCase() === destinationCurrency.toLowerCase(),
      );
    };

    const callRelayQuote = async (
      version: "v3" | "v2",
      apiKey?: string,
    ): Promise<{
      ok: boolean;
      status: number;
      json: Record<string, unknown> | null;
      error?: string;
    }> => {
      const headers: Record<string, string> = { "content-type": "application/json" };
      const reqPayload: Record<string, unknown> = { ...payload };
      if (apiKey) {
        headers["x-api-key"] = apiKey;
        reqPayload.referrer = FEE_CONFIG.integrators.lifi || "unbury";
      }
      const res = await fetch(`${RELAY_API_URL}/quote/${version}`, {
        method: "POST",
        headers,
        body: JSON.stringify(reqPayload),
        signal: AbortSignal.timeout(7000),
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok && isValidRelayQuote(json)) {
        return { ok: true, status: res.status, json };
      }
      const msg =
        typeof json?.message === "string" && json.message.trim()
          ? json.message.trim()
          : `Relay HTTP ${res.status}`;
      return { ok: false, status: res.status, json, error: msg };
    };

    // 1. Primary: Relay /quote/v3 (when RELAY_API_KEY is set, ahead of /quote/v2 throttling on
    //    Jan 9, 2027), with clean automatic fallback to keyless /quote/v2 when unset or v3 rejects auth.
    let relayError = "";
    if (provider === "relay" || provider === "relay-only") {
      try {
        let shouldTryV2 = !relayApiKey;
        if (relayApiKey) {
          const v3 = await callRelayQuote("v3", relayApiKey);
          if (v3.ok && v3.json) {
            return NextResponse.json({ ...v3.json, routeProvider: "relay" });
          }
          relayError = v3.error || `Relay HTTP ${v3.status}`;
          const errorCode = String(v3.json?.errorCode || "");
          if (
            v3.status === 401 ||
            v3.status === 403 ||
            v3.status === 404 ||
            errorCode === "UNAUTHORIZED_QUOTE" ||
            errorCode === "INVALID_REQUEST_PARAMS"
          ) {
            shouldTryV2 = true;
          }
        }
        if (shouldTryV2) {
          const v2 = await callRelayQuote("v2");
          if (v2.ok && v2.json) {
            return NextResponse.json({ ...v2.json, routeProvider: "relay" });
          }
          relayError = v2.error || relayError || `Relay HTTP ${v2.status}`;
        }
      } catch (e) {
        relayError = e instanceof Error ? e.message : "Relay unavailable";
      }
    }

    // 2. Automatic Fallback: LI.FI /v1/quote (zero API key, covers extra chains & pairs!)
    if (provider === "relay" || provider === "lifi")
      try {
        const qs = new URLSearchParams({
          fromChain: String(originChainId),
          toChain: String(destinationChainId),
          fromToken: originCurrency,
          toToken: destinationCurrency,
          fromAmount: amount,
          fromAddress: user,
          toAddress: recipient,
          integrator: FEE_CONFIG.integrators.lifi || "unbury",
        });
        if (Boolean(FEE_CONFIG.integrators.lifi) && hasIntegratorFee("evm")) {
          qs.set("fee", (FEE_CONFIG.integratorFeeBps / 10_000).toFixed(4));
        }
        const lifiRes = await fetch(`https://li.quest/v1/quote?${qs}`, {
          signal: AbortSignal.timeout(8000),
          cache: "no-store",
        });
        const lifi = await lifiRes.json();
        if (
          lifiRes.ok &&
          lifi?.transactionRequest?.to &&
          Number(lifi?.action?.fromChainId) === originChainId &&
          Number(lifi?.action?.toChainId) === destinationChainId &&
          lifi?.action?.toAddress?.toLowerCase() === recipient.toLowerCase() &&
          lifi?.action?.fromToken?.address?.toLowerCase() === originCurrency.toLowerCase() &&
          lifi?.action?.toToken?.address?.toLowerCase() === destinationCurrency.toLowerCase() &&
          lifi?.action?.fromAmount === amount
        ) {
          const steps: Array<{
            id: string;
            kind: string;
            items: Array<{ data: { to: string; data: string; value: string } }>;
          }> = [];

          // Include ERC-20 approval step if LI.FI specifies an approvalAddress
          const approvalAddress = lifi?.estimate?.approvalAddress as string | undefined;
          const isNativeOrigin =
            originCurrency.toLowerCase() === "0x0000000000000000000000000000000000000000";
          if (!isNativeOrigin && approvalAddress && EVM_ADDR_RE.test(approvalAddress)) {
            const spenderPad = approvalAddress.toLowerCase().replace(/^0x/, "").padStart(64, "0");
            const amtPad = amountBig.toString(16).padStart(64, "0");
            steps.push({
              id: "approve",
              kind: "transaction",
              items: [
                {
                  data: {
                    to: originCurrency,
                    data: `0x095ea7b3${spenderPad}${amtPad}`,
                    value: "0",
                  },
                },
              ],
            });
          }

          const txReq = lifi.transactionRequest;
          const txValue = txReq.value ? BigInt(txReq.value).toString() : "0";
          steps.push({
            id: "deposit",
            kind: "transaction",
            items: [
              {
                data: {
                  to: txReq.to,
                  ...{ chainId: txReq.chainId, from: txReq.from },
                  data: txReq.data || "0x",
                  value: txValue,
                },
              },
            ],
          });

          return NextResponse.json({
            routeProvider: `lifi:${lifi.tool || "bridge"}`,
            fees: {
              gas: {
                amountUsd: lifi.estimate?.gasCosts?.reduce(
                  (n: number, c: { amountUSD?: string }) => n + Number(c.amountUSD),
                  0,
                ),
              },
              app: {
                amountUsd: qs.has("fee")
                  ? Number(lifi.estimate?.fromAmountUSD) * Number(qs.get("fee"))
                  : 0,
              },
            },
            steps,
            details: {
              currencyOut: {
                amountUsd: Number(lifi?.estimate?.toAmountUSD || 0),
              },
            },
          });
        }
      } catch {
        // fall through to unified error
      }

    // 3. Automatic Micro-Dust Fallback: Gas.zip v2 (bridges sub-$2 native dust across Taiko/Gnosis/opBNB/Celo/etc.)
    const isNativeBoth =
      originCurrency.toLowerCase() === "0x0000000000000000000000000000000000000000" &&
      destinationCurrency.toLowerCase() === "0x0000000000000000000000000000000000000000" &&
      originChainId !== destinationChainId;
    if (isNativeBoth && (provider === "relay" || provider === "gas.zip")) {
      try {
        const gzUrl = `https://backend.gas.zip/v2/quotes/${originChainId}/${amount}/${destinationChainId}?from=${encodeURIComponent(user)}&to=${encodeURIComponent(recipient)}`;
        const gzRes = await fetch(gzUrl, {
          signal: AbortSignal.timeout(7000),
          cache: "no-store",
        });
        if (gzRes.ok) {
          const gz = (await gzRes.json()) as {
            quotes?: Array<{ usd?: number | string }>;
            contractDepositTxn?: { to?: string; data?: string; value?: string };
          };
          const dep = gz?.contractDepositTxn;
          const outUsd = Number(gz?.quotes?.[0]?.usd || 0);
          const recipientBytes = recipient.toLowerCase().slice(2);
          if (
            dep?.to &&
            EVM_ADDR_RE.test(dep.to) &&
            ALLOWED_GASZIP_ROUTERS.has(dep.to.toLowerCase()) &&
            typeof dep.data === "string" &&
            /^0x([0-9a-f]{2})+$/i.test(dep.data) &&
            dep.data.toLowerCase().includes(recipientBytes) &&
            outUsd >= 0.03
          ) {
            const txVal = dep.value ? BigInt(dep.value).toString() : amount;
            if (txVal === amount) {
              return NextResponse.json({
                routeProvider: "gas.zip",
                steps: [
                  {
                    id: "deposit",
                    kind: "transaction",
                    items: [
                      {
                        data: {
                          to: dep.to,
                          data: dep.data,
                          value: txVal,
                        },
                      },
                    ],
                  },
                ],
                details: {
                  currencyOut: {
                    amountUsd: outUsd,
                  },
                },
              });
            }
          }
        }
      } catch {
        // fall through to unified error
      }
    }

    return NextResponse.json(
      { error: relayError || "No bridge route available for this token/amount" },
      { status: 400 },
    );
  }

  if (provider === "layerswap") {
    const sourceToken = String(body.sourceToken || "USDC").trim();
    const destinationNetwork = String(body.destinationNetwork || "ARBITRUM_MAINNET").trim();
    const destinationToken = String(body.destinationToken || "ETH").trim();
    const amount = Number(body.amount || 0);
    const sourceAddress = String(body.sourceAddress || "").trim();
    const destinationAddress = String(body.destinationAddress || "").trim();
    const createSwap = Boolean(body.createSwap);

    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !/^[A-Z0-9._-]{2,20}$/i.test(sourceToken) ||
      !/^[A-Z0-9._-]{2,20}$/i.test(destinationToken) ||
      !/^[A-Z0-9_]{3,36}$/.test(destinationNetwork)
    ) {
      return NextResponse.json({ error: "Invalid Layerswap parameters" }, { status: 400 });
    }

    const headers: Record<string, string> = { "content-type": "application/json" };
    if (process.env.NEXT_PUBLIC_LAYERSWAP_API_KEY) {
      headers["X-LS-APIKEY"] = process.env.NEXT_PUBLIC_LAYERSWAP_API_KEY;
    }

    try {
      if (!createSwap) {
        const qs = new URLSearchParams({
          source_network: "STARKNET_MAINNET",
          source_token: sourceToken,
          destination_network: destinationNetwork,
          destination_token: destinationToken,
          amount: String(amount),
        });
        const res = await fetch(`${LAYERSWAP_API_URL}/quote?${qs}`, {
          headers,
          signal: AbortSignal.timeout(7000),
          cache: "no-store",
        });
        const json = await res.json();
        return NextResponse.json(json, { status: res.ok ? 200 : 400 });
      }

      if (!sourceAddress || !EVM_ADDR_RE.test(destinationAddress)) {
        return NextResponse.json(
          { error: "Valid Starknet source and Arbitrum 0x destination addresses are required" },
          { status: 400 },
        );
      }

      const res = await fetch(`${LAYERSWAP_API_URL}/swaps`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          source_network: "STARKNET_MAINNET",
          source_token: sourceToken,
          destination_network: destinationNetwork,
          destination_token: destinationToken,
          amount,
          source_address: sourceAddress,
          refund_address: sourceAddress,
          destination_address: destinationAddress,
          use_deposit_address: false,
        }),
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });
      const json = await res.json();
      return NextResponse.json(json, { status: res.ok ? 200 : 400 });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "Layerswap request failed" },
        { status: 502 },
      );
    }
  }

  return NextResponse.json({ error: "Unsupported provider" }, { status: 400 });
}

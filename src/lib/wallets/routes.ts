import { formatEther, isAddress, toHex, zeroAddress } from "viem";
import { gasCost, type Transfer } from "../cash-out";
import type { EIP1193Provider } from "./evm-connector";

type RouteInput = {
  user: string;
  recipient: string;
  originChainId: number;
  destinationChainId: number;
  originCurrency: string;
  amount: string;
};
type StepTx = { to: string; data?: string; value?: string; from?: string; chainId?: number };
type RouteQuote = {
  routeProvider: string;
  fees?: { gas?: { amountUsd?: string | number }; app?: { amountUsd?: string | number } };
  details: { currencyOut: { amountUsd: string | number } };
  steps: { id: string; kind: string; items: { data: StepTx }[] }[];
};
export type Route = {
  name: string;
  txs: Transfer[];
  gasUsd: number;
  outUsd: number;
  appUsd: number;
  netUsd: number;
};

const ETH_MAINNET_USDT = "0xdac17f958d2ee523a2206206994597c13d831ec7";

export function routeTransactions(quote: RouteQuote, input: RouteInput): Transfer[] {
  const native = input.originCurrency === zeroAddress;
  const isMainnetUsdt =
    input.originChainId === 1 && input.originCurrency.toLowerCase() === ETH_MAINNET_USDT;
  const expectedAmount = BigInt(input.amount);
  const txs: Transfer[] = [];
  const approvals: Array<{ spender: string; amount: bigint }> = [];
  let depositCount = 0;

  for (const step of quote.steps) {
    if (step.kind !== "transaction" || !step.items?.length) throw new Error("Unsupported route step.");
    for (const { data: tx } of step.items) {
      const data = tx.data || "0x";
      const value = BigInt(tx.value || "0");
      if (
        !isAddress(tx.to, { strict: false }) ||
        tx.to.toLowerCase() === zeroAddress ||
        (tx.chainId !== undefined && Number(tx.chainId) !== input.originChainId) ||
        (tx.from && tx.from.toLowerCase() !== input.user.toLowerCase()) ||
        !/^0x([0-9a-f]{2})*$/i.test(data) ||
        value < 0n
      )
        throw new Error("Inconsistent quote transaction.");
      if (step.id === "approve" || step.id === "approval") {
        if (
          native ||
          depositCount > 0 ||
          value !== 0n ||
          tx.to.toLowerCase() !== input.originCurrency.toLowerCase() ||
          !/^0x095ea7b30{24}[a-f0-9]{104}$/i.test(data)
        )
          throw new Error("Only exact token approvals are supported.");
        const spender = ("0x" + data.slice(34, 74)).toLowerCase();
        const approvedAmt = BigInt("0x" + data.slice(-64));
        if (approvals.length === 0) {
          const okFirst = approvedAmt === expectedAmount || (isMainnetUsdt && approvedAmt === 0n);
          if (!okFirst) throw new Error("Only exact token approvals are supported.");
        } else if (approvals.length === 1) {
          // Ethereum mainnet USDT requires approve(spender, 0) before approve(spender, exactAmount)
          const okReset =
            isMainnetUsdt &&
            approvals[0].amount === 0n &&
            approvals[0].spender === spender &&
            approvedAmt === expectedAmount;
          if (!okReset) throw new Error("Only exact token approvals are supported.");
        } else {
          throw new Error("Only exact token approvals are supported.");
        }
        approvals.push({ spender, amount: approvedAmt });
      } else if (
        step.id !== "deposit" ||
        depositCount > 0 ||
        value !== (native ? expectedAmount : 0n) ||
        /^0x(095ea7b3|a22cb465|23b872dd|a9059cbb)/i.test(data) ||
        tx.to.toLowerCase() === input.originCurrency.toLowerCase()
      ) {
        throw new Error("Unexpected deposit call.");
      } else {
        depositCount++;
      }
      txs.push({ from: input.user, to: tx.to, data, value: toHex(value) });
    }
  }

  const approvalsValid =
    approvals.length === 0 ||
    (approvals.length === 1 && approvals[0].amount === expectedAmount) ||
    (approvals.length === 2 &&
      isMainnetUsdt &&
      approvals[0].amount === 0n &&
      approvals[1].amount === expectedAmount &&
      approvals[0].spender === approvals[1].spender);

  if (
    depositCount !== 1 ||
    !approvalsValid ||
    txs.length < 1 ||
    txs.length > (isMainnetUsdt ? 3 : 2) ||
    quote.steps.at(-1)?.id !== "deposit"
  )
    throw new Error("Unexpected route sequence.");
  return txs;
}

export function rankRoutes(routes: Route[]) {
  return routes
    .filter(
      (r) =>
        r.gasUsd > 0 &&
        r.appUsd >= 0 &&
        r.netUsd > 0 &&
        [r.netUsd, r.gasUsd, r.appUsd].every(Number.isFinite),
    )
    .sort((a, b) => b.netUsd - a.netUsd);
}

export async function compareRoutes(wallet: EIP1193Provider, input: RouteInput, nativeUsd: number) {
  const providers = ["relay-only", "lifi"];
  if (input.originCurrency === zeroAddress && input.originChainId !== input.destinationChainId)
    providers.push("gas.zip");
  const quotes = await Promise.allSettled(
    providers.map(async (provider) => {
      const res = await fetch("/api/quote/bridge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...input, provider, destinationCurrency: zeroAddress }),
        signal: AbortSignal.timeout(11000),
      });
      if (!res.ok) throw new Error("No quote");
      const quote: RouteQuote = await res.json();
      const txs = routeTransactions(quote, input);
      const outUsd = Number(quote.details.currencyOut.amountUsd);
      const appUsd = Number(quote.fees?.app?.amountUsd ?? 0);
      let gasUsd = Number(quote.fees?.gas?.amountUsd || 0);
      // With an outstanding approval the deposit cannot yet be simulated.
      // Reserve its quoted gas plus the wallet estimate for the approval.
      if (txs.length > 1 && !(gasUsd > 0 && nativeUsd > 0)) throw new Error("Incomplete gas estimate");
      if(!(nativeUsd>0)) throw new Error("Missing gas token price");
      const localGas = Number(formatEther(await gasCost(wallet, txs[0], input.originChainId))) * nativeUsd;
      const approvalCount = txs.length - 1;
      gasUsd = approvalCount > 0 ? gasUsd + localGas * approvalCount : Math.max(localGas, gasUsd);
      // Both providers already subtract app and route fees from the output.
      return { name: quote.routeProvider, txs, gasUsd, appUsd, outUsd, netUsd: outUsd - gasUsd };
    }),
  );
  return rankRoutes(quotes.flatMap((q) => (q.status === "fulfilled" ? [q.value] : [])));
}

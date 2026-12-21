import {
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  maxUint256,
  parseUnits,
  toHex,
  zeroAddress,
} from "viem";
import { EVM_CHAINS, POPULAR_ERC20_BY_CHAIN } from "@/config/chains";
import type { EIP1193Provider } from "./wallets/evm-connector";

// These are supported sender networks. Only the exchange can confirm deposit availability.
export const cashNetworks = EVM_CHAINS.filter((c) => [1, 42161, 8453, 10, 56, 137].includes(c.id));
export function cashAssets(id: number) {
  const chain = cashNetworks.find((c) => c.id === id);
  if (!chain) throw new Error("Unsupported deposit network");
  return [
    { symbol: chain.nativeSymbol, address: null, decimals: 18 },
    ...POPULAR_ERC20_BY_CHAIN[id].filter((t) => t.symbol === "USDC" || t.symbol === "USDT"),
  ];
}
export function checkedRecipient(to: string, from: string) {
  if (!isAddress(to) || to.toLowerCase() === zeroAddress || to.toLowerCase() === from.toLowerCase())
    throw new Error("Check the recipient address and checksum. Use a different, non-zero address.");
  return getAddress(to);
}

export async function verifyAccount(wallet: EIP1193Provider, from: string, chainId: number) {
  const [accounts, network] = await Promise.all([
    wallet.request({ method: "eth_accounts" }),
    wallet.request({ method: "eth_chainId" }),
  ]);
  if (
    !Array.isArray(accounts) ||
    String(accounts[0]).toLowerCase() !== from.toLowerCase() ||
    Number(network) !== chainId
  )
    throw new Error("Wallet or network changed. Reconnect and review again.");
}

export type Transfer = { from: string; to: string; value: string; data: string };
export async function gasCost(wallet: EIP1193Provider, tx: Transfer) {
  const [gas, price] = await Promise.all([
    wallet.request({ method: "eth_estimateGas", params: [tx] }),
    wallet.request({ method: "eth_gasPrice" }),
  ]);
  const fee = BigInt(String(gas)) * BigInt(String(price));
  if (fee <= 0n) throw new Error("No gas estimate available.");
  return fee;
}
function amountUnits(value: string, decimals: number, label: string) {
  if (!/^\d+(\.\d+)?$/.test(value) || value.length > 80 || (value.split(".")[1]?.length || 0) > decimals)
    throw new Error(`Enter the ${label} with up to ${decimals} decimal places.`);
  const amount = parseUnits(value, decimals);
  if (amount <= 0n || amount > maxUint256) throw new Error(`Enter a positive ${label}.`);
  return amount;
}

export type Deposit = {
  chainId: number;
  from: string;
  recipient: string;
  symbol: string;
  amount: string;
  minimum: string;
};
export function prepareDeposit(input: Deposit) {
  const asset = cashAssets(input.chainId).find((a) => a.symbol === input.symbol);
  if (!asset) throw new Error("Unsupported deposit asset for this network.");
  const to = checkedRecipient(input.recipient.trim(), input.from);
  if (POPULAR_ERC20_BY_CHAIN[input.chainId].some((a) => a.address.toLowerCase() === to.toLowerCase()))
    throw new Error("This is a token contract. Copy your personal exchange deposit address.");
  const amount = amountUnits(input.amount.trim(), asset.decimals, "transfer amount");
  const minimum = amountUnits(input.minimum.trim(), asset.decimals, "exchange minimum");
  if (amount < minimum)
    throw new Error("Below the exchange deposit minimum. Funds might not be credited.");
  const tx: Transfer = {
    from: input.from,
    to: asset.address || to,
    value: asset.address ? "0x0" : toHex(amount),
    data: asset.address
      ? encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] })
      : "0x",
  };
  return { asset, to, amount, minimum, tx };
}
export async function checkDeposit(wallet: EIP1193Provider, input: Deposit) {
  const plan = prepareDeposit(input);
  await verifyAccount(wallet, input.from, input.chainId);
  const native = BigInt(
    String(await wallet.request({ method: "eth_getBalance", params: [input.from, "latest"] })),
  );
  if (plan.asset.address) {
    const data = encodeFunctionData({
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [getAddress(input.from)],
    });
    const raw = await wallet.request({
      method: "eth_call",
      params: [{ to: plan.asset.address, data }, "latest"],
    });
    if (!/^0x[a-f0-9]{64}$/i.test(String(raw)) || BigInt(String(raw)) < plan.amount)
      throw new Error("Insufficient token balance or token unavailable.");
    const result = await wallet.request({ method: "eth_call", params: [plan.tx, "latest"] });
    if (result !== "0x" && BigInt(String(result)) !== 1n)
      throw new Error("Token transfer simulation failed.");
  }
  const gas = await gasCost(wallet, plan.tx);
  const reserve = (gas * 130n + 99n) / 100n;
  if (native < BigInt(plan.tx.value) + reserve)
    throw new Error("Insufficient native balance including a 30% gas buffer.");
  if (!plan.asset.address && plan.amount <= gas)
    throw new Error("Gas would cost at least the deposit amount.");
  return { ...plan, gas, reserve, chainId: input.chainId, created: Date.now() };
}

export async function sendDeposit(
  wallet: EIP1193Provider,
  input: Deposit,
  preview: Awaited<ReturnType<typeof checkDeposit>>,
) {
  const current = await checkDeposit(wallet, input);
  if (
    Date.now() - preview.created > 60000 ||
    current.gas > preview.reserve ||
    current.chainId !== preview.chainId ||
    current.minimum !== preview.minimum ||
    JSON.stringify(current.tx) !== JSON.stringify(preview.tx)
  )
    throw new Error("The preview expired or the amount or gas changed. Review a fresh estimate.");
  await verifyAccount(wallet, input.from, input.chainId);
  return String(
    await wallet.request({
      method: "eth_sendTransaction",
      params: [{ ...current.tx, chainId: toHex(input.chainId) }],
    }),
  );
}

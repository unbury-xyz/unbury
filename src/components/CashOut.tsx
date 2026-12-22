"use client";
import { useEffect, useState } from "react";
import { formatEther, formatUnits } from "viem";
import { cashNetworks, cashAssets, checkDeposit, prepareDeposit, sendDeposit } from "@/lib/cash-out";
import {
  connectEvmWallet,
  discoverEvmWallets,
  ensureEvmChain,
  type DiscoveredEvmWallet,
} from "@/lib/wallets/evm-connector";

const field =
  "w-full mt-1 bg-canvas text-white rounded-lg px-3 py-2.5 border border-white/15 focus:border-sky-300";
const button =
  "rounded-lg bg-action px-4 py-2.5 font-semibold text-slate-950 disabled:opacity-40 hover:bg-action-hover";
export function CashOut() {
  const [wallets, setWallets] = useState<DiscoveredEvmWallet[]>([]);
  const [wallet, setWallet] = useState<DiscoveredEvmWallet>();
  const [from, setFrom] = useState("");
  const [exchange, setExchange] = useState("Bybit");
  const [chainId, setChainId] = useState(42161);
  const [symbol, setSymbol] = useState("USDC");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [minimum, setMinimum] = useState("");
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof checkDeposit>>>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hash, setHash] = useState("");
  const chain = cashNetworks.find((c) => c.id === chainId)!;
  const assets = cashAssets(chainId);
  const asset = assets.find((a) => a.symbol === symbol)!;
  const input = { from, chainId, symbol, recipient, amount, minimum };
  useEffect(() => {
    discoverEvmWallets().then(setWallets);
  }, []);
  function invalidate() {
    setPreview(undefined);
    setConfirmed(false);
    setError("");
  }
  function clear() {
    invalidate();
    setAmount("");
    setMinimum("");
    setRecipient("");
    setHash("");
  }
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      invalidate();
      setError(
        e instanceof Error
          ? e.message
          : "Wallet operation failed. Check wallet activity before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="max-w-2xl mx-auto p-5 sm:p-7 rounded-2xl bg-panel border border-white/10 text-sm text-slate-200 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-white">Exchange deposit</h2>
        <p className="mt-1 text-slate-400">
          Consolidate funds in your own wallet first. Send one asset directly on the same network. No
          bridge, swap or memo.
        </p>
      </div>
      {!wallet ? (
        <div className="flex flex-wrap gap-2">
          {wallets.map((w) => (
            <button
              className={button}
              key={w.id}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setFrom(await connectEvmWallet(w.provider));
                  setWallet(w);
                })
              }
            >
              Connect {w.name}
            </button>
          ))}
          {!wallets.length && (
            <p>Open this page with an EVM browser wallet to check your balance and gas.</p>
          )}
        </div>
      ) : (
        <div className="text-xs flex gap-3 justify-between">
          <span className="font-mono break-all">
            {wallet.name} · {from}
          </span>
          <button
            disabled={busy}
            className="underline"
            onClick={() => {
              clear();
              setWallet(undefined);
              setFrom("");
            }}
          >
            Disconnect
          </button>
        </div>
      )}
      <fieldset
        disabled={busy || !!hash}
        onChange={invalidate}
        className="grid grid-cols-2 gap-4 text-sm text-indigo-100"
      >
        <label>
          Exchange
          <select
            className={field}
            value={exchange}
            onChange={(e) => {
              setExchange(e.target.value);
              clear();
            }}
          >
            {["Bybit", "Binance", "OKX", "Other"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Deposit network
          <select
            className={field}
            value={chainId}
            onChange={(e) => {
              const id = Number(e.target.value);
              setChainId(id);
              setSymbol(cashAssets(id)[0].symbol);
              clear();
            }}
          >
            {cashNetworks.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Asset
          <select
            className={field}
            value={symbol}
            onChange={(e) => {
              setSymbol(e.target.value);
              clear();
            }}
          >
            {assets.map((a) => (
              <option key={a.symbol}>{a.symbol}</option>
            ))}
          </select>
        </label>
        <div className="self-center text-xs leading-relaxed text-slate-400 break-all">
          {asset.address ? (
            <>
              Token contract
              <code className="block mt-1 text-slate-300">{asset.address}</code>
            </>
          ) : (
            "Native currency"
          )}
        </div>
        <label className="col-span-2">
          Your exchange deposit address
          <input
            autoComplete="off"
            className={field + " font-mono"}
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            placeholder="0x…"
          />
        </label>
        <label>
          Send ({symbol})
          <input
            className={field}
            value={amount}
            inputMode="decimal"
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
          />
        </label>
        <label>
          Deposit minimum ({symbol})
          <input
            className={field}
            value={minimum}
            inputMode="decimal"
            onChange={(e) => setMinimum(e.target.value)}
            placeholder="Minimum"
          />
        </label>
      </fieldset>
      <p className="text-xs text-amber-200/90">
        Copy the minimum and verify the exact network on the exchange’s deposit page. This list shows
        wallet capabilities. Exchange support, deposit status and address ownership are not verified
        automatically.
      </p>
      {hash ? (
        <div className="space-y-3">
          <p>Submitted to the network. Check the exchange for credit.</p>
          <a
            className="block underline break-all text-sky-300"
            href={chain.explorerTx + hash}
            target="_blank"
            rel="noreferrer"
          >
            {hash}
          </a>
          <button className={button} onClick={clear}>
            New deposit
          </button>
        </div>
      ) : preview ? (
        <div className="p-4 rounded-xl bg-emerald-400/5 border border-emerald-400/20 space-y-3">
          <p className="text-emerald-300 font-semibold">
            {formatUnits(preview.amount, asset.decimals)} {symbol} → {exchange} · {chain.name}
          </p>
          <p className="font-mono text-xs break-all">{preview.to}</p>
          <p className="text-xs">
            Network fee ≈ {formatEther(preview.gas)} {chain.nativeSymbol} · Balance required for gas with
            buffer {formatEther(preview.reserve)} {chain.nativeSymbol}. L2 data fees can vary. No app
            fee.
          </p>
          <label className="flex gap-2 items-start text-xs">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I checked this exact address, network, asset and minimum. Deposits are enabled and no memo is
            needed.
          </label>
          <button
            className={button}
            disabled={!confirmed || busy}
            onClick={() =>
              run(async () => {
                const tx = await sendDeposit(wallet!.provider, input, preview);
                setHash(tx);
                invalidate();
              })
            }
          >
            {busy ? "Checking wallet…" : "Review in wallet · 1 transaction"}
          </button>
        </div>
      ) : (
        <button
          className={button}
          disabled={!wallet || busy}
          onClick={() =>
            run(async () => {
              prepareDeposit(input);
              await ensureEvmChain(wallet!.provider, chainId);
              setPreview(await checkDeposit(wallet!.provider, input));
            })
          }
        >
          {busy ? "Checking…" : "Check deposit & gas"}
        </button>
      )}
      {error && (
        <p role="alert" className="break-words text-rose-300">
          {error}
        </p>
      )}
    </section>
  );
}

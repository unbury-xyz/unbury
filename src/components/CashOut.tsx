"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Clock, Copy, RefreshCw } from "lucide-react";
import { encodeFunctionData, erc20Abi, formatEther, formatUnits, getAddress } from "viem";
import { shortAddr } from "@/lib/address";
import { cashAssets, cashNetworks, checkDeposit, prepareDeposit, sendDeposit } from "@/lib/cash-out";
import {
  connectEvmWallet,
  discoverEvmWallets,
  ensureEvmChain,
  type DiscoveredEvmWallet,
} from "@/lib/wallets/evm-connector";

const field =
  "w-full mt-1 bg-canvas text-white rounded-lg px-3 py-2.5 border border-white/15 focus:border-sky-300 focus:outline-none";
const button =
  "rounded-lg bg-action px-4 py-2.5 font-semibold text-slate-950 disabled:opacity-40 hover:bg-action-hover cursor-pointer";

function nativeMaxReserveWei(chainId: number): bigint {
  if (chainId === 1) return 1_500_000_000_000_000n; // 0.0015 ETH
  if (chainId === 137) return 10_000_000_000_000_000n; // 0.01 POL
  if (chainId === 56) return 500_000_000_000_000n; // 0.0005 BNB
  return 150_000_000_000_000n; // 0.00015 ETH on L2s
}

function trimDecimalString(raw: string, maxDecimals = 6): string {
  const [whole, frac] = raw.split(".");
  if (!frac) return whole;
  const trimmed = frac.slice(0, maxDecimals).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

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
  const [previewSecondsLeft, setPreviewSecondsLeft] = useState(60);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hash, setHash] = useState("");
  const [copiedContract, setCopiedContract] = useState(false);

  // Live connected wallet balance state
  const [liveBalance, setLiveBalance] = useState<bigint | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [wrongChain, setWrongChain] = useState(false);

  const chain = cashNetworks.find((c) => c.id === chainId)!;
  const assets = cashAssets(chainId);
  const asset = assets.find((a) => a.symbol === symbol) || assets[0];
  const input = { from, chainId, symbol: asset.symbol, recipient, amount, minimum };

  useEffect(() => {
    discoverEvmWallets().then(setWallets);
  }, []);

  // Countdown badge on the 60s preview estimate
  useEffect(() => {
    if (!preview) return;
    const tick = () => {
      const elapsed = Math.floor((Date.now() - preview.created) / 1000);
      setPreviewSecondsLeft(Math.max(0, 60 - elapsed));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [preview]);

  const fetchLiveBalance = useCallback(
    async (allowSwitch = false) => {
      if (!wallet || !from) {
        setLiveBalance(null);
        setWrongChain(false);
        return;
      }
      setBalanceLoading(true);
      try {
        if (allowSwitch) {
          await ensureEvmChain(wallet.provider, chainId);
        }
        const currentChainHex = await wallet.provider.request({ method: "eth_chainId" });
        if (Number(currentChainHex) !== chainId) {
          setWrongChain(true);
          setLiveBalance(null);
          return;
        }
        setWrongChain(false);
        if (asset.address) {
          const data = encodeFunctionData({
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [getAddress(from)],
          });
          const raw = await wallet.provider.request({
            method: "eth_call",
            params: [{ to: asset.address, data }, "latest"],
          });
          if (/^0x[a-f0-9]{64}$/i.test(String(raw))) {
            setLiveBalance(BigInt(String(raw)));
          } else {
            setLiveBalance(0n);
          }
        } else {
          const balHex = await wallet.provider.request({
            method: "eth_getBalance",
            params: [from, "latest"],
          });
          setLiveBalance(BigInt(String(balHex || "0x0")));
        }
      } catch {
        setLiveBalance(null);
      } finally {
        setBalanceLoading(false);
      }
    },
    [wallet, from, chainId, asset.address],
  );

  useEffect(() => {
    void fetchLiveBalance(false);
  }, [fetchLiveBalance]);

  function invalidate() {
    setPreview(undefined);
    setConfirmed(false);
    setError("");
  }

  /** Clears amount/preview/receipt while preserving the user's deposit address on the same exchange & network */
  function clearAmountOnly() {
    invalidate();
    setAmount("");
    setMinimum("");
    setHash("");
  }

  function clearAll() {
    clearAmountOnly();
    setRecipient("");
  }

  function handleFillMax() {
    if (liveBalance === null) return;
    invalidate();
    if (asset.address) {
      setAmount(formatUnits(liveBalance, asset.decimals));
      return;
    }
    const reserve = nativeMaxReserveWei(chainId);
    const maxNative = liveBalance > reserve ? liveBalance - reserve : 0n;
    setAmount(trimDecimalString(formatUnits(maxNative, asset.decimals), 6));
  }

  async function copyContract() {
    if (!asset.address) return;
    try {
      await navigator.clipboard.writeText(asset.address);
      setCopiedContract(true);
      setTimeout(() => setCopiedContract(false), 1800);
    } catch {
      // ignore
    }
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

  const formattedLiveBalance =
    liveBalance !== null ? trimDecimalString(formatUnits(liveBalance, asset.decimals), 6) : null;

  return (
    <section className="max-w-2xl mx-auto p-5 sm:p-7 rounded-2xl bg-panel border border-white/10 text-sm text-slate-200 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-white">Exchange deposit</h2>
        <p className="mt-1 text-slate-300/80">
          Direct EVM exchange deposits (Ethereum, Arbitrum, Base, Optimism, BNB, Polygon).
        </p>
        <p className="mt-1 text-xs text-slate-400">
          Consolidate funds in your own wallet first. Send one asset directly on the same network — no
          bridge, swap, or memo.
        </p>
      </div>

      {!wallet ? (
        <div className="flex flex-wrap gap-2">
          {wallets.map((w) => (
            <button
              type="button"
              className={button}
              key={w.id}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const addr = await connectEvmWallet(w.provider);
                  setFrom(addr);
                  setWallet(w);
                })
              }
            >
              Connect {w.name}
            </button>
          ))}
          {!wallets.length && (
            <p className="text-slate-300">
              Open this page with an EVM browser wallet (Rabby or MetaMask) to check your balance and gas.
            </p>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-canvas border border-white/[0.08] px-3.5 py-2.5 text-xs flex flex-wrap gap-2 items-center justify-between">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-mono text-slate-100">
              {wallet.name} · {shortAddr(from, 6, 4)}
            </span>
            {wrongChain ? (
              <button
                type="button"
                disabled={busy || balanceLoading}
                onClick={() => fetchLiveBalance(true)}
                className="text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
              >
                Switch to {chain.name} for balance
              </button>
            ) : formattedLiveBalance !== null ? (
              <span className="font-mono text-emerald-400 tabular-nums">
                Bal: {formattedLiveBalance} {asset.symbol}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={busy || balanceLoading}
              onClick={() => fetchLiveBalance(false)}
              aria-label="Refresh balance"
              title="Refresh balance"
              className="text-slate-300 hover:text-white cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${balanceLoading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              disabled={busy}
              className="underline text-slate-300 hover:text-white cursor-pointer"
              onClick={() => {
                clearAll();
                setWallet(undefined);
                setFrom("");
                setLiveBalance(null);
              }}
            >
              Disconnect
            </button>
          </div>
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
              clearAll();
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
              clearAll();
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
            value={asset.symbol}
            onChange={(e) => {
              setSymbol(e.target.value);
              clearAmountOnly();
            }}
          >
            {assets.map((a) => (
              <option key={a.symbol}>{a.symbol}</option>
            ))}
          </select>
        </label>
        <div className="self-end pb-1 text-xs leading-relaxed text-slate-300/80 min-w-0">
          {asset.address ? (
            <div className="space-y-1">
              <div className="text-[11px] text-slate-400">Token contract</div>
              <div className="flex items-center gap-1.5 rounded-lg bg-canvas border border-white/[0.08] px-2.5 h-10 min-w-0">
                <code
                  className="font-mono text-xs text-slate-200 truncate flex-1"
                  title={asset.address}
                >
                  {shortAddr(asset.address, 8, 6)}
                </code>
                <button
                  type="button"
                  onClick={copyContract}
                  aria-label="Copy token contract address"
                  title="Copy full token contract"
                  className="p-1 text-slate-300 hover:text-white shrink-0 cursor-pointer"
                >
                  {copiedContract ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="h-10 flex items-center text-slate-300 font-mono text-xs">
              Native gas currency ({asset.symbol})
            </div>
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
          <span className="flex items-center justify-between gap-2">
            <span>Send ({asset.symbol})</span>
            {wallet && liveBalance !== null && liveBalance > 0n && (
              <button
                type="button"
                onClick={handleFillMax}
                className="text-[11px] font-mono text-action hover:text-action-hover underline underline-offset-2 cursor-pointer"
                title={
                  asset.address
                    ? `Fill full ${formattedLiveBalance} ${asset.symbol}`
                    : `Fill max ${asset.symbol} leaving a small gas reserve`
                }
              >
                Max ({formattedLiveBalance})
              </button>
            )}
          </span>
          <input
            className={field}
            value={amount}
            inputMode="decimal"
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
          />
        </label>
        <label>
          <span>
            Deposit minimum ({asset.symbol})
            <span className="text-action ml-0.5" aria-hidden="true">
              *
            </span>
          </span>
          <input
            className={field}
            value={minimum}
            required
            aria-required="true"
            inputMode="decimal"
            onChange={(e) => setMinimum(e.target.value)}
            placeholder="Required (from CEX)"
          />
        </label>
      </fieldset>

      <p className="text-xs text-amber-200/90 leading-relaxed">
        Copy the minimum and verify the exact network on the exchange&apos;s deposit page. This list
        shows wallet capabilities. Exchange support, deposit status, and address ownership are not
        verified automatically.
      </p>

      {hash ? (
        <div className="space-y-3">
          <p className="text-emerald-300 font-medium">
            Submitted to {chain.name}. Check {exchange} for credit.
          </p>
          <a
            className="block underline break-all text-sky-300 font-mono text-xs"
            href={chain.explorerTx + hash}
            target="_blank"
            rel="noreferrer"
          >
            {hash}
          </a>
          <button type="button" className={button} onClick={clearAll}>
            New deposit
          </button>
        </div>
      ) : preview ? (
        <div className="p-4 rounded-xl bg-emerald-400/5 border border-emerald-400/20 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-emerald-300 font-semibold">
              {formatUnits(preview.amount, asset.decimals)} {asset.symbol} → {exchange} · {chain.name}
            </p>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono border ${
                previewSecondsLeft > 0
                  ? "bg-white/[0.05] border-white/[0.12] text-slate-200"
                  : "bg-amber-500/15 border-amber-400/35 text-amber-200"
              }`}
            >
              <Clock className="w-3 h-3" />
              <span>
                {previewSecondsLeft > 0
                  ? `Estimate valid for ${previewSecondsLeft}s`
                  : "Estimate expired — refresh"}
              </span>
            </span>
          </div>
          <p className="font-mono text-xs break-all text-slate-200">{preview.to}</p>
          <p className="text-xs text-slate-300">
            Network fee ≈ {formatEther(preview.gas)} {chain.nativeSymbol} · Balance required for gas
            with buffer {formatEther(preview.reserve)} {chain.nativeSymbol}. L2 data fees can vary. No
            app fee.
          </p>
          <label className="flex gap-2 items-start text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I checked this exact address, network, asset, and minimum. Deposits are enabled and no
              memo is needed.
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={button}
              disabled={!confirmed || busy || previewSecondsLeft === 0}
              onClick={() =>
                run(async () => {
                  const tx = await sendDeposit(wallet!.provider, input, preview);
                  setHash(tx);
                  invalidate();
                  void fetchLiveBalance(false);
                })
              }
            >
              {busy ? "Checking wallet…" : "Review in wallet · 1 transaction"}
            </button>
            {previewSecondsLeft === 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    prepareDeposit(input);
                    await ensureEvmChain(wallet!.provider, chainId);
                    setPreview(await checkDeposit(wallet!.provider, input));
                  })
                }
                className="rounded-lg px-3.5 py-2.5 bg-white/10 hover:bg-white/15 text-xs font-medium text-white cursor-pointer"
              >
                Refresh estimate
              </button>
            )}
          </div>
        </div>
      ) : (
        <button
          type="button"
          className={button}
          disabled={!wallet || busy}
          onClick={() =>
            run(async () => {
              prepareDeposit(input);
              await ensureEvmChain(wallet!.provider, chainId);
              setPreview(await checkDeposit(wallet!.provider, input));
              void fetchLiveBalance(false);
            })
          }
        >
          {busy ? "Checking…" : "Check deposit & gas"}
        </button>
      )}
      {error && (
        <p role="alert" className="break-words text-rose-300 text-xs font-mono">
          {error}
        </p>
      )}
    </section>
  );
}

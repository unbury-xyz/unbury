import { RpcProvider, Account, PaymasterRpc, uint256 } from 'starknet';

const DEFAULT_RPC = 'https://starknet-rpc.publicnode.com';
const AVNU_PAYMASTER = 'https://starknet.paymaster.avnu.fi';

const STARKNET_TOKENS = {
  ETH: {
    addr: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7',
    dec: 18,
    minRaw: 20_000_000_000_000n,
  },
  STRK: {
    addr: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d',
    dec: 18,
    minRaw: 2_000_000_000_000_000_000n,
  },
  'USDC.e': {
    addr: '0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8',
    dec: 6,
    minRaw: 25_000n,
  },
  USDC: {
    addr: '0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb',
    dec: 6,
    minRaw: 25_000n,
  },
  USDT: {
    addr: '0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8',
    dec: 6,
    minRaw: 25_000n,
  },
  DAI: {
    addr: '0x00da114221cb83fa859dbdb4c44beeaa0bb37c7537ad5ae66fe5e0efd20e6eb3',
    dec: 18,
    minRaw: 25_000_000_000_000_000n,
  },
  wstETH: {
    addr: '0x042b8f0484674ca266ac5d08e4ac6a3fe65bd3129795def2dca5c34ecc5f96d2',
    dec: 18,
    minRaw: 15_000_000_000_000n,
  },
};

const USDC_NATIVE = STARKNET_TOKENS.USDC.addr;
const USDC_E = STARKNET_TOKENS['USDC.e'].addr;
const AVNU_EXCHANGE_ROUTER = '0x04270219d365d6b017231b52e92b3fb5d7c8378b05e9abc97724537a80e93b0f';
const STARKNET_HEX_RE = /^0x[0-9a-fA-F]{1,66}$/;

function normFeltHex(h) {
  try {
    return '0x' + BigInt(String(h)).toString(16);
  } catch {
    return String(h || '').toLowerCase();
  }
}

function validateAvnuCalls(calls, { takerAddress, sellToken, sellAmount }) {
  if (!Array.isArray(calls) || calls.length === 0 || calls.length > 4) {
    throw new Error('Unexpected AVNU call count');
  }
  const normSell = normFeltHex(sellToken);
  const normRouter = normFeltHex(AVNU_EXCHANGE_ROUTER);
  const normTaker = normFeltHex(takerAddress);
  const expectedU256 = uint256.bnToUint256(sellAmount);
  let sawSwap = false;

  for (const c of calls) {
    const addr = String(c?.contractAddress || c?.contract_address || '');
    const ep = String(c?.entrypoint || c?.entry_point || '');
    const cd = Array.isArray(c?.calldata) ? c.calldata.map((x) => String(x)) : [];
    if (!STARKNET_HEX_RE.test(addr) || !ep) throw new Error('Malformed AVNU call');
    if (ep === 'approve') {
      if (normFeltHex(addr) !== normSell || cd.length < 3) {
        throw new Error('AVNU approve call targets unexpected token');
      }
      if (normFeltHex(cd[0]) !== normRouter) {
        throw new Error('AVNU approve spender is not canonical AVNU Exchange Router');
      }
      const amtLow = BigInt(cd[1]);
      const amtHigh = BigInt(cd[2]);
      if (amtLow !== BigInt(expectedU256.low) || amtHigh !== BigInt(expectedU256.high)) {
        throw new Error('AVNU approve amount does not match exact sell amount');
      }
    } else if (ep === 'multi_route_swap') {
      if (normFeltHex(addr) !== normRouter) {
        throw new Error('AVNU swap targets unexpected router contract');
      }
      const hasTaker = cd.some((x) => normFeltHex(x) === normTaker);
      if (!hasTaker) {
        throw new Error('AVNU swap calldata does not reference taker beneficiary');
      }
      sawSwap = true;
    } else {
      throw new Error(`Blocked unexpected AVNU entrypoint: ${ep}`);
    }
  }
  if (!sawSwap) throw new Error('AVNU calls missing multi_route_swap');
}

function validateLayerswapCalls(calls, maxUsdcRaw) {
  if (!Array.isArray(calls) || calls.length === 0 || calls.length > 3) {
    throw new Error('Unexpected Layerswap Starknet call count');
  }
  const normUsdc = normFeltHex(USDC_NATIVE);
  for (const c of calls) {
    const addr = String(c?.contractAddress || c?.contract_address || '');
    const ep = String(c?.entrypoint || c?.entry_point || '');
    const cd = Array.isArray(c?.calldata) ? c.calldata.map((x) => String(x)) : [];
    if (!STARKNET_HEX_RE.test(addr) || !ep) throw new Error('Malformed Layerswap Starknet call');
    if (ep === 'transfer' || ep === 'approve') {
      if (normFeltHex(addr) !== normUsdc || cd.length < 3) {
        throw new Error(`Layerswap ${ep} call targets unexpected Starknet contract`);
      }
      const amt = BigInt(cd[1]) + (BigInt(cd[2]) << 128n);
      if (amt <= 0n || amt > maxUsdcRaw) {
        throw new Error('Layerswap transfer/approve amount exceeds planned bridge amount');
      }
    } else if (/upgrade|__execute__|set_owner|transfer_from|transferFrom/i.test(ep)) {
      throw new Error(`Blocked dangerous Layerswap entrypoint: ${ep}`);
    }
  }
}

async function getTokenBal(provider, tokenAddr, ownerAddr) {
  try {
    const res = await provider.callContract({
      contractAddress: tokenAddr,
      entrypoint: 'balanceOf',
      calldata: [ownerAddr],
    });
    return BigInt(res[0] || 0) + (BigInt(res[1] || 0) << 128n);
  } catch {
    return 0n;
  }
}

async function buildAvnuSwap(addr, fromTok, toTok, sellAmt) {
  const qs = `sellTokenAddress=${fromTok}&buyTokenAddress=${toTok}&sellAmount=0x${sellAmt.toString(16)}&takerAddress=${addr}&size=1`;
  const qRes = await fetch(`https://starknet.api.avnu.fi/swap/v2/quotes?${qs}`, {
    signal: AbortSignal.timeout(10000),
  });
  if (!qRes.ok) return null;
  const q = await qRes.json();
  if (!Array.isArray(q) || !q[0]?.quoteId) return null;

  const bRes = await fetch('https://starknet.api.avnu.fi/swap/v2/build', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      quoteId: q[0].quoteId,
      takerAddress: addr,
      slippage: 0.03,
      includeApprove: true,
    }),
  });
  if (!bRes.ok) return null;
  const built = await bRes.json();
  if (!built?.calls?.length) return null;
  return { quote: q[0], calls: built.calls };
}

function transferCall(tokenAddr, to, amount) {
  const u = uint256.bnToUint256(amount);
  return {
    contractAddress: tokenAddr,
    entrypoint: 'transfer',
    calldata: [to, u.low.toString(), u.high.toString()],
  };
}

/**
 * Generalized Starknet Sweeper:
 * 1) Swaps all non-USDC tokens (USDT, DAI, wstETH, ETH, USDC.e, excess STRK) -> Native USDC via AVNU.
 *    Uses AVNU Paymaster (pays gas in USDC/USDC.e when STRK is low!) with normal STRK fallback.
 * 2) Bridges Native USDC -> Arbitrum ETH directly to `destinationEvmAddress` via Layerswap (~$0.018 fee).
 */
export async function sweepStarknetAccount({
  address,
  privateKey,
  destinationEvmAddress,
  rpcUrl = DEFAULT_RPC,
  minUsd = 0.3,
  execute = false,
}) {
  const provider = new RpcProvider({ nodeUrl: rpcUrl || DEFAULT_RPC });
  const paymaster = new PaymasterRpc({ nodeUrl: AVNU_PAYMASTER });
  const actions = [];

  const balances = {};
  for (const [sym, meta] of Object.entries(STARKNET_TOKENS)) {
    balances[sym] = await getTokenBal(provider, meta.addr, address);
  }

  const acc =
    execute && privateKey
      ? new Account({ provider, address, signer: privateKey, paymaster })
      : null;

  const execCalls = async (calls, preferredGasTok) => {
    const strkNow = await getTokenBal(provider, STARKNET_TOKENS.STRK.addr, address);
    if (strkNow >= 250_000_000_000_000_000n) {
      const tx = await acc.execute(calls);
      await provider.waitForTransaction(tx.transaction_hash, { retryInterval: 3000 });
      return tx.transaction_hash;
    }
    const feeDetails = { feeMode: { mode: 'default', gasToken: preferredGasTok || USDC_NATIVE } };
    const est = await acc.estimatePaymasterTransactionFee(calls, feeDetails);
    const maxFee = BigInt(est.suggested_max_fee_in_gas_token);
    const tx = await acc.executePaymasterTransaction(calls, feeDetails, maxFee);
    await provider.waitForTransaction(tx.transaction_hash, { retryInterval: 3000 });
    return tx.transaction_hash;
  };

  let estUsdc = Number(balances.USDC || 0n) / 1e6;

  // 1. Swap all swappable tokens -> Native USDC via AVNU
  for (const sym of ['USDT', 'DAI', 'wstETH', 'ETH', 'USDC.e', 'STRK']) {
    const meta = STARKNET_TOKENS[sym];
    let bal = balances[sym] || 0n;
    if (sym === 'STRK') {
      const keep = 1_000_000_000_000_000_000n; // keep 1 STRK for gas
      if (bal <= keep + meta.minRaw) continue;
      bal = bal - keep;
    }
    if (bal < meta.minRaw) continue;

    try {
      const built = await buildAvnuSwap(address, meta.addr, USDC_NATIVE, bal);
      if (!built) continue;
      validateAvnuCalls(built.calls, { takerAddress: address, sellToken: meta.addr, sellAmount: bal });
      const inUsd = Number(built.quote.sellAmountInUsd || 0);
      const outUsd = Number(built.quote.buyAmountInUsd || 0);
      if (inUsd < minUsd) continue;

      if (!execute) {
        estUsdc += outUsd;
        actions.push({
          kind: 'starknet_avnu_swap',
          symbol: `${sym}->USDC`,
          usd: outUsd,
          feeUsd: Math.max(0, inUsd - outUsd),
          status: 'PLANNED',
        });
        continue;
      }

      const natNow = await getTokenBal(provider, USDC_NATIVE, address);
      const feeTok = natNow >= 150_000n ? USDC_NATIVE : sym !== 'USDC.e' ? USDC_E : USDC_NATIVE;
      const hash = await execCalls(built.calls, feeTok);
      estUsdc += outUsd;
      actions.push({
        kind: 'starknet_avnu_swap',
        symbol: `${sym}->USDC`,
        usd: outUsd,
        feeUsd: Math.max(0, inUsd - outUsd),
        status: 'SENT',
        txHash: hash,
        explorerUrl: `https://voyager.online/tx/${hash}`,
      });
    } catch (err) {
      actions.push({
        kind: 'starknet_avnu_swap',
        symbol: `${sym}->USDC`,
        usd: 0,
        feeUsd: 0,
        status: 'ERROR',
        reason: err?.message?.slice(0, 140),
      });
    }
  }

  // 2. Bridge Native USDC -> Arbitrum ETH via Layerswap to destinationEvmAddress
  if (destinationEvmAddress && /^0x[a-fA-F0-9]{40}$/.test(destinationEvmAddress)) {
    const liveUsdc = execute ? Number(await getTokenBal(provider, USDC_NATIVE, address)) / 1e6 : estUsdc;
    if (liveUsdc >= Math.max(0.5, minUsd)) {
      const strkLeft = await getTokenBal(provider, STARKNET_TOKENS.STRK.addr, address);
      const payWithStrk = strkLeft >= 90_000_000_000_000_000n;
      const bridgeAmt = Math.floor((payWithStrk ? liveUsdc : Math.max(0, liveUsdc - 0.05)) * 10000) / 10000;

      if (bridgeAmt >= 0.5) {
        if (!execute) {
          const qRes = await fetch(
            `https://api.layerswap.io/api/v2/quote?source_network=STARKNET_MAINNET&source_token=USDC&destination_network=ARBITRUM_MAINNET&destination_token=ETH&amount=${bridgeAmt}`,
            { signal: AbortSignal.timeout(8000) }
          ).catch(() => null);
          const qj = qRes?.ok ? await qRes.json() : null;
          const feeUsd = Number(qj?.data?.quote?.total_fee_in_usd || 0.02);
          actions.push({
            kind: 'starknet_layerswap_bridge',
            symbol: 'USDC->ArbETH',
            usd: Math.max(0, bridgeAmt - feeUsd),
            feeUsd,
            status: 'PLANNED',
          });
        } else {
          try {
            const sw = await fetch('https://api.layerswap.io/api/v2/swaps', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              signal: AbortSignal.timeout(12000),
              body: JSON.stringify({
                source_network: 'STARKNET_MAINNET',
                source_token: 'USDC',
                destination_network: 'ARBITRUM_MAINNET',
                destination_token: 'ETH',
                amount: bridgeAmt,
                destination_address: destinationEvmAddress,
                source_address: address,
                refund_address: address,
                use_deposit_address: false,
              }),
            }).then((r) => r.json());
            const act = sw?.data?.deposit_actions?.[0];
            if (!act) throw new Error(sw?.error?.message || 'Layerswap deposit action unavailable');
            const swapDest = String(sw?.data?.swap?.destination_address || '');
            if (swapDest.toLowerCase() !== destinationEvmAddress.toLowerCase()) {
              throw new Error('Layerswap swap destination_address mismatch');
            }
            if (sw?.data?.swap?.source_network && sw.data.swap.source_network !== 'STARKNET_MAINNET') {
              throw new Error('Layerswap source_network mismatch');
            }
            let calls;
            try {
              const parsed = typeof act.call_data === 'string' ? JSON.parse(act.call_data) : act.call_data;
              calls = Array.isArray(parsed) ? parsed : [parsed];
            } catch {
              calls = [transferCall(USDC_NATIVE, act.to_address, BigInt(act.amount_in_base_units))];
            }
            const maxUsdcRaw = BigInt(Math.ceil(bridgeAmt * 1e6)) + 1000n;
            validateLayerswapCalls(calls, maxUsdcRaw);
            const hash = await execCalls(calls, USDC_NATIVE);
            const feeUsd = Number(sw?.data?.quote?.total_fee_in_usd || 0.02);
            actions.push({
              kind: 'starknet_layerswap_bridge',
              symbol: 'USDC->ArbETH',
              usd: Math.max(0, bridgeAmt - feeUsd),
              feeUsd,
              status: 'SENT',
              txHash: hash,
              explorerUrl: `https://voyager.online/tx/${hash}`,
            });
          } catch (err) {
            actions.push({
              kind: 'starknet_layerswap_bridge',
              symbol: 'USDC->ArbETH',
              usd: liveUsdc,
              feeUsd: 0,
              status: 'ERROR',
              reason: err?.message?.slice(0, 140),
            });
          }
        }
      }
    }
  }

  return { address, actions };
}

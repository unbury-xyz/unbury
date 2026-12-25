import { parseKeysText } from './keys/parser.js';
import { buildWalletIndex, deriveAllFromEntry, normalizeHexAddr } from './keys/derive.js';
import { loadPrices } from './utils/prices.js';
import { mapWithConcurrency } from './utils/http.js';
import { EVM_CHAIN_BY_KEY } from './chains/evm-chains.js';
import { scanStarknetAddress } from './chains/starknet.js';
import { scanEvmAddress } from './scanners/evm-scanner.js';
import { scanSolanaAddress } from './scanners/solana-scanner.js';
import { scanSuiAddress } from './scanners/sui-scanner.js';
import { scanAptosAddress } from './scanners/aptos-scanner.js';
import { scanCosmosAccount } from './scanners/cosmos-scanner.js';
import { scanBtcAddress } from './scanners/btc-scanner.js';
import { autoWithdrawDeFiPositions } from './sweepers/defi-auto-withdraw.js';
import { sweepEvmWalletOnChain } from './sweepers/evm-sweeper.js';
import { sweepSolanaWallet } from './sweepers/solana-sweeper.js';
import { swapSolanaTokensToSol } from './sweepers/solana-jup-swap.js';
import { sweepSuiWallet } from './sweepers/sui-sweeper.js';
import { sweepAptosWallet } from './sweepers/aptos-sweeper.js';
import { sweepCosmosAccount } from './sweepers/cosmos-sweeper.js';
import { sweepStarknetAccount } from './sweepers/starknet-sweeper.js';
import { sweepBitcoinAddress } from './sweepers/btc-sweeper.js';
import { bridgeCollectorChainViaRelay } from './bridge/relay-bridge.js';
import {
  unwrapWrappedNative,
  bridgeNativeViaGasZip,
  bridgeNativeViaLiFi,
  WRAPPED_NATIVE_BY_CHAIN,
} from './bridge/gaszip-bridge.js';
import { encryptVault, decryptVault, isEncryptedVaultBlob, writeVaultFileAtomic } from './vault.js';

export { encryptVault, decryptVault, isEncryptedVaultBlob, writeVaultFileAtomic };

export const DEFAULT_FARM_CONFIG = {
  collectors: {
    evm: '',
    solana: '',
    sui: '',
    aptos: '',
    btc: '',
    cosmos: {},
  },
  target: {
    chain: 'arbitrum',
    token: 'ETH',
  },
  starknetToEvm: true,
  protect: [],
  burnDust: false,
  maxBurnUsd: 0.01,
  minUsd: 0.3,
  withdrawDefi: true,
  claimRewards: true,
  sellNftBids: false,
  derivation: {
    evmAccountCount: 3,
    solanaAccountCount: 2,
    suiAccountCount: 1,
    aptosAccountCount: 1,
  },
  rpc: {
    alchemyKey: '',
    solanaRpc: '',
    starknetRpc: '',
  },
  concurrency: 4,
  limitEntries: 0,
};

const PREFER_GASZIP_NATIVE = new Set([
  'taiko',
  'gnosis',
  'polygon',
  'opbnb',
  'avalanche',
  'mantle',
  'zetachain',
  'celo',
  'robinhood',
]);

function mergeConfig(userCfg = {}) {
  const c = userCfg || {};
  return {
    ...DEFAULT_FARM_CONFIG,
    ...c,
    collectors: {
      ...DEFAULT_FARM_CONFIG.collectors,
      ...(c.collectors || {}),
      cosmos: { ...(c.collectors?.cosmos || {}) },
    },
    target: {
      ...DEFAULT_FARM_CONFIG.target,
      ...(c.target || {}),
    },
    derivation: {
      ...DEFAULT_FARM_CONFIG.derivation,
      ...(c.derivation || {}),
    },
    rpc: {
      ...DEFAULT_FARM_CONFIG.rpc,
      ...(c.rpc || {}),
    },
    protect: Array.isArray(c.protect) ? c.protect : [],
  };
}

/**
 * Parses explicit Starknet key lines in format:
 *   starknet:0x<accountAddress>:0x<privateKey> [optional label]
 */
function parseStarknetLines(keysText) {
  const out = [];
  const lines = String(keysText || '').split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const m = line.match(/^starknet:(0x[0-9a-fA-F]{50,64}):(0x[0-9a-fA-F]{32,64})(?:\s+(.*))?$/i);
    if (m) {
      out.push({
        address: normalizeHexAddr(m[1]),
        privateKey: m[2],
        label: (m[3] || `Starknet L${idx + 1}`).trim(),
        line: idx + 1,
      });
    }
  });
  return out;
}

function buildEngineInternalConfig(cfg) {
  const rpcOverrides = {};
  if (cfg.rpc?.solanaRpc) rpcOverrides.solana = cfg.rpc.solanaRpc;
  return {
    derivation: cfg.derivation,
    scan: {
      minDisplayUsd: 0.01,
      discoverUnknownErc20: true,
      evmConcurrency: Math.max(4, Math.min(12, cfg.concurrency * 2)),
      rpcTimeoutMs: 12000,
    },
    sweep: {
      minNativeProfitUsd: Math.min(0.05, cfg.minUsd),
      minTokenValueUsd: Math.min(0.15, cfg.minUsd),
      closeEmptySolanaTokenAccounts: true,
      bridgeTargetChain: cfg.target.chain,
      bridgeTargetToken: cfg.target.token,
      bridgeMinUsd: cfg.minUsd,
    },
    rpcOverrides,
  };
}

function makeProtectedSet(protectList = []) {
  const set = new Set();
  for (const raw of protectList || []) {
    const s = String(raw || '').trim();
    if (!s) continue;
    set.add(s);
    set.add(s.toLowerCase());
    if (/^0x[0-9a-fA-F]{1,64}$/.test(s)) {
      set.add(normalizeHexAddr(s));
    }
  }
  return set;
}

function isProtected(set, addr) {
  if (!addr) return false;
  return set.has(addr) || set.has(addr.toLowerCase()) || set.has(normalizeHexAddr(addr));
}

function evmExplorerTx(chainKey, hash) {
  const ch = EVM_CHAIN_BY_KEY.get(chainKey);
  if (!ch?.explorer || !hash) return undefined;
  return `${ch.explorer.replace(/\/$/, '')}/tx/${hash}`;
}

/**
 * Derives PUBLIC addresses only from pasted seeds/keys (zero secret fields returned!).
 */
export function previewVault(keysText, derivation = DEFAULT_FARM_CONFIG.derivation) {
  const dOpts = { ...DEFAULT_FARM_CONFIG.derivation, ...(derivation || {}) };
  const entries = parseKeysText(String(keysText || ''));
  const starknetEntries = parseStarknetLines(keysText);
  const warnings = [];

  const wallets = entries.map((entry) => {
    const d = deriveAllFromEntry(entry, dOpts);
    return {
      id: entry.id,
      label: entry.label || `Line ${entry.line}`,
      kind: entry.kind,
      evm: d.evm.map((x) => x.address),
      solana: d.solana.map((x) => x.address),
      sui: d.sui.map((x) => x.address),
      aptos: d.aptos.map((x) => x.address),
      cosmos: d.cosmos.map((x) => ({ chain: x.chain, address: x.address })),
      btc: d.btc.map((x) => x.address),
      starknet: [],
    };
  });

  for (const sn of starknetEntries) {
    wallets.push({
      id: `starknet-L${sn.line}`,
      label: sn.label,
      kind: 'starknet_key',
      evm: [],
      solana: [],
      sui: [],
      aptos: [],
      cosmos: [],
      btc: [],
      starknet: [sn.address],
    });
  }

  if (wallets.length === 0) {
    warnings.push('No valid BIP-39 seeds or private keys detected.');
  }

  return {
    entriesCount: wallets.length,
    wallets,
    warnings,
  };
}

/**
 * Runs the full 6-phase DustZero Farm Engine pipeline:
 *   1. derive       -> BIP-39 / raw key derivation across 7 ecosystems (skipping protected mains)
 *   2. scan         -> parallel balance + DeFi + Solana rent scan
 *   3. unlock       -> EVM DeFi auto-withdraw (Rabby withdraw_actions) + Solana rent close / optional burn
 *   4. convert      -> EVM unwrap wrapped-native (WETH/WPOL/WBNB) + Solana Jupiter SPL -> SOL
 *   5. consolidate  -> Per-wallet EVM Relay/Gas.zip/LI.FI -> target chain, Solana drain, Starknet Paymaster + Layerswap, Sui/Aptos/Cosmos/BTC
 *   6. report       -> structured FarmReport + summary event
 */
export async function runFarm({ keysText, config: userConfig = {}, mode = 'dry-run', onEvent, signal }) {
  const startedAt = new Date().toISOString();
  const emit = (evt) => {
    try {
      onEvent?.(evt);
    } catch {
      // ignore listener errors
    }
  };
  const checkAbort = () => {
    if (signal?.aborted) throw new Error('Farm run aborted by user');
  };

  const cfg = mergeConfig(userConfig);
  const internalCfg = buildEngineInternalConfig(cfg);
  const execute = mode === 'execute';
  const protectedSet = makeProtectedSet(cfg.protect);

  const actions = [];
  const byEcosystem = {
    evm: { wallets: 0, foundUsd: 0, plannedUsd: 0, sentUsd: 0, feesUsd: 0 },
    solana: { wallets: 0, foundUsd: 0, plannedUsd: 0, sentUsd: 0, feesUsd: 0 },
    starknet: { wallets: 0, foundUsd: 0, plannedUsd: 0, sentUsd: 0, feesUsd: 0 },
    sui: { wallets: 0, foundUsd: 0, plannedUsd: 0, sentUsd: 0, feesUsd: 0 },
    aptos: { wallets: 0, foundUsd: 0, plannedUsd: 0, sentUsd: 0, feesUsd: 0 },
    cosmos: { wallets: 0, foundUsd: 0, plannedUsd: 0, sentUsd: 0, feesUsd: 0 },
    bitcoin: { wallets: 0, foundUsd: 0, plannedUsd: 0, sentUsd: 0, feesUsd: 0 },
  };

  const recordAction = (act) => {
    const clean = {
      type: 'action',
      ecosystem: act.ecosystem,
      chain: act.chain || act.ecosystem,
      address: act.address,
      kind: act.kind,
      symbol: act.symbol || '',
      usd: Number(act.usd || 0),
      feeUsd: Number(act.feeUsd || 0),
      status: act.status,
      ...(act.txHash ? { txHash: act.txHash } : {}),
      ...(act.explorerUrl ? { explorerUrl: act.explorerUrl } : {}),
      ...(act.reason ? { reason: act.reason } : {}),
    };
    actions.push(clean);
    const ecoBucket = byEcosystem[clean.ecosystem];
    if (ecoBucket) {
      if (clean.status === 'PLANNED') ecoBucket.plannedUsd += clean.usd;
      if (clean.status === 'SENT') ecoBucket.sentUsd += clean.usd;
      if (clean.status === 'PLANNED' || clean.status === 'SENT') ecoBucket.feesUsd += clean.feeUsd;
    }
    emit(clean);
  };

  // =========================================================================
  // PHASE 1: DERIVE
  // =========================================================================
  emit({ type: 'phase', phase: 'derive', label: 'Deriving multi-chain wallets & applying protection rules' });
  let entries = parseKeysText(String(keysText || ''));
  if (cfg.limitEntries > 0 && entries.length > cfg.limitEntries) {
    entries = entries.slice(0, cfg.limitEntries);
    emit({ type: 'log', level: 'info', message: `Limiting run to first ${cfg.limitEntries} vault entries.` });
  }
  const starknetEntries = parseStarknetLines(keysText);
  const index = buildWalletIndex(entries, cfg.derivation);

  const evmKeys = [...index.evm.values()].filter((w) => !isProtected(protectedSet, w.address));
  const solKeys = [...index.solana.values()].filter((w) => !isProtected(protectedSet, w.address));
  const suiKeys = [...index.sui.values()].filter((w) => !isProtected(protectedSet, w.address));
  const aptKeys = [...index.aptos.values()].filter((w) => !isProtected(protectedSet, w.address));
  const cosKeys = [...index.cosmos.values()].filter((w) => !isProtected(protectedSet, w.address));
  const btcKeys = [...index.btc.values()].filter((w) => !isProtected(protectedSet, w.address));
  const snKeys = starknetEntries.filter((w) => !isProtected(protectedSet, w.address));

  const skippedProtectedCount =
    (index.evm.size - evmKeys.length) +
    (index.solana.size - solKeys.length) +
    (index.sui.size - suiKeys.length) +
    (index.aptos.size - aptKeys.length) +
    (index.cosmos.size - cosKeys.length) +
    (index.btc.size - btcKeys.length) +
    (starknetEntries.length - snKeys.length);

  emit({
    type: 'log',
    level: 'info',
    message: `Derived ${evmKeys.length} EVM, ${solKeys.length} Solana, ${snKeys.length} Starknet, ${suiKeys.length} Sui, ${aptKeys.length} Aptos, ${cosKeys.length} Cosmos, ${btcKeys.length} BTC (${skippedProtectedCount} protected skipped).`,
  });

  // =========================================================================
  // PHASE 2: SCAN
  // =========================================================================
  checkAbort();
  emit({ type: 'phase', phase: 'scan', label: 'Scanning balances, DeFi & reclaimable Solana rent across 7 ecosystems' });
  const prices = await loadPrices();
  const conc = Math.max(1, Math.min(8, Number(cfg.concurrency || 4)));

  const [evmScans, solScans, snScans, suiScans, aptScans, cosScans, btcScans] = await Promise.all([
    mapWithConcurrency(evmKeys, conc, async (k) => {
      checkAbort();
      const s = await scanEvmAddress(k.address, prices, internalCfg).catch(() => null);
      if (s && s.totalUsd >= 0.01) {
        byEcosystem.evm.wallets++;
        byEcosystem.evm.foundUsd += s.totalUsd;
        emit({ type: 'wallet', ecosystem: 'evm', address: k.address, usd: s.totalUsd });
      }
      return s ? { key: k, scan: s } : null;
    }),
    mapWithConcurrency(solKeys, Math.min(3, conc), async (k) => {
      checkAbort();
      const s = await scanSolanaAddress(k.address, prices, internalCfg).catch(() => null);
      if (s && (s.totalUsd >= 0.01 || s.emptyAccountsCount > 0)) {
        byEcosystem.solana.wallets++;
        byEcosystem.solana.foundUsd += s.totalUsd;
        emit({ type: 'wallet', ecosystem: 'solana', address: k.address, usd: s.totalUsd });
      }
      return s ? { key: k, scan: s } : null;
    }),
    mapWithConcurrency(snKeys, Math.min(3, conc), async (k) => {
      checkAbort();
      const s = await scanStarknetAddress(k.address, prices).catch(() => null);
      if (s && s.totalUsd >= 0.01) {
        byEcosystem.starknet.wallets++;
        byEcosystem.starknet.foundUsd += s.totalUsd;
        emit({ type: 'wallet', ecosystem: 'starknet', address: k.address, usd: s.totalUsd });
      }
      return s ? { key: k, scan: s } : null;
    }),
    mapWithConcurrency(suiKeys, conc, async (k) => {
      checkAbort();
      const s = await scanSuiAddress(k.address, prices, internalCfg).catch(() => null);
      if (s && (s.coinsUsd >= 0.01 || s.totalUsd >= 0.01)) {
        const usd = s.totalUsd || s.coinsUsd || 0;
        byEcosystem.sui.wallets++;
        byEcosystem.sui.foundUsd += usd;
        emit({ type: 'wallet', ecosystem: 'sui', address: k.address, usd });
      }
      return s ? { key: k, scan: s } : null;
    }),
    mapWithConcurrency(aptKeys, conc, async (k) => {
      checkAbort();
      const s = await scanAptosAddress(k.address, prices, internalCfg).catch(() => null);
      if (s && (s.assetsUsd >= 0.01 || s.totalUsd >= 0.01)) {
        const usd = s.totalUsd || s.assetsUsd || 0;
        byEcosystem.aptos.wallets++;
        byEcosystem.aptos.foundUsd += usd;
        emit({ type: 'wallet', ecosystem: 'aptos', address: k.address, usd });
      }
      return s ? { key: k, scan: s } : null;
    }),
    mapWithConcurrency(cosKeys, conc, async (k) => {
      checkAbort();
      const s = await scanCosmosAccount(k.chain, k.address, prices, internalCfg).catch(() => null);
      if (s && (s.totalUsd >= 0.01 || s.liquidUsd >= 0.01)) {
        const usd = s.totalUsd || s.liquidUsd || 0;
        byEcosystem.cosmos.wallets++;
        byEcosystem.cosmos.foundUsd += usd;
        emit({ type: 'wallet', ecosystem: 'cosmos', address: k.address, usd });
      }
      return s ? { key: k, scan: s } : null;
    }),
    mapWithConcurrency(btcKeys.slice(0, 60), Math.min(3, conc), async (k) => {
      checkAbort();
      const s = await scanBtcAddress(k.address, prices, internalCfg).catch(() => null);
      if (s && (s.totalUsd >= 0.01 || s.confirmedSats > 0)) {
        const usd = s.totalUsd || 0;
        byEcosystem.bitcoin.wallets++;
        byEcosystem.bitcoin.foundUsd += usd;
        emit({ type: 'wallet', ecosystem: 'bitcoin', address: k.address, usd });
      }
      return s ? { key: k, scan: s } : null;
    }),
  ]);

  const activeEvm = evmScans.filter(Boolean);
  const activeSol = solScans.filter(Boolean);
  const activeSn = snScans.filter(Boolean);
  const activeSui = suiScans.filter(Boolean);
  const activeApt = aptScans.filter(Boolean);
  const activeCos = cosScans.filter(Boolean);
  const activeBtc = btcScans.filter(Boolean);

  if (mode !== 'scan') {
    // =========================================================================
    // PHASE 3: UNLOCK (EVM DeFi Auto-Withdraw + Solana Rent Close/Burn)
    // =========================================================================
    checkAbort();
    emit({ type: 'phase', phase: 'unlock', label: 'Unlocking DeFi positions & reclaiming Solana ATA rent' });

    if (cfg.withdrawDefi) {
      let defiIdx = 0;
      for (const { key, scan } of activeEvm) {
        checkAbort();
        if (scan.totalUsd < 0.01 && (!scan.activeChains || scan.activeChains.length === 0)) continue;
        if (defiIdx > 0) await new Promise((r) => setTimeout(r, 450));
        defiIdx++;
        try {
          const defiActs = await autoWithdrawDeFiPositions({
            privateKey: key.privateKey,
            config: internalCfg,
            minPositionUsd: cfg.minUsd,
            execute,
          });
          for (const a of defiActs) {
            const st =
              a.status === 'WITHDRAWN'
                ? 'SENT'
                : a.status === 'DRY_RUN_READY'
                  ? 'PLANNED'
                  : a.status === 'ERROR'
                    ? 'ERROR'
                    : 'SKIPPED';
            recordAction({
              ecosystem: 'evm',
              chain: a.chain || 'EVM',
              address: key.address,
              kind: 'defi_withdraw',
              symbol: a.protocol || 'DeFi',
              usd: a.usd || 0,
              feeUsd: 0,
              status: st,
              txHash: a.txHash,
              reason: a.reason || (st === 'SKIPPED' ? a.status : undefined),
            });
          }
        } catch (err) {
          emit({ type: 'log', level: 'warn', message: `DeFi check skipped for ${key.address}: ${err?.message?.slice(0, 100)}` });
        }
      }
    }

    // =========================================================================
    // PHASE 4: CONVERT (EVM Unwrap WETH/WPOL/WBNB + Solana Jupiter SPL -> SOL)
    // =========================================================================
    checkAbort();
    emit({ type: 'phase', phase: 'convert', label: 'Unwrapping wrapped native coins & swapping dust SPL -> SOL' });

    for (const { key, scan } of activeEvm) {
      checkAbort();
      for (const ch of scan.activeChains || []) {
        const wrappedAddr = WRAPPED_NATIVE_BY_CHAIN[ch.chainKey];
        if (!wrappedAddr) continue;
        const wTok = (ch.tokens || []).find(
          (t) => t.address?.toLowerCase() === wrappedAddr.toLowerCase() && (t.usd || 0) >= cfg.minUsd
        );
        if (!wTok) continue;
        try {
          const uw = await unwrapWrappedNative({
            chainKey: ch.chainKey,
            privateKey: key.privateKey,
            config: internalCfg,
            execute,
          });
          if (uw) {
            const st =
              uw.status === 'UNWRAPPED'
                ? 'SENT'
                : uw.status === 'DRY_RUN_UNWRAP'
                  ? 'PLANNED'
                  : uw.status === 'ERROR'
                    ? 'ERROR'
                    : 'SKIPPED';
            recordAction({
              ecosystem: 'evm',
              chain: ch.chainName,
              address: key.address,
              kind: 'unwrap_native',
              symbol: wTok.symbol || 'WETH',
              usd: wTok.usd || 0,
              feeUsd: 0.01,
              status: st,
              txHash: uw.txHash,
              explorerUrl: evmExplorerTx(ch.chainKey, uw.txHash),
              reason: uw.reason || (st === 'SKIPPED' ? uw.status : undefined),
            });
            if (st === 'SENT' || st === 'PLANNED') {
              ch._unwrappedAddr = wrappedAddr.toLowerCase();
              ch.nativeUsd = (ch.nativeUsd || 0) + (wTok.usd || 0);
            }
          }
        } catch (err) {
          recordAction({
            ecosystem: 'evm',
            chain: ch.chainName,
            address: key.address,
            kind: 'unwrap_native',
            symbol: wTok.symbol || 'WETH',
            usd: wTok.usd || 0,
            feeUsd: 0,
            status: 'ERROR',
            reason: err?.message?.slice(0, 120),
          });
        }
      }
    }

    // Solana liquid SPL -> SOL via Jupiter Swap v1 BEFORE rent close & SOL drain
    for (const { key, scan } of activeSol) {
      checkAbort();
      if (!scan.tokens?.length) continue;
      const swapRes = await swapSolanaTokensToSol({
        secretKey: key.secretKey,
        tokens: scan.tokens,
        prices,
        config: internalCfg,
        minUsd: cfg.minUsd,
        execute,
      });
      for (const a of swapRes.actions) {
        recordAction({ ecosystem: 'solana', chain: 'Solana', address: key.address, ...a });
      }
    }

    // =========================================================================
    // PHASE 5: CONSOLIDATE (ALL 7 ECOSYSTEMS -> COLLECTORS)
    // =========================================================================
    checkAbort();
    emit({ type: 'phase', phase: 'consolidate', label: 'Consolidating & bridging all assets to target collectors' });

    // 5A. EVM -> target.chain / target.token -> collectors.evm (Relay v2 -> Gas.zip v2 -> LI.FI + direct same-chain)
    const evmCollector = (cfg.collectors?.evm || '').trim();
    const targetChain = cfg.target?.chain || 'arbitrum';
    const targetToken = cfg.target?.token || 'ETH';
    if (!/^0x[a-fA-F0-9]{40}$/.test(evmCollector)) {
      const nonEmptyEvm = activeEvm.filter((x) => x.scan.totalUsd >= cfg.minUsd);
      if (nonEmptyEvm.length > 0) {
        recordAction({
          ecosystem: 'evm',
          chain: 'EVM',
          address: nonEmptyEvm[0].key.address,
          kind: 'evm_consolidate',
          symbol: 'ALL',
          usd: nonEmptyEvm.reduce((s, x) => s + x.scan.totalUsd, 0),
          feeUsd: 0,
          status: 'SKIPPED',
          reason: 'Set collectors.evm (0x...) to enable EVM sweep & bridge',
        });
      }
    } else {
      for (const { key, scan } of activeEvm) {
        checkAbort();
        for (const ch of scan.activeChains || []) {
          if (ch.chainTotalUsd < cfg.minUsd) continue;
          const isSameChain = ch.chainKey === targetChain;
          const isSameAddr = key.address.toLowerCase() === evmCollector.toLowerCase();

          // Same-chain direct sweep when source wallet !== collector
          if (isSameChain && !isSameAddr) {
            try {
              const sw = await sweepEvmWalletOnChain({
                chainKey: ch.chainKey,
                privateKey: key.privateKey,
                collectorAddress: evmCollector,
                tokensToSweep: (ch.tokens || []).filter(
                  (t) => !ch._unwrappedAddr || t.address?.toLowerCase() !== ch._unwrappedAddr
                ),
                prices,
                config: internalCfg,
                execute,
              });
              for (const act of sw.actions || []) {
                const st =
                  act.status === 'SENT'
                    ? 'SENT'
                    : act.status === 'DRY_RUN_READY'
                      ? 'PLANNED'
                      : act.status === 'ERROR'
                        ? 'ERROR'
                        : 'SKIPPED';
                recordAction({
                  ecosystem: 'evm',
                  chain: ch.chainName,
                  address: key.address,
                  kind: act.kind || 'evm_transfer',
                  symbol: act.symbol || ch.nativeSymbol,
                  usd: act.usd || 0,
                  feeUsd: act.feeUsd || 0,
                  status: st,
                  txHash: act.txHash,
                  explorerUrl: evmExplorerTx(ch.chainKey, act.txHash),
                  reason: act.reason || (st === 'SKIPPED' ? act.status : undefined),
                });
              }
            } catch (err) {
              recordAction({
                ecosystem: 'evm',
                chain: ch.chainName,
                address: key.address,
                kind: 'evm_transfer',
                symbol: ch.nativeSymbol,
                usd: ch.chainTotalUsd,
                feeUsd: 0,
                status: 'ERROR',
                reason: err?.message?.slice(0, 140),
              });
            }
            continue;
          }

          // Cross-chain ERC-20 tokens via Relay v2
          for (const tok of ch.tokens || []) {
            checkAbort();
            if (ch._unwrappedAddr && tok.address?.toLowerCase() === ch._unwrappedAddr) continue;
            if ((tok.usd || 0) < cfg.minUsd) continue;
            if (isSameChain && isSameAddr && tok.symbol?.toUpperCase() === targetToken.toUpperCase()) continue;

            const r = await bridgeCollectorChainViaRelay({
              originChainKey: ch.chainKey,
              targetChainKey: targetChain,
              targetTokenSymbol: targetToken,
              originCurrency: tok.address,
              originTokenSymbol: tok.symbol,
              amountWei: tok.raw,
              collectorPrivateKey: key.privateKey,
              recipientAddress: evmCollector,
              config: internalCfg,
              execute,
            });
            const st =
              r.status === 'BRIDGED'
                ? 'SENT'
                : r.status === 'DRY_RUN_READY'
                  ? 'PLANNED'
                  : r.status === 'ERROR'
                    ? 'ERROR'
                    : 'SKIPPED';
            const txHash = r.txHashes?.[r.txHashes.length - 1];
            recordAction({
              ecosystem: 'evm',
              chain: ch.chainName,
              address: key.address,
              kind: 'bridge_erc20',
              symbol: `${tok.symbol}->${targetChain} ${targetToken}`,
              usd: r.outUsd || tok.usd || 0,
              feeUsd: r.feeUsd || 0,
              status: st,
              txHash,
              explorerUrl: evmExplorerTx(ch.chainKey, txHash),
              reason: r.reason || (st === 'SKIPPED' ? r.status : undefined),
            });
          }

          // Cross-chain native gas coin LAST: Gas.zip v2 / Relay v2 / LI.FI fallback cascade
          if (isSameChain && isSameAddr) continue;
          if ((ch.nativeUsd || 0) >= cfg.minUsd) {
            let res = null;
            if (PREFER_GASZIP_NATIVE.has(ch.chainKey) && targetToken === 'ETH') {
              res = await bridgeNativeViaGasZip({
                originChainKey: ch.chainKey,
                targetChainKey: targetChain,
                privateKey: key.privateKey,
                recipientAddress: evmCollector,
                prices,
                config: internalCfg,
                execute,
              });
            }
            const okRes = (x) =>
              x &&
              (x.status === 'BRIDGED' ||
                x.status === 'BRIDGED_GASZIP' ||
                x.status === 'BRIDGED_LIFI' ||
                x.status === 'DRY_RUN_READY');

            if (!okRes(res)) {
              const relayRes = await bridgeCollectorChainViaRelay({
                originChainKey: ch.chainKey,
                targetChainKey: targetChain,
                targetTokenSymbol: targetToken,
                originTokenSymbol: ch.nativeSymbol,
                amountWei: ch.nativeRaw,
                collectorPrivateKey: key.privateKey,
                recipientAddress: evmCollector,
                config: internalCfg,
                execute,
              });
              if (okRes(relayRes)) {
                res = relayRes;
              } else if (!PREFER_GASZIP_NATIVE.has(ch.chainKey) && targetToken === 'ETH') {
                const gz = await bridgeNativeViaGasZip({
                  originChainKey: ch.chainKey,
                  targetChainKey: targetChain,
                  privateKey: key.privateKey,
                  recipientAddress: evmCollector,
                  prices,
                  config: internalCfg,
                  execute,
                });
                res = okRes(gz) ? gz : relayRes;
              } else {
                const lf = await bridgeNativeViaLiFi({
                  originChainKey: ch.chainKey,
                  targetChainKey: targetChain,
                  privateKey: key.privateKey,
                  recipientAddress: evmCollector,
                  config: internalCfg,
                  execute,
                });
                res = okRes(lf) ? lf : res || relayRes;
              }
            }

            const st =
              res.status === 'BRIDGED' ||
              res.status === 'BRIDGED_GASZIP' ||
              res.status === 'BRIDGED_LIFI'
                ? 'SENT'
                : res.status === 'DRY_RUN_READY'
                  ? 'PLANNED'
                  : res.status === 'ERROR'
                    ? 'ERROR'
                    : 'SKIPPED';
            const txHash = res.txHash || res.txHashes?.[res.txHashes.length - 1];
            recordAction({
              ecosystem: 'evm',
              chain: ch.chainName,
              address: key.address,
              kind: 'bridge_native',
              symbol: `${ch.nativeSymbol}->${targetChain} ${targetToken}`,
              usd: res.outUsd || ch.nativeUsd || 0,
              feeUsd: res.feeUsd || 0,
              status: st,
              txHash,
              explorerUrl: evmExplorerTx(ch.chainKey, txHash),
              reason: res.reason || (st === 'SKIPPED' ? res.status : undefined),
            });
          }
        }
      }
    }

    // 5B. Solana -> close empty ATAs + optional burnDust + exact 0-lamport SOL drain -> collectors.solana
    const solCollector = (cfg.collectors?.solana || '').trim();
    const solFeePayerRec = solCollector ? index.solana.get(solCollector) : null;
    for (const { key, scan } of activeSol) {
      checkAbort();
      if (scan.totalUsd < 0.01 && scan.emptyAccountsCount === 0 && !(cfg.burnDust && scan.tokens?.length)) {
        continue;
      }
      if (!solCollector) {
        recordAction({
          ecosystem: 'solana',
          chain: 'Solana',
          address: key.address,
          kind: 'solana_sweep',
          symbol: 'SOL',
          usd: scan.totalUsd,
          feeUsd: 0,
          status: 'SKIPPED',
          reason: 'Set collectors.solana to enable Solana rent reclaim & SOL drain',
        });
        continue;
      }
      const res = await sweepSolanaWallet({
        secretKey: key.secretKey,
        collectorAddress: solCollector,
        feePayerSecretKey: solFeePayerRec?.secretKey || null,
        emptyAccounts: scan.emptyAccounts || [],
        nonEmptyTokens: scan.tokens || [],
        burnDust: Boolean(cfg.burnDust),
        maxBurnUsd: Number(cfg.maxBurnUsd ?? 0.01),
        keepSol: false,
        prices,
        config: internalCfg,
        execute,
      });
      for (const act of res.actions || []) {
        const st =
          act.status === 'SENT'
            ? 'SENT'
            : act.status === 'DRY_RUN_READY'
              ? 'PLANNED'
              : act.status === 'ERROR'
                ? 'ERROR'
                : 'SKIPPED';
        recordAction({
          ecosystem: 'solana',
          chain: 'Solana',
          address: key.address,
          kind: act.kind || 'solana_sweep',
          symbol: act.count ? `SOL (${act.count} ATAs)` : 'SOL',
          usd: act.usd || 0,
          feeUsd: 0.0003,
          status: st,
          txHash: act.txHash,
          explorerUrl: act.txHash ? `https://solscan.io/tx/${act.txHash}` : undefined,
          reason: act.reason || (st === 'SKIPPED' ? act.status : undefined),
        });
      }
    }

    // 5C. Starknet -> AVNU Paymaster swap to USDC + Layerswap bridge -> collectors.evm
    if (cfg.starknetToEvm && activeSn.length > 0) {
      for (const { key, scan } of activeSn) {
        checkAbort();
        if (scan.totalUsd < cfg.minUsd) continue;
        const res = await sweepStarknetAccount({
          address: key.address,
          privateKey: key.privateKey,
          destinationEvmAddress: evmCollector,
          rpcUrl: cfg.rpc?.starknetRpc || undefined,
          minUsd: cfg.minUsd,
          execute,
        });
        for (const a of res.actions) {
          recordAction({ ecosystem: 'starknet', chain: 'Starknet', address: key.address, ...a });
        }
      }
    }

    // 5D. Sui -> collectors.sui
    const suiCollector = (cfg.collectors?.sui || '').trim();
    for (const { key, scan } of activeSui) {
      checkAbort();
      if ((scan.coinsUsd || 0) < cfg.minUsd) continue;
      if (!suiCollector) {
        recordAction({
          ecosystem: 'sui',
          chain: 'Sui',
          address: key.address,
          kind: 'sui_sweep',
          symbol: 'SUI',
          usd: scan.coinsUsd || 0,
          feeUsd: 0,
          status: 'SKIPPED',
          reason: 'Set collectors.sui to enable Sui sweep',
        });
        continue;
      }
      const res = await sweepSuiWallet({
        keypair: key.keypair,
        collectorAddress: suiCollector,
        prices,
        config: internalCfg,
        execute,
      });
      for (const act of res.actions || []) {
        const st =
          act.status === 'SENT'
            ? 'SENT'
            : act.status === 'DRY_RUN_READY'
              ? 'PLANNED'
              : act.status === 'ERROR'
                ? 'ERROR'
                : 'SKIPPED';
        recordAction({
          ecosystem: 'sui',
          chain: 'Sui',
          address: key.address,
          kind: act.kind || 'sui_sweep',
          symbol: act.symbol || 'SUI',
          usd: act.usd || 0,
          feeUsd: 0.005,
          status: st,
          txHash: act.txHash,
          explorerUrl: act.txHash ? `https://suiscan.xyz/mainnet/tx/${act.txHash}` : undefined,
          reason: act.reason || (st === 'SKIPPED' ? act.status : undefined),
        });
      }
    }

    // 5E. Aptos -> collectors.aptos
    const aptCollector = (cfg.collectors?.aptos || '').trim();
    for (const { key, scan } of activeApt) {
      checkAbort();
      if ((scan.assetsUsd || 0) < cfg.minUsd) continue;
      if (!aptCollector) {
        recordAction({
          ecosystem: 'aptos',
          chain: 'Aptos',
          address: key.address,
          kind: 'aptos_sweep',
          symbol: 'APT',
          usd: scan.assetsUsd || 0,
          feeUsd: 0,
          status: 'SKIPPED',
          reason: 'Set collectors.aptos to enable Aptos sweep',
        });
        continue;
      }
      const res = await sweepAptosWallet({
        account: key.account,
        collectorAddress: aptCollector,
        assetsToSweep: scan.assets || [],
        keepGasApt: scan.stakedApt > 0 ? 0.05 : 0,
        prices,
        config: internalCfg,
        execute,
      });
      for (const act of res.actions || []) {
        const st =
          act.status === 'SENT'
            ? 'SENT'
            : act.status === 'DRY_RUN_READY'
              ? 'PLANNED'
              : act.status === 'ERROR'
                ? 'ERROR'
                : 'SKIPPED';
        recordAction({
          ecosystem: 'aptos',
          chain: 'Aptos',
          address: key.address,
          kind: act.kind || 'aptos_sweep',
          symbol: 'APT',
          usd: act.usd || 0,
          feeUsd: 0.005,
          status: st,
          txHash: act.txHash,
          explorerUrl: act.txHash ? `https://explorer.aptoslabs.com/txn/${act.txHash}` : undefined,
          reason: act.reason || (st === 'SKIPPED' ? act.status : undefined),
        });
      }
    }

    // 5F. Cosmos -> collectors.cosmos[chainKey] (supports both `cosmoshub` and legacy `cosmos` alias)
    const cosmosCollectors = cfg.collectors?.cosmos || {};
    for (const { key, scan } of activeCos) {
      checkAbort();
      if ((scan.liquidUsd || 0) < cfg.minUsd) continue;
      const col = (
        cosmosCollectors[scan.chainKey] ||
        (scan.chainKey === 'cosmoshub' ? cosmosCollectors.cosmos : '') ||
        ''
      ).trim();
      if (!col) {
        recordAction({
          ecosystem: 'cosmos',
          chain: scan.chainName || scan.chainKey,
          address: key.address,
          kind: 'cosmos_sweep',
          symbol: scan.symbol || 'ATOM',
          usd: scan.liquidUsd || 0,
          feeUsd: 0,
          status: 'SKIPPED',
          reason: `Set collectors.cosmos.${scan.chainKey} to sweep ${scan.chainName}`,
        });
        continue;
      }
      const res = await sweepCosmosAccount({
        chainKey: scan.chainKey,
        privateKeyHex: key.privateKey,
        collectorAddress: col,
        prices,
        config: internalCfg,
        execute,
      });
      for (const act of res.actions || []) {
        const st =
          act.status === 'SENT'
            ? 'SENT'
            : act.status === 'DRY_RUN_READY'
              ? 'PLANNED'
              : act.status === 'ERROR'
                ? 'ERROR'
                : 'SKIPPED';
        recordAction({
          ecosystem: 'cosmos',
          chain: scan.chainName || scan.chainKey,
          address: key.address,
          kind: act.kind || 'cosmos_sweep',
          symbol: act.symbol || scan.symbol,
          usd: act.usd || 0,
          feeUsd: 0.01,
          status: st,
          txHash: act.txHash,
          explorerUrl: act.txHash ? `https://www.mintscan.io/cosmos/tx/${act.txHash}` : undefined,
          reason: act.reason || (st === 'SKIPPED' ? act.status : undefined),
        });
      }
    }

    // 5G. Bitcoin -> collectors.btc (Ordinals/Runes 546-10k sat protected!)
    const btcCollector = (cfg.collectors?.btc || '').trim();
    for (const { key, scan } of activeBtc) {
      checkAbort();
      if ((scan.totalUsd || 0) < cfg.minUsd) continue;
      if (!btcCollector) {
        recordAction({
          ecosystem: 'bitcoin',
          chain: 'Bitcoin',
          address: key.address,
          kind: 'btc_sweep',
          symbol: 'BTC',
          usd: scan.totalUsd || 0,
          feeUsd: 0,
          status: 'SKIPPED',
          reason: 'Set collectors.btc to sweep spendable BTC UTXOs (Ordinals auto-protected)',
        });
        continue;
      }
      const res = await sweepBitcoinAddress({
        address: key.address,
        format: key.format,
        privateKeyBytes: key.privateKeyBytes || null,
        collectorAddress: btcCollector,
        prices,
        minUsd: cfg.minUsd,
        execute,
      });
      for (const a of res.actions) {
        recordAction({ ecosystem: 'bitcoin', chain: 'Bitcoin', address: key.address, ...a });
      }
    }
  }

  // =========================================================================
  // PHASE 6: REPORT
  // =========================================================================
  emit({ type: 'phase', phase: 'report', label: 'Finalizing audit report' });
  const totals = {
    foundUsd: Object.values(byEcosystem).reduce((s, b) => s + b.foundUsd, 0),
    plannedUsd: Object.values(byEcosystem).reduce((s, b) => s + b.plannedUsd, 0),
    sentUsd: Object.values(byEcosystem).reduce((s, b) => s + b.sentUsd, 0),
    feesUsd: Object.values(byEcosystem).reduce((s, b) => s + b.feesUsd, 0),
    errors: actions.filter((a) => a.status === 'ERROR').length,
  };

  const report = {
    mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    totals,
    byEcosystem,
    actions,
  };
  emit({ type: 'summary', report });
  return report;
}

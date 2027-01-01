import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    fundContractFromFeePayer,
    getContractState,
    getSoroswapQuote,
    initPlaygroundConfig,
    NETWORK_CONFIGS,
    prepareBlendAction,
    prepareSoroswapSwap,
    prepareTokenTransfer,
    relaySignedTransaction,
    resolveInitialNetwork,
    resolveInitialSponsorUrl,
    saveNetwork,
    setActiveNetwork,
    setSponsorUrl,
    type ContractState,
    type PlaygroundConfig,
    type PrepareResponse,
    type StellarNetworkId,
} from './stellarClient';
import {
    BUILTIN_TOKENS,
    inspectTokenContract,
    loadCustomTokens,
    mergeTokenLists,
    saveCustomTokens,
    type TokenInfo,
} from './tokens';
import { prepareBlendClaim, prepareBlendCombo } from './protocols';
import { AquariusTab } from './components/AquariusTab';
import { DefindexTab } from './components/DefindexTab';
import { ContractBuilderTab } from './components/ContractBuilderTab';
import { InfoPage } from './InfoPage';
import { useWalletContext, WalletConnector } from './wallet-standard/react';

const TESTNET_PASSPHRASE = NETWORK_CONFIGS.testnet.networkPassphrase;
const MAINNET_PASSPHRASE = NETWORK_CONFIGS.public.networkPassphrase;

type TxLogEntry = {
    id: string;
    ok: boolean;
    summary: string;
    txHash?: string;
    explorerUrl?: string;
    ledger?: number;
    feeXlm?: string;
    keyType?: string;
    keyId?: string;
    signatureBytes?: number;
    elapsedMs?: number;
    error?: string;
};

type DebugLevel = 'info' | 'ok' | 'warn' | 'err';

type DebugLogEntry = {
    id: string;
    time: string;
    level: DebugLevel;
    msg: string;
    detail?: string;
};

function formatTimeNow(): string {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    const ms = String(d.getMilliseconds()).padStart(3, '0');
    return `${hh}:${mm}:${ss}.${ms}`;
}

function serializeDetail(detail: unknown): string | undefined {
    if (detail === undefined) return undefined;
    if (typeof detail === 'string') return detail;
    try {
        return JSON.stringify(detail);
    } catch {
        return String(detail);
    }
}

type TabId = 'soroswap' | 'aquarius' | 'defindex' | 'blend' | 'transfer' | 'builder';

export function App() {
    const { account, wallet, signAuthEntry } = useWalletContext();

    const [network, setNetwork] = useState<StellarNetworkId>(() => resolveInitialNetwork());
    const [config, setConfig] = useState<PlaygroundConfig | null>(null);
    const [state, setState] = useState<ContractState | null>(null);
    const [activeTab, setActiveTab] = useState<TabId>('soroswap');
    const [showInfo, setShowInfo] = useState<boolean>(false);
    const [busyMsg, setBusyMsg] = useState<string>('');
    const [busyStartedAt, setBusyStartedAt] = useState<number | null>(null);
    const [busyElapsedSec, setBusyElapsedSec] = useState<number>(0);
    const [banner, setBanner] = useState<{ kind: 'info' | 'warn' | 'err'; text: string } | null>(null);
    const [logs, setLogs] = useState<TxLogEntry[]>([]);
    const [debugLogs, setDebugLogs] = useState<DebugLogEntry[]>([]);
    const [copiedDebug, setCopiedDebug] = useState(false);
    const debugLogEndRef = useRef<HTMLDivElement | null>(null);

    const isMainnet = network === 'public';
    const networkLabel = isMainnet ? 'Mainnet' : 'Testnet';
    const activePassphrase = config?.networkPassphrase || (isMainnet ? MAINNET_PASSPHRASE : TESTNET_PASSPHRASE);

    // Tracked multi-asset tokens state
    const [customTokens, setCustomTokens] = useState<TokenInfo[]>(() => loadCustomTokens(resolveInitialNetwork()));
    const [showAllTokens, setShowAllTokens] = useState(false);
    const [showAddToken, setShowAddToken] = useState(false);
    const [addTokenInput, setAddTokenInput] = useState('');
    const [addTokenBusy, setAddTokenBusy] = useState(false);
    const [addTokenErr, setAddTokenErr] = useState<string | null>(null);

    const trackedTokens = useMemo(
        () => mergeTokenLists(BUILTIN_TOKENS[network], customTokens),
        [network, customTokens],
    );
    const blendTokens = useMemo(
        () => trackedTokens.filter((t) => t.blendReserve),
        [trackedTokens],
    );

    // Soroswap state
    const [swapFromId, setSwapFromId] = useState<string>(() => BUILTIN_TOKENS[resolveInitialNetwork()][0].contractId);
    const [swapToId, setSwapToId] = useState<string>(() => BUILTIN_TOKENS[resolveInitialNetwork()][1].contractId);
    const [swapAmount, setSwapAmount] = useState(() => (resolveInitialNetwork() === 'public' ? '0.1' : '1'));
    const [swapSlippage, setSwapSlippage] = useState('100');
    const [swapQuote, setSwapQuote] = useState<string>('Estimated output: —');

    // Blend state
    const [blendAction, setBlendAction] = useState<
        'supply_collateral' | 'withdraw_collateral' | 'borrow' | 'repay' | 'supply_and_borrow' | 'claim_emissions'
    >('supply_collateral');
    const [blendAssetId, setBlendAssetId] = useState<string>(() => BUILTIN_TOKENS[resolveInitialNetwork()][0].contractId);
    const [blendAmount, setBlendAmount] = useState(() => (resolveInitialNetwork() === 'public' ? '0.1' : '1'));
    const [blendBorrowAssetId, setBlendBorrowAssetId] = useState<string>(() => BUILTIN_TOKENS[resolveInitialNetwork()][1].contractId);
    const [blendBorrowAmount, setBlendBorrowAmount] = useState(() => (resolveInitialNetwork() === 'public' ? '0.01' : '0.05'));

    // Transfer state
    const [xferAssetId, setXferAssetId] = useState<string>(() => BUILTIN_TOKENS[resolveInitialNetwork()][0].contractId);
    const [xferAmount, setXferAmount] = useState(() => (resolveInitialNetwork() === 'public' ? '0.1' : '0.5'));
    const [xferAmountRaw, setXferAmountRaw] = useState<bigint | undefined>(undefined);
    const [xferRecipient, setXferRecipient] = useState('');

    const swapFromToken = trackedTokens.find((t) => t.contractId === swapFromId) ?? trackedTokens[0];
    const swapToToken = trackedTokens.find((t) => t.contractId === swapToId) ?? trackedTokens[1] ?? trackedTokens[0];
    const blendAssetToken = blendTokens.find((t) => t.contractId === blendAssetId) ?? blendTokens[0];
    const blendBorrowToken = blendTokens.find((t) => t.contractId === blendBorrowAssetId) ?? blendTokens[1] ?? blendTokens[0];
    const xferAssetToken = trackedTokens.find((t) => t.contractId === xferAssetId) ?? trackedTokens[0];

    // Raw XDR state
    const [rawXdrInput, setRawXdrInput] = useState('');
    const [rawReplaceSource, setRawReplaceSource] = useState(true);
    const [preparedXdrOut, setPreparedXdrOut] = useState('');

    const [sponsorRelayUrl] = useState(() => resolveInitialSponsorUrl());

    const connectedAddress = account?.address ?? '';
    const isContractAddress = connectedAddress.startsWith('C');
    const showingInfo = !account || showInfo;
    const isBusy = Boolean(busyMsg);
    const isMultiSig = Boolean(state && state.account.deployed && state.account.threshold > 1);

    const addDebug = useCallback((level: DebugLevel, msg: string, detail?: unknown) => {
        const time = formatTimeNow();
        const detailStr = serializeDetail(detail);
        const consoleMethod = level === 'err' ? console.error : level === 'warn' ? console.warn : console.log;
        if (detailStr !== undefined) {
            consoleMethod(`[playground ${time}] ${msg}`, detail);
        } else {
            consoleMethod(`[playground ${time}] ${msg}`);
        }
        setDebugLogs((prev) => {
            const next = [
                ...prev,
                {
                    id: `${Date.now()}-${Math.random()}`,
                    time,
                    level,
                    msg,
                    detail: detailStr,
                },
            ];
            return next.length > 200 ? next.slice(next.length - 200) : next;
        });
    }, []);

    useEffect(() => {
        if (!busyMsg) {
            setBusyStartedAt(null);
            setBusyElapsedSec(0);
            return;
        }
        const started = busyStartedAt ?? Date.now();
        if (busyStartedAt === null) {
            setBusyStartedAt(started);
        }
        const timer = window.setInterval(() => {
            setBusyElapsedSec(Math.floor((Date.now() - started) / 1000));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [busyMsg, busyStartedAt]);

    useEffect(() => {
        debugLogEndRef.current?.scrollIntoView({ block: 'nearest' });
    }, [debugLogs]);

    useEffect(() => {
        if (!wallet && !account) {
            addDebug('info', 'Wallet disconnected');
            return;
        }
        const featureNames = wallet ? Object.keys(wallet.features || {}) : [];
        addDebug('info', `Wallet connected: ${wallet?.name || '(unknown)'}`, {
            address: account?.address || null,
            hasSignAuthEntry: featureNames.includes('stellar:signAuthEntry'),
            features: featureNames,
            accountFeatures: account?.features || [],
            chains: account?.chains || [],
        });
    }, [wallet, account, addDebug]);

    useEffect(() => {
        setActiveNetwork(network);
        setSponsorUrl(sponsorRelayUrl);
        initPlaygroundConfig(addDebug, { network, sponsorUrl: sponsorRelayUrl })
            .then((cfg) => {
                setConfig(cfg);
                if (cfg.feePayerPublicKey) {
                    setXferRecipient((prev) => prev || cfg.feePayerPublicKey);
                }
            })
            .catch((err) => {
                setBanner({ kind: 'err', text: `Failed to initialize ${networkLabel} fee-payer: ${err.message}` });
            });
    }, [addDebug, network, sponsorRelayUrl, networkLabel]);

    const refreshState = useCallback(async () => {
        if (!connectedAddress || !isContractAddress) {
            setState(null);
            return;
        }
        setActiveNetwork(network);
        try {
            const next = await getContractState(connectedAddress, trackedTokens);
            setState(next);
        } catch (err: any) {
            setBanner({ kind: 'err', text: err?.message || String(err) });
        }
    }, [connectedAddress, isContractAddress, network, trackedTokens]);

    useEffect(() => {
        void refreshState();
    }, [refreshState]);

    useEffect(() => {
        if (connectedAddress) {
            setShowInfo(false);
        }
    }, [connectedAddress]);

    useEffect(() => {
        setActiveNetwork(network);
        if (!account || !swapFromToken || !swapToToken) {
            return;
        }
        const timer = setTimeout(async () => {
            try {
                const q = await getSoroswapQuote(swapFromToken, swapToToken, swapAmount.trim() || '1');
                const routeSuffix =
                    q.path.length > 2
                        ? ` (via ${q.path.slice(1, -1).map((t) => t.symbol).join(' → ')})`
                        : '';
                setSwapQuote(
                    `Estimated output: ${q.amountIn} ${q.fromAsset} → ${q.amountOut} ${q.toAsset}${routeSuffix}`,
                );
            } catch (err: any) {
                setSwapQuote(`Quote error: ${err?.message || String(err)}`);
            }
        }, 250);
        return () => clearTimeout(timer);
    }, [swapFromToken, swapToToken, swapAmount, network, account]);

    async function runWithExtensionAuth(
        actionLabel: string,
        prepareFn: (ledgerBuffer: number) => Promise<PrepareResponse>,
        submit = true,
    ) {
        if (!account || !wallet) {
            throw new Error('Connect your Starfish wallet first');
        }
        if (!isContractAddress) {
            throw new Error(`Connected account ${connectedAddress} is not a C... PQ smart account`);
        }

        const latestState = state?.contractId === connectedAddress ? state : await getContractState(connectedAddress);
        const multiSigMode = latestState.account.threshold > 1;
        const ledgerBuffer = multiSigMode ? 720 : 100;

        const startedAt = Date.now();
        setBanner(null);
        setBusyStartedAt(startedAt);
        setBusyElapsedSec(0);
        setBusyMsg(`1/3 Simulating operation on ${networkLabel} RPC...`);

        addDebug('info', `Starting flow: ${actionLabel}`, {
            wallet: wallet.name,
            contractId: connectedAddress,
            submit,
            threshold: latestState.account.threshold,
            signersCount: latestState.account.signers.length,
        });

        const prepStart = Date.now();
        const prep = await prepareFn(ledgerBuffer);
        addDebug('ok', `Prepared op (${Date.now() - prepStart} ms): ${prep.summary}`, {
            validUntilLedger: prep.validUntilLedger,
            authEntriesCount: prep.authEntriesXdr.length,
            preimagesCount: prep.preimages.length,
            txXdrLength: prep.txXdr.length,
        });

        const signedEntries: Array<{
            index: number;
            signatureScVal: string;
            keyType?: string;
            keyId?: string;
            signatureBytes: number;
        }> = [];

        for (let i = 0; i < prep.preimages.length; i++) {
            const item = prep.preimages[i];
            setBusyMsg(
                multiSigMode
                    ? `2/3 Waiting for ${latestState.account.threshold}-of-${latestState.account.signers.length} E2EE ML-DSA approvals in ${wallet.name} (${i + 1}/${prep.preimages.length})...`
                    : `2/3 Approve ML-DSA signature (${i + 1}/${prep.preimages.length}) in ${wallet.name} extension...`,
            );
            addDebug(
                'info',
                `Calling wallet.signAuthEntry (${i + 1}/${prep.preimages.length})`,
                {
                    authEntryIndex: item.index,
                    preimageLen: item.preimageBase64.length,
                    preimagePrefix: item.preimageBase64.slice(0, 24),
                    accountAddress: account.address,
                    networkPassphrase: activePassphrase,
                },
            );

            const signStart = Date.now();
            let sigRes: Awaited<ReturnType<typeof signAuthEntry>>;
            try {
                sigRes = await signAuthEntry({
                    authEntry: item.preimageBase64,
                    account,
                    networkPassphrase: activePassphrase,
                });
            } catch (err: any) {
                addDebug('err', `signAuthEntry rejected (${Date.now() - signStart} ms)`, {
                    code: err?.code,
                    message: err?.message || String(err),
                    data: err?.data,
                    stack: err?.stack,
                });
                throw err;
            }

            const sigKeys = sigRes && typeof sigRes === 'object' ? Object.keys(sigRes) : [];
            addDebug('ok', `signAuthEntry resolved (${Date.now() - signStart} ms)`, {
                keys: sigKeys,
                hasSignatureScVal: Boolean(sigRes?.signatureScVal),
                keyType: sigRes?.keyType ?? null,
                keyId: sigRes?.keyId ?? null,
                signatureBytes: sigRes?.signature?.length ?? 0,
                signerAddress: sigRes?.signerAddress ?? null,
            });

            if (!sigRes.signatureScVal) {
                throw new Error(
                    `Wallet '${wallet.name}' did not return signatureScVal (rebuild & reload the extension and ensure the selected account keyType is ML-DSA)`,
                );
            }
            signedEntries.push({
                index: item.index,
                signatureScVal: sigRes.signatureScVal,
                keyType: sigRes.keyType,
                keyId: sigRes.keyId,
                signatureBytes: sigRes.signature?.length ?? 0,
            });
        }

        const primary = signedEntries[0];

        setBusyMsg(
            submit
                ? `3/3 Re-simulating ML-DSA proof & submitting on ${networkLabel}...`
                : '3/3 Re-simulating ML-DSA proof & assembling XDR...',
        );
        addDebug('info', `Submitting signed auth entries on ${networkLabel}`, {
            submit,
            validUntilLedger: prep.validUntilLedger,
            signedEntriesCount: signedEntries.length,
        });

        const relayStart = Date.now();
        const relay = await relaySignedTransaction(
            {
                txXdr: prep.txXdr,
                authEntriesXdr: prep.authEntriesXdr,
                validUntilLedger: prep.validUntilLedger,
                signedEntries: signedEntries.map(({ index, signatureScVal }) => ({ index, signatureScVal })),
                submit,
            },
            addDebug,
        );

        const elapsedMs = Date.now() - startedAt;

        if (!submit) {
            setPreparedXdrOut(relay.preparedXdr || '');
            addDebug('ok', `Assembled prepared XDR (${Date.now() - relayStart} ms)`, {
                feeStroops: relay.feeStroops,
                feeXlm: relay.feeXlm,
            });
            setBanner({
                kind: 'info',
                text: `Prepared XDR (${primary?.keyType || 'ML-DSA'}, ${primary?.signatureBytes} B sig, ${relay.feeStroops} stroops fee).`,
            });
            return;
        }

        addDebug('ok', `Confirmed on ${networkLabel} (${Date.now() - relayStart} ms, total ${elapsedMs} ms)`, {
            txHash: relay.txHash,
            ledger: relay.ledger,
            feeXlm: relay.feeXlm,
        });

        setLogs((prev) => [
            {
                id: `${Date.now()}-${Math.random()}`,
                ok: true,
                summary: prep.summary,
                txHash: relay.txHash,
                explorerUrl: relay.explorerUrl,
                ledger: relay.ledger,
                feeXlm: relay.feeXlm,
                keyType: primary?.keyType || 'ml-dsa',
                keyId: primary?.keyId,
                signatureBytes: primary?.signatureBytes,
                elapsedMs,
            },
            ...prev,
        ]);
        setBanner({ kind: 'info', text: `${prep.summary} confirmed in ledger #${relay.ledger}` });
        await refreshState();
    }

    async function handleAction(fn: () => Promise<void>) {
        try {
            await fn();
        } catch (err: any) {
            const msg = err?.message || String(err);
            addDebug('err', `Action failed: ${msg}`, {
                code: err?.code,
                data: err?.data,
            });
            setBanner({ kind: 'err', text: msg });
            setLogs((prev) => [
                { id: `${Date.now()}-${Math.random()}`, ok: false, summary: 'Action failed', error: msg },
                ...prev,
            ]);
        } finally {
            setBusyMsg('');
        }
    }

    async function copyDebugLogs() {
        const text = debugLogs
            .map((e) => `[${e.time}] [${e.level.toUpperCase()}] ${e.msg}${e.detail ? `\n  ${e.detail}` : ''}`)
            .join('\n');
        try {
            await navigator.clipboard.writeText(text);
            setCopiedDebug(true);
            window.setTimeout(() => setCopiedDebug(false), 1500);
        } catch {
            addDebug('warn', 'Clipboard write failed; inspect browser console for full log');
        }
    }

    async function handleFund() {
        await handleAction(async () => {
            if (!isContractAddress) {
                throw new Error('Connect a C... PQ smart account first');
            }
            setBusyMsg('Requesting 10 Testnet XLM from WASM-gated sponsor...');
            const res = await fundContractFromFeePayer(connectedAddress, '10', addDebug);
            setBanner({ kind: 'info', text: `Funded 10 Testnet XLM (tx ${res.txHash.slice(0, 10)}...)` });
            await refreshState();
        });
    }

    function handleNetworkChange(nextNet: StellarNetworkId) {
        setNetwork(nextNet);
        saveNetwork(nextNet);
        setActiveNetwork(nextNet);
        setCustomTokens(loadCustomTokens(nextNet));
        setShowAddToken(false);
        setAddTokenErr(null);
        setBanner(null);
        setState(null);
        setPreparedXdrOut('');
        setXferAmountRaw(undefined);
        const nextBuiltins = BUILTIN_TOKENS[nextNet];
        setSwapFromId(nextBuiltins[0].contractId);
        setSwapToId(nextBuiltins[1].contractId);
        setBlendAssetId(nextBuiltins[0].contractId);
        setBlendBorrowAssetId(nextBuiltins[1].contractId);
        setXferAssetId(nextBuiltins[0].contractId);
        if (nextNet === 'public') {
            setSwapAmount('0.1');
            setBlendAmount('0.1');
            setBlendBorrowAmount('0.01');
            setXferAmount('0.1');
        } else {
            setSwapAmount('1');
            setBlendAmount('1');
            setBlendBorrowAmount('0.05');
            setXferAmount('0.5');
        }
    }

    async function handleAddCustomToken() {
        const input = addTokenInput.trim();
        if (!input) return;
        setActiveNetwork(network);
        setAddTokenBusy(true);
        setAddTokenErr(null);
        try {
            const info = await inspectTokenContract(input, network);
            if (trackedTokens.some((t) => t.contractId === info.contractId)) {
                setAddTokenErr(`${info.symbol} is already in your token list`);
                return;
            }
            const next = [...customTokens, info];
            setCustomTokens(next);
            saveCustomTokens(network, next);
            setAddTokenInput('');
            setShowAddToken(false);
            addDebug('ok', `Added custom token ${info.symbol} (${info.contractId})`);
        } catch (err: any) {
            setAddTokenErr(err?.message || String(err));
        } finally {
            setAddTokenBusy(false);
        }
    }

    function handleRemoveCustomToken(contractId: string) {
        const next = customTokens.filter((t) => t.contractId !== contractId);
        setCustomTokens(next);
        saveCustomTokens(network, next);
        const fallback = BUILTIN_TOKENS[network][0].contractId;
        if (swapFromId === contractId) setSwapFromId(fallback);
        if (swapToId === contractId) setSwapToId(BUILTIN_TOKENS[network][1].contractId);
        if (xferAssetId === contractId) setXferAssetId(fallback);
    }

    const blendCollateralSummary = useMemo(() => {
        if (!state) return '—';
        const nonZero = state.blend.positions.filter((p) => p.collateralRaw > 0n);
        if (nonZero.length === 0) return `${state.blend.collateral.XLM} XLM / ${state.blend.collateral.USDC} USDC`;
        return nonZero.map((p) => `${p.collateral} ${p.symbol}`).join(' / ');
    }, [state]);

    const blendDebtSummary = useMemo(() => {
        if (!state) return 'Debt: —';
        const nonZero = state.blend.positions.filter((p) => p.debtRaw > 0n);
        if (nonZero.length === 0) return `Debt: ${state.blend.debt.XLM} XLM / ${state.blend.debt.USDC} USDC`;
        return `Debt: ${nonZero.map((p) => `${p.debt} ${p.symbol}`).join(' / ')}`;
    }, [state]);

    const displayedTokens = useMemo(() => {
        if (showAllTokens) return trackedTokens;
        return trackedTokens.filter((t) => {
            if (t.symbol === 'XLM' || t.symbol === 'USDC' || t.custom) return true;
            const bal = state?.tokenBalances[t.contractId];
            return Boolean(bal && bal.raw > 0n);
        });
    }, [showAllTokens, trackedTokens, state]);

    return (
        <div className="wrap">
            <header>
                <div className="header-top">
                    <h1>
                        <img src="./pq-shield-64.png" alt="Stellar PQ" className="header-logo" />
                        <span>Stellar PQ Smart Account Playground</span>
                    </h1>
                    <div className="header-actions">
                        <select
                            style={{ width: 96, padding: '6px 8px' }}
                            value={network}
                            onChange={(e) => handleNetworkChange(e.target.value as StellarNetworkId)}
                            disabled={isBusy}
                        >
                            <option value="testnet">Testnet</option>
                            <option value="public">Mainnet</option>
                        </select>
                        {account && (
                            <>
                                {!isMainnet && (
                                    <button className="secondary" onClick={handleFund} disabled={isBusy || !isContractAddress}>
                                        +10 XLM
                                    </button>
                                )}
                                <button className="secondary" onClick={refreshState} disabled={isBusy || !isContractAddress}>
                                    Refresh
                                </button>
                                <button className="secondary" onClick={() => setShowInfo((v) => !v)} disabled={isBusy}>
                                    {showInfo ? 'Playground' : 'About'}
                                </button>
                            </>
                        )}
                        <WalletConnector />
                    </div>
                </div>
                <div className="meta-line">
                    {config ? (
                        <span>
                            RPC: {config.rpcUrl} · Sponsor (WASM-gated):{' '}
                            {config.feePayerPublicKey || config.sponsorError || 'Not configured'}
                        </span>
                    ) : (
                        `Connecting to ${networkLabel} sponsor (${sponsorRelayUrl})...`
                    )}
                </div>
            </header>

            {isMainnet ? (
                <div className={`status-banner ${config?.sponsorConfigured === false ? 'err' : 'warn'}`}>
                    {config?.sponsorConfigured === false
                        ? `MAINNET MODE — Real XLM & USDC. Sponsor relay (${sponsorRelayUrl}) unavailable or missing MAINNET_FEE_PAYER_SECRET: ${config.sponsorError || 'unconfigured'}`
                        : `MAINNET MODE — Real XLM & USDC. Gas is sponsored by the WASM-hash-gated fee-payer (${config?.feePayerPublicKey || '...'}).`}
                </div>
            ) : (
                config &&
                !config.sponsorConfigured && (
                    <div className="status-banner warn">
                        Sponsor relay ({sponsorRelayUrl}) unreachable ({config.sponsorError || 'offline'}) — start{' '}
                        <span className="mono">local-server.ts</span> or pass <span className="mono">?sponsor=&lt;url&gt;</span>.
                    </div>
                )
            )}

            {busyMsg && (
                <div className="status-banner info">
                    {busyMsg} ({busyElapsedSec}s)
                </div>
            )}
            {!busyMsg && banner && <div className={`status-banner ${banner.kind}`}>{banner.text}</div>}

            {account && !isContractAddress && (
                <div className="status-banner warn">
                    Connected address <span className="mono">{connectedAddress}</span> is a classic <span className="mono">G...</span> key. Switch to a <span className="mono">C...</span> PQ smart account in the wallet dropdown to authorize Soroban actions.
                </div>
            )}

            {showingInfo ? (
                <InfoPage
                    isConnected={Boolean(account)}
                    onBackToPlayground={() => setShowInfo(false)}
                    networkLabel={networkLabel}
                    sponsorPublicKey={config?.feePayerPublicKey}
                />
            ) : (
                <>
            {isMultiSig && state && (
                <div className="status-banner info">
                    Multi-Sig Account ({state.account.threshold}-of-{state.account.signers.length}) — E2EE ML-KEM-1024
                    co-signing is coordinated directly inside your <strong>Stellar PQ Wallet</strong> extensions.
                    Co-signers see a badge on their extension icon and can approve from any browser tab.
                </div>
            )}
            <div className="two-col">
                <div className="card">
                    <div className="tabs">
                        {(
                            [
                                ['soroswap', 'Soroswap DEX'],
                                ['aquarius', 'Aquarius AMM'],
                                ['defindex', 'DeFindex Vaults'],
                                ['blend', 'Blend Lending'],
                                ['transfer', 'Transfer'],
                                ['builder', 'Contract Builder'],
                            ] as Array<[TabId, string]>
                        ).map(([id, label]) => (
                            <button
                                key={id}
                                className={`tab${activeTab === id ? ' active' : ''}`}
                                onClick={() => setActiveTab(id)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    {activeTab === 'soroswap' && (
                        <div>
                            <div className="pair-row" style={{ marginBottom: 10 }}>
                                <div style={{ flex: 1 }}>
                                    <label>From Token</label>
                                    <select
                                        value={swapFromToken?.contractId ?? ''}
                                        onChange={(e) => setSwapFromId(e.target.value)}
                                        disabled={isBusy}
                                    >
                                        {trackedTokens.map((t) => (
                                            <option key={t.contractId} value={t.contractId}>
                                                {t.symbol} — {t.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <button
                                    type="button"
                                    className="secondary flip-btn"
                                    title="Flip swap direction"
                                    disabled={isBusy}
                                    onClick={() => {
                                        if (swapFromToken && swapToToken) {
                                            setSwapFromId(swapToToken.contractId);
                                            setSwapToId(swapFromToken.contractId);
                                        }
                                    }}
                                >
                                    ⇄
                                </button>
                                <div style={{ flex: 1 }}>
                                    <label>To Token</label>
                                    <select
                                        value={swapToToken?.contractId ?? ''}
                                        onChange={(e) => setSwapToId(e.target.value)}
                                        disabled={isBusy}
                                    >
                                        {trackedTokens.map((t) => (
                                            <option key={t.contractId} value={t.contractId}>
                                                {t.symbol} — {t.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>
                            <div className="grid">
                                <div>
                                    <label>Amount In ({swapFromToken?.symbol ?? '—'})</label>
                                    <input value={swapAmount} onChange={(e) => setSwapAmount(e.target.value)} />
                                </div>
                                <div>
                                    <label>Slippage Tolerance (bps)</label>
                                    <input value={swapSlippage} onChange={(e) => setSwapSlippage(e.target.value)} />
                                </div>
                            </div>
                            <div className="signer-pill">{swapQuote}</div>
                            <div className="row" style={{ marginTop: 12 }}>
                                <button
                                    disabled={isBusy || !isContractAddress || !swapFromToken || !swapToToken}
                                    onClick={() =>
                                        handleAction(() =>
                                            runWithExtensionAuth('Soroswap swap', (ledgerBuffer) =>
                                                prepareSoroswapSwap(
                                                    {
                                                        contractId: connectedAddress,
                                                        fromToken: swapFromToken,
                                                        toToken: swapToToken,
                                                        amount: swapAmount.trim(),
                                                        slippageBps: Number(swapSlippage || 100),
                                                        ledgerBuffer,
                                                    },
                                                    addDebug,
                                                ),
                                            ),
                                        )
                                    }
                                >
                                    Swap {swapFromToken?.symbol ?? ''} → {swapToToken?.symbol ?? ''} via Soroswap
                                </button>
                            </div>
                            <div className="hint">
                                Supports direct and automatic 2-hop routing via XLM / USDC. Router:{' '}
                                <span className="mono">{config?.contracts.soroswapRouter || 'CCJUD...E7BRD'}</span>
                                {state?.soroswap.spotXlmToUsdc && (
                                    <> · Spot: 1 XLM ≈ {state.soroswap.spotXlmToUsdc} USDC</>
                                )}
                            </div>
                        </div>
                    )}

                    {activeTab === 'aquarius' && (
                        <AquariusTab
                            network={network}
                            config={config}
                            tokens={trackedTokens}
                            connectedAddress={connectedAddress}
                            isContractAddress={isContractAddress}
                            isBusy={isBusy}
                            addDebug={addDebug}
                            handleAction={handleAction}
                            runWithExtensionAuth={runWithExtensionAuth}
                        />
                    )}

                    {activeTab === 'defindex' && (
                        <DefindexTab
                            network={network}
                            config={config}
                            tokens={trackedTokens}
                            connectedAddress={connectedAddress}
                            isContractAddress={isContractAddress}
                            isBusy={isBusy}
                            addDebug={addDebug}
                            handleAction={handleAction}
                            runWithExtensionAuth={runWithExtensionAuth}
                        />
                    )}

                    {activeTab === 'blend' && (
                        <div>
                            <div className="signer-pill" style={{ marginTop: 0, marginBottom: 12 }}>
                                <div>
                                    Collateral: <strong>{blendCollateralSummary}</strong>
                                </div>
                                <div>{blendDebtSummary}</div>
                            </div>
                            <div className="grid">
                                <div>
                                    <label>Action</label>
                                    <select
                                        value={blendAction}
                                        onChange={(e) => setBlendAction(e.target.value as typeof blendAction)}
                                    >
                                        <option value="supply_collateral">Supply Collateral</option>
                                        <option value="withdraw_collateral">Withdraw Collateral</option>
                                        <option value="borrow">Borrow (requires collateral)</option>
                                        <option value="repay">Repay Debt</option>
                                        <option value="supply_and_borrow">Supply + Borrow (Atomic 1-Sig)</option>
                                        <option value="claim_emissions">Claim BLND Emissions</option>
                                    </select>
                                </div>
                                {blendAction !== 'claim_emissions' && (
                                    <>
                                        <div>
                                            <label>
                                                {blendAction === 'supply_and_borrow' ? 'Collateral Asset' : 'Asset'}
                                            </label>
                                            <select
                                                value={blendAssetToken?.contractId ?? ''}
                                                onChange={(e) => setBlendAssetId(e.target.value)}
                                            >
                                                {blendTokens.map((t) => (
                                                    <option key={t.contractId} value={t.contractId}>
                                                        {t.symbol} — {t.name}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                        <div>
                                            <label>
                                                {blendAction === 'supply_and_borrow' ? 'Collateral Amount' : 'Amount'}
                                            </label>
                                            <input value={blendAmount} onChange={(e) => setBlendAmount(e.target.value)} />
                                        </div>
                                    </>
                                )}
                            </div>
                            {blendAction === 'supply_and_borrow' && (
                                <div className="grid" style={{ marginTop: 10 }}>
                                    <div>
                                        <label>Borrow Asset</label>
                                        <select
                                            value={blendBorrowToken?.contractId ?? ''}
                                            onChange={(e) => setBlendBorrowAssetId(e.target.value)}
                                        >
                                            {blendTokens.map((t) => (
                                                <option key={t.contractId} value={t.contractId}>
                                                    {t.symbol} — {t.name}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label>Borrow Amount</label>
                                        <input
                                            value={blendBorrowAmount}
                                            onChange={(e) => setBlendBorrowAmount(e.target.value)}
                                        />
                                    </div>
                                </div>
                            )}
                            {blendAction === 'claim_emissions' && (
                                <div className="signer-pill">
                                    Claims accrued BLND token emissions across all pool reserves (
                                    {blendTokens.map((t) => t.symbol).join(', ')} bToken + dToken).
                                </div>
                            )}
                            <div className="row" style={{ marginTop: 12 }}>
                                <button
                                    disabled={isBusy || !isContractAddress}
                                    onClick={() =>
                                        handleAction(() => {
                                            if (blendAction === 'supply_and_borrow') {
                                                return runWithExtensionAuth('Blend atomic supply + borrow', (ledgerBuffer) =>
                                                    prepareBlendCombo(
                                                        {
                                                            contractId: connectedAddress,
                                                            collateralAsset: blendAssetToken,
                                                            collateralAmount: blendAmount.trim(),
                                                            borrowAsset: blendBorrowToken,
                                                            borrowAmount: blendBorrowAmount.trim(),
                                                            ledgerBuffer,
                                                        },
                                                        addDebug,
                                                    ),
                                                );
                                            }
                                            if (blendAction === 'claim_emissions') {
                                                return runWithExtensionAuth('Blend claim BLND', (ledgerBuffer) =>
                                                    prepareBlendClaim(
                                                        {
                                                            contractId: connectedAddress,
                                                            blendTokens,
                                                            ledgerBuffer,
                                                        },
                                                        addDebug,
                                                    ),
                                                );
                                            }
                                            return runWithExtensionAuth('Blend pool action', (ledgerBuffer) =>
                                                prepareBlendAction(
                                                    {
                                                        contractId: connectedAddress,
                                                        action: blendAction,
                                                        asset: blendAssetToken,
                                                        amount: blendAmount.trim(),
                                                        ledgerBuffer,
                                                    },
                                                    addDebug,
                                                ),
                                            );
                                        })
                                    }
                                >
                                    {blendAction === 'supply_and_borrow'
                                        ? 'Execute Atomic Supply + Borrow'
                                        : blendAction === 'claim_emissions'
                                          ? 'Claim BLND Emissions'
                                          : 'Execute Blend Pool Action'}
                                </button>
                            </div>
                            <div className="hint">
                                Pool ({isMainnet ? 'Mainnet Fixed V2' : 'TestnetV2'}):{' '}
                                <span className="mono">{config?.contracts.blendPool || '—'}</span>
                            </div>
                        </div>
                    )}

                    {activeTab === 'transfer' && (
                        <div>
                            <div className="grid">
                                <div>
                                    <label>Asset</label>
                                    <select
                                        value={xferAssetToken?.contractId ?? ''}
                                        onChange={(e) => {
                                            setXferAssetId(e.target.value);
                                            setXferAmountRaw(undefined);
                                        }}
                                    >
                                        {trackedTokens.map((t) => {
                                            const bal = state?.tokenBalances[t.contractId]?.formatted;
                                            return (
                                                <option key={t.contractId} value={t.contractId}>
                                                    {t.symbol}
                                                    {bal !== undefined ? ` (${bal})` : ''}
                                                </option>
                                            );
                                        })}
                                    </select>
                                </div>
                                <div>
                                    <label>Amount ({xferAssetToken?.symbol ?? '—'})</label>
                                    <div className="row" style={{ flexWrap: 'nowrap' }}>
                                        <input
                                            value={xferAmount}
                                            onChange={(e) => {
                                                setXferAmount(e.target.value);
                                                setXferAmountRaw(undefined);
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="secondary btn-sm"
                                            disabled={
                                                !xferAssetToken ||
                                                !state?.tokenBalances[xferAssetToken.contractId] ||
                                                state.tokenBalances[xferAssetToken.contractId].raw <= 0n
                                            }
                                            onClick={() => {
                                                const bal = xferAssetToken
                                                    ? state?.tokenBalances[xferAssetToken.contractId]
                                                    : undefined;
                                                if (bal && bal.raw > 0n) {
                                                    setXferAmount(bal.formatted);
                                                    setXferAmountRaw(bal.raw);
                                                }
                                            }}
                                        >
                                            Max
                                        </button>
                                    </div>
                                </div>
                            </div>
                            <div style={{ marginTop: 10 }}>
                                <label>Recipient (G... or C...)</label>
                                <input
                                    className="mono"
                                    value={xferRecipient}
                                    onChange={(e) => setXferRecipient(e.target.value)}
                                    placeholder="G... or C..."
                                />
                            </div>
                            <div className="row" style={{ marginTop: 12 }}>
                                <button
                                    disabled={isBusy || !isContractAddress || !xferAssetToken}
                                    onClick={() =>
                                        handleAction(async () => {
                                            await runWithExtensionAuth('SAC transfer', (ledgerBuffer) =>
                                                prepareTokenTransfer(
                                                    {
                                                        contractId: connectedAddress,
                                                        asset: xferAssetToken,
                                                        recipient: xferRecipient.trim(),
                                                        amount: xferAmount.trim(),
                                                        amountRaw: xferAmountRaw,
                                                        ledgerBuffer,
                                                    },
                                                    addDebug,
                                                ),
                                            );
                                            setXferAmountRaw(undefined);
                                        })
                                    }
                                >
                                    Send {xferAssetToken?.symbol ?? ''} Transfer
                                </button>
                            </div>
                        </div>
                    )}

                    {activeTab === 'builder' && (
                        <ContractBuilderTab
                            network={network}
                            config={config}
                            tokens={trackedTokens}
                            connectedAddress={connectedAddress}
                            isContractAddress={isContractAddress}
                            isBusy={isBusy}
                            addDebug={addDebug}
                            handleAction={handleAction}
                            runWithExtensionAuth={runWithExtensionAuth}
                            rawXdrInput={rawXdrInput}
                            setRawXdrInput={setRawXdrInput}
                            rawReplaceSource={rawReplaceSource}
                            setRawReplaceSource={setRawReplaceSource}
                            preparedXdrOut={preparedXdrOut}
                        />
                    )}
                </div>

                <div>
                    <div className="card">
                        <div className="debug-header">
                            <h2>Token Balances &amp; Assets</h2>
                            <div className="row" style={{ gap: 6 }}>
                                {trackedTokens.length > displayedTokens.length || showAllTokens ? (
                                    <button
                                        type="button"
                                        className="secondary btn-sm"
                                        onClick={() => setShowAllTokens((v) => !v)}
                                    >
                                        {showAllTokens ? 'Hide zero' : `Show all (${trackedTokens.length})`}
                                    </button>
                                ) : null}
                                <button
                                    type="button"
                                    className="secondary btn-sm"
                                    onClick={() => {
                                        setShowAddToken((v) => !v);
                                        setAddTokenErr(null);
                                    }}
                                >
                                    {showAddToken ? 'Cancel' : '+ Add Token'}
                                </button>
                            </div>
                        </div>

                        {showAddToken && (
                            <div style={{ marginBottom: 10 }}>
                                <div className="row" style={{ flexWrap: 'nowrap' }}>
                                    <input
                                        className="mono"
                                        value={addTokenInput}
                                        onChange={(e) => setAddTokenInput(e.target.value)}
                                        placeholder="C... contract ID or CODE:G... asset"
                                        disabled={addTokenBusy}
                                    />
                                    <button
                                        type="button"
                                        className="btn-sm"
                                        disabled={addTokenBusy || !addTokenInput.trim()}
                                        onClick={() => void handleAddCustomToken()}
                                    >
                                        {addTokenBusy ? '...' : 'Add'}
                                    </button>
                                </div>
                                {addTokenErr && (
                                    <div className="hint" style={{ color: 'var(--err)' }}>
                                        {addTokenErr}
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="stack" style={{ gap: 6 }}>
                            {displayedTokens.map((tok) => {
                                const bal = state?.tokenBalances[tok.contractId];
                                return (
                                    <div key={tok.contractId} className="token-row">
                                        <div className="token-meta">
                                            <strong>{tok.symbol}</strong>
                                            <span className="token-sub">{tok.name}</span>
                                        </div>
                                        <div className="token-bal mono">{bal ? bal.formatted : '—'}</div>
                                        <div className="token-actions">
                                            <button
                                                type="button"
                                                className="chip-btn chip-sm"
                                                disabled={isBusy}
                                                onClick={() => {
                                                    setXferAssetId(tok.contractId);
                                                    setXferAmountRaw(undefined);
                                                    setActiveTab('transfer');
                                                }}
                                            >
                                                Send
                                            </button>
                                            {tok.custom && (
                                                <button
                                                    type="button"
                                                    className="icon-btn"
                                                    title={`Remove ${tok.symbol}`}
                                                    onClick={() => handleRemoveCustomToken(tok.contractId)}
                                                >
                                                    ×
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <div className="card">
                        <div className="debug-header">
                            <h2>On-Chain Signers (<span className="mono">signers()</span>)</h2>
                            {state?.account.deployed && (
                                <span className="type-badge">
                                    {state.account.threshold}-of-{state.account.signers.length} policy
                                </span>
                            )}
                        </div>
                        {state?.account.deployed ? (
                            state.account.signers.map((s) => (
                                <div key={s.keyId} className="signer-pill">
                                    <strong>{s.keyType}</strong> ({s.publicKeyBytes} B pk)
                                    <br />
                                    key_id: {s.keyId}
                                </div>
                            ))
                        ) : (
                            <div className="hint">
                                {isContractAddress
                                    ? `Contract has no PQ signers on ${networkLabel}.`
                                    : 'Connect a Starfish Stellar account via Wallet Standard above.'}
                            </div>
                        )}
                    </div>

                    <div className="card">
                        <h2>PQ Transaction Activity</h2>
                        {logs.length === 0 ? (
                            <div className="hint">Signed ML-DSA transactions will appear here.</div>
                        ) : (
                            logs.map((entry) => (
                                <div key={entry.id} className={entry.ok ? 'log-item' : 'log-item err'}>
                                    {entry.ok ? (
                                        <>
                                            <div>
                                                <strong>{entry.summary}</strong>
                                            </div>
                                            <div className="mono" style={{ marginTop: 4 }}>
                                                {entry.keyType} · {entry.signatureBytes} B sig · {entry.feeXlm} XLM fee ·{' '}
                                                {entry.elapsedMs} ms
                                            </div>
                                            {entry.txHash && (
                                                <div className="mono" style={{ marginTop: 2 }}>
                                                    Ledger #{entry.ledger} ·{' '}
                                                    <a href={entry.explorerUrl} target="_blank" rel="noreferrer">
                                                        {entry.txHash.slice(0, 12)}...{entry.txHash.slice(-8)} ↗
                                                    </a>
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        <div>
                                            <strong>Error:</strong> {entry.error}
                                        </div>
                                    )}
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </div>

            <div className="card">
                <div className="debug-header">
                    <h2>Live Debug Log ({debugLogs.length})</h2>
                    <div className="row">
                        <button
                            className="secondary btn-sm"
                            onClick={copyDebugLogs}
                            disabled={debugLogs.length === 0}
                        >
                            {copiedDebug ? 'Copied' : 'Copy Log'}
                        </button>
                        <button
                            className="secondary btn-sm"
                            onClick={() => setDebugLogs([])}
                            disabled={debugLogs.length === 0}
                        >
                            Clear
                        </button>
                    </div>
                </div>
                {debugLogs.length === 0 ? (
                    <div className="hint">Step-by-step client events will stream here.</div>
                ) : (
                    <div className="debug-log">
                        {debugLogs.map((entry) => (
                            <div key={entry.id} className={`debug-line ${entry.level}`}>
                                <span className="debug-ts">[{entry.time}]</span> {entry.msg}
                                {entry.detail && <div className="debug-detail">{entry.detail}</div>}
                            </div>
                        ))}
                        <div ref={debugLogEndRef} />
                    </div>
                )}
            </div>
                </>
            )}
        </div>
    );
}

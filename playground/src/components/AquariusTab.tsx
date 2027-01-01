import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    discoverAquariusPools,
    getAquariusQuote,
    prepareAquariusDeposit,
    prepareAquariusSwap,
    prepareAquariusWithdraw,
    type AquariusPoolInfo,
} from '../protocols';
import {
    setActiveNetwork,
    type ClientLogger,
    type PlaygroundConfig,
    type PrepareResponse,
    type StellarNetworkId,
} from '../stellarClient';
import type { TokenInfo } from '../tokens';

type AquariusMode = 'swap' | 'deposit' | 'withdraw';

type AquariusTabProps = {
    network: StellarNetworkId;
    config: PlaygroundConfig | null;
    tokens: TokenInfo[];
    connectedAddress: string;
    isContractAddress: boolean;
    isBusy: boolean;
    addDebug: ClientLogger;
    handleAction: (fn: () => Promise<void>) => Promise<void>;
    runWithExtensionAuth: (
        label: string,
        prepareFn: (ledgerBuffer: number) => Promise<PrepareResponse>,
        submit?: boolean,
    ) => Promise<void>;
};

export function AquariusTab({
    network,
    config,
    tokens,
    connectedAddress,
    isContractAddress,
    isBusy,
    addDebug,
    handleAction,
    runWithExtensionAuth,
}: AquariusTabProps) {
    const [mode, setMode] = useState<AquariusMode>('swap');
    const [tokenAId, setTokenAId] = useState<string>(() => tokens[0]?.contractId ?? '');
    const [tokenBId, setTokenBId] = useState<string>(() => tokens[1]?.contractId ?? '');

    const [pools, setPools] = useState<AquariusPoolInfo[]>([]);
    const [selectedPoolIndex, setSelectedPoolIndex] = useState<string>('');
    const [loadingPools, setLoadingPools] = useState(false);
    const [poolError, setPoolError] = useState<string | null>(null);

    const [swapAmount, setSwapAmount] = useState(() => (network === 'public' ? '0.1' : '1'));
    const [swapSlippage, setSwapSlippage] = useState('100');
    const [swapQuote, setSwapQuote] = useState('Estimated output: —');

    const [depAmountA, setDepAmountA] = useState(() => (network === 'public' ? '0.1' : '1'));
    const [depAmountB, setDepAmountB] = useState(() => (network === 'public' ? '0.02' : '0.2'));

    const [withdrawShares, setWithdrawShares] = useState('');
    const [withdrawAllRaw, setWithdrawAllRaw] = useState<bigint | undefined>(undefined);

    useEffect(() => {
        setTokenAId(tokens[0]?.contractId ?? '');
        setTokenBId(tokens[1]?.contractId ?? '');
        setSwapAmount(network === 'public' ? '0.1' : '1');
        setDepAmountA(network === 'public' ? '0.1' : '1');
        setDepAmountB(network === 'public' ? '0.02' : '0.2');
        setWithdrawShares('');
        setWithdrawAllRaw(undefined);
    }, [network]); // eslint-disable-line react-hooks/exhaustive-deps

    const tokenA = useMemo(
        () => tokens.find((t) => t.contractId === tokenAId) ?? tokens[0] ?? null,
        [tokens, tokenAId],
    );
    const tokenB = useMemo(
        () => tokens.find((t) => t.contractId === tokenBId) ?? tokens[1] ?? null,
        [tokens, tokenBId],
    );

    const loadPools = useCallback(async () => {
        if (!tokenA || !tokenB) {
            setPools([]);
            setSelectedPoolIndex('');
            return;
        }
        if (tokenA.contractId === tokenB.contractId) {
            setPools([]);
            setSelectedPoolIndex('');
            setPoolError('Select two different tokens');
            return;
        }
        setActiveNetwork(network);
        setLoadingPools(true);
        setPoolError(null);
        try {
            const list = await discoverAquariusPools(
                tokenA,
                tokenB,
                isContractAddress ? connectedAddress : undefined,
            );
            setPools(list);
            setSelectedPoolIndex((prev) =>
                list.some((p) => p.poolIndexHex === prev) ? prev : list[0]?.poolIndexHex ?? '',
            );
        } catch (err: any) {
            setPoolError(err?.message || String(err));
            setPools([]);
            setSelectedPoolIndex('');
        } finally {
            setLoadingPools(false);
        }
    }, [network, tokenA, tokenB, connectedAddress, isContractAddress]);

    useEffect(() => {
        void loadPools();
    }, [loadPools]);

    const activePool = pools.find((p) => p.poolIndexHex === selectedPoolIndex) ?? null;

    useEffect(() => {
        if (!selectedPoolIndex || mode !== 'swap' || !tokenA || !tokenB || tokenA.contractId === tokenB.contractId) {
            return;
        }
        setActiveNetwork(network);
        const timer = window.setTimeout(async () => {
            try {
                const q = await getAquariusQuote({
                    fromToken: tokenA,
                    toToken: tokenB,
                    amount: swapAmount.trim() || '1',
                    poolIndexHex: selectedPoolIndex,
                });
                setSwapQuote(`Estimated output: ${q.amountIn} ${q.fromAsset} → ${q.amountOut} ${q.toAsset}`);
            } catch (err: any) {
                setSwapQuote(`Quote error: ${err?.message || String(err)}`);
            }
        }, 250);
        return () => window.clearTimeout(timer);
    }, [network, mode, tokenA, tokenB, swapAmount, selectedPoolIndex]);

    const poolReservesLabel = (p: AquariusPoolInfo) =>
        `${p.reserves[0]} ${p.tokens[0].symbol} / ${p.reserves[1]} ${p.tokens[1].symbol}`;

    function flipPair() {
        if (!tokenA || !tokenB) return;
        setTokenAId(tokenB.contractId);
        setTokenBId(tokenA.contractId);
        setWithdrawAllRaw(undefined);
    }

    return (
        <div>
            <div className="sub-tabs">
                {(
                    [
                        ['swap', 'Swap'],
                        ['deposit', 'Add Liquidity (LP)'],
                        ['withdraw', 'Withdraw LP'],
                    ] as Array<[AquariusMode, string]>
                ).map(([id, label]) => (
                    <button
                        key={id}
                        type="button"
                        className={`chip-btn${mode === id ? ' active' : ''}`}
                        onClick={() => setMode(id)}
                        disabled={isBusy}
                    >
                        {label}
                    </button>
                ))}
                <button
                    type="button"
                    className="chip-btn"
                    style={{ marginLeft: 'auto' }}
                    onClick={() => void loadPools()}
                    disabled={loadingPools || isBusy}
                >
                    {loadingPools ? 'Scanning pools...' : 'Refresh Pools'}
                </button>
            </div>

            <div className="pair-row" style={{ marginBottom: 10 }}>
                <div style={{ flex: 1 }}>
                    <label>{mode === 'swap' ? 'From Token' : 'Token A'}</label>
                    <select
                        value={tokenA?.contractId ?? ''}
                        onChange={(e) => {
                            setTokenAId(e.target.value);
                            setWithdrawAllRaw(undefined);
                        }}
                        disabled={isBusy}
                    >
                        {tokens.map((t) => (
                            <option key={t.contractId} value={t.contractId}>
                                {t.symbol} — {t.name}
                            </option>
                        ))}
                    </select>
                </div>
                <button
                    type="button"
                    className="secondary flip-btn"
                    title="Swap pair direction"
                    onClick={flipPair}
                    disabled={isBusy}
                >
                    ⇄
                </button>
                <div style={{ flex: 1 }}>
                    <label>{mode === 'swap' ? 'To Token' : 'Token B'}</label>
                    <select
                        value={tokenB?.contractId ?? ''}
                        onChange={(e) => {
                            setTokenBId(e.target.value);
                            setWithdrawAllRaw(undefined);
                        }}
                        disabled={isBusy}
                    >
                        {tokens.map((t) => (
                            <option key={t.contractId} value={t.contractId}>
                                {t.symbol} — {t.name}
                            </option>
                        ))}
                    </select>
                </div>
            </div>

            {poolError && (
                <div className="status-banner err" style={{ marginBottom: 10 }}>
                    Pool discovery error: {poolError}
                </div>
            )}

            <div style={{ marginBottom: 12 }}>
                <label>
                    Aquarius {tokenA?.symbol ?? '?'}/{tokenB?.symbol ?? '?'} Pool ({pools.length} discovered)
                </label>
                <select
                    value={selectedPoolIndex}
                    onChange={(e) => {
                        setSelectedPoolIndex(e.target.value);
                        setWithdrawAllRaw(undefined);
                    }}
                    disabled={pools.length === 0 || isBusy}
                >
                    {pools.length === 0 ? (
                        <option value="">
                            {loadingPools
                                ? 'Discovering pools from router...'
                                : `No Aquarius pools found for ${tokenA?.symbol ?? '?'}/${tokenB?.symbol ?? '?'}`}
                        </option>
                    ) : (
                        pools.map((p) => (
                            <option key={p.poolIndexHex} value={p.poolIndexHex}>
                                [{p.poolType}] {p.poolIndexHex.slice(0, 8)}... — {poolReservesLabel(p)}
                            </option>
                        ))
                    )}
                </select>
                {activePool && (
                    <div className="signer-pill" style={{ marginTop: 6 }}>
                        Pool: <span className="mono">{activePool.poolAddress}</span>
                        <br />
                        Reserves: {poolReservesLabel(activePool)}
                        {activePool.userShares !== undefined && (
                            <>
                                {' '}
                                · Your LP shares: <strong>{activePool.userShares}</strong>
                            </>
                        )}
                    </div>
                )}
            </div>

            {mode === 'swap' && (
                <div>
                    <div className="grid">
                        <div>
                            <label>Amount In ({tokenA?.symbol ?? '—'})</label>
                            <input value={swapAmount} onChange={(e) => setSwapAmount(e.target.value)} />
                        </div>
                        <div>
                            <label>Slippage Tolerance (bps)</label>
                            <input value={swapSlippage} onChange={(e) => setSwapSlippage(e.target.value)} />
                        </div>
                    </div>
                    <div className="signer-pill">{selectedPoolIndex ? swapQuote : 'Estimated output: —'}</div>
                    <div className="row" style={{ marginTop: 12 }}>
                        <button
                            disabled={isBusy || !isContractAddress || !selectedPoolIndex || !tokenA || !tokenB}
                            onClick={() =>
                                handleAction(() =>
                                    runWithExtensionAuth('Aquarius swap', (ledgerBuffer) =>
                                        prepareAquariusSwap(
                                            {
                                                contractId: connectedAddress,
                                                fromToken: tokenA!,
                                                toToken: tokenB!,
                                                amount: swapAmount.trim(),
                                                slippageBps: Number(swapSlippage || 100),
                                                poolIndexHex: selectedPoolIndex,
                                                ledgerBuffer,
                                            },
                                            addDebug,
                                        ),
                                    ),
                                )
                            }
                        >
                            Swap {tokenA?.symbol ?? ''} → {tokenB?.symbol ?? ''} via Aquarius
                        </button>
                    </div>
                </div>
            )}

            {mode === 'deposit' && (
                <div>
                    <div className="grid">
                        <div>
                            <label>{tokenA?.symbol ?? 'Token A'} Amount</label>
                            <input value={depAmountA} onChange={(e) => setDepAmountA(e.target.value)} />
                        </div>
                        <div>
                            <label>{tokenB?.symbol ?? 'Token B'} Amount</label>
                            <input value={depAmountB} onChange={(e) => setDepAmountB(e.target.value)} />
                        </div>
                    </div>
                    <div className="row" style={{ marginTop: 12 }}>
                        <button
                            disabled={isBusy || !isContractAddress || !selectedPoolIndex || !tokenA || !tokenB}
                            onClick={() =>
                                handleAction(() =>
                                    runWithExtensionAuth('Aquarius LP deposit', (ledgerBuffer) =>
                                        prepareAquariusDeposit(
                                            {
                                                contractId: connectedAddress,
                                                tokenA: tokenA!,
                                                tokenB: tokenB!,
                                                amountA: depAmountA.trim(),
                                                amountB: depAmountB.trim(),
                                                poolIndexHex: selectedPoolIndex,
                                                ledgerBuffer,
                                            },
                                            addDebug,
                                        ),
                                    ),
                                )
                            }
                        >
                            Add Liquidity via Aquarius
                        </button>
                    </div>
                    <div className="hint">
                        Deposits are matched proportionally to pool reserves; unused tokens stay in your PQ smart account.
                    </div>
                </div>
            )}

            {mode === 'withdraw' && (
                <div>
                    <div className="grid">
                        <div>
                            <label>LP Share Amount</label>
                            <div className="row" style={{ flexWrap: 'nowrap' }}>
                                <input
                                    value={withdrawShares}
                                    onChange={(e) => {
                                        setWithdrawShares(e.target.value);
                                        setWithdrawAllRaw(undefined);
                                    }}
                                    placeholder="e.g. 0.5"
                                />
                                <button
                                    type="button"
                                    className="secondary btn-sm"
                                    disabled={!activePool?.userSharesRaw || activePool.userSharesRaw <= 0n}
                                    onClick={() => {
                                        if (activePool?.userShares !== undefined && activePool.userSharesRaw !== undefined) {
                                            setWithdrawShares(activePool.userShares);
                                            setWithdrawAllRaw(activePool.userSharesRaw);
                                        }
                                    }}
                                >
                                    Max
                                </button>
                            </div>
                        </div>
                    </div>
                    <div className="row" style={{ marginTop: 12 }}>
                        <button
                            disabled={isBusy || !isContractAddress || !selectedPoolIndex || !tokenA || !tokenB}
                            onClick={() =>
                                handleAction(async () => {
                                    await runWithExtensionAuth('Aquarius LP withdraw', (ledgerBuffer) =>
                                        prepareAquariusWithdraw(
                                            {
                                                contractId: connectedAddress,
                                                tokenA: tokenA!,
                                                tokenB: tokenB!,
                                                shareAmount: withdrawShares.trim(),
                                                shareAmountRaw: withdrawAllRaw,
                                                poolIndexHex: selectedPoolIndex,
                                                ledgerBuffer,
                                            },
                                            addDebug,
                                        ),
                                    );
                                    setWithdrawShares('');
                                    setWithdrawAllRaw(undefined);
                                    await loadPools();
                                })
                            }
                        >
                            Withdraw LP Shares
                        </button>
                    </div>
                </div>
            )}

            <div className="hint">
                Router: <span className="mono">{config?.contracts.aquariusRouter || '—'}</span>
            </div>
        </div>
    );
}

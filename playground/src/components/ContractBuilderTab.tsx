import { useEffect, useMemo, useState } from 'react';
import {
    buildDefaultArgValue,
    convertValueToScVal,
    inspectContractSpec,
    prepareContractCall,
    simulateContractCall,
    type LoadedContractSpec,
    type SimulatedCallResult,
    type SpecInputMeta,
} from '../contractSpec';
import {
    prepareRawXdr,
    setActiveNetwork,
    type ClientLogger,
    type PlaygroundConfig,
    type PrepareResponse,
    type StellarNetworkId,
} from '../stellarClient';
import type { TokenInfo } from '../tokens';

type BuilderMode = 'abi' | 'rawxdr';

type ArgState = {
    value: string;
    enabled: boolean; // used for Option<T> (false => None)
};

type ContractBuilderTabProps = {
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
    rawXdrInput: string;
    setRawXdrInput: (v: string) => void;
    rawReplaceSource: boolean;
    setRawReplaceSource: (v: boolean) => void;
    preparedXdrOut: string;
};

export function ContractBuilderTab({
    network,
    config,
    tokens,
    connectedAddress,
    isContractAddress,
    isBusy,
    addDebug,
    handleAction,
    runWithExtensionAuth,
    rawXdrInput,
    setRawXdrInput,
    rawReplaceSource,
    setRawReplaceSource,
    preparedXdrOut,
}: ContractBuilderTabProps) {
    const [mode, setMode] = useState<BuilderMode>('abi');
    const [contractInput, setContractInput] = useState('');
    const [loadedSpec, setLoadedSpec] = useState<LoadedContractSpec | null>(null);
    const [loadingSpec, setLoadingSpec] = useState(false);
    const [specError, setSpecError] = useState<string | null>(null);

    const [showInternal, setShowInternal] = useState(false);
    const [selectedFnName, setSelectedFnName] = useState('');
    const [argStates, setArgStates] = useState<Record<string, ArgState>>({});
    const [argError, setArgError] = useState<string | null>(null);

    const [simBusy, setSimBusy] = useState(false);
    const [simResult, setSimResult] = useState<SimulatedCallResult | null>(null);
    const [simError, setSimError] = useState<string | null>(null);

    // Reset loaded ABI when network switches
    useEffect(() => {
        setLoadedSpec(null);
        setSelectedFnName('');
        setArgStates({});
        setSimResult(null);
        setSimError(null);
        setSpecError(null);
        setArgError(null);
    }, [network]);

    const presets = useMemo(() => {
        const list: Array<{ label: string; address: string }> = [];
        const seen = new Set<string>();
        const push = (label: string, address: string) => {
            if (!address || seen.has(address)) return;
            seen.add(address);
            list.push({ label, address });
        };
        if (isContractAddress && connectedAddress) {
            push('My PQ Account', connectedAddress);
        }
        if (config) {
            push('XLM SAC', config.contracts.xlmSac);
            push('USDC SAC', config.contracts.usdc);
            push('Soroswap Router', config.contracts.soroswapRouter);
            push('Aquarius Router', config.contracts.aquariusRouter);
            push('DeFindex XLM', config.contracts.defindexVaults.XLM.address);
            push('Blend Pool', config.contracts.blendPool);
            if (config.contracts.kaleFarm) {
                push('KALE Farm', config.contracts.kaleFarm);
            }
        }
        for (const tok of tokens) {
            if (tok.custom) {
                push(tok.symbol, tok.contractId);
            }
        }
        return list;
    }, [config, tokens, connectedAddress, isContractAddress]);

    const visibleFunctions = useMemo(() => {
        if (!loadedSpec) return [];
        return loadedSpec.functions.filter((f) => showInternal || !f.isInternal);
    }, [loadedSpec, showInternal]);

    const selectedFn = useMemo(
        () => visibleFunctions.find((f) => f.name === selectedFnName) ?? null,
        [visibleFunctions, selectedFnName],
    );

    useEffect(() => {
        if (!loadedSpec || !selectedFn) {
            setArgStates({});
            return;
        }
        const next: Record<string, ArgState> = {};
        for (const inp of selectedFn.inputs) {
            next[inp.name] = {
                value: buildDefaultArgValue(
                    loadedSpec.spec,
                    inp.typeDef,
                    inp.name,
                    isContractAddress ? connectedAddress : undefined,
                ),
                enabled: !inp.optional,
            };
        }
        setArgStates(next);
        setArgError(null);
        setSimResult(null);
        setSimError(null);
    }, [loadedSpec, selectedFn, connectedAddress, isContractAddress]);

    async function loadAbi(addressOverride?: string) {
        const target = (addressOverride ?? contractInput).trim();
        if (!target) return;
        setContractInput(target);
        setActiveNetwork(network);
        setLoadingSpec(true);
        setSpecError(null);
        setSimResult(null);
        setSimError(null);
        setArgError(null);
        try {
            const loaded = await inspectContractSpec(target);
            setLoadedSpec(loaded);
            const firstPublic = loaded.functions.find((f) => !f.isInternal) ?? loaded.functions[0];
            setSelectedFnName(firstPublic?.name ?? '');
            addDebug('ok', `Loaded ABI for ${target} (${loaded.kind}, ${loaded.functions.length} fns)`);
        } catch (err: any) {
            setSpecError(err?.message || String(err));
            setLoadedSpec(null);
            setSelectedFnName('');
        } finally {
            setLoadingSpec(false);
        }
    }

    function compileArgs() {
        if (!loadedSpec || !selectedFn) {
            throw new Error('Load a contract ABI and select a function first');
        }
        const scVals = selectedFn.inputs.map((inp) => {
            const st = argStates[inp.name] ?? { value: '', enabled: !inp.optional };
            if (inp.optional && !st.enabled) {
                return convertValueToScVal(loadedSpec.spec, null, inp.typeDef);
            }
            if (inp.inputKind === 'void') {
                return convertValueToScVal(loadedSpec.spec, undefined, inp.typeDef);
            }
            try {
                return convertValueToScVal(loadedSpec.spec, st.value, inp.typeDef);
            } catch (err: any) {
                throw new Error(`Argument '${inp.name}': ${err?.message || String(err)}`);
            }
        });
        return scVals;
    }

    async function handleSimulate() {
        if (!loadedSpec || !selectedFn) return;
        setArgError(null);
        setSimError(null);
        setSimResult(null);
        let scVals;
        try {
            scVals = compileArgs();
        } catch (err: any) {
            setArgError(err?.message || String(err));
            return;
        }
        setActiveNetwork(network);
        setSimBusy(true);
        try {
            const res = await simulateContractCall({
                contractId: loadedSpec.contractId,
                spec: loadedSpec.spec,
                funcName: selectedFn.name,
                argScVals: scVals,
            });
            setSimResult(res);
            addDebug('ok', `Simulated ${selectedFn.name}()`, res);
        } catch (err: any) {
            setSimError(err?.message || String(err));
        } finally {
            setSimBusy(false);
        }
    }

    async function handleInvoke(submit: boolean) {
        if (!loadedSpec || !selectedFn) return;
        setArgError(null);
        await handleAction(async () => {
            let scVals;
            try {
                scVals = compileArgs();
            } catch (err: any) {
                const msg = err?.message || String(err);
                setArgError(msg);
                throw err;
            }
            await runWithExtensionAuth(
                `${selectedFn.name}()`,
                (ledgerBuffer) =>
                    prepareContractCall(
                        {
                            contractId: connectedAddress,
                            targetContractId: loadedSpec.contractId,
                            funcName: selectedFn.name,
                            argScVals: scVals,
                            ledgerBuffer,
                        },
                        addDebug,
                    ),
                submit,
            );
        });
    }

    function updateArg(name: string, patch: Partial<ArgState>) {
        setArgStates((prev) => ({
            ...prev,
            [name]: { ...(prev[name] ?? { value: '', enabled: true }), ...patch },
        }));
        setArgError(null);
    }

    function renderArgInput(inp: SpecInputMeta) {
        const st = argStates[inp.name] ?? { value: '', enabled: !inp.optional };
        const disabled = inp.optional && !st.enabled;

        const quickFillButtons =
            inp.inputKind === 'address' ? (
                <div className="quick-fill-row">
                    {isContractAddress && (
                        <button
                            type="button"
                            className="chip-btn chip-sm"
                            disabled={disabled}
                            onClick={() => updateArg(inp.name, { value: connectedAddress })}
                        >
                            My C...
                        </button>
                    )}
                    {tokens.slice(0, 5).map((tok) => (
                        <button
                            key={tok.contractId}
                            type="button"
                            className="chip-btn chip-sm"
                            disabled={disabled}
                            onClick={() => updateArg(inp.name, { value: tok.contractId })}
                        >
                            {tok.symbol}
                        </button>
                    ))}
                </div>
            ) : null;

        return (
            <div key={inp.name} className="arg-card">
                <div className="arg-header">
                    <div className="row" style={{ gap: 6 }}>
                        <strong className="mono">{inp.name}</strong>
                        <span className="type-badge">{inp.typeLabel}</span>
                    </div>
                    {inp.optional ? (
                        <label className="option-toggle">
                            <input
                                type="checkbox"
                                style={{ width: 'auto' }}
                                checked={st.enabled}
                                onChange={(e) => updateArg(inp.name, { enabled: e.target.checked })}
                            />
                            <span>{st.enabled ? 'Some' : 'None'}</span>
                        </label>
                    ) : (
                        quickFillButtons
                    )}
                </div>
                {inp.optional && st.enabled && quickFillButtons && (
                    <div style={{ marginBottom: 6 }}>{quickFillButtons}</div>
                )}
                {inp.doc && <div className="hint" style={{ marginTop: 0, marginBottom: 6 }}>{inp.doc}</div>}

                {inp.inputKind === 'void' && <div className="hint" style={{ marginTop: 0 }}>Unit value ()</div>}

                {inp.inputKind === 'bool' && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
                        <input
                            type="checkbox"
                            style={{ width: 'auto' }}
                            disabled={disabled}
                            checked={st.value === 'true'}
                            onChange={(e) => updateArg(inp.name, { value: e.target.checked ? 'true' : 'false' })}
                        />
                        <span>{st.value === 'true' ? 'true' : 'false'}</span>
                    </label>
                )}

                {inp.inputKind === 'enum' && (
                    <select
                        disabled={disabled}
                        value={st.value}
                        onChange={(e) => updateArg(inp.name, { value: e.target.value })}
                    >
                        {(inp.enumCases ?? []).map((c) => (
                            <option key={c.value} value={String(c.value)}>
                                {c.name} ({c.value})
                            </option>
                        ))}
                    </select>
                )}

                {inp.inputKind === 'json' && (
                    <textarea
                        className="mono"
                        disabled={disabled}
                        value={st.value}
                        onChange={(e) => updateArg(inp.name, { value: e.target.value })}
                        style={{ minHeight: 84 }}
                    />
                )}

                {(inp.inputKind === 'number' ||
                    inp.inputKind === 'bigint' ||
                    inp.inputKind === 'string' ||
                    inp.inputKind === 'symbol' ||
                    inp.inputKind === 'address' ||
                    inp.inputKind === 'bytes') && (
                    <>
                        <input
                            className="mono"
                            disabled={disabled}
                            value={st.value}
                            onChange={(e) => updateArg(inp.name, { value: e.target.value })}
                            placeholder={
                                inp.inputKind === 'address'
                                    ? 'G... or C...'
                                    : inp.inputKind === 'bytes'
                                      ? inp.bytesLen !== undefined
                                          ? `0x... (${inp.bytesLen} bytes hex or base64:...)`
                                          : '0x... hex or base64:...'
                                      : inp.inputKind === 'bigint'
                                        ? 'integer string (e.g. 10000000)'
                                        : ''
                            }
                        />
                        {inp.inputKind === 'bytes' && (
                            <div className="hint" style={{ marginTop: 4 }}>
                                {inp.bytesLen !== undefined
                                    ? `Expected ${inp.bytesLen} bytes — accepts 0x hex, raw hex, or base64:<data>.`
                                    : 'Accepts 0x hex, raw hex, or base64:<data>.'}
                            </div>
                        )}
                    </>
                )}
            </div>
        );
    }

    return (
        <div>
            <div className="sub-tabs">
                <button
                    type="button"
                    className={`chip-btn${mode === 'abi' ? ' active' : ''}`}
                    onClick={() => setMode('abi')}
                    disabled={isBusy}
                >
                    ABI Call Builder
                </button>
                <button
                    type="button"
                    className={`chip-btn${mode === 'rawxdr' ? ' active' : ''}`}
                    onClick={() => setMode('rawxdr')}
                    disabled={isBusy}
                >
                    Raw XDR
                </button>
            </div>

            {mode === 'abi' ? (
                <div>
                    <label>Target Contract ID (C...)</label>
                    <div className="row" style={{ flexWrap: 'nowrap', marginBottom: 8 }}>
                        <input
                            className="mono"
                            value={contractInput}
                            onChange={(e) => setContractInput(e.target.value)}
                            placeholder="Paste any Soroban contract ID (C...)"
                        />
                        <button
                            type="button"
                            className="secondary"
                            disabled={loadingSpec || !contractInput.trim()}
                            onClick={() => void loadAbi()}
                        >
                            {loadingSpec ? 'Loading...' : 'Load ABI'}
                        </button>
                    </div>

                    <div className="preset-chips">
                        {presets.map((p) => (
                            <button
                                key={p.label}
                                type="button"
                                className={`chip-btn chip-sm${loadedSpec?.contractId === p.address ? ' active' : ''}`}
                                disabled={loadingSpec || isBusy}
                                onClick={() => void loadAbi(p.address)}
                            >
                                {p.label}
                            </button>
                        ))}
                    </div>

                    {specError && (
                        <div className="status-banner err" style={{ marginTop: 10 }}>
                            {specError}
                        </div>
                    )}

                    {loadedSpec && (
                        <div style={{ marginTop: 12 }}>
                            <div className="spec-sig-box" style={{ marginBottom: 12 }}>
                                <div className="row" style={{ justifyContent: 'space-between' }}>
                                    <span className="mono">
                                        {loadedSpec.kind === 'sac' ? (
                                            <strong>Stellar Asset Contract (SEP-41)</strong>
                                        ) : (
                                            <>
                                                <strong>WASM</strong> · hash{' '}
                                                {loadedSpec.wasmHash?.slice(0, 10)}...{loadedSpec.wasmHash?.slice(-8)}
                                            </>
                                        )}
                                    </span>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
                                        <input
                                            type="checkbox"
                                            style={{ width: 'auto' }}
                                            checked={showInternal}
                                            onChange={(e) => setShowInternal(e.target.checked)}
                                        />
                                        <span>Show internal (__*)</span>
                                    </label>
                                </div>
                            </div>

                            <label>Function ({visibleFunctions.length})</label>
                            <select
                                className="mono"
                                value={selectedFnName}
                                onChange={(e) => setSelectedFnName(e.target.value)}
                                disabled={isBusy}
                            >
                                {visibleFunctions.map((fn) => (
                                    <option key={fn.name} value={fn.name}>
                                        {fn.name}({fn.inputs.map((i) => `${i.name}: ${i.typeLabel}`).join(', ')}) →{' '}
                                        {fn.outputLabel}
                                    </option>
                                ))}
                            </select>

                            {selectedFn && (
                                <div style={{ marginTop: 10 }}>
                                    <div className="spec-sig-box">
                                        <div className="mono" style={{ wordBreak: 'break-word' }}>
                                            fn <strong>{selectedFn.name}</strong>(
                                            {selectedFn.inputs.map((i) => `${i.name}: ${i.typeLabel}`).join(', ')}) →{' '}
                                            {selectedFn.outputLabel}
                                        </div>
                                        {selectedFn.doc && (
                                            <div className="hint" style={{ marginTop: 4 }}>
                                                {selectedFn.doc}
                                            </div>
                                        )}
                                    </div>

                                    {selectedFn.inputs.length > 0 && (
                                        <div className="stack" style={{ marginTop: 10 }}>
                                            {selectedFn.inputs.map(renderArgInput)}
                                        </div>
                                    )}

                                    {argError && (
                                        <div className="status-banner err" style={{ marginTop: 10 }}>
                                            {argError}
                                        </div>
                                    )}

                                    <div className="row" style={{ marginTop: 12 }}>
                                        <button
                                            type="button"
                                            className="secondary"
                                            disabled={simBusy || isBusy}
                                            onClick={() => void handleSimulate()}
                                        >
                                            {simBusy ? 'Simulating...' : 'Simulate (Read)'}
                                        </button>
                                        <button
                                            type="button"
                                            disabled={isBusy || !isContractAddress}
                                            onClick={() => void handleInvoke(true)}
                                        >
                                            Authorize &amp; Submit
                                        </button>
                                        <button
                                            type="button"
                                            className="secondary"
                                            disabled={isBusy || !isContractAddress}
                                            onClick={() => void handleInvoke(false)}
                                        >
                                            Authorize &amp; Return XDR
                                        </button>
                                    </div>

                                    {simError && (
                                        <div className="status-banner err" style={{ marginTop: 10 }}>
                                            {simError}
                                        </div>
                                    )}

                                    {simResult && (
                                        <div className="sim-result-box" style={{ marginTop: 12 }}>
                                            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                                                <strong>Simulation Result</strong>
                                                <span className="mono" style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                                                    min fee: {simResult.minResourceFeeStroops} stroops
                                                    {simResult.cpuInsns ? ` · cpu: ${simResult.cpuInsns}` : ''}
                                                    {simResult.memBytes ? ` · mem: ${simResult.memBytes} B` : ''}
                                                </span>
                                            </div>
                                            <pre className="mono sim-pre">{simResult.retvalDisplay}</pre>
                                            <div style={{ marginTop: 8, fontSize: '0.78rem' }}>
                                                <strong>Required Auth ({simResult.requiredAuth.length}):</strong>
                                                {simResult.requiredAuth.length === 0 ? (
                                                    <span style={{ color: 'var(--muted)' }}> None (read-only call)</span>
                                                ) : (
                                                    <div className="stack" style={{ marginTop: 4, gap: 4 }}>
                                                        {simResult.requiredAuth.map((a, idx) => {
                                                            const isSelf = isContractAddress && a.address === connectedAddress;
                                                            return (
                                                                <div key={`${a.address}-${idx}`} className="mono" style={{ fontSize: '0.75rem' }}>
                                                                    {isSelf ? '✓ ' : '• '}
                                                                    {a.address} → {a.fnName}()
                                                                    {a.subInvocations > 0 ? ` (+${a.subInvocations} sub-calls)` : ''}
                                                                    {isSelf && (
                                                                        <span style={{ color: 'var(--ok)' }}> (your PQ account)</span>
                                                                    )}
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    )}

                                    {preparedXdrOut && (
                                        <div style={{ marginTop: 10 }}>
                                            <label>Prepared Transaction XDR</label>
                                            <textarea className="mono" value={preparedXdrOut} readOnly />
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            ) : (
                <div>
                    <label>Unsigned InvokeHostFunction Transaction XDR (Base64)</label>
                    <textarea
                        className="mono"
                        value={rawXdrInput}
                        onChange={(e) => setRawXdrInput(e.target.value)}
                        placeholder="Paste unsigned Soroban Transaction XDR from Stellar Lab..."
                    />
                    <div className="row" style={{ marginTop: 10 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
                            <input
                                type="checkbox"
                                style={{ width: 'auto' }}
                                checked={rawReplaceSource}
                                onChange={(e) => setRawReplaceSource(e.target.checked)}
                            />
                            Replace outer source/sequence with playground fee-payer
                        </label>
                    </div>
                    <div className="row" style={{ marginTop: 12 }}>
                        <button
                            disabled={isBusy || !isContractAddress}
                            onClick={() =>
                                handleAction(() =>
                                    runWithExtensionAuth(
                                        'Raw XDR submit',
                                        (ledgerBuffer) =>
                                            prepareRawXdr(
                                                {
                                                    contractId: connectedAddress,
                                                    unsignedXdr: rawXdrInput.trim(),
                                                    replaceSource: rawReplaceSource,
                                                    ledgerBuffer,
                                                },
                                                addDebug,
                                            ),
                                        true,
                                    ),
                                )
                            }
                        >
                            Authorize in Wallet &amp; Submit
                        </button>
                        <button
                            className="secondary"
                            disabled={isBusy || !isContractAddress}
                            onClick={() =>
                                handleAction(() =>
                                    runWithExtensionAuth(
                                        'Raw XDR prepare',
                                        () =>
                                            prepareRawXdr(
                                                {
                                                    contractId: connectedAddress,
                                                    unsignedXdr: rawXdrInput.trim(),
                                                    replaceSource: rawReplaceSource,
                                                },
                                                addDebug,
                                            ),
                                        false,
                                    ),
                                )
                            }
                        >
                            Authorize &amp; Return Prepared XDR
                        </button>
                    </div>
                    {preparedXdrOut && (
                        <div style={{ marginTop: 10 }}>
                            <label>Prepared Transaction XDR</label>
                            <textarea className="mono" value={preparedXdrOut} readOnly />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

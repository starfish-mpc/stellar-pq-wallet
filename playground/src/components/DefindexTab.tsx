import { useCallback, useEffect, useState } from 'react';
import {
    getDefindexVaultState,
    prepareDefindexDeposit,
    prepareDefindexWithdraw,
    type DefindexVaultState,
} from '../protocols';
import {
    setActiveNetwork,
    type ClientLogger,
    type DefindexVaultKind,
    type PlaygroundConfig,
    type PrepareResponse,
    type StellarNetworkId,
} from '../stellarClient';
import type { TokenInfo } from '../tokens';

type VaultSelection = 'XLM' | 'USDC' | 'custom';
type VaultAction = 'deposit' | 'withdraw';

type DefindexTabProps = {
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

export function DefindexTab({
    network,
    config,
    tokens,
    connectedAddress,
    isContractAddress,
    isBusy,
    addDebug,
    handleAction,
    runWithExtensionAuth,
}: DefindexTabProps) {
    const [selection, setSelection] = useState<VaultSelection>('XLM');
    const [customVaultInput, setCustomVaultInput] = useState('');
    const [loadedCustomAddr, setLoadedCustomAddr] = useState('');
    const [action, setAction] = useState<VaultAction>('deposit');
    const [amount, setAmount] = useState(() => (network === 'public' ? '0.1' : '1'));
    const [investOnDeposit, setInvestOnDeposit] = useState(false);
    const [withdrawAllRaw, setWithdrawAllRaw] = useState<bigint | undefined>(undefined);

    const [vaultState, setVaultState] = useState<DefindexVaultState | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setAmount(network === 'public' ? '0.1' : '1');
        setWithdrawAllRaw(undefined);
        setVaultState(null);
        setError(null);
    }, [network, selection]);

    const preset =
        selection === 'XLM'
            ? config?.contracts.defindexVaults.XLM
            : selection === 'USDC'
              ? config?.contracts.defindexVaults.USDC
              : undefined;

    const targetAddress = selection === 'custom' ? loadedCustomAddr : preset?.address ?? '';
    const targetKind: DefindexVaultKind | undefined = selection === 'custom' ? undefined : preset?.kind;

    const refreshVault = useCallback(async () => {
        if (!targetAddress) {
            setVaultState(null);
            return;
        }
        setActiveNetwork(network);
        setLoading(true);
        setError(null);
        try {
            const next = await getDefindexVaultState({
                vaultAddress: targetAddress,
                kind: targetKind,
                assetSymbol: selection === 'custom' ? undefined : selection,
                tokens,
                userContractId: isContractAddress ? connectedAddress : undefined,
            });
            setVaultState(next);
        } catch (err: any) {
            setError(err?.message || String(err));
            setVaultState(null);
        } finally {
            setLoading(false);
        }
    }, [network, targetAddress, targetKind, selection, tokens, connectedAddress, isContractAddress]);

    useEffect(() => {
        void refreshVault();
    }, [refreshVault]);

    const versionBadge =
        vaultState?.kind === 'v2'
            ? 'Core V2 · SEP-56'
            : vaultState?.kind === 'v1'
              ? 'V1 PaltaLabs'
              : '';

    const withdrawLabel =
        vaultState?.kind === 'v1'
            ? `Shares to Withdraw (${vaultState.symbol})`
            : withdrawAllRaw !== undefined
              ? `Redeem All Shares (${vaultState?.symbol ?? 'shares'})`
              : `Amount to Withdraw (${vaultState?.assetSymbol ?? 'assets'})`;

    return (
        <div>
            <div className="sub-tabs">
                <button
                    type="button"
                    className={`chip-btn${selection === 'XLM' ? ' active' : ''}`}
                    onClick={() => setSelection('XLM')}
                    disabled={isBusy}
                >
                    XLM Yield Vault
                </button>
                <button
                    type="button"
                    className={`chip-btn${selection === 'USDC' ? ' active' : ''}`}
                    onClick={() => setSelection('USDC')}
                    disabled={isBusy}
                >
                    USDC Yield Vault
                </button>
                <button
                    type="button"
                    className={`chip-btn${selection === 'custom' ? ' active' : ''}`}
                    onClick={() => setSelection('custom')}
                    disabled={isBusy}
                >
                    Custom Vault (C...)
                </button>
                <button
                    type="button"
                    className="chip-btn"
                    style={{ marginLeft: 'auto' }}
                    onClick={() => void refreshVault()}
                    disabled={loading || isBusy || !targetAddress}
                >
                    {loading ? 'Loading...' : 'Refresh'}
                </button>
            </div>

            {selection === 'custom' && (
                <div className="row" style={{ marginBottom: 12, flexWrap: 'nowrap' }}>
                    <input
                        className="mono"
                        value={customVaultInput}
                        onChange={(e) => setCustomVaultInput(e.target.value)}
                        placeholder="Paste DeFindex vault contract ID (C...)"
                    />
                    <button
                        type="button"
                        className="secondary"
                        disabled={!customVaultInput.trim() || loading}
                        onClick={() => setLoadedCustomAddr(customVaultInput.trim())}
                    >
                        Load Vault
                    </button>
                </div>
            )}

            {error && (
                <div className="status-banner err" style={{ marginBottom: 10 }}>
                    {error}
                </div>
            )}

            {vaultState && (
                <div className="signer-pill" style={{ marginBottom: 12 }}>
                    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                        <strong>
                            {vaultState.name} ({vaultState.symbol})
                        </strong>
                        <span className="type-badge">{versionBadge}</span>
                    </div>
                    <div>
                        Vault: <span className="mono">{vaultState.address}</span>
                    </div>
                    <div>
                        Total Managed TVL: <strong>{vaultState.tvlAssets} {vaultState.assetSymbol}</strong>
                    </div>
                    <div>
                        Your Shares: <strong>{vaultState.userShares} {vaultState.symbol}</strong>
                        {vaultState.userSharesRaw > 0n && (
                            <> (≈ {vaultState.userUnderlyingAssets} {vaultState.assetSymbol})</>
                        )}
                    </div>
                </div>
            )}

            <div className="grid">
                <div>
                    <label>Action</label>
                    <select
                        value={action}
                        onChange={(e) => {
                            setAction(e.target.value as VaultAction);
                            setWithdrawAllRaw(undefined);
                        }}
                    >
                        <option value="deposit">Deposit into Vault</option>
                        <option value="withdraw">Withdraw from Vault</option>
                    </select>
                </div>
                <div>
                    <label>
                        {action === 'deposit'
                            ? `Amount (${vaultState?.assetSymbol ?? (selection === 'custom' ? 'assets' : selection)})`
                            : withdrawLabel}
                    </label>
                    <div className="row" style={{ flexWrap: 'nowrap' }}>
                        <input
                            value={amount}
                            onChange={(e) => {
                                setAmount(e.target.value);
                                setWithdrawAllRaw(undefined);
                            }}
                        />
                        {action === 'withdraw' && (
                            <button
                                type="button"
                                className="secondary btn-sm"
                                disabled={!vaultState || vaultState.userSharesRaw <= 0n}
                                onClick={() => {
                                    if (vaultState && vaultState.userSharesRaw > 0n) {
                                        setAmount(vaultState.userShares);
                                        setWithdrawAllRaw(vaultState.userSharesRaw);
                                    }
                                }}
                            >
                                Max
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {action === 'deposit' && vaultState?.kind === 'v1' && (
                <div className="row" style={{ marginTop: 10 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
                        <input
                            type="checkbox"
                            style={{ width: 'auto' }}
                            checked={investOnDeposit}
                            onChange={(e) => setInvestOnDeposit(e.target.checked)}
                        />
                        Auto-invest into underlying strategy on deposit
                    </label>
                </div>
            )}

            <div className="row" style={{ marginTop: 12 }}>
                <button
                    disabled={isBusy || !isContractAddress || !vaultState}
                    onClick={() =>
                        handleAction(async () => {
                            if (!vaultState) {
                                throw new Error('Vault metadata not loaded yet');
                            }
                            if (action === 'deposit') {
                                await runWithExtensionAuth('DeFindex vault deposit', (ledgerBuffer) =>
                                    prepareDefindexDeposit(
                                        {
                                            contractId: connectedAddress,
                                            vaultAddress: vaultState.address,
                                            kind: vaultState.kind,
                                            assetSymbol: vaultState.assetSymbol,
                                            assetDecimals: vaultState.assetDecimals,
                                            amount: amount.trim(),
                                            invest: investOnDeposit,
                                            ledgerBuffer,
                                        },
                                        addDebug,
                                    ),
                                );
                            } else {
                                await runWithExtensionAuth('DeFindex vault withdraw', (ledgerBuffer) =>
                                    prepareDefindexWithdraw(
                                        {
                                            contractId: connectedAddress,
                                            vaultAddress: vaultState.address,
                                            kind: vaultState.kind,
                                            assetSymbol: vaultState.assetSymbol,
                                            assetDecimals: vaultState.assetDecimals,
                                            amount: amount.trim(),
                                            shareDecimals: vaultState.shareDecimals,
                                            withdrawAllSharesRaw: withdrawAllRaw,
                                            ledgerBuffer,
                                        },
                                        addDebug,
                                    ),
                                );
                            }
                            setWithdrawAllRaw(undefined);
                            await refreshVault();
                        })
                    }
                >
                    {action === 'deposit'
                        ? `Deposit to ${vaultState?.symbol || 'DeFindex Vault'}`
                        : withdrawAllRaw !== undefined && vaultState?.kind === 'v2'
                          ? `Redeem All ${vaultState.symbol}`
                          : `Withdraw from ${vaultState?.symbol || 'DeFindex Vault'}`}
                </button>
            </div>

            <div className="hint">
                {vaultState?.kind === 'v2'
                    ? 'SEP-56 tokenized yield vault (Core V2) with auto-compounding allocations.'
                    : vaultState?.kind === 'v1'
                      ? 'Testnet V1 vault: leaving auto-invest unchecked avoids failing if a testnet strategy is paused.'
                      : 'Select a preset vault or paste any DeFindex V1/V2 vault contract ID.'}
            </div>
        </div>
    );
}

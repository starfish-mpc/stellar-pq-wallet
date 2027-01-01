import './styles.css';
import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PublicMultisigProposal, PublicRoomStatus } from '../multisigRelay.js';
import type { PqKeyType, PublicPqAccount, SponsorInfoResponse, StellarNetworkId } from '../pq.js';
import { sendRuntimeMessage } from '../webext.js';

type AdminState = {
    accounts: PublicPqAccount[];
    connections: Record<string, string[]>;
    activeNetwork: StellarNetworkId;
    sponsorUrl: string;
    sponsorInfo: SponsorInfoResponse | null;
    sponsorError: string | null;
    rpcUrl: string;
    wasmHash: string;
    multisig?: {
        proposals: PublicMultisigProposal[];
        rooms: PublicRoomStatus[];
    };
};

async function sendAdmin<T = any>(action: string, payload: Record<string, any> = {}): Promise<T> {
    const response = await sendRuntimeMessage<{ result?: T; error?: string }>({
        type: 'pqWalletAdmin',
        action,
        ...payload,
    });
    if (!response) {
        throw new Error('No response from extension background');
    }
    if (response.error) {
        throw new Error(response.error);
    }
    return response.result as T;
}

function shortAddr(addr?: string | null): string {
    if (!addr) return '—';
    return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}

function PopupApp() {
    const [state, setState] = useState<AdminState | null>(null);
    const [balances, setBalances] = useState<Record<string, string>>({});
    const [nameInput, setNameInput] = useState('');
    const [keyType, setKeyType] = useState<PqKeyType>('ml-dsa-44');
    const [busyMsg, setBusyMsg] = useState('');
    const [banner, setBanner] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
    const [copiedAddr, setCopiedAddr] = useState('');
    const [rotatingAccountId, setRotatingAccountId] = useState<string | null>(null);
    const [rotateKeyType, setRotateKeyType] = useState<PqKeyType>('ml-dsa-44');
    const [deployingAccountId, setDeployingAccountId] = useState<string | null>(null);
    const [extraSignersInput, setExtraSignersInput] = useState('');
    const [deployThreshold, setDeployThreshold] = useState('1');
    const [showLinkBox, setShowLinkBox] = useState(false);
    const [linkContractId, setLinkContractId] = useState('');
    const [linkAccountId, setLinkAccountId] = useState('');

    const refreshAll = useCallback(async () => {
        const next = await sendAdmin<AdminState>('getState');
        setState(next);
        if (next.accounts.some((a) => a.deployed && a.contractId)) {
            const balRes = await sendAdmin<{ balances: Record<string, string> }>('getBalances');
            setBalances(balRes.balances || {});
        }
    }, []);

    useEffect(() => {
        refreshAll().catch((err) => {
            setBanner({ kind: 'err', text: err?.message || String(err) });
        });
    }, [refreshAll]);

    const hasMultisigActivity = Boolean(
        state?.accounts.some((a) => a.deployed && (a.threshold ?? 1) > 1) ||
            (state?.multisig?.proposals.length ?? 0) > 0 ||
            (state?.multisig?.rooms.length ?? 0) > 0,
    );

    useEffect(() => {
        if (!hasMultisigActivity) {
            return;
        }
        const timer = window.setInterval(() => {
            void sendAdmin<AdminState>('getState')
                .then((next) => setState(next))
                .catch(() => {});
        }, 3000);
        return () => window.clearInterval(timer);
    }, [hasMultisigActivity]);

    async function handleSyncMultisig() {
        await runBusy('Syncing E2EE multi-sig relay...', async () => {
            const res = await sendAdmin<{ multisig: AdminState['multisig'] }>('syncMultisig');
            setState((prev) => (prev ? { ...prev, multisig: res.multisig } : prev));
        });
    }

    async function handleCoSignProposal(p: Extract<PublicMultisigProposal, { unlocked: true }>) {
        await runBusy(`Co-signing ${p.decoded?.functionName || p.id} in wallet...`, async () => {
            const res = await sendAdmin<{ multisig: AdminState['multisig'] }>('coSignProposal', {
                accountId: p.accountId,
                roomId: p.roomId,
                proposalId: p.id,
            });
            setState((prev) => (prev ? { ...prev, multisig: res.multisig } : prev));
            setBanner({
                kind: 'ok',
                text: `Encrypted ML-DSA co-signature uploaded for ${p.id}`,
            });
        });
    }

    async function handleCancelProposal(p: PublicMultisigProposal) {
        await runBusy(`Removing proposal ${p.id}...`, async () => {
            const res = await sendAdmin<{ multisig: AdminState['multisig'] }>('cancelMultisigProposal', {
                accountId: p.accountId,
                roomId: p.roomId,
                proposalId: p.id,
            });
            setState((prev) => (prev ? { ...prev, multisig: res.multisig } : prev));
        });
    }

    async function runBusy(msg: string, fn: () => Promise<void>) {
        setBusyMsg(msg);
        setBanner(null);
        try {
            await fn();
        } catch (err: any) {
            setBanner({ kind: 'err', text: err?.message || String(err) });
        } finally {
            setBusyMsg('');
        }
    }

    const activeNetwork: StellarNetworkId = state?.activeNetwork ?? 'testnet';
    const isMainnet = activeNetwork === 'public';
    const networkLabel = isMainnet ? 'Mainnet' : 'Testnet';

    async function handleSwitchNetwork(nextNet: StellarNetworkId) {
        await runBusy(`Switching wallet to ${nextNet === 'public' ? 'Mainnet' : 'Testnet'}...`, async () => {
            await sendAdmin('setNetwork', { network: nextNet });
            setDeployingAccountId(null);
            setRotatingAccountId(null);
            await refreshAll();
        });
    }

    async function handleCreateAndDeploy() {
        await runBusy(`Generating ${keyType} keypair & deploying contract on ${networkLabel}...`, async () => {
            const res = await sendAdmin<{ account: PublicPqAccount; deployTxHash: string }>(
                'createAndDeploy',
                {
                    name: nameInput.trim(),
                    keyType,
                    network: activeNetwork,
                    fundXlm: isMainnet ? '0' : '10',
                },
            );
            setNameInput('');
            setBanner({
                kind: 'ok',
                text: isMainnet
                    ? `Deployed ${shortAddr(res.account.contractId)} on Mainnet (sponsored)`
                    : `Deployed ${shortAddr(res.account.contractId)} & funded 10 XLM`,
            });
            await refreshAll();
        });
    }

    async function handleCreateKeyOnly() {
        await runBusy(`Generating ${keyType} keypair...`, async () => {
            const res = await sendAdmin<{ account: PublicPqAccount }>('createKey', {
                name: nameInput.trim(),
                keyType,
            });
            setNameInput('');
            setBanner({ kind: 'ok', text: `Created key ${res.account.name}` });
            await refreshAll();
        });
    }

    async function handleDeploy(account: PublicPqAccount, extraSignerSpecs: string[] = [], threshold = 1) {
        const policyLabel = extraSignerSpecs.length > 0 ? `${threshold}-of-${extraSignerSpecs.length + 1}` : '1-of-1';
        await runBusy(`Deploying ${account.name} (${policyLabel}) to ${networkLabel}...`, async () => {
            const res = await sendAdmin<{ account: PublicPqAccount }>('deployAccount', {
                accountId: account.id,
                network: activeNetwork,
                fundXlm: isMainnet ? '0' : '10',
                extraSignerSpecs,
                threshold,
            });
            setDeployingAccountId(null);
            setExtraSignersInput('');
            setDeployThreshold('1');
            setBanner({
                kind: 'ok',
                text: isMainnet
                    ? `Deployed ${shortAddr(res.account.contractId)} (${policyLabel}) on Mainnet`
                    : `Deployed ${shortAddr(res.account.contractId)} (${policyLabel}) & funded 10 XLM`,
            });
            await refreshAll();
        });
    }

    async function handleLinkContract() {
        await runBusy(`Checking on-chain signers() on ${networkLabel} for ${shortAddr(linkContractId.trim())}...`, async () => {
            const res = await sendAdmin<{
                account: PublicPqAccount;
                policy: { threshold: number; signers: Array<{ keyType: string }> };
            }>('linkContract', {
                contractId: linkContractId.trim(),
                network: activeNetwork,
                ...(linkAccountId ? { accountId: linkAccountId } : {}),
            });
            setShowLinkBox(false);
            setLinkContractId('');
            setLinkAccountId('');
            setBanner({
                kind: 'ok',
                text: `Linked ${res.account.name} to ${shortAddr(res.account.contractId)} (${res.policy.threshold}-of-${res.policy.signers.length})`,
            });
            await refreshAll();
        });
    }

    async function handleFund(account: PublicPqAccount) {
        await runBusy(`Sending 10 Testnet XLM to ${shortAddr(account.contractId)}...`, async () => {
            await sendAdmin('fundAccount', { accountId: account.id, amountXlm: '10' });
            setBanner({ kind: 'ok', text: `Funded ${shortAddr(account.contractId)} with 10 XLM` });
            await refreshAll();
        });
    }

    async function handleRotateKey(account: PublicPqAccount) {
        const accLabel = account.network === 'public' ? 'Mainnet' : 'Testnet';
        await runBusy(
            `Rotating ${account.name} (${account.keyType} → ${rotateKeyType}) on ${accLabel}...`,
            async () => {
                const res = await sendAdmin<{
                    account: PublicPqAccount;
                    txHash: string;
                    ledger: number;
                    previousKeyType: PqKeyType;
                }>('rotateKey', { accountId: account.id, newKeyType: rotateKeyType });
                setRotatingAccountId(null);
                setBanner({
                    kind: 'ok',
                    text: `Rotated ${res.previousKeyType} → ${res.account.keyType} in ledger #${res.ledger} (${res.txHash.slice(0, 8)}...)`,
                });
                await refreshAll();
            },
        );
    }

    async function handleDelete(account: PublicPqAccount) {
        await runBusy(`Removing ${account.name}...`, async () => {
            await sendAdmin('deleteAccount', { accountId: account.id });
            await refreshAll();
        });
    }

    async function handleDisconnectOrigin(origin: string) {
        await runBusy(`Disconnecting ${origin}...`, async () => {
            await sendAdmin('disconnectOrigin', { origin });
            await refreshAll();
        });
    }

    async function copyText(val: string) {
        try {
            await navigator.clipboard.writeText(val);
            setCopiedAddr(val);
            window.setTimeout(() => setCopiedAddr(''), 1200);
        } catch {
            // Ignore clipboard errors
        }
    }

    const busy = Boolean(busyMsg);
    const allAccounts = state?.accounts || [];
    const accounts = allAccounts.filter(
        (a) => !a.deployed || (a.network || 'testnet') === activeNetwork,
    );
    const connectionEntries = Object.entries(state?.connections || {});

    const multisigProposals = state?.multisig?.proposals || [];
    const multisigRooms = state?.multisig?.rooms || [];
    const pendingCosignCount = multisigProposals.filter((p) => p.unlocked && !p.alreadySignedByMe).length;

    return (
        <div className="app">
            <div className="hdr">
                <h1 className="hdr-title">Stellar PQ Wallet</h1>
                <div className="row" style={{ gap: 6 }}>
                    <select
                        style={{ width: 92, padding: '4px 6px', fontSize: 11 }}
                        value={activeNetwork}
                        onChange={(e) => void handleSwitchNetwork(e.target.value as StellarNetworkId)}
                        disabled={busy}
                    >
                        <option value="testnet">Testnet</option>
                        <option value="public">Mainnet</option>
                    </select>
                    <button className="secondary btn-sm" onClick={() => refreshAll()} disabled={busy}>
                        Refresh
                    </button>
                </div>
            </div>

            {state && !state.sponsorInfo?.configured && (
                <div className="banner warn">
                    {networkLabel} sponsor not ready:{' '}
                    {state.sponsorError ||
                        (isMainnet
                            ? 'MAINNET_FEE_PAYER_SECRET is not configured on the sponsor relay.'
                            : 'Sponsor relay unreachable.')}
                </div>
            )}

            {busyMsg && <div className="banner info">{busyMsg}</div>}
            {!busyMsg && banner && <div className={`banner ${banner.kind}`}>{banner.text}</div>}

            {(multisigProposals.length > 0 || multisigRooms.length > 0) && (
                <div className="card">
                    <div className="card-title">
                        <span>
                            Multi-Sig Relay ({multisigProposals.length})
                            {pendingCosignCount > 0 && (
                                <span className="badge ok" style={{ marginLeft: 6 }}>
                                    {pendingCosignCount} action needed
                                </span>
                            )}
                        </span>
                        <button className="secondary btn-sm" onClick={handleSyncMultisig} disabled={busy}>
                            Sync
                        </button>
                    </div>

                    {multisigRooms.length > 0 && (
                        <div className="stack" style={{ gap: 4, marginBottom: multisigProposals.length > 0 ? 8 : 0 }}>
                            {multisigRooms.map((r) => (
                                <div key={r.roomId} className="row-between muted mono" style={{ fontSize: 10.5 }}>
                                    <span>
                                        {shortAddr(r.contractId)} ({r.threshold}-of-{r.signerCount})
                                    </span>
                                    <span>
                                        🔒 {r.verifiedPeerCount}/{r.signerCount} ·{' '}
                                        <span
                                            style={{
                                                color:
                                                    r.wsStatus === 'connected'
                                                        ? 'var(--ok)'
                                                        : r.wsStatus === 'disconnected'
                                                          ? 'var(--warn)'
                                                          : 'var(--muted)',
                                            }}
                                        >
                                            {r.wsStatus === 'connected'
                                                ? '● Live'
                                                : r.wsStatus === 'connecting'
                                                  ? '◌ Connecting'
                                                  : '○ Offline'}
                                        </span>
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}

                    {multisigProposals.length === 0 ? (
                        <div className="muted">
                            Connected to blind E2EE relay. Incoming co-sign requests appear automatically.
                        </div>
                    ) : (
                        <div className="stack">
                            {multisigProposals.map((p) => {
                                if (!('authEntryBase64' in p)) {
                                    return (
                                        <div key={`${p.accountId}:${p.id}`} className="acct-item">
                                            <div className="row-between">
                                                <strong>🔒 Encrypted Request {p.id.slice(0, 8)}</strong>
                                                <span className="badge warn">Locked</span>
                                            </div>
                                            <div className="muted mono">
                                                {p.accountName} · {shortAddr(p.contractId)} · {p.envelopeCount} wrapped ·{' '}
                                                {p.signatureCount} signed
                                            </div>
                                            <div className="row">
                                                <button
                                                    className="secondary btn-sm"
                                                    onClick={handleSyncMultisig}
                                                    disabled={busy}
                                                >
                                                    Check Key Wrap
                                                </button>
                                                <button
                                                    className="danger btn-sm"
                                                    style={{ marginLeft: 'auto' }}
                                                    onClick={() => handleCancelProposal(p)}
                                                    disabled={busy}
                                                >
                                                    Dismiss
                                                </button>
                                            </div>
                                        </div>
                                    );
                                }

                                const fnLabel = p.decoded?.functionName || 'Soroban Auth';
                                const contractLabel =
                                    p.decoded?.contractLabel || shortAddr(p.decoded?.contractId || p.contractId);

                                return (
                                    <div key={`${p.accountId}:${p.id}`} className="acct-item">
                                        <div className="row-between">
                                            <strong>
                                                {contractLabel} · <span className="mono">{fnLabel}</span>
                                            </strong>
                                            <span className={`badge ${p.alreadySignedByMe ? 'warn' : 'ok'}`}>
                                                {p.validSignatures.length}/{p.threshold} signed
                                            </span>
                                        </div>
                                        <div className="muted mono break">
                                            {p.accountName} ({shortAddr(p.contractId)}) ·{' '}
                                            {p.origin || p.hostname || 'dApp'}
                                        </div>
                                        <div className="muted">
                                            Signed by:{' '}
                                            {p.validSignatures
                                                .map((s) => s.signerLabel || shortAddr(s.signerKeyId))
                                                .join(', ')}
                                        </div>
                                        <div className="row">
                                            {!p.alreadySignedByMe ? (
                                                <button
                                                    className="btn-sm"
                                                    onClick={() => handleCoSignProposal(p)}
                                                    disabled={busy}
                                                >
                                                    Review &amp; Co-Sign
                                                </button>
                                            ) : (
                                                <span className="badge">
                                                    {p.waitingLocally
                                                        ? '⏳ Waiting for co-signer...'
                                                        : '✓ Signed · awaiting quorum'}
                                                </span>
                                            )}
                                            <button
                                                className="danger btn-sm"
                                                style={{ marginLeft: 'auto' }}
                                                onClick={() => handleCancelProposal(p)}
                                                disabled={busy}
                                            >
                                                {p.isProposer ? 'Cancel' : 'Dismiss'}
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            <div className="card">
                <div className="card-title">New PQ Smart Account</div>
                <div className="stack">
                    <div className="row" style={{ flexWrap: 'nowrap' }}>
                        <div style={{ flex: 1 }}>
                            <label>Label (optional)</label>
                            <input
                                placeholder="e.g. Demo Vault"
                                value={nameInput}
                                onChange={(e) => setNameInput(e.target.value)}
                                disabled={busy}
                            />
                        </div>
                        <div style={{ width: 132 }}>
                            <label>Algorithm</label>
                            <select
                                value={keyType}
                                onChange={(e) => setKeyType(e.target.value as PqKeyType)}
                                disabled={busy}
                            >
                                <option value="ml-dsa-44">ML-DSA-44</option>
                                <option value="ml-dsa-65">ML-DSA-65</option>
                                <option value="ml-dsa-87">ML-DSA-87</option>
                            </select>
                        </div>
                    </div>
                    <div className="row">
                        <button style={{ flex: 1 }} onClick={handleCreateAndDeploy} disabled={busy}>
                            {isMainnet ? 'Create & Deploy (Sponsored)' : 'Create & Deploy (+10 XLM)'}
                        </button>
                        <button className="secondary" onClick={handleCreateKeyOnly} disabled={busy}>
                            Key Only
                        </button>
                    </div>
                </div>
            </div>

            <div className="card">
                <div className="card-title">
                    <span>Accounts ({accounts.length})</span>
                    <div className="row" style={{ gap: 6 }}>
                        <button
                            className="secondary btn-sm"
                            onClick={() => setShowLinkBox((prev) => !prev)}
                            disabled={busy}
                        >
                            {showLinkBox ? 'Close Link' : 'Link C...'}
                        </button>
                        <span className="mono">{accounts.filter((a) => a.deployed).length} deployed</span>
                    </div>
                </div>
                {showLinkBox && (
                    <div className="rotate-box" style={{ marginBottom: 10 }}>
                        <label>Existing Smart Account Address (C...)</label>
                        <input
                            className="mono"
                            placeholder="C..."
                            value={linkContractId}
                            onChange={(e) => setLinkContractId(e.target.value)}
                            disabled={busy}
                        />
                        <div className="muted" style={{ marginTop: 4 }}>
                            Verifies <span className="mono">signers()</span> on {networkLabel} and links the matching local ML-DSA key.
                        </div>
                        <div className="row" style={{ marginTop: 8 }}>
                            <button
                                className="btn-sm"
                                onClick={handleLinkContract}
                                disabled={busy || !linkContractId.trim()}
                            >
                                Verify &amp; Link
                            </button>
                            <button
                                className="secondary btn-sm"
                                onClick={() => setShowLinkBox(false)}
                                disabled={busy}
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                )}
                {accounts.length === 0 ? (
                    <div className="muted">
                        No PQ accounts on {networkLabel} yet. Click{' '}
                        <strong>{isMainnet ? 'Create & Deploy (Sponsored)' : 'Create & Deploy (+10 XLM)'}</strong> to generate a post-quantum keypair and deploy your Soroban smart account.
                    </div>
                ) : (
                    <div className="stack">
                        {accounts.map((acc) => {
                            const bal = acc.contractId ? balances[acc.contractId] : undefined;
                            return (
                                <div key={acc.id} className="acct-item">
                                    <div className="row-between">
                                        <strong>{acc.name}</strong>
                                        <div className="row" style={{ gap: 4 }}>
                                            <span className="badge">{acc.keyType}</span>
                                            {acc.deployed && acc.threshold && acc.signerCount && acc.signerCount > 1 && (
                                                <span className="badge ok">
                                                    {acc.threshold}-of-{acc.signerCount}
                                                </span>
                                            )}
                                            <span className={`badge ${acc.deployed ? 'ok' : 'warn'}`}>
                                                {acc.deployed ? 'Deployed' : 'Key Only'}
                                            </span>
                                        </div>
                                    </div>

                                    {acc.deployed && acc.contractId ? (
                                        <>
                                            <div className="row-between">
                                                <span className="mono break">{shortAddr(acc.contractId)}</span>
                                                <span className="mono" style={{ color: 'var(--ok)' }}>
                                                    {bal !== undefined ? `${bal} XLM` : '— XLM'}
                                                </span>
                                            </div>
                                            <div className="muted mono break">
                                                key_id: {shortAddr(acc.keyIdHex)}
                                            </div>
                                            <div className="row">
                                                <button
                                                    className="secondary btn-sm"
                                                    onClick={() => copyText(acc.contractId!)}
                                                    disabled={busy}
                                                >
                                                    {copiedAddr === acc.contractId ? 'Copied' : 'Copy C...'}
                                                </button>
                                                <button
                                                    className="secondary btn-sm"
                                                    onClick={() => copyText(`${acc.keyType}:${acc.publicKeyHex}`)}
                                                    disabled={busy}
                                                >
                                                    {copiedAddr === `${acc.keyType}:${acc.publicKeyHex}`
                                                        ? 'Copied'
                                                        : 'Copy Signer'}
                                                </button>
                                                {(acc.network || 'testnet') === 'testnet' && (
                                                    <button
                                                        className="secondary btn-sm"
                                                        onClick={() => handleFund(acc)}
                                                        disabled={busy}
                                                    >
                                                        +10 XLM
                                                    </button>
                                                )}
                                                <button
                                                    className="secondary btn-sm"
                                                    onClick={() => {
                                                        if (rotatingAccountId === acc.id) {
                                                            setRotatingAccountId(null);
                                                        } else {
                                                            setRotateKeyType(acc.keyType);
                                                            setRotatingAccountId(acc.id);
                                                        }
                                                    }}
                                                    disabled={busy}
                                                >
                                                    Rotate Key
                                                </button>
                                                <a
                                                    className="mono"
                                                    href={`https://stellar.expert/explorer/${acc.network === 'public' ? 'public' : 'testnet'}/contract/${acc.contractId}`}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                >
                                                    Explorer ↗
                                                </a>
                                                <button
                                                    className="danger btn-sm"
                                                    style={{ marginLeft: 'auto' }}
                                                    onClick={() => handleDelete(acc)}
                                                    disabled={busy}
                                                >
                                                    Remove
                                                </button>
                                            </div>
                                            {rotatingAccountId === acc.id && (
                                                <div className="rotate-box">
                                                    <div className="row" style={{ flexWrap: 'nowrap' }}>
                                                        <div style={{ flex: 1 }}>
                                                            <label>New Algorithm</label>
                                                            <select
                                                                value={rotateKeyType}
                                                                onChange={(e) => setRotateKeyType(e.target.value as PqKeyType)}
                                                                disabled={busy}
                                                            >
                                                                <option value="ml-dsa-44">ML-DSA-44</option>
                                                                <option value="ml-dsa-65">ML-DSA-65</option>
                                                                <option value="ml-dsa-87">ML-DSA-87</option>
                                                            </select>
                                                        </div>
                                                    </div>
                                                    <div className="muted" style={{ marginTop: 6 }}>
                                                        Old key signs <span className="mono">replace_signer()</span> on-chain; <span className="mono">C...</span> address &amp; funds stay unchanged.
                                                    </div>
                                                    <div className="row" style={{ marginTop: 8 }}>
                                                        <button
                                                            className="btn-sm"
                                                            onClick={() => handleRotateKey(acc)}
                                                            disabled={busy}
                                                        >
                                                            Confirm Rotate
                                                        </button>
                                                        <button
                                                            className="secondary btn-sm"
                                                            onClick={() => setRotatingAccountId(null)}
                                                            disabled={busy}
                                                        >
                                                            Cancel
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        <>
                                            <div className="muted mono break">
                                                key_id: {shortAddr(acc.keyIdHex)}
                                            </div>
                                            <div className="row">
                                                <button
                                                    className="secondary btn-sm"
                                                    onClick={() => copyText(`${acc.keyType}:${acc.publicKeyHex}`)}
                                                    disabled={busy}
                                                >
                                                    {copiedAddr === `${acc.keyType}:${acc.publicKeyHex}`
                                                        ? 'Copied'
                                                        : 'Copy Signer'}
                                                </button>
                                                <button
                                                    className="btn-sm"
                                                    onClick={() => {
                                                        if (deployingAccountId === acc.id) {
                                                            setDeployingAccountId(null);
                                                        } else {
                                                            setExtraSignersInput('');
                                                            setDeployThreshold('1');
                                                            setDeployingAccountId(acc.id);
                                                        }
                                                    }}
                                                    disabled={busy}
                                                >
                                                    Deploy Contract
                                                </button>
                                                <button
                                                    className="danger btn-sm"
                                                    style={{ marginLeft: 'auto' }}
                                                    onClick={() => handleDelete(acc)}
                                                    disabled={busy}
                                                >
                                                    Remove
                                                </button>
                                            </div>
                                            {deployingAccountId === acc.id && (
                                                <div className="rotate-box">
                                                    <label>Co-signers (optional, 1 per line: ml-dsa-XX:&lt;hex&gt;)</label>
                                                    <textarea
                                                        className="mono"
                                                        rows={2}
                                                        placeholder="Leave blank for 1-of-1, or paste Bob's Copy Signer output..."
                                                        value={extraSignersInput}
                                                        onChange={(e) => {
                                                            const next = e.target.value;
                                                            const count = next
                                                                .split(/\r?\n/)
                                                                .map((s) => s.trim())
                                                                .filter(Boolean).length;
                                                            setExtraSignersInput(next);
                                                            setDeployThreshold(count > 0 ? String(count + 1) : '1');
                                                        }}
                                                        disabled={busy}
                                                    />
                                                    <div className="row" style={{ marginTop: 6 }}>
                                                        <div style={{ width: 96 }}>
                                                            <label>Threshold</label>
                                                            <input
                                                                type="number"
                                                                min={1}
                                                                value={deployThreshold}
                                                                onChange={(e) => setDeployThreshold(e.target.value)}
                                                                disabled={busy}
                                                            />
                                                        </div>
                                                        <button
                                                            className="btn-sm"
                                                            style={{ marginTop: 15 }}
                                                            onClick={() => {
                                                                const extras = extraSignersInput
                                                                    .split(/\r?\n/)
                                                                    .map((s) => s.trim())
                                                                    .filter(Boolean);
                                                                const thresh = Number.parseInt(deployThreshold, 10) || 1;
                                                                void handleDeploy(acc, extras, thresh);
                                                            }}
                                                            disabled={busy}
                                                        >
                                                            {isMainnet ? 'Confirm Deploy (Sponsored)' : 'Confirm Deploy (+10 XLM)'}
                                                        </button>
                                                        <button
                                                            className="secondary btn-sm"
                                                            style={{ marginTop: 15 }}
                                                            onClick={() => setDeployingAccountId(null)}
                                                            disabled={busy}
                                                        >
                                                            Cancel
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {connectionEntries.length > 0 && (
                <div className="card">
                    <div className="card-title">Connected Sites ({connectionEntries.length})</div>
                    <div className="stack">
                        {connectionEntries.map(([origin, addrs]) => (
                            <div key={origin} className="row-between">
                                <div>
                                    <div className="mono">{origin}</div>
                                    <div className="muted">{addrs.length} account(s)</div>
                                </div>
                                <button
                                    className="secondary btn-sm"
                                    onClick={() => handleDisconnectOrigin(origin)}
                                    disabled={busy}
                                >
                                    Disconnect
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="card">
                <div className="card-title">
                    <span>{networkLabel} Sponsor / WASM</span>
                </div>
                <div className="muted mono break">
                    Sponsor: {state?.sponsorInfo?.configured && state.sponsorInfo.publicKey
                        ? `${shortAddr(state.sponsorInfo.publicKey)} (WASM-gated)`
                        : isMainnet
                          ? 'Not configured (MAINNET_FEE_PAYER_SECRET)'
                          : state?.sponsorError || 'Relay unreachable'}
                </div>
                <div className="muted mono break" style={{ marginTop: 4 }}>
                    WASM: {state ? `${state.wasmHash.slice(0, 12)}...${state.wasmHash.slice(-8)}` : '—'}
                </div>
            </div>
        </div>
    );
}

createRoot(document.getElementById('root')!).render(<PopupApp />);

import './styles.css';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DecodedAuthEntrySummary } from '../pq.js';
import { dialogStorage } from '../webext.js';

type SignDialog = {
    id: string;
    hostname: string;
    origin?: string;
    title: string;
    method: 'signAuthEntry' | 'signMessage';
    accountName?: string;
    accountKeyType?: string;
    accountKeyId?: string;
    decoded?: DecodedAuthEntrySummary;
    multisig?: {
        mode: 'propose' | 'cosign';
        threshold: number;
        signerCount: number;
        signedCount?: number;
        createdByLabel?: string;
    };
    params: {
        address: string;
        authEntry?: string;
        message?: string;
        networkPassphrase?: string;
    };
};

function shortAddr(addr?: string): string {
    if (!addr) return '—';
    return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}

function SignPopup() {
    const [dialog, setDialog] = useState<SignDialog>();
    const [showRaw, setShowRaw] = useState(false);

    useEffect(() => {
        void Promise.resolve(dialogStorage.get(['dialog'])).then((result) => {
            if (result.dialog) {
                setDialog(result.dialog as SignDialog);
            }
        });
    }, []);

    async function approve() {
        if (!dialog) return;
        await dialogStorage.set({
            dialogResponse: {
                id: dialog.id,
                result: null,
            },
        });
        window.close();
    }

    async function reject() {
        await dialogStorage.set({
            dialogResponse: {
                id: dialog.id,
                error: { message: 'User rejected signature request' },
            },
        });
        window.close();
    }

    const decoded = dialog?.decoded;

    return (
        <div className="app" style={{ minHeight: '540px' }}>
            <div className="hdr">
                <h1 className="hdr-title">
                    {dialog?.method === 'signAuthEntry'
                        ? dialog.multisig?.mode === 'cosign'
                            ? 'Co-Sign Soroban Action'
                            : 'Authorize Soroban Action'
                        : 'Sign Message'}
                    {dialog?.accountKeyType && <span className="badge">{dialog.accountKeyType}</span>}
                </h1>
            </div>

            {dialog?.multisig && (
                <div className="banner info">
                    {dialog.multisig.mode === 'cosign'
                        ? `E2EE Multi-Sig (${dialog.multisig.threshold}-of-${dialog.multisig.signerCount}) · ${dialog.multisig.signedCount ?? 1} signed${dialog.multisig.createdByLabel ? ` (proposed by ${dialog.multisig.createdByLabel})` : ''}. Approving encrypts and relays your ML-DSA co-signature.`
                        : `E2EE Multi-Sig (${dialog.multisig.threshold}-of-${dialog.multisig.signerCount}) · Your signature is encrypted via ML-KEM-1024 and relayed to peer wallets until quorum completes.`}
                </div>
            )}

            {dialog ? (
                <>
                    <div className="card">
                        <div className="card-title">Requesting Site & Signer</div>
                        <div className="kv-list">
                            <div className="kv-row">
                                <span className="kv-key">Site</span>
                                <span className="kv-val">
                                    <strong>{dialog.title || dialog.hostname}</strong>
                                    <div className="mono muted">{dialog.origin || dialog.hostname}</div>
                                </span>
                            </div>
                            <div className="kv-row">
                                <span className="kv-key">Smart Account</span>
                                <span className="kv-val mono">
                                    {dialog.accountName ? `${dialog.accountName} · ` : ''}
                                    {shortAddr(dialog.params.address)}
                                </span>
                            </div>
                        </div>
                    </div>

                    {dialog.method === 'signAuthEntry' && decoded && (
                        <div className="card">
                            <div className="card-title">Decoded Soroban Auth Entry</div>
                            <div className="kv-list">
                                <div className="kv-row">
                                    <span className="kv-key">Contract</span>
                                    <span className="kv-val">
                                        {decoded.contractLabel && <strong>{decoded.contractLabel} · </strong>}
                                        <span className="mono">{shortAddr(decoded.contractId)}</span>
                                    </span>
                                </div>
                                <div className="kv-row">
                                    <span className="kv-key">Function</span>
                                    <span className="kv-val mono" style={{ color: 'var(--ok)' }}>
                                        {decoded.functionName || '—'}
                                    </span>
                                </div>
                                <div className="kv-row">
                                    <span className="kv-key">Sub-invocations</span>
                                    <span className="kv-val mono">{decoded.subInvocationsCount}</span>
                                </div>
                                <div className="kv-row">
                                    <span className="kv-key">Expires Ledger</span>
                                    <span className="kv-val mono">{decoded.signatureExpirationLedger}</span>
                                </div>
                                <div className="kv-row">
                                    <span className="kv-key">SHA-256 Digest</span>
                                    <span className="kv-val mono">{shortAddr(decoded.digestHex)}</span>
                                </div>
                            </div>
                            <div style={{ marginTop: 8 }}>
                                <button
                                    className="secondary btn-sm"
                                    onClick={() => setShowRaw((prev) => !prev)}
                                >
                                    {showRaw ? 'Hide Preimage XDR' : 'Inspect Preimage XDR'}
                                </button>
                                {showRaw && (
                                    <div className="pre-box">{dialog.params.authEntry}</div>
                                )}
                            </div>
                        </div>
                    )}

                    {dialog.method === 'signMessage' && (
                        <div className="card">
                            <div className="card-title">Message Payload (Base64)</div>
                            <div className="pre-box">{dialog.params.message}</div>
                        </div>
                    )}
                </>
            ) : (
                <div className="card muted">Loading authorization request...</div>
            )}

            <div className="footer-actions">
                <button className="secondary" onClick={reject}>
                    Reject
                </button>
                <button onClick={approve} disabled={!dialog}>
                    Approve & Sign
                </button>
            </div>
        </div>
    );
}

createRoot(document.getElementById('root')!).render(<SignPopup />);

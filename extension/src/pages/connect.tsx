import './styles.css';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PublicPqAccount } from '../pq.js';
import { dialogStorage } from '../webext.js';

type ConnectDialog = {
    id: string;
    hostname: string;
    origin?: string;
    title: string;
};

function shortAddr(addr?: string): string {
    if (!addr) return '—';
    return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}

function ConnectPopup() {
    const [dialog, setDialog] = useState<ConnectDialog>({ id: '', hostname: '', title: '' });
    const [accounts, setAccounts] = useState<PublicPqAccount[]>([]);
    const [selected, setSelected] = useState<Set<string>>(new Set());

    useEffect(() => {
        void Promise.resolve(dialogStorage.get(['accounts', 'dialog'])).then((result) => {
            const loadedAccounts = Array.isArray(result.accounts) ? (result.accounts as PublicPqAccount[]) : [];
            const deployed = loadedAccounts.filter((a) => a.deployed && a.contractId);
            setAccounts(deployed);
            if (deployed.length > 0 && deployed[0].contractId) {
                setSelected(new Set([deployed[0].contractId]));
            }
            if (result.dialog) {
                setDialog(result.dialog as ConnectDialog);
            }
        });
    }, []);

    function toggle(contractId: string) {
        const next = new Set(selected);
        if (next.has(contractId)) {
            next.delete(contractId);
        } else {
            next.add(contractId);
        }
        setSelected(next);
    }

    async function approve() {
        await dialogStorage.set({
            dialogResponse: {
                id: dialog.id,
                result: Array.from(selected),
            },
        });
        window.close();
    }

    async function reject() {
        await dialogStorage.set({
            dialogResponse: {
                id: dialog.id,
                error: { message: 'User rejected connection' },
            },
        });
        window.close();
    }

    return (
        <div className="app" style={{ minHeight: '540px' }}>
            <div className="hdr">
                <h1 className="hdr-title">
                    Connect Wallet
                    <span className="badge">PQ Smart Accounts</span>
                </h1>
            </div>

            <div className="card">
                <div className="card-title">Requesting Site</div>
                <div><strong>{dialog.title || dialog.hostname || 'Application'}</strong></div>
                <div className="mono muted break">{dialog.origin || dialog.hostname}</div>
            </div>

            <div className="card" style={{ flex: 1 }}>
                <div className="card-title">Select Deployed PQ Account(s)</div>
                {accounts.length === 0 ? (
                    <div className="banner warn">
                        No deployed PQ smart accounts found. Open the Stellar PQ Wallet popup first and click{' '}
                        <strong>Create & Deploy</strong>, or <strong>Link Existing</strong> if you are a multi-sig co-signer.
                    </div>
                ) : (
                    <div className="stack">
                        {accounts.map((acc) => {
                            const cid = acc.contractId!;
                            const checked = selected.has(cid);
                            return (
                                <label
                                    key={acc.id}
                                    className={`acct-item selectable${checked ? ' selected' : ''}`}
                                    style={{ margin: 0 }}
                                >
                                    <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggle(cid)}
                                    />
                                    <div style={{ flex: 1 }}>
                                        <div className="row-between">
                                            <strong>{acc.name}</strong>
                                            <div className="row" style={{ gap: 4 }}>
                                                <span className={`badge ${acc.network === 'public' ? 'warn' : ''}`}>
                                                    {acc.network === 'public' ? 'Mainnet' : 'Testnet'}
                                                </span>
                                                <span className="badge">{acc.keyType}</span>
                                            </div>
                                        </div>
                                        <div className="mono muted">{shortAddr(cid)}</div>
                                    </div>
                                </label>
                            );
                        })}
                    </div>
                )}
            </div>

            <div className="footer-actions">
                <button className="secondary" onClick={reject}>
                    Reject
                </button>
                <button onClick={approve} disabled={selected.size === 0}>
                    Connect ({selected.size})
                </button>
            </div>
        </div>
    );
}

createRoot(document.getElementById('root')!).render(<ConnectPopup />);

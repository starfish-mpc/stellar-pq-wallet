import { getWallets } from '@wallet-standard/core';
import { useEffect, useState } from 'react';
import { isStellarStandardWallet, type StellarWallet } from './wallet-standard/core';
import { WalletConnector } from './wallet-standard/react';

type InfoPageProps = {
    isConnected: boolean;
    onBackToPlayground?: () => void;
    networkLabel: string;
    sponsorPublicKey?: string;
};

const WASM_HASH = '3b84d999ae41f11b15fbd8b1afc4d843fd4281598bae8943d69e57caf3ebb920';

function getStellarStandardWallets(): readonly StellarWallet[] {
    return getWallets().get().filter(isStellarStandardWallet) as StellarWallet[];
}

export function InfoPage({
    isConnected,
    onBackToPlayground,
    networkLabel,
    sponsorPublicKey,
}: InfoPageProps) {
    const [detectedWallets, setDetectedWallets] = useState<readonly StellarWallet[]>(() =>
        getStellarStandardWallets(),
    );

    useEffect(() => {
        const { on } = getWallets();
        const refresh = () => setDetectedWallets(getStellarStandardWallets());
        const offRegister = on('register', refresh);
        const offUnregister = on('unregister', refresh);
        refresh();
        return () => {
            offRegister();
            offUnregister();
        };
    }, []);

    const isFirefox = typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent);
    const walletNames = detectedWallets.map((w) => w.name).join(', ');

    return (
        <div className="info-page">
            <section className="card info-hero">
                <div className="info-hero-top">
                    <img src="./pq-shield-128.png" alt="Stellar PQ Shield" className="info-logo" />
                    <div>
                        <h2 className="info-hero-title">Post-Quantum Smart Accounts on Stellar</h2>
                        <p className="info-lead">
                            A Soroban <span className="mono">__check_auth</span> smart account powered by native{' '}
                            <strong>FIPS 204 ML-DSA</strong> host verification (CAP-0087), supporting{' '}
                            <span className="mono">1-of-1</span> and <span className="mono">M-of-N</span> threshold
                            multi-sig, key rotation, <strong>ML-KEM-1024</strong> end-to-end encrypted co-signing, and
                            gasless WASM-gated execution on Testnet &amp; Mainnet.
                        </p>
                        <div className="info-badges">
                            <span className="badge ok">SEP-55 Provenance</span>
                            <span className="badge">FIPS 204 ML-DSA-44/65/87</span>
                            <span className="badge">CAP-0087 Native Verify</span>
                            <span className="badge">ML-KEM-1024 E2EE Multi-Sig</span>
                            <span className="badge">Wallet Standard</span>
                            <span className="badge">Testnet &amp; Mainnet</span>
                        </div>
                    </div>
                </div>

                <div className={`info-wallet-status ${detectedWallets.length > 0 ? 'ok' : 'warn'}`}>
                    {detectedWallets.length > 0 ? (
                        <span>
                            ✓ <strong>{walletNames}</strong> detected — click <strong>Connect Wallet</strong> to open
                            the playground.
                        </span>
                    ) : (
                        <span>
                            No Stellar PQ Wallet detected yet — install the extension below, then reload this page.
                        </span>
                    )}
                </div>

                <div className="row" style={{ marginTop: 14 }}>
                    {isConnected ? (
                        <button onClick={onBackToPlayground}>← Back to Playground</button>
                    ) : (
                        <>
                            <WalletConnector />
                            <a className="btn-link secondary" href="#install">
                                Download Extension ↓
                            </a>
                        </>
                    )}
                </div>
            </section>

            <section id="install" className="card">
                <h2>Install the Browser Extension</h2>
                <div className="info-install-grid">
                    <div className="info-install-card">
                        <div className="info-install-head">
                            <div>
                                <h3>Chrome / Brave / Edge</h3>
                                <div className="hint" style={{ marginTop: 2 }}>
                                    Manifest V3 · v0.1.2
                                </div>
                            </div>
                            {!isFirefox && <span className="badge ok">Recommended</span>}
                        </div>
                        <a
                            className="btn-link"
                            href="./downloads/stellar-pq-wallet-chrome.zip"
                            download="stellar-pq-wallet-chrome.zip"
                        >
                            Download Chrome Extension (.zip)
                        </a>
                        <ol className="info-ol">
                            <li>
                                Download and unzip <span className="mono">stellar-pq-wallet-chrome.zip</span>.
                            </li>
                            <li>
                                Open <span className="mono">chrome://extensions</span> and toggle{' '}
                                <strong>Developer mode</strong>.
                            </li>
                            <li>
                                Click <strong>Load unpacked</strong>, select the extracted folder, and reload this page.
                            </li>
                        </ol>
                    </div>

                    <div className="info-install-card">
                        <div className="info-install-head">
                            <div>
                                <h3>Firefox</h3>
                                <div className="hint" style={{ marginTop: 2 }}>
                                    Manifest V2 · v0.1.2
                                </div>
                            </div>
                            {isFirefox && <span className="badge ok">Recommended</span>}
                        </div>
                        <a
                            className="btn-link"
                            href="./downloads/stellar-pq-wallet-firefox.zip"
                            download="stellar-pq-wallet-firefox.zip"
                        >
                            Download Firefox Extension (.zip)
                        </a>
                        <ol className="info-ol">
                            <li>
                                Download <span className="mono">stellar-pq-wallet-firefox.zip</span>.
                            </li>
                            <li>
                                Open <span className="mono">about:debugging#/runtime/this-firefox</span>.
                            </li>
                            <li>
                                Click <strong>Load Temporary Add-on…</strong>, select the zip file, and reload this
                                page.
                            </li>
                        </ol>
                    </div>
                </div>
                <div className="hint" style={{ marginTop: 12 }}>
                    Registers via standard <strong>Wallet Standard</strong> (<span className="mono">stellar:signAuthEntry</span>),
                    handling <span className="mono">1-of-1</span> and <span className="mono">M-of-N</span> multi-sig
                    inside the extension so it works with any Soroban dApp and coexists cleanly alongside Freighter and
                    Albedo.
                </div>
            </section>

            <section className="card">
                <h2>How It Works</h2>
                <div className="info-steps-grid">
                    <div className="info-step-card">
                        <div className="info-step-num">01</div>
                        <h3>Local Post-Quantum Keys</h3>
                        <p>
                            Generate FIPS 204 <strong>ML-DSA-44 / 65 / 87</strong> signing keys (plus automatic{' '}
                            <strong>ML-KEM-1024</strong> encryption keys) inside the extension. Private keys never leave
                            the browser extension.
                        </p>
                    </div>
                    <div className="info-step-card">
                        <div className="info-step-num">02</div>
                        <h3>Soroban Smart Account (C...)</h3>
                        <p>
                            Deploy <span className="mono">PqAccountContract</span> (<span className="mono">__check_auth</span>)
                            with <span className="mono">1-of-1</span> or <span className="mono">M-of-N</span> signers
                            directly from the popup, supporting on-chain key rotation and upgrades without holding a{' '}
                            <span className="mono">G...</span> gas account.
                        </p>
                    </div>
                    <div className="info-step-card">
                        <div className="info-step-num">03</div>
                        <h3>Real DeFi via Wallet Standard</h3>
                        <p>
                            Swap on Soroswap or Aquarius AMM, deposit into DeFindex yield vaults, run atomic Blend
                            supply + borrow batches, claim BLND emissions, send SAC transfers, or invoke any contract
                            with the ABI-driven Contract Call Builder. The playground constructs{' '}
                            <span className="mono">SorobanAuthorizationEntry</span> preimages; the extension returns
                            ML-DSA <span className="mono">SignatureEntry</span> XDR verified natively on-chain via
                            CAP-0087.
                        </p>
                    </div>
                    <div className="info-step-card">
                        <div className="info-step-num">04</div>
                        <h3>Extension E2EE Multi-Sig &amp; Sponsor</h3>
                        <p>
                            For <span className="mono">t &gt; 1</span> accounts, the extension encrypts proposals and
                            co-signatures end-to-end with <strong>ML-KEM-1024 + ChaCha20-Poly1305</strong> over a blind
                            WebSocket relay, notifies peer wallets via toolbar badges (no dApp tab needed to co-sign),
                            and submits via a WASM-hash-gated fee sponsor.
                        </p>
                    </div>
                </div>
            </section>

            <div className="two-col">
                <section className="card">
                    <h2>60-Second Quickstart</h2>
                    <ol className="info-ol">
                        <li>Install the Chrome or Firefox extension above and reload this page.</li>
                        <li>
                            Open the <strong>Stellar PQ Wallet</strong> extension popup, create an ML-DSA key, and deploy
                            a Testnet <span className="mono">C...</span> smart account.
                        </li>
                        <li>
                            Click <strong>Connect Wallet</strong> in the header (or hero above) and approve the
                            connection.
                        </li>
                        <li>
                            Click <strong>+10 XLM</strong> to fund via the WASM-gated Testnet sponsor, then execute a
                            Soroswap swap, Blend supply, or <span className="mono">2-of-2</span> E2EE multi-sig proposal.
                        </li>
                    </ol>
                </section>

                <section className="card">
                    <h2>On-Chain &amp; Cryptographic Specs</h2>
                    <div className="info-spec-list">
                        <div className="info-spec-row">
                            <span className="info-spec-label">ML-DSA-44</span>
                            <span className="mono">1,312 B pk · 2,420 B sig</span>
                        </div>
                        <div className="info-spec-row">
                            <span className="info-spec-label">ML-DSA-65</span>
                            <span className="mono">1,952 B pk · 3,309 B sig</span>
                        </div>
                        <div className="info-spec-row">
                            <span className="info-spec-label">ML-DSA-87</span>
                            <span className="mono">2,592 B pk · 4,627 B sig</span>
                        </div>
                        <div className="info-spec-row">
                            <span className="info-spec-label">Deployed WASM Hash (v0.2.0)</span>
                            <span className="mono" title="Identical on Testnet & Mainnet">
                                <a
                                    href="https://github.com/starfish-mpc/stellar-pq-account/releases/tag/v0.2.0"
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    {WASM_HASH} ↗
                                </a>
                            </span>
                        </div>
                        <div className="info-spec-row">
                            <span className="info-spec-label">Contract Source (SEP-55)</span>
                            <span className="mono">
                                <a
                                    href="https://github.com/starfish-mpc/stellar-pq-account"
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    github.com/starfish-mpc/stellar-pq-account ↗
                                </a>
                            </span>
                        </div>
                        <div className="info-spec-row">
                            <span className="info-spec-label">Wallet &amp; Playground Source</span>
                            <span className="mono">
                                <a
                                    href="https://github.com/starfish-mpc/stellar-pq-wallet"
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    github.com/starfish-mpc/stellar-pq-wallet ↗
                                </a>
                            </span>
                        </div>
                        <div className="info-spec-row">
                            <span className="info-spec-label">Live Mainnet Proof (Soroscan SEP-55)</span>
                            <span className="mono">
                                <a
                                    href="https://soroscan.io/contract/CA325XHTJGPN7VGRNXKF6HR6ANNAUOLE6QK3D6WKFHLUMDN72NLVGEBS"
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    CA325X...LVGEBS ↗
                                </a>
                            </span>
                        </div>
                        <div className="info-spec-row">
                            <span className="info-spec-label">E2EE Relay</span>
                            <span className="mono">
                                ML-KEM-1024 + ChaCha20-Poly1305 · blinded sha256(contractId) rooms · auto-cleanup on
                                quorum
                            </span>
                        </div>
                        <div className="info-spec-row">
                            <span className="info-spec-label">Active Network</span>
                            <span className="mono">{networkLabel}</span>
                        </div>
                        {sponsorPublicKey && (
                            <div className="info-spec-row">
                                <span className="info-spec-label">Sponsor Public Key</span>
                                <span className="mono">{sponsorPublicKey}</span>
                            </div>
                        )}
                    </div>
                </section>
            </div>
        </div>
    );
}

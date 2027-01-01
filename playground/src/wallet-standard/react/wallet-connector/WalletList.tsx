import { useEffect, useState } from 'react';
import { getWallets } from '@wallet-standard/core';

import { isStellarStandardWallet, type StellarWallet } from '../../core';

function getStellarStandardWallets(): readonly StellarWallet[] {
    return getWallets().get().filter(isStellarStandardWallet) as StellarWallet[];
}

type WalletListProps = {
    onSelect: (wallet: StellarWallet) => void;
};

export function WalletList({ onSelect }: WalletListProps) {
    const [wallets, setWallets] = useState<readonly StellarWallet[]>(() => getStellarStandardWallets());

    useEffect(() => {
        const { on } = getWallets();
        const refresh = () => setWallets(getStellarStandardWallets());
        const offRegister = on('register', refresh);
        const offUnregister = on('unregister', refresh);
        refresh();
        return () => {
            offRegister();
            offUnregister();
        };
    }, []);

    if (wallets.length === 0) {
        return (
            <div className="ws-empty">
                No Stellar Wallet Standard extension detected. Install and enable the Stellar PQ Wallet extension (download links on the page), then reload.
            </div>
        );
    }

    return (
        <ul className="ws-wallet-list">
            {wallets.map((wallet, index) => (
                <li key={`${wallet.name}-${index}`}>
                    <button className="ws-wallet-option" onClick={() => onSelect(wallet)}>
                        <img className="ws-wallet-icon" src={wallet.icon} alt={wallet.name} />
                        <span>{wallet.name}</span>
                    </button>
                </li>
            ))}
        </ul>
    );
}

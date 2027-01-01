import { useMemo, useRef, useState } from 'react';
import type { Wallet, WalletAccount } from '@wallet-standard/core';

import { isStellarChain } from '../../core';
import { DropdownMenu } from './DropdownMenu';

function abbreviate(address: string): string {
    return `${address.slice(0, 4)}..${address.slice(-4)}`;
}

type ConnectedProps = {
    wallet: Wallet;
    account: WalletAccount;
    onDisconnect: () => void;
    onSelected: (account: WalletAccount) => void;
};

export function Connected({ wallet, account, onDisconnect, onSelected }: ConnectedProps) {
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);

    const stellarAccounts = useMemo(() => {
        const filtered = wallet.accounts.filter((a) => a.chains.some(isStellarChain));
        return filtered.length > 0 ? filtered : wallet.accounts;
    }, [wallet.accounts]);

    const groups = useMemo(
        () => [
            {
                options: [
                    {
                        label: 'Copy address',
                        onSelect: () => navigator.clipboard.writeText(account.address),
                    },
                ],
            },
            {
                options: stellarAccounts.map((item) => ({
                    label: `${abbreviate(item.address)}${item.address.startsWith('C') ? ' (PQ)' : ''}`,
                    onSelect: () => onSelected(item),
                    checked: item.address === account.address,
                })),
            },
            {
                options: [{ label: 'Disconnect', onSelect: onDisconnect }],
            },
        ],
        [account, stellarAccounts, onSelected, onDisconnect],
    );

    return (
        <>
            <button
                className="ws-connect-btn ws-connected-btn"
                onClick={() => setIsDropdownOpen((prev) => !prev)}
                ref={triggerRef}
                title={account.address}
            >
                <img className="ws-wallet-icon-sm" src={wallet.icon} alt={wallet.name} />
                <span>{abbreviate(account.address)}</span>
                <span className="ws-badge-pq">{account.address.startsWith('C') ? 'PQ C..' : 'G..'}</span>
            </button>

            <DropdownMenu
                isOpen={isDropdownOpen}
                onClose={() => setIsDropdownOpen(false)}
                groups={groups}
                triggerRef={triggerRef}
            />
        </>
    );
}

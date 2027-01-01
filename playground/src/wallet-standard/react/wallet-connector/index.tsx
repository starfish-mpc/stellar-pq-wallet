import { useEffect, useState } from 'react';
import {
    StandardConnect,
    StandardDisconnect,
    StandardEvents,
    type WalletAccount,
} from '@wallet-standard/core';

import { isStellarChain, type StellarWallet } from '../../core';
import { useWalletContextInternal } from '../WalletProvider';
import { Connected } from './Connected';
import { Disconnected } from './Disconnected';

function pickPreferredStellarAccount(accounts: readonly WalletAccount[]): WalletAccount | undefined {
    const stellar = accounts.filter((a) => a.chains.some(isStellarChain));
    if (stellar.length === 0) {
        return accounts[0];
    }
    return stellar.find((a) => a.address.startsWith('C')) ?? stellar[0];
}

export function WalletConnector() {
    const { account, wallet, setAccount, setWallet } = useWalletContextInternal();
    const [connecting, setConnecting] = useState(false);

    useEffect(() => {
        if (!wallet?.features[StandardEvents]) {
            return;
        }
        const off = wallet.features[StandardEvents].on('change', ({ accounts }) => {
            if (!accounts || accounts.length === 0) {
                setAccount(undefined);
                return;
            }
            const currentStillPresent = account
                ? accounts.find((a) => a.address === account.address)
                : undefined;
            setAccount(currentStillPresent ?? pickPreferredStellarAccount(accounts));
        });
        return () => off();
    }, [wallet, account, setAccount]);

    async function handleDisconnect() {
        if (wallet?.features[StandardDisconnect]) {
            await wallet.features[StandardDisconnect].disconnect();
        }
        setAccount(undefined);
        setWallet(undefined);
    }

    async function handleSelectedWallet(selectedWallet: StellarWallet) {
        setConnecting(true);
        try {
            const result = await selectedWallet.features[StandardConnect].connect();
            const chosen = pickPreferredStellarAccount(result.accounts ?? []);
            if (!chosen) {
                return;
            }
            setWallet(selectedWallet);
            setAccount(chosen);
        } catch (err) {
            console.error('[WalletConnector] Connect failed:', err);
        } finally {
            setConnecting(false);
        }
    }

    if (wallet && account) {
        return (
            <Connected
                wallet={wallet}
                account={account}
                onSelected={(next) => setAccount(next)}
                onDisconnect={handleDisconnect}
            />
        );
    }

    return <Disconnected onSelected={handleSelectedWallet} connecting={connecting} />;
}

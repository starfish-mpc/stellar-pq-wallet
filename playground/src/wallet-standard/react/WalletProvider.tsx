import React, { type Dispatch, type SetStateAction, useContext, useState } from 'react';
import type { WalletAccount } from '@wallet-standard/core';

import {
    StellarSignAuthEntry,
    StellarSignMessage,
    StellarSignTransaction,
    type StellarSignAuthEntryInput,
    type StellarSignAuthEntryMethod,
    type StellarSignMessageInput,
    type StellarSignMessageMethod,
    type StellarSignTransactionInput,
    type StellarSignTransactionMethod,
    type StellarWallet,
} from '../core';

export interface IWalletContext {
    account: WalletAccount | undefined;
    wallet: StellarWallet | undefined;
    signMessage: StellarSignMessageMethod;
    signTransaction: StellarSignTransactionMethod;
    signAuthEntry: StellarSignAuthEntryMethod;
}

type WalletContextInternalType = {
    account: WalletAccount | undefined;
    wallet: StellarWallet | undefined;
    setAccount: Dispatch<SetStateAction<WalletAccount | undefined>>;
    setWallet: Dispatch<SetStateAction<StellarWallet | undefined>>;
};

export const WalletContextInternal = React.createContext<WalletContextInternalType | undefined>(undefined);
export const WalletContext = React.createContext<IWalletContext | undefined>(undefined);

export function WalletProvider({ children }: { children: React.ReactNode }) {
    const [account, setAccount] = useState<WalletAccount | undefined>(undefined);
    const [wallet, setWallet] = useState<StellarWallet | undefined>(undefined);

    function signMessage(arg: StellarSignMessageInput) {
        if (!wallet) {
            throw new Error('No Stellar wallet connected');
        }
        return wallet.features[StellarSignMessage].signMessage(arg);
    }

    function signTransaction(arg: StellarSignTransactionInput) {
        if (!wallet) {
            throw new Error('No Stellar wallet connected');
        }
        return wallet.features[StellarSignTransaction].signTransaction(arg);
    }

    function signAuthEntry(arg: StellarSignAuthEntryInput) {
        if (!wallet) {
            throw new Error('No Stellar wallet connected');
        }
        const feature = wallet.features[StellarSignAuthEntry];
        if (!feature) {
            throw new Error(`Connected wallet '${wallet.name}' does not support stellar:signAuthEntry`);
        }
        return feature.signAuthEntry({
            ...arg,
            account: arg.account ?? account,
        });
    }

    return (
        <WalletContextInternal.Provider value={{ account, wallet, setAccount, setWallet }}>
            <WalletContext.Provider
                value={{
                    account,
                    wallet,
                    signMessage,
                    signTransaction,
                    signAuthEntry,
                }}
            >
                {children}
            </WalletContext.Provider>
        </WalletContextInternal.Provider>
    );
}

export function useWalletContext(): IWalletContext {
    const context = useContext(WalletContext);
    if (!context) {
        throw new Error('useWalletContext must be used within a WalletProvider');
    }
    return context;
}

export function useWalletContextInternal(): WalletContextInternalType {
    const context = useContext(WalletContextInternal);
    if (!context) {
        throw new Error('useWalletContextInternal must be used within a WalletProvider');
    }
    return context;
}

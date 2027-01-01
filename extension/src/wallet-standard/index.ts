import type {
    StandardConnectFeature,
    StandardDisconnectFeature,
    StandardEventsFeature,
    Wallet,
} from '@wallet-standard/core';

import { isStellarChain } from './chains';
import type { StellarSignAuthEntryFeature } from './signAuthEntry';
import type { StellarSignMessageFeature } from './signMessage';
import type { StellarSignTransactionFeature } from './signTransaction';

export * from './chains';
export * from './signAuthEntry';
export * from './signMessage';
export * from './signTransaction';

export type StellarFeatures =
    StellarSignMessageFeature &
    StellarSignTransactionFeature &
    StellarSignAuthEntryFeature;

type StandardFeatures = StandardConnectFeature & StandardDisconnectFeature & StandardEventsFeature;

export type StellarWallet = Wallet & {
    features: StandardFeatures & StellarFeatures;
};

export function isStellarStandardWallet(wallet: Wallet): boolean {
    return wallet.chains.some(isStellarChain);
}

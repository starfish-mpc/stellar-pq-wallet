import type { WalletAccount } from '@wallet-standard/base';

export const StellarSignTransaction = 'stellar:signTransaction';

export type StellarSignTransactionFeature = {
    readonly [StellarSignTransaction]: {
        readonly version: StellarSignTransactionVersion;
        readonly signTransaction: StellarSignTransactionMethod;
    };
};

export type StellarSignTransactionVersion = '1.0.0';

export type StellarSignTransactionMethod = (
    input: StellarSignTransactionInput,
) => Promise<StellarSignTransactionOutput>;

export interface StellarSignTransactionInput {
    readonly account: WalletAccount;
    readonly transaction: string | { toXDR(): string; networkPassphrase?: string };
    readonly networkPassphrase?: string;
    readonly options?: StellarSignTransactionOptions;
}

export interface StellarSignTransactionOutput {
    readonly signature: Uint8Array;
}

export type StellarSignTransactionOptions = Record<string, unknown>;

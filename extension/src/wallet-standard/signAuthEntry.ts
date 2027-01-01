import type { WalletAccount } from '@wallet-standard/base';

export const StellarSignAuthEntry = 'stellar:signAuthEntry';

export type StellarSignAuthEntryFeature = {
    readonly [StellarSignAuthEntry]: {
        readonly version: StellarSignAuthEntryVersion;
        readonly signAuthEntry: StellarSignAuthEntryMethod;
    };
};

export type StellarSignAuthEntryVersion = '1.0.0';

export type StellarSignAuthEntryMethod = (
    input: StellarSignAuthEntryInput,
) => Promise<StellarSignAuthEntryOutput>;

export type AuthEntryPreimageInput =
    | string
    | Uint8Array
    | { toXDR(format: 'base64'): string };

export interface StellarSignAuthEntryInput {
    readonly authEntry: AuthEntryPreimageInput;
    readonly account?: WalletAccount;
    readonly networkPassphrase?: string;
    readonly options?: StellarSignAuthEntryOptions;
}

export interface StellarSignAuthEntryOutput {
    readonly signature: Uint8Array;
    readonly signedAuthEntry?: string;
    readonly signatureScVal?: string;
    readonly keyType?: string;
    readonly keyId?: string;
    readonly signerAddress?: string;
}

export type StellarSignAuthEntryOptions = Record<string, unknown>;

import type { WalletAccount } from '@wallet-standard/base';

export const StellarSignMessage = 'stellar:signMessage';

export type StellarSignMessageFeature = {
    readonly [StellarSignMessage]: {
        readonly version: StellarSignMessageVersion;
        readonly signMessage: StellarSignMessageMethod;
    };
};

export type StellarSignMessageVersion = '1.0.0';

export type StellarSignMessageMethod = (
    input: StellarSignMessageInput,
) => Promise<StellarSignMessageOutput>;

export type StellarSignMessageInput = {
    readonly message: Uint8Array;
    readonly account: WalletAccount;
};

export type StellarSignMessageOutput = {
    readonly signature: Uint8Array;
    readonly signedMessage?: Uint8Array;
    readonly signatureType?: string;
};

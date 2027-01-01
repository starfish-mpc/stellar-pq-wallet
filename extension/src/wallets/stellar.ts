import { base64 } from '@scure/base';
import { hexToBytes } from '@noble/hashes/utils.js';
import type { Wallet, WalletAccount } from '@wallet-standard/core';

import type {
    StellarSignAuthEntryFeature,
    StellarSignAuthEntryInput,
    StellarSignAuthEntryOutput,
    StellarSignMessageFeature,
    StellarSignMessageInput,
    StellarSignMessageOutput,
    StellarSignTransactionFeature,
    StellarSignTransactionInput,
    StellarSignTransactionOutput,
} from '../wallet-standard/index.js';

import type { SendRequest } from '../messaging.js';
import type { Account } from './types.js';

export type StellarWalletFeatures =
    StellarSignMessageFeature &
    StellarSignTransactionFeature &
    StellarSignAuthEntryFeature;

export class StellarWalletAccount implements WalletAccount {
    readonly #address: string;
    readonly #publicKey: Uint8Array;
    readonly #label?: string;
    readonly #keyId?: string;

    get address() {
        return this.#address;
    }

    get publicKey() {
        return this.#publicKey.slice();
    }

    get label() {
        return this.#label;
    }

    get keyId() {
        return this.#keyId;
    }

    get chains() {
        return ['stellar:testnet', 'stellar:pubnet', 'stellar:futurenet'] as const;
    }

    get features() {
        return [
            'stellar:signAuthEntry',
            'stellar:signMessage',
            'stellar:signTransaction',
        ] as const;
    }

    constructor(x: Account) {
        if (new.target === StellarWalletAccount) {
            Object.freeze(this);
        }

        this.#address = x.address;
        this.#publicKey = hexToBytes(x.publicKey);
        this.#label = x.name;
        this.#keyId = x.keyId;
    }
}

export class StellarWallet {
    #wallet: Wallet;
    #sendRequest: SendRequest;

    get features(): StellarWalletFeatures {
        return {
            'stellar:signMessage': {
                version: '1.0.0',
                signMessage: this.#signMessage,
            },
            'stellar:signTransaction': {
                version: '1.0.0',
                signTransaction: this.#signTransaction,
            },
            'stellar:signAuthEntry': {
                version: '1.0.0',
                signAuthEntry: this.#signAuthEntry,
            },
        };
    }

    constructor(wallet: Wallet, sendRequest: SendRequest) {
        this.#wallet = wallet;
        this.#sendRequest = sendRequest;
    }

    #resolveAccount(requested?: WalletAccount): StellarWalletAccount {
        const candidate =
            requested ??
            this.#wallet.accounts.find((a) => a instanceof StellarWalletAccount);
        if (!candidate || !this.#wallet.accounts.includes(candidate)) {
            throw new Error('No connected Stellar PQ account available');
        }
        return candidate as StellarWalletAccount;
    }

    #signMessage = async (x: StellarSignMessageInput): Promise<StellarSignMessageOutput> => {
        const account = this.#resolveAccount(x.account);
        const result = await this.#sendRequest<{ signature: string; keyType?: string }>({
            hostname: window.location.hostname,
            origin: window.location.origin,
            title: document.title,
            method: 'signMessage',
            params: {
                address: account.address,
                message: base64.encode(x.message),
            },
        });

        return {
            signedMessage: x.message,
            signature: hexToBytes(result.signature),
            signatureType: result.keyType || 'ml-dsa',
        };
    };

    #signTransaction = async (_x: StellarSignTransactionInput): Promise<StellarSignTransactionOutput> => {
        throw new Error(
            'PQ smart accounts (C...) authorize Soroban transactions via stellar:signAuthEntry rather than classic signTransaction',
        );
    };

    #signAuthEntry = async (x: StellarSignAuthEntryInput): Promise<StellarSignAuthEntryOutput> => {
        const account = this.#resolveAccount(x.account);
        const rawEntry: any = x.authEntry ?? (x as any).entryXdr;
        let authEntry: string;
        if (rawEntry instanceof Uint8Array) {
            authEntry = base64.encode(rawEntry);
        } else if (typeof rawEntry === 'string' && rawEntry.trim()) {
            authEntry = rawEntry.trim();
        } else if (rawEntry && typeof rawEntry.toXDR === 'function') {
            authEntry = rawEntry.toXDR('base64');
        } else {
            throw new Error('Missing authEntry XDR');
        }

        const result = await this.#sendRequest<{
            signature: string;
            signatureScVal?: string;
            keyType?: string;
            keyId?: string;
            signerAddress?: string;
        }>({
            hostname: window.location.hostname,
            origin: window.location.origin,
            title: document.title,
            method: 'signAuthEntry',
            params: {
                address: account.address,
                authEntry,
                networkPassphrase: x.networkPassphrase || '',
            },
        });

        const signature = hexToBytes(result.signature);
        return {
            signedAuthEntry: base64.encode(signature),
            signature,
            signerAddress: result.signerAddress || account.address,
            ...(result.signatureScVal ? { signatureScVal: result.signatureScVal } : {}),
            ...(result.keyType ? { keyType: result.keyType } : {}),
            ...(result.keyId ? { keyId: result.keyId } : {}),
        };
    };
}

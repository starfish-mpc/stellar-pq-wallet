import { describe, expect, test } from 'bun:test';
import StellarSdkDefault, * as StellarSdkNs from '@stellar/stellar-sdk';
import {
    DEFAULT_ALLOWED_WASM_HASHES,
    V1_ALLOWED_WASM_HASH,
    V2_ALLOWED_WASM_HASH,
    parseAllowedWasmHashes,
    validateSponsoredTransaction,
} from './sponsor.js';

const sdk = ((StellarSdkDefault as any)?.Keypair ? StellarSdkDefault : StellarSdkNs) as typeof StellarSdkNs;
const { Account, Address, BASE_FEE, Keypair, Networks, Operation, StrKey, TransactionBuilder, xdr } = sdk;

const UNKNOWN_WASM_HASH = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function buildCreateTx(deployerPublicKey: string, wasmHashHex: string, fee: string = BASE_FEE): string {
    const op = Operation.createCustomContract({
        address: new Address(deployerPublicKey),
        wasmHash: Buffer.from(wasmHashHex, 'hex'),
        salt: Buffer.alloc(32, 0x07),
        constructorArgs: [xdr.ScVal.scvVec([]), xdr.ScVal.scvU32(1)],
    });
    return new TransactionBuilder(new Account(deployerPublicKey, '100'), {
        fee,
        networkPassphrase: Networks.TESTNET,
    })
        .addOperation(op)
        .setTimeout(60)
        .build()
        .toXDR();
}

function buildInvokeTx(deployerPublicKey: string, contractId: string): string {
    const authEntry = new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
            new xdr.SorobanAddressCredentials({
                address: new Address(contractId).toScAddress(),
                nonce: new xdr.Int64(1),
                signatureExpirationLedger: 123456,
                signature: xdr.ScVal.scvVoid(),
            }),
        ),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
            function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
                new xdr.InvokeContractArgs({
                    contractAddress: new Address(contractId).toScAddress(),
                    functionName: 'upgrade',
                    args: [xdr.ScVal.scvBytes(Buffer.from(V2_ALLOWED_WASM_HASH, 'hex'))],
                }),
            ),
            subInvocations: [],
        }),
    });

    const op = Operation.invokeContractFunction({
        contract: contractId,
        function: 'upgrade',
        args: [xdr.ScVal.scvBytes(Buffer.from(V2_ALLOWED_WASM_HASH, 'hex'))],
        auth: [authEntry],
    });
    return new TransactionBuilder(new Account(deployerPublicKey, '100'), {
        fee: BASE_FEE,
        networkPassphrase: Networks.TESTNET,
    })
        .addOperation(op)
        .setTimeout(60)
        .build()
        .toXDR();
}

describe('parseAllowedWasmHashes', () => {
    test('defaults to [v2, v1] when omitted or empty', () => {
        expect(parseAllowedWasmHashes(undefined)).toEqual([V2_ALLOWED_WASM_HASH, V1_ALLOWED_WASM_HASH]);
        expect(parseAllowedWasmHashes('')).toEqual([...DEFAULT_ALLOWED_WASM_HASHES]);
    });

    test('parses comma-separated strings, lowercases, and dedupes', () => {
        expect(
            parseAllowedWasmHashes(` ${V2_ALLOWED_WASM_HASH.toUpperCase()} , ${V1_ALLOWED_WASM_HASH}, ${V2_ALLOWED_WASM_HASH} `),
        ).toEqual([V2_ALLOWED_WASM_HASH, V1_ALLOWED_WASM_HASH]);
    });
});

describe('validateSponsoredTransaction allowlist', () => {
    const sponsor = Keypair.random().publicKey();
    const smartAccount = StrKey.encodeContract(Buffer.alloc(32, 0x42));

    test('accepts create_pq_account for both v2 and v1 hashes, rejects unknown', async () => {
        for (const hash of [V2_ALLOWED_WASM_HASH, V1_ALLOWED_WASM_HASH]) {
            const res = await validateSponsoredTransaction(buildCreateTx(sponsor, hash), {
                networkPassphrase: Networks.TESTNET,
                feePayerPublicKey: sponsor,
                allowedWasmHashes: [...DEFAULT_ALLOWED_WASM_HASHES],
                maxFeeStroops: 30_000_000,
                resolveContractWasmHash: async () => null,
            });
            expect(res.kind).toBe('create_pq_account');
        }

        await expect(
            validateSponsoredTransaction(buildCreateTx(sponsor, UNKNOWN_WASM_HASH), {
                networkPassphrase: Networks.TESTNET,
                feePayerPublicKey: sponsor,
                allowedWasmHashes: [...DEFAULT_ALLOWED_WASM_HASHES],
                maxFeeStroops: 30_000_000,
                resolveContractWasmHash: async () => null,
            }),
        ).rejects.toThrow(/not approved for sponsorship/);
    });

    test('accepts invoke_pq_account for both v1 and v2 smart accounts, rejects unknown', async () => {
        const txXdr = buildInvokeTx(sponsor, smartAccount);

        for (const deployedHash of [V1_ALLOWED_WASM_HASH, V2_ALLOWED_WASM_HASH]) {
            const res = await validateSponsoredTransaction(txXdr, {
                networkPassphrase: Networks.TESTNET,
                feePayerPublicKey: sponsor,
                allowedWasmHashes: [...DEFAULT_ALLOWED_WASM_HASHES],
                maxFeeStroops: 30_000_000,
                resolveContractWasmHash: async () => deployedHash,
            });
            expect(res.kind).toBe('invoke_pq_account');
            expect(res.authContracts).toEqual([smartAccount]);
        }

        await expect(
            validateSponsoredTransaction(txXdr, {
                networkPassphrase: Networks.TESTNET,
                feePayerPublicKey: sponsor,
                allowedWasmHashes: [...DEFAULT_ALLOWED_WASM_HASHES],
                maxFeeStroops: 30_000_000,
                resolveContractWasmHash: async () => UNKNOWN_WASM_HASH,
            }),
        ).rejects.toThrow(/not an approved PqAccountContract WASM/);
    });

    test('treats maxFeeStroops=0 as unlimited while enforcing positive caps', async () => {
        const hugeFeeTx = buildCreateTx(sponsor, V2_ALLOWED_WASM_HASH, '1000000000');

        const ok = await validateSponsoredTransaction(hugeFeeTx, {
            networkPassphrase: Networks.TESTNET,
            feePayerPublicKey: sponsor,
            allowedWasmHashes: [...DEFAULT_ALLOWED_WASM_HASHES],
            maxFeeStroops: 0,
            resolveContractWasmHash: async () => null,
        });
        expect(ok.kind).toBe('create_pq_account');

        await expect(
            validateSponsoredTransaction(hugeFeeTx, {
                networkPassphrase: Networks.TESTNET,
                feePayerPublicKey: sponsor,
                allowedWasmHashes: [...DEFAULT_ALLOWED_WASM_HASHES],
                maxFeeStroops: 30_000_000,
                resolveContractWasmHash: async () => null,
            }),
        ).rejects.toThrow(/exceeds sponsor limit/);
    });
});

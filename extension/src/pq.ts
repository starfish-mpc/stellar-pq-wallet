import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';
import { base64 } from '@scure/base';
import StellarSdkDefault, * as StellarSdkNs from '@stellar/stellar-sdk/minimal';
import type { Keypair as KeypairType, xdr as XdrTypes } from '@stellar/stellar-sdk/minimal';

const sdk = ((StellarSdkDefault as any)?.rpc ? StellarSdkDefault : StellarSdkNs) as typeof StellarSdkNs;
const {
    Account,
    Address,
    Asset,
    BASE_FEE,
    Keypair,
    Networks,
    Operation,
    StrKey,
    TransactionBuilder,
    nativeToScVal,
    rpc,
    scValToNative,
    xdr,
} = sdk;

export type StellarNetworkId = 'testnet' | 'public';

export type StellarNetworkConfig = {
    id: StellarNetworkId;
    label: string;
    rpcUrl: string;
    networkPassphrase: string;
    xlmSacId: string;
    explorerBase: string;
    knownContracts: Record<string, string>;
};

export const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_MAINNET_RPC_URL = 'https://mainnet.sorobanrpc.com';
export const DEFAULT_WASM_HASH = '3b84d999ae41f11b15fbd8b1afc4d843fd4281598bae8943d69e57caf3ebb920';
export const NETWORK_PASSPHRASE = Networks.TESTNET;
export const XLM_SAC_ID = Asset.native().contractId(Networks.TESTNET);
export const MAINNET_XLM_SAC_ID = Asset.native().contractId(Networks.PUBLIC);

export const NETWORK_CONFIGS: Record<StellarNetworkId, StellarNetworkConfig> = {
    testnet: {
        id: 'testnet',
        label: 'Testnet',
        rpcUrl: DEFAULT_RPC_URL,
        networkPassphrase: Networks.TESTNET,
        xlmSacId: XLM_SAC_ID,
        explorerBase: 'https://stellar.expert/explorer/testnet',
        knownContracts: {
            [XLM_SAC_ID]: 'Native XLM (SAC)',
            CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU: 'Testnet USDC',
            CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD: 'Soroswap Router',
            CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF: 'Blend Pool (TestnetV2)',
        },
    },
    public: {
        id: 'public',
        label: 'Mainnet',
        rpcUrl: DEFAULT_MAINNET_RPC_URL,
        networkPassphrase: Networks.PUBLIC,
        xlmSacId: MAINNET_XLM_SAC_ID,
        explorerBase: 'https://stellar.expert/explorer/public',
        knownContracts: {
            [MAINNET_XLM_SAC_ID]: 'Native XLM (SAC)',
            CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75: 'USDC (SAC)',
            CAG5LRYQ5JVEUI5TEID72EYOVX44TTUJT5BQR2J6J77FH65PCCFAJDDH: 'Soroswap Router',
            CA4HEQTL2WPEUYKYKCDOHCDNIV4QHNJ7EL4J4NQ6VADP7SYHVRYZ7AW2: 'Soroswap Factory',
            CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD: 'Blend Fixed V2 Pool',
        },
    },
};

export const KNOWN_CONTRACTS: Record<string, string> = {
    ...NETWORK_CONFIGS.testnet.knownContracts,
    ...NETWORK_CONFIGS.public.knownContracts,
};

export function normalizeStellarNetworkId(network?: string): StellarNetworkId {
    const lower = (network || '').trim().toLowerCase();
    if (
        lower === 'public' ||
        lower === 'mainnet' ||
        lower === 'pubnet' ||
        lower === 'stellar:public' ||
        lower === 'stellar:pubnet' ||
        lower === Networks.PUBLIC.toLowerCase()
    ) {
        return 'public';
    }
    return 'testnet';
}

export function getNetworkConfig(network?: string): StellarNetworkConfig {
    return NETWORK_CONFIGS[normalizeStellarNetworkId(network)];
}

export type PqKeyType = 'ml-dsa-44' | 'ml-dsa-65' | 'ml-dsa-87';

export const PQ_KEY_SPECS: Record<
    PqKeyType,
    {
        variant: 'MlDsa44' | 'MlDsa65' | 'MlDsa87';
        publicKey: number;
        signature: number;
        alg: typeof ml_dsa44;
        label: string;
    }
> = {
    'ml-dsa-44': {
        variant: 'MlDsa44',
        publicKey: 1312,
        signature: 2420,
        alg: ml_dsa44,
        label: 'ML-DSA-44 (NIST L2)',
    },
    'ml-dsa-65': {
        variant: 'MlDsa65',
        publicKey: 1952,
        signature: 3309,
        alg: ml_dsa65,
        label: 'ML-DSA-65 (NIST L3)',
    },
    'ml-dsa-87': {
        variant: 'MlDsa87',
        publicKey: 2592,
        signature: 4627,
        alg: ml_dsa87,
        label: 'ML-DSA-87 (NIST L5)',
    },
};

export type StoredPqAccount = {
    id: string;
    name: string;
    keyType: PqKeyType;
    seedHex: string;
    publicKeyHex: string;
    keyIdHex: string;
    network?: StellarNetworkId;
    contractId?: string;
    deployTxHash?: string;
    threshold?: number;
    signerCount?: number;
    lastRotateTxHash?: string;
    rotatedAt?: number;
    deployed: boolean;
    createdAt: number;
};

export type SponsorInfoResponse = {
    configured: boolean;
    network: StellarNetworkId;
    networkPassphrase: string;
    rpcUrl: string;
    publicKey?: string;
    allowedWasmHash: string;
    maxFeeStroops: number;
    dailyLimit?: number;
    dailyUsed?: number;
};

export type PublicPqAccount = Omit<StoredPqAccount, 'seedHex'>;

export type DecodedAuthEntrySummary = {
    contractId?: string;
    contractLabel?: string;
    functionName?: string;
    subInvocationsCount: number;
    signatureExpirationLedger: number;
    nonce: string;
    networkIdHex: string;
    digestHex: string;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SEP53_PREFIX = encoder.encode('Stellar Signed Message:\n');
const READ_CALLER = Keypair.random().publicKey();

export const ML_KEM_1024_EK_BYTES = 1568;
export const ML_KEM_1024_CT_BYTES = 1568;
export const WRAPPED_PROPOSAL_KEY_BYTES = 60;

const KEM_SEED_D_DOMAIN = encoder.encode('starfish-pq-wallet-mlkem1024-d-v1');
const KEM_SEED_Z_DOMAIN = encoder.encode('starfish-pq-wallet-mlkem1024-z-v1');
const KEM_BIND_DOMAIN = encoder.encode('starfish-pq-kem-bind-v1');
const KEM_WRAP_DOMAIN = encoder.encode('starfish-pq-wrap-v1');
const HEX_64_RE = /^[0-9a-f]{64}$/;
const PROPOSAL_ID_RE = /^[0-9a-f]{8,64}$/;

export function toPublicAccount(account: StoredPqAccount): PublicPqAccount {
    const { seedHex: _seedHex, ...pub } = account;
    return pub;
}

export function resolveStellarNetworkPassphrase(network?: string): string | undefined {
    const trimmed = (network || '').trim();
    if (!trimmed) {
        return undefined;
    }
    const lower = trimmed.toLowerCase();
    if (lower === 'testnet' || lower === 'stellar:testnet') {
        return Networks.TESTNET;
    }
    if (lower === 'futurenet' || lower === 'stellar:futurenet') {
        return Networks.FUTURENET;
    }
    if (lower === 'standalone' || lower === 'stellar:standalone') {
        return Networks.STANDALONE;
    }
    if (lower === 'public' || lower === 'mainnet' || lower === 'stellar:pubnet' || lower === 'stellar:public') {
        return Networks.PUBLIC;
    }
    return trimmed;
}

function getSpec(keyType: PqKeyType) {
    const spec = PQ_KEY_SPECS[keyType];
    if (!spec) {
        throw new Error(`Unsupported PQ key type '${String(keyType)}'`);
    }
    return spec;
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
        if (a[i] !== b[i]) {
            return a[i] - b[i];
        }
    }
    return a.length - b.length;
}

export function encodePqSignerKey(keyType: PqKeyType, publicKeyBytes: Uint8Array): XdrTypes.ScVal {
    const spec = getSpec(keyType);
    if (publicKeyBytes.length !== spec.publicKey) {
        throw new Error(`${keyType} public key must be ${spec.publicKey} bytes (got ${publicKeyBytes.length})`);
    }
    return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol(spec.variant),
        xdr.ScVal.scvBytes(Buffer.from(publicKeyBytes)),
    ]);
}

export function computePqKeyId(keyType: PqKeyType, publicKeyBytes: Uint8Array): Uint8Array {
    const encoded = encodePqSignerKey(keyType, publicKeyBytes).toXDR();
    return sha256(Uint8Array.from(encoded));
}

const KEY_TYPE_BY_VARIANT: Record<string, PqKeyType> = {
    MlDsa44: 'ml-dsa-44',
    MlDsa65: 'ml-dsa-65',
    MlDsa87: 'ml-dsa-87',
};

export function formatSignerSpec(keyType: PqKeyType, publicKeyHex: string): string {
    return `${keyType}:${publicKeyHex.trim().toLowerCase()}`;
}

export function parseSignerSpec(raw: string): {
    keyType: PqKeyType;
    publicKey: Uint8Array;
    publicKeyHex: string;
    keyIdHex: string;
} {
    const trimmed = raw.trim();
    const sep = trimmed.indexOf(':');
    if (sep <= 0) {
        throw new Error(`Signer spec must be '<keyType>:<hex>', e.g. ml-dsa-44:<hex>`);
    }
    const keyType = trimmed.slice(0, sep).trim().toLowerCase() as PqKeyType;
    const spec = getSpec(keyType);
    const hex = trimmed.slice(sep + 1).replace(/\s+/g, '').replace(/^0x/i, '');
    if (hex.length !== spec.publicKey * 2 || !/^[0-9a-fA-F]+$/.test(hex)) {
        throw new Error(
            `${keyType} signer public key must be ${spec.publicKey} bytes (${spec.publicKey * 2} hex chars)`,
        );
    }
    const publicKey = hexToBytes(hex);
    const keyIdHex = bytesToHex(computePqKeyId(keyType, publicKey));
    return {
        keyType,
        publicKey,
        publicKeyHex: hex.toLowerCase(),
        keyIdHex,
    };
}

export function decodePqSignersMap(
    scVal: XdrTypes.ScVal,
): Array<{ keyIdHex: string; keyType: PqKeyType; publicKeyBytes: number; publicKeyHex: string }> {
    if (scVal.switch().name !== 'scvMap') {
        throw new Error(`Expected scvMap for signers() (got ${scVal.switch().name})`);
    }
    const entries = scVal.map() ?? [];
    return entries.map((mapEntry) => {
        const keyVal = mapEntry.key();
        if (keyVal.switch().name !== 'scvBytes') {
            throw new Error(`Expected scvBytes key_id (got ${keyVal.switch().name})`);
        }
        const keyId = Uint8Array.from(keyVal.bytes());
        if (keyId.length !== 32) {
            throw new Error(`Decoded key_id must be 32 bytes (got ${keyId.length})`);
        }
        const signerVal = mapEntry.val();
        if (signerVal.switch().name !== 'scvVec') {
            throw new Error(`Expected scvVec SignerKey (got ${signerVal.switch().name})`);
        }
        const vecItems = signerVal.vec() ?? [];
        if (vecItems.length !== 2 || vecItems[0].switch().name !== 'scvSymbol' || vecItems[1].switch().name !== 'scvBytes') {
            throw new Error('Malformed SignerKey variant encoding');
        }
        const rawSym = vecItems[0].sym();
        const variant = typeof rawSym === 'string' ? rawSym : decoder.decode(Uint8Array.from(rawSym));
        const keyType = KEY_TYPE_BY_VARIANT[variant];
        if (!keyType) {
            throw new Error(`Unknown SignerKey variant '${variant}'`);
        }
        const pub = Uint8Array.from(vecItems[1].bytes());
        return {
            keyIdHex: bytesToHex(keyId),
            keyType,
            publicKeyBytes: pub.length,
            publicKeyHex: bytesToHex(pub),
        };
    });
}

export function encodePqSignatureEntries(
    entries: Array<{ keyType: PqKeyType; keyId: Uint8Array; signature: Uint8Array }>,
): XdrTypes.ScVal {
    if (entries.length === 0) {
        throw new Error('At least one signature entry is required');
    }

    const sorted = entries
        .map((entry) => {
            const spec = getSpec(entry.keyType);
            if (entry.keyId.length !== 32) {
                throw new Error(`keyId must be 32 bytes (got ${entry.keyId.length})`);
            }
            if (entry.signature.length !== spec.signature) {
                throw new Error(
                    `${entry.keyType} signature must be ${spec.signature} bytes (got ${entry.signature.length})`,
                );
            }
            return {
                keyId: entry.keyId,
                keyIdHex: bytesToHex(entry.keyId),
                sigVal: xdr.ScVal.scvVec([
                    xdr.ScVal.scvSymbol(spec.variant),
                    xdr.ScVal.scvBytes(Buffer.from(entry.signature)),
                ]),
            };
        })
        .sort((a, b) => compareBytes(a.keyId, b.keyId));

    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].keyIdHex === sorted[i - 1].keyIdHex) {
            throw new Error(`Duplicate signature key_id ${sorted[i].keyIdHex}`);
        }
    }

    return xdr.ScVal.scvVec(
        sorted.map((item) =>
            xdr.ScVal.scvMap([
                new xdr.ScMapEntry({
                    key: xdr.ScVal.scvSymbol('key_id'),
                    val: xdr.ScVal.scvBytes(Buffer.from(item.keyId)),
                }),
                new xdr.ScMapEntry({
                    key: xdr.ScVal.scvSymbol('signature'),
                    val: item.sigVal,
                }),
            ]),
        ),
    );
}

export function generatePqKey(keyType: PqKeyType, name?: string): StoredPqAccount {
    const spec = getSpec(keyType);
    const seed = crypto.getRandomValues(new Uint8Array(32));
    const { publicKey } = spec.alg.keygen(seed);
    const keyId = computePqKeyId(keyType, publicKey);
    const idBytes = crypto.getRandomValues(new Uint8Array(8));
    const id = bytesToHex(idBytes);

    return {
        id,
        name: name?.trim() || `${spec.variant} #${id.slice(0, 4)}`,
        keyType,
        seedHex: bytesToHex(seed),
        publicKeyHex: bytesToHex(publicKey),
        keyIdHex: bytesToHex(keyId),
        deployed: false,
        createdAt: Date.now(),
    };
}

export function deriveDeterministicContractId(
    deployerAddress: string,
    salt32: Uint8Array,
    networkPassphrase: string = NETWORK_PASSPHRASE,
): string {
    if (salt32.length !== 32) {
        throw new Error(`Salt must be 32 bytes (got ${salt32.length})`);
    }
    const passphrase = resolveStellarNetworkPassphrase(networkPassphrase) || NETWORK_PASSPHRASE;
    const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
        new xdr.HashIdPreimageContractId({
            networkId: Buffer.from(sha256(encoder.encode(passphrase))),
            contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
                new xdr.ContractIdPreimageFromAddress({
                    address: new Address(deployerAddress).toScAddress(),
                    salt: Buffer.from(salt32),
                }),
            ),
        }),
    );
    return StrKey.encodeContract(Buffer.from(sha256(Uint8Array.from(preimage.toXDR()))));
}

export function buildDeployPqAccountOp(params: {
    deployer: string;
    wasmHashHex: string;
    salt32: Uint8Array;
    signers: Array<{ keyType: PqKeyType; publicKey: Uint8Array }>;
    threshold?: number;
}): XdrTypes.Operation {
    const wasmHashBytes = hexToBytes(params.wasmHashHex.trim());
    if (wasmHashBytes.length !== 32) {
        throw new Error(`WASM hash must be 32 bytes (got ${wasmHashBytes.length})`);
    }
    if (params.salt32.length !== 32) {
        throw new Error(`Salt must be 32 bytes (got ${params.salt32.length})`);
    }
    const threshold = params.threshold ?? 1;
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > params.signers.length) {
        throw new Error(`Invalid threshold ${threshold} for ${params.signers.length} signer(s)`);
    }

    const encodedSigners = params.signers.map((s) => encodePqSignerKey(s.keyType, s.publicKey));
    const constructorArgs: [XdrTypes.ScVal, XdrTypes.ScVal] = [
        xdr.ScVal.scvVec(encodedSigners),
        xdr.ScVal.scvU32(threshold),
    ];

    return Operation.createCustomContract({
        address: new Address(params.deployer),
        wasmHash: Buffer.from(wasmHashBytes),
        salt: Buffer.from(params.salt32),
        constructorArgs,
    });
}

function countSubInvocations(inv: XdrTypes.SorobanAuthorizedInvocation): number {
    const children = inv.subInvocations() || [];
    let count = children.length;
    for (const child of children) {
        count += countSubInvocations(child);
    }
    return count;
}

export function inspectAuthEntryPreimage(preimageBase64: string): DecodedAuthEntrySummary {
    const rawBytes = base64.decode(preimageBase64.trim());
    const preimage = xdr.HashIdPreimage.fromXDR(Buffer.from(rawBytes));
    if (preimage.switch().name !== 'envelopeTypeSorobanAuthorization') {
        throw new Error(`Expected envelopeTypeSorobanAuthorization (got ${preimage.switch().name})`);
    }

    const auth = preimage.sorobanAuthorization();
    const root = auth.invocation();
    const fn = root.function();

    let contractId: string | undefined;
    let contractLabel: string | undefined;
    let functionName: string | undefined;

    if (fn.switch().name === 'sorobanAuthorizedFunctionTypeContractFn') {
        const contractFn = fn.contractFn();
        contractId = Address.fromScAddress(contractFn.contractAddress()).toString();
        contractLabel = KNOWN_CONTRACTS[contractId];
        const rawSym = contractFn.functionName();
        functionName = typeof rawSym === 'string' ? rawSym : decoder.decode(Uint8Array.from(rawSym));
    } else if (fn.switch().name === 'sorobanAuthorizedFunctionTypeCreateContractHostFn') {
        functionName = 'create_contract';
    } else if (fn.switch().name === 'sorobanAuthorizedFunctionTypeCreateContractV2HostFn') {
        functionName = 'create_contract_v2';
    }

    return {
        contractId,
        contractLabel,
        functionName,
        subInvocationsCount: countSubInvocations(root),
        signatureExpirationLedger: Number(auth.signatureExpirationLedger()),
        nonce: auth.nonce().toString(),
        networkIdHex: bytesToHex(Uint8Array.from(auth.networkId())),
        digestHex: bytesToHex(sha256(rawBytes)),
    };
}

export function signAuthEntryWithAccount(
    account: StoredPqAccount,
    preimageBase64: string,
    networkPassphrase?: string,
): {
    signature: string;
    signatureScVal: string;
    keyType: PqKeyType;
    keyId: string;
    signerAddress: string;
} {
    const rawBytes = base64.decode(preimageBase64.trim());
    const preimage = xdr.HashIdPreimage.fromXDR(Buffer.from(rawBytes));
    if (preimage.switch().name !== 'envelopeTypeSorobanAuthorization') {
        throw new Error(`Expected envelopeTypeSorobanAuthorization (got ${preimage.switch().name})`);
    }

    const resolvedPassphrase = resolveStellarNetworkPassphrase(networkPassphrase);
    if (resolvedPassphrase) {
        const expectedNetworkId = sha256(encoder.encode(resolvedPassphrase));
        const actualNetworkId = Uint8Array.from(preimage.sorobanAuthorization().networkId());
        if (bytesToHex(expectedNetworkId) !== bytesToHex(actualNetworkId)) {
            throw new Error('signAuthEntry networkId does not match requested networkPassphrase');
        }
    }

    const digest = sha256(rawBytes);
    const spec = getSpec(account.keyType);
    const { secretKey, publicKey } = spec.alg.keygen(hexToBytes(account.seedHex));
    const signature = spec.alg.sign(digest, secretKey);

    if (!spec.alg.verify(signature, digest, publicKey)) {
        throw new Error('Generated ML-DSA signature failed self-verification');
    }

    const signatureScVal = encodePqSignatureEntries([
        {
            keyType: account.keyType,
            keyId: hexToBytes(account.keyIdHex),
            signature,
        },
    ]).toXDR('base64');

    return {
        signature: bytesToHex(signature),
        signatureScVal,
        keyType: account.keyType,
        keyId: account.keyIdHex,
        signerAddress: account.contractId || '',
    };
}

export function signMessageWithAccount(
    account: StoredPqAccount,
    messageBase64: string,
): {
    signature: string;
    keyType: PqKeyType;
    keyId: string;
} {
    const messageBytes = base64.decode(messageBase64.trim());
    const digest = sha256(concatBytes(SEP53_PREFIX, messageBytes));
    const spec = getSpec(account.keyType);
    const { secretKey, publicKey } = spec.alg.keygen(hexToBytes(account.seedHex));
    const signature = spec.alg.sign(digest, secretKey);

    if (!spec.alg.verify(signature, digest, publicKey)) {
        throw new Error('Generated ML-DSA signature failed self-verification');
    }

    return {
        signature: bytesToHex(signature),
        keyType: account.keyType,
        keyId: account.keyIdHex,
    };
}

export function deriveAccountKemKeypair(account: StoredPqAccount): {
    ek: Uint8Array;
    dk: Uint8Array;
} {
    const seed = hexToBytes(account.seedHex);
    if (seed.length !== 32) {
        throw new Error(`Invalid account seed length: expected 32 bytes (got ${seed.length})`);
    }
    const d = sha256(concatBytes(KEM_SEED_D_DOMAIN, seed));
    const z = sha256(concatBytes(KEM_SEED_Z_DOMAIN, seed));
    const { publicKey, secretKey } = ml_kem1024.keygen(concatBytes(d, z));
    return { ek: publicKey, dk: secretKey };
}

export function buildKemBindingDigest(contractId: string, kemEk: Uint8Array): Uint8Array {
    if (kemEk.length !== ML_KEM_1024_EK_BYTES) {
        throw new Error(
            `ML-KEM-1024 encapsulation key must be ${ML_KEM_1024_EK_BYTES} bytes (got ${kemEk.length})`,
        );
    }
    return sha256(concatBytes(KEM_BIND_DOMAIN, encoder.encode(contractId.trim()), kemEk));
}

export function createSignedKemBinding(account: StoredPqAccount): {
    keyId: string;
    keyType: PqKeyType;
    kemEkBase64: string;
    bindingSignatureBase64: string;
    label: string;
} {
    const contractId = account.contractId?.trim();
    if (!contractId) {
        throw new Error('Cannot create KEM key binding before linking a contract address');
    }
    const { ek } = deriveAccountKemKeypair(account);
    const digest = buildKemBindingDigest(contractId, ek);
    const spec = getSpec(account.keyType);
    const { secretKey, publicKey } = spec.alg.keygen(hexToBytes(account.seedHex));
    const signature = spec.alg.sign(digest, secretKey);

    if (!spec.alg.verify(signature, digest, publicKey)) {
        throw new Error('Generated ML-DSA KEM binding signature failed self-verification');
    }

    return {
        keyId: account.keyIdHex,
        keyType: account.keyType,
        kemEkBase64: base64.encode(ek),
        bindingSignatureBase64: base64.encode(signature),
        label: account.name,
    };
}

export function unwrapProposalKeyWithAccount(
    account: StoredPqAccount,
    params: {
        kemCtBase64: string;
        wrappedKeyBase64: string;
        roomId: string;
        proposalId: string;
    },
): {
    proposalKeyBase64: string;
    keyId: string;
} {
    const roomId = String(params.roomId || '').trim().toLowerCase();
    const proposalId = String(params.proposalId || '').trim().toLowerCase();
    if (!HEX_64_RE.test(roomId)) {
        throw new Error('Invalid E2EE roomId (expected 64 lowercase hex chars)');
    }
    if (!PROPOSAL_ID_RE.test(proposalId)) {
        throw new Error('Invalid E2EE proposalId');
    }

    const kemCt = base64.decode(String(params.kemCtBase64 || '').trim());
    if (kemCt.length !== ML_KEM_1024_CT_BYTES) {
        throw new Error(
            `ML-KEM-1024 ciphertext must be ${ML_KEM_1024_CT_BYTES} bytes (got ${kemCt.length})`,
        );
    }

    const wrappedWithNonce = base64.decode(String(params.wrappedKeyBase64 || '').trim());
    if (wrappedWithNonce.length !== WRAPPED_PROPOSAL_KEY_BYTES) {
        throw new Error(
            `Wrapped proposal key must be ${WRAPPED_PROPOSAL_KEY_BYTES} bytes (got ${wrappedWithNonce.length})`,
        );
    }

    const { dk } = deriveAccountKemKeypair(account);
    const kemSs = ml_kem1024.decapsulate(kemCt, dk);
    const wrapKey = sha256(concatBytes(KEM_WRAP_DOMAIN, kemSs));
    const wrapAad = encoder.encode(`wrap:${roomId}:${proposalId}:${account.keyIdHex}`);
    const nonce = wrappedWithNonce.slice(0, 12);
    const ciphertext = wrappedWithNonce.slice(12);
    const proposalKey = chacha20poly1305(wrapKey, nonce, wrapAad).decrypt(ciphertext);

    if (proposalKey.length !== 32) {
        throw new Error(`Decrypted proposal key must be 32 bytes (got ${proposalKey.length})`);
    }

    return {
        proposalKeyBase64: base64.encode(proposalKey),
        keyId: account.keyIdHex,
    };
}

export function createRpcServer(rpcUrl: string = DEFAULT_RPC_URL) {
    return new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
}

export async function fetchSponsorInfo(
    sponsorUrl: string,
    network: StellarNetworkId,
): Promise<SponsorInfoResponse> {
    const clean = sponsorUrl.trim().replace(/\/+$/, '');
    if (!clean) {
        throw new Error('Sponsor URL is not configured');
    }
    const res = await fetch(`${clean}/api/sponsor/info?network=${encodeURIComponent(network)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data?.error || `Sponsor info HTTP ${res.status}`);
    }
    return data as SponsorInfoResponse;
}

export async function submitViaSponsor(
    sponsorUrl: string,
    network: StellarNetworkId,
    txXdr: string,
): Promise<{ txHash: string; ledger: number; feeStroops: string; explorerUrl?: string }> {
    const clean = sponsorUrl.trim().replace(/\/+$/, '');
    if (!clean) {
        throw new Error('Sponsor URL is not configured');
    }
    const res = await fetch(`${clean}/api/sponsor/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ network, txXdr }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data?.error || `Sponsor submit HTTP ${res.status}`);
    }
    return data as { txHash: string; ledger: number; feeStroops: string; explorerUrl?: string };
}

export async function fundViaSponsorTestnet(
    sponsorUrl: string,
    contractId: string,
    amountXlm: string = '10',
): Promise<{ txHash: string; ledger: number; amountXlm: string; explorerUrl?: string }> {
    const clean = sponsorUrl.trim().replace(/\/+$/, '');
    if (!clean) {
        throw new Error('Sponsor URL is not configured');
    }
    const res = await fetch(`${clean}/api/sponsor/fund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractId, amountXlm, network: 'testnet' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data?.error || `Sponsor fund HTTP ${res.status}`);
    }
    return data as { txHash: string; ledger: number; amountXlm: string; explorerUrl?: string };
}

export async function submitSorobanOp(
    rpcServer: InstanceType<typeof rpc.Server>,
    feePayer: KeypairType,
    op: XdrTypes.Operation,
    networkPassphrase: string = NETWORK_PASSPHRASE,
): Promise<{ hash: string; ledger: number }> {
    const source = await rpcServer.getAccount(feePayer.publicKey());
    const raw = new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase,
    })
        .addOperation(op)
        .setTimeout(120)
        .build();

    const sim = await rpcServer.simulateTransaction(raw);
    if (!rpc.Api.isSimulationSuccess(sim)) {
        throw new Error(`Simulation failed: ${'error' in sim ? sim.error : 'unknown error'}`);
    }

    const assembled = rpc.assembleTransaction(raw, sim).build();
    assembled.sign(feePayer);

    const sent = await rpcServer.sendTransaction(assembled);
    if (sent.status === 'ERROR') {
        throw new Error(`sendTransaction rejected: ${sent.errorResult?.toXDR('base64') ?? 'ERROR'}`);
    }

    for (let i = 0; i < 30; i++) {
        const res = await rpcServer.getTransaction(sent.hash);
        if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
            return { hash: sent.hash, ledger: res.ledger };
        }
        if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
            throw new Error(`Transaction ${sent.hash} failed: ${res.resultXdr.toXDR('base64')}`);
        }
        await new Promise((r) => setTimeout(r, 1000));
    }

    throw new Error(`Timed out waiting for transaction ${sent.hash}`);
}

export function parseXlmToStroops(amount: string): bigint {
    const trimmed = amount.trim();
    const match = trimmed.match(/^(\d+)(?:\.(\d{1,7}))?$/);
    if (!match) {
        throw new Error(`Invalid XLM amount '${amount}' (expected up to 7 decimals)`);
    }
    return BigInt(match[1]) * 10_000_000n + BigInt((match[2] || '').padEnd(7, '0'));
}

export function formatStroopsToXlm(stroops: bigint): string {
    const neg = stroops < 0n;
    const abs = neg ? -stroops : stroops;
    const whole = abs / 10_000_000n;
    const frac = (abs % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
    return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

export async function fetchContractOnChainPolicy(
    contractId: string,
    rpcUrlOrOpts: string | { network?: StellarNetworkId; rpcUrl?: string } = DEFAULT_RPC_URL,
): Promise<{
    threshold: number;
    signers: Array<{ keyIdHex: string; keyType: PqKeyType; publicKeyBytes: number; publicKeyHex: string }>;
}> {
    if (!StrKey.isValidContract(contractId.trim())) {
        throw new Error(`Invalid contract ID '${contractId}'`);
    }
    const resolvedOpts =
        typeof rpcUrlOrOpts === 'string'
            ? { network: 'testnet' as StellarNetworkId, rpcUrl: rpcUrlOrOpts }
            : rpcUrlOrOpts;
    const netCfg = getNetworkConfig(resolvedOpts.network);
    const rpcServer = createRpcServer(resolvedOpts.rpcUrl || netCfg.rpcUrl);

    async function readContract(fn: string) {
        const tx = new TransactionBuilder(new Account(READ_CALLER, '0'), {
            fee: BASE_FEE,
            networkPassphrase: netCfg.networkPassphrase,
        })
            .addOperation(
                Operation.invokeContractFunction({
                    contract: contractId.trim(),
                    function: fn,
                    args: [],
                }),
            )
            .setTimeout(30)
            .build();
        const sim = await rpcServer.simulateTransaction(tx);
        if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
            throw new Error(
                `Failed reading ${fn}() from ${contractId}: ${'error' in sim ? sim.error : 'no retval'}`,
            );
        }
        return sim.result.retval;
    }

    const [signersVal, thresholdVal] = await Promise.all([
        readContract('signers'),
        readContract('threshold'),
    ]);
    return {
        signers: decodePqSignersMap(signersVal),
        threshold: Number(scValToNative(thresholdVal)),
    };
}

export async function deployPqAccount(
    account: StoredPqAccount,
    opts?: {
        network?: StellarNetworkId;
        wasmHash?: string;
        rpcUrl?: string;
        feePayer?: KeypairType;
        sponsorUrl?: string;
        fundXlm?: string;
        extraSigners?: Array<{ keyType: PqKeyType; publicKey: Uint8Array }>;
        threshold?: number;
    },
): Promise<{
    contractId: string;
    deployTxHash: string;
    fundTxHash?: string;
    threshold: number;
    signerCount: number;
    deployerPublicKey: string;
}> {
    const netCfg = getNetworkConfig(opts?.network);
    const rpcUrl = opts?.rpcUrl || netCfg.rpcUrl;
    const rpcServer = createRpcServer(rpcUrl);
    const wasmHashHex = (opts?.wasmHash || DEFAULT_WASM_HASH).trim();

    const allSigners: Array<{ keyType: PqKeyType; publicKey: Uint8Array }> = [
        { keyType: account.keyType, publicKey: hexToBytes(account.publicKeyHex) },
    ];
    const seenKeyIds = new Set<string>([account.keyIdHex]);

    for (const extra of opts?.extraSigners ?? []) {
        const idHex = bytesToHex(computePqKeyId(extra.keyType, extra.publicKey));
        if (seenKeyIds.has(idHex)) {
            throw new Error(`Duplicate signer key_id ${idHex}`);
        }
        seenKeyIds.add(idHex);
        allSigners.push(extra);
    }

    const threshold = opts?.threshold ?? 1;
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > allSigners.length) {
        throw new Error(`Threshold must be between 1 and ${allSigners.length} (got ${threshold})`);
    }

    let deployerPublicKey = opts?.feePayer?.publicKey();
    if (!deployerPublicKey) {
        if (!opts?.sponsorUrl) {
            throw new Error('Either feePayer or sponsorUrl is required to deploy a PQ account');
        }
        const info = await fetchSponsorInfo(opts.sponsorUrl, netCfg.id);
        if (!info.configured || !info.publicKey) {
            throw new Error(
                `Mainnet sponsor fee-payer is not configured on ${opts.sponsorUrl} (set MAINNET_FEE_PAYER_SECRET)`,
            );
        }
        deployerPublicKey = info.publicKey;
    }

    const salt32 = crypto.getRandomValues(new Uint8Array(32));
    const expectedContractId = deriveDeterministicContractId(
        deployerPublicKey,
        salt32,
        netCfg.networkPassphrase,
    );

    const deployOp = buildDeployPqAccountOp({
        deployer: deployerPublicKey,
        wasmHashHex,
        salt32,
        signers: allSigners,
        threshold,
    });

    let deployTxHash: string;
    if (opts?.feePayer) {
        const deployRes = await submitSorobanOp(rpcServer, opts.feePayer, deployOp, netCfg.networkPassphrase);
        deployTxHash = deployRes.hash;
    } else {
        const source = await rpcServer.getAccount(deployerPublicKey);
        const raw = new TransactionBuilder(source, {
            fee: BASE_FEE,
            networkPassphrase: netCfg.networkPassphrase,
        })
            .addOperation(deployOp)
            .setTimeout(120)
            .build();
        const sim = await rpcServer.simulateTransaction(raw);
        if (!rpc.Api.isSimulationSuccess(sim)) {
            throw new Error(`Deployment simulation failed: ${'error' in sim ? sim.error : 'unknown error'}`);
        }
        const assembled = rpc.assembleTransaction(raw, sim).build();
        const sponsored = await submitViaSponsor(opts!.sponsorUrl!, netCfg.id, assembled.toXDR());
        deployTxHash = sponsored.txHash;
    }

    let fundTxHash: string | undefined;
    if (netCfg.id === 'testnet' && opts?.sponsorUrl && !opts?.feePayer && opts?.fundXlm && parseXlmToStroops(opts.fundXlm) > 0n) {
        const fundRes = await fundViaSponsorTestnet(opts.sponsorUrl, expectedContractId, opts.fundXlm);
        fundTxHash = fundRes.txHash;
    }

    return {
        contractId: expectedContractId,
        deployTxHash,
        fundTxHash,
        threshold,
        signerCount: allSigners.length,
        deployerPublicKey,
    };
}

export function buildAuthEntryPreimage(
    entry: XdrTypes.SorobanAuthorizationEntry,
    networkPassphrase: string,
    signatureExpirationLedger: number,
): XdrTypes.HashIdPreimage {
    if (entry.credentials().switch().name !== 'sorobanCredentialsAddress') {
        throw new Error('Authorization entry must use sorobanCredentialsAddress');
    }
    if (!Number.isInteger(signatureExpirationLedger) || signatureExpirationLedger < 0) {
        throw new Error(`signatureExpirationLedger must be non-negative (got ${signatureExpirationLedger})`);
    }
    const passphrase = resolveStellarNetworkPassphrase(networkPassphrase) || NETWORK_PASSPHRASE;
    const creds = entry.credentials().address();
    const networkId = sha256(encoder.encode(passphrase));
    return xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
        new xdr.HashIdPreimageSorobanAuthorization({
            networkId: Buffer.from(networkId),
            nonce: creds.nonce(),
            signatureExpirationLedger,
            invocation: entry.rootInvocation(),
        }),
    );
}

export function buildReplaceSignerOp(params: {
    contractId: string;
    oldKeyIdHex: string;
    newKeyType: PqKeyType;
    newPublicKey: Uint8Array;
}): XdrTypes.Operation {
    const oldKeyIdBytes = hexToBytes(params.oldKeyIdHex.trim());
    if (oldKeyIdBytes.length !== 32) {
        throw new Error(`oldKeyId must be 32 bytes (got ${oldKeyIdBytes.length})`);
    }
    return Operation.invokeContractFunction({
        contract: params.contractId,
        function: 'replace_signer',
        args: [
            xdr.ScVal.scvBytes(Buffer.from(oldKeyIdBytes)),
            encodePqSignerKey(params.newKeyType, params.newPublicKey),
        ],
    });
}

export async function rotatePqAccount(
    account: StoredPqAccount,
    newKeyType: PqKeyType,
    opts?: {
        network?: StellarNetworkId;
        rpcUrl?: string;
        feePayer?: KeypairType;
        sponsorUrl?: string;
    },
): Promise<{ updatedAccount: StoredPqAccount; txHash: string; ledger: number; deployerPublicKey: string }> {
    if (!account.deployed || !account.contractId) {
        throw new Error('Deploy contract first before rotating keys');
    }

    const netCfg = getNetworkConfig(opts?.network ?? account.network);
    const rpcUrl = opts?.rpcUrl || netCfg.rpcUrl;
    const rpcServer = createRpcServer(rpcUrl);
    const nextKey = generatePqKey(newKeyType, account.name);
    const nextPubBytes = hexToBytes(nextKey.publicKeyHex);

    let feePayerPublicKey = opts?.feePayer?.publicKey();
    if (!feePayerPublicKey) {
        if (!opts?.sponsorUrl) {
            throw new Error('Either feePayer or sponsorUrl is required to rotate PQ keys');
        }
        const info = await fetchSponsorInfo(opts.sponsorUrl, netCfg.id);
        if (!info.configured || !info.publicKey) {
            throw new Error(
                `Mainnet sponsor fee-payer is not configured on ${opts.sponsorUrl} (set MAINNET_FEE_PAYER_SECRET)`,
            );
        }
        feePayerPublicKey = info.publicKey;
    }

    const source = await rpcServer.getAccount(feePayerPublicKey);
    const rawTx = new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase: netCfg.networkPassphrase,
    })
        .addOperation(
            buildReplaceSignerOp({
                contractId: account.contractId,
                oldKeyIdHex: account.keyIdHex,
                newKeyType,
                newPublicKey: nextPubBytes,
            }),
        )
        .setTimeout(120)
        .build();

    const sim1 = await rpcServer.simulateTransaction(rawTx);
    if (!rpc.Api.isSimulationSuccess(sim1)) {
        throw new Error(`Rotation simulation failed: ${'error' in sim1 ? sim1.error : 'unknown error'}`);
    }

    const authEntries = sim1.result?.auth ?? [];
    const validUntilLedger = sim1.latestLedger + 100;
    let signedCount = 0;

    for (const entry of authEntries) {
        if (entry.credentials().switch().name !== 'sorobanCredentialsAddress') {
            continue;
        }
        const entryAddr = Address.fromScAddress(entry.credentials().address().address()).toString();
        if (entryAddr !== account.contractId) {
            continue;
        }

        const preimage = buildAuthEntryPreimage(entry, netCfg.networkPassphrase, validUntilLedger);
        const signed = signAuthEntryWithAccount(account, preimage.toXDR('base64'), netCfg.networkPassphrase);
        const creds = entry.credentials().address();
        creds.signatureExpirationLedger(validUntilLedger);
        creds.signature(xdr.ScVal.fromXDR(signed.signatureScVal, 'base64'));
        signedCount++;
    }

    if (signedCount === 0) {
        throw new Error(`Rotation simulation did not produce an auth entry for ${account.contractId}`);
    }

    const invokeOp = rawTx.operations[0] as unknown as { source?: string; func: any };
    const txWithAuthBuilder = TransactionBuilder.cloneFrom(rawTx, {
        fee: rawTx.fee,
        networkPassphrase: netCfg.networkPassphrase,
    });
    txWithAuthBuilder.clearOperations();
    txWithAuthBuilder.addOperation(
        Operation.invokeHostFunction({
            source: invokeOp.source,
            func: invokeOp.func,
            auth: authEntries,
        }),
    );
    const txWithAuth = txWithAuthBuilder.build();

    const sim2 = await rpcServer.simulateTransaction(txWithAuth);
    if (!rpc.Api.isSimulationSuccess(sim2)) {
        throw new Error(`Rotation re-simulation failed: ${'error' in sim2 ? sim2.error : 'unknown error'}`);
    }

    const assembled = rpc.assembleTransaction(txWithAuth, sim2).build();

    const buildUpdatedAccount = (txHash: string): StoredPqAccount => ({
        ...account,
        keyType: newKeyType,
        seedHex: nextKey.seedHex,
        publicKeyHex: nextKey.publicKeyHex,
        keyIdHex: nextKey.keyIdHex,
        lastRotateTxHash: txHash,
        rotatedAt: Date.now(),
    });

    if (opts?.feePayer) {
        assembled.sign(opts.feePayer);

        const sent = await rpcServer.sendTransaction(assembled);
        if (sent.status === 'ERROR') {
            throw new Error(`Rotation sendTransaction rejected: ${sent.errorResult?.toXDR('base64') ?? 'ERROR'}`);
        }

        for (let i = 0; i < 30; i++) {
            const res = await rpcServer.getTransaction(sent.hash);
            if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
                return {
                    updatedAccount: buildUpdatedAccount(sent.hash),
                    txHash: sent.hash,
                    ledger: res.ledger,
                    deployerPublicKey: feePayerPublicKey,
                };
            }
            if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
                throw new Error(`Rotation transaction ${sent.hash} failed: ${res.resultXdr.toXDR('base64')}`);
            }
            await new Promise((r) => setTimeout(r, 1000));
        }

        throw new Error(`Timed out waiting for rotation transaction ${sent.hash}`);
    }

    const sponsored = await submitViaSponsor(opts!.sponsorUrl!, netCfg.id, assembled.toXDR());
    return {
        updatedAccount: buildUpdatedAccount(sponsored.txHash),
        txHash: sponsored.txHash,
        ledger: sponsored.ledger,
        deployerPublicKey: feePayerPublicKey,
    };
}

export async function rotatePqAccountOnTestnet(
    account: StoredPqAccount,
    feePayer: KeypairType,
    newKeyType: PqKeyType,
    opts?: { rpcUrl?: string },
) {
    return rotatePqAccount(account, newKeyType, {
        network: 'testnet',
        feePayer,
        rpcUrl: opts?.rpcUrl,
    });
}

export async function fetchContractXlmBalance(
    contractId: string,
    rpcUrlOrOpts: string | { network?: StellarNetworkId; rpcUrl?: string } = DEFAULT_RPC_URL,
): Promise<string> {
    const resolvedOpts =
        typeof rpcUrlOrOpts === 'string'
            ? { network: 'testnet' as StellarNetworkId, rpcUrl: rpcUrlOrOpts }
            : rpcUrlOrOpts;
    const netCfg = getNetworkConfig(resolvedOpts.network);
    const rpcServer = createRpcServer(resolvedOpts.rpcUrl || netCfg.rpcUrl);
    const tx = new TransactionBuilder(new Account(READ_CALLER, '0'), {
        fee: BASE_FEE,
        networkPassphrase: netCfg.networkPassphrase,
    })
        .addOperation(
            Operation.invokeContractFunction({
                contract: netCfg.xlmSacId,
                function: 'balance',
                args: [new Address(contractId).toScVal()],
            }),
        )
        .setTimeout(30)
        .build();

    const sim = await rpcServer.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
        return '0';
    }
    const val = BigInt(scValToNative(sim.result.retval));
    return formatStroopsToXlm(val);
}

import StellarSdkDefault, * as StellarSdkNs from '@stellar/stellar-sdk/minimal';
import type { Transaction, xdr as XdrTypes } from '@stellar/stellar-sdk/minimal';
import { getTrackedTokens, type TokenInfo } from './tokens';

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
    contract,
    hash,
    nativeToScVal,
    rpc,
    scValToNative,
    xdr,
} = sdk;

export { contract, sdk };

export type StellarNetworkId = 'testnet' | 'public';

export type DefindexVaultKind = 'v1' | 'v2';

export type DefindexVaultConfig = {
    address: string;
    kind: DefindexVaultKind;
    label: string;
};

export type NetworkContractConfig = {
    id: StellarNetworkId;
    label: string;
    rpcUrl: string;
    networkPassphrase: string;
    explorerBase: string;
    contracts: {
        xlmSac: string;
        usdc: string;
        soroswapRouter: string;
        soroswapFactory: string;
        blendPool: string;
        aquariusRouter: string;
        defindexVaults: {
            XLM: DefindexVaultConfig;
            USDC: DefindexVaultConfig;
        };
        kaleFarm?: string;
    };
};

const NETWORK_STORAGE_KEY = 'starfish:pq-playground:network';

export const XLM_SAC_ID = Asset.native().contractId(Networks.TESTNET);
export const TESTNET_USDC_ID = 'CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU';
export const SOROSWAP_ROUTER_ID = 'CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD';
export const SOROSWAP_FACTORY_ID = 'CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY';
export const BLEND_POOL_ID = 'CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF';

export const NETWORK_CONFIGS: Record<StellarNetworkId, NetworkContractConfig> = {
    testnet: {
        id: 'testnet',
        label: 'Testnet',
        rpcUrl: 'https://soroban-testnet.stellar.org',
        networkPassphrase: Networks.TESTNET,
        explorerBase: 'https://stellar.expert/explorer/testnet',
        contracts: {
            xlmSac: XLM_SAC_ID,
            usdc: TESTNET_USDC_ID,
            soroswapRouter: SOROSWAP_ROUTER_ID,
            soroswapFactory: SOROSWAP_FACTORY_ID,
            blendPool: BLEND_POOL_ID,
            aquariusRouter: 'CBCFTQSPDBAIZ6R6PJQKSQWKNKWH2QIV3I4J72SHWBIK3ADRRAM5A6GD',
            defindexVaults: {
                XLM: {
                    address: 'CCLV4H7WTLJQ7ATLHBBQV2WW3OINF3FOY5XZ7VPHZO7NH3D2ZS4GFSF6',
                    kind: 'v1',
                    label: 'PaltaLabs XLM Vault',
                },
                USDC: {
                    address: 'CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN',
                    kind: 'v1',
                    label: 'PaltaLabs USDC Vault',
                },
            },
        },
    },
    public: {
        id: 'public',
        label: 'Mainnet',
        rpcUrl: 'https://mainnet.sorobanrpc.com',
        networkPassphrase: Networks.PUBLIC,
        explorerBase: 'https://stellar.expert/explorer/public',
        contracts: {
            xlmSac: Asset.native().contractId(Networks.PUBLIC),
            usdc: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
            soroswapRouter: 'CAG5LRYQ5JVEUI5TEID72EYOVX44TTUJT5BQR2J6J77FH65PCCFAJDDH',
            soroswapFactory: 'CA4HEQTL2WPEUYKYKCDOHCDNIV4QHNJ7EL4J4NQ6VADP7SYHVRYZ7AW2',
            blendPool: 'CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD',
            aquariusRouter: 'CBQDHNBFBZYE4MKPWBSJOPIYLW4SFSXAXUTSXJN76GNKYVYPCKWC6QUK',
            defindexVaults: {
                XLM: {
                    address: 'CCO62K3A77ANDZCKOKOAU7Q5QNCEPLU2BD6SV5PUL3XC53CB5OKN22CJ',
                    kind: 'v2',
                    label: 'DeFindex dfXLM-CORE',
                },
                USDC: {
                    address: 'CCHI54X33BCSKNOLXJQXLW5RBQ7VF6XVJOWYT3KNVGUAAL3PPO7X4453',
                    kind: 'v2',
                    label: 'DeFindex dfUSDC-CORE',
                },
            },
            kaleFarm: 'CDL74RF5BLYR2YBLCCI7F5FB6TPSCLKEJUBSD2RSVWZ4YHF3VMFAIGWA',
        },
    },
};

export type AssetSymbol = 'XLM' | 'USDC';

const BLEND_ACTIONS = {
    supply_collateral: 2,
    withdraw_collateral: 3,
    borrow: 4,
    repay: 5,
} as const;

export type BlendAction = keyof typeof BLEND_ACTIONS;

const PQ_KEY_SIZES = {
    'ml-dsa-44': { publicKey: 1312, signature: 2420, variant: 'MlDsa44' },
    'ml-dsa-65': { publicKey: 1952, signature: 3309, variant: 'MlDsa65' },
    'ml-dsa-87': { publicKey: 2592, signature: 4627, variant: 'MlDsa87' },
} as const;

export type PqKeyType = keyof typeof PQ_KEY_SIZES;

const KEY_TYPE_BY_VARIANT: Record<string, PqKeyType> = {
    MlDsa44: 'ml-dsa-44',
    MlDsa65: 'ml-dsa-65',
    MlDsa87: 'ml-dsa-87',
};

export type ClientLogger = (
    level: 'info' | 'ok' | 'warn' | 'err',
    msg: string,
    detail?: unknown,
) => void;

export type PlaygroundConfig = {
    network: StellarNetworkId;
    rpcUrl: string;
    networkPassphrase: string;
    explorerBase: string;
    feePayerPublicKey: string;
    feePayerMode: 'sponsor';
    sponsorConfigured: boolean;
    sponsorError?: string;
    contracts: NetworkContractConfig['contracts'];
};

export type BlendPositionInfo = {
    symbol: string;
    contractId: string;
    decimals: number;
    collateral: string;
    collateralRaw: bigint;
    debt: string;
    debtRaw: bigint;
    index: number;
};

export type ContractState = {
    contractId: string;
    balances: { XLM: string; USDC: string };
    tokenBalances: Record<string, { raw: bigint; formatted: string }>;
    account: {
        deployed: boolean;
        threshold: number;
        signers: Array<{ keyType: string; keyId: string; publicKeyBytes: number; publicKeyHex: string }>;
    };
    blend: {
        collateral: { XLM: string; USDC: string };
        debt: { XLM: string; USDC: string };
        positions: BlendPositionInfo[];
    };
    soroswap: { spotXlmToUsdc: string | null };
};

export type PrepareResponse = {
    txXdr: string;
    authEntriesXdr: string[];
    validUntilLedger: number;
    preimages: Array<{ index: number; preimageBase64: string }>;
    summary: string;
};

export type RelayResponse = {
    txHash?: string;
    explorerUrl?: string;
    ledger?: number;
    feeStroops: string;
    feeXlm: string;
    preparedXdr?: string;
};

export function normalizeNetworkId(raw?: string | null): StellarNetworkId {
    const lower = (raw || '').trim().toLowerCase();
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

export function resolveInitialNetwork(): StellarNetworkId {
    if (typeof window !== 'undefined') {
        const param = new URLSearchParams(window.location.search).get('network');
        if (param?.trim()) {
            return normalizeNetworkId(param);
        }
        try {
            const saved = localStorage.getItem(NETWORK_STORAGE_KEY);
            if (saved?.trim()) {
                return normalizeNetworkId(saved);
            }
        } catch {
            // Ignore localStorage unavailability
        }
    }
    return 'testnet';
}

export function saveNetwork(network: StellarNetworkId): void {
    try {
        localStorage.setItem(NETWORK_STORAGE_KEY, network);
    } catch {
        // Ignore storage errors
    }
}

export function resolveInitialSponsorUrl(): string {
    if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const override = params.get('sponsor')?.trim() || params.get('coordinator')?.trim();
        if (override) {
            return override.replace(/\/+$/, '');
        }
        if (
            window.location.protocol === 'https:' ||
            (window.location.protocol === 'http:' && !['5173', '4173'].includes(window.location.port))
        ) {
            return window.location.origin;
        }
    }
    return 'http://127.0.0.1:3100';
}

let activeNetwork: StellarNetworkId = resolveInitialNetwork();
let activeSponsorUrl = resolveInitialSponsorUrl();
const rpcServerCache = new Map<string, InstanceType<typeof rpc.Server>>();
const sponsorPublicKeyCache = new Map<string, string>();

export function getActiveNetwork(): StellarNetworkId {
    return activeNetwork;
}

export function setActiveNetwork(network: StellarNetworkId): void {
    activeNetwork = normalizeNetworkId(network);
}

export function setSponsorUrl(url: string): void {
    const clean = url.trim().replace(/\/+$/, '');
    if (clean && clean !== activeSponsorUrl) {
        activeSponsorUrl = clean;
        sponsorPublicKeyCache.clear();
    }
}

export function getActiveNetworkConfig(): NetworkContractConfig {
    const base = NETWORK_CONFIGS[activeNetwork];
    let rpcUrl = base.rpcUrl;
    if (typeof window !== 'undefined') {
        const param = new URLSearchParams(window.location.search).get('rpc');
        if (param?.trim()) {
            rpcUrl = param.trim();
        }
    }
    return rpcUrl === base.rpcUrl ? base : { ...base, rpcUrl };
}

export function getRpcServer(rpcUrl?: string): InstanceType<typeof rpc.Server> {
    const url = rpcUrl || getActiveNetworkConfig().rpcUrl;
    let srv = rpcServerCache.get(url);
    if (!srv) {
        srv = new rpc.Server(url, { allowHttp: url.startsWith('http://') });
        rpcServerCache.set(url, srv);
    }
    return srv;
}

const READ_CALLER = Keypair.random().publicKey();
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToHex(bytes: Uint8Array): string {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}

export function hexToBytes(hex: string): Uint8Array {
    const clean = hex.trim().replace(/^0x/i, '');
    if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
        throw new Error('Invalid hex string');
    }
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
        out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
}

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
        if (a[i] !== b[i]) {
            return a[i] - b[i];
        }
    }
    return a.length - b.length;
}

export function sortContractIds(ids: string[]): string[] {
    return [...ids].sort((a, b) =>
        compareBytes(StrKey.decodeContract(a.trim()), StrKey.decodeContract(b.trim())),
    );
}

export function encodePqSignatureEntries(
    entries: Array<{ keyType: PqKeyType; keyIdHex: string; signatureHex: string }>,
): string {
    if (entries.length === 0) {
        throw new Error('At least one PQ signature entry is required');
    }
    const sorted = entries
        .map((entry) => {
            const spec = PQ_KEY_SIZES[entry.keyType];
            if (!spec) {
                throw new Error(`Unsupported PQ keyType '${String(entry.keyType)}'`);
            }
            const keyId = hexToBytes(entry.keyIdHex);
            if (keyId.length !== 32) {
                throw new Error(`keyId must be 32 bytes (got ${keyId.length})`);
            }
            const signature = hexToBytes(entry.signatureHex);
            if (signature.length !== spec.signature) {
                throw new Error(
                    `${entry.keyType} signature must be ${spec.signature} bytes (got ${signature.length})`,
                );
            }
            return {
                keyId,
                keyIdHex: bytesToHex(keyId),
                sigVal: xdr.ScVal.scvVec([
                    xdr.ScVal.scvSymbol(spec.variant),
                    xdr.ScVal.scvBytes(Buffer.from(signature)),
                ]),
            };
        })
        .sort((a, b) => compareBytes(a.keyId, b.keyId));

    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].keyIdHex === sorted[i - 1].keyIdHex) {
            throw new Error(`Duplicate signature for key_id ${sorted[i].keyIdHex}`);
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
    ).toXDR('base64');
}

function buildAuthEntryPreimage(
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
    const creds = entry.credentials().address();
    const networkId = hash(Buffer.from(textEncoder.encode(networkPassphrase)));
    return xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
        new xdr.HashIdPreimageSorobanAuthorization({
            networkId: Buffer.from(networkId),
            nonce: creds.nonce(),
            signatureExpirationLedger,
            invocation: entry.rootInvocation(),
        }),
    );
}

function decodePqSignersMap(
    scVal: XdrTypes.ScVal,
): Array<{ keyId: Uint8Array; keyType: PqKeyType; publicKey: Uint8Array }> {
    if (scVal.switch().name !== 'scvMap') {
        throw new Error(`Expected scvMap for signers() result (got ${scVal.switch().name})`);
    }
    const entries = scVal.map() ?? [];
    return entries.map((mapEntry) => {
        const keyVal = mapEntry.key();
        if (keyVal.switch().name !== 'scvBytes') {
            throw new Error(`Expected scvBytes signer key_id (got ${keyVal.switch().name})`);
        }
        const keyId = Uint8Array.from(keyVal.bytes());
        if (keyId.length !== 32) {
            throw new Error(`Decoded key_id must be 32 bytes (got ${keyId.length})`);
        }

        const signerVal = mapEntry.val();
        if (signerVal.switch().name !== 'scvVec') {
            throw new Error(`Expected scvVec for SignerKey (got ${signerVal.switch().name})`);
        }
        const vecItems = signerVal.vec() ?? [];
        if (vecItems.length !== 2) {
            throw new Error(`Expected 2-element SignerKey vec (got ${vecItems.length})`);
        }
        if (vecItems[0].switch().name !== 'scvSymbol' || vecItems[1].switch().name !== 'scvBytes') {
            throw new Error('Malformed SignerKey enum variant encoding');
        }

        const rawSym = vecItems[0].sym();
        const variant = typeof rawSym === 'string' ? rawSym : textDecoder.decode(Uint8Array.from(rawSym));
        const keyType = KEY_TYPE_BY_VARIANT[variant];
        if (!keyType) {
            throw new Error(`Unknown SignerKey variant '${variant}'`);
        }

        const publicKey = Uint8Array.from(vecItems[1].bytes());
        const expectedLen = PQ_KEY_SIZES[keyType].publicKey;
        if (publicKey.length !== expectedLen) {
            throw new Error(`Decoded ${keyType} public key must be ${expectedLen} bytes (got ${publicKey.length})`);
        }

        return { keyId, keyType, publicKey };
    });
}

export function parseUnits(amount: string, decimals = 7): bigint {
    const trimmed = amount.trim();
    const match = trimmed.match(/^(\d+)(?:\.(\d+))?$/);
    if (!match) {
        throw new Error(`Invalid numeric amount '${amount}'`);
    }
    const fracRaw = match[2] || '';
    if (fracRaw.length > decimals) {
        throw new Error(`Amount '${amount}' exceeds ${decimals} decimal places`);
    }
    const base = 10n ** BigInt(decimals);
    return BigInt(match[1]) * base + BigInt(fracRaw.padEnd(decimals, '0'));
}

export function formatUnits(value: bigint, decimals = 7): string {
    const neg = value < 0n;
    const abs = neg ? -value : value;
    const base = 10n ** BigInt(decimals);
    const whole = abs / base;
    const frac = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '');
    return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

export function assertContractAddress(address: unknown): string {
    if (typeof address !== 'string' || !StrKey.isValidContract(address.trim())) {
        throw new Error('Connect a C... Soroban smart account in your Starfish wallet first');
    }
    return address.trim();
}

export function resolveAsset(symbol: unknown) {
    const cfg = getActiveNetworkConfig();
    if (symbol === 'XLM') {
        return { symbol: 'XLM' as const, contractId: cfg.contracts.xlmSac, decimals: 7, defaultBlendIndex: '0' };
    }
    if (symbol === 'USDC') {
        return { symbol: 'USDC' as const, contractId: cfg.contracts.usdc, decimals: 7, defaultBlendIndex: '3' };
    }
    throw new Error(`Unsupported asset '${String(symbol)}' (expected XLM or USDC)`);
}

export async function fetchSponsorInfo(
    sponsorUrl: string,
    network: StellarNetworkId,
): Promise<{ configured: boolean; publicKey?: string; rpcUrl?: string; allowedWasmHash?: string; maxFeeStroops?: number }> {
    const clean = sponsorUrl.trim().replace(/\/+$/, '');
    if (!clean) {
        throw new Error('Sponsor relay URL is required');
    }
    const res = await fetch(`${clean}/api/sponsor/info?network=${encodeURIComponent(network)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data?.error || `Sponsor info HTTP ${res.status}`);
    }
    return data;
}

export async function submitSponsoredXdr(
    sponsorUrl: string,
    network: StellarNetworkId,
    txXdr: string,
): Promise<{ txHash: string; ledger: number; feeStroops: string; explorerUrl?: string }> {
    const clean = sponsorUrl.trim().replace(/\/+$/, '');
    if (!clean) {
        throw new Error('Sponsor relay URL is required');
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
    return data;
}

export async function fundContractViaSponsor(
    contractIdInput: string,
    amountXlm = '10',
    log?: ClientLogger,
): Promise<{ txHash: string; explorerUrl: string; ledger: number }> {
    if (activeNetwork !== 'testnet') {
        throw new Error('Faucet funding is Testnet-only; fund your C... address with XLM on Mainnet');
    }
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(contractIdInput);
    const clean = activeSponsorUrl.trim().replace(/\/+$/, '');
    if (!clean) {
        throw new Error('Sponsor relay URL is required');
    }
    log?.('info', `Requesting ${amountXlm} Testnet XLM for ${contractId} from WASM-gated sponsor...`);
    const res = await fetch(`${clean}/api/sponsor/fund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractId, amountXlm, network: 'testnet' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data?.error || `Sponsor fund HTTP ${res.status}`);
    }
    return {
        txHash: data.txHash,
        explorerUrl: data.explorerUrl || `${cfg.explorerBase}/tx/${data.txHash}`,
        ledger: Number(data.ledger || 0),
    };
}

export const fundContractFromFeePayer = fundContractViaSponsor;

export async function resolveOuterFeePayer(
    _log?: ClientLogger,
): Promise<{ publicKey: string }> {
    const cacheKey = `${activeNetwork}:${activeSponsorUrl}`;
    const cached = sponsorPublicKeyCache.get(cacheKey);
    if (cached) {
        return { publicKey: cached };
    }
    const info = await fetchSponsorInfo(activeSponsorUrl, activeNetwork);
    if (!info.configured || !info.publicKey) {
        throw new Error(
            activeNetwork === 'public'
                ? `Mainnet sponsor is not configured on ${activeSponsorUrl} (set MAINNET_FEE_PAYER_SECRET)`
                : `Sponsor relay unavailable on ${activeSponsorUrl}`,
        );
    }
    sponsorPublicKeyCache.set(cacheKey, info.publicKey);
    return { publicKey: info.publicKey };
}

export async function initPlaygroundConfig(
    log?: ClientLogger,
    opts?: { network?: StellarNetworkId; sponsorUrl?: string },
): Promise<PlaygroundConfig> {
    if (opts?.network) {
        setActiveNetwork(opts.network);
    }
    if (opts?.sponsorUrl) {
        setSponsorUrl(opts.sponsorUrl);
    }
    const cfg = getActiveNetworkConfig();

    try {
        const info = await fetchSponsorInfo(activeSponsorUrl, cfg.id);
        if (info.configured && info.publicKey) {
            sponsorPublicKeyCache.set(`${cfg.id}:${activeSponsorUrl}`, info.publicKey);
            log?.('ok', `${cfg.label} WASM-gated sponsor ready: ${info.publicKey}`);
        } else {
            log?.('warn', `${cfg.label} sponsor at ${activeSponsorUrl} has no fee-payer secret configured`);
        }
        return {
            network: cfg.id,
            rpcUrl: cfg.rpcUrl,
            networkPassphrase: cfg.networkPassphrase,
            explorerBase: cfg.explorerBase,
            feePayerPublicKey: info.publicKey || '',
            feePayerMode: 'sponsor',
            sponsorConfigured: Boolean(info.configured),
            sponsorError: info.configured
                ? undefined
                : cfg.id === 'public'
                  ? `Sponsor relay (${activeSponsorUrl}) missing MAINNET_FEE_PAYER_SECRET`
                  : `Sponsor relay (${activeSponsorUrl}) unavailable`,
            contracts: cfg.contracts,
        };
    } catch (err: any) {
        const msg = err?.message || String(err);
        log?.('warn', `${cfg.label} sponsor unreachable (${activeSponsorUrl}): ${msg}`);
        return {
            network: cfg.id,
            rpcUrl: cfg.rpcUrl,
            networkPassphrase: cfg.networkPassphrase,
            explorerBase: cfg.explorerBase,
            feePayerPublicKey: '',
            feePayerMode: 'sponsor',
            sponsorConfigured: false,
            sponsorError: msg,
            contracts: cfg.contracts,
        };
    }
}

export async function simulateRead(
    contract: string,
    fn: string,
    args: XdrTypes.ScVal[] = [],
): Promise<XdrTypes.ScVal | undefined> {
    const cfg = getActiveNetworkConfig();
    const tx = new TransactionBuilder(new Account(READ_CALLER, '0'), {
        fee: BASE_FEE,
        networkPassphrase: cfg.networkPassphrase,
    })
        .addOperation(Operation.invokeContractFunction({ contract, function: fn, args }))
        .setTimeout(30)
        .build();

    const sim = await getRpcServer(cfg.rpcUrl).simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim)) {
        throw new Error(`Simulation of ${fn} failed: ${'error' in sim ? sim.error : 'unknown error'}`);
    }
    return sim.result?.retval;
}

async function prepareUnsignedTx(params: {
    contractId: string;
    rawTx: Transaction;
    summary: string;
    ledgerBuffer?: number;
    log?: ClientLogger;
}): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const sim1 = await getRpcServer(cfg.rpcUrl).simulateTransaction(params.rawTx);
    if (!rpc.Api.isSimulationSuccess(sim1)) {
        throw new Error(`Initial simulation failed: ${'error' in sim1 ? sim1.error : 'unknown error'}`);
    }

    const authEntries = sim1.result?.auth ?? [];
    const validUntilLedger = sim1.latestLedger + (params.ledgerBuffer ?? 100);
    const preimages: Array<{ index: number; preimageBase64: string }> = [];

    authEntries.forEach((entry, index) => {
        if (entry.credentials().switch().name !== 'sorobanCredentialsAddress') {
            return;
        }
        const entryAddr = Address.fromScAddress(entry.credentials().address().address()).toString();
        if (entryAddr !== params.contractId) {
            return;
        }
        const preimage = buildAuthEntryPreimage(entry, cfg.networkPassphrase, validUntilLedger);
        preimages.push({
            index,
            preimageBase64: preimage.toXDR('base64'),
        });
    });

    if (preimages.length === 0) {
        throw new Error(`Simulation did not produce an authorization entry for ${params.contractId}`);
    }

    params.log?.('ok', `Simulation 1 succeeded: ${params.summary}`, {
        latestLedger: sim1.latestLedger,
        validUntilLedger,
        authEntriesCount: authEntries.length,
        preimagesCount: preimages.length,
    });

    return {
        txXdr: params.rawTx.toXDR(),
        authEntriesXdr: authEntries.map((e) => e.toXDR('base64')),
        validUntilLedger,
        preimages,
        summary: params.summary,
    };
}

export async function prepareUnsignedOp(params: {
    feePayerPublicKey: string;
    contractId: string;
    op: XdrTypes.Operation;
    summary: string;
    ledgerBuffer?: number;
    log?: ClientLogger;
}): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const source = await getRpcServer(cfg.rpcUrl).getAccount(params.feePayerPublicKey);
    const rawTx = new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase: cfg.networkPassphrase,
    })
        .addOperation(params.op)
        .setTimeout(300)
        .build();

    return prepareUnsignedTx({
        contractId: params.contractId,
        rawTx,
        summary: params.summary,
        ledgerBuffer: params.ledgerBuffer,
        log: params.log,
    });
}

function readMapValue(mapLike: any, key: string): bigint {
    if (!mapLike) return 0n;
    const val = mapLike[key];
    return val !== undefined ? BigInt(val) : 0n;
}

export async function getContractState(
    contractIdInput: string,
    tokensInput?: TokenInfo[],
): Promise<ContractState> {
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(contractIdInput);
    const contractAddrVal = new Address(contractId).toScVal();
    const xlmSac = cfg.contracts.xlmSac;
    const usdcId = cfg.contracts.usdc;
    const blendPool = cfg.contracts.blendPool;
    const trackedTokens = tokensInput && tokensInput.length > 0 ? tokensInput : getTrackedTokens(cfg.id);
    const blendTokens = trackedTokens.filter((t) => t.blendReserve);

    const [
        tokenBalEntries,
        signersVal,
        thresholdVal,
        blendPosVal,
        blendReserveEntries,
        spotQuoteVal,
    ] = await Promise.all([
        Promise.all(
            trackedTokens.map(async (token) => {
                const balVal = await simulateRead(token.contractId, 'balance', [contractAddrVal]).catch(
                    () => undefined,
                );
                const raw = balVal !== undefined ? BigInt(scValToNative(balVal)) : 0n;
                return [
                    token.contractId,
                    { raw, formatted: formatUnits(raw, token.decimals) },
                ] as const;
            }),
        ),
        simulateRead(contractId, 'signers', []).catch(() => undefined),
        simulateRead(contractId, 'threshold', []).catch(() => undefined),
        simulateRead(blendPool, 'get_positions', [contractAddrVal]).catch(() => undefined),
        Promise.all(
            blendTokens.map(async (token) => {
                const resVal = await simulateRead(blendPool, 'get_reserve', [
                    new Address(token.contractId).toScVal(),
                ]).catch(() => undefined);
                return { token, reserve: resVal ? (scValToNative(resVal) as any) : null };
            }),
        ),
        simulateRead(cfg.contracts.soroswapRouter, 'router_get_amounts_out', [
            nativeToScVal(10_000_000n, { type: 'i128' }),
            nativeToScVal([new Address(xlmSac), new Address(usdcId)]),
        ]).catch(() => undefined),
    ]);

    const tokenBalances: Record<string, { raw: bigint; formatted: string }> = {};
    for (const [id, bal] of tokenBalEntries) {
        tokenBalances[id] = bal;
    }

    const xlmFormatted = tokenBalances[xlmSac]?.formatted ?? '0';
    const usdcFormatted = tokenBalances[usdcId]?.formatted ?? '0';

    const signers = signersVal
        ? decodePqSignersMap(signersVal).map((s) => ({
              keyType: s.keyType,
              keyId: bytesToHex(s.keyId),
              publicKeyBytes: s.publicKey.length,
              publicKeyHex: bytesToHex(s.publicKey),
          }))
        : [];
    const threshold = thresholdVal ? Number(scValToNative(thresholdVal)) : 0;

    const blendPos = blendPosVal ? scValToNative(blendPosVal) : null;
    const BLEND_RATE_SCALAR = 1_000_000_000_000n;

    const toUnderlyingRaw = (tokens: bigint, rate: unknown): bigint => {
        if (tokens === 0n || rate === undefined || rate === null) return 0n;
        return (tokens * BigInt(rate as any)) / BLEND_RATE_SCALAR;
    };

    const positions: BlendPositionInfo[] = blendReserveEntries.map(({ token, reserve }, fallbackIdx) => {
        const index =
            reserve?.config?.index !== undefined
                ? Number(reserve.config.index)
                : token.contractId === xlmSac
                  ? 0
                  : token.contractId === usdcId
                    ? 3
                    : fallbackIdx;
        const idxKey = String(index);
        const colTokens = readMapValue(blendPos?.collateral, idxKey);
        const debtTokens = readMapValue(blendPos?.liabilities, idxKey);
        const collateralRaw = toUnderlyingRaw(colTokens, reserve?.data?.b_rate);
        const debtRaw = toUnderlyingRaw(debtTokens, reserve?.data?.d_rate);
        return {
            symbol: token.symbol,
            contractId: token.contractId,
            decimals: token.decimals,
            collateral: formatUnits(collateralRaw, token.decimals),
            collateralRaw,
            debt: formatUnits(debtRaw, token.decimals),
            debtRaw,
            index,
        };
    });

    const xlmPos = positions.find((p) => p.contractId === xlmSac);
    const usdcPos = positions.find((p) => p.contractId === usdcId);

    const spotQuoteArr = spotQuoteVal ? (scValToNative(spotQuoteVal) as bigint[]) : [];
    const spotXlmToUsdc = spotQuoteArr.length >= 2 ? formatUnits(BigInt(spotQuoteArr[1]), 7) : null;

    return {
        contractId,
        balances: {
            XLM: xlmFormatted,
            USDC: usdcFormatted,
        },
        tokenBalances,
        account: {
            deployed: signers.length > 0,
            threshold,
            signers,
        },
        blend: {
            collateral: {
                XLM: xlmPos?.collateral ?? '0',
                USDC: usdcPos?.collateral ?? '0',
            },
            debt: {
                XLM: xlmPos?.debt ?? '0',
                USDC: usdcPos?.debt ?? '0',
            },
            positions,
        },
        soroswap: {
            spotXlmToUsdc,
        },
    };
}

function buildSoroswapCandidatePaths(fromToken: TokenInfo, toToken: TokenInfo): TokenInfo[][] {
    const cfg = getActiveNetworkConfig();
    const xlmToken: TokenInfo = {
        symbol: 'XLM',
        name: 'Stellar Lumens',
        contractId: cfg.contracts.xlmSac,
        decimals: 7,
    };
    const usdcToken: TokenInfo = {
        symbol: 'USDC',
        name: 'USD Coin',
        contractId: cfg.contracts.usdc,
        decimals: 7,
    };

    const paths: TokenInfo[][] = [[fromToken, toToken]];
    if (fromToken.contractId !== xlmToken.contractId && toToken.contractId !== xlmToken.contractId) {
        paths.push([fromToken, xlmToken, toToken]);
    }
    if (fromToken.contractId !== usdcToken.contractId && toToken.contractId !== usdcToken.contractId) {
        paths.push([fromToken, usdcToken, toToken]);
    }
    return paths;
}

export async function getSoroswapQuote(
    fromToken: TokenInfo,
    toToken: TokenInfo,
    amount: string,
): Promise<{
    fromAsset: string;
    toAsset: string;
    amountIn: string;
    amountOut: string;
    amountOutRaw: bigint;
    path: TokenInfo[];
}> {
    if (fromToken.contractId === toToken.contractId) {
        throw new Error('Select two different tokens to swap');
    }
    const cfg = getActiveNetworkConfig();
    const amountIn = parseUnits(String(amount || '1'), fromToken.decimals);
    if (amountIn <= 0n) {
        throw new Error('Swap amount must be greater than 0');
    }

    const candidates = buildSoroswapCandidatePaths(fromToken, toToken);
    const results = await Promise.all(
        candidates.map(async (path) => {
            try {
                const quoteVal = await simulateRead(cfg.contracts.soroswapRouter, 'router_get_amounts_out', [
                    nativeToScVal(amountIn, { type: 'i128' }),
                    nativeToScVal(path.map((t) => new Address(t.contractId))),
                ]);
                const amounts = quoteVal ? (scValToNative(quoteVal) as bigint[]) : [];
                if (amounts.length !== path.length) return null;
                const outRaw = BigInt(amounts[amounts.length - 1]);
                if (outRaw <= 0n) return null;
                return { path, outRaw };
            } catch {
                return null;
            }
        }),
    );

    const best = results
        .filter((r): r is { path: TokenInfo[]; outRaw: bigint } => r !== null)
        .sort((a, b) => (b.outRaw > a.outRaw ? 1 : b.outRaw < a.outRaw ? -1 : 0))[0];

    if (!best) {
        throw new Error(`No Soroswap liquidity route found for ${fromToken.symbol} → ${toToken.symbol}`);
    }

    return {
        fromAsset: fromToken.symbol,
        toAsset: toToken.symbol,
        amountIn: formatUnits(amountIn, fromToken.decimals),
        amountOut: formatUnits(best.outRaw, toToken.decimals),
        amountOutRaw: best.outRaw,
        path: best.path,
    };
}

export async function prepareSoroswapSwap(
    params: {
        contractId: string;
        fromToken: TokenInfo;
        toToken: TokenInfo;
        amount: string;
        slippageBps: number;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(params.contractId);
    const { fromToken, toToken } = params;
    const amountIn = parseUnits(String(params.amount || '1'), fromToken.decimals);
    const slippageBps = BigInt(Math.max(0, Math.min(9999, Math.floor(params.slippageBps ?? 100))));
    const outer = await resolveOuterFeePayer(log);

    const quote = await getSoroswapQuote(fromToken, toToken, params.amount);
    const minOut = (quote.amountOutRaw * (10_000n - slippageBps)) / 10_000n;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const routeLabel =
        quote.path.length > 2 ? ` (via ${quote.path.slice(1, -1).map((t) => t.symbol).join(' → ')})` : '';

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: cfg.contracts.soroswapRouter,
            function: 'swap_exact_tokens_for_tokens',
            args: [
                nativeToScVal(amountIn, { type: 'i128' }),
                nativeToScVal(minOut > 0n ? minOut : 1n, { type: 'i128' }),
                xdr.ScVal.scvVec(quote.path.map((t) => new Address(t.contractId).toScVal())),
                new Address(contractId).toScVal(),
                nativeToScVal(deadline, { type: 'u64' }),
            ],
        }),
        summary: `Swapped ${formatUnits(amountIn, fromToken.decimals)} ${fromToken.symbol} -> ~${quote.amountOut} ${toToken.symbol} via Soroswap${routeLabel}`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

export async function prepareBlendAction(
    params: {
        contractId: string;
        action: BlendAction;
        asset: TokenInfo;
        amount: string;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(params.contractId);
    const asset = params.asset;
    const requestType = BLEND_ACTIONS[params.action];
    if (requestType === undefined) {
        throw new Error(`Unsupported Blend action '${String(params.action)}'`);
    }
    const amountStroops = parseUnits(String(params.amount || '1'), asset.decimals);
    const outer = await resolveOuterFeePayer(log);

    const reqVal = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('address'), val: new Address(asset.contractId).toScVal() }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('amount'), val: nativeToScVal(amountStroops, { type: 'i128' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('request_type'), val: xdr.ScVal.scvU32(requestType) }),
    ]);
    const selfVal = new Address(contractId).toScVal();

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: cfg.contracts.blendPool,
            function: 'submit',
            args: [selfVal, selfVal, selfVal, xdr.ScVal.scvVec([reqVal])],
        }),
        summary: `Blend ${params.action} ${formatUnits(amountStroops, asset.decimals)} ${asset.symbol}`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

export async function prepareTokenTransfer(
    params: {
        contractId: string;
        asset: TokenInfo;
        recipient: string;
        amount: string;
        amountRaw?: bigint;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const contractId = assertContractAddress(params.contractId);
    const asset = params.asset;
    const recipient = String(params.recipient || '').trim();
    if (!StrKey.isValidEd25519PublicKey(recipient) && !StrKey.isValidContract(recipient)) {
        throw new Error('Recipient must be a valid G... or C... address');
    }
    const amountStroops =
        params.amountRaw !== undefined
            ? params.amountRaw
            : parseUnits(String(params.amount || '1'), asset.decimals);
    if (amountStroops <= 0n) {
        throw new Error('Transfer amount must be greater than 0');
    }
    const outer = await resolveOuterFeePayer(log);

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: asset.contractId,
            function: 'transfer',
            args: [
                new Address(contractId).toScVal(),
                new Address(recipient).toScVal(),
                nativeToScVal(amountStroops, { type: 'i128' }),
            ],
        }),
        summary: `Transferred ${formatUnits(amountStroops, asset.decimals)} ${asset.symbol} to ${recipient.slice(0, 6)}...${recipient.slice(-4)}`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

export async function prepareRawXdr(
    params: {
        contractId: string;
        unsignedXdr: string;
        replaceSource: boolean;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(params.contractId);
    const unsignedXdr = String(params.unsignedXdr || '').trim();
    if (!unsignedXdr) {
        throw new Error('unsignedXdr is required');
    }
    const outer = await resolveOuterFeePayer(log);

    let rawTx = TransactionBuilder.fromXDR(unsignedXdr, cfg.networkPassphrase) as Transaction;
    if (params.replaceSource) {
        const source = await getRpcServer(cfg.rpcUrl).getAccount(outer.publicKey);
        const builder = new TransactionBuilder(source, {
            fee: BASE_FEE,
            networkPassphrase: cfg.networkPassphrase,
        }).setTimeout(300);
        for (const opXdr of rawTx.toEnvelope().v1().tx().operations()) {
            builder.addOperation(opXdr);
        }
        rawTx = builder.build();
    }

    return prepareUnsignedTx({
        contractId,
        rawTx,
        summary: 'Submitted custom Soroban XDR authorized by PQ smart account',
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

export async function relaySignedTransaction(
    params: {
        txXdr: string;
        authEntriesXdr: string[];
        validUntilLedger: number;
        signedEntries: Array<{ index: number; signatureScVal: string }>;
        submit?: boolean;
        replaceOuterFeePayer?: boolean;
    },
    log?: ClientLogger,
): Promise<RelayResponse> {
    const cfg = getActiveNetworkConfig();
    const srv = getRpcServer(cfg.rpcUrl);
    const txXdr = String(params.txXdr || '').trim();
    const validUntilLedger = Number(params.validUntilLedger);
    const shouldSubmit = params.submit !== false;

    if (!txXdr) {
        throw new Error('txXdr is required');
    }
    if (!Number.isInteger(validUntilLedger) || validUntilLedger < 0) {
        throw new Error('validUntilLedger must be a non-negative integer');
    }

    const rawTx = TransactionBuilder.fromXDR(txXdr, cfg.networkPassphrase) as Transaction;
    if (rawTx.operations.length !== 1 || rawTx.operations[0].type !== 'invokeHostFunction') {
        throw new Error('Transaction must contain a single invokeHostFunction operation');
    }
    const invokeOp = rawTx.operations[0];

    const authEntries = params.authEntriesXdr.map((b64) =>
        xdr.SorobanAuthorizationEntry.fromXDR(b64, 'base64'),
    );
    for (const signed of params.signedEntries) {
        const entry = authEntries[signed.index];
        if (!entry || entry.credentials().switch().name !== 'sorobanCredentialsAddress') {
            throw new Error(`Invalid signedEntries index ${signed.index}`);
        }
        if (!signed.signatureScVal) {
            throw new Error(`Missing signatureScVal for auth entry ${signed.index}`);
        }
        const creds = entry.credentials().address();
        creds.signatureExpirationLedger(validUntilLedger);
        creds.signature(xdr.ScVal.fromXDR(signed.signatureScVal, 'base64'));
    }

    const outer = shouldSubmit || params.replaceOuterFeePayer ? await resolveOuterFeePayer(log) : undefined;
    let txWithAuth: Transaction;

    if (params.replaceOuterFeePayer && outer) {
        const freshSource = await srv.getAccount(outer.publicKey);
        txWithAuth = new TransactionBuilder(freshSource, {
            fee: BASE_FEE,
            networkPassphrase: cfg.networkPassphrase,
        })
            .addOperation(
                Operation.invokeHostFunction({
                    source: invokeOp.source,
                    func: invokeOp.func,
                    auth: authEntries,
                }),
            )
            .setTimeout(120)
            .build();
    } else {
        const txWithAuthBuilder = TransactionBuilder.cloneFrom(rawTx, {
            fee: rawTx.fee,
            networkPassphrase: cfg.networkPassphrase,
        });
        txWithAuthBuilder.clearOperations();
        txWithAuthBuilder.addOperation(
            Operation.invokeHostFunction({
                source: invokeOp.source,
                func: invokeOp.func,
                auth: authEntries,
            }),
        );
        txWithAuth = txWithAuthBuilder.build();
    }

    log?.('info', 'Re-simulating transaction with attached ML-DSA proof (sim2)...');
    const sim2 = await srv.simulateTransaction(txWithAuth);
    if (!rpc.Api.isSimulationSuccess(sim2)) {
        throw new Error(`Re-simulation failed: ${'error' in sim2 ? sim2.error : 'unknown error'}`);
    }

    const assembled = rpc.assembleTransaction(txWithAuth, sim2).build();
    log?.('ok', `Re-simulation succeeded (${assembled.fee} stroops fee)`);
    if (!shouldSubmit) {
        return {
            preparedXdr: assembled.toXDR(),
            feeStroops: assembled.fee,
            feeXlm: formatUnits(BigInt(assembled.fee), 7),
        };
    }

    const resolvedOuter = outer ?? (await resolveOuterFeePayer(log));
    log?.('info', `Submitting to ${cfg.label} WASM-gated sponsor (${resolvedOuter.publicKey})...`);
    const sponsored = await submitSponsoredXdr(activeSponsorUrl, cfg.id, assembled.toXDR());
    return {
        txHash: sponsored.txHash,
        explorerUrl: sponsored.explorerUrl || `${cfg.explorerBase}/tx/${sponsored.txHash}`,
        ledger: sponsored.ledger,
        feeStroops: assembled.fee,
        feeXlm: formatUnits(BigInt(assembled.fee), 7),
    };
}

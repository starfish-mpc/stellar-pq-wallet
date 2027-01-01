import StellarSdkDefault, * as StellarSdkNs from '@stellar/stellar-sdk';
import type { Transaction, xdr as XdrTypes } from '@stellar/stellar-sdk';
import { jsonResponse } from './core.js';

const sdk = ((StellarSdkDefault as any)?.Keypair ? StellarSdkDefault : StellarSdkNs) as typeof StellarSdkNs;
const { Address, Asset, BASE_FEE, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, rpc, xdr } = sdk;

export const V1_ALLOWED_WASM_HASH = 'd911afe4ce44478107daca7a0641a726e98f17aa4d93f86fe661653329d0631f';
export const V2_ALLOWED_WASM_HASH = '3b84d999ae41f11b15fbd8b1afc4d843fd4281598bae8943d69e57caf3ebb920';
export const DEFAULT_ALLOWED_WASM_HASH = V2_ALLOWED_WASM_HASH;
export const DEFAULT_ALLOWED_WASM_HASHES: readonly string[] = [
    V2_ALLOWED_WASM_HASH,
    V1_ALLOWED_WASM_HASH,
];
export const DEFAULT_MAINNET_RPC_URL = 'https://mainnet.sorobanrpc.com';
export const DEFAULT_TESTNET_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_MAX_FEE_STROOPS = 30_000_000;
export const DEFAULT_TESTNET_MAX_FEE_STROOPS = 0; // 0 = no per-tx cap on Testnet
export const DEFAULT_DAILY_LIMIT = 200;
export const DEFAULT_TESTNET_DAILY_LIMIT = 2_000;
export const DEFAULT_MAX_FUND_XLM = 25;

export function parseAllowedWasmHashes(raw?: string | readonly string[]): string[] {
    const items = Array.isArray(raw)
        ? raw
        : typeof raw === 'string'
          ? raw.split(',')
          : [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of items) {
        const clean = String(item || '').trim().toLowerCase();
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        out.push(clean);
    }
    return out.length > 0 ? out : [...DEFAULT_ALLOWED_WASM_HASHES];
}

export type SponsorNetwork = 'public' | 'testnet';

export type SponsorSecretStore = {
    get(key: string): Promise<string | null>;
    set(key: string, val: string): Promise<void>;
};

export type SponsorEnvConfig = {
    secret?: string;
    rpcUrl?: string;
    allowedWasmHash?: string;
    allowedWasmHashes?: string | string[];
    maxFeeStroops?: number;
    dailyLimit?: number;
};

export function normalizeSponsorNetwork(raw?: string | null): SponsorNetwork {
    const lower = (raw || '').trim().toLowerCase();
    if (
        lower === 'testnet' ||
        lower === 'stellar:testnet' ||
        lower === Networks.TESTNET.toLowerCase()
    ) {
        return 'testnet';
    }
    return 'public';
}

export function getNetworkPassphrase(network: SponsorNetwork): string {
    return network === 'testnet' ? Networks.TESTNET : Networks.PUBLIC;
}

export function getDefaultRpcUrl(network: SponsorNetwork): string {
    return network === 'testnet' ? DEFAULT_TESTNET_RPC_URL : DEFAULT_MAINNET_RPC_URL;
}

function bytesToHex(bytes: Uint8Array): string {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}

function errorResponse(message: string, status = 400): Response {
    return jsonResponse({ error: message }, status);
}

export async function fetchContractInstanceWasmHash(
    rpcServer: InstanceType<typeof rpc.Server>,
    contractId: string,
): Promise<string | null> {
    const ledgerKey = xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
            contract: new Address(contractId).toScAddress(),
            key: xdr.ScVal.scvLedgerKeyContractInstance(),
            durability: xdr.ContractDataDurability.persistent(),
        }),
    );

    const res = await rpcServer.getLedgerEntries(ledgerKey);
    const entry = res.entries?.[0];
    if (!entry) {
        return null;
    }

    const contractData = entry.val.contractData();
    const val = contractData.val();
    if (val.switch().name !== 'scvContractInstance') {
        return null;
    }

    const executable = val.instance().executable();
    if (executable.switch().name !== 'contractExecutableWasm') {
        return null;
    }

    return bytesToHex(Uint8Array.from(executable.wasmHash())).toLowerCase();
}

export async function validateSponsoredTransaction(
    txXdr: string,
    opts: {
        networkPassphrase: string;
        feePayerPublicKey: string;
        allowedWasmHash?: string;
        allowedWasmHashes?: string[];
        maxFeeStroops: number;
        resolveContractWasmHash: (contractId: string) => Promise<string | null>;
    },
): Promise<{
    tx: Transaction;
    kind: 'create_pq_account' | 'invoke_pq_account';
    authContracts: string[];
    feeStroops: string;
}> {
    const parsed = TransactionBuilder.fromXDR(txXdr.trim(), opts.networkPassphrase);
    if (!('operations' in parsed) || 'innerTransaction' in parsed) {
        throw new Error('FeeBump transactions are not supported by sponsor');
    }
    const tx = parsed as Transaction;

    const feeBig = BigInt(tx.fee);
    if (feeBig <= 0n || (opts.maxFeeStroops > 0 && feeBig > BigInt(opts.maxFeeStroops))) {
        throw new Error(
            `Transaction fee ${tx.fee} stroops exceeds sponsor limit (${opts.maxFeeStroops} stroops)`,
        );
    }

    if (tx.operations.length !== 1) {
        throw new Error('Sponsored transaction must contain exactly 1 operation');
    }

    const op = tx.operations[0];
    if (op.type !== 'invokeHostFunction') {
        throw new Error(`Unsupported operation type '${op.type}'; only invokeHostFunction is allowed`);
    }
    if (op.source) {
        throw new Error('Operation source overrides are not allowed on sponsored transactions');
    }

    const allowedHashes = parseAllowedWasmHashes(
        opts.allowedWasmHashes && opts.allowedWasmHashes.length > 0
            ? opts.allowedWasmHashes
            : opts.allowedWasmHash,
    );
    const allowedSet = new Set(allowedHashes);
    const allowedDisplay = allowedHashes.join(', ');
    const func: XdrTypes.HostFunction = op.func;
    const authEntries: XdrTypes.SorobanAuthorizationEntry[] = op.auth ?? [];
    const fnSwitch = func.switch().name;

    if (
        fnSwitch === 'hostFunctionTypeCreateContract' ||
        fnSwitch === 'hostFunctionTypeCreateContractV2'
    ) {
        const args =
            fnSwitch === 'hostFunctionTypeCreateContractV2'
                ? func.createContractV2()
                : func.createContract();

        const executable = args.executable();
        if (executable.switch().name !== 'contractExecutableWasm') {
            throw new Error('Sponsored contract deployment must deploy a WASM executable');
        }
        const wasmHash = bytesToHex(Uint8Array.from(executable.wasmHash())).toLowerCase();
        if (!allowedSet.has(wasmHash)) {
            throw new Error(
                `WASM hash '${wasmHash}' is not approved for sponsorship (expected one of: ${allowedDisplay})`,
            );
        }

        const preimage = args.contractIdPreimage();
        if (preimage.switch().name !== 'contractIdPreimageFromAddress') {
            throw new Error('Sponsored contract deployment must derive ID from deployer address');
        }
        const deployerAddr = Address.fromScAddress(preimage.fromAddress().address()).toString();
        if (deployerAddr !== opts.feePayerPublicKey) {
            throw new Error(
                `Contract deployment preimage address (${deployerAddr}) must match sponsor ${opts.feePayerPublicKey}`,
            );
        }
        const opSaltHex = bytesToHex(Uint8Array.from(preimage.fromAddress().salt()));

        if (authEntries.length > 1) {
            throw new Error('Sponsored account deployment may attach at most 1 self-deploy authorization entry');
        }

        if (authEntries.length === 1) {
            const entry = authEntries[0];
            if (entry.credentials().switch().name !== 'sorobanCredentialsSourceAccount') {
                throw new Error(
                    `Sponsored account deployment auth must use source-account credentials (got ${entry.credentials().switch().name})`,
                );
            }

            const rootInv = entry.rootInvocation();
            if ((rootInv.subInvocations() || []).length !== 0) {
                throw new Error('Sponsored account deployment auth must not contain sub-invocations');
            }

            const authFn = rootInv.function();
            const authFnSwitch = authFn.switch().name;
            if (
                authFnSwitch !== 'sorobanAuthorizedFunctionTypeCreateContractHostFn' &&
                authFnSwitch !== 'sorobanAuthorizedFunctionTypeCreateContractV2HostFn'
            ) {
                throw new Error(
                    `Sponsored account deployment auth must authorize CreateContract (got ${authFnSwitch})`,
                );
            }

            const authArgs =
                authFnSwitch === 'sorobanAuthorizedFunctionTypeCreateContractV2HostFn'
                    ? authFn.createContractV2HostFn()
                    : authFn.createContractHostFn();

            const authExec = authArgs.executable();
            if (authExec.switch().name !== 'contractExecutableWasm') {
                throw new Error('Sponsored deployment auth must reference a WASM executable');
            }
            const authWasmHash = bytesToHex(Uint8Array.from(authExec.wasmHash())).toLowerCase();
            if (!allowedSet.has(authWasmHash)) {
                throw new Error(
                    `Sponsored deployment auth WASM hash '${authWasmHash}' is not approved (expected one of: ${allowedDisplay})`,
                );
            }

            const authPreimage = authArgs.contractIdPreimage();
            if (authPreimage.switch().name !== 'contractIdPreimageFromAddress') {
                throw new Error('Sponsored deployment auth must derive ID from deployer address');
            }
            const authDeployer = Address.fromScAddress(authPreimage.fromAddress().address()).toString();
            if (authDeployer !== opts.feePayerPublicKey) {
                throw new Error(
                    `Sponsored deployment auth deployer (${authDeployer}) must match sponsor ${opts.feePayerPublicKey}`,
                );
            }
            const authSaltHex = bytesToHex(Uint8Array.from(authPreimage.fromAddress().salt()));
            if (authSaltHex !== opSaltHex) {
                throw new Error('Sponsored deployment auth salt does not match operation salt');
            }

            const bothV2 =
                fnSwitch === 'hostFunctionTypeCreateContractV2' &&
                authFnSwitch === 'sorobanAuthorizedFunctionTypeCreateContractV2HostFn';
            const bothV1 =
                fnSwitch === 'hostFunctionTypeCreateContract' &&
                authFnSwitch === 'sorobanAuthorizedFunctionTypeCreateContractHostFn';
            if ((bothV2 || bothV1) && bytesToHex(Uint8Array.from(authArgs.toXDR())) !== bytesToHex(Uint8Array.from(args.toXDR()))) {
                throw new Error('Sponsored deployment auth payload does not match operation host function');
            }
        }

        return {
            tx,
            kind: 'create_pq_account',
            authContracts: [],
            feeStroops: tx.fee,
        };
    }

    if (fnSwitch === 'hostFunctionTypeInvokeContract') {
        if (authEntries.length === 0) {
            throw new Error(
                'Sponsored invokeContract must authorize at least one approved PqAccountContract C... address',
            );
        }

        const uniqueContracts: string[] = [];
        const seen = new Set<string>();

        for (const entry of authEntries) {
            if (entry.credentials().switch().name !== 'sorobanCredentialsAddress') {
                throw new Error(
                    `Forbidden credentials type '${entry.credentials().switch().name}'; source-account credentials are not allowed`,
                );
            }
            const addr = Address.fromScAddress(entry.credentials().address().address()).toString();
            if (addr === opts.feePayerPublicKey) {
                throw new Error('Sponsor fee-payer address cannot appear in authorization entries');
            }
            if (!addr.startsWith('C')) {
                throw new Error(`Only C... smart accounts may be authorized (got ${addr})`);
            }
            if (!seen.has(addr)) {
                seen.add(addr);
                uniqueContracts.push(addr);
            }
        }

        for (const contractId of uniqueContracts) {
            const wasmHash = await opts.resolveContractWasmHash(contractId);
            if (!wasmHash || !allowedSet.has(wasmHash.toLowerCase())) {
                throw new Error(
                    `Contract ${contractId} is not an approved PqAccountContract WASM (found ${wasmHash ?? 'none'})`,
                );
            }
        }

        return {
            tx,
            kind: 'invoke_pq_account',
            authContracts: uniqueContracts,
            feeStroops: tx.fee,
        };
    }

    throw new Error(`Unsupported Soroban host function '${fnSwitch}' for sponsorship`);
}

function extractSorobanData(tx: Transaction): XdrTypes.SorobanTransactionData | undefined {
    try {
        const ext = tx.toEnvelope().v1().tx().ext();
        if (ext.switch() === 1) {
            return ext.sorobanData();
        }
    } catch {
        // Ignore if not V1 envelope
    }
    return undefined;
}

function parseXlmToStroops(amount: string): bigint {
    const trimmed = amount.trim();
    const match = trimmed.match(/^(\d+)(?:\.(\d{1,7}))?$/);
    if (!match) {
        throw new Error(`Invalid XLM amount '${amount}' (expected up to 7 decimals)`);
    }
    return BigInt(match[1]) * 10_000_000n + BigInt((match[2] || '').padEnd(7, '0'));
}

class HttpSponsorError extends Error {
    readonly status: number;
    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

export function createSponsorHandler(
    resolveConfig: (network: SponsorNetwork) => SponsorEnvConfig,
    opts?: {
        wasmCache?: {
            get(key: string): Promise<string | null>;
            set(key: string, val: string): Promise<void>;
        };
        secretStore?: SponsorSecretStore;
        autoFundTestnet?: boolean;
        resolveContractWasmHash?: (network: SponsorNetwork, contractId: string) => Promise<string | null>;
        onSponsorTx?: (info: {
            network: SponsorNetwork;
            kind: string;
            txHash: string;
            feeStroops: string;
        }) => void;
    },
) {
    const memoryWasmCache = new Map<string, string>();
    const memorySecretCache = new Map<string, string>();
    const testnetFundedKeys = new Set<string>();
    const dailyCounters = new Map<string, number>();
    let txQueue: Promise<unknown> = Promise.resolve();

    function enqueue<T>(fn: () => Promise<T>): Promise<T> {
        const next = txQueue.then(fn, fn);
        txQueue = next.catch(() => {});
        return next;
    }

    function getDayKey(network: SponsorNetwork): string {
        return `${network}:${new Date().toISOString().slice(0, 10)}`;
    }

    function resolveSettings(network: SponsorNetwork) {
        const cfg = resolveConfig(network);
        const secret = cfg.secret?.trim() || '';
        const rpcUrl = cfg.rpcUrl?.trim() || getDefaultRpcUrl(network);
        const allowedWasmHashes = parseAllowedWasmHashes(
            cfg.allowedWasmHashes ?? cfg.allowedWasmHash,
        );
        const defaultMaxFee =
            network === 'testnet' ? DEFAULT_TESTNET_MAX_FEE_STROOPS : DEFAULT_MAX_FEE_STROOPS;
        const maxFeeStroops =
            Number.isFinite(cfg.maxFeeStroops) && (cfg.maxFeeStroops ?? 0) > 0
                ? Number(cfg.maxFeeStroops)
                : defaultMaxFee;
        const defaultDailyLimit =
            network === 'testnet' ? DEFAULT_TESTNET_DAILY_LIMIT : DEFAULT_DAILY_LIMIT;
        const dailyLimit =
            Number.isFinite(cfg.dailyLimit) && (cfg.dailyLimit ?? 0) > 0
                ? Number(cfg.dailyLimit)
                : defaultDailyLimit;
        const validSecret = Boolean(secret && StrKey.isValidEd25519SecretSeed(secret));
        return {
            secret,
            validSecret,
            rpcUrl,
            networkPassphrase: getNetworkPassphrase(network),
            allowedWasmHash: allowedWasmHashes[0],
            allowedWasmHashes,
            maxFeeStroops,
            dailyLimit,
        };
    }

    async function resolveFeePayerKeypair(
        network: SponsorNetwork,
        settings: ReturnType<typeof resolveSettings>,
    ): Promise<ReturnType<typeof Keypair.fromSecret> | null> {
        if (settings.validSecret) {
            return Keypair.fromSecret(settings.secret);
        }
        if (network !== 'testnet') {
            return null;
        }
        const storeKey = 'sponsor:testnet-secret';
        let saved = memorySecretCache.get(storeKey) ?? (await opts?.secretStore?.get(storeKey)) ?? null;
        if (saved && StrKey.isValidEd25519SecretSeed(saved)) {
            memorySecretCache.set(storeKey, saved);
            return Keypair.fromSecret(saved);
        }
        const kp = Keypair.random();
        const generated = kp.secret();
        memorySecretCache.set(storeKey, generated);
        await opts?.secretStore?.set(storeKey, generated);
        return kp;
    }

    async function ensureTestnetAccountFunded(
        rpcServer: InstanceType<typeof rpc.Server>,
        publicKey: string,
    ): Promise<void> {
        if (testnetFundedKeys.has(publicKey) || opts?.autoFundTestnet === false) {
            return;
        }
        try {
            await rpcServer.getAccount(publicKey);
            testnetFundedKeys.add(publicKey);
            return;
        } catch {
            // Not created on Testnet yet -> fund once via Friendbot
        }
        const resp = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`);
        if (!resp.ok) {
            throw new Error(`Testnet sponsor Friendbot funding failed (${resp.status}): ${await resp.text()}`);
        }
        testnetFundedKeys.add(publicKey);
    }

    async function makeWasmHashResolver(
        network: SponsorNetwork,
        rpcServer: InstanceType<typeof rpc.Server>,
        allowedSet: Set<string>,
    ) {
        return async (contractId: string): Promise<string | null> => {
            if (opts?.resolveContractWasmHash) {
                return opts.resolveContractWasmHash(network, contractId);
            }
            const cacheKey = `wasm:${network}:${contractId}`;
            const cached = memoryWasmCache.get(cacheKey) ?? (await opts?.wasmCache?.get(cacheKey)) ?? null;
            if (cached && allowedSet.has(cached.toLowerCase())) {
                memoryWasmCache.set(cacheKey, cached);
                return cached;
            }
            const fetched = await fetchContractInstanceWasmHash(rpcServer, contractId);
            if (fetched) {
                memoryWasmCache.set(cacheKey, fetched);
                await opts?.wasmCache?.set(cacheKey, fetched);
                return fetched;
            }
            return cached;
        };
    }

    return async function handleSponsor(req: Request): Promise<Response> {
        if (req.method === 'OPTIONS') {
            return new Response(null, {
                status: 204,
                headers: {
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
                    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Delete-Token',
                },
            });
        }

        const url = new URL(req.url);
        const pathname = url.pathname.replace(/\/+$/, '') || '/';

        try {
            if (req.method === 'GET' && pathname === '/api/sponsor/info') {
                const network = normalizeSponsorNetwork(url.searchParams.get('network'));
                const settings = resolveSettings(network);
                const dayKey = getDayKey(network);
                const dailyUsed = dailyCounters.get(dayKey) ?? 0;

                const feePayer = await resolveFeePayerKeypair(network, settings);
                if (!feePayer) {
                    return jsonResponse({
                        configured: false,
                        network,
                        networkPassphrase: settings.networkPassphrase,
                        rpcUrl: settings.rpcUrl,
                        allowedWasmHash: settings.allowedWasmHash,
                        allowedWasmHashes: settings.allowedWasmHashes,
                        maxFeeStroops: settings.maxFeeStroops,
                        dailyLimit: settings.dailyLimit,
                        dailyUsed,
                    });
                }

                if (network === 'testnet') {
                    const rpcServer = new rpc.Server(settings.rpcUrl, {
                        allowHttp: settings.rpcUrl.startsWith('http://'),
                    });
                    await ensureTestnetAccountFunded(rpcServer, feePayer.publicKey());
                }

                return jsonResponse({
                    configured: true,
                    network,
                    networkPassphrase: settings.networkPassphrase,
                    rpcUrl: settings.rpcUrl,
                    publicKey: feePayer.publicKey(),
                    allowedWasmHash: settings.allowedWasmHash,
                    allowedWasmHashes: settings.allowedWasmHashes,
                    maxFeeStroops: settings.maxFeeStroops,
                    dailyLimit: settings.dailyLimit,
                    dailyUsed,
                });
            }

            if (req.method === 'POST' && pathname === '/api/sponsor/submit') {
                const body = (await req.json().catch(() => null)) as Record<string, any> | null;
                if (!body || typeof body.txXdr !== 'string' || !body.txXdr.trim()) {
                    return errorResponse('txXdr is required', 400);
                }

                const network = normalizeSponsorNetwork(
                    (body.network as string | undefined) ?? url.searchParams.get('network'),
                );
                const settings = resolveSettings(network);
                const feePayer = await resolveFeePayerKeypair(network, settings);
                if (!feePayer) {
                    return errorResponse(
                        'Mainnet sponsor fee-payer is not configured (set MAINNET_FEE_PAYER_SECRET)',
                        503,
                    );
                }

                const dayKey = getDayKey(network);
                const usedToday = dailyCounters.get(dayKey) ?? 0;
                if (usedToday >= settings.dailyLimit) {
                    return errorResponse(
                        `Daily sponsor transaction limit reached (${settings.dailyLimit}/day)`,
                        429,
                    );
                }

                const result = await enqueue(async () => {
                    const rpcServer = new rpc.Server(settings.rpcUrl, {
                        allowHttp: settings.rpcUrl.startsWith('http://'),
                    });
                    if (network === 'testnet') {
                        await ensureTestnetAccountFunded(rpcServer, feePayer.publicKey());
                    }

                    const allowedSet = new Set(settings.allowedWasmHashes);
                    const resolveContractWasmHash = await makeWasmHashResolver(network, rpcServer, allowedSet);
                    const validated = await validateSponsoredTransaction(body.txXdr, {
                        networkPassphrase: settings.networkPassphrase,
                        feePayerPublicKey: feePayer.publicKey(),
                        allowedWasmHash: settings.allowedWasmHash,
                        allowedWasmHashes: settings.allowedWasmHashes,
                        maxFeeStroops: settings.maxFeeStroops,
                        resolveContractWasmHash,
                    });

                    const invokeOp = validated.tx.operations[0] as {
                        func: XdrTypes.HostFunction;
                        auth?: XdrTypes.SorobanAuthorizationEntry[];
                    };
                    const sorobanData = extractSorobanData(validated.tx);
                    const freshSource = await rpcServer.getAccount(feePayer.publicKey());

                    const rebuiltBuilder = new TransactionBuilder(freshSource, {
                        fee: validated.tx.fee,
                        networkPassphrase: settings.networkPassphrase,
                    })
                        .addOperation(
                            Operation.invokeHostFunction({
                                func: invokeOp.func,
                                auth: invokeOp.auth ?? [],
                            }),
                        )
                        .setTimeout(120);

                    if (sorobanData) {
                        rebuiltBuilder.setSorobanData(sorobanData);
                    }

                    let finalTx = rebuiltBuilder.build();
                    if (!sorobanData) {
                        const sim = await rpcServer.simulateTransaction(finalTx);
                        if (!rpc.Api.isSimulationSuccess(sim)) {
                            throw new Error(
                                `Sponsor simulation failed: ${'error' in sim ? sim.error : 'unknown error'}`,
                            );
                        }
                        finalTx = rpc.assembleTransaction(finalTx, sim).build();
                    }

                    if (settings.maxFeeStroops > 0 && BigInt(finalTx.fee) > BigInt(settings.maxFeeStroops)) {
                        throw new Error(
                            `Assembled fee ${finalTx.fee} stroops exceeds sponsor limit (${settings.maxFeeStroops} stroops)`,
                        );
                    }

                    finalTx.sign(feePayer);

                    const sent = await rpcServer.sendTransaction(finalTx);
                    if (sent.status === 'ERROR') {
                        throw new Error(
                            `Sponsor sendTransaction rejected: ${sent.errorResult?.toXDR('base64') ?? 'ERROR'}`,
                        );
                    }

                    for (let i = 0; i < 30; i++) {
                        const res = await rpcServer.getTransaction(sent.hash);
                        if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
                            dailyCounters.set(dayKey, (dailyCounters.get(dayKey) ?? 0) + 1);
                            const explorerBase =
                                network === 'public'
                                    ? 'https://stellar.expert/explorer/public'
                                    : 'https://stellar.expert/explorer/testnet';
                            opts?.onSponsorTx?.({
                                network,
                                kind: validated.kind,
                                txHash: sent.hash,
                                feeStroops: finalTx.fee,
                            });
                            return {
                                txHash: sent.hash,
                                ledger: res.ledger,
                                feeStroops: finalTx.fee,
                                explorerUrl: `${explorerBase}/tx/${sent.hash}`,
                                kind: validated.kind,
                            };
                        }
                        if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
                            throw new Error(
                                `Sponsored transaction ${sent.hash} failed: ${res.resultXdr.toXDR('base64')}`,
                            );
                        }
                        await new Promise((r) => setTimeout(r, 1000));
                    }

                    throw new Error(`Timed out waiting for sponsored transaction ${sent.hash}`);
                });

                return jsonResponse(result);
            }

            if (req.method === 'POST' && pathname === '/api/sponsor/fund') {
                const body = (await req.json().catch(() => null)) as Record<string, any> | null;
                if (!body) {
                    return errorResponse('Invalid JSON request body', 400);
                }

                const requestedNet = body.network !== undefined ? normalizeSponsorNetwork(String(body.network)) : 'testnet';
                if (requestedNet !== 'testnet') {
                    return errorResponse('Faucet funding is Testnet-only', 400);
                }

                const contractId = String(body.contractId || '').trim();
                if (!StrKey.isValidContract(contractId)) {
                    return errorResponse('contractId must be a valid C... smart account address', 400);
                }

                const amountXlm = body.amountXlm !== undefined ? String(body.amountXlm).trim() : '10';
                const stroops = parseXlmToStroops(amountXlm);
                const maxFundStroops = BigInt(DEFAULT_MAX_FUND_XLM) * 10_000_000n;
                if (stroops <= 0n || stroops > maxFundStroops) {
                    return errorResponse(
                        `amountXlm must be between 0.0000001 and ${DEFAULT_MAX_FUND_XLM} XLM`,
                        400,
                    );
                }

                const settings = resolveSettings('testnet');
                const feePayer = await resolveFeePayerKeypair('testnet', settings);
                if (!feePayer) {
                    return errorResponse('Testnet sponsor fee-payer unavailable', 503);
                }

                const dayKey = getDayKey('testnet');
                const usedToday = dailyCounters.get(dayKey) ?? 0;
                if (usedToday >= settings.dailyLimit) {
                    return errorResponse(
                        `Daily sponsor transaction limit reached (${settings.dailyLimit}/day)`,
                        429,
                    );
                }

                const result = await enqueue(async () => {
                    const rpcServer = new rpc.Server(settings.rpcUrl, {
                        allowHttp: settings.rpcUrl.startsWith('http://'),
                    });
                    await ensureTestnetAccountFunded(rpcServer, feePayer.publicKey());

                    const allowedSet = new Set(settings.allowedWasmHashes);
                    const resolveContractWasmHash = await makeWasmHashResolver('testnet', rpcServer, allowedSet);
                    const wasmHash = await resolveContractWasmHash(contractId);
                    if (!wasmHash || !allowedSet.has(wasmHash.toLowerCase())) {
                        throw new HttpSponsorError(
                            `Only approved PqAccountContract instances can be funded (found ${wasmHash ?? 'none'})`,
                            403,
                        );
                    }

                    const xlmSac = Asset.native().contractId(Networks.TESTNET);
                    const freshSource = await rpcServer.getAccount(feePayer.publicKey());
                    const raw = new TransactionBuilder(freshSource, {
                        fee: BASE_FEE,
                        networkPassphrase: Networks.TESTNET,
                    })
                        .addOperation(
                            Operation.invokeContractFunction({
                                contract: xlmSac,
                                function: 'transfer',
                                args: [
                                    new Address(feePayer.publicKey()).toScVal(),
                                    new Address(contractId).toScVal(),
                                    nativeToScVal(stroops, { type: 'i128' }),
                                ],
                            }),
                        )
                        .setTimeout(60)
                        .build();

                    const sim = await rpcServer.simulateTransaction(raw);
                    if (!rpc.Api.isSimulationSuccess(sim)) {
                        throw new Error(
                            `Funding simulation failed: ${'error' in sim ? sim.error : 'unknown error'}`,
                        );
                    }

                    const assembled = rpc.assembleTransaction(raw, sim).build();
                    if (settings.maxFeeStroops > 0 && BigInt(assembled.fee) > BigInt(settings.maxFeeStroops)) {
                        throw new Error(
                            `Funding fee ${assembled.fee} stroops exceeds sponsor limit (${settings.maxFeeStroops} stroops)`,
                        );
                    }
                    assembled.sign(feePayer);

                    const sent = await rpcServer.sendTransaction(assembled);
                    if (sent.status === 'ERROR') {
                        throw new Error(
                            `Funding sendTransaction rejected: ${sent.errorResult?.toXDR('base64') ?? 'ERROR'}`,
                        );
                    }

                    for (let i = 0; i < 30; i++) {
                        const res = await rpcServer.getTransaction(sent.hash);
                        if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
                            dailyCounters.set(dayKey, (dailyCounters.get(dayKey) ?? 0) + 1);
                            opts?.onSponsorTx?.({
                                network: 'testnet',
                                kind: 'fund_testnet_pq_account',
                                txHash: sent.hash,
                                feeStroops: assembled.fee,
                            });
                            return {
                                txHash: sent.hash,
                                ledger: res.ledger,
                                amountXlm,
                                feeStroops: assembled.fee,
                                explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sent.hash}`,
                            };
                        }
                        if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
                            throw new Error(
                                `Funding transaction ${sent.hash} failed: ${res.resultXdr.toXDR('base64')}`,
                            );
                        }
                        await new Promise((r) => setTimeout(r, 1000));
                    }

                    throw new Error(`Timed out waiting for funding transaction ${sent.hash}`);
                });

                return jsonResponse(result);
            }

            return errorResponse('Not found', 404);
        } catch (err: any) {
            const status = err instanceof HttpSponsorError ? err.status : 400;
            return errorResponse(err?.message || 'Sponsor request failed', status);
        }
    };
}

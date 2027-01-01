import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { base64 } from '@scure/base';
import {
    createSignedKemBinding,
    encodePqSignatureEntries,
    fetchContractOnChainPolicy,
    ML_KEM_1024_EK_BYTES,
    normalizeStellarNetworkId,
    signAuthEntryWithAccount,
    unwrapProposalKeyWithAccount,
    type DecodedAuthEntrySummary,
    type PqKeyType,
    type StellarNetworkId,
    type StoredPqAccount,
} from './pq.js';
import { setActionBadge } from './webext.js';

export type RelayPeerBinding = {
    roomId: string;
    keyId: string;
    keyType: string;
    kemEkBase64: string;
    bindingSignatureBase64: string;
    label?: string;
    updatedAt: number;
};

export type RelayKeyEnvelope = {
    recipientKeyId: string;
    kemCtBase64: string;
    wrappedKeyBase64: string;
    createdAt: number;
};

export type RelayEncryptedSignature = {
    senderKeyId: string;
    ciphertextBase64: string;
    createdAt: number;
};

export type RelayProposal = {
    id: string;
    roomId: string;
    ciphertextBase64: string;
    envelopes: Record<string, RelayKeyEnvelope>;
    signatures: Record<string, RelayEncryptedSignature>;
    receiptCiphertextBase64?: string;
    deleteTokenHash?: string;
    createdAt: number;
    updatedAt: number;
};

export type RelayRoomState = {
    roomId: string;
    peers: RelayPeerBinding[];
    proposals: RelayProposal[];
};

export type RelayWsStatus = 'idle' | 'connecting' | 'connected' | 'disconnected';

export type OnChainSignerInfo = {
    keyIdHex: string;
    keyType: PqKeyType;
    publicKeyBytes: number;
    publicKeyHex: string;
};

export type OnChainPolicy = {
    threshold: number;
    signers: OnChainSignerInfo[];
};

export type VerifiedPeerKem = {
    keyId: string;
    keyType: PqKeyType;
    kemEk: Uint8Array;
    kemEkBase64: string;
    label?: string;
    updatedAt: number;
};

export type AuthProposalPlaintext = {
    version: 2;
    contractId: string;
    network: StellarNetworkId;
    threshold: number;
    signerCount: number;
    authEntryBase64: string;
    networkPassphrase?: string;
    origin?: string;
    hostname?: string;
    title?: string;
    decoded?: DecodedAuthEntrySummary;
    createdByKeyId: string;
    createdByLabel?: string;
    createdAt: number;
};

export type AuthProposalSignature = {
    signerKeyId: string;
    signerKeyType: PqKeyType;
    signatureHex: string;
    signedAt: number;
    signerLabel?: string;
};

export type PublicMultisigProposal =
    | {
          unlocked: true;
          id: string;
          roomId: string;
          contractId: string;
          accountId: string;
          accountName: string;
          network: StellarNetworkId;
          threshold: number;
          signerCount: number;
          createdByKeyId: string;
          createdByLabel?: string;
          isProposer: boolean;
          waitingLocally: boolean;
          alreadySignedByMe: boolean;
          origin?: string;
          hostname?: string;
          title?: string;
          decoded?: DecodedAuthEntrySummary;
          authEntryBase64: string;
          networkPassphrase?: string;
          validSignatures: Array<{
              signerKeyId: string;
              signerKeyType: PqKeyType;
              signerLabel?: string;
              signedAt: number;
          }>;
          envelopeCount: number;
          createdAt: number;
      }
    | {
          unlocked: false;
          id: string;
          roomId: string;
          contractId: string;
          accountId: string;
          accountName: string;
          network: StellarNetworkId;
          envelopeCount: number;
          signatureCount: number;
          createdAt: number;
      };

export type PublicRoomStatus = {
    contractId: string;
    roomId: string;
    wsStatus: RelayWsStatus;
    verifiedPeerCount: number;
    signerCount: number;
    threshold: number;
    error?: string;
};

export type ResolvedMultisigAuthResult = {
    signature: string;
    signatureScVal: string;
    keyType: PqKeyType;
    keyId: string;
    signerAddress: string;
    signatureCount: number;
    threshold: number;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const ROOM_DOMAIN = encoder.encode('starfish-pq-relay-room-v1');
const KEM_BIND_DOMAIN = encoder.encode('starfish-pq-kem-bind-v1');
const KEM_WRAP_DOMAIN = encoder.encode('starfish-pq-wrap-v1');
const DELETE_TOKEN_DOMAIN = encoder.encode('starfish-pq-delete-v1');

const POLICY_CACHE_TTL_MS = 60_000;
const PROPOSER_TIMEOUT_MS = 15 * 60 * 1000;
const PROPOSER_FALLBACK_POLL_MS = 10_000;

const ML_DSA_VERIFY: Record<PqKeyType, { verify(sig: Uint8Array, msg: Uint8Array, pk: Uint8Array): boolean }> = {
    'ml-dsa-44': ml_dsa44,
    'ml-dsa-65': ml_dsa65,
    'ml-dsa-87': ml_dsa87,
};

export function computeRelayRoomId(contractId: string): string {
    return bytesToHex(sha256(concatBytes(ROOM_DOMAIN, encoder.encode(contractId.trim()))));
}

export function generateProposalId(): string {
    return bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
}

export function generateProposalKey(): Uint8Array {
    return crypto.getRandomValues(new Uint8Array(32));
}

export function verifyPeerKemBinding(
    contractId: string,
    binding: Pick<
        RelayPeerBinding,
        'keyId' | 'keyType' | 'kemEkBase64' | 'bindingSignatureBase64' | 'label' | 'updatedAt'
    >,
    onChainSigners: OnChainSignerInfo[],
): VerifiedPeerKem | null {
    try {
        const keyId = String(binding.keyId || '').trim().toLowerCase();
        const keyType = String(binding.keyType || '').trim().toLowerCase() as PqKeyType;
        const signer = onChainSigners.find((s) => s.keyIdHex.toLowerCase() === keyId);
        if (!signer || signer.keyType !== keyType) {
            return null;
        }
        const alg = ML_DSA_VERIFY[keyType];
        if (!alg) {
            return null;
        }
        const kemEk = base64.decode(String(binding.kemEkBase64 || '').trim());
        if (kemEk.length !== ML_KEM_1024_EK_BYTES) {
            return null;
        }
        const sig = base64.decode(String(binding.bindingSignatureBase64 || '').trim());
        const digest = sha256(concatBytes(KEM_BIND_DOMAIN, encoder.encode(contractId.trim()), kemEk));
        const pk = hexToBytes(signer.publicKeyHex);
        if (!alg.verify(sig, digest, pk)) {
            return null;
        }
        return {
            keyId,
            keyType,
            kemEk,
            kemEkBase64: binding.kemEkBase64,
            ...(binding.label ? { label: binding.label } : {}),
            updatedAt: binding.updatedAt || Date.now(),
        };
    } catch {
        return null;
    }
}

export function wrapProposalKeyForPeer(
    proposalKey: Uint8Array,
    peerKemEk: Uint8Array,
    roomId: string,
    proposalId: string,
    recipientKeyId: string,
): Omit<RelayKeyEnvelope, 'createdAt'> {
    if (proposalKey.length !== 32) {
        throw new Error(`proposalKey must be 32 bytes (got ${proposalKey.length})`);
    }
    if (peerKemEk.length !== ML_KEM_1024_EK_BYTES) {
        throw new Error(`peerKemEk must be ${ML_KEM_1024_EK_BYTES} bytes (got ${peerKemEk.length})`);
    }
    const { cipherText, sharedSecret } = ml_kem1024.encapsulate(peerKemEk);
    const wrapKey = sha256(concatBytes(KEM_WRAP_DOMAIN, sharedSecret));
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const aad = encoder.encode(
        `wrap:${roomId.toLowerCase()}:${proposalId.toLowerCase()}:${recipientKeyId.toLowerCase()}`,
    );
    const ciphertext = chacha20poly1305(wrapKey, nonce, aad).encrypt(proposalKey);
    return {
        recipientKeyId: recipientKeyId.toLowerCase(),
        kemCtBase64: base64.encode(cipherText),
        wrappedKeyBase64: base64.encode(concatBytes(nonce, ciphertext)),
    };
}

function sealJson(key: Uint8Array, payload: unknown, aadText: string): string {
    if (key.length !== 32) {
        throw new Error(`AEAD key must be 32 bytes (got ${key.length})`);
    }
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = encoder.encode(JSON.stringify(payload));
    const ct = chacha20poly1305(key, nonce, encoder.encode(aadText)).encrypt(plaintext);
    return base64.encode(concatBytes(nonce, ct));
}

function openJson<T>(key: Uint8Array, ciphertextBase64: string, aadText: string): T {
    if (key.length !== 32) {
        throw new Error(`AEAD key must be 32 bytes (got ${key.length})`);
    }
    const raw = base64.decode(ciphertextBase64.trim());
    if (raw.length < 12 + 16) {
        throw new Error('Malformed AEAD ciphertext');
    }
    const nonce = raw.slice(0, 12);
    const ct = raw.slice(12);
    const plaintext = chacha20poly1305(key, nonce, encoder.encode(aadText)).decrypt(ct);
    return JSON.parse(decoder.decode(plaintext)) as T;
}

export function encryptAuthProposalBody(
    proposalKey: Uint8Array,
    plaintext: AuthProposalPlaintext,
    roomId: string,
    proposalId: string,
): string {
    return sealJson(proposalKey, plaintext, `proposal:${roomId.toLowerCase()}:${proposalId.toLowerCase()}`);
}

export function decryptAuthProposalBody(
    proposalKey: Uint8Array,
    ciphertextBase64: string,
    roomId: string,
    proposalId: string,
): AuthProposalPlaintext {
    return openJson<AuthProposalPlaintext>(
        proposalKey,
        ciphertextBase64,
        `proposal:${roomId.toLowerCase()}:${proposalId.toLowerCase()}`,
    );
}

export function encryptAuthSignatureBlob(
    proposalKey: Uint8Array,
    sig: AuthProposalSignature,
    roomId: string,
    proposalId: string,
    senderKeyId: string,
): string {
    return sealJson(
        proposalKey,
        sig,
        `sig:${roomId.toLowerCase()}:${proposalId.toLowerCase()}:${senderKeyId.toLowerCase()}`,
    );
}

export function decryptAuthSignatureBlob(
    proposalKey: Uint8Array,
    ciphertextBase64: string,
    roomId: string,
    proposalId: string,
    senderKeyId: string,
): AuthProposalSignature {
    return openJson<AuthProposalSignature>(
        proposalKey,
        ciphertextBase64,
        `sig:${roomId.toLowerCase()}:${proposalId.toLowerCase()}:${senderKeyId.toLowerCase()}`,
    );
}

export function deriveProposalDeleteToken(
    proposalKey: Uint8Array,
    roomId: string,
    proposalId: string,
): string {
    if (proposalKey.length !== 32) {
        throw new Error(`proposalKey must be 32 bytes (got ${proposalKey.length})`);
    }
    return bytesToHex(
        sha256(
            concatBytes(
                DELETE_TOKEN_DOMAIN,
                proposalKey,
                encoder.encode(`:${roomId.toLowerCase()}:${proposalId.toLowerCase()}`),
            ),
        ),
    );
}

export function hashDeleteToken(deleteToken: string): string {
    return bytesToHex(sha256(encoder.encode(deleteToken.trim())));
}

export function verifyAuthEntrySignature(
    authEntryBase64: string,
    sig: AuthProposalSignature,
    expectedSenderKeyId: string,
    onChainSigners: OnChainSignerInfo[],
): boolean {
    try {
        const expected = expectedSenderKeyId.trim().toLowerCase();
        const signerKeyId = String(sig.signerKeyId || '').trim().toLowerCase();
        if (signerKeyId !== expected) {
            return false;
        }
        const onChain = onChainSigners.find((s) => s.keyIdHex.toLowerCase() === signerKeyId);
        if (!onChain || onChain.keyType !== sig.signerKeyType) {
            return false;
        }
        const alg = ML_DSA_VERIFY[sig.signerKeyType];
        if (!alg || !authEntryBase64.trim()) {
            return false;
        }
        const pk = hexToBytes(onChain.publicKeyHex);
        const digest = sha256(base64.decode(authEntryBase64.trim()));
        const sigBytes = hexToBytes(sig.signatureHex);
        return alg.verify(sigBytes, digest, pk);
    } catch {
        return false;
    }
}

async function relayFetch<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
    const cleanBase = baseUrl.trim().replace(/\/+$/, '');
    const res = await fetch(`${cleanBase}${path}`, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data?.error || `Blind relay HTTP ${res.status}`);
    }
    return data as T;
}

export async function getRelayRoomState(baseUrl: string, roomId: string): Promise<RelayRoomState> {
    return relayFetch<RelayRoomState>(baseUrl, `/api/rooms/${encodeURIComponent(roomId)}/state`);
}

export async function publishPeerKemBinding(
    baseUrl: string,
    roomId: string,
    binding: {
        keyId: string;
        keyType: string;
        kemEkBase64: string;
        bindingSignatureBase64: string;
        label?: string;
    },
): Promise<RelayPeerBinding> {
    const data = await relayFetch<{ peer: RelayPeerBinding }>(
        baseUrl,
        `/api/rooms/${encodeURIComponent(roomId)}/peers`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(binding),
        },
    );
    return data.peer;
}

export async function createRelayProposal(
    baseUrl: string,
    roomId: string,
    body: {
        id: string;
        ciphertextBase64: string;
        envelopes: Array<Omit<RelayKeyEnvelope, 'createdAt'>>;
        deleteTokenHash?: string;
        initialSignature?: {
            senderKeyId: string;
            ciphertextBase64: string;
        };
    },
): Promise<RelayProposal> {
    const data = await relayFetch<{ proposal: RelayProposal }>(
        baseUrl,
        `/api/rooms/${encodeURIComponent(roomId)}/proposals`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        },
    );
    return data.proposal;
}

export async function addRelayProposalEnvelopes(
    baseUrl: string,
    roomId: string,
    proposalId: string,
    envelopes: Array<Omit<RelayKeyEnvelope, 'createdAt'>>,
): Promise<{ proposal: RelayProposal; added: number }> {
    return relayFetch<{ proposal: RelayProposal; added: number }>(
        baseUrl,
        `/api/rooms/${encodeURIComponent(roomId)}/proposals/${encodeURIComponent(proposalId)}/envelopes`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ envelopes }),
        },
    );
}

export async function addRelayProposalSignature(
    baseUrl: string,
    roomId: string,
    proposalId: string,
    signature: {
        senderKeyId: string;
        ciphertextBase64: string;
    },
): Promise<RelayProposal> {
    const data = await relayFetch<{ proposal: RelayProposal }>(
        baseUrl,
        `/api/rooms/${encodeURIComponent(roomId)}/proposals/${encodeURIComponent(proposalId)}/signatures`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ signature }),
        },
    );
    return data.proposal;
}

export async function deleteRelayProposal(
    baseUrl: string,
    roomId: string,
    proposalId: string,
    deleteToken?: string,
): Promise<void> {
    await relayFetch(
        baseUrl,
        `/api/rooms/${encodeURIComponent(roomId)}/proposals/${encodeURIComponent(proposalId)}`,
        {
            method: 'DELETE',
            ...(deleteToken ? { headers: { 'X-Delete-Token': deleteToken } } : {}),
        },
    );
}

function buildRelayWebSocketUrl(baseUrl: string, roomId: string): string {
    const cleanBase = baseUrl.trim().replace(/\/+$/, '');
    const parsed = new URL(cleanBase);
    parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const basePath = parsed.pathname.replace(/\/+$/, '');
    parsed.pathname = `${basePath}/ws`;
    parsed.search = `?roomId=${encodeURIComponent(roomId.trim().toLowerCase())}`;
    parsed.hash = '';
    return parsed.toString();
}

type WsSubscription = {
    roomId: string;
    status: RelayWsStatus;
    dispose: () => void;
};

type CachedPolicy = {
    policy: OnChainPolicy;
    fetchedAt: number;
};

type UnlockedInternal = {
    roomId: string;
    accountId: string;
    plaintext: AuthProposalPlaintext;
    proposalKey: Uint8Array;
};

type ProposerWaiter = {
    roomId: string;
    proposalId: string;
    contractId: string;
    accountKeyType: PqKeyType;
    accountKeyIdHex: string;
    primarySignatureHex: string;
    resolve: (res: ResolvedMultisigAuthResult) => void;
    reject: (err: Error) => void;
    timeoutTimer: ReturnType<typeof setTimeout>;
    pollTimer: ReturnType<typeof setInterval>;
};

export class ExtensionMultisigManager {
    private readonly baseUrl: string;
    private readonly getAccountsFn: () => Promise<StoredPqAccount[]>;

    private readonly policyCache = new Map<string, CachedPolicy>();
    private readonly publishedBindings = new Set<string>();
    private readonly proposalKeys = new Map<string, Uint8Array>();
    private readonly backfillInFlight = new Set<string>();
    private readonly unlockedByCompositeKey = new Map<string, UnlockedInternal>();

    private readonly proposalsByAccountId = new Map<string, PublicMultisigProposal[]>();
    private readonly roomStatusByAccountId = new Map<string, PublicRoomStatus>();
    private readonly wsByRoomId = new Map<string, WsSubscription>();

    private readonly syncInFlight = new Set<string>();
    private readonly syncQueued = new Set<string>();
    private readonly waiters = new Map<string, ProposerWaiter>();

    constructor(baseUrl: string, getAccountsFn: () => Promise<StoredPqAccount[]>) {
        this.baseUrl = baseUrl.trim().replace(/\/+$/, '');
        this.getAccountsFn = getAccountsFn;
    }

    async getOrFetchPolicy(
        contractId: string,
        network: StellarNetworkId,
        forceRefresh = false,
    ): Promise<OnChainPolicy> {
        const key = `${network}:${contractId}`;
        const cached = this.policyCache.get(key);
        if (!forceRefresh && cached && Date.now() - cached.fetchedAt < POLICY_CACHE_TTL_MS) {
            return cached.policy;
        }
        const policy = await fetchContractOnChainPolicy(contractId, { network });
        this.policyCache.set(key, { policy, fetchedAt: Date.now() });
        return policy;
    }

    private async ensureKemBindingPublished(account: StoredPqAccount): Promise<void> {
        if (!account.deployed || !account.contractId) {
            return;
        }
        const roomId = computeRelayRoomId(account.contractId);
        const cacheKey = `${account.id}:${account.contractId}:${account.keyIdHex}`;
        if (this.publishedBindings.has(cacheKey)) {
            return;
        }
        const binding = createSignedKemBinding(account);
        await publishPeerKemBinding(this.baseUrl, roomId, binding);
        this.publishedBindings.add(cacheKey);
    }

    private ensureWebSocket(roomId: string): void {
        if (this.wsByRoomId.has(roomId) || typeof WebSocket === 'undefined') {
            return;
        }

        let disposed = false;
        let ws: WebSocket | null = null;
        let pingTimer: ReturnType<typeof setInterval> | null = null;
        let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
        let backoffMs = 1000;

        const sub: WsSubscription = {
            roomId,
            status: 'connecting',
            dispose: () => {
                disposed = true;
                if (pingTimer !== null) {
                    clearInterval(pingTimer);
                    pingTimer = null;
                }
                if (reconnectTimer !== null) {
                    clearTimeout(reconnectTimer);
                    reconnectTimer = null;
                }
                if (ws) {
                    try {
                        ws.close();
                    } catch {
                        // Ignore close errors
                    }
                    ws = null;
                }
                sub.status = 'idle';
            },
        };
        this.wsByRoomId.set(roomId, sub);

        const updateRoomStatusWs = (status: RelayWsStatus) => {
            sub.status = status;
            for (const [accId, roomStatus] of this.roomStatusByAccountId.entries()) {
                if (roomStatus.roomId === roomId) {
                    this.roomStatusByAccountId.set(accId, { ...roomStatus, wsStatus: status });
                }
            }
        };

        const clearPing = () => {
            if (pingTimer !== null) {
                clearInterval(pingTimer);
                pingTimer = null;
            }
        };

        const scheduleReconnect = () => {
            if (disposed || reconnectTimer !== null) {
                return;
            }
            const delay = backoffMs;
            backoffMs = Math.min(10_000, Math.floor(backoffMs * 1.8));
            reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                connect();
            }, delay);
        };

        const connect = () => {
            if (disposed) {
                return;
            }
            clearPing();
            updateRoomStatusWs('connecting');

            let socket: WebSocket;
            try {
                socket = new WebSocket(buildRelayWebSocketUrl(this.baseUrl, roomId));
                ws = socket;
            } catch {
                updateRoomStatusWs('disconnected');
                scheduleReconnect();
                return;
            }

            socket.addEventListener('open', () => {
                if (disposed || ws !== socket) {
                    return;
                }
                backoffMs = 1000;
                updateRoomStatusWs('connected');
                void this.syncRoomById(roomId);
                pingTimer = setInterval(() => {
                    if (socket.readyState === WebSocket.OPEN) {
                        try {
                            socket.send('ping');
                        } catch {
                            // Ignore closed socket
                        }
                    }
                }, 20_000);
            });

            socket.addEventListener('message', (ev) => {
                if (disposed || ws !== socket) {
                    return;
                }
                const raw = typeof ev.data === 'string' ? ev.data : '';
                if (!raw || raw === 'pong') {
                    return;
                }
                try {
                    const parsed = JSON.parse(raw) as { event?: string };
                    if (parsed && typeof parsed.event === 'string' && parsed.event !== 'connected') {
                        void this.syncRoomById(roomId);
                    }
                } catch {
                    // Ignore malformed WS frames
                }
            });

            socket.addEventListener('close', () => {
                if (ws === socket) {
                    ws = null;
                }
                clearPing();
                if (!disposed) {
                    updateRoomStatusWs('disconnected');
                    scheduleReconnect();
                }
            });

            socket.addEventListener('error', () => {
                if (!disposed) {
                    updateRoomStatusWs('disconnected');
                }
            });
        };

        connect();
    }

    private async syncRoomById(roomId: string, forcePolicyRefresh = false): Promise<void> {
        const accounts = await this.getAccountsFn();
        const matching = accounts.filter(
            (a) =>
                a.deployed &&
                a.contractId &&
                (a.threshold ?? 1) > 1 &&
                computeRelayRoomId(a.contractId) === roomId,
        );
        await Promise.all(matching.map((acc) => this.syncAccountRoom(acc, forcePolicyRefresh)));
    }

    async syncAllAccounts(forcePolicyRefresh = false): Promise<void> {
        const allAccounts = await this.getAccountsFn();
        const multisigAccounts = allAccounts.filter(
            (a) => a.deployed && a.contractId && (a.threshold ?? 1) > 1,
        );

        const activeAccountIds = new Set(multisigAccounts.map((a) => a.id));
        const activeRoomIds = new Set(multisigAccounts.map((a) => computeRelayRoomId(a.contractId!)));

        for (const existingAccId of Array.from(this.proposalsByAccountId.keys())) {
            if (!activeAccountIds.has(existingAccId)) {
                this.proposalsByAccountId.delete(existingAccId);
            }
        }
        for (const existingAccId of Array.from(this.roomStatusByAccountId.keys())) {
            if (!activeAccountIds.has(existingAccId)) {
                this.roomStatusByAccountId.delete(existingAccId);
            }
        }
        for (const [roomId, sub] of this.wsByRoomId.entries()) {
            if (!activeRoomIds.has(roomId)) {
                sub.dispose();
                this.wsByRoomId.delete(roomId);
            }
        }

        await Promise.all(
            multisigAccounts.map(async (acc) => {
                const roomId = computeRelayRoomId(acc.contractId!);
                this.ensureWebSocket(roomId);
                await this.syncAccountRoom(acc, forcePolicyRefresh);
            }),
        );

        this.updateBadge();
    }

    async syncAccountRoom(account: StoredPqAccount, forcePolicyRefresh = false): Promise<void> {
        if (!account.deployed || !account.contractId) {
            return;
        }
        const key = account.id;
        if (this.syncInFlight.has(key)) {
            this.syncQueued.add(key);
            return;
        }

        this.syncInFlight.add(key);
        const contractId = account.contractId;
        const roomId = computeRelayRoomId(contractId);
        const network = normalizeStellarNetworkId(account.network);

        try {
            const policy = await this.getOrFetchPolicy(contractId, network, forcePolicyRefresh);
            if (policy.threshold <= 1) {
                this.proposalsByAccountId.delete(account.id);
                this.roomStatusByAccountId.delete(account.id);
                return;
            }

            await this.ensureKemBindingPublished(account).catch(() => {});
            const roomState = await getRelayRoomState(this.baseUrl, roomId);

            const peerMap = new Map<string, VerifiedPeerKem>();
            for (const peer of roomState.peers) {
                const verified = verifyPeerKemBinding(contractId, peer, policy.signers);
                if (verified) {
                    peerMap.set(verified.keyId, verified);
                }
            }
            const verifiedPeers = Array.from(peerMap.values());

            const myKeyId = account.keyIdHex.toLowerCase();
            const uiList: PublicMultisigProposal[] = [];
            const seenCompositeKeys = new Set<string>();

            for (const raw of roomState.proposals) {
                if (raw.receiptCiphertextBase64) {
                    continue;
                }
                const envelopeEntries = Object.values(raw.envelopes || {});
                const myEnvelope = raw.envelopes?.[myKeyId];

                if (!myEnvelope) {
                    uiList.push({
                        unlocked: false,
                        id: raw.id,
                        roomId,
                        contractId,
                        accountId: account.id,
                        accountName: account.name,
                        network,
                        envelopeCount: envelopeEntries.length,
                        signatureCount: Object.keys(raw.signatures || {}).length,
                        createdAt: raw.createdAt,
                    });
                    continue;
                }

                const keyCacheKey = `${account.id}:${roomId}:${raw.id}`;
                let proposalKey = this.proposalKeys.get(keyCacheKey);
                if (!proposalKey) {
                    try {
                        const unwrapped = unwrapProposalKeyWithAccount(account, {
                            kemCtBase64: myEnvelope.kemCtBase64,
                            wrappedKeyBase64: myEnvelope.wrappedKeyBase64,
                            roomId,
                            proposalId: raw.id,
                        });
                        proposalKey = base64.decode(unwrapped.proposalKeyBase64);
                        this.proposalKeys.set(keyCacheKey, proposalKey);
                    } catch {
                        uiList.push({
                            unlocked: false,
                            id: raw.id,
                            roomId,
                            contractId,
                            accountId: account.id,
                            accountName: account.name,
                            network,
                            envelopeCount: envelopeEntries.length,
                            signatureCount: Object.keys(raw.signatures || {}).length,
                            createdAt: raw.createdAt,
                        });
                        continue;
                    }
                }

                let plaintext: AuthProposalPlaintext;
                try {
                    plaintext = decryptAuthProposalBody(proposalKey, raw.ciphertextBase64, roomId, raw.id);
                } catch {
                    continue;
                }
                if (plaintext.version !== 2 || plaintext.contractId !== contractId) {
                    continue;
                }

                const validSignatures: AuthProposalSignature[] = [];
                for (const encSig of Object.values(raw.signatures || {})) {
                    try {
                        const decSig = decryptAuthSignatureBlob(
                            proposalKey,
                            encSig.ciphertextBase64,
                            roomId,
                            raw.id,
                            encSig.senderKeyId,
                        );
                        if (
                            verifyAuthEntrySignature(
                                plaintext.authEntryBase64,
                                decSig,
                                encSig.senderKeyId,
                                policy.signers,
                            )
                        ) {
                            validSignatures.push(decSig);
                        }
                    } catch {
                        // Reject invalid/forged signature blobs
                    }
                }

                const missingPeers = verifiedPeers.filter((peer) => !raw.envelopes?.[peer.keyId]);
                if (missingPeers.length > 0 && !this.backfillInFlight.has(keyCacheKey)) {
                    this.backfillInFlight.add(keyCacheKey);
                    const extraEnvelopes = missingPeers.map((peer) =>
                        wrapProposalKeyForPeer(proposalKey!, peer.kemEk, roomId, raw.id, peer.keyId),
                    );
                    void addRelayProposalEnvelopes(this.baseUrl, roomId, raw.id, extraEnvelopes)
                        .catch(() => {})
                        .finally(() => {
                            this.backfillInFlight.delete(keyCacheKey);
                        });
                }

                const waiterKey = `${roomId}:${raw.id}`;
                const activeWaiter = this.waiters.get(waiterKey);

                if (validSignatures.length >= plaintext.threshold && activeWaiter) {
                    this.resolveProposerWaiter(activeWaiter, proposalKey, validSignatures);
                    continue;
                }

                seenCompositeKeys.add(keyCacheKey);
                this.unlockedByCompositeKey.set(keyCacheKey, {
                    roomId,
                    accountId: account.id,
                    plaintext,
                    proposalKey,
                });

                const isProposer = plaintext.createdByKeyId.toLowerCase() === myKeyId;
                const alreadySignedByMe = validSignatures.some(
                    (s) => s.signerKeyId.toLowerCase() === myKeyId,
                );

                uiList.push({
                    unlocked: true,
                    id: raw.id,
                    roomId,
                    contractId,
                    accountId: account.id,
                    accountName: account.name,
                    network,
                    threshold: plaintext.threshold,
                    signerCount: plaintext.signerCount,
                    createdByKeyId: plaintext.createdByKeyId,
                    createdByLabel: plaintext.createdByLabel,
                    isProposer,
                    waitingLocally: Boolean(activeWaiter && isProposer),
                    alreadySignedByMe,
                    origin: plaintext.origin,
                    hostname: plaintext.hostname,
                    title: plaintext.title,
                    decoded: plaintext.decoded,
                    authEntryBase64: plaintext.authEntryBase64,
                    networkPassphrase: plaintext.networkPassphrase,
                    validSignatures: validSignatures.map((s) => ({
                        signerKeyId: s.signerKeyId,
                        signerKeyType: s.signerKeyType,
                        signerLabel: s.signerLabel,
                        signedAt: s.signedAt,
                    })),
                    envelopeCount: envelopeEntries.length,
                    createdAt: raw.createdAt,
                });
            }

            for (const compKey of Array.from(this.unlockedByCompositeKey.keys())) {
                if (compKey.startsWith(`${account.id}:${roomId}:`) && !seenCompositeKeys.has(compKey)) {
                    this.unlockedByCompositeKey.delete(compKey);
                }
            }

            this.proposalsByAccountId.set(account.id, uiList);
            this.roomStatusByAccountId.set(account.id, {
                contractId,
                roomId,
                wsStatus: this.wsByRoomId.get(roomId)?.status ?? 'idle',
                verifiedPeerCount: verifiedPeers.length,
                signerCount: policy.signers.length,
                threshold: policy.threshold,
            });
        } catch (err: any) {
            this.roomStatusByAccountId.set(account.id, {
                contractId,
                roomId,
                wsStatus: this.wsByRoomId.get(roomId)?.status ?? 'idle',
                verifiedPeerCount: 0,
                signerCount: account.signerCount ?? 1,
                threshold: account.threshold ?? 1,
                error: err?.message || String(err),
            });
        } finally {
            this.syncInFlight.delete(key);
            this.updateBadge();
            if (this.syncQueued.has(key)) {
                this.syncQueued.delete(key);
                void this.syncAccountRoom(account);
            }
        }
    }

    private resolveProposerWaiter(
        waiter: ProposerWaiter,
        proposalKey: Uint8Array,
        validSignatures: AuthProposalSignature[],
    ): void {
        const key = `${waiter.roomId}:${waiter.proposalId}`;
        if (!this.waiters.has(key)) {
            return;
        }
        this.waiters.delete(key);
        clearTimeout(waiter.timeoutTimer);
        clearInterval(waiter.pollTimer);

        try {
            const combined = encodePqSignatureEntries(
                validSignatures.map((s) => ({
                    keyType: s.signerKeyType,
                    keyId: hexToBytes(s.signerKeyId),
                    signature: hexToBytes(s.signatureHex),
                })),
            );
            const signatureScVal = combined.toXDR('base64');
            const deleteToken = deriveProposalDeleteToken(proposalKey, waiter.roomId, waiter.proposalId);

            void deleteRelayProposal(this.baseUrl, waiter.roomId, waiter.proposalId, deleteToken).catch(() => {});

            for (const [accId, list] of this.proposalsByAccountId.entries()) {
                this.proposalsByAccountId.set(
                    accId,
                    list.filter((p) => !(p.roomId === waiter.roomId && p.id === waiter.proposalId)),
                );
            }
            this.updateBadge();

            waiter.resolve({
                signature: waiter.primarySignatureHex,
                signatureScVal,
                keyType: waiter.accountKeyType,
                keyId: waiter.accountKeyIdHex,
                signerAddress: waiter.contractId,
                signatureCount: validSignatures.length,
                threshold: validSignatures.length,
            });
        } catch (err: any) {
            waiter.reject(err instanceof Error ? err : new Error(String(err)));
        }
    }

    async proposeAndAwaitQuorum(input: {
        account: StoredPqAccount;
        authEntryBase64: string;
        networkPassphrase?: string;
        origin?: string;
        hostname?: string;
        title?: string;
        decoded?: DecodedAuthEntrySummary;
        policy: OnChainPolicy;
        localSig: { signature: string; signatureScVal: string; keyType: PqKeyType; keyId: string; signerAddress: string };
    }): Promise<ResolvedMultisigAuthResult> {
        const { account, authEntryBase64, networkPassphrase, origin, hostname, title, decoded, policy, localSig } = input;
        if (!account.contractId) {
            throw new Error('Cannot coordinate multi-sig without a linked C... contract address');
        }
        const contractId = account.contractId;
        const roomId = computeRelayRoomId(contractId);
        const network = normalizeStellarNetworkId(account.network);

        await this.ensureKemBindingPublished(account);
        const selfBinding = createSignedKemBinding(account);
        const roomState = await getRelayRoomState(this.baseUrl, roomId);

        const recipientMap = new Map<string, VerifiedPeerKem>();
        for (const peer of [...roomState.peers, { ...selfBinding, roomId, updatedAt: Date.now() }]) {
            const verified = verifyPeerKemBinding(contractId, peer, policy.signers);
            if (verified) {
                recipientMap.set(verified.keyId, verified);
            }
        }
        const recipients = Array.from(recipientMap.values());
        if (recipients.length === 0) {
            throw new Error('Could not verify ML-KEM-1024 recipient bindings for this smart account');
        }

        const proposalId = generateProposalId();
        const proposalKey = generateProposalKey();
        const now = Date.now();
        const plaintext: AuthProposalPlaintext = {
            version: 2,
            contractId,
            network,
            threshold: policy.threshold,
            signerCount: policy.signers.length,
            authEntryBase64,
            ...(networkPassphrase ? { networkPassphrase } : {}),
            ...(origin ? { origin } : {}),
            ...(hostname ? { hostname } : {}),
            ...(title ? { title } : {}),
            ...(decoded ? { decoded } : {}),
            createdByKeyId: account.keyIdHex,
            createdByLabel: account.name,
            createdAt: now,
        };

        const ciphertextBase64 = encryptAuthProposalBody(proposalKey, plaintext, roomId, proposalId);
        const envelopes = recipients.map((peer) =>
            wrapProposalKeyForPeer(proposalKey, peer.kemEk, roomId, proposalId, peer.keyId),
        );
        const initialSig: AuthProposalSignature = {
            signerKeyId: account.keyIdHex,
            signerKeyType: account.keyType,
            signatureHex: localSig.signature,
            signedAt: now,
            signerLabel: account.name,
        };
        const initialSigCipher = encryptAuthSignatureBlob(
            proposalKey,
            initialSig,
            roomId,
            proposalId,
            account.keyIdHex,
        );
        const deleteToken = deriveProposalDeleteToken(proposalKey, roomId, proposalId);
        const deleteTokenHash = hashDeleteToken(deleteToken);

        this.proposalKeys.set(`${account.id}:${roomId}:${proposalId}`, proposalKey);
        await createRelayProposal(this.baseUrl, roomId, {
            id: proposalId,
            ciphertextBase64,
            envelopes,
            deleteTokenHash,
            initialSignature: {
                senderKeyId: account.keyIdHex,
                ciphertextBase64: initialSigCipher,
            },
        });

        this.ensureWebSocket(roomId);

        const waiterKey = `${roomId}:${proposalId}`;
        const promise = new Promise<ResolvedMultisigAuthResult>((resolve, reject) => {
            const timeoutTimer = setTimeout(() => {
                const entry = this.waiters.get(waiterKey);
                if (!entry) {
                    return;
                }
                this.waiters.delete(waiterKey);
                clearInterval(entry.pollTimer);
                void deleteRelayProposal(this.baseUrl, roomId, proposalId, deleteToken).catch(() => {});
                this.updateBadge();
                reject(new Error(`Timed out waiting for ${policy.threshold}-of-${policy.signers.length} co-signatures`));
            }, PROPOSER_TIMEOUT_MS);

            const pollTimer = setInterval(() => {
                void this.syncAccountRoom(account);
            }, PROPOSER_FALLBACK_POLL_MS);

            this.waiters.set(waiterKey, {
                roomId,
                proposalId,
                contractId,
                accountKeyType: account.keyType,
                accountKeyIdHex: account.keyIdHex,
                primarySignatureHex: localSig.signature,
                resolve,
                reject,
                timeoutTimer,
                pollTimer,
            });
        });

        await this.syncAccountRoom(account);
        return promise;
    }

    getUnlockedProposal(accountId: string, roomId: string, proposalId: string): {
        plaintext: AuthProposalPlaintext;
        proposalKey: Uint8Array;
        publicProposal: Extract<PublicMultisigProposal, { unlocked: true }>;
    } | null {
        const compKey = `${accountId}:${roomId}:${proposalId}`;
        const internal = this.unlockedByCompositeKey.get(compKey);
        const pub = (this.proposalsByAccountId.get(accountId) || []).find(
            (p): p is Extract<PublicMultisigProposal, { unlocked: true }> =>
                p.unlocked && p.roomId === roomId && p.id === proposalId,
        );
        if (!internal || !pub) {
            return null;
        }
        return { plaintext: internal.plaintext, proposalKey: internal.proposalKey, publicProposal: pub };
    }

    async coSignUnlockedProposal(input: {
        account: StoredPqAccount;
        roomId: string;
        proposalId: string;
    }): Promise<void> {
        const { account, roomId, proposalId } = input;
        const found = this.getUnlockedProposal(account.id, roomId, proposalId);
        if (!found) {
            throw new Error('Proposal is no longer active or not yet unlocked for this key');
        }
        if (found.publicProposal.alreadySignedByMe) {
            throw new Error('This key has already co-signed this proposal');
        }

        const sigRes = signAuthEntryWithAccount(
            account,
            found.plaintext.authEntryBase64,
            found.plaintext.networkPassphrase,
        );
        const sigPlain: AuthProposalSignature = {
            signerKeyId: account.keyIdHex,
            signerKeyType: account.keyType,
            signatureHex: sigRes.signature,
            signedAt: Date.now(),
            signerLabel: account.name,
        };
        const sigCipher = encryptAuthSignatureBlob(
            found.proposalKey,
            sigPlain,
            roomId,
            proposalId,
            account.keyIdHex,
        );

        await addRelayProposalSignature(this.baseUrl, roomId, proposalId, {
            senderKeyId: account.keyIdHex,
            ciphertextBase64: sigCipher,
        });
        await this.syncAccountRoom(account);
    }

    async cancelOrDeleteProposal(input: { roomId: string; proposalId: string; accountId?: string }): Promise<void> {
        const { roomId, proposalId, accountId } = input;
        let deleteToken: string | undefined;

        for (const [k, proposalKey] of this.proposalKeys.entries()) {
            if (k.endsWith(`:${roomId}:${proposalId}`) && (!accountId || k.startsWith(`${accountId}:`))) {
                deleteToken = deriveProposalDeleteToken(proposalKey, roomId, proposalId);
                break;
            }
        }

        await deleteRelayProposal(this.baseUrl, roomId, proposalId, deleteToken).catch((err) => {
            if (!String(err?.message || '').includes('404')) {
                throw err;
            }
        });

        const waiterKey = `${roomId}:${proposalId}`;
        const waiter = this.waiters.get(waiterKey);
        if (waiter) {
            this.waiters.delete(waiterKey);
            clearTimeout(waiter.timeoutTimer);
            clearInterval(waiter.pollTimer);
            waiter.reject(new Error('Multi-sig proposal cancelled'));
        }

        for (const [accId, list] of this.proposalsByAccountId.entries()) {
            this.proposalsByAccountId.set(
                accId,
                list.filter((p) => !(p.roomId === roomId && p.id === proposalId)),
            );
        }
        this.updateBadge();
    }

    getSnapshot(): {
        proposals: PublicMultisigProposal[];
        rooms: PublicRoomStatus[];
    } {
        const proposals: PublicMultisigProposal[] = [];
        for (const list of this.proposalsByAccountId.values()) {
            proposals.push(...list);
        }
        proposals.sort((a, b) => b.createdAt - a.createdAt);

        const roomsByRoomId = new Map<string, PublicRoomStatus>();
        for (const room of this.roomStatusByAccountId.values()) {
            roomsByRoomId.set(room.roomId, room);
        }
        return {
            proposals,
            rooms: Array.from(roomsByRoomId.values()),
        };
    }

    updateBadge(): void {
        let incomingPending = 0;
        for (const list of this.proposalsByAccountId.values()) {
            for (const p of list) {
                if (p.unlocked && !p.alreadySignedByMe) {
                    incomingPending += 1;
                }
            }
        }
        if (incomingPending > 0) {
            setActionBadge(String(incomingPending), '#10b981');
        } else if (this.waiters.size > 0) {
            setActionBadge('...', '#4f9cf9');
        } else {
            setActionBadge('');
        }
    }
}

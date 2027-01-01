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

export interface RelayStore {
    listPeers(roomId: string): Promise<RelayPeerBinding[]>;
    savePeer(peer: RelayPeerBinding): Promise<void>;
    listProposals(roomId: string): Promise<RelayProposal[]>;
    getProposal(roomId: string, id: string): Promise<RelayProposal | null>;
    saveProposal(proposal: RelayProposal): Promise<void>;
    removeProposal(roomId: string, id: string): Promise<boolean>;
}

export type RelayUpdateMeta = {
    roomId: string;
    proposalId?: string;
    envelopes?: number;
    signatures?: number;
    cipherBytes?: number;
};

export const DEFAULT_PROPOSAL_TTL_MS = 75 * 60 * 1000;

const CORS_HEADERS: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Delete-Token',
};

const ROOM_ID_RE = /^[0-9a-f]{64}$/;
const KEY_ID_RE = /^[0-9a-f]{64}$/;
const PROPOSAL_ID_RE = /^[0-9a-f]{8,64}$/;
const SUPPORTED_KEY_TYPES = new Set(['ml-dsa-44', 'ml-dsa-65', 'ml-dsa-87']);
const textEncoder = new TextEncoder();

async function sha256Hex(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(text));
    const bytes = new Uint8Array(digest);
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
    if (a.length !== b.length) {
        return false;
    }
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

function isExpired(proposal: RelayProposal, ttlMs: number, now: number): boolean {
    return ttlMs > 0 && now - proposal.createdAt > ttlMs;
}

export function jsonResponse(payload: unknown, status = 200): Response {
    return new Response(JSON.stringify(payload), {
        status,
        headers: {
            'Content-Type': 'application/json',
            ...CORS_HEADERS,
        },
    });
}

function errorResponse(message: string, status = 400): Response {
    return jsonResponse({ error: message }, status);
}

function requireRoomId(raw: string): string {
    const roomId = decodeURIComponent(raw).trim().toLowerCase();
    if (!ROOM_ID_RE.test(roomId)) {
        throw new Error('roomId must be a 64-char hex blinded room identifier');
    }
    return roomId;
}

function requireKeyId(raw: unknown, fieldName: string): string {
    const keyId = String(raw || '').trim().toLowerCase();
    if (!KEY_ID_RE.test(keyId)) {
        throw new Error(`${fieldName} must be a 64-char hex SHA-256 key_id`);
    }
    return keyId;
}

function requireBase64String(raw: unknown, fieldName: string, maxLen: number): string {
    const val = String(raw || '').trim();
    if (!val) {
        throw new Error(`${fieldName} is required`);
    }
    if (val.length > maxLen) {
        throw new Error(`${fieldName} exceeds maximum length (${maxLen} chars)`);
    }
    if (!/^[A-Za-z0-9+/=_-]+$/.test(val)) {
        throw new Error(`${fieldName} must be valid base64`);
    }
    return val;
}

function normalizeEnvelopeInput(raw: any, now: number): RelayKeyEnvelope {
    if (!raw || typeof raw !== 'object') {
        throw new Error('Envelope object is required');
    }
    const recipientKeyId = requireKeyId(raw.recipientKeyId, 'recipientKeyId');
    const kemCtBase64 = requireBase64String(raw.kemCtBase64, 'kemCtBase64', 4096);
    const wrappedKeyBase64 = requireBase64String(raw.wrappedKeyBase64, 'wrappedKeyBase64', 512);
    return {
        recipientKeyId,
        kemCtBase64,
        wrappedKeyBase64,
        createdAt: now,
    };
}

function normalizeEnvelopesInput(raw: unknown, now: number): RelayKeyEnvelope[] {
    const items = Array.isArray(raw)
        ? raw
        : raw && typeof raw === 'object'
          ? Object.values(raw as Record<string, unknown>)
          : [];
    return items.map((item) => normalizeEnvelopeInput(item, now));
}

function normalizeEncryptedSignatureInput(raw: any, now: number): RelayEncryptedSignature {
    if (!raw || typeof raw !== 'object') {
        throw new Error('Encrypted signature object is required');
    }
    const senderKeyId = requireKeyId(raw.senderKeyId, 'senderKeyId');
    const ciphertextBase64 = requireBase64String(raw.ciphertextBase64, 'ciphertextBase64', 131072);
    return {
        senderKeyId,
        ciphertextBase64,
        createdAt: now,
    };
}

export function createRelayHandler(
    store: RelayStore,
    opts?: {
        mode?: string;
        proposalTtlMs?: number;
        onUpdate?: (event: string, meta?: RelayUpdateMeta) => void;
    },
) {
    const mode = opts?.mode || 'blind-relay';
    const proposalTtlMs = opts?.proposalTtlMs ?? DEFAULT_PROPOSAL_TTL_MS;

    return async function handleRequest(req: Request): Promise<Response> {
        if (req.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: CORS_HEADERS });
        }

        const url = new URL(req.url);
        const pathname = url.pathname.replace(/\/+$/, '') || '/';

        try {
            if (req.method === 'GET' && pathname === '/health') {
                return jsonResponse({
                    ok: true,
                    mode,
                    protocol: 'pq-e2ee-relay-v1',
                    kem: 'ML-KEM-1024',
                    aead: 'ChaCha20-Poly1305',
                });
            }

            const stateMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/state$/);
            if (stateMatch && req.method === 'GET') {
                const roomId = requireRoomId(stateMatch[1]);
                const now = Date.now();
                const [peers, rawProposals] = await Promise.all([
                    store.listPeers(roomId),
                    store.listProposals(roomId),
                ]);
                const proposals: RelayProposal[] = [];
                for (const p of rawProposals) {
                    if (isExpired(p, proposalTtlMs, now)) {
                        await store.removeProposal(roomId, p.id);
                        opts?.onUpdate?.('proposal:expired', { roomId, proposalId: p.id });
                    } else {
                        proposals.push(p);
                    }
                }
                peers.sort((a, b) => b.updatedAt - a.updatedAt);
                proposals.sort((a, b) => b.createdAt - a.createdAt);
                return jsonResponse({ roomId, peers, proposals });
            }

            const peersMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/peers$/);
            if (peersMatch && req.method === 'POST') {
                const roomId = requireRoomId(peersMatch[1]);
                const body = (await req.json().catch(() => null)) as Record<string, any> | null;
                if (!body) {
                    return errorResponse('Invalid JSON request body');
                }
                const keyId = requireKeyId(body.keyId, 'keyId');
                const keyType = String(body.keyType || '').trim().toLowerCase();
                if (!SUPPORTED_KEY_TYPES.has(keyType)) {
                    return errorResponse(`Unsupported keyType '${keyType}'`);
                }
                const kemEkBase64 = requireBase64String(body.kemEkBase64, 'kemEkBase64', 4096);
                const bindingSignatureBase64 = requireBase64String(
                    body.bindingSignatureBase64,
                    'bindingSignatureBase64',
                    10000,
                );
                const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 80) : undefined;
                const peer: RelayPeerBinding = {
                    roomId,
                    keyId,
                    keyType,
                    kemEkBase64,
                    bindingSignatureBase64,
                    ...(label ? { label } : {}),
                    updatedAt: Date.now(),
                };
                await store.savePeer(peer);
                opts?.onUpdate?.('peer:bound', {
                    roomId,
                    cipherBytes: kemEkBase64.length + bindingSignatureBase64.length,
                });
                return jsonResponse({ peer });
            }

            const proposalsMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/proposals$/);
            if (proposalsMatch && req.method === 'POST') {
                const roomId = requireRoomId(proposalsMatch[1]);
                const body = (await req.json().catch(() => null)) as Record<string, any> | null;
                if (!body) {
                    return errorResponse('Invalid JSON request body');
                }
                const id = String(body.id || '').trim().toLowerCase();
                if (!PROPOSAL_ID_RE.test(id)) {
                    return errorResponse('id must be 8-64 lowercase hex chars');
                }
                const existing = await store.getProposal(roomId, id);
                if (existing) {
                    return errorResponse(`Proposal '${id}' already exists in room`, 409);
                }

                const ciphertextBase64 = requireBase64String(body.ciphertextBase64, 'ciphertextBase64', 524288);
                const now = Date.now();
                const envelopeList = normalizeEnvelopesInput(body.envelopes, now);
                if (envelopeList.length === 0) {
                    return errorResponse('At least one encrypted key envelope is required');
                }
                const envelopes: Record<string, RelayKeyEnvelope> = {};
                for (const env of envelopeList) {
                    envelopes[env.recipientKeyId] = env;
                }

                const signatures: Record<string, RelayEncryptedSignature> = {};
                if (body.initialSignature) {
                    const sig = normalizeEncryptedSignatureInput(body.initialSignature, now);
                    signatures[sig.senderKeyId] = sig;
                }

                const deleteTokenHash =
                    body.deleteTokenHash !== undefined && body.deleteTokenHash !== null && String(body.deleteTokenHash).trim() !== ''
                        ? requireKeyId(body.deleteTokenHash, 'deleteTokenHash')
                        : undefined;

                const proposal: RelayProposal = {
                    id,
                    roomId,
                    ciphertextBase64,
                    envelopes,
                    signatures,
                    ...(deleteTokenHash ? { deleteTokenHash } : {}),
                    createdAt: now,
                    updatedAt: now,
                };
                await store.saveProposal(proposal);
                opts?.onUpdate?.('proposal:created', {
                    roomId,
                    proposalId: proposal.id,
                    envelopes: Object.keys(proposal.envelopes).length,
                    signatures: Object.keys(proposal.signatures).length,
                    cipherBytes: ciphertextBase64.length,
                });
                return jsonResponse({ proposal }, 201);
            }

            const envelopesMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/proposals\/([^/]+)\/envelopes$/);
            if (envelopesMatch && req.method === 'POST') {
                const roomId = requireRoomId(envelopesMatch[1]);
                const id = decodeURIComponent(envelopesMatch[2]).trim().toLowerCase();
                const proposal = await store.getProposal(roomId, id);
                if (!proposal) {
                    return errorResponse('Proposal not found', 404);
                }
                const now = Date.now();
                if (isExpired(proposal, proposalTtlMs, now)) {
                    await store.removeProposal(roomId, id);
                    opts?.onUpdate?.('proposal:expired', { roomId, proposalId: id });
                    return errorResponse('Proposal has expired', 410);
                }
                const body = (await req.json().catch(() => null)) as Record<string, any> | null;
                if (!body) {
                    return errorResponse('Invalid JSON request body');
                }
                const incoming = normalizeEnvelopesInput(
                    body.envelopes ?? (body.envelope ? [body.envelope] : []),
                    now,
                );
                let added = 0;
                for (const env of incoming) {
                    if (!proposal.envelopes[env.recipientKeyId]) {
                        proposal.envelopes[env.recipientKeyId] = env;
                        added += 1;
                    }
                }
                if (added > 0) {
                    proposal.updatedAt = now;
                    await store.saveProposal(proposal);
                    opts?.onUpdate?.('proposal:envelopes', {
                        roomId,
                        proposalId: proposal.id,
                        envelopes: Object.keys(proposal.envelopes).length,
                        signatures: Object.keys(proposal.signatures).length,
                    });
                }
                return jsonResponse({ proposal, added });
            }

            const sigMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/proposals\/([^/]+)\/signatures$/);
            if (sigMatch && req.method === 'POST') {
                const roomId = requireRoomId(sigMatch[1]);
                const id = decodeURIComponent(sigMatch[2]).trim().toLowerCase();
                const proposal = await store.getProposal(roomId, id);
                if (!proposal) {
                    return errorResponse('Proposal not found', 404);
                }
                const now = Date.now();
                if (isExpired(proposal, proposalTtlMs, now)) {
                    await store.removeProposal(roomId, id);
                    opts?.onUpdate?.('proposal:expired', { roomId, proposalId: id });
                    return errorResponse('Proposal has expired', 410);
                }
                if (proposal.receiptCiphertextBase64) {
                    return errorResponse('Proposal has already been submitted on-chain', 409);
                }
                const body = (await req.json().catch(() => null)) as Record<string, any> | null;
                const sig = normalizeEncryptedSignatureInput(body?.signature ?? body, now);
                proposal.signatures[sig.senderKeyId] = sig;
                proposal.updatedAt = now;
                await store.saveProposal(proposal);
                opts?.onUpdate?.('proposal:signed', {
                    roomId,
                    proposalId: proposal.id,
                    envelopes: Object.keys(proposal.envelopes).length,
                    signatures: Object.keys(proposal.signatures).length,
                    cipherBytes: sig.ciphertextBase64.length,
                });
                return jsonResponse({ proposal });
            }

            const receiptMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/proposals\/([^/]+)\/receipt$/);
            if (receiptMatch && req.method === 'POST') {
                const roomId = requireRoomId(receiptMatch[1]);
                const id = decodeURIComponent(receiptMatch[2]).trim().toLowerCase();
                const proposal = await store.getProposal(roomId, id);
                if (!proposal) {
                    return errorResponse('Proposal not found', 404);
                }
                const now = Date.now();
                if (isExpired(proposal, proposalTtlMs, now)) {
                    await store.removeProposal(roomId, id);
                    opts?.onUpdate?.('proposal:expired', { roomId, proposalId: id });
                    return errorResponse('Proposal has expired', 410);
                }
                const body = (await req.json().catch(() => null)) as Record<string, any> | null;
                const receiptCiphertextBase64 = requireBase64String(
                    body?.receiptCiphertextBase64,
                    'receiptCiphertextBase64',
                    32768,
                );
                proposal.receiptCiphertextBase64 = receiptCiphertextBase64;
                proposal.updatedAt = now;
                await store.saveProposal(proposal);
                opts?.onUpdate?.('proposal:receipt', {
                    roomId,
                    proposalId: proposal.id,
                    envelopes: Object.keys(proposal.envelopes).length,
                    signatures: Object.keys(proposal.signatures).length,
                    cipherBytes: receiptCiphertextBase64.length,
                });
                return jsonResponse({ proposal });
            }

            const deleteMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/proposals\/([^/]+)$/);
            if (deleteMatch && req.method === 'DELETE') {
                const roomId = requireRoomId(deleteMatch[1]);
                const id = decodeURIComponent(deleteMatch[2]).trim().toLowerCase();
                const proposal = await store.getProposal(roomId, id);
                if (!proposal) {
                    return errorResponse('Proposal not found', 404);
                }
                if (proposal.deleteTokenHash) {
                    const rawToken =
                        req.headers.get('x-delete-token') ||
                        url.searchParams.get('deleteToken') ||
                        '';
                    const trimmed = rawToken.trim();
                    if (!trimmed) {
                        return errorResponse('Invalid or missing X-Delete-Token', 403);
                    }
                    const candidateHash = await sha256Hex(trimmed);
                    if (!timingSafeEqualHex(candidateHash, proposal.deleteTokenHash)) {
                        return errorResponse('Invalid or missing X-Delete-Token', 403);
                    }
                }
                await store.removeProposal(roomId, id);
                opts?.onUpdate?.('proposal:deleted', { roomId, proposalId: id });
                return jsonResponse({ ok: true });
            }

            return errorResponse('Not found', 404);
        } catch (err: any) {
            return errorResponse(err?.message || 'Blind relay request failed', 400);
        }
    };
}

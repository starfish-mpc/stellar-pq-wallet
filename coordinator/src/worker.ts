import {
    createRelayHandler,
    jsonResponse,
    type RelayPeerBinding,
    type RelayProposal,
    type RelayStore,
} from './core.js';
import { createSponsorHandler, type SponsorNetwork } from './sponsor.js';

type CfStorage = {
    get<T = unknown>(key: string): Promise<T | undefined>;
    put<T = unknown>(key: string, value: T): Promise<void>;
    delete(key: string): Promise<boolean>;
    list<T = unknown>(opts?: { prefix?: string }): Promise<Map<string, T>>;
};

type CfState = {
    storage: CfStorage;
    getWebSockets(): WebSocket[];
    acceptWebSocket?(ws: WebSocket): void;
};

type CfStub = {
    fetch(request: Request): Promise<Response>;
};

type CfNamespace = {
    idFromName(name: string): unknown;
    get(id: unknown): CfStub;
};

export type Env = {
    COORDINATOR: CfNamespace;
    ASSETS?: CfStub;
    FEE_PAYER_SECRET?: string;
    MAINNET_FEE_PAYER_SECRET?: string;
    TESTNET_FEE_PAYER_SECRET?: string;
    MAINNET_RPC_URL?: string;
    TESTNET_RPC_URL?: string;
    SPONSOR_ALLOWED_WASM_HASH?: string;
    SPONSOR_ALLOWED_WASM_HASHES?: string;
    SPONSOR_MAX_FEE_STROOPS?: string;
    SPONSOR_DAILY_LIMIT?: string;
};

const PEER_PREFIX = 'peer:';
const PROPOSAL_PREFIX = 'proposal:';

export class CoordinatorRoom {
    private readonly state: CfState;
    private readonly handleHttp: (req: Request) => Promise<Response>;
    private readonly handleSponsor: (req: Request) => Promise<Response>;

    constructor(state: CfState, env?: Env) {
        this.state = state;
        const store: RelayStore = {
            listPeers: async (_roomId: string) => {
                const map = await this.state.storage.list<RelayPeerBinding>({ prefix: PEER_PREFIX });
                return Array.from(map.values());
            },
            savePeer: async (peer: RelayPeerBinding) => {
                await this.state.storage.put(`${PEER_PREFIX}${peer.keyId}`, peer);
            },
            listProposals: async (_roomId: string) => {
                const map = await this.state.storage.list<RelayProposal>({ prefix: PROPOSAL_PREFIX });
                return Array.from(map.values());
            },
            getProposal: async (_roomId: string, id: string) => {
                const found = await this.state.storage.get<RelayProposal>(`${PROPOSAL_PREFIX}${id}`);
                return found ?? null;
            },
            saveProposal: async (proposal: RelayProposal) => {
                await this.state.storage.put(`${PROPOSAL_PREFIX}${proposal.id}`, proposal);
            },
            removeProposal: async (_roomId: string, id: string) => {
                return this.state.storage.delete(`${PROPOSAL_PREFIX}${id}`);
            },
        };

        this.handleHttp = createRelayHandler(store, {
            mode: 'cloudflare-durable-object',
            onUpdate: (event, meta) => {
                const payload = JSON.stringify({ event, meta });
                for (const ws of this.state.getWebSockets?.() ?? []) {
                    try {
                        ws.send(payload);
                    } catch {
                        // Ignore closed socket handles
                    }
                }
            },
        });

        this.handleSponsor = createSponsorHandler(
            (network: SponsorNetwork) => ({
                secret:
                    network === 'public'
                        ? env?.MAINNET_FEE_PAYER_SECRET || env?.FEE_PAYER_SECRET
                        : env?.TESTNET_FEE_PAYER_SECRET ||
                          env?.FEE_PAYER_SECRET ||
                          env?.MAINNET_FEE_PAYER_SECRET,
                rpcUrl: network === 'public' ? env?.MAINNET_RPC_URL : env?.TESTNET_RPC_URL,
                allowedWasmHashes: env?.SPONSOR_ALLOWED_WASM_HASHES || env?.SPONSOR_ALLOWED_WASM_HASH,
                maxFeeStroops: env?.SPONSOR_MAX_FEE_STROOPS ? Number(env.SPONSOR_MAX_FEE_STROOPS) : undefined,
                dailyLimit: env?.SPONSOR_DAILY_LIMIT ? Number(env.SPONSOR_DAILY_LIMIT) : undefined,
            }),
            {
                wasmCache: {
                    get: async (key: string) => {
                        const val = await this.state.storage.get<string>(key);
                        return val ?? null;
                    },
                    set: async (key: string, val: string) => {
                        await this.state.storage.put(key, val);
                    },
                },
                secretStore: {
                    get: async (key: string) => {
                        const val = await this.state.storage.get<string>(key);
                        return val ?? null;
                    },
                    set: async (key: string, val: string) => {
                        await this.state.storage.put(key, val);
                    },
                },
            },
        );
    }

    async fetch(request: Request): Promise<Response> {
        const url = new URL(request.url);
        if (url.pathname.startsWith('/api/sponsor/')) {
            return this.handleSponsor(request);
        }
        if (url.pathname === '/ws' && (request.headers.get('Upgrade') || '').toLowerCase() === 'websocket') {
            const pairCtor = (globalThis as any).WebSocketPair;
            if (!pairCtor || !this.state.acceptWebSocket) {
                return new Response('WebSocket not supported', { status: 400 });
            }
            const pair = new pairCtor();
            this.state.acceptWebSocket(pair[1]);
            const roomId = url.searchParams.get('roomId')?.trim().toLowerCase() || '';
            try {
                pair[1].send(JSON.stringify({ event: 'connected', meta: { roomId } }));
            } catch {
                // Ignore if client disconnected immediately
            }
            return new Response(null, { status: 101, webSocket: pair[0] } as any);
        }
        return this.handleHttp(request);
    }

    webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
        if (typeof message === 'string' && message === 'ping') {
            try {
                ws.send('pong');
            } catch {
                // Ignore closed socket
            }
        }
    }

    webSocketClose(): void {
        // Handled by Durable Object hibernation runtime
    }

    webSocketError(): void {
        // Handled by Durable Object hibernation runtime
    }
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        if (request.method === 'OPTIONS') {
            return new Response(null, {
                status: 204,
                headers: {
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
                    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Delete-Token',
                },
            });
        }

        const url = new URL(request.url);
        const pathname = url.pathname.replace(/\/+$/, '') || '/';

        if (request.method === 'GET' && pathname === '/health') {
            return jsonResponse({
                ok: true,
                mode: 'cloudflare-durable-object',
                protocol: 'pq-e2ee-relay-v1',
                kem: 'ML-KEM-1024',
                aead: 'ChaCha20-Poly1305',
            });
        }

        if (pathname.startsWith('/api/sponsor/')) {
            const id = env.COORDINATOR.idFromName('sponsor:global');
            const stub = env.COORDINATOR.get(id);
            return stub.fetch(request);
        }

        const roomMatch = pathname.match(/^\/api\/rooms\/([0-9a-fA-F]{64})(?:\/|$)/);
        const isWs = pathname === '/ws';
        if (roomMatch || isWs) {
            const wsRoomId = isWs ? url.searchParams.get('roomId')?.trim() : undefined;
            const roomId = (roomMatch?.[1] || wsRoomId || '').toLowerCase();

            if (!/^[0-9a-f]{64}$/.test(roomId)) {
                return jsonResponse({ error: 'Valid 64-char hex roomId is required' }, 404);
            }

            const id = env.COORDINATOR.idFromName(roomId);
            const stub = env.COORDINATOR.get(id);
            return stub.fetch(request);
        }

        if (pathname === '/api' || pathname.startsWith('/api/')) {
            return jsonResponse({ error: 'Not found' }, 404);
        }

        if (env.ASSETS) {
            return env.ASSETS.fetch(request);
        }

        return jsonResponse({ error: 'Not found' }, 404);
    },
};

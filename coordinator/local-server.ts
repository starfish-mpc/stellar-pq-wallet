import http from 'node:http';
import StellarSdkDefault, * as StellarSdkNs from '@stellar/stellar-sdk';
import { WebSocketServer, type WebSocket as WsSocket } from 'ws';
import {
    createRelayHandler,
    type RelayPeerBinding,
    type RelayProposal,
    type RelayStore,
} from './src/core.js';
import { createSponsorHandler, type SponsorNetwork } from './src/sponsor.js';

const sdk = ((StellarSdkDefault as any)?.Keypair ? StellarSdkDefault : StellarSdkNs) as typeof StellarSdkNs;
const { Keypair, StrKey } = sdk;

const PORT = Number(process.env.PORT || 3100);
const HOST = process.env.HOST || '127.0.0.1';

type RoomData = {
    peers: Map<string, RelayPeerBinding>;
    proposals: Map<string, RelayProposal>;
};

export function createMemoryRelayStore(): RelayStore {
    const rooms = new Map<string, RoomData>();

    function getRoom(roomId: string): RoomData {
        let room = rooms.get(roomId);
        if (!room) {
            room = { peers: new Map(), proposals: new Map() };
            rooms.set(roomId, room);
        }
        return room;
    }

    return {
        async listPeers(roomId: string) {
            return Array.from(getRoom(roomId).peers.values()).map((p) => structuredClone(p));
        },
        async savePeer(peer: RelayPeerBinding) {
            getRoom(peer.roomId).peers.set(peer.keyId, structuredClone(peer));
        },
        async listProposals(roomId: string) {
            return Array.from(getRoom(roomId).proposals.values()).map((p) => structuredClone(p));
        },
        async getProposal(roomId: string, id: string) {
            const found = getRoom(roomId).proposals.get(id);
            return found ? structuredClone(found) : null;
        },
        async saveProposal(proposal: RelayProposal) {
            getRoom(proposal.roomId).proposals.set(proposal.id, structuredClone(proposal));
        },
        async removeProposal(roomId: string, id: string) {
            return getRoom(roomId).proposals.delete(id);
        },
    };
}

export function createLocalRelayServer() {
    const store = createMemoryRelayStore();
    const roomSockets = new Map<string, Set<WsSocket>>();

    function broadcastToRoom(roomId: string, payload: string) {
        const sockets = roomSockets.get(roomId);
        if (!sockets || sockets.size === 0) {
            return;
        }
        for (const ws of sockets) {
            if (ws.readyState === 1) {
                try {
                    ws.send(payload);
                } catch {
                    // Ignore closed socket errors
                }
            }
        }
    }

    const handler = createRelayHandler(store, {
        mode: 'local-memory',
        onUpdate: (event, meta) => {
            if (meta) {
                console.log(
                    `[relay] ${event} room=${meta.roomId.slice(0, 10)}... id=${meta.proposalId ?? '-'} envelopes=${meta.envelopes ?? 0} sigs=${meta.signatures ?? 0} cipherBytes=${meta.cipherBytes ?? 0}`,
                );
                if (meta.roomId) {
                    broadcastToRoom(meta.roomId, JSON.stringify({ event, meta }));
                }
            } else {
                console.log(`[relay] ${event}`);
            }
        },
    });

    const handleSponsor = createSponsorHandler(
        (network: SponsorNetwork) => ({
            secret:
                network === 'public'
                    ? process.env.MAINNET_FEE_PAYER_SECRET || process.env.FEE_PAYER_SECRET
                    : process.env.TESTNET_FEE_PAYER_SECRET ||
                      process.env.FEE_PAYER_SECRET ||
                      process.env.MAINNET_FEE_PAYER_SECRET,
            rpcUrl: network === 'public' ? process.env.MAINNET_RPC_URL : process.env.TESTNET_RPC_URL,
            allowedWasmHashes:
                process.env.SPONSOR_ALLOWED_WASM_HASHES || process.env.SPONSOR_ALLOWED_WASM_HASH,
            maxFeeStroops: process.env.SPONSOR_MAX_FEE_STROOPS
                ? Number(process.env.SPONSOR_MAX_FEE_STROOPS)
                : undefined,
            dailyLimit: process.env.SPONSOR_DAILY_LIMIT
                ? Number(process.env.SPONSOR_DAILY_LIMIT)
                : undefined,
        }),
        {
            onSponsorTx: ({ network, kind, txHash, feeStroops }) => {
                console.log(`[sponsor:${network}] ${kind} tx=${txHash} fee=${feeStroops} stroops`);
            },
        },
    );

    const server = http.createServer(async (req, res) => {
        const origin = `http://${req.headers.host || `${HOST}:${PORT}`}`;
        const url = new URL(req.url || '/', origin);

        const chunks: Buffer[] = [];
        for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const bodyBuf = Buffer.concat(chunks);

        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') {
                headers.set(k, v);
            } else if (Array.isArray(v)) {
                headers.set(k, v.join(', '));
            }
        }

        const webReq = new Request(url.toString(), {
            method: req.method || 'GET',
            headers,
            body: req.method !== 'GET' && req.method !== 'HEAD' && bodyBuf.length > 0 ? bodyBuf : undefined,
        });

        const webRes = url.pathname.startsWith('/api/sponsor/')
            ? await handleSponsor(webReq)
            : await handler(webReq);
        const outHeaders: Record<string, string> = {};
        webRes.headers.forEach((value, key) => {
            outHeaders[key] = value;
        });
        res.writeHead(webRes.status, outHeaders);
        const outBuf = Buffer.from(await webRes.arrayBuffer());
        res.end(outBuf);
    });

    const wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url || '/', 'http://localhost');
        const pathMatch = url.pathname.match(/^\/api\/rooms\/([0-9a-fA-F]{64})\/ws$/);
        const rawRoomId = url.pathname === '/ws' ? url.searchParams.get('roomId') : pathMatch?.[1];
        const roomId = (rawRoomId || '').trim().toLowerCase();

        if (!/^[0-9a-f]{64}$/.test(roomId)) {
            socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
            socket.destroy();
            return;
        }

        wss.handleUpgrade(req, socket, head, (ws) => {
            let sockets = roomSockets.get(roomId);
            if (!sockets) {
                sockets = new Set();
                roomSockets.set(roomId, sockets);
            }
            sockets.add(ws);

            const removeSocket = () => {
                const set = roomSockets.get(roomId);
                if (!set) return;
                set.delete(ws);
                if (set.size === 0) {
                    roomSockets.delete(roomId);
                }
            };

            ws.on('message', (data) => {
                if (String(data) === 'ping') {
                    ws.send('pong');
                }
            });
            ws.on('close', removeSocket);
            ws.on('error', removeSocket);

            ws.send(JSON.stringify({ event: 'connected', meta: { roomId } }));
        });
    });

    server.on('close', () => {
        wss.close();
    });

    return server;
}

export const createLocalCoordinatorServer = createLocalRelayServer;

if (import.meta.url === `file://${process.argv[1]}`) {
    const server = createLocalRelayServer();
    server.listen(PORT, HOST, () => {
        const rawMainnetSecret = (
            process.env.MAINNET_FEE_PAYER_SECRET ||
            process.env.FEE_PAYER_SECRET ||
            ''
        ).trim();
        const rawTestnetSecret = (
            process.env.TESTNET_FEE_PAYER_SECRET ||
            process.env.FEE_PAYER_SECRET ||
            process.env.MAINNET_FEE_PAYER_SECRET ||
            ''
        ).trim();
        const mainnetStatus =
            rawMainnetSecret && StrKey.isValidEd25519SecretSeed(rawMainnetSecret)
                ? `Mainnet=${Keypair.fromSecret(rawMainnetSecret).publicKey()}`
                : 'Mainnet=unconfigured';
        const testnetStatus =
            rawTestnetSecret && StrKey.isValidEd25519SecretSeed(rawTestnetSecret)
                ? `Testnet=${Keypair.fromSecret(rawTestnetSecret).publicKey()}`
                : 'Testnet=auto-ephemeral';
        console.log(
            `Stellar PQ E2EE Blind Relay (ML-KEM-1024 + ChaCha20-Poly1305) running at http://${HOST}:${PORT} · Sponsor(${testnetStatus}, ${mainnetStatus})`,
        );
    });
}

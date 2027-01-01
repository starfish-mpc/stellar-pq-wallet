import StellarSdkDefault, * as StellarSdkNs from '@stellar/stellar-sdk/minimal';

import { openDialog } from '../dialog.js';
import { ExtensionMultisigManager, type OnChainPolicy } from '../multisigRelay.js';
import {
    DEFAULT_WASM_HASH,
    deployPqAccount,
    fetchContractXlmBalance,
    fetchSponsorInfo,
    fundViaSponsorTestnet,
    generatePqKey,
    getNetworkConfig,
    inspectAuthEntryPreimage,
    normalizeStellarNetworkId,
    parseSignerSpec,
    rotatePqAccount,
    signAuthEntryWithAccount,
    signMessageWithAccount,
    toPublicAccount,
    type PqKeyType,
    type SponsorInfoResponse,
    type StellarNetworkId,
    type StoredPqAccount,
} from '../pq.js';
import { dialogStorage, isFirefoxBrowser, webext } from '../webext.js';
import type { Account as WalletDappAccount } from '../wallets/types.js';

const sdk = ((StellarSdkDefault as any)?.StrKey ? StellarSdkDefault : StellarSdkNs) as typeof StellarSdkNs;
const { StrKey } = sdk;

const STORAGE_ACCOUNTS_KEY = 'pqAccounts';
const STORAGE_CONNECTIONS_KEY = 'pqConnections';
const STORAGE_NETWORK_KEY = 'pqActiveNetwork';
const SPONSOR_URL = 'https://stellar-pq.starfish.industries';
const MULTISIG_SYNC_ALARM = 'pq-multisig-sync';

const multisig = new ExtensionMultisigManager(SPONSOR_URL, getAccounts);

function setupMultisigSync() {
    try {
        webext.alarms?.create?.(MULTISIG_SYNC_ALARM, { periodInMinutes: 0.5 });
    } catch {
        try {
            webext.alarms?.create?.(MULTISIG_SYNC_ALARM, { periodInMinutes: 1 });
        } catch {
            // Ignore alarm errors on unsupported browsers
        }
    }
}

webext.alarms?.onAlarm?.addListener?.((alarm) => {
    if (alarm.name === MULTISIG_SYNC_ALARM) {
        void multisig.syncAllAccounts().catch(() => {});
    }
});

webext.runtime.onStartup?.addListener?.(() => {
    setupMultisigSync();
    void multisig.syncAllAccounts().catch(() => {});
});

webext.runtime.onInstalled?.addListener?.(() => {
    setupMultisigSync();
    void multisig.syncAllAccounts().catch(() => {});
});

setupMultisigSync();
void multisig.syncAllAccounts().catch(() => {});

async function getActiveNetwork(): Promise<StellarNetworkId> {
    const res = await webext.storage.local.get(STORAGE_NETWORK_KEY);
    return normalizeStellarNetworkId(typeof res[STORAGE_NETWORK_KEY] === 'string' ? res[STORAGE_NETWORK_KEY] : 'testnet');
}

async function saveActiveNetwork(network: StellarNetworkId): Promise<void> {
    await webext.storage.local.set({ [STORAGE_NETWORK_KEY]: network });
}

async function withKeepAlive<T>(fn: () => Promise<T>): Promise<T> {
    const timer = setInterval(() => {
        try {
            void webext.runtime?.getPlatformInfo?.();
        } catch {
            // Ignore keep-alive ping errors
        }
    }, 20_000);
    try {
        return await fn();
    } finally {
        clearInterval(timer);
    }
}

async function getAccounts(): Promise<StoredPqAccount[]> {
    const res = await webext.storage.local.get(STORAGE_ACCOUNTS_KEY);
    return Array.isArray(res[STORAGE_ACCOUNTS_KEY]) ? res[STORAGE_ACCOUNTS_KEY] : [];
}

async function saveAccounts(accounts: StoredPqAccount[]): Promise<void> {
    await webext.storage.local.set({ [STORAGE_ACCOUNTS_KEY]: accounts });
}

async function getConnections(): Promise<Record<string, string[]>> {
    const res = await webext.storage.local.get(STORAGE_CONNECTIONS_KEY);
    const val = res[STORAGE_CONNECTIONS_KEY];
    return val && typeof val === 'object' && !Array.isArray(val) ? val : {};
}

async function saveConnections(connections: Record<string, string[]>): Promise<void> {
    await webext.storage.local.set({ [STORAGE_CONNECTIONS_KEY]: connections });
}

function toWalletDappAccounts(accounts: StoredPqAccount[]): WalletDappAccount[] {
    return accounts
        .filter((a) => a.deployed && a.contractId)
        .map((a) => ({
            address: a.contractId!,
            publicKey: a.publicKeyHex,
            keyType: a.keyType,
            keyId: a.keyIdHex,
            name: a.name,
            network: normalizeStellarNetworkId(a.network),
        }));
}

async function handleConnect(message: any, sender: chrome.runtime.MessageSender) {
    const origin = String(message.data?.origin || '');
    const silent = Boolean(message.data?.silent);
    const allAccounts = await getAccounts();
    const deployedAccounts = allAccounts.filter((a) => a.deployed && a.contractId);

    const connections = await getConnections();
    const savedAddresses = connections[origin];

    if (savedAddresses && savedAddresses.length > 0) {
        const savedSet = new Set(savedAddresses);
        const matching = deployedAccounts.filter((a) => savedSet.has(a.contractId!));
        if (matching.length > 0) {
            return toWalletDappAccounts(matching);
        }
    }

    if (silent) {
        return [];
    }

    await dialogStorage.set({
        accounts: deployedAccounts.map(toPublicAccount),
    });

    const selectedAddresses = await withKeepAlive(() =>
        openDialog<string[]>('connect.html', message, sender),
    );
    const selectedSet = new Set(selectedAddresses || []);
    const matched = deployedAccounts.filter((a) => selectedSet.has(a.contractId!));

    if (matched.length === 0) {
        throw new Error('No deployed smart account selected');
    }

    connections[origin] = matched.map((a) => a.contractId!);
    await saveConnections(connections);

    return toWalletDappAccounts(matched);
}

async function handleSign(message: any, sender: chrome.runtime.MessageSender) {
    const method = message.data?.method;
    const params = message.data?.params || {};
    const address = String(params.address || '').trim();
    const accounts = await getAccounts();
    const accountIdx = accounts.findIndex((a) => a.contractId === address || a.keyIdHex === address);
    const account = accountIdx >= 0 ? accounts[accountIdx] : undefined;
    if (!account) {
        throw new Error(`Account not found in wallet: ${address}`);
    }

    let decoded: ReturnType<typeof inspectAuthEntryPreimage> | undefined;
    let policy: OnChainPolicy | undefined;
    if (method === 'signAuthEntry') {
        const authEntryBase64 = String(params.authEntry || '');
        decoded = inspectAuthEntryPreimage(authEntryBase64);
        if (account.deployed && account.contractId) {
            const accNetwork = normalizeStellarNetworkId(account.network);
            policy = await multisig.getOrFetchPolicy(account.contractId, accNetwork).catch(() => undefined);
            if (
                policy &&
                accountIdx >= 0 &&
                (account.threshold !== policy.threshold || account.signerCount !== policy.signers.length)
            ) {
                accounts[accountIdx] = {
                    ...account,
                    threshold: policy.threshold,
                    signerCount: policy.signers.length,
                };
                await saveAccounts(accounts);
            }
        }
    }

    const effectiveThreshold = policy?.threshold ?? account.threshold ?? 1;
    const effectiveSignerCount = policy?.signers.length ?? account.signerCount ?? 1;

    const dialogMessage = {
        ...message,
        data: {
            ...message.data,
            accountName: account.name,
            accountKeyType: account.keyType,
            accountKeyId: account.keyIdHex,
            decoded,
            ...(effectiveThreshold > 1
                ? {
                      multisig: {
                          mode: 'propose' as const,
                          threshold: effectiveThreshold,
                          signerCount: effectiveSignerCount,
                      },
                  }
                : {}),
        },
    };

    await withKeepAlive(() => openDialog<null>('sign.html', dialogMessage, sender));

    if (method === 'signAuthEntry') {
        const authEntryBase64 = String(params.authEntry || '');
        const localSig = signAuthEntryWithAccount(account, authEntryBase64, params.networkPassphrase);
        if (policy && policy.threshold > 1) {
            return withKeepAlive(() =>
                multisig.proposeAndAwaitQuorum({
                    account: {
                        ...account,
                        threshold: policy!.threshold,
                        signerCount: policy!.signers.length,
                    },
                    authEntryBase64,
                    networkPassphrase: params.networkPassphrase,
                    origin: message.data?.origin,
                    hostname: message.data?.hostname,
                    title: message.data?.title,
                    decoded,
                    policy: policy!,
                    localSig,
                }),
            );
        }
        return localSig;
    }

    if (method === 'signMessage') {
        return signMessageWithAccount(account, String(params.message || ''));
    }

    throw new Error(`Unsupported signing method: ${String(method)}`);
}

async function handleDappMessage(message: any, sender: chrome.runtime.MessageSender) {
    const method = message.data?.method;
    if (method === 'standard:connect') {
        return handleConnect(message, sender);
    }
    if (method === 'standard:disconnect') {
        const origin = String(message.data?.origin || '');
        if (origin) {
            const connections = await getConnections();
            delete connections[origin];
            await saveConnections(connections);
        }
        return { ok: true };
    }
    if (method === 'signAuthEntry' || method === 'signMessage') {
        return handleSign(message, sender);
    }
    throw new Error(`Unsupported Wallet Standard method: ${String(method)}`);
}

async function handleAdminAction(message: any) {
    const action = message.action;

    if (action === 'getState') {
        const [accounts, connections, activeNetwork] = await Promise.all([
            getAccounts(),
            getConnections(),
            getActiveNetwork(),
        ]);
        const netCfg = getNetworkConfig(activeNetwork);
        let sponsorInfo: SponsorInfoResponse | null = null;
        let sponsorError: string | null = null;
        await Promise.all([
            fetchSponsorInfo(SPONSOR_URL, activeNetwork)
                .then((info) => {
                    sponsorInfo = info;
                })
                .catch((err: any) => {
                    sponsorError = err?.message || String(err);
                }),
            multisig.syncAllAccounts().catch(() => {}),
        ]);
        return {
            accounts: accounts.map(toPublicAccount),
            connections,
            activeNetwork,
            sponsorUrl: SPONSOR_URL,
            sponsorInfo,
            sponsorError,
            rpcUrl: netCfg.rpcUrl,
            wasmHash: DEFAULT_WASM_HASH,
            multisig: multisig.getSnapshot(),
        };
    }

    if (action === 'syncMultisig') {
        await multisig.syncAllAccounts(true);
        return { multisig: multisig.getSnapshot() };
    }

    if (action === 'coSignProposal') {
        const roomId = String(message.roomId || '').trim().toLowerCase();
        const proposalId = String(message.proposalId || '').trim().toLowerCase();
        const accountId = String(message.accountId || '').trim();
        const accounts = await getAccounts();
        const account = accounts.find((a) => a.id === accountId);
        if (!account) {
            throw new Error('Matching local PQ account not found');
        }
        let found = multisig.getUnlockedProposal(account.id, roomId, proposalId);
        if (!found) {
            await multisig.syncAccountRoom(account, true);
            found = multisig.getUnlockedProposal(account.id, roomId, proposalId);
        }
        if (!found) {
            throw new Error('Multi-sig proposal is no longer available or already completed');
        }
        if (found.publicProposal.alreadySignedByMe) {
            throw new Error('You have already signed this proposal');
        }

        const dialogMessage = {
            id: `cosign-${proposalId}-${Date.now()}`,
            data: {
                method: 'signAuthEntry',
                origin: found.plaintext.origin || 'Stellar PQ Wallet',
                hostname: found.plaintext.hostname || 'Co-Sign Proposal',
                title: found.plaintext.title || 'E2EE Multi-Sig Proposal',
                accountName: account.name,
                accountKeyType: account.keyType,
                accountKeyId: account.keyIdHex,
                decoded: found.plaintext.decoded,
                multisig: {
                    mode: 'cosign' as const,
                    threshold: found.plaintext.threshold,
                    signerCount: found.plaintext.signerCount,
                    signedCount: found.publicProposal.validSignatures.length,
                    createdByLabel: found.plaintext.createdByLabel,
                },
                params: {
                    address: found.plaintext.contractId,
                    authEntry: found.plaintext.authEntryBase64,
                    networkPassphrase: found.plaintext.networkPassphrase,
                },
            },
        };

        await withKeepAlive(() => openDialog<null>('sign.html', dialogMessage));
        await withKeepAlive(() => multisig.coSignUnlockedProposal({ account, roomId, proposalId }));
        return { ok: true, multisig: multisig.getSnapshot() };
    }

    if (action === 'cancelMultisigProposal') {
        const roomId = String(message.roomId || '').trim().toLowerCase();
        const proposalId = String(message.proposalId || '').trim().toLowerCase();
        const accountId = typeof message.accountId === 'string' ? message.accountId : undefined;
        await multisig.cancelOrDeleteProposal({ roomId, proposalId, accountId });
        return { ok: true, multisig: multisig.getSnapshot() };
    }

    if (action === 'setNetwork') {
        const network = normalizeStellarNetworkId(message.network);
        await saveActiveNetwork(network);
        return { activeNetwork: network };
    }

    if (action === 'createKey') {
        const keyType: PqKeyType = message.keyType || 'ml-dsa-44';
        const acc = generatePqKey(keyType, message.name);
        const accounts = await getAccounts();
        accounts.unshift(acc);
        await saveAccounts(accounts);
        return { account: toPublicAccount(acc) };
    }

    if (action === 'deployAccount') {
        const accounts = await getAccounts();
        const idx = accounts.findIndex((a) => a.id === message.accountId);
        if (idx < 0) {
            throw new Error('Account not found');
        }
        const network = message.network
            ? normalizeStellarNetworkId(message.network)
            : await getActiveNetwork();
        const rawExtras: string[] = Array.isArray(message.extraSignerSpecs)
            ? message.extraSignerSpecs
            : [];
        const extraSigners = rawExtras
            .map((s) => String(s || '').trim())
            .filter(Boolean)
            .map((spec) => {
                const parsed = parseSignerSpec(spec);
                return { keyType: parsed.keyType, publicKey: parsed.publicKey };
            });
        const threshold =
            message.threshold !== undefined ? Number(message.threshold) : 1;
        const fundXlm = network === 'testnet' ? String(message.fundXlm ?? '10') : '0';

        const res = await withKeepAlive(async () =>
            deployPqAccount(accounts[idx], {
                network,
                sponsorUrl: SPONSOR_URL,
                wasmHash: DEFAULT_WASM_HASH,
                fundXlm,
                extraSigners,
                threshold,
            }),
        );

        accounts[idx] = {
            ...accounts[idx],
            network,
            deployed: true,
            contractId: res.contractId,
            deployTxHash: res.deployTxHash,
            threshold: res.threshold,
            signerCount: res.signerCount,
        };
        await saveAccounts(accounts);
        void multisig.syncAllAccounts().catch(() => {});

        return {
            account: toPublicAccount(accounts[idx]),
            deployTxHash: res.deployTxHash,
            fundTxHash: res.fundTxHash,
            deployerPublicKey: res.deployerPublicKey,
        };
    }

    if (action === 'linkContract') {
        const contractId = String(message.contractId || '').trim();
        if (!StrKey.isValidContract(contractId)) {
            throw new Error(`Invalid contract ID '${contractId}'`);
        }
        const network = message.network
            ? normalizeStellarNetworkId(message.network)
            : await getActiveNetwork();
        const netCfg = getNetworkConfig(network);

        const policy = await multisig.getOrFetchPolicy(contractId, network, true);
        if (policy.signers.length === 0) {
            throw new Error(`Contract ${contractId} returned no PQ signers on ${netCfg.label}`);
        }

        const accounts = await getAccounts();
        const policyKeyIds = new Set(policy.signers.map((s) => s.keyIdHex));
        let idx = -1;
        if (message.accountId) {
            idx = accounts.findIndex((a) => a.id === message.accountId);
            if (idx < 0) {
                throw new Error('Selected local key not found');
            }
            if (!policyKeyIds.has(accounts[idx].keyIdHex)) {
                throw new Error(
                    `Local key ${accounts[idx].keyIdHex.slice(0, 10)}... is not enrolled on ${contractId}`,
                );
            }
        } else {
            idx = accounts.findIndex((a) => policyKeyIds.has(a.keyIdHex));
            if (idx < 0) {
                throw new Error(
                    `None of your local PQ keys match the ${policy.signers.length} on-chain signer(s) of ${contractId}`,
                );
            }
        }

        accounts[idx] = {
            ...accounts[idx],
            network,
            deployed: true,
            contractId,
            threshold: policy.threshold,
            signerCount: policy.signers.length,
        };
        await saveAccounts(accounts);
        void multisig.syncAllAccounts().catch(() => {});

        return {
            account: toPublicAccount(accounts[idx]),
            policy,
        };
    }

    if (action === 'createAndDeploy') {
        const keyType: PqKeyType = message.keyType || 'ml-dsa-44';
        const network = message.network
            ? normalizeStellarNetworkId(message.network)
            : await getActiveNetwork();
        const acc = generatePqKey(keyType, message.name);
        const accounts = await getAccounts();
        accounts.unshift(acc);
        await saveAccounts(accounts);

        const fundXlm = network === 'testnet' ? String(message.fundXlm ?? '10') : '0';
        const res = await withKeepAlive(async () =>
            deployPqAccount(acc, {
                network,
                sponsorUrl: SPONSOR_URL,
                wasmHash: DEFAULT_WASM_HASH,
                fundXlm,
            }),
        );

        const latest = await getAccounts();
        const idx = latest.findIndex((a) => a.id === acc.id);
        if (idx >= 0) {
            latest[idx] = {
                ...latest[idx],
                network,
                deployed: true,
                contractId: res.contractId,
                deployTxHash: res.deployTxHash,
                threshold: res.threshold,
                signerCount: res.signerCount,
            };
            await saveAccounts(latest);
            void multisig.syncAllAccounts().catch(() => {});
        }

        return {
            account: toPublicAccount(
                idx >= 0
                    ? latest[idx]
                    : { ...acc, network, deployed: true, contractId: res.contractId, deployTxHash: res.deployTxHash },
            ),
            deployTxHash: res.deployTxHash,
            fundTxHash: res.fundTxHash,
            deployerPublicKey: res.deployerPublicKey,
        };
    }

    if (action === 'fundAccount') {
        const accounts = await getAccounts();
        const acc = accounts.find((a) => a.id === message.accountId);
        if (!acc?.contractId) {
            throw new Error('Deploy contract first before funding');
        }
        if (normalizeStellarNetworkId(acc.network) !== 'testnet') {
            throw new Error('Faucet funding is Testnet-only; send real XLM directly to your C... address');
        }
        const amountXlm = String(message.amountXlm ?? '10');
        return withKeepAlive(async () => fundViaSponsorTestnet(SPONSOR_URL, acc.contractId!, amountXlm));
    }

    if (action === 'rotateKey') {
        const accounts = await getAccounts();
        const idx = accounts.findIndex((a) => a.id === message.accountId);
        if (idx < 0) {
            throw new Error('Account not found');
        }
        const current = accounts[idx];
        if (!current.deployed || !current.contractId) {
            throw new Error('Deploy contract first before rotating keys');
        }

        const accNetwork = normalizeStellarNetworkId(current.network);
        const newKeyType: PqKeyType = message.newKeyType || current.keyType;
        const previousKeyType = current.keyType;
        const previousKeyId = current.keyIdHex;

        const res = await withKeepAlive(async () =>
            rotatePqAccount(current, newKeyType, {
                network: accNetwork,
                sponsorUrl: SPONSOR_URL,
            }),
        );

        const latest = await getAccounts();
        const latestIdx = latest.findIndex((a) => a.id === current.id);
        if (latestIdx >= 0) {
            latest[latestIdx] = res.updatedAccount;
            await saveAccounts(latest);
            void multisig.syncAllAccounts(true).catch(() => {});
        }

        return {
            account: toPublicAccount(res.updatedAccount),
            txHash: res.txHash,
            ledger: res.ledger,
            previousKeyType,
            previousKeyId,
            deployerPublicKey: res.deployerPublicKey,
        };
    }

    if (action === 'getBalances') {
        const accounts = await getAccounts();
        const deployed = accounts.filter((a) => a.deployed && a.contractId);
        const entries = await Promise.all(
            deployed.map(async (a) => {
                const net = normalizeStellarNetworkId(a.network);
                const bal = await fetchContractXlmBalance(a.contractId!, { network: net }).catch(() => '—');
                return [a.contractId!, bal] as const;
            }),
        );
        return { balances: Object.fromEntries(entries) };
    }

    if (action === 'deleteAccount') {
        const accounts = await getAccounts();
        const target = accounts.find((a) => a.id === message.accountId);
        const remaining = accounts.filter((a) => a.id !== message.accountId);
        await saveAccounts(remaining);

        if (target?.contractId) {
            const connections = await getConnections();
            let changed = false;
            for (const [origin, addrs] of Object.entries(connections)) {
                const filtered = addrs.filter((addr) => addr !== target.contractId);
                if (filtered.length !== addrs.length) {
                    changed = true;
                    if (filtered.length === 0) {
                        delete connections[origin];
                    } else {
                        connections[origin] = filtered;
                    }
                }
            }
            if (changed) {
                await saveConnections(connections);
            }
        }
        void multisig.syncAllAccounts().catch(() => {});
        return { ok: true };
    }

    if (action === 'disconnectOrigin') {
        const origin = String(message.origin || '');
        const connections = await getConnections();
        delete connections[origin];
        await saveConnections(connections);
        return { ok: true };
    }

    throw new Error(`Unknown admin action: ${String(action)}`);
}

webext.runtime.onMessage.addListener((message: any, sender, sendResponse) => {
    if (message?.type === 'log') {
        console.log(...(Array.isArray(message.args) ? message.args : [message.args]));
        return false;
    }

    let task: Promise<{ result?: any; error?: string }> | undefined;
    if (message?.type === 'pqWalletMessageRequest') {
        task = handleDappMessage(message, sender)
            .then((result) => ({ result }))
            .catch((error: any) => ({ error: error?.message || String(error) }));
    } else if (message?.type === 'pqWalletAdmin') {
        task = handleAdminAction(message)
            .then((result) => ({ result }))
            .catch((error: any) => ({ error: error?.message || String(error) }));
    }

    if (!task) {
        return false;
    }

    if (isFirefoxBrowser) {
        return task as any;
    }

    void task.then(sendResponse);
    return true;
});

console.log('Stellar PQ Wallet background service worker loaded');

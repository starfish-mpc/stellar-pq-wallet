export type SendRequest = typeof sendRequest;

export const responseChannel = 'pqWalletMessageResponse';
export const requestChannel = 'pqWalletMessageRequest';

const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

export function getBridgeTargetOrigin(
    loc: Pick<Location, 'protocol' | 'origin'> | undefined = typeof window !== 'undefined' ? window.location : undefined,
): string | null {
    if (!loc) {
        return null;
    }
    if (loc.protocol !== 'http:' && loc.protocol !== 'https:') {
        return null;
    }
    if (!loc.origin || loc.origin === 'null') {
        return null;
    }
    return loc.origin;
}

export async function sendRequest<T = any>(data: Record<string, any>): Promise<T> {
    const targetOrigin = getBridgeTargetOrigin();
    if (!targetOrigin) {
        throw new Error('Stellar PQ Wallet is only supported on http(s) origins');
    }
    return new Promise((resolve, reject) => {
        const id =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : Math.random().toString(36).slice(2);

        function cleanup() {
            window.clearTimeout(timer);
            window.removeEventListener('message', handler);
        }

        const timer = window.setTimeout(() => {
            cleanup();
            reject(new Error('Wallet request timed out'));
        }, REQUEST_TIMEOUT_MS);

        function handler(event: MessageEvent) {
            if (event.source !== window || event.origin !== targetOrigin) {
                return;
            }

            if (event.data?.type === responseChannel && event.data?.id === id) {
                cleanup();
                if (event.data.error) {
                    reject(new Error(typeof event.data.error === 'string' ? event.data.error : event.data.error?.message || 'Wallet error'));
                } else {
                    resolve(event.data.result as T);
                }
            }
        }

        window.addEventListener('message', handler);
        window.postMessage({ type: requestChannel, data, id }, targetOrigin);
    });
}

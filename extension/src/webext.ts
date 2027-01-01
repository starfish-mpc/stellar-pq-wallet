export const isFirefoxBrowser = Boolean((globalThis as any).browser?.runtime?.id);

export const webext: typeof chrome =
    (globalThis as any).browser ?? (globalThis as any).chrome;

export const dialogStorage: chrome.storage.StorageArea =
    webext?.storage?.session ?? webext?.storage?.local;

export const dialogStorageArea: 'session' | 'local' = webext?.storage?.session
    ? 'session'
    : 'local';

export async function sendRuntimeMessage<T = any>(message: unknown): Promise<T> {
    const nativeBrowser = (globalThis as any).browser;
    if (nativeBrowser?.runtime?.sendMessage) {
        return nativeBrowser.runtime.sendMessage(message) as Promise<T>;
    }

    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(message, (response: T) => {
            const err = chrome.runtime.lastError;
            if (err) {
                reject(new Error(err.message || 'Extension communication error'));
                return;
            }
            resolve(response);
        });
    });
}

export function setActionBadge(text: string, color = '#10b981'): void {
    try {
        const api = (webext as any).action ?? (webext as any).browserAction;
        if (!api) {
            return;
        }
        if (typeof api.setBadgeText === 'function') {
            void Promise.resolve(api.setBadgeText({ text })).catch(() => {});
        }
        if (text && typeof api.setBadgeBackgroundColor === 'function') {
            void Promise.resolve(api.setBadgeBackgroundColor({ color })).catch(() => {});
        }
    } catch {
        // Ignore badge errors in unsupported contexts
    }
}

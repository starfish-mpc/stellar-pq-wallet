import { dialogStorage, dialogStorageArea, webext } from './webext.js';

type Dialog = {
    id: string;
    tabId: number;
    popupId: number;
    url: string;
};

const dialogs: Dialog[] = [];

function removePopupEntry(tabId: number) {
    const index = dialogs.findIndex((x) => x.tabId === tabId);
    if (index >= 0) {
        dialogs.splice(index, 1);
    }
}

type Resolver = {
    resolve: (arg: any) => void;
    reject: (reason?: any) => void;
};

const resolvers = new Map<string, Resolver>();

function resolver<T>(id: string): Promise<T> {
    return new Promise((resolve, reject) => {
        resolvers.set(id, { resolve, reject });
    });
}

export async function openDialog<T>(
    url: string,
    message: { id: string; data: Record<string, any> },
    sender?: chrome.runtime.MessageSender,
): Promise<T> {
    const { id } = message;
    await dialogStorage.set({
        dialog: {
            id,
            ...message.data,
        },
    });

    const tabId = sender?.tab?.id ?? -1;

    let top = 80;
    let left = 80;
    const width = 390;
    const height = 580;

    try {
        const currentWindow = await webext.windows.getLastFocused();
        if (currentWindow.top !== undefined && currentWindow.left !== undefined && currentWindow.width !== undefined) {
            top = Math.max(0, currentWindow.top + 80);
            left = Math.max(0, currentWindow.left + currentWindow.width - width - 20);
        }
    } catch {
        // Use fallback coordinates if window geometry is unavailable
    }

    const popupWindow = await webext.windows.create({
        url: webext.runtime.getURL(url),
        type: 'popup',
        top,
        left,
        width,
        height,
    });

    const popupId = popupWindow.id!;
    dialogs.push({ id, tabId, popupId, url });

    try {
        return await resolver<T>(id);
    } finally {
        removePopupEntry(tabId);
    }
}

export function dialogResponse(message: { id: string; result?: any; error?: { message?: string } | string }) {
    const entry = resolvers.get(message.id);
    if (entry) {
        resolvers.delete(message.id);
        void Promise.resolve(dialogStorage.remove(['dialog', 'dialogResponse'])).catch(() => {});
        if ('error' in message && message.error) {
            const msg = typeof message.error === 'string' ? message.error : message.error.message || 'User rejected';
            entry.reject(new Error(msg));
        } else {
            entry.resolve(message.result);
        }
    }
}

webext.storage.onChanged.addListener((changes, area) => {
    if (area === dialogStorageArea && changes.dialogResponse?.newValue) {
        dialogResponse(changes.dialogResponse.newValue as { id: string; result?: any; error?: { message?: string } | string });
    }
});

webext.windows.onRemoved.addListener((windowId) => {
    const dialog = dialogs.find((x) => x.popupId === windowId);
    if (dialog) {
        dialogResponse({
            id: dialog.id,
            error: { message: 'User rejected request' },
        });
        removePopupEntry(dialog.tabId);
    }
});

function closePopup(tabId: number) {
    const dialog = dialogs.find((x) => x.tabId === tabId);
    if (dialog) {
        void Promise.resolve(webext.windows.remove(dialog.popupId)).catch(() => {});
        removePopupEntry(tabId);
    }
}

webext.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status === 'loading') {
        closePopup(tabId);
    }
});

webext.tabs.onRemoved.addListener((tabId) => {
    closePopup(tabId);
});

import { getBridgeTargetOrigin } from '../messaging.js';
import { sendRuntimeMessage, webext } from '../webext.js';

const REQUEST_CHANNEL = 'pqWalletMessageRequest';
const RESPONSE_CHANNEL = 'pqWalletMessageResponse';

function postBridgeResponse(id: string, result?: unknown, error?: string) {
    const targetOrigin = getBridgeTargetOrigin();
    if (!targetOrigin) {
        return;
    }
    window.postMessage(
        {
            type: RESPONSE_CHANNEL,
            id,
            result,
            error,
        },
        targetOrigin,
    );
}

if (getBridgeTargetOrigin()) {
    window.addEventListener('message', (event) => {
        const targetOrigin = getBridgeTargetOrigin();
        if (!targetOrigin || event.source !== window || event.origin !== targetOrigin) {
            return;
        }

        if (event.data?.type === REQUEST_CHANNEL && typeof event.data.id === 'string') {
            const requestId = event.data.id;
            sendRuntimeMessage<{ result?: unknown; error?: string }>(event.data)
                .then((response) => {
                    if (!response) {
                        postBridgeResponse(requestId, undefined, 'No response from Stellar PQ Wallet');
                        return;
                    }
                    postBridgeResponse(requestId, response.result, response.error);
                })
                .catch((err: any) => {
                    postBridgeResponse(requestId, undefined, err?.message || String(err));
                });
        }
    });

    const script = document.createElement('script');
    script.src = webext.runtime.getURL('dist/inpage.js');
    script.onload = () => script.remove();
    (document.head || document.documentElement).appendChild(script);
}

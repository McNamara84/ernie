import axios from 'axios';

function waitForRetry(seconds: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const cancel = () => {
            window.clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = window.setTimeout(
            () => {
                signal.removeEventListener('abort', cancel);
                resolve();
            },
            Math.max(1, seconds) * 1000,
        );
        signal.addEventListener('abort', cancel, { once: true });
    });
}

export async function postCitationPreviewPage<T>(
    url: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
    setWaitingForLimit: (waiting: boolean) => void,
): Promise<T> {
    while (true) {
        const { data, status, headers } = await axios.post<T>(url, body, { signal, validateStatus: (status) => status === 200 || status === 429 });
        if (status !== 429) return data;

        const retryAfter = headers['retry-after'];
        const seconds = Number(retryAfter);
        if (!/^\d+$/.test(String(retryAfter)) || !Number.isSafeInteger(seconds) || seconds * 1000 > 2 ** 31 - 1) {
            throw new Error('Invalid Retry-After for citation preview.');
        }
        signal.throwIfAborted();
        setWaitingForLimit(true);
        await waitForRetry(seconds, signal);
        setWaitingForLimit(false);
    }
}

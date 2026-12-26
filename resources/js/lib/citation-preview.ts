import { apiFetch, toApiError } from '@/lib/api-client';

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
        const response = await apiFetch(url, { method: 'POST', body, signal });
        if (response.ok) return (await response.json()) as T;
        if (response.status !== 429) throw await toApiError(response);

        const retryAfter = response.headers.get('retry-after') ?? '';
        const seconds = Number(retryAfter);
        if (!/^\d+$/.test(retryAfter) || !Number.isSafeInteger(seconds) || seconds * 1000 > 2 ** 31 - 1) {
            throw new Error('Invalid Retry-After for citation preview.');
        }
        signal.throwIfAborted();
        setWaitingForLimit(true);
        await waitForRetry(seconds, signal);
        setWaitingForLimit(false);
    }
}

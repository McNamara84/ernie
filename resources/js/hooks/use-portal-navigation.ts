import type { VisitOptions } from '@inertiajs/core';
import { router } from '@inertiajs/react';
import { useCallback, useEffect, useState } from 'react';

export type PortalVisit = (
    url: string,
    data: Record<string, number>,
    options: Pick<VisitOptions, 'headers' | 'preserveState' | 'preserveScroll' | 'onSuccess'>,
) => void;

function retryDeadline(header: string | undefined, now: number): number {
    const value = header?.trim() ?? '';
    if (/^\d+$/.test(value)) {
        const deadline = now + Number(value) * 1000;
        return Number.isSafeInteger(deadline) ? deadline : now;
    }

    // Retry-After also permits an HTTP date. Avoid treating invalid numbers as dates.
    const deadline = /^[A-Za-z]{3}/.test(value) ? Date.parse(value) : NaN;
    return Number.isFinite(deadline) ? Math.max(now, deadline) : now;
}

export function usePortalNavigation(currentUrl: string) {
    const [failure, setFailure] = useState<{ retry: () => void; deadline: number } | null>(null);
    const [now, setNow] = useState(0);
    const remaining = failure ? Math.max(0, Math.ceil((failure.deadline - now) / 1000)) : 0;

    useEffect(() => setFailure(null), [currentUrl]);
    useEffect(() => {
        if (!failure || failure.deadline <= now) return;
        const timer = window.setTimeout(() => setNow(Date.now()), Math.min(1000, failure.deadline - now));
        return () => window.clearTimeout(timer);
    }, [failure, now]);

    const navigate = useCallback<PortalVisit>((url, data, options) => {
        function visit() {
            setFailure(null);
            router.get(url, data, {
                ...options,
                onHttpException: ({ status, headers }) => {
                    if (status !== 429) return;
                    const receivedAt = Date.now();
                    setNow(receivedAt);
                    setFailure({ retry: visit, deadline: retryDeadline(headers['retry-after'], receivedAt) });
                    return false;
                },
            });
        }
        visit();
    }, []);

    return { navigate, retry: failure?.retry, remaining };
}

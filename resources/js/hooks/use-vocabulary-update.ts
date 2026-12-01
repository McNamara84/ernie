import { useEffect, useEffectEvent, useState } from 'react';

import { getXsrfTokenFromCookie } from '@/lib/csrf-token';

interface JobStatus {
    status: 'running' | 'completed' | 'failed';
    progress: string;
    error?: string;
}

export function useVocabularyUpdate<T>(base: '/pid-settings' | '/thesauri', type: string, onComplete: (published: T) => void) {
    const [jobId, setJobId] = useState<string | null>(null);
    const [jobStatus, setJobStatus] = useState<JobStatus | null>(null);
    const complete = useEffectEvent(onComplete);

    useEffect(() => {
        if (jobId === null) return;

        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;

        async function poll() {
            try {
                const response = await fetch(`${base}/update-status/${jobId}`, {
                    credentials: 'include',
                    headers: { Accept: 'application/json' },
                    signal: controller.signal,
                });
                if (controller.signal.aborted) return;

                if (response.ok) {
                    const status: JobStatus & T = await response.json();
                    if (controller.signal.aborted) return;
                    setJobStatus(status);
                    if (status.status !== 'running') {
                        setJobId(null);
                        if (status.status === 'completed') complete(status);
                        return;
                    }
                } else if ([400, 401, 403, 404].includes(response.status)) {
                    setJobStatus({ status: 'failed', progress: 'Update failed', error: `HTTP ${response.status}` });
                    setJobId(null);
                    return;
                }
            } catch {
                // Retry a transient network failure on the next poll.
            }
            if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
        }

        void poll();
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, [base, jobId]);

    async function triggerUpdate() {
        setJobStatus({ status: 'running', progress: 'Starting update...' });
        try {
            const response = await fetch(`${base}/${type}/update`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'X-XSRF-TOKEN': getXsrfTokenFromCookie() ?? '', Accept: 'application/json', 'Content-Type': 'application/json' },
            });
            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || `HTTP ${response.status}`);
            }
            const data = await response.json();
            setJobId(data.jobId);
        } catch (error) {
            setJobStatus({ status: 'failed', progress: 'Update failed', error: error instanceof Error ? error.message : 'Unknown error' });
        }
    }

    return { jobStatus, isUpdating: jobStatus?.status === 'running', triggerUpdate, clearResult: () => setJobStatus(null) };
}

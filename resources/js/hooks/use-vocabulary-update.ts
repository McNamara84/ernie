import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';

import { ApiError } from '@/lib/api-client';
import { getXsrfTokenFromCookie } from '@/lib/csrf-token';
import { queryKeys } from '@/lib/query-keys';

interface JobStatus {
    status: 'running' | 'completed' | 'failed';
    progress: string;
    error?: string;
}

const POLL_INTERVAL_MS = 2000;

/** The job is unknown or no longer accessible, so asking again cannot succeed. */
const isFinalError = (error: Error | null) => error instanceof ApiError && [400, 401, 403, 404].includes(error.status);

const failed = (error: Error): JobStatus => ({ status: 'failed', progress: 'Update failed', error: error.message || 'Unknown error' });

export function useVocabularyUpdate<T>(base: '/pid-settings' | '/thesauri', type: string, onComplete: (published: T) => void) {
    const complete = useEffectEvent(onComplete);

    const start = useMutation({
        mutationFn: async (): Promise<string> => {
            const response = await fetch(`${base}/${type}/update`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'X-XSRF-TOKEN': getXsrfTokenFromCookie() ?? '', Accept: 'application/json', 'Content-Type': 'application/json' },
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);

            return data.jobId;
        },
    });
    const jobId = start.data;

    const job = useQuery({
        queryKey: queryKeys.vocabularyUpdate.status(base, jobId),
        queryFn: async ({ signal }): Promise<JobStatus & T> => {
            const response = await fetch(`${base}/update-status/${jobId}`, {
                credentials: 'include',
                headers: { Accept: 'application/json' },
                signal,
            });
            if (!response.ok) throw new ApiError(`HTTP ${response.status}`, response.status, null);

            return response.json();
        },
        enabled: jobId !== undefined,
        // Transient failures are retried by the next poll.
        refetchInterval: ({ state }) => (isFinalError(state.error) || (state.data && state.data.status !== 'running') ? false : POLL_INTERVAL_MS),
        refetchOnReconnect: false,
        retry: false,
        gcTime: 0,
    });

    const published = job.data?.status === 'completed' ? job.data : null;
    useEffect(() => {
        if (published) complete(published);
    }, [published]);

    let jobStatus: JobStatus | null = null;
    if (start.error) jobStatus = failed(start.error);
    else if (job.error && isFinalError(job.error)) jobStatus = failed(job.error);
    else if (start.isPending || jobId !== undefined) jobStatus = job.data ?? { status: 'running', progress: 'Starting update...' };

    return { jobStatus, isUpdating: jobStatus?.status === 'running', triggerUpdate: () => start.mutate(), clearResult: () => start.reset() };
}

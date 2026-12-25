import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';

import { ApiError, apiErrorBody, apiRequest } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

interface JobStatus {
    status: 'running' | 'completed' | 'failed';
    progress: string;
    error?: string;
}

const POLL_INTERVAL_MS = 2000;

/** The job is unknown or no longer accessible, so asking again cannot succeed. */
const isFinalError = (error: Error | null) => error instanceof ApiError && [400, 401, 403, 404].includes(error.status);

const failed = (error: Error): JobStatus => ({
    status: 'failed',
    progress: 'Update failed',
    error: apiErrorBody<{ error: string }>(error)?.error || error.message || 'Unknown error',
});

export function useVocabularyUpdate<T>(base: '/pid-settings' | '/thesauri', type: string, onComplete: (published: T) => void) {
    const complete = useEffectEvent(onComplete);

    const start = useMutation({
        mutationFn: async () => (await apiRequest<{ jobId: string }>(`${base}/${type}/update`, { method: 'POST' })).jobId,
    });
    const jobId = start.data;

    const job = useQuery({
        queryKey: queryKeys.vocabularyUpdate.status(base, jobId),
        queryFn: ({ signal }) => apiRequest<JobStatus & T>(`${base}/update-status/${jobId}`, { signal }),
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

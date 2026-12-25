import { useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';

import { apiRequest } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

const POLL_INTERVAL_MS = 3000;

interface JobStatusPollerProps<TStatus> {
    url: string;
    onStatus: (status: TStatus) => void;
    onError: (error: unknown) => void;
}

/**
 * Follows a background job for as long as it is rendered. The first request goes
 * out after one interval, because a job that was just started has nothing to report.
 * A failed request ends the polling, so the owner decides in `onError` how to go on.
 */
export function JobStatusPoller<TStatus>({ url, onStatus, onError }: JobStatusPollerProps<TStatus>) {
    const { data, error } = useQuery<TStatus | null>({
        queryKey: queryKeys.jobs.status(url),
        queryFn: () => apiRequest<TStatus>(url),
        initialData: null,
        staleTime: Infinity,
        // A job can be resumed under the same URL and must not start with its old result.
        gcTime: 0,
        refetchInterval: (query) => (query.state.status === 'error' ? false : POLL_INTERVAL_MS),
    });
    const reportStatus = useEffectEvent(onStatus);
    const reportError = useEffectEvent(onError);

    useEffect(() => {
        if (data !== null) reportStatus(data);
    }, [data]);

    useEffect(() => {
        if (error !== null) reportError(error);
    }, [error]);

    return null;
}

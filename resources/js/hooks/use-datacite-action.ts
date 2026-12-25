import { useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/lib/api-client';
import type { DataCiteActionStatus, DataCitePrefixConfig } from '@/lib/datacite-registration';
import { queryKeys } from '@/lib/query-keys';

/**
 * Loads what a DataCite dialog has to know before it writes: the configured DOI
 * prefixes and, for a saved resource, the state of its DOI. Both are fetched each
 * time the dialog opens, and an earlier answer is never offered in the meantime.
 */
export function useDataCiteAction(resourceId: number | null | undefined, open: boolean) {
    const { data, fetchStatus, isError } = useQuery({
        queryKey: queryKeys.datacite.action(resourceId ?? null),
        queryFn: async () => {
            const [config, status] = await Promise.all([
                apiRequest<DataCitePrefixConfig>('/api/datacite/prefixes'),
                resourceId ? apiRequest<DataCiteActionStatus>(`/resources/${resourceId}/datacite-status`) : null,
            ]);

            return { isTestMode: config.test_mode, prefixes: config.test_mode ? config.test : config.production, status };
        },
        enabled: open,
        staleTime: 0,
        gcTime: 0,
    });
    const isLoading = open && fetchStatus !== 'idle';
    const current = open && !isLoading && !isError ? data : undefined;

    return {
        isLoading,
        hasFailed: open && !isLoading && isError,
        isTestMode: current?.isTestMode ?? true,
        prefixes: current?.prefixes ?? [],
        status: current?.status ?? null,
    };
}

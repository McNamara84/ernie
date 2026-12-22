import { useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import type { License } from '@/types';

async function fetchResourceTypeLicenses(resourceTypeId: string, signal: AbortSignal): Promise<License[]> {
    const choices = await apiRequest<License[]>(`/api/v1/licenses/ernie?resource_type_id=${encodeURIComponent(resourceTypeId)}`, { signal });
    if (!Array.isArray(choices)) throw new Error('Invalid license choices.');

    return choices;
}

/** Load editor-specific choices without modifying already selected rights. */
export function useResourceTypeLicenses(licenses: License[], resourceTypeId: string) {
    const { data, isError, isLoading } = useQuery({
        queryKey: queryKeys.licenses.forResourceType(resourceTypeId),
        queryFn: ({ signal }) => fetchResourceTypeLicenses(resourceTypeId, signal),
        enabled: resourceTypeId !== '',
    });

    return {
        choices: resourceTypeId ? (data ?? []) : licenses,
        error: isError,
        loading: isLoading,
    };
}

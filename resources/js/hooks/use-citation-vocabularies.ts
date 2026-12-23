import { useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

export interface CitationVocabularies {
    resourceTypes: { value: string; label: string }[];
    relationTypes: { id: number; slug: string; label: string }[];
    contributorTypes: { value: string; label: string }[];
}

const EMPTY: CitationVocabularies = {
    resourceTypes: [],
    relationTypes: [],
    contributorTypes: [],
};

/**
 * Loads the vocabularies required by the Related Item Manager UI
 * (`/related-items/vocabularies`) and caches them for the session.
 */
export function useCitationVocabularies(): {
    vocabularies: CitationVocabularies;
    isLoading: boolean;
    error: string | null;
} {
    const { data, isLoading, error } = useQuery({
        queryKey: queryKeys.relatedItems.vocabularies(),
        queryFn: ({ signal }) => apiRequest<CitationVocabularies>('/related-items/vocabularies', { signal }),
        staleTime: Infinity,
        gcTime: Infinity,
    });

    return { vocabularies: data ?? EMPTY, isLoading, error: error?.message ?? null };
}

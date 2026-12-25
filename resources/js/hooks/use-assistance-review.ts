import { queryOptions, useQuery } from '@tanstack/react-query';

import { ApiError, apiErrorBody, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import type { AssistanceResourceGroup, AssistanceSummary, PaginatedData } from '@/types/assistance';
import type { ResourceImpactFilterState } from '@/types/resource-impact-filters';

export class AssistanceRequestError extends Error {
    constructor(
        message: string,
        public readonly status: number | null,
        public readonly requestId: string,
    ) {
        super(message);
        this.name = 'AssistanceRequestError';
    }
}

function requestId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();

    return `assistance-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizedDoi(filters: ResourceImpactFilterState): string | null {
    const doi = filters.doi?.trim();

    return doi ? doi.toLowerCase() : null;
}

async function get<T>(url: string, filters: ResourceImpactFilterState, signal: AbortSignal, page?: number, perPage?: number): Promise<T> {
    const clientRequestId = requestId();

    try {
        return await apiRequest<T>(url, {
            params: { doi: normalizedDoi(filters), community_id: filters.community_id, page, per_page: perPage },
            signal,
            headers: { 'X-Assistance-Request-Id': clientRequestId },
        });
    } catch (error) {
        if (signal.aborted) throw error;

        throw new AssistanceRequestError(
            apiErrorMessage(error, 'The assistance data could not be loaded.'),
            error instanceof ApiError ? error.status : null,
            apiErrorBody<{ request_id: string }>(error)?.request_id ?? clientRequestId,
        );
    }
}

export function assistanceSummaryQueryOptions(filters: ResourceImpactFilterState, enabled = true) {
    const doi = normalizedDoi(filters);

    return queryOptions({
        queryKey: queryKeys.assistance.summary(doi, filters.community_id),
        queryFn: ({ signal }) => get<AssistanceSummary>('/assistance/data/summary', filters, signal),
        enabled,
        retry: false,
        staleTime: 30_000,
    });
}

export function assistanceReviewQueryOptions(
    scope: 'all' | string,
    filters: ResourceImpactFilterState,
    page: number,
    perPage: number,
    enabled = true,
) {
    const doi = normalizedDoi(filters);
    const url = scope === 'all' ? '/assistance/data/all' : `/assistance/data/${encodeURIComponent(scope)}`;

    return queryOptions({
        queryKey: queryKeys.assistance.review(scope, doi, filters.community_id, page, perPage),
        queryFn: ({ signal }) => get<PaginatedData<AssistanceResourceGroup>>(url, filters, signal, page, perPage),
        enabled,
        retry: false,
    });
}

export function useAssistanceSummary(filters: ResourceImpactFilterState, enabled = true) {
    return useQuery(assistanceSummaryQueryOptions(filters, enabled));
}

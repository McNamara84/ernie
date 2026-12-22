import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { apiRequest } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import type { RelatedItem } from '@/types/related-item';

interface UseRelatedItemsReturn {
    items: RelatedItem[];
    isLoading: boolean;
    error: string | null;
    create: (payload: Partial<RelatedItem>) => Promise<RelatedItem>;
    update: (id: number, payload: Partial<RelatedItem>) => Promise<RelatedItem>;
    remove: (id: number) => Promise<void>;
    reorder: (order: { id: number; position: number }[]) => Promise<void>;
}

interface ApiEnvelope<T> {
    data: T;
}

const NO_ITEMS: RelatedItem[] = [];

/**
 * CRUD wrapper around `/resources/{resource}/related-items` endpoints.
 *
 * All components showing the same resource share one cached list, which is
 * updated from the server's answer after every create / update / delete /
 * reorder.
 */
export function useRelatedItems(resourceId: number | null): UseRelatedItemsReturn {
    const queryClient = useQueryClient();
    const { data, isLoading, error } = useQuery({
        queryKey: queryKeys.relatedItems.list(resourceId),
        queryFn: async ({ signal }) => (await apiRequest<ApiEnvelope<RelatedItem[]>>(`/resources/${resourceId}/related-items`, { signal })).data,
        enabled: resourceId !== null,
        staleTime: 0,
    });

    const actions = useMemo(() => {
        const request = <T>(path: string, method: string, body?: Record<string, unknown>): Promise<T> => {
            if (resourceId === null) {
                return Promise.reject(new Error('Save the resource before changing its related items.'));
            }

            return apiRequest<T>(`/resources/${resourceId}/related-items${path}`, { method, body });
        };
        const updateItems = (change: (items: RelatedItem[]) => RelatedItem[]) =>
            queryClient.setQueryData<RelatedItem[]>(queryKeys.relatedItems.list(resourceId), (items = NO_ITEMS) => change(items));

        return {
            create: async (payload: Partial<RelatedItem>) => {
                const { data: created } = await request<ApiEnvelope<RelatedItem>>('', 'POST', payload as Record<string, unknown>);
                updateItems((items) => [...items, created]);
                return created;
            },
            update: async (id: number, payload: Partial<RelatedItem>) => {
                const { data: updated } = await request<ApiEnvelope<RelatedItem>>(`/${id}`, 'PUT', payload as Record<string, unknown>);
                updateItems((items) => items.map((item) => (item.id === id ? updated : item)));
                return updated;
            },
            remove: async (id: number) => {
                await request(`/${id}`, 'DELETE');
                updateItems((items) => items.filter((item) => item.id !== id));
            },
            reorder: async (order: { id: number; position: number }[]) => {
                await request('/reorder', 'POST', { order });
                // A partial reorder is allowed: items missing from the payload keep their position.
                const positions = new Map(order.map(({ id, position }) => [id, position]));
                updateItems((items) =>
                    items
                        .map((item) => ({ ...item, position: (item.id !== undefined ? positions.get(item.id) : undefined) ?? item.position }))
                        .sort((a, b) => a.position - b.position),
                );
            },
        };
    }, [queryClient, resourceId]);

    return { items: data ?? NO_ITEMS, isLoading, error: error?.message ?? null, ...actions };
}

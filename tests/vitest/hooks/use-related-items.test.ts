import { waitFor } from '@testing-library/react';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { createTestQueryClient, renderHookWithQueryClient as renderHook } from '@tests/vitest/helpers/render-with-query-client';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

import { useRelatedItems } from '@/hooks/use-related-items';

import { http, HttpResponse, server } from '../helpers/msw-server';

const resourceId = 42;
const base = `/resources/${resourceId}/related-items`;

const makeItem = (overrides: Record<string, unknown> = {}) => ({
    id: 1,
    resource_id: resourceId,
    related_item_type: 'JournalArticle',
    relation_type_id: 1,
    position: 0,
    titles: [{ title: 'Foo', title_type: 'MainTitle', position: 0 }],
    creators: [],
    contributors: [],
    ...overrides,
});

describe('useRelatedItems', () => {
    it('loads items on mount', async () => {
        server.use(http.get(base, () => HttpResponse.json({ data: [makeItem()] })));

        const { result } = renderHook(() => useRelatedItems(resourceId));

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.items).toHaveLength(1);
        expect(result.current.error).toBeNull();
    });

    it('appends an item after create', async () => {
        server.use(
            http.get(base, () => HttpResponse.json({ data: [] })),
            http.post(base, () => HttpResponse.json({ data: makeItem({ id: 7 }) }, { status: 201 })),
        );

        const { result } = renderHook(() => useRelatedItems(resourceId));
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        await act(async () => {
            await result.current.create({ related_item_type: 'JournalArticle' });
        });

        await waitFor(() => expect(result.current.items.map((it) => it.id)).toEqual([7]));
    });

    it('shows a change in every component that lists the same resource', async () => {
        server.use(
            http.get(base, () => HttpResponse.json({ data: [makeItem({ id: 1 })] })),
            http.delete(`${base}/1`, () => new HttpResponse(null, { status: 204 })),
        );
        const client = createTestQueryClient();
        const field = renderHook(() => useRelatedItems(resourceId), { client });
        const dialog = renderHook(() => useRelatedItems(resourceId), { client });
        await waitFor(() => expect(field.result.current.items).toHaveLength(1));

        await act(async () => {
            await dialog.result.current.remove(1);
        });

        await waitFor(() => expect(dialog.result.current.items).toEqual([]));
        await waitFor(() => expect(field.result.current.items).toEqual([]));
    });

    it('replaces only the updated item', async () => {
        server.use(
            http.get(base, () => HttpResponse.json({ data: [makeItem({ id: 1 }), makeItem({ id: 2, position: 1 })] })),
            http.put(`${base}/1`, () => HttpResponse.json({ data: makeItem({ id: 1, related_item_type: 'Book' }) })),
        );

        const { result } = renderHook(() => useRelatedItems(resourceId));
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        await act(async () => {
            await result.current.update(1, { related_item_type: 'Book' });
        });

        await waitFor(() => expect(result.current.items.map((it) => it.related_item_type)).toEqual(['Book', 'JournalArticle']));
    });

    it('removes an item after delete', async () => {
        server.use(
            http.get(base, () => HttpResponse.json({ data: [makeItem({ id: 1 }), makeItem({ id: 2 })] })),
            http.delete(`${base}/1`, () => new HttpResponse(null, { status: 204 })),
        );

        const { result } = renderHook(() => useRelatedItems(resourceId));
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        await act(async () => {
            await result.current.remove(1);
        });

        await waitFor(() => expect(result.current.items.map((it) => it.id)).toEqual([2]));
    });

    it('reorders items locally after the reorder call succeeds', async () => {
        server.use(
            http.get(base, () =>
                HttpResponse.json({
                    data: [makeItem({ id: 1, position: 0 }), makeItem({ id: 2, position: 1 })],
                }),
            ),
            http.post(`${base}/reorder`, () => new HttpResponse(null, { status: 204 })),
        );

        const { result } = renderHook(() => useRelatedItems(resourceId));
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        await act(async () => {
            await result.current.reorder([
                { id: 2, position: 0 },
                { id: 1, position: 1 },
            ]);
        });

        await waitFor(() => expect(result.current.items.map((it) => it.id)).toEqual([2, 1]));
    });

    it('keeps the position of items that a partial reorder leaves out', async () => {
        server.use(
            http.get(base, () =>
                HttpResponse.json({
                    data: [makeItem({ id: 1, position: 0 }), makeItem({ id: 2, position: 1 }), makeItem({ id: 3, position: 2 })],
                }),
            ),
            http.post(`${base}/reorder`, () => new HttpResponse(null, { status: 204 })),
        );

        const { result } = renderHook(() => useRelatedItems(resourceId));
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        await act(async () => {
            await result.current.reorder([{ id: 1, position: 5 }]);
        });

        await waitFor(() =>
            expect(result.current.items.map((it) => [it.id, it.position])).toEqual([
                [2, 1],
                [3, 2],
                [1, 5],
            ]),
        );
    });

    it('skips fetching and exposes empty state when resourceId is null', async () => {
        let called = false;
        server.use(
            http.get(base, () => {
                called = true;
                return HttpResponse.json({ data: [] });
            }),
        );

        const { result } = renderHook(() => useRelatedItems(null));

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.items).toEqual([]);
        expect(result.current.error).toBeNull();
        expect(called).toBe(false);

        await expect(result.current.create({ related_item_type: 'Book' })).rejects.toThrow();
    });
});

installCsrfFixture();

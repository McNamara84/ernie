import { act, waitFor } from '@testing-library/react';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { createTestQueryClient, renderHookWithQueryClient as renderHook } from '@tests/vitest/helpers/render-with-query-client';
import { describe, expect, it } from 'vitest';

import { useCitationVocabularies } from '@/hooks/use-citation-vocabularies';

import { http, HttpResponse, server } from '../helpers/msw-server';

describe('useCitationVocabularies', () => {
    it('fetches vocabularies and exposes them to the consumer', async () => {
        server.use(
            http.get('/related-items/vocabularies', () =>
                HttpResponse.json({
                    resourceTypes: [{ value: 'JournalArticle', label: 'Journal Article' }],
                    relationTypes: [{ id: 1, slug: 'Cites', label: 'Cites' }],
                    contributorTypes: [{ value: 'Editor', label: 'Editor' }],
                }),
            ),
        );

        const { result } = renderHook(() => useCitationVocabularies());

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.vocabularies.resourceTypes).toHaveLength(1);
        expect(result.current.vocabularies.relationTypes[0]).toEqual({ id: 1, slug: 'Cites', label: 'Cites' });
        expect(result.current.vocabularies.contributorTypes[0].value).toBe('Editor');
        expect(result.current.error).toBeNull();
    });

    it('serves the cached result on subsequent mounts', async () => {
        const vocabularies = { resourceTypes: [{ value: 'Book', label: 'Book' }], relationTypes: [], contributorTypes: [] };
        let requests = 0;
        server.use(
            http.get('/related-items/vocabularies', () => {
                requests += 1;
                return HttpResponse.json(vocabularies);
            }),
        );
        const client = createTestQueryClient();
        const first = renderHook(() => useCitationVocabularies(), { client });
        await waitFor(() => expect(first.result.current.isLoading).toBe(false));
        first.unmount();

        const { result } = renderHook(() => useCitationVocabularies(), { client });
        await act(async () => Promise.resolve());

        expect(result.current).toEqual({ vocabularies, isLoading: false, error: null });
        expect(requests).toBe(1);
    });

    it('reports a failed request and exposes empty vocabularies', async () => {
        server.use(http.get('/related-items/vocabularies', () => HttpResponse.json({ message: 'Vocabularies unavailable' }, { status: 503 })));

        const { result } = renderHook(() => useCitationVocabularies());

        await waitFor(() => expect(result.current.error).toBe('Vocabularies unavailable'));
        expect(result.current.vocabularies.resourceTypes).toEqual([]);
    });
});

installCsrfFixture();

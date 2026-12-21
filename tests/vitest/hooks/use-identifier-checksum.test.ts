import { renderHook, waitFor } from '@testing-library/react';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    checksumStateFromResult,
    checksumWarningText,
    type IdentifierChecksumState,
    useIdentifierChecksum,
    useIdentifierChecksumBatch,
} from '@/hooks/use-identifier-checksum';
import { clearIdentifierChecksumCache, IDENTIFIER_CHECKSUM_ENDPOINT, type IdentifierChecksumInput } from '@/lib/identifier-checksum';

import { http, HttpResponse, server } from '../helpers/msw-server';

const INVALID_ISBN = '978-0-306-40615-8';
const VALID_ISBN = '978-0-306-40615-7';
const ISBN_MESSAGE = 'The ISBN check digit is wrong. Please verify the ISBN.';

/** Server double: values containing "bad" are invalid, "odd" are unchecked, the rest valid. */
function installChecksumServer() {
    const requests: { type: string; value: string }[][] = [];
    server.use(
        http.post(IDENTIFIER_CHECKSUM_ENDPOINT, async ({ request }) => {
            const { items } = (await request.json()) as { items: { type: string; value: string }[] };
            requests.push(items);
            return HttpResponse.json({
                results: items.map((item) =>
                    item.value === INVALID_ISBN || item.value.includes('bad')
                        ? {
                              type: item.type,
                              status: 'invalid',
                              core: item.value,
                              message: `The ${item.type} check digit is wrong. Please verify the ${item.type}.`,
                          }
                        : item.value.includes('odd')
                          ? { type: item.type, status: 'unchecked', core: null, message: null }
                          : { type: item.type, status: 'valid', core: item.value, message: null },
                ),
            });
        }),
    );
    return requests;
}

describe('checksum state helpers', () => {
    it('maps server results to UI states', () => {
        expect(checksumStateFromResult({ type: 'ISBN', status: 'valid', core: '1', message: null })).toEqual({ status: 'valid' });
        expect(checksumStateFromResult({ type: 'ISBN', status: 'unchecked', core: null, message: null })).toEqual({ status: 'unchecked' });
        expect(checksumStateFromResult({ type: 'ISBN', status: 'invalid', core: '1', message: ISBN_MESSAGE })).toEqual({
            status: 'invalid',
            message: ISBN_MESSAGE,
        });
        expect(checksumStateFromResult({ type: 'ISBN', status: 'invalid', core: '1', message: null })).toEqual({
            status: 'invalid',
            message: undefined,
        });
    });

    it.each<[IdentifierChecksumState, boolean, string | null]>([
        [{ status: 'invalid', message: ISBN_MESSAGE }, false, ISBN_MESSAGE],
        [{ status: 'invalid', message: ISBN_MESSAGE }, true, `${ISBN_MESSAGE} Save Draft keeps this value, but Validate rejects it.`],
        [{ status: 'invalid' }, true, null],
        [{ status: 'error', message: 'whatever' }, true, 'Could not verify the check digit'],
        [{ status: 'error' }, false, 'Could not verify the check digit'],
        [{ status: 'valid' }, true, null],
        [{ status: 'unchecked' }, true, null],
        [{ status: 'checking' }, true, null],
        [{ status: 'idle' }, false, null],
    ])('returns the warning text for %o (draft hint %s)', (state, draftHint, expected) => {
        expect(checksumWarningText(state, { draftHint })).toBe(expected);
    });

    it('defaults to the plain message', () => {
        expect(checksumWarningText({ status: 'invalid', message: ISBN_MESSAGE })).toBe(ISBN_MESSAGE);
    });
});

describe('useIdentifierChecksum', () => {
    installCsrfFixture();

    beforeEach(() => clearIdentifierChecksumCache());
    afterEach(() => vi.unstubAllGlobals());

    it.each<[string | null | undefined, string | null | undefined, boolean]>([
        ['DOI', '10.1234/abc', true],
        ['ISBN', '   ', true],
        ['ISBN', null, true],
        [undefined, VALID_ISBN, true],
        ['ISBN', VALID_ISBN, false],
    ])('stays idle without a request for type %s, value %s, enabled %s', async (type, value, enabled) => {
        const requests = installChecksumServer();

        const { result } = renderHook(() => useIdentifierChecksum(type, value, { debounceMs: 5, enabled }));

        expect(result.current).toEqual({ status: 'idle' });
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(requests).toHaveLength(0);
        expect(result.current).toEqual({ status: 'idle' });
    });

    it('reports checking during the debounce and valid afterwards', async () => {
        const requests = installChecksumServer();

        const { result } = renderHook(() => useIdentifierChecksum('isbn', ` ${VALID_ISBN} `, { debounceMs: 20 }));

        expect(result.current).toEqual({ status: 'checking' });
        expect(requests).toHaveLength(0);
        await waitFor(() => expect(result.current).toEqual({ status: 'valid' }));
        expect(requests).toEqual([[{ type: 'ISBN', value: VALID_ISBN }]]);
    });

    it('reports invalid with the server message', async () => {
        installChecksumServer();

        const { result } = renderHook(() => useIdentifierChecksum('ISBN', INVALID_ISBN, { debounceMs: 1 }));

        await waitFor(() => expect(result.current).toEqual({ status: 'invalid', message: ISBN_MESSAGE }));
    });

    it('reports unchecked when the server cannot reduce the value', async () => {
        installChecksumServer();

        const { result } = renderHook(() => useIdentifierChecksum('ROR', 'https://example.org/odd', { debounceMs: 1 }));

        await waitFor(() => expect(result.current).toEqual({ status: 'unchecked' }));
    });

    it('reports error when the request fails', async () => {
        server.use(http.post(IDENTIFIER_CHECKSUM_ENDPOINT, () => HttpResponse.json({ message: 'Too Many Attempts.' }, { status: 429 })));

        const { result } = renderHook(() => useIdentifierChecksum('ISNI', '0000 0001 2103 2683', { debounceMs: 1 }));

        await waitFor(() => expect(result.current).toEqual({ status: 'error', message: 'Could not verify the check digit' }));
    });

    it('uses the default debounce of 500 ms', async () => {
        vi.useFakeTimers();
        const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ results: [{ status: 'valid' }] }) });
        vi.stubGlobal('fetch', fetchSpy);

        const { result } = renderHook(() => useIdentifierChecksum('ISSN', '0378-5955'));

        await act(async () => {
            await vi.advanceTimersByTimeAsync(499);
        });
        expect(fetchSpy).not.toHaveBeenCalled();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(result.current).toEqual({ status: 'valid' });
    });

    it('debounces typing into a single request for the final value', async () => {
        const requests = installChecksumServer();

        const { result, rerender } = renderHook(({ value }) => useIdentifierChecksum('ISBN', value, { debounceMs: 40 }), {
            initialProps: { value: '978' },
        });
        rerender({ value: '978-0-306' });
        rerender({ value: INVALID_ISBN });

        await waitFor(() => expect(result.current.status).toBe('invalid'));
        expect(requests).toEqual([[{ type: 'ISBN', value: INVALID_ISBN }]]);
    });

    it('aborts the request for a stale value and ignores its answer', async () => {
        const signals: AbortSignal[] = [];
        vi.stubGlobal(
            'fetch',
            vi.fn((_url: string, init: RequestInit) => {
                const signal = init.signal as AbortSignal;
                signals.push(signal);
                const body = JSON.parse(String(init.body)) as { items: { type: string; value: string }[] };
                if (body.items[0].value === 'first') {
                    // Never answers on its own; only the abort settles it.
                    return new Promise((_resolve, reject) => {
                        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
                    });
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: async () => ({ results: [{ status: 'invalid', message: 'second is wrong' }] }),
                });
            }),
        );

        const { result, rerender } = renderHook(({ value }) => useIdentifierChecksum('ISBN', value, { debounceMs: 1 }), {
            initialProps: { value: 'first' },
        });
        await waitFor(() => expect(signals).toHaveLength(1));
        rerender({ value: 'second' });

        expect(signals[0].aborted).toBe(true);
        await waitFor(() => expect(result.current).toEqual({ status: 'invalid', message: 'second is wrong' }));
        expect(signals).toHaveLength(2);
        expect(signals[1].aborted).toBe(false);
    });

    it('aborts the pending request on unmount', async () => {
        const signals: AbortSignal[] = [];
        vi.stubGlobal(
            'fetch',
            vi.fn((_url: string, init: RequestInit) => {
                signals.push(init.signal as AbortSignal);
                return new Promise((_resolve, reject) => {
                    init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
                });
            }),
        );

        const { unmount } = renderHook(() => useIdentifierChecksum('ROR', '04z8jg394', { debounceMs: 1 }));
        await waitFor(() => expect(signals).toHaveLength(1));
        unmount();

        expect(signals[0].aborted).toBe(true);
    });

    it('answers values that were checked before from the cache without a request', async () => {
        const requests = installChecksumServer();
        const first = renderHook(() => useIdentifierChecksum('ISBN', INVALID_ISBN, { debounceMs: 1 }));
        await waitFor(() => expect(first.result.current.status).toBe('invalid'));

        const second = renderHook(() => useIdentifierChecksum('isbn', ` ${INVALID_ISBN}`, { debounceMs: 1 }));

        expect(second.result.current).toEqual({ status: 'invalid', message: ISBN_MESSAGE });
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(requests).toHaveLength(1);
    });

    it('retries a failed value after it changes back', async () => {
        let fail = true;
        server.use(
            http.post(IDENTIFIER_CHECKSUM_ENDPOINT, () =>
                fail
                    ? HttpResponse.json({}, { status: 500 })
                    : HttpResponse.json({ results: [{ type: 'ROR', status: 'valid', core: '04z8jg394', message: null }] }),
            ),
        );

        const { result, rerender } = renderHook(({ value }) => useIdentifierChecksum('ROR', value, { debounceMs: 1 }), {
            initialProps: { value: '04z8jg394' },
        });
        await waitFor(() => expect(result.current.status).toBe('error'));

        fail = false;
        rerender({ value: '04z8jg39' });
        rerender({ value: '04z8jg394' });

        await waitFor(() => expect(result.current).toEqual({ status: 'valid' }));
    });
});

describe('useIdentifierChecksumBatch', () => {
    installCsrfFixture();

    beforeEach(() => clearIdentifierChecksumCache());
    afterEach(() => vi.unstubAllGlobals());

    const relatedWorks: IdentifierChecksumInput[] = [
        { type: 'DOI', value: '10.1234/abc' },
        { type: 'ISBN', value: INVALID_ISBN },
        { type: 'ISSN', value: '0378-5955' },
        { type: 'UPC', value: 'odd-upc' },
        { type: 'ISBN', value: '' },
    ];

    it('checks every supported entry with one request and answers per entry', async () => {
        const requests = installChecksumServer();

        const { result } = renderHook(() => useIdentifierChecksumBatch(relatedWorks, { debounceMs: 1 }));

        expect(result.current('ISBN', INVALID_ISBN)).toEqual({ status: 'checking' });
        await waitFor(() => expect(result.current('ISBN', INVALID_ISBN)).toEqual({ status: 'invalid', message: ISBN_MESSAGE }));
        expect(result.current('ISSN', '0378-5955')).toEqual({ status: 'valid' });
        expect(result.current('upc', ' odd-upc ')).toEqual({ status: 'unchecked' });
        expect(result.current('DOI', '10.1234/abc')).toEqual({ status: 'idle' });
        expect(result.current('ISBN', '')).toEqual({ status: 'idle' });
        expect(requests).toHaveLength(1);
        expect(requests[0]).toHaveLength(3);
    });

    it('does not request unchanged entries again and sends only new ones', async () => {
        const requests = installChecksumServer();

        const { result, rerender } = renderHook(({ items }) => useIdentifierChecksumBatch(items, { debounceMs: 1 }), {
            initialProps: { items: relatedWorks },
        });
        await waitFor(() => expect(requests).toHaveLength(1));
        await waitFor(() => expect(result.current('ISSN', '0378-5955').status).toBe('valid'));

        // Same content, new array identity and a different order: nothing to request.
        rerender({ items: [...relatedWorks].reverse() });
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(requests).toHaveLength(1);

        rerender({ items: [...relatedWorks, { type: 'EAN13', value: 'bad-ean' }] });
        await waitFor(() => expect(result.current('EAN13', 'bad-ean').status).toBe('invalid'));
        expect(requests).toHaveLength(2);
        expect(requests[1]).toEqual([{ type: 'EAN13', value: 'bad-ean' }]);
    });

    it('skips entries already cached by another component', async () => {
        const requests = installChecksumServer();
        const single = renderHook(() => useIdentifierChecksum('ISBN', INVALID_ISBN, { debounceMs: 1 }));
        await waitFor(() => expect(single.result.current.status).toBe('invalid'));

        const { result } = renderHook(() => useIdentifierChecksumBatch([{ type: 'ISBN', value: INVALID_ISBN }], { debounceMs: 1 }));

        expect(result.current('ISBN', INVALID_ISBN).status).toBe('invalid');
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(requests).toHaveLength(1);
    });

    it('reports error for every entry of a failed request and retries when the entries change', async () => {
        let fail = true;
        const requests = installChecksumServer();
        server.use(http.post(IDENTIFIER_CHECKSUM_ENDPOINT, () => (fail ? HttpResponse.error() : undefined)));

        const { result, rerender } = renderHook(({ items }) => useIdentifierChecksumBatch(items, { debounceMs: 1 }), {
            initialProps: { items: relatedWorks },
        });
        await waitFor(() => expect(result.current('ISBN', INVALID_ISBN)).toEqual({ status: 'error', message: 'Could not verify the check digit' }));
        expect(result.current('ISSN', '0378-5955').status).toBe('error');

        fail = false;
        rerender({ items: [...relatedWorks, { type: 'ROR', value: '04z8jg394' }] });

        await waitFor(() => expect(result.current('ISBN', INVALID_ISBN).status).toBe('invalid'));
        expect(result.current('ROR', '04z8jg394').status).toBe('valid');
        expect(requests).toHaveLength(1);
        expect(requests[0]).toHaveLength(4);
    });

    it('sends nothing when disabled or when no entry is supported', async () => {
        const requests = installChecksumServer();

        const disabled = renderHook(() => useIdentifierChecksumBatch(relatedWorks, { debounceMs: 1, enabled: false }));
        const unsupported = renderHook(() => useIdentifierChecksumBatch([{ type: 'URL', value: 'https://example.org' }], { debounceMs: 1 }));

        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(requests).toHaveLength(0);
        expect(disabled.result.current('ISBN', INVALID_ISBN)).toEqual({ status: 'idle' });
        expect(unsupported.result.current('URL', 'https://example.org')).toEqual({ status: 'idle' });
    });

    it('aborts requests in flight on unmount without reporting an error', async () => {
        const signals: AbortSignal[] = [];
        vi.stubGlobal(
            'fetch',
            vi.fn((_url: string, init: RequestInit) => {
                signals.push(init.signal as AbortSignal);
                return new Promise((_resolve, reject) => {
                    init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
                });
            }),
        );

        const { result, unmount } = renderHook(() => useIdentifierChecksumBatch(relatedWorks, { debounceMs: 1 }));
        await waitFor(() => expect(signals).toHaveLength(1));
        const lookup = result.current;
        unmount();

        expect(signals[0].aborted).toBe(true);
        expect(lookup('ISBN', INVALID_ISBN)).toEqual({ status: 'checking' });
    });

    it('keeps a request in flight when the entries change and does not send its items twice', async () => {
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const requests: { type: string; value: string }[][] = [];
        server.use(
            http.post(IDENTIFIER_CHECKSUM_ENDPOINT, async ({ request }) => {
                const { items } = (await request.json()) as { items: { type: string; value: string }[] };
                requests.push(items);
                if (requests.length === 1) await gate;
                return HttpResponse.json({ results: items.map((item) => ({ type: item.type, status: 'valid', core: item.value, message: null })) });
            }),
        );

        const { result, rerender } = renderHook(({ items }) => useIdentifierChecksumBatch(items, { debounceMs: 1 }), {
            initialProps: { items: [{ type: 'ISBN', value: VALID_ISBN }] as IdentifierChecksumInput[] },
        });
        await waitFor(() => expect(requests).toHaveLength(1));

        rerender({
            items: [
                { type: 'ISBN', value: VALID_ISBN },
                { type: 'ISSN', value: '0378-5955' },
            ],
        });
        await waitFor(() => expect(requests).toHaveLength(2));
        expect(requests[1]).toEqual([{ type: 'ISSN', value: '0378-5955' }]);

        release();
        await waitFor(() => expect(result.current('ISBN', VALID_ISBN).status).toBe('valid'));
        expect(result.current('ISSN', '0378-5955').status).toBe('valid');
        expect(requests).toHaveLength(2);
    });
});

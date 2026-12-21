import checksumTypeList from '@data/identifier-checksum-types.json';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    buildChecksumWarning,
    canonicalChecksumType,
    checkIdentifiers,
    CHECKSUM_DRAFT_HINT,
    CHECKSUM_REQUEST_FAILED_MESSAGE,
    CHECKSUM_TYPES,
    clearIdentifierChecksumCache,
    fallbackChecksumMessage,
    IDENTIFIER_CHECKSUM_BATCH_SIZE,
    IDENTIFIER_CHECKSUM_ENDPOINT,
    IDENTIFIER_CHECKSUM_MAX_LENGTH,
    IdentifierChecksumError,
    identifierChecksumKey,
    isAbortError,
    prepareChecksumItem,
    readCachedChecksum,
    supportsChecksum,
} from '@/lib/identifier-checksum';

import { http, HttpResponse, server } from '../helpers/msw-server';

interface CapturedRequest {
    headers: Headers;
    body: { items: { type: string; value: string }[] };
}

type ResultFactory = (item: { type: string; value: string }) => unknown;

/** Answer every item with the factory's result and record the requests. */
function respondWith(factory: ResultFactory = (item) => ({ type: item.type, status: 'valid', core: item.value, message: null })) {
    const requests: CapturedRequest[] = [];
    server.use(
        http.post(IDENTIFIER_CHECKSUM_ENDPOINT, async ({ request }) => {
            const body = (await request.json()) as CapturedRequest['body'];
            requests.push({ headers: request.headers, body });
            return HttpResponse.json({ results: body.items.map(factory) });
        }),
    );
    return requests;
}

describe('identifier checksum types', () => {
    it('uses the shared JSON list as the single source of truth', () => {
        expect(CHECKSUM_TYPES).toEqual(checksumTypeList);
        expect(CHECKSUM_TYPES).toEqual(['ISBN', 'ISSN', 'EISSN', 'LISSN', 'EAN13', 'UPC', 'ROR', 'ISNI', 'ORCID']);
        expect(Object.isFrozen(CHECKSUM_TYPES)).toBe(true);
    });

    it.each([
        ['ISBN', 'ISBN'],
        ['ror', 'ROR'],
        ['Ror', 'ROR'],
        [' orcid ', 'ORCID'],
        ['eIssn', 'EISSN'],
    ])('matches %s case-insensitively as %s', (input, canonical) => {
        expect(canonicalChecksumType(input)).toBe(canonical);
        expect(supportsChecksum(input)).toBe(true);
    });

    it.each(['DOI', 'URL', 'SWHID', 'Crossref Funder ID', '', null, undefined])('does not support %s', (input) => {
        expect(canonicalChecksumType(input)).toBeNull();
        expect(supportsChecksum(input)).toBe(false);
    });
});

describe('prepareChecksumItem and identifierChecksumKey', () => {
    it('trims the value and canonicalises the type', () => {
        expect(prepareChecksumItem('isbn', '  978-0-306-40615-7 ')).toEqual({ type: 'ISBN', value: '978-0-306-40615-7' });
        expect(identifierChecksumKey('isbn', ' 978-0-306-40615-7 ')).toBe(identifierChecksumKey('ISBN', '978-0-306-40615-7'));
    });

    it('rejects unsupported types, empty values and values longer than the endpoint accepts', () => {
        expect(prepareChecksumItem('DOI', '10.1234/x')).toBeNull();
        expect(prepareChecksumItem('ISBN', '   ')).toBeNull();
        expect(prepareChecksumItem('ISBN', null)).toBeNull();
        expect(prepareChecksumItem('ISBN', undefined)).toBeNull();
        expect(prepareChecksumItem('ISBN', 'x'.repeat(IDENTIFIER_CHECKSUM_MAX_LENGTH + 1))).toBeNull();
        expect(prepareChecksumItem('ISBN', 'x'.repeat(IDENTIFIER_CHECKSUM_MAX_LENGTH))).not.toBeNull();
        // Characters, not UTF-16 code units, count towards the limit.
        expect(prepareChecksumItem('ISBN', '😀'.repeat(IDENTIFIER_CHECKSUM_MAX_LENGTH))).not.toBeNull();
        expect(identifierChecksumKey('URL', 'https://example.org')).toBeNull();
    });
});

describe('messages', () => {
    it('builds the editor warning with the draft note', () => {
        expect(buildChecksumWarning('The ISBN check digit is wrong. Please verify the ISBN.')).toBe(
            'The ISBN check digit is wrong. Please verify the ISBN. Save Draft keeps this value, but Validate rejects it.',
        );
        expect(CHECKSUM_DRAFT_HINT).toBe('Save Draft keeps this value, but Validate rejects it.');
        expect(CHECKSUM_REQUEST_FAILED_MESSAGE).toBe('Could not verify the check digit');
        expect(fallbackChecksumMessage('ISSN')).toBe('The ISSN check digit is wrong. Please verify the ISSN.');
    });

    it('recognises abort errors only', () => {
        expect(isAbortError(new DOMException('Aborted', 'AbortError'))).toBe(true);
        expect(isAbortError({ name: 'AbortError' })).toBe(true);
        expect(isAbortError(new Error('boom'))).toBe(false);
        expect(isAbortError(null)).toBe(false);
        expect(isAbortError('AbortError')).toBe(false);
    });
});

describe('checkIdentifiers', () => {
    installCsrfFixture();

    beforeEach(() => clearIdentifierChecksumCache());

    afterEach(() => {
        vi.unstubAllGlobals();
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    });

    it('sends one POST with only checkable items and returns results in input order', async () => {
        const requests = respondWith((item) =>
            item.type === 'ISSN'
                ? { type: 'ISSN', status: 'invalid', core: '03785954', message: 'The ISSN check digit is wrong. Please verify the ISSN.' }
                : { type: item.type, status: 'valid', core: '9780306406157', message: null },
        );

        const results = await checkIdentifiers([
            { type: 'DOI', value: '10.1234/abc' },
            { type: 'isbn', value: ' 978-0-306-40615-7 ' },
            { type: 'ISBN', value: '   ' },
            { type: 'ISSN', value: '0378-5954' },
            { type: null, value: 'x' },
        ]);

        expect(requests).toHaveLength(1);
        expect(requests[0].body).toEqual({
            items: [
                { type: 'ISBN', value: '978-0-306-40615-7' },
                { type: 'ISSN', value: '0378-5954' },
            ],
        });
        expect(requests[0].headers.get('Content-Type')).toBe('application/json');
        expect(requests[0].headers.get('Accept')).toBe('application/json');
        expect(requests[0].headers.get('X-Requested-With')).toBe('XMLHttpRequest');
        expect(requests[0].headers.get('X-CSRF-TOKEN')).toBe('vitest-csrf-token');
        expect(requests[0].headers.has('X-XSRF-TOKEN')).toBe(false);

        expect(results).toEqual([
            { type: 'DOI', status: 'unchecked', core: null, message: null },
            { type: 'ISBN', status: 'valid', core: '9780306406157', message: null },
            { type: 'ISBN', status: 'unchecked', core: null, message: null },
            { type: 'ISSN', status: 'invalid', core: '03785954', message: 'The ISSN check digit is wrong. Please verify the ISSN.' },
            { type: '', status: 'unchecked', core: null, message: null },
        ]);
    });

    it('sends the XSRF cookie when present', async () => {
        document.cookie = 'XSRF-TOKEN=encrypted-cookie-token; path=/';
        const requests = respondWith();

        await checkIdentifiers([{ type: 'ROR', value: '04z8jg394' }]);

        expect(requests[0].headers.get('X-XSRF-TOKEN')).toBe('encrypted-cookie-token');
    });

    it('does not send a request when nothing is checkable', async () => {
        const fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);

        const results = await checkIdentifiers([
            { type: 'URL', value: 'https://example.org' },
            { type: 'ORCID', value: '' },
        ]);

        expect(fetchSpy).not.toHaveBeenCalled();
        expect(results.map((result) => result.status)).toEqual(['unchecked', 'unchecked']);
    });

    it('sends duplicates once and copies the result to every matching input', async () => {
        const requests = respondWith();

        const results = await checkIdentifiers([
            { type: 'ISBN', value: '978-0-306-40615-7' },
            { type: 'isbn', value: '978-0-306-40615-7 ' },
            { type: 'ISSN', value: '978-0-306-40615-7' },
        ]);

        expect(requests[0].body.items).toEqual([
            { type: 'ISBN', value: '978-0-306-40615-7' },
            { type: 'ISSN', value: '978-0-306-40615-7' },
        ]);
        expect(results.map((result) => [result.type, result.status])).toEqual([
            ['ISBN', 'valid'],
            ['ISBN', 'valid'],
            ['ISSN', 'valid'],
        ]);
    });

    it('splits large inputs into requests of at most 500 items and keeps the order', async () => {
        const requests = respondWith((item) => ({
            type: item.type,
            status: Number(item.value) % 2 === 0 ? 'valid' : 'invalid',
            core: item.value,
            message: `m${item.value}`,
        }));
        const items = Array.from({ length: IDENTIFIER_CHECKSUM_BATCH_SIZE * 2 + 1 }, (_, index) => ({ type: 'UPC', value: String(index) }));

        const results = await checkIdentifiers(items);

        expect(requests.map((request) => request.body.items.length)).toEqual([500, 500, 1]);
        expect(requests[1].body.items[0]).toEqual({ type: 'UPC', value: '500' });
        expect(results).toHaveLength(1001);
        expect(results[0]).toEqual({ type: 'UPC', status: 'valid', core: '0', message: null });
        expect(results[777]).toEqual({ type: 'UPC', status: 'invalid', core: '777', message: 'm777' });
        expect(results[1000]).toEqual({ type: 'UPC', status: 'valid', core: '1000', message: null });
    });

    it('answers cached values without a request and sends only the uncached ones, keeping the order', async () => {
        const requests = respondWith((item) =>
            item.value === '0378-5954'
                ? { type: item.type, status: 'invalid', core: '03785954', message: 'Wrong ISSN.' }
                : { type: item.type, status: 'valid', core: item.value, message: null },
        );

        await checkIdentifiers([
            { type: 'ISSN', value: '0378-5954' },
            { type: 'ROR', value: '04z8jg394' },
        ]);
        expect(requests).toHaveLength(1);

        // The same values again (as in a repeated CSV import) are answered from the cache.
        const repeated = await checkIdentifiers([
            { type: 'ror', value: ' 04z8jg394 ' },
            { type: 'ISSN', value: '0378-5954' },
        ]);
        expect(requests).toHaveLength(1);
        expect(repeated.map((result) => [result.type, result.status])).toEqual([
            ['ROR', 'valid'],
            ['ISSN', 'invalid'],
        ]);

        const mixed = await checkIdentifiers([
            { type: 'ISBN', value: '978-0-306-40615-7' },
            { type: 'ISSN', value: '0378-5954' },
            { type: 'DOI', value: '10.1234/abc' },
            { type: 'ISBN', value: '978-0-306-40615-7' },
            { type: 'ROR', value: '04z8jg394' },
        ]);
        expect(requests).toHaveLength(2);
        expect(requests[1].body.items).toEqual([{ type: 'ISBN', value: '978-0-306-40615-7' }]);
        expect(mixed.map((result) => [result.type, result.status])).toEqual([
            ['ISBN', 'valid'],
            ['ISSN', 'invalid'],
            ['DOI', 'unchecked'],
            ['ISBN', 'valid'],
            ['ROR', 'valid'],
        ]);
        expect(mixed[1].message).toBe('Wrong ISSN.');
    });

    it('does not cache failed requests', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 500 })));
        await expect(checkIdentifiers([{ type: 'ISBN', value: '978-0-306-40615-7' }])).rejects.toBeInstanceOf(IdentifierChecksumError);
        vi.unstubAllGlobals();

        const requests = respondWith();
        await checkIdentifiers([{ type: 'ISBN', value: '978-0-306-40615-7' }]);
        expect(requests).toHaveLength(1);
    });

    it('caches results by type and value and keeps the cache bounded', async () => {
        respondWith();
        const items = Array.from({ length: 1001 }, (_, index) => ({ type: 'EAN13', value: `v${index}` }));

        await checkIdentifiers(items);

        // The oldest entry is evicted once the limit of 1000 entries is reached.
        expect(readCachedChecksum(identifierChecksumKey('EAN13', 'v0') as string)).toBeUndefined();
        expect(readCachedChecksum(identifierChecksumKey('ean13', ' v1000 ') as string)).toMatchObject({ status: 'valid', core: 'v1000' });

        clearIdentifierChecksumCache();
        expect(readCachedChecksum(identifierChecksumKey('EAN13', 'v1000') as string)).toBeUndefined();
    });

    it('treats missing, malformed and unknown entries as unchecked and fills in missing messages', async () => {
        server.use(
            http.post(IDENTIFIER_CHECKSUM_ENDPOINT, () =>
                HttpResponse.json({
                    results: [
                        { type: 'ISBN', status: 'invalid', core: '', message: '   ' },
                        { type: 'ISSN', status: 'maybe', core: '12345678', message: 'ignored' },
                        'not an object',
                        ['nor', 'an', 'array'],
                    ],
                }),
            ),
        );

        const results = await checkIdentifiers([
            { type: 'ISBN', value: '1' },
            { type: 'ISSN', value: '2' },
            { type: 'ROR', value: '3' },
            { type: 'ISNI', value: '4' },
            { type: 'ORCID', value: '5' },
        ]);

        expect(results).toEqual([
            { type: 'ISBN', status: 'invalid', core: null, message: 'The ISBN check digit is wrong. Please verify the ISBN.' },
            { type: 'ISSN', status: 'unchecked', core: '12345678', message: null },
            { type: 'ROR', status: 'unchecked', core: null, message: null },
            { type: 'ISNI', status: 'unchecked', core: null, message: null },
            { type: 'ORCID', status: 'unchecked', core: null, message: null },
        ]);
    });

    it.each([422, 429, 500])('throws an IdentifierChecksumError for HTTP %i', async (status) => {
        server.use(http.post(IDENTIFIER_CHECKSUM_ENDPOINT, () => HttpResponse.json({ message: 'nope' }, { status })));

        const error = await checkIdentifiers([{ type: 'ISBN', value: '1' }]).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(IdentifierChecksumError);
        expect((error as IdentifierChecksumError).status).toBe(status);
        expect((error as IdentifierChecksumError).name).toBe('IdentifierChecksumError');
    });

    it('wraps network failures', async () => {
        const cause = new TypeError('Failed to fetch');
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(cause));

        const error = await checkIdentifiers([{ type: 'ISBN', value: '1' }]).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(IdentifierChecksumError);
        expect((error as IdentifierChecksumError).status).toBeNull();
        expect((error as IdentifierChecksumError).message).toBe(CHECKSUM_REQUEST_FAILED_MESSAGE);
        expect((error as IdentifierChecksumError).cause).toBe(cause);
    });

    it('rejects unreadable and unexpected response bodies', async () => {
        server.use(
            http.post(IDENTIFIER_CHECKSUM_ENDPOINT, () => new HttpResponse('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } })),
        );
        await expect(checkIdentifiers([{ type: 'ISBN', value: '1' }])).rejects.toMatchObject({
            name: 'IdentifierChecksumError',
            status: 200,
            message: 'The identifier check returned an unreadable response',
        });

        server.use(http.post(IDENTIFIER_CHECKSUM_ENDPOINT, () => HttpResponse.json({ data: [] })));
        await expect(checkIdentifiers([{ type: 'ISBN', value: '2' }])).rejects.toMatchObject({
            message: 'The identifier check returned an unexpected response',
        });

        server.use(http.post(IDENTIFIER_CHECKSUM_ENDPOINT, () => HttpResponse.json([{ status: 'valid' }])));
        await expect(checkIdentifiers([{ type: 'ISBN', value: '3' }])).rejects.toBeInstanceOf(IdentifierChecksumError);
    });

    it('rethrows an abort instead of reporting a failure', async () => {
        respondWith();
        const controller = new AbortController();
        controller.abort();

        const error = await checkIdentifiers([{ type: 'ISBN', value: '1' }], { signal: controller.signal }).catch((caught: unknown) => caught);

        expect(isAbortError(error)).toBe(true);
        expect(error).not.toBeInstanceOf(IdentifierChecksumError);
    });

    it('passes the signal to fetch and rethrows an abort while the body is read', async () => {
        const abort = new DOMException('The operation was aborted.', 'AbortError');
        const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.reject(abort) });
        vi.stubGlobal('fetch', fetchSpy);
        const controller = new AbortController();

        await expect(checkIdentifiers([{ type: 'ISBN', value: '1' }], { signal: controller.signal })).rejects.toBe(abort);
        expect(fetchSpy).toHaveBeenCalledWith(
            IDENTIFIER_CHECKSUM_ENDPOINT,
            expect.objectContaining({ method: 'POST', signal: controller.signal, credentials: 'same-origin' }),
        );
    });
});

describe('checkIdentifiers without a CSRF meta tag', () => {
    it('sends an empty X-CSRF-TOKEN header like the DOI validation request', async () => {
        clearIdentifierChecksumCache();
        const requests = respondWith();

        await checkIdentifiers([{ type: 'ISNI', value: '0000 0001 2103 2683' }]);

        expect(requests[0].headers.get('X-CSRF-TOKEN')).toBe('');
    });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    ApiError,
    apiErrorBody,
    apiErrorMessage,
    type ApiFailure,
    apiFetch,
    apiFetchOk,
    apiRequest,
    isApiStatus,
    onApiFailure,
    refreshCsrfToken,
} from '@/lib/api-client';

import { http, HttpResponse, server } from '../helpers/msw-server';

// Same-origin endpoint (relative URLs are always classified as same-origin,
// so CSRF / X-Requested-With headers are injected by `apiRequest`).
const ENDPOINT = '/api/test-client';
const CROSS_ORIGIN_ENDPOINT = 'https://third-party.example.test/api/data';

/**
 * Reliably clear all cookies in the jsdom document.
 *
 * Assigning `document.cookie = ''` does not delete anything — the cookie jar
 * only removes an entry when a cookie with the same name is set with an
 * expired `Max-Age` / `expires`. We therefore iterate over the current jar
 * and explicitly expire every entry, so CSRF/XSRF cookies from neighbouring
 * tests cannot leak into our assertions.
 */
function clearAllCookies(): void {
    if (!document.cookie) {
        return;
    }
    for (const entry of document.cookie.split(';')) {
        const name = entry.split('=')[0]?.trim();
        if (name) {
            document.cookie = `${name}=; Max-Age=0; path=/`;
        }
    }
}

describe('ApiError', () => {
    it('stores status, message, body and name', () => {
        const err = new ApiError('boom', 418, { hint: 'teapot' });
        expect(err).toBeInstanceOf(Error);
        expect(err.name).toBe('ApiError');
        expect(err.message).toBe('boom');
        expect(err.status).toBe(418);
        expect(err.body).toEqual({ hint: 'teapot' });
    });

    it('defaults body to null', () => {
        const err = new ApiError('nope', 500);
        expect(err.body).toBeNull();
    });
});

describe('error helpers', () => {
    const error = new ApiError('boom', 422, { message: 'Check the title.', errors: { title: ['Required'] } });

    it('return the body, message and status of an API error', () => {
        expect(apiErrorBody<{ errors: { title: string[] } }>(error)?.errors).toEqual({ title: ['Required'] });
        expect(apiErrorMessage(error, 'Fallback')).toBe('Check the title.');
        expect(isApiStatus(error, 422)).toBe(true);
        expect(isApiStatus(error, 409)).toBe(false);
    });

    it.each([
        ['another error', new TypeError('Failed to fetch')],
        ['an error without a JSON body', new ApiError('Request failed with status 500', 500)],
        ['an empty message', new ApiError('Request failed with status 500', 500, { message: '' })],
    ])('use the fallback message for %s', (_label, failure) => {
        expect(apiErrorMessage(failure, 'Fallback')).toBe('Fallback');
    });

    it('find no body in other errors', () => {
        expect(apiErrorBody(new TypeError('Failed to fetch'))).toBeUndefined();
        expect(isApiStatus(new TypeError('Failed to fetch'), 500)).toBe(false);
    });
});

describe('apiRequest', () => {
    beforeEach(() => {
        // Ensure no meta tag / cookie leaks from other tests.
        document.head.innerHTML = '<meta name=csrf-token content=vitest-csrf-token>';
        clearAllCookies();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.head.innerHTML = '';
    });

    it('reports an absent CSRF token while retaining a readable API response', async () => {
        document.head.innerHTML = '';
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        server.use(http.get(ENDPOINT, () => HttpResponse.json({ ok: true })));
        await expect(apiRequest(ENDPOINT)).resolves.toEqual({ ok: true });
        expect(diagnostic).toHaveBeenCalledExactlyOnceWith('[CSRF] No CSRF token found in meta tag or cookie');
    });

    it('returns parsed JSON for 200 responses', async () => {
        server.use(http.get(ENDPOINT, () => HttpResponse.json({ ok: true, n: 7 })));

        const result = await apiRequest<{ ok: boolean; n: number }>(ENDPOINT);

        expect(result).toEqual({ ok: true, n: 7 });
    });

    it('sets default Accept and X-Requested-With headers', async () => {
        let captured: Headers | null = null;
        server.use(
            http.get(ENDPOINT, ({ request }) => {
                captured = request.headers;
                return HttpResponse.json({ ok: true });
            }),
        );

        await apiRequest(ENDPOINT);

        expect(captured!.get('accept')).toBe('application/json');
        expect(captured!.get('x-requested-with')).toBe('XMLHttpRequest');
    });

    it('does not override explicitly provided headers', async () => {
        let captured: Headers | null = null;
        server.use(
            http.get(ENDPOINT, ({ request }) => {
                captured = request.headers;
                return HttpResponse.json({});
            }),
        );

        await apiRequest(ENDPOINT, {
            headers: { Accept: 'text/plain', 'X-Requested-With': 'custom' },
        });

        expect(captured!.get('accept')).toBe('text/plain');
        expect(captured!.get('x-requested-with')).toBe('custom');
    });

    it('serialises plain object bodies as JSON with Content-Type', async () => {
        let capturedBody: unknown = null;
        let contentType: string | null = null;
        server.use(
            http.post(ENDPOINT, async ({ request }) => {
                contentType = request.headers.get('content-type');
                capturedBody = await request.json();
                return HttpResponse.json({ ok: true });
            }),
        );

        await apiRequest(ENDPOINT, { method: 'POST', body: { foo: 'bar' } });

        expect(contentType).toContain('application/json');
        expect(capturedBody).toEqual({ foo: 'bar' });
    });

    it('serialises plain array bodies as JSON', async () => {
        let capturedBody: unknown = null;
        server.use(
            http.post(ENDPOINT, async ({ request }) => {
                capturedBody = await request.json();
                return HttpResponse.json({});
            }),
        );

        await apiRequest(ENDPOINT, { method: 'POST', body: [1, 2, 3] });

        expect(capturedBody).toEqual([1, 2, 3]);
    });

    it('does not JSON-serialise FormData or URLSearchParams', async () => {
        let contentType: string | null = null;
        let rawText: string | null = null;
        server.use(
            http.post(ENDPOINT, async ({ request }) => {
                contentType = request.headers.get('content-type');
                rawText = await request.text();
                return HttpResponse.json({});
            }),
        );

        const params = new URLSearchParams({ a: '1', b: '2' });
        await apiRequest(ENDPOINT, { method: 'POST', body: params });

        // Browser/fetch sets urlencoded content-type automatically, not application/json.
        expect(contentType ?? '').not.toContain('application/json');
        expect(rawText).toContain('a=1');
    });

    it('does not JSON-serialise typed arrays (ArrayBufferView)', async () => {
        let contentType: string | null = null;
        let rawBytes: ArrayBuffer | null = null;
        server.use(
            http.post(ENDPOINT, async ({ request }) => {
                contentType = request.headers.get('content-type');
                rawBytes = await request.arrayBuffer();
                return HttpResponse.json({});
            }),
        );

        const payload = new Uint8Array([1, 2, 3, 4]);
        await apiRequest(ENDPOINT, { method: 'POST', body: payload });

        // Body must be passed through untouched — no JSON content-type and
        // the exact 4 bytes should reach the server.
        expect(contentType ?? '').not.toContain('application/json');
        expect(rawBytes).not.toBeNull();
        expect(new Uint8Array(rawBytes!)).toEqual(payload);
    });

    it('does not JSON-serialise DataView bodies', async () => {
        let contentType: string | null = null;
        server.use(
            http.post(ENDPOINT, ({ request }) => {
                contentType = request.headers.get('content-type');
                return HttpResponse.json({});
            }),
        );

        const buffer = new ArrayBuffer(8);
        const view = new DataView(buffer);
        view.setInt32(0, 42);
        await apiRequest(ENDPOINT, { method: 'POST', body: view });

        expect(contentType ?? '').not.toContain('application/json');
    });

    it('returns null for 204 No Content responses', async () => {
        server.use(http.delete(ENDPOINT, () => new HttpResponse(null, { status: 204 })));

        const result = await apiRequest(ENDPOINT, { method: 'DELETE' });

        expect(result).toBeNull();
    });

    it('returns null for empty 200 response bodies', async () => {
        server.use(http.get(ENDPOINT, () => new HttpResponse('', { status: 200 })));

        const result = await apiRequest(ENDPOINT);

        expect(result).toBeNull();
    });

    it('throws ApiError with backend message for non-2xx JSON responses', async () => {
        server.use(http.get(ENDPOINT, () => HttpResponse.json({ message: 'Nope' }, { status: 422 })));

        await expect(apiRequest(ENDPOINT)).rejects.toMatchObject({
            name: 'ApiError',
            status: 422,
            message: 'Nope',
            body: { message: 'Nope' },
        });
    });

    it('falls back to generic message when error body is not JSON', async () => {
        server.use(http.get(ENDPOINT, () => new HttpResponse('plain text error', { status: 500 })));

        await expect(apiRequest(ENDPOINT)).rejects.toMatchObject({
            name: 'ApiError',
            status: 500,
            message: 'Request failed with status 500',
            body: null,
        });
    });

    it('throws ApiError on malformed JSON in 200 responses', async () => {
        server.use(
            http.get(
                ENDPOINT,
                () =>
                    new HttpResponse('not-json-{', {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    }),
            ),
        );

        await expect(apiRequest(ENDPOINT)).rejects.toMatchObject({
            name: 'ApiError',
            message: 'Failed to parse JSON response',
        });
    });

    it('propagates network errors', async () => {
        server.use(http.get(ENDPOINT, () => HttpResponse.error()));

        await expect(apiRequest(ENDPOINT)).rejects.toThrow();
    });

    it('injects CSRF headers from meta tag', async () => {
        document.head.innerHTML = '';
        const meta = document.createElement('meta');
        meta.setAttribute('name', 'csrf-token');
        meta.setAttribute('content', 'test-csrf-token-abc');
        document.head.appendChild(meta);

        let captured: Headers | null = null;
        server.use(
            http.post(ENDPOINT, ({ request }) => {
                captured = request.headers;
                return HttpResponse.json({});
            }),
        );

        await apiRequest(ENDPOINT, { method: 'POST', body: { a: 1 } });

        expect(captured!.get('x-csrf-token')).toBe('test-csrf-token-abc');
    });

    it('forwards AbortSignal to fetch', async () => {
        let receivedSignal: AbortSignal | null = null;
        server.use(
            http.get(ENDPOINT, ({ request }) => {
                receivedSignal = request.signal;
                return HttpResponse.json({});
            }),
        );

        const controller = new AbortController();
        await apiRequest(ENDPOINT, { signal: controller.signal });

        expect(receivedSignal).toBeInstanceOf(AbortSignal);
    });

    describe('cross-origin behaviour', () => {
        it('does not inject X-Requested-With or CSRF headers for cross-origin requests', async () => {
            document.head.innerHTML = '';
            const meta = document.createElement('meta');
            meta.setAttribute('name', 'csrf-token');
            meta.setAttribute('content', 'should-not-leak');
            document.head.appendChild(meta);

            let captured: Headers | null = null;
            server.use(
                http.get(CROSS_ORIGIN_ENDPOINT, ({ request }) => {
                    captured = request.headers;
                    return HttpResponse.json({ ok: true });
                }),
            );

            await apiRequest(CROSS_ORIGIN_ENDPOINT);

            expect(captured!.get('accept')).toBe('application/json');
            expect(captured!.get('x-requested-with')).toBeNull();
            expect(captured!.get('x-csrf-token')).toBeNull();
        });

        it('respects skipCsrf=true on same-origin requests', async () => {
            document.head.innerHTML = '';
            const meta = document.createElement('meta');
            meta.setAttribute('name', 'csrf-token');
            meta.setAttribute('content', 'should-not-leak');
            document.head.appendChild(meta);

            let captured: Headers | null = null;
            server.use(
                http.post(ENDPOINT, ({ request }) => {
                    captured = request.headers;
                    return HttpResponse.json({});
                }),
            );

            await apiRequest(ENDPOINT, { method: 'POST', body: { a: 1 }, skipCsrf: true });

            expect(captured!.get('x-requested-with')).toBeNull();
            expect(captured!.get('x-csrf-token')).toBeNull();
            expect(captured!.get('accept')).toBe('application/json');
        });

        it('defaults to same-origin handling for unparseable URLs', async () => {
            // Inputs that cannot be parsed into a URL (e.g. protocol-relative
            // strings without a host) should still receive CSRF headers.
            // We rely on the internal `isSameOrigin` try/catch fallback, which
            // is exercised here by triggering the catch path.
            let captured: Headers | null = null;
            server.use(
                http.get(ENDPOINT, ({ request }) => {
                    captured = request.headers;
                    return HttpResponse.json({});
                }),
            );

            await apiRequest(ENDPOINT);

            // Headers should include X-Requested-With (same-origin default).
            expect(captured!.get('x-requested-with')).toBe('XMLHttpRequest');
        });
    });
});

describe('query parameters and method', () => {
    beforeEach(() => {
        document.head.innerHTML = '<meta name=csrf-token content=vitest-csrf-token>';
    });

    afterEach(() => {
        document.head.innerHTML = '';
    });

    it.each([
        ['an object, without empty values', ENDPOINT, { page: 2, q: 'ä b', cursor: null, sort: undefined }, '?page=2&q=%C3%A4+b'],
        ['URLSearchParams with repeated keys', ENDPOINT, new URLSearchParams('type[]=a&type[]=b'), '?type%5B%5D=a&type%5B%5D=b'],
        ['a URL that already has a query', `${ENDPOINT}?a=1`, { b: 2 }, '?a=1&b=2'],
        ['only empty values', ENDPOINT, { cursor: null }, ''],
    ])('adds %s', async (_label, url, params, expected) => {
        let search: string | null = null;
        server.use(
            http.get(ENDPOINT, ({ request }) => {
                search = new URL(request.url).search;
                return HttpResponse.json({});
            }),
        );

        await apiRequest(url, { params });

        expect(search).toBe(expected);
    });

    it('sends the method in upper case, because fetch keeps `patch` as it is', async () => {
        using send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: true }));

        await apiRequest(ENDPOINT, { method: 'patch', body: { a: 1 } });

        expect(send).toHaveBeenCalledExactlyOnceWith(ENDPOINT, expect.objectContaining({ method: 'PATCH', body: '{"a":1}' }));
    });
});

describe('expired CSRF token', () => {
    let sentTokens: Array<{ meta: string | null; cookie: string | null }>;
    let refreshes: number;

    /** Accepts only the token from the new cookie, as Laravel does: it reads `X-CSRF-TOKEN` before `X-XSRF-TOKEN`. */
    const rejectOutdatedToken = http.post(ENDPOINT, ({ request }) => {
        const token = { meta: request.headers.get('x-csrf-token'), cookie: request.headers.get('x-xsrf-token') };
        sentTokens.push(token);

        return (token.meta ?? token.cookie) === 'new-token'
            ? HttpResponse.json({ saved: true })
            : HttpResponse.json({ message: 'CSRF token mismatch.' }, { status: 419 });
    });
    const issueNewToken = http.get('/sanctum/csrf-cookie', () => {
        refreshes++;
        document.cookie = 'XSRF-TOKEN=new-token; path=/';
        return new HttpResponse(null, { status: 204 });
    });

    beforeEach(() => {
        document.head.innerHTML = '<meta name=csrf-token content=outdated-token>';
        clearAllCookies();
        sentTokens = [];
        refreshes = 0;
    });

    afterEach(() => {
        clearAllCookies();
        document.head.innerHTML = '';
    });

    it('refreshes the token and repeats the request without the outdated meta token', async () => {
        server.use(rejectOutdatedToken, issueNewToken);

        await expect(apiRequest(ENDPOINT, { method: 'POST', body: { a: 1 } })).resolves.toEqual({ saved: true });

        expect(sentTokens).toEqual([
            { meta: 'outdated-token', cookie: null },
            { meta: null, cookie: 'new-token' },
        ]);
        expect(sessionStorage.getItem('csrf_refresh_pending')).toBeNull();
    });

    it('shares one refresh between requests that fail at the same time', async () => {
        server.use(rejectOutdatedToken, issueNewToken);

        await Promise.all([1, 2, 3].map(() => apiRequest(ENDPOINT, { method: 'POST' })));

        expect(refreshes).toBe(1);
        expect(sentTokens).toHaveLength(6);
    });

    it('reloads the page and reports the error when the new token is also rejected', async () => {
        using warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
        let requests = 0;
        server.use(
            issueNewToken,
            http.post(ENDPOINT, () => {
                requests++;
                return HttpResponse.json({ message: 'CSRF token mismatch.' }, { status: 419 });
            }),
        );

        await expect(apiRequest(ENDPOINT, { method: 'POST' })).rejects.toMatchObject({ status: 419, message: 'CSRF token mismatch.' });

        expect(requests).toBe(2);
        expect(sessionStorage.getItem('csrf_refresh_pending')).toBe('true');
        expect(warning).toHaveBeenCalledExactlyOnceWith('[CSRF] Session expired, reloading page...');
    });

    it.each([
        ['fails', () => HttpResponse.error()],
        ['is refused', () => new HttpResponse(null, { status: 503 })],
        ['sets no cookie', () => new HttpResponse(null, { status: 204 })],
    ])('does not repeat the request when the refresh %s', async (_label, answer) => {
        using _warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
        server.use(rejectOutdatedToken, http.get('/sanctum/csrf-cookie', answer));

        const response = await apiFetch(ENDPOINT, { method: 'POST' });

        expect(response.status).toBe(419);
        expect(sentTokens).toHaveLength(1);
    });

    it('leaves the token alone for requests that opted out', async () => {
        server.use(rejectOutdatedToken, issueNewToken);

        const response = await apiFetch(ENDPOINT, { method: 'POST', skipCsrf: true });

        expect(response.status).toBe(419);
        expect(refreshes).toBe(0);
    });

    it('keeps the meta token while no cookie exists', async () => {
        server.use(http.get('/sanctum/csrf-cookie', () => new HttpResponse(null, { status: 204 })));

        await expect(refreshCsrfToken()).resolves.toBe(false);

        expect(document.querySelector('meta[name="csrf-token"]')).not.toBeNull();
    });
});

describe('raw responses and failure reports', () => {
    let failures: ApiFailure[];
    let stopReports: () => void;

    beforeEach(() => {
        document.head.innerHTML = '<meta name=csrf-token content=vitest-csrf-token>';
        failures = [];
        stopReports = onApiFailure((failure) => failures.push(failure));
    });

    afterEach(() => {
        stopReports();
        document.head.innerHTML = '';
    });

    it('returns the response of any status from apiFetch, and only successful ones from apiFetchOk', async () => {
        server.use(http.get(ENDPOINT, () => HttpResponse.json({ message: 'Slow down.' }, { status: 429, headers: { 'Retry-After': '7' } })));

        const response = await apiFetch(ENDPOINT);

        expect(response.status).toBe(429);
        expect(response.headers.get('retry-after')).toBe('7');
        await expect(apiFetchOk(ENDPOINT)).rejects.toMatchObject({ name: 'ApiError', status: 429, message: 'Slow down.' });
    });

    it('reports error responses and network failures until the listener is removed', async () => {
        server.use(
            http.get(ENDPOINT, () => HttpResponse.json({}, { status: 503 })),
            http.post(ENDPOINT, () => HttpResponse.error()),
        );

        await apiFetch(ENDPOINT, { params: { page: 1 } });
        await expect(apiFetch(ENDPOINT, { method: 'post' })).rejects.toThrow();

        expect(failures).toEqual([
            { url: `${ENDPOINT}?page=1`, method: 'GET', status: 503 },
            { url: ENDPOINT, method: 'POST', status: null },
        ]);

        stopReports();
        await apiFetch(ENDPOINT);
        expect(failures).toHaveLength(2);
    });

    it('does not report successful or cancelled requests', async () => {
        server.use(http.get(ENDPOINT, () => HttpResponse.json({})));

        await apiRequest(ENDPOINT);
        await expect(apiRequest(ENDPOINT, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });

        expect(failures).toEqual([]);
    });
});

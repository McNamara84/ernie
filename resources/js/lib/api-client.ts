import { buildCsrfHeaders, preferCookieCsrfToken } from '@/lib/csrf-token';
import { normalizeUrlLike } from '@/lib/url-normalizer';

const CSRF_REFRESH_TIMEOUT_MS = 5_000;

/**
 * Error thrown by {@link apiRequest} and {@link apiFetchOk} when the server returns a non-2xx status.
 *
 * The response body is attached when it can be parsed as JSON, so callers may
 * inspect structured error payloads (e.g. Laravel's `{ message, errors }` shape).
 */
export class ApiError extends Error {
    readonly status: number;
    readonly body: unknown;

    constructor(message: string, status: number, body: unknown = null) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.body = body;
    }
}

/** The JSON body of a failed request, or `undefined` when the server did not answer with one. */
export function apiErrorBody<T extends object>(error: unknown): Partial<T> | undefined {
    return error instanceof ApiError && typeof error.body === 'object' && error.body !== null ? (error.body as Partial<T>) : undefined;
}

/** The message the server sent with a failed request, or the fallback. */
export function apiErrorMessage(error: unknown, fallback: string): string {
    const message = apiErrorBody<{ message: unknown }>(error)?.message;

    return typeof message === 'string' && message !== '' ? message : fallback;
}

export function isApiStatus(error: unknown, status: number): error is ApiError {
    return error instanceof ApiError && error.status === status;
}

export interface ApiFailure {
    url: string;
    method: string;
    /** `null` when no response arrived. */
    status: number | null;
}

const failureListeners = new Set<(failure: ApiFailure) => void>();

/** Reports every failed request, except cancelled ones. Returns a function that stops the reports. */
export function onApiFailure(listener: (failure: ApiFailure) => void): () => void {
    failureListeners.add(listener);

    return () => void failureListeners.delete(listener);
}

type RequestBody = BodyInit | object | null | undefined;
type QueryParams = URLSearchParams | Record<string, string | number | null | undefined>;

export interface ApiRequestInit extends Omit<RequestInit, 'body'> {
    /**
     * Request body. Plain objects/arrays are automatically JSON-serialised and
     * the `Content-Type: application/json` header is set accordingly.
     */
    body?: RequestBody;

    /** Query parameters to append to the URL. `null` and `undefined` values are left out. */
    params?: QueryParams;

    /**
     * When `true`, suppresses the automatic `X-Requested-With` header and CSRF
     * token injection on same-origin requests.
     *
     * Cross-origin requests already skip these headers unconditionally to
     * avoid CORS preflights, so this option only has an effect when calling
     * the application's own origin.
     *
     * Defaults to `false`.
     */
    skipCsrf?: boolean;
}

/**
 * Determine whether a target URL is same-origin as the current document.
 *
 * - Relative URLs are always considered same-origin.
 * - When `window.location` is unavailable (e.g. SSR), defaults to `true` to
 *   avoid breaking server-rendered requests that go through `apiRequest`.
 */
const isSameOrigin = (input: string): boolean => {
    if (typeof window === 'undefined' || !window.location) {
        return true;
    }
    try {
        const target = new URL(input, window.location.href);
        return target.origin === window.location.origin;
    } catch {
        return true;
    }
};

const isPlainJsonPayload = (body: RequestBody): body is object => {
    if (body === null || body === undefined) {
        return false;
    }
    if (typeof body !== 'object') {
        return false;
    }
    if (body instanceof FormData || body instanceof Blob || body instanceof ArrayBuffer || body instanceof URLSearchParams) {
        return false;
    }
    // Typed arrays (`Uint8Array`, `Int16Array`, …) and `DataView` are valid
    // `BodyInit` values that represent binary payloads. They must be passed
    // through untouched instead of being JSON-stringified.
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(body as ArrayBufferView)) {
        return false;
    }
    if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
        return false;
    }
    return true;
};

const withParams = (url: string, params: QueryParams | undefined): string => {
    if (!params) {
        return url;
    }
    const query =
        params instanceof URLSearchParams
            ? params
            : new URLSearchParams(Object.entries(params).flatMap(([key, value]) => (value == null ? [] : [[key, String(value)]])));

    return query.size > 0 ? `${url}${url.includes('?') ? '&' : '?'}${query}` : url;
};

let csrfRefresh: Promise<boolean> | null = null;

/**
 * Fetch a new CSRF token from Sanctum. Requests that fail at the same time share one refresh.
 *
 * @returns whether the next request can use a new token
 */
export function refreshCsrfToken(): Promise<boolean> {
    csrfRefresh ??= fetch('/sanctum/csrf-cookie', {
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        signal: AbortSignal.timeout(CSRF_REFRESH_TIMEOUT_MS),
    })
        .then((response) => response.ok && preferCookieCsrfToken())
        .catch((error: unknown) => {
            if (import.meta.env.DEV) {
                console.warn('[CSRF] Failed to refresh token:', error);
            }
            return false;
        })
        .finally(() => {
            csrfRefresh = null;
        });

    return csrfRefresh;
}

/** Reload the page, so that a user whose session has ended can sign in again. */
function reloadExpiredPage(): void {
    console.warn('[CSRF] Session expired, reloading page...');

    try {
        // app.tsx explains the reload when it finds this entry.
        sessionStorage.setItem('csrf_refresh_pending', 'true');
    } catch {
        // Without session storage, only the explanation is missing.
    }

    window.location.reload();
}

function send(url: string, method: string, attachCsrf: boolean, init: Omit<ApiRequestInit, 'params' | 'skipCsrf'>): Promise<Response> {
    const { body, headers: extraHeaders, ...rest } = init;

    const headers = new Headers(extraHeaders);
    if (!headers.has('Accept')) {
        headers.set('Accept', 'application/json');
    }

    if (attachCsrf) {
        if (!headers.has('X-Requested-With')) {
            headers.set('X-Requested-With', 'XMLHttpRequest');
        }
        for (const [key, value] of Object.entries(buildCsrfHeaders())) {
            if (!headers.has(key)) {
                headers.set(key, value);
            }
        }
    }

    let finalBody: BodyInit | undefined;
    if (isPlainJsonPayload(body)) {
        if (!headers.has('Content-Type')) {
            headers.set('Content-Type', 'application/json');
        }
        finalBody = JSON.stringify(body);
    } else {
        finalBody = (body ?? undefined) as BodyInit | undefined;
    }

    return fetch(url, { ...rest, method, headers, body: finalBody });
}

/**
 * The single way to the network. Use it directly only when the raw response matters,
 * for example its headers or a file. Otherwise use {@link apiRequest}.
 *
 * - Adds `Accept: application/json` and serialises plain objects/arrays as JSON.
 * - For same-origin requests, also adds `X-Requested-With: XMLHttpRequest` and the
 *   current CSRF token. When the server rejects the token (419), it is refreshed and
 *   the request is repeated once. Callers can opt out by passing `skipCsrf: true`.
 * - For cross-origin requests, CSRF / `X-Requested-With` are **never** injected —
 *   these non-simple headers would otherwise trigger a CORS preflight against
 *   third-party hosts. The `skipCsrf` option is therefore only meaningful for
 *   same-origin URLs.
 */
export async function apiFetch(input: string, init: ApiRequestInit = {}): Promise<Response> {
    const { params, skipCsrf = false, ...rest } = init;
    const url = withParams(normalizeUrlLike(input), params);
    // `fetch` does not convert every method to upper case, for example not `patch`.
    const method = (init.method ?? 'GET').toUpperCase();
    const attachCsrf = !skipCsrf && isSameOrigin(url);
    const reportFailure = (status: number | null) => failureListeners.forEach((listener) => listener({ url, method, status }));

    let response: Response;
    try {
        response = await send(url, method, attachCsrf, rest);
        if (response.status === 419 && attachCsrf && (await refreshCsrfToken())) {
            response = await send(url, method, attachCsrf, rest);
        }
    } catch (error) {
        if ((error as Error | undefined)?.name !== 'AbortError') {
            reportFailure(null);
        }
        throw error;
    }

    if (!response.ok) {
        reportFailure(response.status);
    }

    return response;
}

/** The error for a non-2xx response, with its JSON body. */
export async function toApiError(response: Response): Promise<ApiError> {
    const body: unknown = await response.json().catch(() => null);
    const message = (body as { message?: unknown } | null)?.message;

    return new ApiError(typeof message === 'string' ? message : `Request failed with status ${response.status}`, response.status, body);
}

/**
 * Like {@link apiFetch}, but throws an {@link ApiError} for non-2xx responses. When the
 * session has expired, the page is also reloaded.
 */
export async function apiFetchOk(input: string, init: ApiRequestInit = {}): Promise<Response> {
    const response = await apiFetch(input, init);

    if (response.ok) {
        return response;
    }

    if (response.status === 419) {
        reloadExpiredPage();
    }

    throw await toApiError(response);
}

/**
 * Send a request and return the parsed JSON answer. See {@link apiFetch} for the headers
 * and the handling of the CSRF token.
 *
 * - Throws an {@link ApiError} for non-2xx responses.
 * - Returns `null` for `204 No Content` responses and empty bodies.
 */
export async function apiRequest<T = unknown>(input: string, init: ApiRequestInit = {}): Promise<T> {
    const response = await apiFetchOk(input, init);

    if (response.status === 204) {
        return null as T;
    }

    // Allow empty response bodies on 2xx to not blow up.
    const text = await response.text();
    if (!text) {
        return null as T;
    }

    try {
        return JSON.parse(text) as T;
    } catch (error) {
        throw new ApiError('Failed to parse JSON response', response.status, { raw: text, cause: String(error) });
    }
}

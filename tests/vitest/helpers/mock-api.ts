import { vi } from 'vitest';

import type { ApiRequestInit } from '@/lib/api-client';

type ApiClient = typeof import('@/lib/api-client');

/**
 * Prepared answers for `apiRequest`, `apiFetch` and `apiFetchOk`, by HTTP method.
 *
 * Call this in the test file to use them:
 *
 *     vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));
 *
 * - `mockApi.get(url, options?)` and `mockApi.post(url, body?, options?)` receive only what the caller has set.
 * - Resolve with the parsed JSON body, or with a `Response` when headers or the status matter.
 * - Reject with an `ApiError` for an error response, and with a `TypeError` for a network failure.
 * - A request without a prepared answer goes to the real layer, and from there to MSW or a stubbed `fetch`.
 * - So does a request whose URL matches `unmocked`, even when its method has a default answer.
 */
export const mockApi = { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() };

export async function apiClientMock(importOriginal: () => Promise<unknown>, unmocked?: RegExp): Promise<ApiClient> {
    const actual = (await importOriginal()) as ApiClient;

    const preparedAnswer = (url: string, { method = 'GET', body, ...options }: ApiRequestInit = {}): unknown => {
        if (unmocked?.test(url)) return undefined;

        const args: unknown[] = method === 'GET' ? [url] : [url, body];
        if (Object.keys(options).length > 0) args.push(options);
        else if (args.at(-1) === undefined) args.pop();

        return mockApi[method.toLowerCase() as keyof typeof mockApi](...args);
    };

    const toResponse = async (answer: unknown): Promise<Response> => {
        try {
            const value = await answer;
            if (value instanceof Response) return value;

            return value == null ? new Response(null, { status: 204 }) : Response.json(value);
        } catch (error) {
            if (error instanceof actual.ApiError) return Response.json(error.body, { status: error.status });
            throw error;
        }
    };

    return {
        ...actual,
        apiRequest: async <T>(url: string, init?: ApiRequestInit) => {
            const answer = preparedAnswer(url, init);

            return answer === undefined ? actual.apiRequest<T>(url, init) : ((await answer) as T);
        },
        apiFetch: async (url, init) => {
            const answer = preparedAnswer(url, init);

            return answer === undefined ? actual.apiFetch(url, init) : toResponse(answer);
        },
        apiFetchOk: async (url, init) => {
            const answer = preparedAnswer(url, init);
            if (answer === undefined) return actual.apiFetchOk(url, init);

            const response = await toResponse(answer);
            if (!response.ok) throw await actual.toApiError(response);

            return response;
        },
    };
}

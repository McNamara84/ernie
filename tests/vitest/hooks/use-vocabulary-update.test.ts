import { act } from '@testing-library/react';
import { renderHookWithQueryClient as renderHook } from '@tests/vitest/helpers/render-with-query-client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useVocabularyUpdate } from '@/hooks/use-vocabulary-update';

const response = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

/** Starts the update and lets the request, the state updates and the first poll run. */
const trigger = (result: { current: { triggerUpdate: () => void } }) =>
    act(async () => {
        result.current.triggerUpdate();
        await vi.advanceTimersByTimeAsync(100);
    });

beforeEach(() => {
    vi.useFakeTimers();
    document.cookie = 'XSRF-TOKEN=csrf';
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.cookie = 'XSRF-TOKEN=; Max-Age=0';
});

it('retries transient failures, reports progress and applies the completed result once', async () => {
    const finished = { status: 'completed', progress: 'Done', itemCount: 6 };
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(response({ jobId: 'job' }))
        .mockRejectedValueOnce(new TypeError('Connection lost'))
        .mockResolvedValueOnce(response({}, 503))
        .mockResolvedValueOnce(response({ status: 'running', progress: 'Downloading' }))
        .mockResolvedValueOnce(response(finished));
    vi.stubGlobal('fetch', fetch);
    const complete = vi.fn();
    const { result } = renderHook(() => useVocabularyUpdate('/pid-settings', 'raid', complete));
    await trigger(result);
    expect(result.current.isUpdating).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
        '/pid-settings/raid/update',
        expect.objectContaining({
            method: 'POST',
            headers: expect.objectContaining({ 'X-XSRF-TOKEN': 'csrf' }),
        }),
    );
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(result.current.jobStatus?.progress).toBe('Downloading');
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.isUpdating).toBe(false);
    expect(complete).toHaveBeenCalledExactlyOnceWith(finished);
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(fetch).toHaveBeenCalledTimes(5);
});

it.each([400, 401, 403, 404])('stops polling on HTTP %i', async (status) => {
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(response({ jobId: 'missing' }))
        .mockResolvedValue(response({}, status));
    vi.stubGlobal('fetch', fetch);
    const complete = vi.fn();
    const { result } = renderHook(() => useVocabularyUpdate('/thesauri', 'platforms', complete));
    await trigger(result);
    expect(result.current.jobStatus).toMatchObject({ status: 'failed', error: `HTTP ${status}` });
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(complete).not.toHaveBeenCalled();
});

it.each([
    ['the reason from the server', () => Promise.resolve(response({ error: 'Update unavailable' }, 503)), 'Update unavailable'],
    ['the HTTP status', () => Promise.resolve(response({}, 503)), 'HTTP 503'],
    ['a general message', () => Promise.reject(new Error('')), 'Unknown error'],
])('shows %s for a rejected update request without starting a poll', async (_case, request, error) => {
    const fetch = vi.fn(request);
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useVocabularyUpdate('/thesauri', 'platforms', vi.fn()));
    await trigger(result);
    expect(result.current.jobStatus).toMatchObject({ status: 'failed', error });
    expect(fetch).toHaveBeenCalledTimes(1);
});

it('keeps only one poll in flight and ignores a late completion after unmount', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof response>>();
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(response({ jobId: 'slow' }))
        .mockReturnValueOnce(pending.promise);
    vi.stubGlobal('fetch', fetch);
    const complete = vi.fn();
    const { result, unmount } = renderHook(() => useVocabularyUpdate('/pid-settings', 'pid4inst', complete));
    await trigger(result);
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(fetch).toHaveBeenCalledTimes(2);
    const signal: AbortSignal = fetch.mock.calls[1][1].signal;
    unmount();
    expect(signal.aborted).toBe(true);
    pending.resolve(response({ status: 'completed', progress: 'Done' }));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(complete).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
});

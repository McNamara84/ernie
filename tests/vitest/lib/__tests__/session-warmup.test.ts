import { mockApi } from '@tests/vitest/helpers/mock-api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isSessionWarmedUp, resetWarmupState, warmupSession } from '@/lib/session-warmup';

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

describe('session-warmup', () => {
    beforeEach(() => {
        resetWarmupState();
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    describe('warmupSession', () => {
        it('makes a request to the resource-types endpoint', async () => {
            mockApi.get.mockResolvedValue({ types: ['dataset'] });

            await warmupSession();

            expect(mockApi.get).toHaveBeenCalledWith('/api/v1/resource-types/ernie', { signal: expect.any(AbortSignal) });
        });

        it('returns success with data when request succeeds', async () => {
            const mockData = { types: ['dataset', 'software'] };
            mockApi.get.mockResolvedValue(mockData);

            const result = await warmupSession();

            expect(result).toEqual({
                success: true,
                data: mockData,
            });
        });

        it('returns failure when request fails', async () => {
            using diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {});
            mockApi.get.mockRejectedValue(new Error('Network error'));

            const result = await warmupSession();

            expect(result).toEqual({
                success: false,
                data: null,
            });

            expect(diagnostic).toHaveBeenCalledTimes(1);
            expect(diagnostic).toHaveBeenCalledWith(
                '[Session] Warmup request failed, session may not be initialized:',
                expect.objectContaining({ message: 'Network error' }),
            );
        });

        it('uses cached data for subsequent calls within TTL', async () => {
            const mockData = { types: ['dataset'] };
            mockApi.get.mockResolvedValue(mockData);

            // First call
            await warmupSession();
            expect(mockApi.get).toHaveBeenCalledTimes(1);

            // Second call - should use cache
            const result = await warmupSession();
            expect(mockApi.get).toHaveBeenCalledTimes(1); // No additional call
            expect(result).toEqual({
                success: true,
                data: mockData,
            });
        });

        it('makes a new request when cache expires (5 minutes TTL)', async () => {
            const mockData1 = { types: ['dataset'] };
            const mockData2 = { types: ['software'] };
            mockApi.get.mockResolvedValueOnce(mockData1).mockResolvedValueOnce(mockData2);

            // First call
            await warmupSession();
            expect(mockApi.get).toHaveBeenCalledTimes(1);

            // Advance time by 6 minutes (past 5 minute TTL)
            vi.advanceTimersByTime(6 * 60 * 1000);

            // Second call - should make new request
            const result = await warmupSession();
            expect(mockApi.get).toHaveBeenCalledTimes(2);
            expect(result).toEqual({
                success: true,
                data: mockData2,
            });
        });

        it('deduplicates concurrent requests', async () => {
            let resolveRequest: (value: object) => void;
            const pendingRequest = new Promise<object>((resolve) => {
                resolveRequest = resolve;
            });
            mockApi.get.mockReturnValue(pendingRequest);

            // Start multiple concurrent warmup calls
            const promise1 = warmupSession();
            const promise2 = warmupSession();
            const promise3 = warmupSession();

            // Only one actual request should be made
            expect(mockApi.get).toHaveBeenCalledTimes(1);

            // Resolve the request
            resolveRequest!({ types: ['dataset'] });

            // All promises should resolve with the same data
            const [result1, result2, result3] = await Promise.all([promise1, promise2, promise3]);

            expect(result1).toEqual(result2);
            expect(result2).toEqual(result3);
            expect(result1).toEqual({
                success: true,
                data: { types: ['dataset'] },
            });
        });

        it('allows retry after failure', async () => {
            using diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {});
            mockApi.get.mockRejectedValueOnce(new Error('Network error')).mockResolvedValueOnce({ types: ['dataset'] });

            // First call fails
            const result1 = await warmupSession();
            expect(result1.success).toBe(false);
            expect(mockApi.get).toHaveBeenCalledTimes(1);

            // Second call should retry (not use failed cache)
            const result2 = await warmupSession();
            expect(result2.success).toBe(true);
            expect(mockApi.get).toHaveBeenCalledTimes(2);

            expect(diagnostic).toHaveBeenCalledTimes(1);
            expect(diagnostic).toHaveBeenCalledWith(
                '[Session] Warmup request failed, session may not be initialized:',
                expect.objectContaining({ message: 'Network error' }),
            );
        });
    });

    describe('isSessionWarmedUp', () => {
        it('returns false before warmup', () => {
            expect(isSessionWarmedUp()).toBe(false);
        });

        it('returns true after successful warmup within TTL', async () => {
            mockApi.get.mockResolvedValue({ types: ['dataset'] });

            await warmupSession();

            expect(isSessionWarmedUp()).toBe(true);
        });

        it('returns false after failed warmup', async () => {
            using diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {});
            mockApi.get.mockRejectedValue(new Error('Network error'));

            await warmupSession();

            expect(isSessionWarmedUp()).toBe(false);

            expect(diagnostic).toHaveBeenCalledTimes(1);
            expect(diagnostic).toHaveBeenCalledWith(
                '[Session] Warmup request failed, session may not be initialized:',
                expect.objectContaining({ message: 'Network error' }),
            );
        });

        it('returns false after cache expires', async () => {
            mockApi.get.mockResolvedValue({ types: ['dataset'] });

            await warmupSession();
            expect(isSessionWarmedUp()).toBe(true);

            // Advance time by 6 minutes (past 5 minute TTL)
            vi.advanceTimersByTime(6 * 60 * 1000);

            expect(isSessionWarmedUp()).toBe(false);
        });
    });

    describe('resetWarmupState', () => {
        it('clears the warmup state', async () => {
            mockApi.get.mockResolvedValue({ types: ['dataset'] });

            await warmupSession();
            expect(isSessionWarmedUp()).toBe(true);

            resetWarmupState();

            expect(isSessionWarmedUp()).toBe(false);
        });

        it('forces a new request on next warmup call', async () => {
            const mockData1 = { types: ['dataset'] };
            const mockData2 = { types: ['software'] };
            mockApi.get.mockResolvedValueOnce(mockData1).mockResolvedValueOnce(mockData2);

            // First call
            await warmupSession();
            expect(mockApi.get).toHaveBeenCalledTimes(1);

            // Reset state
            resetWarmupState();

            // Next call should make a new request
            const result = await warmupSession();
            expect(mockApi.get).toHaveBeenCalledTimes(2);
            expect(result).toEqual({
                success: true,
                data: mockData2,
            });
        });
    });
});

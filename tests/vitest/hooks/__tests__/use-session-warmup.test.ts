import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSessionWarmup } from '@/hooks/use-session-warmup';
import { refreshCsrfToken } from '@/lib/api-client';

// Override the global mock from vitest.setup.ts to test the actual hook.
vi.unmock('@/hooks/use-session-warmup');
vi.mock('@/lib/api-client', () => ({ refreshCsrfToken: vi.fn() }));

describe('useSessionWarmup', () => {
    beforeEach(() => {
        vi.mocked(refreshCsrfToken).mockResolvedValue(true);
    });

    it('fetches a new CSRF token once, also when the page renders again', () => {
        const { rerender } = renderHook(() => useSessionWarmup());
        rerender();

        expect(refreshCsrfToken).toHaveBeenCalledOnce();
    });
});

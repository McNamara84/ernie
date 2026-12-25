import { router } from '@inertiajs/react';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { act, fireEvent, render, screen } from '@tests/vitest/utils/render';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api-client';
import AssistancePage from '@/pages/assistance';
import type { AssistantManifest } from '@/types/assistance';

vi.mock('@inertiajs/react', () => ({
    Head: () => null,
    Link: ({ children, href }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href}>{children}</a>,
    usePage: () => ({ props: {} }),
    router: { reload: vi.fn(), get: vi.fn() },
}));

vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('sonner', () => ({
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

const manifest = (id: string, name: string): AssistantManifest => ({
    id,
    name,
    description: '',
    icon: 'Link',
    version: '1.0.0',
    routePrefix: id,
    sortOrder: 10,
    statusLabels: { checking: `${name} starting...` },
    emptyState: { title: 'No suggestions', description: 'Nothing pending.' },
    cardComponent: null,
});
const manifests = [manifest('relations', 'Relations'), manifest('rors', 'RORs')];

const advance = (milliseconds: number) => act(() => vi.advanceTimersByTimeAsync(milliseconds));

async function checkAll(jobs: Record<string, string>) {
    mockApi.post.mockResolvedValueOnce(jobs);
    render(<AssistancePage sections={{}} manifests={manifests} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
    await advance(10);
}

describe('Assistance discovery jobs', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        mockApi.get.mockReset();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('follows each job on its own until it completes', async () => {
        mockApi.get.mockImplementation(async (url) =>
            String(url).includes('/rors/') ? { status: 'running', progress: 'Matching 2 of 5' } : { status: 'completed', newSuggestionsFound: 0 },
        );

        await checkAll({ relationsJobId: 'job-1', rorsJobId: 'job-2' });
        expect(screen.getByText('Relations starting...')).toBeInTheDocument();
        expect(mockApi.get).not.toHaveBeenCalled();

        await advance(3100);
        expect(mockApi.get).toHaveBeenCalledWith('/assistance/check/relations/job-1/status');
        expect(mockApi.get).toHaveBeenCalledWith('/assistance/check/rors/job-2/status');
        expect(screen.queryByText('Relations starting...')).not.toBeInTheDocument();
        expect(screen.getByText('Matching 2 of 5')).toBeInTheDocument();
        expect(toast.info).toHaveBeenCalledOnce();
        expect(router.reload).toHaveBeenCalledOnce();

        await advance(3100);
        expect(mockApi.get.mock.calls.filter(([url]) => url.includes('/relations/'))).toHaveLength(1);
        expect(mockApi.get.mock.calls.filter(([url]) => url.includes('/rors/'))).toHaveLength(2);
    });

    it('reports a failed job and a failed status request, then allows another check', async () => {
        mockApi.get.mockImplementation((url) =>
            String(url).includes('/rors/')
                ? Promise.reject(new Error('Network down'))
                : Promise.resolve({ status: 'failed', error: 'Source unavailable' }),
        );

        await checkAll({ relationsJobId: 'job-1', rorsJobId: 'job-2' });
        await advance(3100);

        expect(toast.error).toHaveBeenCalledWith('Relations failed: Source unavailable');
        expect(toast.error).toHaveBeenCalledWith('Failed to check RORs status.');
        expect(screen.getByRole('button', { name: 'Check all' })).toBeEnabled();

        await advance(9000);
        expect(mockApi.get).toHaveBeenCalledTimes(2);
        expect(router.reload).not.toHaveBeenCalled();
    });

    it('does not follow an assistant that is already running elsewhere', async () => {
        await checkAll({ relationsError: 'Relations are already being checked.' });
        await advance(9000);

        expect(toast.warning).toHaveBeenCalledWith('Relations are already being checked.');
        expect(mockApi.get).not.toHaveBeenCalled();
    });

    it.each([
        {
            reason: 'one assistant is already running',
            failure: new ApiError('Conflict', 409, { rorsError: 'Already in progress.' }),
            level: 'warning' as const,
            message: 'RORs: Already in progress.',
        },
        {
            reason: 'all assistants are already running',
            failure: new ApiError('Conflict', 409, { error: 'Everything is running.' }),
            level: 'warning' as const,
            message: 'Everything is running.',
        },
        {
            reason: 'the server names no reason for the conflict',
            failure: new ApiError('Conflict', 409, null),
            level: 'warning' as const,
            message: 'All discovery jobs are already running.',
        },
        { reason: 'the server fails', failure: new ApiError('Error', 500, null), level: 'error' as const, message: 'Failed to start discovery.' },
    ])('does not start a common check when $reason', async ({ failure, level, message }) => {
        mockApi.post.mockRejectedValueOnce(failure);
        render(<AssistancePage sections={{}} manifests={manifests} />);
        fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
        await advance(10);

        expect(toast[level]).toHaveBeenCalledExactlyOnceWith(message);
        expect(screen.getByRole('button', { name: 'Check all' })).toBeEnabled();
    });

    it.each([
        { failure: new ApiError('Conflict', 409, { error: 'In progress.' }), level: 'warning' as const, message: 'In progress.' },
        { failure: new ApiError('Conflict', 409, null), level: 'warning' as const, message: 'Already running.' },
        { failure: new TypeError('Failed to fetch'), level: 'error' as const, message: 'Failed to start Relations.' },
    ])('shows "$message" when a single check cannot start', async ({ failure, level, message }) => {
        mockApi.post.mockRejectedValueOnce(failure);
        const noSuggestions = { data: [], current_page: 1, last_page: 1, per_page: 10, total: 0, from: null, to: null, links: [] };
        render(<AssistancePage sections={{ relations: noSuggestions }} manifests={[manifests[0]]} />);
        fireEvent.click(screen.getByRole('button', { name: 'Check Relations' }));
        await advance(10);

        expect(mockApi.post).toHaveBeenCalledWith('/assistance/check/relations');
        expect(toast[level]).toHaveBeenCalledExactlyOnceWith(message);
        expect(screen.getByRole('button', { name: 'Check Relations' })).toBeEnabled();
    });
});

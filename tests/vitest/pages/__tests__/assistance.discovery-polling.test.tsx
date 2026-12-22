import { router } from '@inertiajs/react';
import { act, fireEvent, render, screen } from '@tests/vitest/utils/render';
import axios from 'axios';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

vi.mock('axios', () => ({ default: { get: vi.fn(), post: vi.fn(), isAxiosError: vi.fn(() => false) } }));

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
    vi.mocked(axios.post).mockResolvedValueOnce({ data: jobs });
    render(<AssistancePage sections={{}} manifests={manifests} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
    await advance(10);
}

function renderSections(shown: AssistantManifest[]) {
    const empty = { data: [], current_page: 1, last_page: 1, per_page: 25, total: 0, from: null, to: null, links: [] };
    render(<AssistancePage sections={Object.fromEntries(shown.map(({ id }) => [id, empty]))} manifests={shown} />);
}

describe('Assistance discovery jobs', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        vi.mocked(axios.get).mockReset();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('follows each job on its own until it completes', async () => {
        vi.mocked(axios.get).mockImplementation(async (url) => ({
            data: String(url).includes('/rors/')
                ? { status: 'running', progress: 'Matching 2 of 5' }
                : { status: 'completed', newSuggestionsFound: 0 },
        }));

        await checkAll({ relationsJobId: 'job-1', rorsJobId: 'job-2' });
        expect(screen.getByText('Relations starting...')).toBeInTheDocument();
        expect(axios.get).not.toHaveBeenCalled();

        await advance(3100);
        expect(axios.get).toHaveBeenCalledWith('/assistance/check/relations/job-1/status');
        expect(axios.get).toHaveBeenCalledWith('/assistance/check/rors/job-2/status');
        expect(screen.queryByText('Relations starting...')).not.toBeInTheDocument();
        expect(screen.getByText('Matching 2 of 5')).toBeInTheDocument();
        expect(toast.info).toHaveBeenCalledOnce();
        expect(router.reload).toHaveBeenCalledOnce();

        await advance(3100);
        expect(vi.mocked(axios.get).mock.calls.filter(([url]) => url.includes('/relations/'))).toHaveLength(1);
        expect(vi.mocked(axios.get).mock.calls.filter(([url]) => url.includes('/rors/'))).toHaveLength(2);
    });

    it('reports a failed job and a failed status request, then allows another check', async () => {
        vi.mocked(axios.get).mockImplementation((url) =>
            String(url).includes('/rors/')
                ? Promise.reject(new Error('Network down'))
                : Promise.resolve({ data: { status: 'failed', error: 'Source unavailable' } }),
        );

        await checkAll({ relationsJobId: 'job-1', rorsJobId: 'job-2' });
        await advance(3100);

        expect(toast.error).toHaveBeenCalledWith('Relations failed: Source unavailable');
        expect(toast.error).toHaveBeenCalledWith('Failed to check RORs status.');
        expect(screen.getByRole('button', { name: 'Check all' })).toBeEnabled();

        await advance(9000);
        expect(axios.get).toHaveBeenCalledTimes(2);
        expect(router.reload).not.toHaveBeenCalled();
    });

    it('announces new suggestions and shows progress without a message', async () => {
        vi.mocked(axios.get).mockImplementation(async (url) => ({
            data: String(url).includes('/rors/') ? { status: 'running' } : { status: 'completed', newSuggestionsFound: 3 },
        }));

        await checkAll({ relationsJobId: 'job-1', rorsJobId: 'job-2' });
        await advance(3100);

        expect(toast.success).toHaveBeenCalledExactlyOnceWith('Relations completed: 3 new suggestion(s) found.');
        expect(screen.queryByText('RORs starting...')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Checking\.\.\.$/ })).toBeDisabled();

        vi.mocked(axios.get).mockResolvedValue({ data: { status: 'failed' } });
        await advance(3100);
        expect(toast.error).toHaveBeenCalledExactlyOnceWith('RORs failed: Unknown error');
    });

    it('allows another attempt when the jobs cannot be started', async () => {
        vi.mocked(axios.post).mockRejectedValueOnce(new Error('Network down'));
        render(<AssistancePage sections={{}} manifests={[{ ...manifests[0], statusLabels: {} }]} />);
        fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
        expect(screen.getByText('Starting...')).toBeInTheDocument();
        await advance(9000);

        expect(toast.error).toHaveBeenCalledExactlyOnceWith('Failed to start discovery.');
        expect(screen.getByRole('button', { name: 'Check all' })).toBeEnabled();
        expect(axios.get).not.toHaveBeenCalled();
    });

    it('follows the job of a single assistant', async () => {
        vi.mocked(axios.post).mockResolvedValueOnce({ data: { jobId: 'job-3' } });
        vi.mocked(axios.get).mockResolvedValue({ data: { status: 'completed', newSuggestionsFound: 0 } });
        renderSections(manifests);

        fireEvent.click(screen.getByRole('button', { name: 'Check RORs' }));
        await advance(10);
        expect(axios.post).toHaveBeenCalledExactlyOnceWith('/assistance/check/rors');
        expect(screen.getByRole('button', { name: /Checking RORs\.\.\.$/ })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Check Relations' })).toBeEnabled();

        await advance(3100);
        expect(axios.get).toHaveBeenCalledExactlyOnceWith('/assistance/check/rors/job-3/status');
        expect(screen.getByRole('button', { name: 'Check RORs' })).toBeEnabled();
    });

    it('allows another attempt when a single assistant cannot be started', async () => {
        vi.mocked(axios.post).mockRejectedValueOnce(new Error('Network down'));
        renderSections([{ ...manifests[0], statusLabels: {} }]);

        fireEvent.click(screen.getByRole('button', { name: 'Check Relations' }));
        expect(screen.getByText('Starting...')).toBeInTheDocument();
        await advance(9000);

        expect(toast.error).toHaveBeenCalledExactlyOnceWith('Failed to start Relations.');
        expect(screen.getByRole('button', { name: 'Check Relations' })).toBeEnabled();
        expect(axios.get).not.toHaveBeenCalled();
    });

    it('does not follow an assistant that is already running elsewhere', async () => {
        await checkAll({ relationsError: 'Relations are already being checked.' });
        await advance(9000);

        expect(toast.warning).toHaveBeenCalledWith('Relations are already being checked.');
        expect(axios.get).not.toHaveBeenCalled();
    });
});

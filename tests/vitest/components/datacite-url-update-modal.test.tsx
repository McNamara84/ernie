import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { renderWithQueryClient } from '@tests/vitest/helpers/render-with-query-client';
import { act, render, screen, waitFor } from '@tests/vitest/utils/render';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DataCiteUrlUpdateModal, type DataCiteUrlUpdateRun } from '@/components/datacite-url-update-modal';
import { createQueryClient } from '@/lib/query-client';

const { mockGet, mockPost, mockToastSuccess } = vi.hoisted(() => ({
    mockGet: vi.fn(),
    mockPost: vi.fn(),
    mockToastSuccess: vi.fn(),
}));

vi.mock('axios', () => ({
    default: {
        get: mockGet,
        post: mockPost,
    },
    isAxiosError: (error: unknown) => !!error && typeof error === 'object' && 'isAxiosError' in error,
}));

vi.mock('sonner', () => ({
    toast: {
        success: mockToastSuccess,
        error: vi.fn(),
    },
}));

const baseRun: DataCiteUrlUpdateRun = {
    id: '0198f7d7-0000-7000-8000-000000000001',
    scope: 'resources',
    scope_label: 'Resources',
    status: 'running',
    test_mode: true,
    datacite_endpoint: 'https://api.test.datacite.org',
    target_base_url: 'https://dataservices.gfz.de',
    total: 12,
    processed: 1,
    updated: 1,
    already_current: 0,
    skipped: 0,
    failed: 0,
    pause_reason: null,
    last_error: null,
    started_at: '2026-08-23T17:00:00+02:00',
    paused_at: null,
    cancelled_at: null,
    completed_at: null,
    created_at: '2026-08-23T16:59:00+02:00',
    can_cancel: true,
    can_resume: false,
    can_retry_failed: false,
};

const preview = {
    scope: 'resources' as const,
    scope_label: 'Resources',
    total: 12,
    sample_count: 1,
    target_base_url: 'https://dataservices.gfz.de',
    test_mode: false,
    datacite_endpoint: 'https://api.datacite.org',
    can_start: true,
    blocking_message: null,
    items: [
        {
            resource_id: 42,
            identifier: '10.5880/example',
            before_url: 'https://ernie.rz-vm499.gfz.de/10.5880/example/landing',
            target_url: 'https://dataservices.gfz.de/10.5880/example/landing',
            datacite_state: 'findable',
            target_reachable: true,
            outcome: 'ready' as const,
            message: null,
        },
    ],
};

describe('DataCiteUrlUpdateModal', () => {
    beforeEach(() => {
        mockGet.mockReset();
        mockPost.mockReset();
        mockToastSuccess.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('loads and displays the first URL comparisons before requiring confirmation', async () => {
        mockGet.mockResolvedValueOnce({ data: preview });
        mockPost.mockResolvedValueOnce({ data: { run: baseRun } });
        const user = userEvent.setup();

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />);

        expect(await screen.findByText('10.5880/example')).toBeInTheDocument();
        expect(screen.getByText(preview.items[0].before_url)).toBeInTheDocument();
        expect(screen.getByText(preview.items[0].target_url)).toBeInTheDocument();
        expect(screen.getByText('DataCite Production')).toBeInTheDocument();
        expect(screen.getByText(/External landing pages are always excluded/)).toBeInTheDocument();
        expect(screen.getByTestId('datacite-url-update-confirm')).toHaveAttribute('data-slot', 'loading-button');
        expect(mockPost).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('datacite-url-update-confirm'));

        await waitFor(() => {
            expect(mockPost).toHaveBeenCalledWith(
                '/datacite/landing-page-url-updates',
                { scope: 'resources' },
                expect.objectContaining({ headers: expect.any(Object) }),
            );
        });
        expect(await screen.findByText('Updating DataCite')).toBeInTheDocument();
        expect(mockToastSuccess).toHaveBeenCalledWith('DataCite landing-page URL update started.');
    });

    it('disables confirmation when a preview safety check fails', async () => {
        mockGet.mockResolvedValueOnce({
            data: {
                ...preview,
                can_start: false,
                blocking_message: 'APP_URL must be a valid absolute HTTPS URL before DataCite URLs can be updated.',
            },
        });

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />);

        expect(await screen.findByText('Safety check failed')).toBeInTheDocument();
        expect(screen.getByText('APP_URL must be a valid absolute HTTPS URL before DataCite URLs can be updated.')).toBeInTheDocument();
        expect(screen.getByTestId('datacite-url-update-confirm')).toBeDisabled();
    });

    it('keeps preview retry hidden while an existing run is loading', async () => {
        let resolveRun: ((value: { data: { run: DataCiteUrlUpdateRun } }) => void) | undefined;
        mockGet.mockReturnValueOnce(
            new Promise<{ data: { run: DataCiteUrlUpdateRun } }>((resolve) => {
                resolveRun = resolve;
            }),
        );

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} initialRun={baseRun} />);

        expect(screen.getByText('Loading the existing DataCite URL update...')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Retry preview' })).not.toBeInTheDocument();
        expect(mockGet).toHaveBeenCalledWith(`/datacite/landing-page-url-updates/${baseRun.id}`);

        resolveRun?.({ data: { run: baseRun } });
        await waitFor(() => {
            expect(screen.queryByText('Loading the existing DataCite URL update...')).not.toBeInTheDocument();
        });
    });

    it('retries the existing run endpoint after its initial load fails', async () => {
        mockGet.mockRejectedValueOnce(new Error('run unavailable')).mockResolvedValueOnce({ data: { run: baseRun } });
        const user = userEvent.setup();

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} initialRun={baseRun} />);

        await user.click(await screen.findByRole('button', { name: 'Retry run status' }));

        await waitFor(() => {
            expect(mockGet).toHaveBeenCalledTimes(2);
        });
        expect(mockGet).toHaveBeenNthCalledWith(1, `/datacite/landing-page-url-updates/${baseRun.id}`);
        expect(mockGet).toHaveBeenNthCalledWith(2, `/datacite/landing-page-url-updates/${baseRun.id}`);
        expect(mockGet).not.toHaveBeenCalledWith('/datacite/landing-page-url-updates/preview', expect.anything());
    });

    it('retries the preview endpoint after an initial preview error', async () => {
        mockGet.mockRejectedValueOnce(new Error('preview unavailable')).mockResolvedValueOnce({ data: preview });
        const user = userEvent.setup();

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />);

        await user.click(await screen.findByRole('button', { name: 'Retry preview' }));

        expect(await screen.findByText('10.5880/example')).toBeInTheDocument();
        expect(mockGet).toHaveBeenNthCalledWith(1, '/datacite/landing-page-url-updates/preview', { params: { scope: 'resources' } });
        expect(mockGet).toHaveBeenNthCalledWith(2, '/datacite/landing-page-url-updates/preview', { params: { scope: 'resources' } });
    });

    it('restores a paused persistent run, lists issues, and resumes it', async () => {
        const pausedRun: DataCiteUrlUpdateRun = {
            ...baseRun,
            status: 'paused',
            processed: 2,
            skipped: 1,
            pause_reason: 'DataCite authentication or authorization failed.',
            paused_at: '2026-08-23T17:01:00+02:00',
            can_cancel: true,
            can_resume: true,
        };
        const resumedRun: DataCiteUrlUpdateRun = {
            ...pausedRun,
            status: 'queued',
            pause_reason: null,
            paused_at: null,
            can_resume: false,
        };
        mockGet
            .mockResolvedValueOnce({ data: { run: pausedRun } })
            .mockResolvedValueOnce({
                data: {
                    items: [
                        {
                            id: 7,
                            resource_id: 42,
                            identifier: '10.5880/problem',
                            status: 'skipped_remote_missing',
                            before_url: null,
                            target_url: 'https://dataservices.gfz.de/new',
                            error_message: 'The identifier was not found at DataCite.',
                        },
                    ],
                    pagination: { current_page: 1, last_page: 2, total: 2 },
                },
            })
            .mockResolvedValueOnce({
                data: {
                    items: [
                        {
                            id: 8,
                            resource_id: 43,
                            identifier: '10.5880/second-problem',
                            status: 'failed',
                            before_url: 'https://ernie.rz-vm499.gfz.de/old',
                            target_url: 'https://dataservices.gfz.de/newer',
                            error_message: 'DataCite remained unavailable.',
                        },
                    ],
                    pagination: { current_page: 2, last_page: 2, total: 2 },
                },
            });
        mockPost.mockResolvedValueOnce({ data: { run: resumedRun } });
        const user = userEvent.setup();

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} initialRun={pausedRun} />);

        expect(await screen.findByText('10.5880/problem')).toBeInTheDocument();
        expect(screen.getByText('10.5880/second-problem')).toBeInTheDocument();
        expect(screen.getByText('The identifier was not found at DataCite.')).toBeInTheDocument();
        expect(mockGet).toHaveBeenCalledWith(`/datacite/landing-page-url-updates/${pausedRun.id}/items`, {
            params: { issues: 1, page: 2 },
        });
        await user.click(screen.getByRole('button', { name: /Resume/ }));

        await waitFor(() => {
            expect(mockPost).toHaveBeenCalledWith(
                `/datacite/landing-page-url-updates/${pausedRun.id}/resume`,
                {},
                expect.objectContaining({ headers: expect.any(Object) }),
            );
        });
        expect(await screen.findByText('Queued')).toBeInTheDocument();
    });

    it('follows a running update until it ends and recovers from a failed poll', async () => {
        vi.useFakeTimers();
        const advance = (milliseconds: number) => act(() => vi.advanceTimersByTimeAsync(milliseconds));
        mockGet
            .mockResolvedValueOnce({ data: { run: baseRun } })
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce({ data: { run: { ...baseRun, processed: 6 } } })
            .mockResolvedValueOnce({ data: { run: { ...baseRun, status: 'completed', processed: 12, can_cancel: false } } })
            .mockResolvedValue({ data: { items: [], pagination: { current_page: 1, last_page: 1, total: 0 } } });

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} initialRun={baseRun} />);
        await advance(100);
        expect(screen.getByText('1 / 12')).toBeInTheDocument();

        await advance(3000);
        expect(screen.getByText('The DataCite URL update status could not be refreshed.')).toBeInTheDocument();
        expect(screen.getByText('1 / 12')).toBeInTheDocument();

        await advance(3000);
        expect(screen.queryByText('Unable to continue')).not.toBeInTheDocument();
        expect(screen.getByText('6 / 12')).toBeInTheDocument();

        await advance(3000);
        expect(screen.getByText('DataCite URL update completed')).toBeInTheDocument();
        await advance(9000);
        // Four status requests and one for the issues of the completed run.
        expect(mockGet).toHaveBeenCalledTimes(5);
    });

    it('does not ask for the run again right after starting it', async () => {
        mockGet.mockResolvedValueOnce({ data: preview });
        mockPost.mockResolvedValueOnce({ data: { run: baseRun } });
        const user = userEvent.setup();

        renderWithQueryClient(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />, { client: createQueryClient() });
        await user.click(await screen.findByTestId('datacite-url-update-confirm'));

        expect(await screen.findByText('Updating DataCite')).toBeInTheDocument();
        expect(screen.queryByText('Loading the existing DataCite URL update...')).not.toBeInTheDocument();
        expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('shows why an update could not be started and allows another attempt', async () => {
        mockGet.mockResolvedValueOnce({ data: preview });
        mockPost.mockRejectedValueOnce(
            Object.assign(new Error('Conflict'), { isAxiosError: true, response: { data: { message: 'Another update is already running.' } } }),
        );
        const user = userEvent.setup();

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />);
        await user.click(await screen.findByTestId('datacite-url-update-confirm'));

        expect(await screen.findByText('Another update is already running.')).toBeInTheDocument();
        expect(screen.getByTestId('datacite-url-update-confirm')).toBeEnabled();
        expect(mockToastSuccess).not.toHaveBeenCalled();
    });

    it('reports failed issues and forgets a failed action once the dialog closes', async () => {
        const pausedRun: DataCiteUrlUpdateRun = { ...baseRun, status: 'paused', can_resume: true };
        mockGet.mockImplementation((url: string) =>
            url.endsWith('/items') ? Promise.reject(new Error('offline')) : Promise.resolve({ data: { run: pausedRun } }),
        );
        mockPost.mockRejectedValueOnce(new Error('offline'));
        const user = userEvent.setup();
        const props = { scope: 'resources' as const, onOpenChange: vi.fn(), initialRun: pausedRun };

        const { rerender } = render(<DataCiteUrlUpdateModal {...props} open />);
        expect(await screen.findByText('The issues of the DataCite URL update could not be loaded.')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /Resume/ }));
        expect(await screen.findByText('The requested action could not be completed.')).toBeInTheDocument();

        rerender(<DataCiteUrlUpdateModal {...props} open={false} />);
        rerender(<DataCiteUrlUpdateModal {...props} open />);
        expect(await screen.findByText('Paused')).toBeInTheDocument();
        expect(screen.queryByText('The requested action could not be completed.')).not.toBeInTheDocument();
    });

    it('opens the run that the page learned about while the dialog was closed', async () => {
        mockGet.mockResolvedValue({ data: { run: baseRun } });
        const props = { scope: 'resources' as const, onOpenChange: vi.fn() };

        const { rerender } = render(<DataCiteUrlUpdateModal {...props} open={false} />);
        expect(mockGet).not.toHaveBeenCalled();
        rerender(<DataCiteUrlUpdateModal {...props} open={false} initialRun={baseRun} />);
        rerender(<DataCiteUrlUpdateModal {...props} open initialRun={baseRun} />);

        expect(await screen.findByText('Updating DataCite')).toBeInTheDocument();
        expect(mockGet).toHaveBeenCalledExactlyOnceWith(`/datacite/landing-page-url-updates/${baseRun.id}`);
    });

    it('never offers outdated comparisons while another run is prepared', async () => {
        const completedRun: DataCiteUrlUpdateRun = { ...baseRun, status: 'completed', processed: 12, can_cancel: false };
        const nextPreview = Promise.withResolvers<{ data: typeof preview }>();
        mockGet.mockResolvedValueOnce({ data: preview }).mockReturnValueOnce(nextPreview.promise);
        mockPost.mockResolvedValueOnce({ data: { run: completedRun } });
        const user = userEvent.setup();

        renderWithQueryClient(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />, { client: createQueryClient() });
        await user.click(await screen.findByTestId('datacite-url-update-confirm'));
        mockGet.mockReset().mockReturnValueOnce(nextPreview.promise);
        await user.click(await screen.findByRole('button', { name: 'Prepare another run' }));

        expect(screen.getByText(/Checking the first ten identifiers/)).toBeInTheDocument();
        expect(screen.queryByText('10.5880/example')).not.toBeInTheDocument();
        expect(screen.queryByTestId('datacite-url-update-confirm')).not.toBeInTheDocument();

        await act(async () => nextPreview.resolve({ data: { ...preview, items: [{ ...preview.items[0], identifier: '10.5880/fresh' }] } }));
        expect(await screen.findByText('10.5880/fresh')).toBeInTheDocument();
    });
});

installCsrfFixture();

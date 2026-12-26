import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { renderWithQueryClient } from '@tests/vitest/helpers/render-with-query-client';
import { act, render, screen, waitFor } from '@tests/vitest/utils/render';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DataCiteUrlUpdateModal, type DataCiteUrlUpdateRun } from '@/components/datacite-url-update-modal';
import { createQueryClient } from '@/lib/query-client';

const { mockToastSuccess } = vi.hoisted(() => ({
    mockToastSuccess: vi.fn(),
}));

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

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
        mockApi.get.mockReset();
        mockApi.post.mockReset();
        mockToastSuccess.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('loads and displays the first URL comparisons before requiring confirmation', async () => {
        mockApi.get.mockResolvedValueOnce(preview);
        mockApi.post.mockResolvedValueOnce({ run: baseRun });
        const user = userEvent.setup();

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />);

        expect(await screen.findByText('10.5880/example')).toBeInTheDocument();
        expect(screen.getByText(preview.items[0].before_url)).toBeInTheDocument();
        expect(screen.getByText(preview.items[0].target_url)).toBeInTheDocument();
        expect(screen.getByText('DataCite Production')).toBeInTheDocument();
        expect(screen.getByText(/External landing pages are always excluded/)).toBeInTheDocument();
        expect(screen.getByTestId('datacite-url-update-confirm')).toHaveAttribute('data-slot', 'loading-button');
        expect(mockApi.post).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('datacite-url-update-confirm'));

        await waitFor(() => {
            expect(mockApi.post).toHaveBeenCalledWith('/datacite/landing-page-url-updates', { scope: 'resources' });
        });
        expect(await screen.findByText('Updating DataCite')).toBeInTheDocument();
        expect(mockToastSuccess).toHaveBeenCalledWith('DataCite landing-page URL update started.');
    });

    it('disables confirmation when a preview safety check fails', async () => {
        mockApi.get.mockResolvedValueOnce({
            ...preview,
            can_start: false,
            blocking_message: 'APP_URL must be a valid absolute HTTPS URL before DataCite URLs can be updated.',
        });

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />);

        expect(await screen.findByText('Safety check failed')).toBeInTheDocument();
        expect(screen.getByText('APP_URL must be a valid absolute HTTPS URL before DataCite URLs can be updated.')).toBeInTheDocument();
        expect(screen.getByTestId('datacite-url-update-confirm')).toBeDisabled();
    });

    it('keeps preview retry hidden while an existing run is loading', async () => {
        let resolveRun: ((value: { run: DataCiteUrlUpdateRun }) => void) | undefined;
        mockApi.get.mockReturnValueOnce(
            new Promise<{ run: DataCiteUrlUpdateRun }>((resolve) => {
                resolveRun = resolve;
            }),
        );

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} initialRun={baseRun} />);

        expect(screen.getByText('Loading the existing DataCite URL update...')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Retry preview' })).not.toBeInTheDocument();
        expect(mockApi.get).toHaveBeenCalledWith(`/datacite/landing-page-url-updates/${baseRun.id}`);

        resolveRun?.({ run: baseRun });
        await waitFor(() => {
            expect(screen.queryByText('Loading the existing DataCite URL update...')).not.toBeInTheDocument();
        });
    });

    it('retries the existing run endpoint after its initial load fails', async () => {
        mockApi.get.mockRejectedValueOnce(new Error('run unavailable')).mockResolvedValueOnce({ run: baseRun });
        const user = userEvent.setup();

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} initialRun={baseRun} />);

        await user.click(await screen.findByRole('button', { name: 'Retry run status' }));

        await waitFor(() => {
            expect(mockApi.get).toHaveBeenCalledTimes(2);
        });
        expect(mockApi.get).toHaveBeenNthCalledWith(1, `/datacite/landing-page-url-updates/${baseRun.id}`);
        expect(mockApi.get).toHaveBeenNthCalledWith(2, `/datacite/landing-page-url-updates/${baseRun.id}`);
        expect(mockApi.get).not.toHaveBeenCalledWith('/datacite/landing-page-url-updates/preview', expect.anything());
    });

    it('retries the preview endpoint after an initial preview error', async () => {
        mockApi.get.mockRejectedValueOnce(new Error('preview unavailable')).mockResolvedValueOnce(preview);
        const user = userEvent.setup();

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />);

        await user.click(await screen.findByRole('button', { name: 'Retry preview' }));

        expect(await screen.findByText('10.5880/example')).toBeInTheDocument();
        expect(mockApi.get).toHaveBeenNthCalledWith(1, '/datacite/landing-page-url-updates/preview', { params: { scope: 'resources' } });
        expect(mockApi.get).toHaveBeenNthCalledWith(2, '/datacite/landing-page-url-updates/preview', { params: { scope: 'resources' } });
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
        mockApi.get
            .mockResolvedValueOnce({ run: pausedRun })
            .mockResolvedValueOnce({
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
            })
            .mockResolvedValueOnce({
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
            });
        mockApi.post.mockResolvedValueOnce({ run: resumedRun });
        const user = userEvent.setup();

        render(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} initialRun={pausedRun} />);

        expect(await screen.findByText('10.5880/problem')).toBeInTheDocument();
        expect(screen.getByText('10.5880/second-problem')).toBeInTheDocument();
        expect(screen.getByText('The identifier was not found at DataCite.')).toBeInTheDocument();
        expect(mockApi.get).toHaveBeenCalledWith(`/datacite/landing-page-url-updates/${pausedRun.id}/items`, {
            params: { issues: 1, page: 2 },
        });
        await user.click(screen.getByRole('button', { name: /Resume/ }));

        await waitFor(() => {
            expect(mockApi.post).toHaveBeenCalledWith(`/datacite/landing-page-url-updates/${pausedRun.id}/resume`);
        });
        expect(await screen.findByText('Queued')).toBeInTheDocument();
    });

    it('follows a running update until it ends and recovers from a failed poll', async () => {
        vi.useFakeTimers();
        const advance = (milliseconds: number) => act(() => vi.advanceTimersByTimeAsync(milliseconds));
        mockApi.get
            .mockResolvedValueOnce({ run: baseRun })
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce({ run: { ...baseRun, processed: 6 } })
            .mockResolvedValueOnce({ run: { ...baseRun, status: 'completed', processed: 12, can_cancel: false } })
            .mockResolvedValue({ items: [], pagination: { current_page: 1, last_page: 1, total: 0 } });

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
        expect(mockApi.get).toHaveBeenCalledTimes(5);
    });

    it('does not ask for the run again right after starting it', async () => {
        mockApi.get.mockResolvedValueOnce(preview);
        mockApi.post.mockResolvedValueOnce({ run: baseRun });
        const user = userEvent.setup();

        renderWithQueryClient(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />, { client: createQueryClient() });
        await user.click(await screen.findByTestId('datacite-url-update-confirm'));

        expect(await screen.findByText('Updating DataCite')).toBeInTheDocument();
        expect(screen.queryByText('Loading the existing DataCite URL update...')).not.toBeInTheDocument();
        expect(mockApi.get).toHaveBeenCalledTimes(1);
    });

    it('never offers outdated comparisons while another run is prepared', async () => {
        const completedRun: DataCiteUrlUpdateRun = { ...baseRun, status: 'completed', processed: 12, can_cancel: false };
        const nextPreview = Promise.withResolvers<typeof preview>();
        mockApi.get.mockResolvedValueOnce(preview).mockReturnValueOnce(nextPreview.promise);
        mockApi.post.mockResolvedValueOnce({ run: completedRun });
        const user = userEvent.setup();

        renderWithQueryClient(<DataCiteUrlUpdateModal scope="resources" open onOpenChange={vi.fn()} />, { client: createQueryClient() });
        await user.click(await screen.findByTestId('datacite-url-update-confirm'));
        mockApi.get.mockReset().mockReturnValueOnce(nextPreview.promise);
        await user.click(await screen.findByRole('button', { name: 'Prepare another run' }));

        expect(screen.getByText(/Checking the first ten identifiers/)).toBeInTheDocument();
        expect(screen.queryByText('10.5880/example')).not.toBeInTheDocument();
        expect(screen.queryByTestId('datacite-url-update-confirm')).not.toBeInTheDocument();

        await act(async () => nextPreview.resolve({ ...preview, items: [{ ...preview.items[0], identifier: '10.5880/fresh' }] }));
        expect(await screen.findByText('10.5880/fresh')).toBeInTheDocument();
    });
});

installCsrfFixture();

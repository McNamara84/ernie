import userEvent from '@testing-library/user-event';
import { act, render, screen, waitFor, within } from '@tests/vitest/utils/render';
import axios, { AxiosError, type AxiosResponse } from 'axios';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BackgroundJobsPanel, { type BackgroundJob, type BackgroundJobsResponse } from '@/pages/Logs/components/background-jobs-panel';

vi.mock('axios', async (importOriginal) => ({
    ...(await importOriginal<typeof import('axios')>()),
    default: { get: vi.fn(), post: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@inertiajs/react', () => ({
    Link: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
        <a href={href} {...props}>
            {children}
        </a>
    ),
}));

let nextId = 1;

function job(overrides: Partial<BackgroundJob> = {}): BackgroundJob {
    return {
        id: nextId++,
        kind: 'queue',
        label: 'Database dump',
        subject: null,
        status: 'completed',
        attempts: 1,
        max_tries: 1,
        processed: null,
        total: null,
        failed_items: null,
        message: null,
        error: null,
        queued_at: '2026-12-24T09:00:00+00:00',
        started_at: '2026-12-24T09:00:05+00:00',
        finished_at: '2026-12-24T09:02:05+00:00',
        duration_seconds: 120,
        initiated_by: null,
        url: null,
        cancel_effect: null,
        retry_effect: null,
        action_hint: null,
        ...overrides,
    };
}

function response(overrides: Partial<BackgroundJobsResponse> = {}): BackgroundJobsResponse {
    return {
        enabled: true,
        retention_days: 30,
        active: { total: 0, jobs: [] },
        waiting: [],
        finished: { data: [], current_page: 1, last_page: 1, total: 0 },
        types: [],
        ...overrides,
    };
}

const active = (...jobs: BackgroundJob[]) => ({ total: jobs.length, jobs });
const finished = (...jobs: BackgroundJob[]) => ({ data: jobs, current_page: 1, last_page: 1, total: jobs.length });
const answer = (data: BackgroundJobsResponse) => vi.mocked(axios.get).mockResolvedValue({ data });
const lastParams = () => vi.mocked(axios.get).mock.lastCall?.[1]?.params as Record<string, unknown>;

describe('BackgroundJobsPanel', () => {
    beforeEach(() => {
        vi.mocked(axios.get).mockReset();
        vi.mocked(axios.post).mockReset();
        vi.mocked(toast.success).mockReset();
        vi.mocked(toast.error).mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows a loading state and then empty lists', async () => {
        answer(response());
        render(<BackgroundJobsPanel />);

        expect(screen.getByRole('status', { name: 'Loading background jobs' })).toBeInTheDocument();
        expect(await screen.findByText('No background jobs are running')).toBeInTheDocument();
        expect(screen.getByText('No finished jobs yet')).toBeInTheDocument();
        expect(screen.getByText('0 entries · kept for 30 days')).toBeInTheDocument();
        expect(axios.get).toHaveBeenCalledWith('/logs/background-jobs', expect.objectContaining({ params: { page: 1 } }));
    });

    it('shows progress, failures and the initiator of a run', async () => {
        answer(
            response({
                active: active(
                    job({
                        kind: 'run',
                        label: 'IGSN registration',
                        status: 'running',
                        processed: 840,
                        total: 2000,
                        failed_items: 3,
                        duration_seconds: 3725,
                        initiated_by: 'Jane Doe',
                        url: '/igsns',
                        finished_at: null,
                    }),
                ),
            }),
        );
        render(<BackgroundJobsPanel />);

        const list = await screen.findByRole('list', { name: 'Running and waiting jobs' });
        expect(within(list).getByRole('link', { name: 'IGSN registration' })).toHaveAttribute('href', '/igsns');
        expect(within(list).getByText('Running')).toBeInTheDocument();
        expect(within(list).getByText('840 of 2,000 · 3 failed · Running for 1 h 2 min · Started by Jane Doe')).toBeInTheDocument();
        expect(within(list).getByRole('progressbar', { name: 'IGSN registration progress' })).toHaveAttribute('aria-valuenow', '42');
    });

    it('shows the message instead of a progress bar when the total is unknown', async () => {
        answer(
            response({
                active: active(
                    job({ label: 'ORCID discovery', status: 'running', message: 'Checking person 12', duration_seconds: 8, finished_at: null }),
                    job({
                        label: 'ELMO cache refresh',
                        status: 'queued',
                        attempts: 2,
                        max_tries: 3,
                        error: 'ELMO did not answer.',
                        duration_seconds: null,
                        finished_at: null,
                    }),
                ),
            }),
        );
        render(<BackgroundJobsPanel />);

        expect(await screen.findByText('Checking person 12')).toBeInTheDocument();
        expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
        expect(screen.getByText('Waiting')).toBeInTheDocument();
        expect(screen.getByText('ELMO did not answer.')).toBeInTheDocument();
        expect(screen.getByText(/^Attempt 2 of 3 · Queued /)).toBeInTheDocument();
    });

    it('does not call a paused run running', async () => {
        answer(
            response({
                active: active(
                    job({
                        kind: 'run',
                        label: 'Assessment',
                        status: 'paused',
                        message: 'F-UJI is unavailable',
                        duration_seconds: 7200,
                        finished_at: null,
                    }),
                ),
            }),
        );
        render(<BackgroundJobsPanel />);

        expect(await screen.findByText('Paused')).toBeInTheDocument();
        expect(screen.getByText('F-UJI is unavailable')).toBeInTheDocument();
        expect(screen.getByText('Started 2 h ago')).toBeInTheDocument();
    });

    it('lists the waiting steps by queue and the active jobs beyond the limit', async () => {
        answer(
            response({
                active: { total: 1052, jobs: [job({ status: 'running', finished_at: null })] },
                waiting: [
                    { queue: 'assessments', count: 1204, oldest_seconds: 90 },
                    { queue: 'default', count: 1, oldest_seconds: 12 },
                ],
            }),
        );
        render(<BackgroundJobsPanel />);

        expect(
            await screen.findByText('Waiting steps by queue: assessments 1,204 (oldest: 1 min 30 s) · default 1 (oldest: 12 s)'),
        ).toBeInTheDocument();
        expect(screen.getByText('1,051 more active jobs are not listed.')).toBeInTheDocument();
    });

    it('describes finished jobs in a table', async () => {
        answer(
            response({
                finished: finished(
                    job({ label: 'Thesaurus update', subject: 'GEMET', status: 'failed', error: 'The command failed.', initiated_by: 'Jane Doe' }),
                    job({ kind: 'aggregate', label: 'IGSN publication check', processed: 134, duration_seconds: null }),
                    job({ label: 'Related work discovery', status: 'interrupted', duration_seconds: 90_000 }),
                    job({ label: 'E-mail', subject: 'Welcome New User', status: 'cancelled', started_at: null, duration_seconds: null }),
                ),
            }),
        );
        render(<BackgroundJobsPanel />);

        const [, failed, combined, interrupted, cancelled] = within(
            await screen.findByRole('table', { name: 'Recently finished jobs' }),
        ).getAllByRole('row');
        expect(failed.textContent).toMatch(/^FailedThesaurus update · GEMETThe command failed\..*2 minJane Doe$/);
        expect(combined.textContent).toMatch(/^CompletedIGSN publication check134 jobs within one hour.*—System$/);
        expect(interrupted.textContent).toMatch(/^InterruptedRelated work discovery.*1 d 1 hSystem$/);
        expect(cancelled.textContent).toMatch(/^CancelledE-mail · Welcome New User.*—System$/);
    });

    it('names the schedule as the initiator of a scheduled task', async () => {
        answer(
            response({
                active: active(job({ kind: 'task', label: 'WFO plant list update', status: 'running', duration_seconds: 5, finished_at: null })),
                finished: finished(job({ kind: 'task', label: 'COUNTER usage aggregation', duration_seconds: 4 })),
            }),
        );
        render(<BackgroundJobsPanel />);

        expect(await screen.findByText('Running for 5 s · Started by Schedule')).toBeInTheDocument();
        const [, row] = within(screen.getByRole('table', { name: 'Recently finished jobs' })).getAllByRole('row');
        expect(row.textContent).toMatch(/^CompletedCOUNTER usage aggregation.*4 sSchedule$/);
    });

    it('words single jobs, unlimited attempts and whole days correctly', async () => {
        answer(
            response({
                finished: finished(
                    job({ kind: 'aggregate', label: 'IGSN publication check', processed: 1, duration_seconds: null }),
                    job({ kind: 'aggregate', label: 'Resource list refresh', processed: null, duration_seconds: null }),
                    job({ label: 'ELMO cache refresh', attempts: 2, max_tries: null, duration_seconds: 172_800 }),
                ),
            }),
        );
        render(<BackgroundJobsPanel />);

        const [, single, empty, repeated] = within(await screen.findByRole('table', { name: 'Recently finished jobs' })).getAllByRole('row');
        expect(within(single).getByText('1 job within one hour')).toBeInTheDocument();
        expect(within(empty).getByText('0 jobs within one hour')).toBeInTheDocument();
        expect(within(repeated).getByText('Attempt 2')).toBeInTheDocument();
        expect(within(repeated).getByText('2 d')).toBeInTheDocument();
    });

    it('filters by status and job type and starts again on the first page', async () => {
        const user = userEvent.setup();
        answer(
            response({
                finished: { data: [job()], current_page: 1, last_page: 3, total: 60 },
                types: [
                    { value: 'database_dump', label: 'Database dump' },
                    { value: 'mail', label: 'E-mail' },
                ],
            }),
        );
        render(<BackgroundJobsPanel />);

        await screen.findByText('Page 1 of 3');
        expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
        answer(response({ finished: { data: [job()], current_page: 2, last_page: 3, total: 60 }, types: [{ value: 'mail', label: 'E-mail' }] }));
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await screen.findByText('Page 2 of 3');
        expect(lastParams()).toEqual({ page: 2 });
        await user.click(screen.getByRole('button', { name: 'Previous' }));
        await waitFor(() => expect(lastParams()).toEqual({ page: 1 }));

        answer(response({ types: [{ value: 'mail', label: 'E-mail' }] }));
        await user.click(screen.getByRole('combobox', { name: 'Filter by status' }));
        await user.click(await screen.findByRole('option', { name: 'Failed' }));
        await waitFor(() => expect(lastParams()).toEqual({ status: 'failed', page: 1 }));
        expect(await screen.findByText('No matching jobs')).toBeInTheDocument();

        await user.click(screen.getByRole('combobox', { name: 'Filter by job type' }));
        await user.click(await screen.findByRole('option', { name: 'E-mail' }));
        await waitFor(() => expect(lastParams()).toEqual({ status: 'failed', type: 'mail', page: 1 }));
    });

    it('keeps the paging buttons usable while the next page loads', async () => {
        const user = userEvent.setup();
        answer(response({ finished: { data: [job()], current_page: 1, last_page: 3, total: 60 } }));
        render(<BackgroundJobsPanel />);
        await screen.findByText('Page 1 of 3');

        vi.mocked(axios.get).mockReturnValue(new Promise(() => {}));
        await user.click(screen.getByRole('button', { name: 'Next' }));

        await waitFor(() => expect(lastParams()).toEqual({ page: 2 }));
        // A disabled button would lose the keyboard focus.
        expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    });

    it('offers another attempt when the jobs cannot be loaded', async () => {
        const user = userEvent.setup();
        vi.mocked(axios.get).mockRejectedValue(new Error('offline'));
        render(<BackgroundJobsPanel />);

        expect(await screen.findByRole('alert')).toHaveTextContent('Background jobs could not be loaded.');
        answer(response());
        await user.click(screen.getByRole('button', { name: 'Try again' }));

        expect(await screen.findByText('No background jobs are running')).toBeInTheDocument();
    });

    it('keeps the last list when an update fails', async () => {
        const user = userEvent.setup();
        answer(response({ finished: finished(job()) }));
        render(<BackgroundJobsPanel />);
        await screen.findByRole('table');

        vi.mocked(axios.get).mockRejectedValue(new Error('offline'));
        await user.click(screen.getByRole('button', { name: 'Refresh' }));

        expect(await screen.findByText(/could not be updated and may be out of date/)).toBeInTheDocument();
        expect(screen.getByText('Database dump')).toBeInTheDocument();
    });

    it('explains that recording is switched off', async () => {
        answer(response({ enabled: false }));
        render(<BackgroundJobsPanel />);

        expect(await screen.findByText(/Recording is switched off in this environment/)).toBeInTheDocument();
    });

    it('updates often while jobs are active, rarely otherwise, and announces the result', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const onActiveCountChange = vi.fn();
        const dump = job({ status: 'running', finished_at: null });
        answer(response({ active: active(dump) }));
        render(<BackgroundJobsPanel onActiveCountChange={onActiveCountChange} />);
        await screen.findByText('Running');
        expect(onActiveCountChange).toHaveBeenLastCalledWith(1);
        expect(axios.get).toHaveBeenCalledTimes(1);

        answer(response({ finished: finished({ ...dump, status: 'completed' }) }));
        await act(() => vi.advanceTimersByTimeAsync(5_100));
        expect(axios.get).toHaveBeenCalledTimes(2);
        expect(await screen.findByText('Database dump: Completed.')).toHaveAttribute('aria-live', 'polite');
        expect(onActiveCountChange).toHaveBeenLastCalledWith(0);

        await act(() => vi.advanceTimersByTimeAsync(20_000));
        expect(axios.get).toHaveBeenCalledTimes(2);
        await act(() => vi.advanceTimersByTimeAsync(10_500));
        expect(axios.get).toHaveBeenCalledTimes(3);
    });

    it('summarizes many changes in one announcement', async () => {
        const user = userEvent.setup();
        const jobs = [1, 2, 3, 4].map(() => job({ status: 'running', finished_at: null }));
        answer(response({ active: active(...jobs) }));
        render(<BackgroundJobsPanel />);
        await screen.findAllByText('Running');

        answer(response({ finished: finished(...jobs.map((entry) => ({ ...entry, status: 'failed' as const }))) }));
        await user.click(screen.getByRole('button', { name: 'Refresh' }));

        expect(await screen.findByText('4 background jobs changed their status.')).toBeInTheDocument();
    });

    describe('cancelling and retrying', () => {
        const discovery = job({
            label: 'ORCID discovery',
            status: 'running',
            finished_at: null,
            cancel_effect: 'The discovery stops at the next safe point.',
        });
        const update = job({
            label: 'Thesaurus update',
            subject: 'GEMET',
            status: 'failed',
            retry_effect: 'A new update is started.',
        });

        const failWith = (status: number, message: string) =>
            vi
                .mocked(axios.post)
                .mockRejectedValue(new AxiosError('failed', undefined, undefined, undefined, { status, data: { message } } as AxiosResponse));

        it('offers only the actions that the server allows and explains missing ones', async () => {
            answer(
                response({
                    active: active(
                        discovery,
                        job({ status: 'running', finished_at: null, action_hint: 'This job can only be cancelled before it starts.' }),
                    ),
                    finished: finished(
                        update,
                        job({ label: 'E-mail', status: 'failed', action_hint: 'The message may already have been delivered.' }),
                        job(),
                    ),
                }),
            );
            render(<BackgroundJobsPanel />);

            expect(await screen.findByRole('button', { name: 'Cancel ORCID discovery' })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Retry Thesaurus update (GEMET)' })).toBeInTheDocument();
            expect(screen.getAllByRole('button', { name: /^(Cancel|Retry) / })).toHaveLength(2);
            expect(screen.getByText('This job can only be cancelled before it starts.')).toBeInTheDocument();
            expect(screen.getByText('The message may already have been delivered.')).toBeInTheDocument();
        });

        it('explains the effect, cancels the job and keeps the focus on the page', async () => {
            const user = userEvent.setup();
            answer(response({ active: active(discovery) }));
            vi.mocked(axios.post).mockResolvedValue({ data: { message: 'The job stops at the next safe point.' } });
            render(<BackgroundJobsPanel />);
            await user.click(await screen.findByRole('button', { name: 'Cancel ORCID discovery' }));

            const dialog = await screen.findByRole('alertdialog', { name: 'Cancel ORCID discovery?' });
            expect(dialog).toHaveAccessibleDescription('The discovery stops at the next safe point.');
            expect(axios.post).not.toHaveBeenCalled();

            answer(response({ active: active({ ...discovery, status: 'cancel_requested', cancel_effect: null }) }));
            await user.click(within(dialog).getByRole('button', { name: 'Cancel job' }));

            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            expect(axios.post).toHaveBeenCalledExactlyOnceWith(`/logs/background-jobs/${discovery.id}/cancel`);
            expect(toast.success).toHaveBeenCalledWith('The job stops at the next safe point.');
            expect(screen.getByText('Cancelling')).toBeInTheDocument();
            // The button that opened the dialog is gone.
            expect(screen.getByRole('button', { name: 'Refresh' })).toHaveFocus();
        });

        it('retries a failed job', async () => {
            const user = userEvent.setup();
            answer(response({ finished: finished(update) }));
            vi.mocked(axios.post).mockResolvedValue({ data: { message: 'Thesaurus update was started again.' } });
            render(<BackgroundJobsPanel />);
            await user.click(await screen.findByRole('button', { name: 'Retry Thesaurus update (GEMET)' }));
            await user.click(await screen.findByRole('button', { name: 'Retry job' }));

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Thesaurus update was started again.'));
            expect(axios.post).toHaveBeenCalledExactlyOnceWith(`/logs/background-jobs/${update.id}/retry`);
        });

        it.each([['Keep job'], ['Escape']])('does nothing when the dialog is closed with %s', async (way) => {
            const user = userEvent.setup();
            answer(response({ active: active(discovery) }));
            render(<BackgroundJobsPanel />);
            const trigger = await screen.findByRole('button', { name: 'Cancel ORCID discovery' });
            await user.click(trigger);
            await screen.findByRole('alertdialog');

            await (way === 'Escape' ? user.keyboard('{Escape}') : user.click(screen.getByRole('button', { name: way })));

            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            expect(axios.post).not.toHaveBeenCalled();
            expect(trigger).toHaveFocus();
        });

        it('sends one request and stays open until the answer arrives', async () => {
            const user = userEvent.setup();
            answer(response({ active: active(discovery) }));
            let finish: (value: unknown) => void = () => {};
            vi.mocked(axios.post).mockReturnValue(new Promise((resolve) => (finish = resolve)));
            render(<BackgroundJobsPanel />);
            await user.click(await screen.findByRole('button', { name: 'Cancel ORCID discovery' }));
            const confirm = await screen.findByRole('button', { name: 'Cancel job' });
            await user.dblClick(confirm);

            expect(axios.post).toHaveBeenCalledOnce();
            expect(confirm).toHaveAttribute('aria-disabled', 'true');
            expect(confirm).toHaveFocus();
            await user.keyboard('{Escape}');
            expect(screen.getByRole('alertdialog')).toBeInTheDocument();

            await act(async () => finish({ data: { message: 'Done.' } }));
            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
        });

        it.each([
            [409, 'The job has just started or ended.', 'The job has just started or ended.'],
            [422, 'Another run is already active.', 'Another run is already active.'],
            [503, 'F-UJI is offline.', 'F-UJI is offline.'],
            [500, 'Server Error', 'The job could not be cancelled. Please try again.'],
            [409, '', 'The job could not be cancelled. Please try again.'],
        ])('answers status %i with message "%s" by reporting "%s" and loading the current state', async (status, message, expected) => {
            const user = userEvent.setup();
            answer(response({ active: active(discovery) }));
            failWith(status, message);
            render(<BackgroundJobsPanel />);
            await user.click(await screen.findByRole('button', { name: 'Cancel ORCID discovery' }));
            answer(response());
            await user.click(await screen.findByRole('button', { name: 'Cancel job' }));

            await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expected));
            expect(toast.success).not.toHaveBeenCalled();
            expect(await screen.findByText('No background jobs are running')).toBeInTheDocument();
        });

        it('reports a lost connection', async () => {
            const user = userEvent.setup();
            answer(response({ finished: finished(update) }));
            vi.mocked(axios.post).mockRejectedValue(new AxiosError('Network Error'));
            render(<BackgroundJobsPanel />);
            await user.click(await screen.findByRole('button', { name: 'Retry Thesaurus update (GEMET)' }));
            await user.click(await screen.findByRole('button', { name: 'Retry job' }));

            await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The job could not be retried. Please try again.'));
        });
    });
});

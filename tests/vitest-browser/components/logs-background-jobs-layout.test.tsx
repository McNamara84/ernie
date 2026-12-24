import { vi } from 'vitest';

import type { BackgroundJob, BackgroundJobsResponse } from '@/pages/Logs/components/background-jobs-panel';
import Index from '@/pages/Logs/Index';

import { expect, page, render, test } from '../helpers/test';

const axiosGetMock = vi.hoisted(() => vi.fn());

vi.mock('axios', () => ({ default: { get: axiosGetMock, post: vi.fn() }, isAxiosError: () => false }));
vi.mock('@inertiajs/react', () => ({
    Head: () => null,
    Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => (
        <a href={href} className={className}>
            {children}
        </a>
    ),
    router: { get: vi.fn(), delete: vi.fn(), reload: vi.fn() },
}));
vi.mock('@/layouts/app-layout', () => ({ default: ({ children }: { children?: React.ReactNode }) => <main>{children}</main> }));

const base: BackgroundJob = {
    id: 1,
    kind: 'run',
    label: 'IGSN registration',
    subject: null,
    status: 'running',
    attempts: 1,
    max_tries: null,
    processed: 840,
    total: 2000,
    failed_items: 3,
    message: 'Checking https://example.org/api/v2/resources/with/a/very/long/address/that/has/no/natural/break/anywhere/in/it',
    error: null,
    queued_at: '2026-12-24T08:00:00+00:00',
    started_at: '2026-12-24T08:00:05+00:00',
    finished_at: null,
    duration_seconds: 3725,
    initiated_by: 'Maximiliane Musterfrau-Beispielhausen',
    url: '/igsns',
    cancel_effect: 'The run stops after the current step. IGSNs that were already registered at DataCite stay registered.',
    retry_effect: null,
    action_hint: null,
};

const response: BackgroundJobsResponse = {
    enabled: true,
    retention_days: 30,
    active: {
        total: 3,
        jobs: [
            base,
            {
                ...base,
                id: 2,
                kind: 'queue',
                label: 'ORCID discovery',
                processed: null,
                total: null,
                failed_items: null,
                message: 'Checking person 12 of 310',
            },
            {
                ...base,
                id: 3,
                kind: 'queue',
                label: 'ELMO cache refresh',
                status: 'queued',
                processed: null,
                total: null,
                failed_items: null,
                message: null,
                attempts: 2,
                max_tries: 3,
                duration_seconds: null,
                cancel_effect: null,
                action_hint: 'This job can only be cancelled before it starts.',
                error: 'cURL_error_28_Operation_timed_out_after_30001_milliseconds_with_0_bytes_received',
                url: null,
            },
        ],
    },
    waiting: [
        { queue: 'assessments', count: 1204, oldest_seconds: 90 },
        { queue: 'default', count: 1, oldest_seconds: 12 },
    ],
    finished: {
        data: [
            {
                ...base,
                id: 4,
                kind: 'queue',
                label: 'Database dump',
                status: 'completed',
                cancel_effect: null,
                processed: null,
                total: null,
                failed_items: null,
                message: null,
                finished_at: '2026-12-24T07:14:00+00:00',
                duration_seconds: 120,
                url: '/database',
            },
            {
                ...base,
                id: 5,
                kind: 'queue',
                label: 'Thesaurus update',
                subject: 'GEMET',
                status: 'failed',
                cancel_effect: null,
                retry_effect: 'A new update is started.',
                processed: null,
                total: null,
                failed_items: null,
                message: null,
                error: 'The update command failed with exit code 1.',
                finished_at: '2026-12-24T06:58:00+00:00',
                duration_seconds: 12,
                initiated_by: null,
            },
            {
                ...base,
                id: 6,
                kind: 'aggregate',
                label: 'IGSN publication check',
                status: 'completed',
                processed: 134,
                total: null,
                failed_items: null,
                message: null,
                finished_at: '2026-12-24T06:15:00+00:00',
                duration_seconds: null,
                initiated_by: null,
                url: null,
            },
            {
                ...base,
                id: 7,
                kind: 'queue',
                label: 'Related work discovery',
                status: 'interrupted',
                processed: null,
                total: null,
                failed_items: null,
                message: null,
                finished_at: '2026-12-24T05:15:00+00:00',
                duration_seconds: 5400,
                initiated_by: null,
            },
            {
                ...base,
                id: 8,
                kind: 'queue',
                label: 'E-mail',
                subject: 'Welcome New User',
                status: 'cancelled',
                processed: null,
                total: null,
                failed_items: null,
                message: null,
                finished_at: '2026-12-23T05:15:00+00:00',
                duration_seconds: null,
                initiated_by: null,
                url: null,
            },
        ],
        current_page: 1,
        last_page: 3,
        total: 60,
    },
    types: [{ value: 'database_dump', label: 'Database dump' }],
};

test.each([320, 1280])('keeps tabs, job progress and controls inside a %i px wide window', async (width) => {
    axiosGetMock.mockResolvedValue({ data: response });
    await page.viewport(width, 900);
    await render(
        <Index
            tab="jobs"
            active_background_jobs={3}
            logs={null}
            pagination={null}
            filters={{ level: null, search: null, per_page: 50 }}
            available_levels={[]}
            can_delete={false}
            can_delete_all_resources={false}
        />,
    );
    await expect.element(page.getByRole('progressbar', { name: 'IGSN registration progress' })).toBeVisible();
    await expect.element(page.getByRole('tab', { name: 'Background jobs 3 active' })).toBeVisible();

    // Only the table of finished jobs may scroll sideways, inside its own frame. The bar of a progress is clipped.
    const outside = [...document.querySelectorAll('main *')]
        .filter((element) => !element.closest('[data-slot="table-container"] > *, [data-slot="progress-indicator"]'))
        .filter((element) => {
            const { left, right, width: elementWidth } = element.getBoundingClientRect();
            return elementWidth > 1 && (left < -0.5 || right > window.innerWidth + 0.5);
        })
        .map((element) => `${element.tagName} ${element.textContent?.slice(0, 40)}`);

    expect(outside).toEqual([]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

    await page.getByRole('button', { name: 'Cancel IGSN registration' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Cancel IGSN registration?' });
    await expect.element(dialog.getByRole('button', { name: 'Cancel job' })).toBeVisible();
    const { left, right } = dialog.element().getBoundingClientRect();
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(window.innerWidth);
});

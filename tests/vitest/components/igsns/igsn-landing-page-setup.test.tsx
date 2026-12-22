import userEvent from '@testing-library/user-event';
import { act, render, screen, waitFor } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IgsnLandingPageSetupDialog, IgsnLandingPageSetupProgress } from '@/components/igsns/igsn-landing-page-setup';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('axios', () => ({ default: { get, post }, isAxiosError: (e: unknown) => e instanceof Error && 'response' in e }));

const path = '/igsns/landing-page-setup';
const ids = [8, 11, 42];
const preview = { total: 3, missing: 2, skipped: 1, preview_id: 'chosen-preview' };
const completed = { id: 'my-run', total: 3, created: 1, pending: 0, skipped: 1, failed: 1 };
const result = {
    run: completed,
    errors: [{ resource_id: 42, identifier: 'sample-42', error: 'The sample was deleted.' }],
    current_page: 1,
    last_page: 1,
};
const pendingResult = { ...result, run: { ...completed, created: 0, pending: 1 } };

beforeEach(() => {
    get.mockReset().mockResolvedValue({
        data: {
            templates: [
                { id: 2, name: 'Community copy', template_type: 'igsn', is_default: false },
                { id: 3, name: 'Regular resource', template_type: 'resource', is_default: false },
                { id: 4, name: 'System layout', template_type: 'igsn', is_default: true },
            ],
        },
    });
    post.mockReset().mockResolvedValue({ data: preview });
});

describe('IGSN landing page setup', () => {
    it('previews checked IDs, defaults to draft, and submits only the accepted preview', async () => {
        const onStarted = vi.fn();
        const user = userEvent.setup();
        render(<IgsnLandingPageSetupDialog ids={ids} onClose={vi.fn()} onStarted={onStarted} />);
        expect(await screen.findByText('3 selected · 2 to create · 1 already set up')).toBeVisible();
        expect(post).toHaveBeenCalledWith(path + '/preview', { ids, status: 'draft', landing_page_template_id: null }, expect.anything());
        expect(screen.getByRole('switch', { name: 'Publish in ERNIE' })).not.toBeChecked();
        post.mockResolvedValueOnce({ data: { run: completed } });
        await user.click(screen.getByRole('button', { name: 'Create 2 drafts' }));
        expect(post).toHaveBeenLastCalledWith(path + '/runs', { preview_id: 'chosen-preview', confirm_publish: false });
        expect(onStarted).toHaveBeenCalledExactlyOnceWith('my-run');
    });

    it('offers only internal IGSN copies and confirms publication as a separate step', async () => {
        const user = userEvent.setup();
        const close = vi.fn();
        render(<IgsnLandingPageSetupDialog ids={ids} onClose={close} onStarted={vi.fn()} />);
        await user.click(await screen.findByRole('combobox', { name: 'Landing page template' }));
        expect(screen.queryByRole('option', { name: 'Regular resource' })).toBeNull();
        expect(screen.queryByRole('option', { name: 'System layout' })).toBeNull();
        await user.click(screen.getByRole('option', { name: 'Community copy' }));
        await user.click(screen.getByRole('switch', { name: 'Publish in ERNIE' }));
        expect(post).toHaveBeenLastCalledWith(path + '/preview', { ids, status: 'published', landing_page_template_id: 2 }, expect.anything());
        await user.click(screen.getByRole('button', { name: 'Review publication' }));
        expect(screen.getByRole('dialog', { name: 'Confirm publication in ERNIE' })).toBeVisible();
        expect(post.mock.calls.some(([url]) => url.endsWith('/runs'))).toBe(false);
        post.mockResolvedValueOnce({ data: { run: completed } });
        await user.click(screen.getByRole('button', { name: 'Create and publish 2 landing pages' }));
        expect(post).toHaveBeenLastCalledWith(path + '/runs', { preview_id: 'chosen-preview', confirm_publish: true });
        expect(get).toHaveBeenCalledTimes(1);
    });

    it('can cancel publication and closes an all-existing selection without creating a run', async () => {
        const user = userEvent.setup();
        const onClose = vi.fn();
        const { unmount } = render(<IgsnLandingPageSetupDialog ids={ids} onClose={onClose} onStarted={vi.fn()} />);
        await user.click(await screen.findByRole('switch', { name: 'Publish in ERNIE' }));
        await user.click(screen.getByRole('button', { name: 'Review publication' }));
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onClose).toHaveBeenCalledOnce();
        unmount();
        post.mockResolvedValueOnce({ data: { ...preview, missing: 0, skipped: 3, preview_id: null } });
        render(<IgsnLandingPageSetupDialog ids={ids} onClose={onClose} onStarted={vi.fn()} />);
        expect(await screen.findByText('3 selected · 0 to create · 3 already set up')).toBeVisible();
        expect(screen.queryByRole('button', { name: /Create/ })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Close' }));
        expect(post.mock.calls.every(([url]) => url.endsWith('/preview'))).toBe(true);
    });

    it('ignores a stale response and can refresh an expired preview', async () => {
        const user = userEvent.setup();
        const previous = Promise.withResolvers<{ data: typeof preview }>();
        post.mockReturnValueOnce(previous.promise);
        render(<IgsnLandingPageSetupDialog ids={ids} onClose={vi.fn()} onStarted={vi.fn()} />);
        await user.click(screen.getByRole('switch', { name: 'Publish in ERNIE' }));
        await screen.findByText('3 selected · 2 to create · 1 already set up');
        await act(async () => previous.resolve({ data: { ...preview, missing: 3, preview_id: 'old' } }));
        await user.click(screen.getByRole('button', { name: 'Review publication' }));
        post.mockRejectedValueOnce(Object.assign(new Error(), { response: { data: { message: 'Preview expired.' } } }));
        await user.click(screen.getByRole('button', { name: 'Create and publish 2 landing pages' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Preview expired.');
        await user.click(screen.getByRole('button', { name: 'Refresh preview' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Review publication' })).toBeEnabled());
    });

    it('reports preview and template errors while allowing a fresh automatic preview', async () => {
        const user = userEvent.setup();
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const failure = new Error('Templates offline');
        get.mockRejectedValueOnce(failure);
        post.mockRejectedValueOnce(new Error());
        render(<IgsnLandingPageSetupDialog ids={ids} onClose={vi.fn()} onStarted={vi.fn()} />);
        expect(await screen.findByText(/Custom templates could not be loaded/)).toBeVisible();
        expect(await screen.findByText('Could not check the selected IGSNs.')).toBeVisible();
        expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to load custom templates:', failure);
        await user.click(screen.getByRole('button', { name: 'Refresh preview' }));
        expect(await screen.findByRole('button', { name: 'Create 2 drafts' })).toBeEnabled();
    });
});

describe('IGSN setup progress', () => {
    it('reports totals and pages through per-sample errors without refreshing the list twice', async () => {
        const user = userEvent.setup();
        const onTerminal = vi.fn();
        get.mockResolvedValueOnce({ data: { ...result, last_page: 2 } })
            .mockResolvedValueOnce({
                data: { ...result, current_page: 2, last_page: 2, errors: [{ resource_id: 9, identifier: 'second', error: 'Missing template' }] },
            })
            .mockResolvedValueOnce({ data: { ...result, last_page: 2 } });
        render(<IgsnLandingPageSetupProgress runId="my-run" open onClose={vi.fn()} onTerminal={onTerminal} />);
        expect(await screen.findByText('1 created · 1 skipped · 1 failed · 0 pending')).toBeVisible();
        expect(screen.getByRole('list', { name: 'Failed IGSNs' })).toHaveTextContent('sample-42');
        await user.click(screen.getByRole('button', { name: 'Next errors' }));
        expect(await screen.findByText('second')).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Previous errors' }));
        expect(await screen.findByText('sample-42')).toBeVisible();
        expect(onTerminal).toHaveBeenCalledOnce();
    });

    it('does not report the finished run again after a failed page of errors was loaded', async () => {
        const user = userEvent.setup();
        const onTerminal = vi.fn();
        get.mockResolvedValueOnce({ data: { ...result, last_page: 2 } })
            .mockRejectedValueOnce(new Error('Connection lost'))
            .mockResolvedValueOnce({ data: { ...result, current_page: 2, last_page: 2 } });
        render(<IgsnLandingPageSetupProgress runId="my-run" open onClose={vi.fn()} onTerminal={onTerminal} />);
        await user.click(await screen.findByRole('button', { name: 'Next errors' }));
        await user.click(await screen.findByRole('button', { name: 'Retry' }));
        expect(await screen.findByText('2 / 2')).toBeVisible();
        expect(onTerminal).toHaveBeenCalledOnce();
    });

    it('recovers after a failed poll and tracks a running job after the dialog closes', async () => {
        const user = userEvent.setup();
        const onTerminal = vi.fn();
        const props = { runId: 'my-run', onTerminal, onClose: vi.fn() };
        get.mockRejectedValueOnce(new Error())
            .mockResolvedValueOnce({ data: pendingResult })
            .mockResolvedValueOnce({ data: pendingResult })
            .mockResolvedValue({ data: result });
        const { rerender } = render(<IgsnLandingPageSetupProgress {...props} open />);
        await user.click(await screen.findByRole('button', { name: 'Retry' }));
        expect(await screen.findByText(/1 pending/)).toBeVisible();
        rerender(<IgsnLandingPageSetupProgress {...props} open={false} />);
        await waitFor(() => expect(onTerminal).toHaveBeenCalledOnce(), { timeout: 5000 });
        expect(get).toHaveBeenCalledTimes(4);
    });

    it('retries a failed background poll when reopened and refreshes the list on completion', async () => {
        const onTerminal = vi.fn();
        const props = { runId: 'my-run', onTerminal, onClose: vi.fn() };
        get.mockResolvedValueOnce({ data: pendingResult }).mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValue({ data: result });
        const { rerender } = render(<IgsnLandingPageSetupProgress {...props} open />);
        expect(await screen.findByText(/1 pending/)).toBeVisible();

        rerender(<IgsnLandingPageSetupProgress {...props} open={false} />);
        await waitFor(() => expect(get).toHaveBeenCalledTimes(2), { timeout: 5000 });
        expect(onTerminal).not.toHaveBeenCalled();

        rerender(<IgsnLandingPageSetupProgress {...props} open />);
        expect(await screen.findByText('Setup finished.')).toBeVisible();
        expect(screen.getByRole('status')).toHaveTextContent('0 pending');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();

        rerender(<IgsnLandingPageSetupProgress {...props} open={false} />);
        expect(get).toHaveBeenCalledTimes(3);
        expect(onTerminal).toHaveBeenCalledOnce();
    });
});

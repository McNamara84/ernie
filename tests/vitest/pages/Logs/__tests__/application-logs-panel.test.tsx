import { router } from '@inertiajs/react';
import userEvent from '@testing-library/user-event';
import { act, render, screen, waitFor, within } from '@tests/vitest/utils/render';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';

import ApplicationLogsPanel, { type ApplicationLogsPanelProps } from '@/pages/Logs/components/application-logs-panel';

vi.mock('@inertiajs/react', () => ({ router: { get: vi.fn(), delete: vi.fn(), reload: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

interface VisitCallbacks {
    onSuccess: () => void;
    onError: () => void;
    onFinish: () => void;
}

const entry = { timestamp: '2024-01-15 10:30:00', level: 'error', message: 'Import failed', context: '#0 stack trace', line_number: 1 };

const props: ApplicationLogsPanelProps = {
    logs: [entry],
    pagination: { current_page: 1, last_page: 1, per_page: 50, total: 1 },
    filters: { level: null, search: null, per_page: 50 },
    available_levels: ['error', 'info'],
    can_delete: true,
    can_delete_all_resources: true,
};

const deleteCallbacks = () => vi.mocked(router.delete).mock.lastCall?.[1] as unknown as VisitCallbacks;

describe('ApplicationLogsPanel', () => {
    it('names the time zone of the timestamps', () => {
        render(<ApplicationLogsPanel {...props} />);

        expect(screen.getByRole('columnheader', { name: 'Timestamp (UTC)' })).toBeInTheDocument();
    });

    it('reports whether a log entry was deleted', async () => {
        const user = userEvent.setup();
        render(<ApplicationLogsPanel {...props} logs={[{ ...entry, entry_id: 'entry-1' }]} />);

        await user.click(within(screen.getByRole('table')).getByRole('button'));
        await user.click(await screen.findByRole('button', { name: 'Delete' }));

        expect(router.delete).toHaveBeenCalledWith(
            '/logs/entry',
            expect.objectContaining({ data: { line_number: 1, timestamp: entry.timestamp, entry_id: 'entry-1' } }),
        );
        deleteCallbacks().onSuccess();
        expect(toast.success).toHaveBeenCalledWith('Log entry deleted');
        deleteCallbacks().onError();
        expect(toast.error).toHaveBeenCalledWith('Failed to delete log entry');
    });

    it('clears all logs only after a confirmation', async () => {
        const user = userEvent.setup();
        render(<ApplicationLogsPanel {...props} />);

        await user.click(screen.getByRole('button', { name: 'Clear All' }));
        const dialog = await screen.findByRole('alertdialog', { name: 'Clear all logs?' });
        expect(router.delete).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole('button', { name: 'Clear All' }));

        expect(router.delete).toHaveBeenCalledWith('/logs/clear', expect.any(Object));
        deleteCallbacks().onSuccess();
        expect(toast.success).toHaveBeenCalledWith('All logs cleared');
        deleteCallbacks().onError();
        expect(toast.error).toHaveBeenCalledWith('Failed to clear logs');
    });

    it('keeps expanded entries open after a refresh', async () => {
        const user = userEvent.setup();
        render(<ApplicationLogsPanel {...props} />);

        await user.click(screen.getByText('Import failed'));
        await user.click(screen.getByRole('button', { name: 'Refresh' }));
        expect(screen.getByRole('button', { name: /Refresh$/ })).toBeDisabled();

        const { onFinish } = vi.mocked(router.reload).mock.lastCall?.[0] as unknown as VisitCallbacks;
        act(() => onFinish());

        expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
        expect(screen.getByText('#0 stack trace')).toBeInTheDocument();
    });

    it('allows the next search when the previous one has finished', async () => {
        const user = userEvent.setup();
        render(<ApplicationLogsPanel {...props} />);

        await user.click(screen.getByRole('button', { name: 'Search' }));
        expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();

        const { onFinish } = vi.mocked(router.get).mock.lastCall?.[2] as unknown as VisitCallbacks;
        act(() => onFinish());

        expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled();
    });

    it('deletes all test datasets only after the word was typed', async () => {
        const user = userEvent.setup();
        render(<ApplicationLogsPanel {...props} />);

        await user.click(screen.getByRole('button', { name: 'Delete all Test Datasets' }));
        const dialog = await screen.findByRole('dialog', { name: 'Delete All Test Datasets' });
        const confirm = within(dialog).getByRole('button', { name: 'Delete All Resources' });
        await user.type(within(dialog).getByRole('textbox'), 'delet');
        expect(confirm).toBeDisabled();
        await user.type(within(dialog).getByRole('textbox'), 'e');
        await user.click(confirm);

        expect(router.delete).toHaveBeenCalledWith('/resources/all', expect.objectContaining({ data: { confirmation: 'delete' } }));
        expect(confirm).toBeDisabled();

        // A failed attempt keeps the dialog open for another one.
        act(() => {
            deleteCallbacks().onError();
            deleteCallbacks().onFinish();
        });
        expect(toast.error).toHaveBeenCalledWith('Failed to delete resources.');
        expect(confirm).toBeEnabled();

        act(() => deleteCallbacks().onSuccess());
        expect(toast.success).toHaveBeenCalledWith('All resources have been deleted successfully.');
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it.each([
        ['Cancel', (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Cancel' }))],
        ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    ])('forgets the typed confirmation when the dialog is closed with %s', async (_, close) => {
        const user = userEvent.setup();
        render(<ApplicationLogsPanel {...props} />);

        await user.click(screen.getByRole('button', { name: 'Delete all Test Datasets' }));
        await user.type(await screen.findByRole('textbox', { name: /to confirm/ }), 'delete');
        await close(user);
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        await user.click(screen.getByRole('button', { name: 'Delete all Test Datasets' }));
        expect(await screen.findByRole('textbox', { name: /to confirm/ })).toHaveValue('');
        expect(screen.getByRole('button', { name: 'Delete All Resources' })).toBeDisabled();
        expect(router.delete).not.toHaveBeenCalled();
    });

    it('opens a dataset without expanding its entry and ignores an invalid DOI', async () => {
        const user = userEvent.setup();
        render(<ApplicationLogsPanel {...props} logs={[{ ...entry, activity: { dataset_path: '/editor?resourceId=42', doi_url: 'not a URL' } }]} />);
        const link = screen.getByRole('link', { name: 'Open dataset' });
        link.addEventListener('click', (event) => event.preventDefault());

        await user.click(link);

        expect(screen.getByText('Click to expand stack trace')).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'DOI' })).not.toBeInTheDocument();
    });

    it('shows an unknown level and has nothing to expand without a context', async () => {
        const user = userEvent.setup();
        render(<ApplicationLogsPanel {...props} logs={[{ ...entry, level: 'audit', context: '' }]} />);

        await user.click(screen.getByText('Import failed'));

        expect(screen.getByRole('status', { name: 'Log level: audit' })).toHaveTextContent('AUDIT');
        expect(screen.queryByText('Click to expand stack trace')).not.toBeInTheDocument();
    });
});

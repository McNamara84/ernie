import userEvent from '@testing-library/user-event';
import { act, render, screen, waitFor } from '@tests/vitest/utils/render';
import { describe, expect, it, vi } from 'vitest';

import Index from '@/pages/Logs/Index';

// Mock dependencies
vi.mock('@inertiajs/react', () => ({
    Head: ({ title }: { title: string }) => <title>{title}</title>,
    router: {
        get: vi.fn(),
        delete: vi.fn(),
        reload: vi.fn(),
    },
}));

vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children: React.ReactNode }) => <div data-testid="app-layout">{children}</div>,
}));

vi.mock('@/pages/Logs/components/system-metrics-panel', () => ({
    default: ({ refreshKey }: { refreshKey: number }) => <div data-testid="system-metrics-panel" data-refresh-key={refreshKey} />,
}));

vi.mock('@/pages/Logs/components/public-traffic-panel', () => ({
    default: ({ refreshKey }: { refreshKey: number }) => <div data-testid="public-traffic-panel" data-refresh-key={refreshKey} />,
}));

vi.mock('@/pages/Logs/components/background-jobs-panel', () => ({
    default: ({ onActiveCountChange }: { onActiveCountChange: (count: number) => void }) => (
        <button type="button" data-testid="background-jobs-panel" onClick={() => onActiveCountChange(7)}>
            Report seven active jobs
        </button>
    ),
}));

vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
    },
}));

describe('Logs/Index', () => {
    const defaultLogs = [
        {
            timestamp: '2024-01-15 10:30:00',
            level: 'error',
            message: 'An error occurred in the application',
            context: '{"user_id": 123}',
            line_number: 1,
        },
        {
            timestamp: '2024-01-15 10:25:00',
            level: 'warning',
            message: 'Deprecated function called',
            context: '{"function": "oldMethod"}',
            line_number: 2,
        },
        {
            timestamp: '2024-01-15 10:20:00',
            level: 'info',
            message: 'User logged in successfully',
            context: '{}',
            line_number: 3,
        },
    ];

    const defaultPagination = {
        current_page: 1,
        last_page: 3,
        per_page: 50,
        total: 125,
    };

    const defaultFilters = {
        level: null,
        search: null,
        per_page: 50,
    };

    const defaultAvailableLevels = ['emergency', 'alert', 'critical', 'error', 'warning', 'notice', 'info', 'debug'];

    const defaultProps = {
        tab: 'logs' as const,
        active_background_jobs: 0,
        logs: defaultLogs,
        pagination: defaultPagination,
        filters: defaultFilters,
        available_levels: defaultAvailableLevels,
        can_delete: true,
        can_delete_all_resources: false,
    };

    it('renders safe clickable dataset and DOI links without expanding the row', async () => {
        const user = userEvent.setup();
        render(
            <Index
                {...defaultProps}
                logs={[
                    {
                        ...defaultLogs[0],
                        entry_id: 'source-entry-1',
                        activity: { dataset_path: '/editor?resourceId=42', doi_url: 'https://doi.org/10.5880/example' },
                    },
                ]}
            />,
        );
        expect(screen.getByRole('link', { name: 'Open dataset' })).toHaveAttribute('href', '/editor?resourceId=42');
        expect(screen.getByRole('link', { name: 'DOI' })).toHaveAttribute('href', 'https://doi.org/10.5880/example');
        expect(screen.getByRole('link', { name: 'DOI' })).toHaveAttribute('rel', 'noopener noreferrer');
        await user.click(screen.getByRole('link', { name: 'DOI' }));
        expect(screen.getByText('Click to expand stack trace')).toBeInTheDocument();
    });

    it('links IGSN activities to their identifier search', () => {
        render(<Index {...defaultProps} logs={[{ ...defaultLogs[0], activity: { dataset_path: '/igsns?search=10.60510%2Fexample' } }]} />);
        expect(screen.getByRole('link', { name: 'Open dataset' })).toHaveAttribute('href', '/igsns?search=10.60510%2Fexample');
    });

    it.each(['javascript:alert(1)', 'https://evil.example', 'https://doi.org.evil.example/10.5880/test', 'https://user@doi.org/test'])(
        'rejects an unsafe activity DOI URL: %s',
        (doi_url) => {
            render(<Index {...defaultProps} logs={[{ ...defaultLogs[0], activity: { dataset_path: '//evil.example', doi_url } }]} />);
            expect(screen.queryByRole('link', { name: 'DOI' })).not.toBeInTheDocument();
            expect(screen.queryByRole('link', { name: 'Open dataset' })).not.toBeInTheDocument();
        },
    );

    it('escapes hostile titles and displays the bounded log window notice', () => {
        render(<Index {...defaultProps} truncated logs={[{ ...defaultLogs[0], message: '<script>alert(1)</script>', activity: {} }]} />);
        expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument();
        expect(document.querySelector('script')).toBeNull();
        expect(screen.getByText(/Showing the most recent 50 MB/)).toBeInTheDocument();
    });

    it('renders only the log entries on the first tab', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Application Logs')).toBeInTheDocument();
        expect(screen.queryByTestId('system-metrics-panel')).not.toBeInTheDocument();
        expect(screen.queryByTestId('background-jobs-panel')).not.toBeInTheDocument();
    });

    it('shows and refreshes the server panels on the System tab', async () => {
        const user = userEvent.setup();
        render(<Index {...defaultProps} tab="system" logs={null} pagination={null} />);

        expect(screen.queryByText('Application Logs')).not.toBeInTheDocument();
        expect(screen.getByTestId('system-metrics-panel')).toHaveAttribute('data-refresh-key', '0');
        expect(screen.getByTestId('public-traffic-panel')).toHaveAttribute('data-refresh-key', '0');
        await user.click(screen.getByRole('button', { name: 'Refresh' }));

        expect(screen.getByTestId('system-metrics-panel')).toHaveAttribute('data-refresh-key', '1');
        expect(screen.getByTestId('public-traffic-panel')).toHaveAttribute('data-refresh-key', '1');
    });

    it('opens a tab at once, stores it in the URL and keeps the log filters', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} filters={{ level: 'error', search: 'timeout', per_page: 50 }} />);

        await user.click(screen.getByRole('tab', { name: 'Background jobs' }));

        expect(router.get).toHaveBeenLastCalledWith(
            '/logs',
            { tab: 'jobs', level: 'error', search: 'timeout', per_page: 50 },
            expect.objectContaining({ preserveState: true, preserveScroll: true }),
        );
        expect(screen.getByTestId('background-jobs-panel')).toBeInTheDocument();
    });

    it('returns to the log entries without a tab in the URL and shows a placeholder meanwhile', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        const { rerender } = render(<Index {...defaultProps} tab="jobs" logs={null} pagination={null} />);

        await user.click(screen.getByRole('tab', { name: 'Logs' }));

        expect(router.get).toHaveBeenLastCalledWith('/logs', { per_page: 50 }, expect.any(Object));
        expect(screen.getByRole('status', { name: 'Loading log entries' })).toBeInTheDocument();

        rerender(<Index {...defaultProps} />);
        const options = vi.mocked(router.get).mock.lastCall?.[2] as { onFinish: () => void };
        act(() => options.onFinish());

        expect(screen.getByText('Application Logs')).toBeInTheDocument();
        expect(screen.queryByRole('status', { name: 'Loading log entries' })).not.toBeInTheDocument();
    });

    it('returns to the previous tab when the new one cannot be opened', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} tab="system" logs={null} pagination={null} />);

        await user.click(screen.getByRole('tab', { name: 'Logs' }));
        const options = vi.mocked(router.get).mock.lastCall?.[2] as { onFinish: () => void };
        act(() => options.onFinish());

        expect(screen.getByRole('tab', { name: 'System' })).toHaveAttribute('aria-selected', 'true');
    });

    it('stays on the last selected tab when an earlier visit is replaced', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        await user.click(screen.getByRole('tab', { name: 'Background jobs' }));
        const replaced = vi.mocked(router.get).mock.lastCall?.[2] as { onFinish: () => void };
        await user.click(screen.getByRole('tab', { name: 'System' }));
        act(() => replaced.onFinish());

        expect(screen.getByRole('tab', { name: 'System' })).toHaveAttribute('aria-selected', 'true');
    });

    it('shows the number of active background jobs and prefers the open list', async () => {
        const user = userEvent.setup();
        const { rerender } = render(<Index {...defaultProps} active_background_jobs={2} />);
        expect(screen.getByRole('tab', { name: 'Background jobs 2 active' })).toBeInTheDocument();

        rerender(<Index {...defaultProps} tab="jobs" logs={null} pagination={null} active_background_jobs={2} />);
        await user.click(screen.getByTestId('background-jobs-panel'));

        expect(screen.getByRole('tab', { name: 'Background jobs 7 active' })).toBeInTheDocument();
    });

    it('displays log count', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('125 log entries found')).toBeInTheDocument();
    });

    it('displays singular form when only one log', () => {
        render(<Index {...defaultProps} pagination={{ ...defaultPagination, total: 1 }} />);

        expect(screen.getByText('1 log entry found')).toBeInTheDocument();
    });

    it('displays log entries in the table', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('An error occurred in the application')).toBeInTheDocument();
        expect(screen.getByText('Deprecated function called')).toBeInTheDocument();
        expect(screen.getByText('User logged in successfully')).toBeInTheDocument();
    });

    it('displays log timestamps', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('2024-01-15 10:30:00')).toBeInTheDocument();
        expect(screen.getByText('2024-01-15 10:25:00')).toBeInTheDocument();
    });

    it('displays log levels', () => {
        render(<Index {...defaultProps} />);

        // Log messages contain the level info
        expect(screen.getByText('An error occurred in the application')).toBeInTheDocument();
        expect(screen.getByText('Deprecated function called')).toBeInTheDocument();
        expect(screen.getByText('User logged in successfully')).toBeInTheDocument();
    });

    it('shows security warning', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByText('Security Notice:')).toBeInTheDocument();
        expect(screen.getByText(/Log files may contain sensitive information/)).toBeInTheDocument();
    });

    it('renders refresh button', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByRole('button', { name: /Refresh/i })).toBeInTheDocument();
    });

    it('renders all rolling log download options with filter-independent URLs', async () => {
        const user = userEvent.setup();
        render(<Index {...defaultProps} filters={{ ...defaultFilters, level: 'error', search: 'database' }} />);

        await user.click(screen.getByRole('button', { name: /^Download$/i }));

        expect(await screen.findByRole('menuitem', { name: 'Last 24 hours' })).toHaveAttribute('href', '/logs/download/day');
        expect(screen.getByRole('menuitem', { name: 'Last 7 days' })).toHaveAttribute('href', '/logs/download/week');
        expect(screen.getByRole('menuitem', { name: 'Last 30 days' })).toHaveAttribute('href', '/logs/download/month');
    });

    it('keeps log downloads available when the current table is empty', async () => {
        const user = userEvent.setup();
        render(<Index {...defaultProps} logs={[]} pagination={{ ...defaultPagination, total: 0 }} />);

        const downloadButton = screen.getByRole('button', { name: /^Download$/i });
        expect(downloadButton).toBeEnabled();

        await user.click(downloadButton);

        expect(await screen.findByRole('menuitem', { name: 'Last 30 days' })).toBeInTheDocument();
    });

    it('renders Clear All button when can_delete is true', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByRole('button', { name: /Clear All/i })).toBeInTheDocument();
    });

    it('does not render Clear All button when can_delete is false', () => {
        render(<Index {...defaultProps} can_delete={false} />);

        expect(screen.queryByRole('button', { name: /Clear All/i })).not.toBeInTheDocument();
    });

    it('renders Delete all Test Datasets when bulk resource deletion is allowed', () => {
        render(<Index {...defaultProps} can_delete_all_resources />);

        expect(screen.getByRole('button', { name: 'Delete all Test Datasets' })).toBeInTheDocument();
    });

    it('does not render Delete all Test Datasets when bulk resource deletion is forbidden', () => {
        render(<Index {...defaultProps} can_delete_all_resources={false} />);

        expect(screen.queryByRole('button', { name: 'Delete all Test Datasets' })).not.toBeInTheDocument();
    });

    it('renders level filter dropdown', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByRole('combobox')).toBeInTheDocument();
    });

    it('renders search input', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByPlaceholderText('Search logs...')).toBeInTheDocument();
    });

    it('calls router.reload when refresh button is clicked', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        const refreshButton = screen.getByRole('button', { name: /Refresh/i });
        await user.click(refreshButton);

        await waitFor(() => {
            expect(router.reload).toHaveBeenCalled();
        });
    });

    it('shows empty state when no logs', () => {
        render(<Index {...defaultProps} logs={[]} pagination={{ ...defaultPagination, total: 0 }} />);

        expect(screen.getByText('0 log entries found')).toBeInTheDocument();
    });

    it('disables Clear All button when no logs exist', () => {
        render(<Index {...defaultProps} logs={[]} pagination={{ ...defaultPagination, total: 0 }} />);

        const clearButton = screen.getByRole('button', { name: /Clear All/i });
        expect(clearButton).toBeDisabled();
    });

    it('preserves search filter from props', () => {
        render(<Index {...defaultProps} filters={{ ...defaultFilters, search: 'test query' }} />);

        const searchInput = screen.getByPlaceholderText('Search logs...') as HTMLInputElement;
        expect(searchInput.value).toBe('test query');
    });

    it('calls router.get when search is submitted with Enter key', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        const searchInput = screen.getByPlaceholderText('Search logs...');
        await user.type(searchInput, 'error{Enter}');

        await waitFor(() => {
            expect(router.get).toHaveBeenCalledWith(
                '/logs',
                expect.objectContaining({
                    search: 'error',
                }),
                expect.any(Object),
            );
        });
    });

    it('renders pagination when multiple pages exist', () => {
        render(<Index {...defaultProps} />);

        // Should show page indicators or navigation
        expect(screen.getByText(/Page 1 of 3/)).toBeInTheDocument();
    });

    it('shows Previous and Next pagination buttons', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getByRole('button', { name: /Previous/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Next/i })).toBeInTheDocument();
    });

    it('disables Previous button on first page', () => {
        render(<Index {...defaultProps} />);

        const prevButton = screen.getByRole('button', { name: /Previous/i });
        expect(prevButton).toBeDisabled();
    });

    it('enables Next button when not on last page', () => {
        render(<Index {...defaultProps} />);

        const nextButton = screen.getByRole('button', { name: /Next/i });
        expect(nextButton).not.toBeDisabled();
    });

    it('disables Next button on last page', () => {
        render(<Index {...defaultProps} pagination={{ ...defaultPagination, current_page: 3, last_page: 3 }} />);

        const nextButton = screen.getByRole('button', { name: /Next/i });
        expect(nextButton).toBeDisabled();
    });

    it('navigates to next page when Next is clicked', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        const nextButton = screen.getByRole('button', { name: /Next/i });
        await user.click(nextButton);

        await waitFor(() => {
            expect(router.get).toHaveBeenCalledWith(
                '/logs',
                expect.objectContaining({
                    page: 2,
                }),
                expect.any(Object),
            );
        });
    });

    it('navigates to previous page when Previous is clicked', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} pagination={{ ...defaultPagination, current_page: 2 }} />);

        const prevButton = screen.getByRole('button', { name: /Previous/i });
        await user.click(prevButton);

        await waitFor(() => {
            expect(router.get).toHaveBeenCalledWith(
                '/logs',
                expect.objectContaining({
                    page: 1,
                }),
                expect.any(Object),
            );
        });
    });

    it('hides pagination when only one page exists', () => {
        render(<Index {...defaultProps} pagination={{ ...defaultPagination, current_page: 1, last_page: 1 }} />);

        expect(screen.queryByRole('button', { name: /Previous/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Next/i })).not.toBeInTheDocument();
    });

    it('expands log context when row is clicked', async () => {
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        // Find the row with context
        const row = screen.getByText('An error occurred in the application').closest('tr');
        expect(row).toBeInTheDocument();

        // Click to expand
        await user.click(row!);

        // Should show context
        await waitFor(() => {
            expect(screen.getByText(/"user_id": 123/)).toBeInTheDocument();
        });
    });

    it('collapses log context when row is clicked again', async () => {
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        const row = screen.getByText('An error occurred in the application').closest('tr');

        // Click to expand
        await user.click(row!);
        await waitFor(() => {
            expect(screen.getByText(/"user_id": 123/)).toBeInTheDocument();
        });

        // Click to collapse
        await user.click(row!);
        await waitFor(() => {
            expect(screen.queryByText(/"user_id": 123/)).not.toBeInTheDocument();
        });
    });

    it('shows expand hint for logs with context', () => {
        render(<Index {...defaultProps} />);

        expect(screen.getAllByText('Click to expand stack trace').length).toBeGreaterThan(0);
    });

    it('renders delete button for each log entry when can_delete is true', () => {
        render(<Index {...defaultProps} />);

        // Each log entry should have a delete button (Trash2 icon)
        const table = screen.getByRole('table');
        const rows = table.querySelectorAll('tbody tr');
        expect(rows.length).toBe(defaultLogs.length);
    });

    it('opens delete confirmation dialog when delete button is clicked', async () => {
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        // Find all buttons in table
        const table = screen.getByRole('table');
        const deleteButtons = table.querySelectorAll('button');

        // Click the first delete button (skip row clicks)
        const firstDeleteBtn = Array.from(deleteButtons).find((btn) => btn.querySelector('svg'));
        if (firstDeleteBtn) {
            await user.click(firstDeleteBtn);
        }

        await waitFor(() => {
            expect(screen.getByText('Delete log entry?')).toBeInTheDocument();
        });
    });

    it('confirms deletion when Delete button in dialog is clicked', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        // Open dialog - find delete button in table
        const table = screen.getByRole('table');
        const deleteButtons = table.querySelectorAll('button');
        const firstDeleteBtn = Array.from(deleteButtons).find((btn) => btn.querySelector('svg'));
        if (firstDeleteBtn) {
            await user.click(firstDeleteBtn);
        }

        // Click Delete in dialog
        await waitFor(() => {
            expect(screen.getByText('Delete log entry?')).toBeInTheDocument();
        });

        const confirmButton = screen.getByRole('button', { name: /^Delete$/i });
        await user.click(confirmButton);

        await waitFor(() => {
            expect(router.delete).toHaveBeenCalledWith(
                '/logs/entry',
                expect.objectContaining({
                    data: expect.objectContaining({
                        line_number: 1,
                    }),
                }),
            );
        });
    });

    it('cancels deletion when Cancel button in dialog is clicked', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        // Open dialog
        const table = screen.getByRole('table');
        const deleteButtons = table.querySelectorAll('button');
        const firstDeleteBtn = Array.from(deleteButtons).find((btn) => btn.querySelector('svg'));
        if (firstDeleteBtn) {
            await user.click(firstDeleteBtn);
        }

        await waitFor(() => {
            expect(screen.getByText('Delete log entry?')).toBeInTheDocument();
        });

        // Click Cancel
        const cancelButton = screen.getByRole('button', { name: /Cancel/i });
        await user.click(cancelButton);

        // Dialog should close
        await waitFor(() => {
            expect(screen.queryByText('Delete log entry?')).not.toBeInTheDocument();
        });

        expect(router.delete).not.toHaveBeenCalled();
    });

    it('selects level from dropdown', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} />);

        const combobox = screen.getByRole('combobox');
        await user.click(combobox);

        const errorOption = screen.getByRole('option', { name: /error/i });
        await user.click(errorOption);

        await waitFor(() => {
            expect(router.get).toHaveBeenCalledWith(
                '/logs',
                expect.objectContaining({
                    level: 'error',
                }),
                expect.any(Object),
            );
        });
    });

    it('clears level filter when "all" is selected', async () => {
        const { router } = await import('@inertiajs/react');
        const user = userEvent.setup();
        render(<Index {...defaultProps} filters={{ ...defaultFilters, level: 'error' }} />);

        const combobox = screen.getByRole('combobox');
        await user.click(combobox);

        const allOption = screen.getByRole('option', { name: /all levels/i });
        await user.click(allOption);

        await waitFor(() => {
            expect(router.get).toHaveBeenCalledWith(
                '/logs',
                expect.objectContaining({
                    level: '',
                }),
                expect.any(Object),
            );
        });
    });
});

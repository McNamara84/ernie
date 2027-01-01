import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { render, screen, waitFor } from '@tests/vitest/utils/render';
import { Children, isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SystemMetricsPanel, { type SystemMetricsResponse } from '@/pages/Logs/components/system-metrics-panel';

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

const xAxis = vi.hoisted(() => ({ tickFormatter: undefined as ((value: string) => string) | undefined }));

vi.mock('recharts', async () => {
    const actual = await vi.importActual<typeof import('recharts')>('recharts');

    return {
        ...actual,
        ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
            <div data-testid="responsive-container" style={{ width: 600, height: 256 }}>
                {children}
            </div>
        ),
        // jsdom gives charts no size, so read the axis from the chart instead of its output.
        AreaChart: ({ children }: { children: ReactNode }) => {
            Children.forEach(children, (child) => {
                if (isValidElement<{ tickFormatter: (value: string) => string }>(child) && child.type === actual.XAxis) {
                    xAxis.tickFormatter = child.props.tickFormatter;
                }
            });
            return null;
        },
    };
});

const dayResponse: SystemMetricsResponse = {
    period: 'day',
    from: '2026-09-05T12:00:00+00:00',
    to: '2026-09-06T12:00:00+00:00',
    bucket_minutes: 5,
    status: 'available',
    latest: {
        recorded_at: '2026-09-06T12:00:00+00:00',
        cpu_usage_percent: 37.25,
        memory_usage_percent: 62.5,
        memory_used_bytes: 10 * 1024 ** 3,
        memory_total_bytes: 16 * 1024 ** 3,
    },
    samples: [
        {
            recorded_at: '2026-09-06T11:55:00+00:00',
            cpu_usage_percent: 25,
            memory_usage_percent: 60,
        },
        {
            recorded_at: '2026-09-06T12:00:00+00:00',
            cpu_usage_percent: 37.25,
            memory_usage_percent: 62.5,
        },
    ],
};

describe('SystemMetricsPanel', () => {
    beforeEach(() => {
        mockApi.get.mockResolvedValue(dayResponse);
    });

    it('loads and renders VM-wide CPU and memory charts with current values', async () => {
        render(<SystemMetricsPanel />);

        expect(screen.getByLabelText('Loading server utilization')).toBeInTheDocument();
        expect(await screen.findByText('CPU utilization')).toBeInTheDocument();
        expect(screen.getByText('Memory utilization')).toBeInTheDocument();
        expect(screen.getByLabelText('CPU utilization: 37.3 percent')).toHaveTextContent('37.3%');
        expect(screen.getByLabelText('Memory utilization: 62.5 percent')).toHaveTextContent('62.5%');
        expect(screen.getByText('10 GiB of 16 GiB')).toBeInTheDocument();
        expect(screen.getByText(/Entire host VM/)).toBeInTheDocument();
        expect(screen.getAllByTestId('responsive-container')).toHaveLength(2);
        expect(screen.getByText('Live')).toBeInTheDocument();
        expect(mockApi.get).toHaveBeenCalledWith('/logs/system-metrics', expect.objectContaining({ params: { period: 'day' } }));
    });

    it('switches both charts to the seven-day period', async () => {
        const user = userEvent.setup();
        const weekResponse = { ...dayResponse, period: 'week' as const, bucket_minutes: 30 };
        mockApi.get.mockResolvedValueOnce(dayResponse).mockResolvedValueOnce(weekResponse);

        render(<SystemMetricsPanel />);
        await screen.findByText('Live');
        expect(xAxis.tickFormatter?.('2026-09-06T14:05:00')).toBe('14:05');
        await user.click(screen.getByRole('radio', { name: 'Show last 7 days' }));

        await waitFor(() => {
            expect(mockApi.get).toHaveBeenLastCalledWith('/logs/system-metrics', expect.objectContaining({ params: { period: 'week' } }));
        });
        await waitFor(() => expect(xAxis.tickFormatter?.('2026-09-06T14:05:00')).toBe('Sun 14:05'));
    });

    it.each([
        ['disabled' as const, 'Disabled', 'Host VM monitoring is not enabled'],
        ['collecting' as const, 'Collecting', 'CPU data becomes available after two consecutive samples'],
        ['stale' as const, 'Stale', 'latest sample is older than three minutes'],
    ])('renders the %s collection state', async (status, label, description) => {
        mockApi.get.mockResolvedValue({
            ...dayResponse,
            status,
            latest: status === 'collecting' ? { ...dayResponse.latest!, cpu_usage_percent: null } : dayResponse.latest,
        });

        render(<SystemMetricsPanel />);

        expect(await screen.findByText(label)).toBeInTheDocument();
        expect(screen.getByText(new RegExp(description, 'i'))).toBeInTheDocument();
    });

    it('shows honest empty states when no measurements exist yet', async () => {
        mockApi.get.mockResolvedValue({
            ...dayResponse,
            status: 'collecting',
            latest: null,
            samples: dayResponse.samples.map((sample) => ({
                ...sample,
                cpu_usage_percent: null,
                memory_usage_percent: null,
            })),
        });

        render(<SystemMetricsPanel />);

        expect(await screen.findAllByText('No measurements are available for this period yet.')).toHaveLength(2);
        expect(screen.getByLabelText('CPU utilization: unavailable percent')).toHaveTextContent('—');
    });

    it('offers a retry after a request error', async () => {
        const user = userEvent.setup();
        mockApi.get.mockRejectedValueOnce(new Error('Network failure')).mockResolvedValueOnce(dayResponse);

        render(<SystemMetricsPanel />);

        expect(await screen.findByRole('alert')).toHaveTextContent('Server utilization could not be loaded.');
        await user.click(screen.getByRole('button', { name: 'Try again' }));

        expect(await screen.findByText('Live')).toBeInTheDocument();
        expect(mockApi.get).toHaveBeenCalledTimes(2);
    });

    it('reloads the selected period when the parent refresh key changes', async () => {
        const { rerender } = render(<SystemMetricsPanel refreshKey={0} />);
        await screen.findByText('Live');

        rerender(<SystemMetricsPanel refreshKey={1} />);

        await waitFor(() => expect(mockApi.get).toHaveBeenCalledTimes(2));
        expect(mockApi.get).toHaveBeenLastCalledWith('/logs/system-metrics', expect.objectContaining({ params: { period: 'day' } }));
    });
});

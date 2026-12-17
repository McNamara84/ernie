import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkflowStatusBadge } from '@/components/resources/workflow-status-badge';

afterEach(() => vi.restoreAllMocks());

describe('workflow status', () => {
    it.each([
        { status: 'draft' },
        { status: 'curation' },
        { status: 'review', doi: '10.83279/test-doi' },
        { status: 'published', publicUrl: 'https://example.com/preview/token123' },
    ])('displays $status as text when its authorized destination is missing', (props) => {
        render(<WorkflowStatusBadge {...props} />);
        expect(screen.getByText(props.status, { exact: false })).toBeVisible();
        expect(screen.queryByRole('button')).toBeNull();
    });

    it.each([
        { status: 'published', doi: '10.83279/test-doi', expected: 'https://doi.org/10.83279/test-doi' },
        { status: 'published', doi: '10.83279/test-123', expected: 'https://doi.org/10.83279/test-123' },
        ...['token123', 'secure-token-abc123', 'token'].map((token) => {
            const url = `https://example.com/preview/${token}`;
            return { status: 'review', previewUrl: url, expected: url };
        }),
    ])('opens and copies $expected on click', async ({ expected, ...props }) => {
        const user = userEvent.setup();
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
        render(<WorkflowStatusBadge {...props} />);

        await user.click(screen.getByRole('button'));
        expect(open).toHaveBeenCalledExactlyOnceWith(expected, '_blank', 'noopener,noreferrer');
        expect(copy).toHaveBeenCalledExactlyOnceWith(expected);
    });

    it.each([
        ['published', '10.60510/SAMPLE#3', null, 'https://doi.org/10.60510/SAMPLE%233'],
        ['review', null, 'https://samples.test/S3?preview=secret', 'https://samples.test/S3?preview=secret'],
    ] as const)('opens the %s destination by keyboard and reports a denied clipboard write', async (status, doi, previewUrl, expected) => {
        const user = userEvent.setup();
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const errorToast = vi.spyOn(toast, 'error');
        const copy = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Permission denied'));
        render(<WorkflowStatusBadge status={status} doi={doi} previewUrl={previewUrl} />);
        await user.tab();
        await user.keyboard('{Enter}');
        expect(open).toHaveBeenCalledExactlyOnceWith(expected, '_blank', 'noopener,noreferrer');
        expect(copy).toHaveBeenCalledExactlyOnceWith(expected);
        expect(errorToast).toHaveBeenCalledWith('Failed to copy URL to clipboard');
    });
});

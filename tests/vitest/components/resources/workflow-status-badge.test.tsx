import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkflowStatusBadge } from '@/components/resources/workflow-status-badge';

afterEach(() => vi.restoreAllMocks());

describe('workflow status', () => {
    it.each(['draft', 'curation', 'review', 'published'])('displays %s without a link when there is no authorized URL', (status) => {
        render(<WorkflowStatusBadge status={status} />);
        expect(screen.getByText(status, { exact: false })).toBeVisible();
        expect(screen.queryByRole('button')).toBeNull();
    });

    it.each([
        ['published', '10.60510/SAMPLE#3', null, 'https://doi.org/10.60510/SAMPLE%233'],
        ['review', null, 'https://samples.test/S3?preview=secret', 'https://samples.test/S3?preview=secret'],
    ] as const)('opens and copies the %s destination using the keyboard', async (status, doi, previewUrl, expected) => {
        const user = userEvent.setup();
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const copy = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Permission denied'));
        render(<WorkflowStatusBadge status={status} doi={doi} previewUrl={previewUrl} />);
        await user.tab();
        await user.keyboard('{Enter}');
        expect(open).toHaveBeenCalledExactlyOnceWith(expected, '_blank', 'noopener,noreferrer');
        expect(copy).toHaveBeenCalledExactlyOnceWith(expected);
    });
});

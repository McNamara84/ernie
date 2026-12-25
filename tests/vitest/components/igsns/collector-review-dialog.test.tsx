/** @vitest-environment jsdom */
import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { render, screen, waitFor } from '@tests/vitest/utils/render';
import { describe, expect, it, vi } from 'vitest';

import { CollectorReviewDialog } from '@/components/igsns/collector-review-dialog';

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

describe('CollectorReviewDialog', () => {
    it('confirms an organizational collector in its original wording', async () => {
        const onSaved = vi.fn();
        mockApi.patch.mockResolvedValueOnce({});
        const user = userEvent.setup();
        render(<CollectorReviewDialog sampleId={42} collector={{ name: 'Example Research Assembly, Section 2', orcid: null }} onSaved={onSaved} />);
        await user.click(screen.getByRole('button', { name: 'Review collector' }));
        expect(screen.getByRole('button', { name: 'Save collector' })).toBeDisabled();
        await user.click(screen.getByRole('combobox', { name: 'Collector type' }));
        await user.click(screen.getByRole('option', { name: 'Organization' }));
        expect(screen.getByRole('textbox', { name: 'Collector name' })).toHaveAttribute('maxlength', '255');
        await user.click(screen.getByRole('button', { name: 'Save collector' }));
        await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
        expect(mockApi.patch).toHaveBeenCalledWith('/igsns/42/collector', {
            type: 'Organizational',
            name: 'Example Research Assembly, Section 2',
            given_name: null,
            family_name: null,
            orcid: null,
        });
    });
});

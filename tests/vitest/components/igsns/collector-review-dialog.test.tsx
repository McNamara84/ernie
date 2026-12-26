/** @vitest-environment jsdom */
import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { render, screen, waitFor } from '@tests/vitest/utils/render';
import { describe, expect, it, vi } from 'vitest';

import { CollectorReviewDialog } from '@/components/igsns/collector-review-dialog';
import { ApiError } from '@/lib/api-client';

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

    it('sends the personal details and keeps the dialog open with the reason when saving fails', async () => {
        const onSaved = vi.fn();
        mockApi.patch
            .mockRejectedValueOnce(new ApiError('The ORCID iD is invalid.', 422, { message: 'The ORCID iD is invalid.' }))
            .mockRejectedValueOnce(new TypeError('Failed to fetch'));
        const user = userEvent.setup();
        render(<CollectorReviewDialog sampleId={42} collector={{ name: 'Doe, Jane', orcid: null }} onSaved={onSaved} />);
        await user.click(screen.getByRole('button', { name: 'Review collector' }));
        await user.click(screen.getByRole('combobox', { name: 'Collector type' }));
        await user.click(screen.getByRole('option', { name: 'Person' }));
        await user.click(screen.getByRole('button', { name: 'Save collector' }));

        expect(await screen.findByText('The ORCID iD is invalid.')).toBeInTheDocument();
        expect(mockApi.patch).toHaveBeenLastCalledWith(
            '/igsns/42/collector',
            expect.objectContaining({ type: 'Personal', given_name: expect.any(String), family_name: expect.any(String), orcid: expect.any(String) }),
        );

        await user.click(screen.getByRole('button', { name: 'Save collector' }));
        expect(await screen.findByText('The collector could not be saved.')).toBeInTheDocument();
        expect(onSaved).not.toHaveBeenCalled();
    });
});

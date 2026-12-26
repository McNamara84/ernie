import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { act, fireEvent, render, screen, waitFor } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ThesaurusReviewStatus } from '@/components/settings/thesaurus-review-status';
import { ApiError } from '@/lib/api-client';
import type { ThesaurusReviewReminder } from '@/types/thesaurus-review';

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

const open: ThesaurusReviewReminder = { period: '2026-Q4', isDue: true, completedAt: null };
const completed: ThesaurusReviewReminder = { ...open, isDue: false, completedAt: '2026-10-19T10:00:00Z' };
const completeButton = () => screen.getByRole('button', { name: "Mark this quarter's review as complete" });

describe('ThesaurusReviewStatus', () => {
    beforeEach(() => {
        mockApi.post.mockReset();
    });

    it('completes the displayed quarter without submitting the surrounding settings form', async () => {
        const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
        mockApi.post.mockResolvedValue({ thesaurusReviewReminder: completed });
        render(
            <form onSubmit={submit}>
                <input defaultValue="Unsaved setting" />
                <ThesaurusReviewStatus reminder={open} />
            </form>,
        );
        await userEvent.click(completeButton());
        expect(mockApi.post).toHaveBeenCalledExactlyOnceWith('/thesauri/review-completion', { period: '2026-Q4' });
        expect(submit).not.toHaveBeenCalled();
        expect(screen.getByRole('textbox')).toHaveValue('Unsaved setting');
        expect(screen.getByRole('status')).toHaveTextContent('Review completed for this quarter.');
        expect(screen.getByRole('status').querySelector('time')).toHaveAttribute('datetime', completed.completedAt);
        expect(screen.getByRole('button', { name: 'Review completed' })).toBeDisabled();
    });

    it('prevents duplicate requests while waiting for the server', async () => {
        let resolve!: (value: unknown) => void;
        mockApi.post.mockReturnValue(
            new Promise((done) => {
                resolve = done;
            }),
        );
        render(<ThesaurusReviewStatus reminder={open} />);
        const button = completeButton();
        fireEvent.click(button);
        fireEvent.click(button);
        expect(mockApi.post).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', { name: 'Completing review…' })).toBeDisabled();
        await act(async () => resolve({ thesaurusReviewReminder: completed }));
        expect(screen.getByRole('button', { name: 'Review completed' })).toBeDisabled();
    });

    it('keeps failed requests open and supports retrying', async () => {
        mockApi.post.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ thesaurusReviewReminder: completed });
        render(<ThesaurusReviewStatus reminder={open} />);
        await userEvent.click(completeButton());
        expect(screen.getByRole('alert')).toHaveTextContent('Could not complete the review.');
        expect(completeButton()).toBeEnabled();
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
        await userEvent.click(completeButton());
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('Review completed');
    });

    it('requires another explicit confirmation after a quarter conflict', async () => {
        const next = { period: '2027-Q1', isDue: true, completedAt: null };
        mockApi.post
            .mockRejectedValueOnce(new ApiError('Request failed', 409, { thesaurusReviewReminder: next }))
            .mockResolvedValueOnce({ thesaurusReviewReminder: { ...next, isDue: false } });
        render(<ThesaurusReviewStatus reminder={open} />);
        await userEvent.click(completeButton());
        expect(screen.getByRole('alert')).toHaveTextContent('The quarter has changed');
        expect(screen.getByText(/Quarterly thesaurus review/)).toHaveTextContent('2027-Q1');
        expect(mockApi.post).toHaveBeenCalledTimes(1);
        await userEvent.click(completeButton());
        expect(mockApi.post).toHaveBeenLastCalledWith('/thesauri/review-completion', { period: '2027-Q1' });
    });

    it('accepts a conflict response for an already completed newer quarter', async () => {
        mockApi.post.mockRejectedValue(new ApiError('Request failed', 409, { thesaurusReviewReminder: { ...completed, period: '2027-Q1' } }));
        render(<ThesaurusReviewStatus reminder={open} />);
        await userEvent.click(completeButton());
        expect(screen.getByRole('button', { name: 'Review completed' })).toBeDisabled();
        expect(mockApi.post).toHaveBeenCalledTimes(1);
    });

    it('preserves completion through partial prop reloads and accepts a newer server quarter', async () => {
        mockApi.post.mockResolvedValue({ thesaurusReviewReminder: completed });
        const view = render(<ThesaurusReviewStatus reminder={open} />);
        await userEvent.click(completeButton());
        view.rerender(<ThesaurusReviewStatus reminder={{ ...open }} />);
        expect(screen.getByRole('button', { name: 'Review completed' })).toBeDisabled();
        view.rerender(<ThesaurusReviewStatus reminder={{ ...open, period: '2027-Q1' }} />);
        expect(completeButton()).toBeEnabled();
    });

    it('accepts completion by another user and handles missing optional timestamps', () => {
        const view = render(<ThesaurusReviewStatus reminder={open} />);
        view.rerender(<ThesaurusReviewStatus reminder={{ ...completed, completedAt: null }} />);
        expect(screen.getByRole('status')).toHaveTextContent('Review completed for this quarter.');
        expect(screen.getByRole('status').querySelector('time')).toBeNull();
        expect(screen.getByRole('button', { name: 'Review completed' })).toBeDisabled();
        expect(mockApi.post).not.toHaveBeenCalled();
    });

    it('shows a retryable error when a conflict response lacks the current status', async () => {
        mockApi.post.mockRejectedValue(new ApiError('Request failed', 409, {}));
        render(<ThesaurusReviewStatus reminder={open} />);
        await userEvent.click(completeButton());
        await waitFor(() => expect(completeButton()).toBeEnabled());
        expect(screen.getByRole('alert')).toHaveTextContent('Could not complete the review.');
    });
});

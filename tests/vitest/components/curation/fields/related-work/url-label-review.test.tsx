import '@testing-library/jest-dom/vitest';

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RelatedWorkEditorEntry, UrlLabelOccurrence } from '@/components/curation/fields/related-work/types';
import UrlLabelReview from '@/components/curation/fields/related-work/url-label-review';
import type { RelatedIdentifierFormData } from '@/types';

const url = 'https://example.org/Archive';
const row: RelatedIdentifierFormData = { identifier: url, identifierType: 'URL', relationType: 'Cites' };
const occurrence = (id: number, label: string | null, relationType = row.relationType): UrlLabelOccurrence => ({
    id,
    resourceId: id + 10,
    identifier: url,
    resourceTitle: 'Catalogue ' + id,
    relationType,
    label,
    token: 'proof-' + id,
});

function pendingEntry(relationType: RelatedIdentifierFormData['relationType'], label: string, ids: number[]): RelatedWorkEditorEntry {
    return {
        clientId: relationType,
        data: { identifier: url, identifier_type: 'URL', relation_type: relationType, citation_label: label },
        labelTargets: ids.map((id) => ({ id, token: 'previous-' + id })),
    };
}

function setup(rows: RelatedIdentifierFormData[], matches: UrlLabelOccurrence[], entries: RelatedWorkEditorEntry[] = [], initiallyOpen = false) {
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: { occurrences: matches, nextCursor: null } });
    const onImport = vi.fn();
    const onClose = vi.fn();
    render(<UrlLabelReview rows={rows} entries={entries} resourceId={1} initiallyOpen={initiallyOpen} onImport={onImport} onClose={onClose} />);
    return { user: userEvent.setup(), onImport, onClose, post };
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('URL label review', () => {
    it.each([undefined, 'Stored text'])('adopts an unambiguous stored label with a visible message for CSV label %s', async (citationLabel) => {
        const { user, onImport } = setup(
            [{ ...row, citationLabel }],
            [occurrence(1, 'Stored text'), occurrence(2, 'Stored text'), occurrence(3, 'Reference only', 'References')],
        );
        expect(await screen.findByText('Stored label: Stored text')).toBeVisible();
        expect(screen.queryByText(/Reference only/)).not.toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Import 1 Item' }));
        expect(onImport).toHaveBeenCalledWith([{ ...row, citationLabel: 'Stored text' }]);
    });

    it.each([undefined, 'CSV label'])('imports %s directly when only a different relation type matches the URL', async (citationLabel) => {
        const { user, onImport } = setup([{ ...row, citationLabel }], [occurrence(1, 'Reference only', 'References')]);
        const button = screen.getByRole('button', { name: 'Import 1 Item' });
        await waitFor(() => expect(button).toBeEnabled());
        expect(screen.queryByText(/Reference only/)).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Review URL labels' })).not.toBeInTheDocument();
        await user.click(button);
        expect(onImport).toHaveBeenCalledWith([{ ...row, citationLabel }]);
    });

    it('requires a fresh choice on a new import even when the pending label matches one of several stored labels', async () => {
        const { user, onImport } = setup(
            [{ ...row, citationLabel: 'Matched' }],
            [occurrence(1, 'Matched'), occurrence(2, 'Other')],
            [pendingEntry('Cites', 'Matched', [2])],
        );
        const modal = within(await screen.findByRole('dialog'));
        expect(modal.getByRole('button', { name: /Import 1/ })).toBeDisabled();
        await user.click(modal.getByRole('radio', { name: /CSV.*Matched/ }));
        expect(modal.getByRole('checkbox', { name: /Catalogue 2/ })).not.toBeChecked();
        await user.click(modal.getByRole('checkbox', { name: /Catalogue 2/ }));
        await user.click(modal.getByRole('button', { name: /Import 1/ }));
        expect(onImport).toHaveBeenCalledWith([
            { ...row, citationLabel: 'Matched', review: { clientId: 'Cites', targets: [occurrence(2, 'Other')] } },
        ]);
    });

    it('reopens each relationship with its eligible pending targets and allows individual changes', async () => {
        const rows: RelatedIdentifierFormData[] = [
            { ...row, citationLabel: 'Cited text' },
            { ...row, relationType: 'References', citationLabel: 'Reference text' },
        ];
        const matches = [
            occurrence(1, 'Old'),
            occurrence(2, 'Old reference', 'References'),
            { ...occurrence(3, 'Read-only'), token: null },
            occurrence(4, 'Cited text'),
            occurrence(6, 'New occurrence', 'References'),
            occurrence(7, 'Changed relation', 'References'),
        ];
        // Occurrence 5 was removed after the first review.
        const entries = [pendingEntry('Cites', 'Cited text', [1, 3, 4, 5, 7]), pendingEntry('References', 'Reference text', [2])];
        const { user, onImport } = setup(rows, matches, entries, true);
        const dialog = within(await screen.findByRole('dialog'));
        const cites = within(dialog.getByRole('group', { name: /\(Cites\)/ }));
        const references = within(dialog.getByRole('group', { name: /\(References\)/ }));
        expect(cites.getByRole('radio', { name: /Cited text/ })).toBeChecked();
        expect(references.getByRole('radio', { name: /Reference text/ })).toBeChecked();
        expect(cites.getByRole('checkbox', { name: /Catalogue 1/ })).toBeChecked();
        expect(cites.queryByRole('radio', { name: /Old reference/ })).not.toBeInTheDocument();
        expect(cites.queryByRole('checkbox', { name: /Catalogue 2/ })).not.toBeInTheDocument();
        expect(cites.queryByRole('checkbox', { name: /Catalogue 7/ })).not.toBeInTheDocument();
        expect(references.getByRole('checkbox', { name: /Catalogue 7/ })).not.toBeChecked();
        expect(cites.getByRole('checkbox', { name: /Catalogue 3/ })).toBeDisabled();
        expect(cites.getByRole('checkbox', { name: /Catalogue 4/ })).toBeDisabled();
        const previous = references.getByRole('checkbox', { name: /Catalogue 2/ });
        expect(previous).toBeChecked();
        await user.click(previous);
        await user.click(references.getByRole('checkbox', { name: /Catalogue 6/ }));
        await user.click(dialog.getByRole('button', { name: /Import 2/ }));
        expect(onImport).toHaveBeenCalledWith([
            { ...rows[0], review: { clientId: 'Cites', targets: [matches[0]] } },
            { ...rows[1], review: { clientId: 'References', targets: [matches[4]] } },
        ]);
    });

    it('retains the unsaved card as an option and collapses duplicate CSV relationships', async () => {
        const local: RelatedWorkEditorEntry = {
            clientId: 'original-card',
            data: { id: 21, identifier: url, identifier_type: 'URL', relation_type: 'Cites', citation_label: 'Unsaved', position: 3 },
        };
        const { user, onImport } = setup(
            [
                { ...row, citationLabel: 'First CSV' },
                { ...row, citationLabel: 'Second CSV' },
            ],
            [occurrence(2, 'Stored')],
            [local],
        );
        const modal = within(await screen.findByRole('dialog'));
        expect(modal.getAllByRole('radio')).toHaveLength(4);
        await user.click(modal.getByRole('radio', { name: /Current card.*Unsaved/ }));
        await user.click(modal.getByRole('button', { name: /Import 2/ }));
        expect(onImport).toHaveBeenCalledWith([{ ...row, citationLabel: 'Unsaved', review: { clientId: local.clientId, targets: [] } }]);
    });

    it('keeps the existing empty card as a choice and cancels without importing', async () => {
        const { user, onClose, onImport } = setup(
            [{ ...row, citationLabel: 'CSV' }],
            [],
            [{ clientId: 'one', data: { identifier: url, identifier_type: 'URL', relation_type: 'Cites', position: 0 } }],
        );
        const modal = within(await screen.findByRole('dialog'));
        expect(modal.getByRole('radio', { name: /Current card.*empty/ })).not.toBeChecked();
        await user.click(modal.getByRole('button', { name: 'Cancel import' }));
        expect(onClose).toHaveBeenCalledOnce();
        expect(onImport).not.toHaveBeenCalled();
    });

    it('keeps a failed lookup retryable, loads every page and deduplicates URLs', async () => {
        const post = vi
            .spyOn(axios, 'post')
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce({ data: { occurrences: [occurrence(1, 'First')], nextCursor: 10 } })
            .mockResolvedValueOnce({ data: { occurrences: [occurrence(2, 'Last page')], nextCursor: null } });
        render(<UrlLabelReview rows={[row, { ...row, relationType: 'References' }]} entries={[]} onImport={vi.fn()} onClose={vi.fn()} />);
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Retry lookup' }));
        expect(await screen.findByRole('dialog')).toBeVisible();
        expect(screen.getByRole('radio', { name: /Last page/ })).toBeVisible();
        expect(screen.queryByRole('group', { name: /\(References\)/ })).not.toBeInTheDocument();
        expect(post.mock.calls.map((call) => call[1])).toEqual([
            { urls: [url], after: 0 },
            { urls: [url], after: 0 },
            { urls: [url], after: 10 },
        ]);
    });

    it('resumes the throttled page after Retry-After and keeps matches from earlier pages and URL batches', async () => {
        vi.useFakeTimers();
        const rows = Array.from({ length: 102 }, (_, index) => ({ ...row, identifier: url + '/' + index }));
        const match = (index: number) => ({ ...occurrence(index, 'Label ' + index), identifier: rows[index].identifier });
        const post = vi
            .spyOn(axios, 'post')
            .mockResolvedValueOnce({ data: { occurrences: [match(0)], nextCursor: null } })
            .mockResolvedValueOnce({ data: { occurrences: [match(100)], nextCursor: 100 } })
            .mockResolvedValueOnce({ status: 429, headers: { 'retry-after': '3' } })
            .mockResolvedValueOnce({ data: { occurrences: [match(101)], nextCursor: null } });
        render(<UrlLabelReview rows={rows} entries={[]} onImport={vi.fn()} onClose={vi.fn()} />);
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(screen.getByRole('status')).toHaveTextContent('Your URL lookup will resume automatically.');
        expect(screen.getByRole('button', { name: 'Import 102 Items' })).toBeDisabled();
        expect(post.mock.calls[2][2]?.validateStatus?.(429)).toBe(true);
        await act(() => vi.advanceTimersByTimeAsync(2999));
        expect(post).toHaveBeenCalledTimes(3);
        await act(() => vi.advanceTimersByTimeAsync(1));

        const firstBatch = rows.slice(0, 100).map((item) => item.identifier);
        const lastBatch = rows.slice(100).map((item) => item.identifier);
        expect(post.mock.calls.map(([, body]) => body)).toEqual([
            { urls: firstBatch, after: 0 },
            { urls: lastBatch, after: 0 },
            { urls: lastBatch, after: 100 },
            { urls: lastBatch, after: 100 },
        ]);
        for (const index of [0, 100, 101]) expect(screen.getByText('Stored label: Label ' + index)).toBeVisible();
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Import 102 Items' })).toBeEnabled();
    });

    it('cancels the rate-limited lookup when a different CSV replaces it', async () => {
        vi.useFakeTimers();
        const post = vi
            .spyOn(axios, 'post')
            .mockResolvedValueOnce({ status: 429, headers: { 'retry-after': '60' } })
            .mockResolvedValueOnce({ data: { occurrences: [], nextCursor: null } });
        const props = { entries: [], onImport: vi.fn(), onClose: vi.fn() };
        const { rerender } = render(<UrlLabelReview {...props} rows={[row]} />);
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(screen.getByRole('status')).toHaveTextContent('Your URL lookup will resume automatically.');

        const replacement = { ...row, identifier: url + '/replacement' };
        rerender(<UrlLabelReview {...props} rows={[replacement]} />);
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Import 1 Item' })).toBeEnabled();
        await act(() => vi.advanceTimersByTimeAsync(60_000));
        expect(post.mock.calls[0][2]?.signal?.aborted).toBe(true);
        expect(post.mock.calls.map(([, body]) => body)).toEqual([
            { urls: [url], after: 0 },
            { urls: [replacement.identifier], after: 0 },
        ]);
    });

    it('imports manual labels for other types without a URL lookup', async () => {
        const doi = { ...row, identifierType: 'DOI' as const, identifier: '10.1234/abc', citationLabel: 'Manual' };
        const { user, onImport, post } = setup([doi], []);
        await user.click(screen.getByRole('button', { name: /Import 1/ }));
        expect(onImport).toHaveBeenCalledWith([doi]);
        expect(post).not.toHaveBeenCalled();
    });

    it('splits a long list into batches and includes a stored label from the last batch', async () => {
        const rows = Array.from({ length: 101 }, (_, index) => ({ ...row, identifier: url + '/' + index }));
        const last = rows[100].identifier;
        const post = vi
            .spyOn(axios, 'post')
            .mockResolvedValueOnce({ data: { occurrences: [], nextCursor: null } })
            .mockResolvedValueOnce({ data: { occurrences: [{ ...occurrence(1, 'Last match'), identifier: last }], nextCursor: null } });
        const onImport = vi.fn();
        render(<UrlLabelReview rows={rows} entries={[]} onImport={onImport} onClose={vi.fn()} />);
        expect(await screen.findByText('Stored label: Last match')).toBeVisible();
        expect(post.mock.calls.map((call) => call[1])).toEqual([
            { urls: rows.slice(0, 100).map((item) => item.identifier), after: 0 },
            { urls: [last], after: 0 },
        ]);
        await userEvent.click(screen.getByRole('button', { name: /Import 101/ }));
        expect(onImport.mock.calls[0][0][100]).toEqual({ ...rows[100], citationLabel: 'Last match' });
    });

    it('shows read-only occurrences and lets the curator select a later occurrence individually', async () => {
        const matches = Array.from({ length: 21 }, (_, index) => occurrence(index + 1, 'Stored'));
        const { user, onImport } = setup([{ ...row, citationLabel: 'New' }], [{ ...matches[0], token: null }, ...matches.slice(1)]);
        const modal = within(await screen.findByRole('dialog'));
        await user.click(modal.getByRole('radio', { name: /CSV.*New/ }));
        expect(modal.getAllByRole('checkbox')).toHaveLength(20);
        expect(modal.getByRole('checkbox', { name: /Catalogue 1 \(/ })).toBeDisabled();
        await user.click(modal.getByRole('button', { name: 'Show more occurrences' }));
        await user.click(modal.getByRole('checkbox', { name: /Catalogue 21/ }));
        await user.click(modal.getByRole('button', { name: /Import 1/ }));
        expect(onImport).toHaveBeenCalledWith([{ ...row, citationLabel: 'New', review: { targets: [matches[20]] } }]);
    });

    it('can open an unambiguous result, undo a target selection, and dismiss the review with Escape', async () => {
        const { user, onImport, onClose } = setup([{ ...row, citationLabel: 'Stored' }], [occurrence(1, 'Stored'), occurrence(2, null)]);
        await user.click(await screen.findByRole('button', { name: 'Review URL labels' }));
        const modal = within(screen.getByRole('dialog'));
        const target = modal.getByRole('checkbox', { name: /Catalogue 2.*empty/ });
        await user.click(target);
        expect(target).toBeChecked();
        await user.click(target);
        expect(target).not.toBeChecked();
        await user.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalledOnce();
        expect(onImport).not.toHaveBeenCalled();
    });

    it('keeps an unsaved change of relation type separate from the stored occurrence', async () => {
        const local: RelatedWorkEditorEntry = {
            clientId: 'original',
            data: { id: 11, identifier: url, identifier_type: 'URL', relation_type: 'References', citation_label: 'Unsaved', position: 0 },
        };
        const rows: RelatedIdentifierFormData[] = [
            { ...row, citationLabel: 'First CSV' },
            { ...row, relationType: 'References', citationLabel: 'Second CSV' },
        ];
        const { user, onImport } = setup(rows, [{ ...occurrence(11, 'Saved'), resourceId: 1 }], [local]);
        const modal = within(await screen.findByRole('dialog'));
        const first = within(modal.getByRole('group', { name: /\(Cites\)/ }));
        const second = within(modal.getByRole('group', { name: /\(References\)/ }));
        await user.click(first.getByRole('radio', { name: /CSV.*First CSV/ }));
        await user.click(second.getByRole('radio', { name: /CSV.*Second CSV/ }));
        expect(first.getByRole('checkbox', { name: /Catalogue 11/ })).toBeDisabled();
        expect(first.queryByText(/Unsaved/)).not.toBeInTheDocument();
        expect(second.queryByRole('checkbox')).not.toBeInTheDocument();
        expect(second.queryByRole('radio', { name: /Saved/ })).not.toBeInTheDocument();
        await user.click(modal.getByRole('button', { name: /Import 2/ }));
        expect(onImport).toHaveBeenCalledWith([rows[0], { ...rows[1], review: { clientId: 'original', targets: [] } }]);
    });
});

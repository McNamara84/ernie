import '@testing-library/jest-dom/vitest';

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RelatedWorkEditorEntry, UrlLabelOccurrence } from '@/components/curation/fields/related-work/types';
import UrlLabelReview from '@/components/curation/fields/related-work/url-label-review';
import type { RelatedIdentifierFormData } from '@/types';

const url = 'https://example.org/Archive';
const row: RelatedIdentifierFormData = { identifier: url, identifierType: 'URL', relationType: 'Cites' };
const occurrence = (id: number, label: string | null): UrlLabelOccurrence => ({
    id,
    resourceId: id + 10,
    identifier: url,
    resourceTitle: 'Catalogue ' + id,
    relationType: 'References',
    label,
    token: 'proof-' + id,
});

function setup(rows: RelatedIdentifierFormData[], matches: UrlLabelOccurrence[], entries: RelatedWorkEditorEntry[] = []) {
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: { occurrences: matches, nextCursor: null } });
    const onImport = vi.fn();
    const onClose = vi.fn();
    render(<UrlLabelReview rows={rows} entries={entries} resourceId={1} onImport={onImport} onClose={onClose} />);
    return { user: userEvent.setup(), onImport, onClose, post };
}

afterEach(() => vi.restoreAllMocks());

describe('URL label review', () => {
    it.each([undefined, 'Stored text'])('adopts an unambiguous stored label with a visible message for CSV label %s', async (citationLabel) => {
        const { user, onImport } = setup([{ ...row, citationLabel }], [occurrence(1, 'Stored text'), occurrence(2, 'Stored text')]);
        expect(await screen.findByText('Stored label: Stored text')).toBeVisible();
        expect(screen.queryByRole('dialog')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Import 1 Item' }));
        expect(onImport).toHaveBeenCalledWith([{ ...row, citationLabel: 'Stored text' }]);
    });

    it('requires an explicit choice even when one of several stored labels matches the CSV', async () => {
        const { user, onImport } = setup([{ ...row, citationLabel: 'Matched' }], [occurrence(1, 'Matched'), occurrence(2, 'Other')]);
        const modal = within(await screen.findByRole('dialog'));
        expect(modal.getByRole('button', { name: /Import 1/ })).toBeDisabled();
        await user.click(modal.getByRole('radio', { name: /CSV.*Matched/ }));
        expect(modal.getByRole('checkbox', { name: /Catalogue 2/ })).not.toBeChecked();
        await user.click(modal.getByRole('checkbox', { name: /Catalogue 2/ }));
        await user.click(modal.getByRole('button', { name: /Import 1/ }));
        expect(onImport).toHaveBeenCalledWith([{ ...row, citationLabel: 'Matched', review: { targets: [occurrence(2, 'Other')] } }]);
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
        expect(screen.getAllByRole('radio', { name: /Last page/ })).toHaveLength(2);
        expect(post.mock.calls.map((call) => call[1])).toEqual([
            { urls: [url], after: 0 },
            { urls: [url], after: 0 },
            { urls: [url], after: 10 },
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

    it('requires conflicting selections on the same local card to be resolved before importing', async () => {
        const local: RelatedWorkEditorEntry = {
            clientId: 'original',
            data: { id: 11, identifier: url, identifier_type: 'URL', relation_type: 'Cites', citation_label: 'Unsaved', position: 0 },
        };
        const rows: RelatedIdentifierFormData[] = [
            { ...row, citationLabel: 'First CSV' },
            { ...row, relationType: 'References', citationLabel: 'Second CSV' },
        ];
        const { user, onImport } = setup(rows, [{ ...occurrence(11, 'Saved'), resourceId: 1, relationType: 'Cites' }], [local]);
        const modal = within(await screen.findByRole('dialog'));
        const first = within(modal.getByRole('group', { name: /\(Cites\)/ }));
        const second = within(modal.getByRole('group', { name: /\(References\)/ }));
        await user.click(first.getByRole('radio', { name: /CSV.*First CSV/ }));
        await user.click(second.getByRole('radio', { name: /CSV.*Second CSV/ }));
        const target = second.getByRole('checkbox', { name: /Current card: Unsaved/ });
        await user.click(target);
        expect(modal.getByRole('alert')).toHaveTextContent('Choose one label');
        expect(modal.getByRole('button', { name: /Import 2/ })).toBeDisabled();
        await user.click(target);
        await user.click(modal.getByRole('button', { name: /Import 2/ }));
        expect(onImport).toHaveBeenCalledWith([{ ...rows[0], review: { clientId: 'original', targets: [] } }, rows[1]]);
    });
});

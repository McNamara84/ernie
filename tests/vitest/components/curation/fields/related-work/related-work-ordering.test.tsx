import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { act, fireEvent, render, screen, waitFor, within } from '@tests/vitest/utils/render';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import RelatedWorkField from '@/components/curation/fields/related-work/related-work-field';
import { useRelatedWorkEditor } from '@/hooks/use-related-work-editor';
import type { RelatedIdentifier } from '@/types';

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

function work(identifier: string, citation_label: string | null): RelatedIdentifier {
    return { identifier, identifier_type: 'ARK', relation_type: 'Cites', citation_label };
}

function Editor({ initial, incoming = [], saved = true }: { initial: RelatedIdentifier[]; incoming?: RelatedIdentifier[]; saved?: boolean }) {
    const editor = useRelatedWorkEditor(initial, saved);
    const [open, setOpen] = useState(true);
    return (
        <>
            <button onClick={() => setOpen((value) => !value)}>Toggle section</button>
            <button onClick={() => editor.mergeImported(incoming)}>Import metadata</button>
            <output data-testid="stored-data">{JSON.stringify(editor.relatedWorks)}</output>
            <output data-testid="pending-updates">{JSON.stringify(editor.pendingLabelUpdates)}</output>
            {open && <RelatedWorkField resourceId={1} entries={editor.entries} displayEntries={editor.displayEntries} onChange={editor.setEntries} />}
        </>
    );
}

function stored(): RelatedIdentifier[] {
    return JSON.parse(screen.getByTestId('stored-data').textContent!);
}

function identifiers(): string[] {
    return screen.getAllByTestId(/related-work-\d+-identifier-input/).map((input) => (input as HTMLInputElement).value);
}

describe('Related Work display and edit integration', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('edits and deletes the correct canonical rows and preserves surviving input identity', () => {
        const initial = [
            { ...work('ark:/z', 'Zulu'), id: 30, source: 'relation_suggestion_assistant' as const },
            { ...work('ark:/a', 'Alpha'), id: 10 },
            { ...work('ark:/b', 'Beta'), id: 20 },
        ];
        render(<Editor initial={initial} />);
        expect(identifiers()).toEqual(['ark:/a', 'ark:/b', 'ark:/z']);
        expect(screen.queryByRole('button', { name: /Reorder related work/i })).not.toBeInTheDocument();

        const rows = screen.getAllByRole('listitem');
        fireEvent.change(within(rows[0]).getByRole('textbox', { name: 'Citation label' }), { target: { value: 'ZZZ edited' } });
        expect(identifiers()).toEqual(['ark:/a', 'ark:/b', 'ark:/z']);
        expect(stored().map(({ id, citation_label }) => ({ id, citation_label }))).toEqual([
            { id: 30, citation_label: 'Zulu' },
            { id: 10, citation_label: 'ZZZ edited' },
            { id: 20, citation_label: 'Beta' },
        ]);

        const survivingInput = within(rows[2]).getByRole('textbox', { name: 'Citation label' });
        survivingInput.focus();
        fireEvent.click(within(rows[1]).getByRole('button', { name: /Remove related work/ }));
        expect(identifiers()).toEqual(['ark:/a', 'ark:/z']);
        expect(within(screen.getAllByRole('listitem')[1]).getByRole('textbox', { name: 'Citation label' })).toBe(survivingInput);
        expect(survivingInput).toHaveFocus();
        expect(stored().map(({ id }) => id)).toEqual([30, 10]);
        expect(stored()[0].source).toBe('relation_suggestion_assistant');
    });

    it('appends new empty cards and preview imports without sorting again after collapse', () => {
        render(
            <Editor
                initial={[work('ark:/z', 'Zulu'), work('ark:/a', 'Alpha')]}
                incoming={[work('ark:/new-z', 'Zulu'), work('ark:/new-a', 'Alpha')]}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Add Related Work' }));
        expect(identifiers()).toEqual(['ark:/a', 'ark:/z', '']);
        fireEvent.change(screen.getByTestId('related-work-2-identifier-input'), { target: { value: 'ark:/manual' } });
        fireEvent.change(screen.getAllByRole('textbox', { name: 'Citation label' })[2], { target: { value: 'AAA' } });
        fireEvent.click(screen.getByRole('button', { name: 'Import metadata' }));
        const expected = ['ark:/a', 'ark:/z', 'ark:/manual', 'ark:/new-z', 'ark:/new-a'];
        expect(identifiers()).toEqual(expected);
        fireEvent.click(screen.getByRole('button', { name: 'Toggle section' }));
        expect(screen.queryByRole('list', { name: 'Related works' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Toggle section' }));
        expect(identifiers()).toEqual(expected);
        expect(stored().map(({ identifier }) => identifier)).toEqual(['ark:/z', 'ark:/a', 'ark:/manual', 'ark:/new-z', 'ark:/new-a']);
    });

    it('appends real CSV rows in file order and preserves that view after reopening the section', async () => {
        render(<Editor initial={[work('ark:/z', 'Zulu'), work('ark:/a', 'Alpha')]} />);
        fireEvent.click(screen.getByRole('button', { name: 'Import from CSV' }));
        const file = new File([], 'works.csv', { type: 'text/csv' });
        Object.defineProperty(file, 'text', {
            value: async () => 'identifier,identifier_type,relation_type\nark:/new-z,ARK,References\nark:/new-a,ARK,Cites',
        });
        fireEvent.change(document.getElementById('csv-upload')!, { target: { files: [file] } });
        await waitFor(() => expect(screen.getByRole('button', { name: /Import 2/ })).toBeEnabled());
        fireEvent.click(screen.getByRole('button', { name: /Import 2/ }));
        expect(identifiers()).toEqual(['ark:/a', 'ark:/z', 'ark:/new-z', 'ark:/new-a']);
        expect(stored().map(({ identifier }) => identifier)).toEqual(['ark:/z', 'ark:/a', 'ark:/new-z', 'ark:/new-a']);
        fireEvent.click(screen.getByRole('button', { name: 'Toggle section' }));
        fireEvent.click(screen.getByRole('button', { name: 'Toggle section' }));
        expect(identifiers()).toEqual(['ark:/a', 'ark:/z', 'ark:/new-z', 'ark:/new-a']);
    });

    it('applies a pending label to current parent state after unmount without reverting imports or other edits', async () => {
        let resolve!: (response: Response) => void;
        vi.stubGlobal(
            'fetch',
            vi.fn(
                () =>
                    new Promise<Response>((done) => {
                        resolve = done;
                    }),
            ),
        );
        render(
            <Editor
                initial={[work('ark:/b', 'Beta'), { ...work('10.5880/pending', null), identifier_type: 'DOI' }]}
                incoming={[work('ark:/new', 'AAA')]}
            />,
        );
        fireEvent.blur(screen.getByTestId('related-work-0-identifier-input'));
        expect(within(screen.getAllByRole('listitem')[0]).getByText(/Resolving citation label/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Toggle section' }));
        fireEvent.click(screen.getByRole('button', { name: 'Import metadata' }));
        fireEvent.click(screen.getByRole('button', { name: 'Toggle section' }));
        fireEvent.change(screen.getAllByRole('textbox', { name: 'Citation label' })[1], { target: { value: 'Zulu edited while waiting' } });
        await act(async () => resolve(new Response(JSON.stringify({ citation: 'Alpha resolved' }))));
        expect(stored().map(({ citation_label }) => citation_label)).toEqual(['Zulu edited while waiting', 'Alpha resolved', 'AAA']);
        expect(identifiers()).toEqual(['10.5880/pending', 'ark:/b', 'ark:/new']);
    });

    it.each(['label', 'relation type'])('updates only the matching card and keeps external selections until its %s changes', async (field) => {
        const url = 'https://example.org/catalogue';
        const matches = [
            { id: 8, resourceId: 1, resourceTitle: 'Open record', identifier: url, relationType: 'References', label: 'Second old', token: 'local' },
            { id: 9, resourceId: 2, resourceTitle: 'Other record', identifier: url, relationType: 'Cites', label: 'Other old', token: 'external' },
        ];
        const lookup = mockApi.post.mockResolvedValue({ occurrences: matches, nextCursor: null });
        try {
            render(
                <Editor
                    saved={false}
                    initial={[
                        { ...work(' ' + url + ' ', 'First old'), identifier_type: 'URL', id: 7, citation_proof: 'previous' },
                        { ...work(url, 'Second old'), identifier_type: 'URL', relation_type: 'References', id: 8 },
                    ]}
                />,
            );
            fireEvent.click(screen.getByRole('button', { name: /import from csv/i }));
            const file = new File([], 'labels.csv', { type: 'text/csv' });
            Object.defineProperty(file, 'text', { value: async () => 'identifier;relation_type;label\n' + url + ';Cites;CSV; label' });
            fireEvent.change(document.getElementById('csv-upload')!, { target: { files: [file] } });
            const dialog = within(await screen.findByRole('dialog'));
            fireEvent.click(dialog.getByRole('radio', { name: /CSV.*CSV; label/ }));
            expect(dialog.queryByRole('checkbox', { name: /Open record/ })).not.toBeInTheDocument();
            fireEvent.click(dialog.getByRole('checkbox', { name: /Other record/ }));
            fireEvent.click(dialog.getByRole('button', { name: /Import 1/ }));
            expect(stored().map(({ id, position, citation_label, citation_proof }) => [id, position, citation_label, citation_proof])).toEqual([
                [7, 0, 'CSV; label', undefined],
                [8, 1, 'Second old', undefined],
            ]);
            fireEvent.click(screen.getByRole('button', { name: 'Toggle section' }));
            fireEvent.click(screen.getByRole('button', { name: 'Toggle section' }));
            lookup.mockResolvedValue({
                occurrences: [matches[0], { ...matches[1], label: 'Edited since import', token: 'refreshed' }],
                nextCursor: null,
            });
            fireEvent.click(screen.getByRole('button', { name: 'Review pending updates' }));
            const reopened = within(await screen.findByRole('dialog'));
            expect(lookup.mock.lastCall?.[1]).toEqual({ urls: [url], after: 0 });
            expect(reopened.getByRole('radio', { name: /CSV.*CSV; label/ })).toBeChecked();
            expect(reopened.getByRole('checkbox', { name: /Other record.*Edited since import/ })).toBeChecked();
            fireEvent.click(reopened.getByRole('button', { name: /Import 1/ }));
            expect(JSON.parse(screen.getByTestId('pending-updates').textContent!)).toEqual([{ sourceIndex: 0, token: 'refreshed' }]);
            if (field === 'label') {
                fireEvent.change(screen.getAllByRole('textbox', { name: 'Citation label' })[0], { target: { value: 'Edited again' } });
            } else {
                const user = userEvent.setup();
                await user.click(screen.getAllByRole('combobox', { name: 'Relation type' })[0]);
                await user.click(await screen.findByRole('option', { name: /^Documents/i }));
                expect(stored()[0]).toMatchObject({ relation_type: 'Documents', citation_label: 'CSV; label' });
            }
            expect(screen.queryByRole('button', { name: 'Review pending updates' })).not.toBeInTheDocument();
            expect(JSON.parse(screen.getByTestId('pending-updates').textContent!)).toEqual([]);
        } finally {
            lookup.mockRestore();
        }
    });

    it('can update a selected duplicate of the same URL and relation in the open resource', async () => {
        const url = 'https://example.org/duplicate';
        const duplicate = { ...work(url, 'Curated duplicate'), identifier_type: 'URL' as const, id: 8 };
        const card = { ...duplicate, id: 9, citation_label: 'Original' };
        const lookup = mockApi.post.mockResolvedValue({
            occurrences: [
                {
                    id: 8,
                    resourceId: 1,
                    resourceTitle: 'Open record',
                    identifier: url,
                    relationType: 'Cites',
                    label: 'Stored duplicate',
                    token: 'local',
                },
            ],
            nextCursor: null,
        });
        try {
            render(<Editor initial={[duplicate, card]} saved={false} />);
            fireEvent.click(screen.getByRole('button', { name: /import from csv/i }));
            const file = new File(['identifier,relation_type,label\n' + url + ',Cites,Replacement'], 'labels.csv', { type: 'text/csv' });
            fireEvent.change(document.getElementById('csv-upload')!, { target: { files: [file] } });
            const dialog = within(await screen.findByRole('dialog'));
            fireEvent.click(dialog.getByRole('radio', { name: /CSV.*Replacement/ }));
            fireEvent.click(dialog.getByRole('checkbox', { name: /Current card: Curated duplicate/ }));
            fireEvent.click(dialog.getByRole('button', { name: /Import 1/ }));
            expect(stored().map(({ id, citation_label }) => [id, citation_label])).toEqual([
                [8, 'Replacement'],
                [9, 'Replacement'],
            ]);
            expect(JSON.parse(screen.getByTestId('pending-updates').textContent!)).toEqual([]);
        } finally {
            lookup.mockRestore();
        }
    });

    it.each(['remove', 'replace identifier', 'edit label'])('does not overwrite a newer %s with a pending lookup', async (action) => {
        let resolve!: (response: Response) => void;
        vi.stubGlobal(
            'fetch',
            vi.fn(
                () =>
                    new Promise<Response>((done) => {
                        resolve = done;
                    }),
            ),
        );
        render(<Editor initial={[work('ark:/b', 'Beta'), { ...work('10.5880/pending', null), identifier_type: 'DOI' }]} />);
        fireEvent.blur(screen.getByTestId('related-work-0-identifier-input'));
        const first = within(screen.getAllByRole('listitem')[0]);
        if (action === 'remove') fireEvent.click(first.getByRole('button', { name: /Remove related work/ }));
        if (action === 'replace identifier')
            fireEvent.change(screen.getByTestId('related-work-0-identifier-input'), { target: { value: 'ark:/replacement' } });
        if (action === 'edit label') fireEvent.change(first.getByRole('textbox', { name: 'Citation label' }), { target: { value: 'Manual label' } });
        await act(async () => resolve(new Response(JSON.stringify({ citation: 'Stale resolved label' }))));
        expect(stored().some(({ citation_label }) => citation_label === 'Stale resolved label')).toBe(false);
        expect(stored()[0]).toMatchObject(work('ark:/b', 'Beta'));
        if (action === 'remove') expect(stored()).toHaveLength(1);
        if (action === 'replace identifier') expect(stored()[1].identifier).toBe('ark:/replacement');
        if (action === 'edit label') expect(stored()[1].citation_label).toBe('Manual label');
    });
});

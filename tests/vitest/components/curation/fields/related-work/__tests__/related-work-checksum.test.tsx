import userEvent from '@testing-library/user-event';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { http, HttpResponse, server } from '@tests/vitest/helpers/msw-server';
import { render, screen, waitFor } from '@tests/vitest/utils/render';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import RelatedWorkAdvancedAdd from '@/components/curation/fields/related-work/related-work-advanced-add';
import RelatedWorkItem from '@/components/curation/fields/related-work/related-work-item';
import RelatedWorkList from '@/components/curation/fields/related-work/related-work-list';
import type { RelatedWorkEditorEntry } from '@/components/curation/fields/related-work/types';
import { clearIdentifierChecksumCache, IDENTIFIER_CHECKSUM_ENDPOINT } from '@/lib/identifier-checksum';
import type { IdentifierType, RelatedIdentifier } from '@/types';

const INVALID_ISBN = '978-0-306-40615-8';
const VALID_ISBN = '978-0-306-40615-7';
const INVALID_ISSN = '0378-5954';
const ISBN_MESSAGE = 'The ISBN check digit is wrong. Please verify the ISBN.';
const ISSN_MESSAGE = 'The ISSN check digit is wrong. Please verify the ISSN.';
const DRAFT_NOTE = 'Save Draft keeps this value, but Validate rejects it.';

type Item = { type: string; value: string };

/** Mocked endpoint: the two invalid fixtures are invalid, everything else valid. */
function installChecksumServer({ fail = false }: { fail?: boolean } = {}) {
    const requests: Item[][] = [];
    server.use(
        http.post(IDENTIFIER_CHECKSUM_ENDPOINT, async ({ request }) => {
            const { items } = (await request.json()) as { items: Item[] };
            requests.push(items);
            if (fail) return HttpResponse.json({ message: 'Too Many Attempts.' }, { status: 429 });
            return HttpResponse.json({
                results: items.map((item) =>
                    item.value === INVALID_ISBN
                        ? { type: item.type, status: 'invalid', core: '9780306406158', message: ISBN_MESSAGE }
                        : item.value === INVALID_ISSN
                          ? { type: item.type, status: 'invalid', core: '03785954', message: ISSN_MESSAGE }
                          : { type: item.type, status: 'valid', core: item.value, message: null },
                ),
            });
        }),
    );
    return requests;
}

function entry(clientId: string, identifier: string, identifierType: string): RelatedWorkEditorEntry {
    return { clientId, data: { identifier, identifier_type: identifierType, relation_type: 'Cites' } };
}

const settle = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 700));
    });

installCsrfFixture();

beforeEach(() => clearIdentifierChecksumCache());

describe('RelatedWorkAdvancedAdd check digit feedback', () => {
    const baseProps = {
        onIdentifierChange: vi.fn(),
        onIdentifierTypeChange: vi.fn(),
        relationType: 'References' as const,
        onRelationTypeChange: vi.fn(),
    };

    function renderAdvancedAdd(identifier: string, identifierType: IdentifierType, onAdd = vi.fn()) {
        render(<RelatedWorkAdvancedAdd {...baseProps} onAdd={onAdd} identifier={identifier} identifierType={identifierType} />);
        return onAdd;
    }

    it('shows a wrong ISBN check digit as a warning and keeps Add enabled', async () => {
        installChecksumServer();
        const user = userEvent.setup();
        const onAdd = renderAdvancedAdd(INVALID_ISBN, 'ISBN');

        const warning = await screen.findByText(`${ISBN_MESSAGE} ${DRAFT_NOTE}`, {}, { timeout: 3000 });
        expect(warning).toHaveAttribute('id', 'advanced-identifier-checksum');
        expect(screen.getByLabelText('Identifier')).toHaveAttribute('aria-describedby', 'advanced-identifier-checksum');
        expect(screen.getByLabelText('Identifier')).toHaveClass('border-yellow-500');
        expect(screen.queryByText(/Could not verify via API/)).not.toBeInTheDocument();

        const add = screen.getByRole('button', { name: 'Add' });
        expect(add).toBeEnabled();
        await user.click(add);
        expect(onAdd).toHaveBeenCalledWith({ identifier: INVALID_ISBN, identifierType: 'ISBN', relationType: 'References' });
    });

    it('keeps Add enabled while the check digit is being verified', () => {
        installChecksumServer();
        renderAdvancedAdd(VALID_ISBN, 'ISBN');

        expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    });

    it('confirms a correct check digit', async () => {
        installChecksumServer();
        renderAdvancedAdd(VALID_ISBN, 'ISBN');

        expect(await screen.findByText('✓ Check digit verified', {}, { timeout: 3000 })).toHaveAttribute('role', 'status');
        expect(screen.getByLabelText('Identifier')).toHaveClass('border-green-500');
    });

    it('warns without blocking when the check cannot be performed', async () => {
        installChecksumServer({ fail: true });
        renderAdvancedAdd(INVALID_ISSN, 'ISSN');

        expect(await screen.findByText('Could not verify the check digit', {}, { timeout: 3000 })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    });
});

describe('RelatedWorkItem check digit warning', () => {
    const item: RelatedIdentifier = { identifier: INVALID_ISBN, identifier_type: 'ISBN', relation_type: 'Cites' };

    it('shows the warning below the identifier and links it to the input', () => {
        render(
            <RelatedWorkItem
                item={item}
                index={2}
                onChange={vi.fn()}
                onRemove={vi.fn()}
                checksumState={{ status: 'invalid', message: ISBN_MESSAGE }}
            />,
        );

        const warning = screen.getByTestId('related-work-checksum-warning-2');
        expect(warning).toHaveTextContent(`${ISBN_MESSAGE} ${DRAFT_NOTE}`);
        expect(warning).toHaveAttribute('role', 'status');
        expect(screen.getByTestId('related-work-2-identifier-input')).toHaveAttribute('aria-describedby', 'related-work-2-checksum-warning');
        expect(screen.getByTestId('related-work-2-identifier-input')).toHaveClass('border-amber-500');
    });

    it.each([undefined, { status: 'valid' as const }, { status: 'checking' as const }, { status: 'unchecked' as const }])(
        'shows nothing for %o',
        (checksumState) => {
            render(<RelatedWorkItem item={item} index={0} onChange={vi.fn()} onRemove={vi.fn()} checksumState={checksumState} />);

            expect(screen.queryByTestId('related-work-checksum-warning-0')).not.toBeInTheDocument();
            expect(screen.getByTestId('related-work-0-identifier-input')).not.toHaveAttribute('aria-describedby');
        },
    );
});

describe('RelatedWorkList batch check digit verification', () => {
    const props = { onItemChange: vi.fn(), onRemove: vi.fn() };
    const loadedEntries = [
        entry('doi', '10.5880/abc', 'DOI'),
        entry('isbn-bad', INVALID_ISBN, 'ISBN'),
        entry('isbn-good', VALID_ISBN, 'ISBN'),
        entry('issn-bad', INVALID_ISSN, 'ISSN'),
        entry('url', 'https://example.org', 'URL'),
        entry('empty', '', 'ISBN'),
    ];

    it('checks all supported entries with one request and warns on the affected items', async () => {
        const requests = installChecksumServer();
        render(<RelatedWorkList entries={loadedEntries} {...props} />);

        expect(await screen.findByTestId('related-work-checksum-warning-1', {}, { timeout: 3000 })).toHaveTextContent(
            `${ISBN_MESSAGE} ${DRAFT_NOTE}`,
        );
        expect(screen.getByTestId('related-work-checksum-warning-3')).toHaveTextContent(`${ISSN_MESSAGE} ${DRAFT_NOTE}`);
        expect(screen.queryByTestId('related-work-checksum-warning-0')).not.toBeInTheDocument();
        expect(screen.queryByTestId('related-work-checksum-warning-2')).not.toBeInTheDocument();
        expect(screen.queryByTestId('related-work-checksum-warning-4')).not.toBeInTheDocument();
        expect(screen.queryByTestId('related-work-checksum-warning-5')).not.toBeInTheDocument();
        expect(requests).toHaveLength(1);
        expect(requests[0]).toHaveLength(3);
        expect(requests[0]).toEqual(
            expect.arrayContaining([
                { type: 'ISBN', value: INVALID_ISBN },
                { type: 'ISBN', value: VALID_ISBN },
                { type: 'ISSN', value: INVALID_ISSN },
            ]),
        );
    });

    it('does not request unchanged entries again when the list re-renders or changes', async () => {
        const requests = installChecksumServer();
        const { rerender } = render(<RelatedWorkList entries={loadedEntries} {...props} />);
        await screen.findByTestId('related-work-checksum-warning-1', {}, { timeout: 3000 });

        // New array, edited DOI, reordered checkable entries: no new request.
        rerender(<RelatedWorkList entries={[entry('doi', '10.5880/edited', 'DOI'), ...loadedEntries.slice(1).reverse()]} {...props} />);
        await settle();
        expect(requests).toHaveLength(1);
        expect(screen.getByTestId('related-work-checksum-warning-3')).toHaveTextContent(ISSN_MESSAGE);
        expect(screen.getByTestId('related-work-checksum-warning-5')).toHaveTextContent(ISBN_MESSAGE);

        rerender(<RelatedWorkList entries={[...loadedEntries, entry('upc', '036000291452', 'UPC')]} {...props} />);
        await waitFor(() => expect(requests).toHaveLength(2), { timeout: 3000 });
        expect(requests[1]).toEqual([{ type: 'UPC', value: '036000291452' }]);
    });

    it('warns that the check digit could not be verified when the request fails', async () => {
        installChecksumServer({ fail: true });
        render(<RelatedWorkList entries={loadedEntries.slice(0, 3)} {...props} />);

        expect(await screen.findByTestId('related-work-checksum-warning-1', {}, { timeout: 3000 })).toHaveTextContent(
            'Could not verify the check digit',
        );
        expect(screen.getByTestId('related-work-checksum-warning-2')).toHaveTextContent('Could not verify the check digit');
        expect(screen.queryByTestId('related-work-checksum-warning-0')).not.toBeInTheDocument();
    });

    it('does not send a request for lists without checkable entries', async () => {
        const requests = installChecksumServer();
        render(<RelatedWorkList entries={[entry('doi', '10.5880/abc', 'DOI'), entry('url', 'https://example.org', 'URL')]} {...props} />);

        await settle();
        expect(requests).toHaveLength(0);
    });
});

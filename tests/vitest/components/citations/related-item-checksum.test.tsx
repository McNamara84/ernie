import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { http, HttpResponse, server } from '@tests/vitest/helpers/msw-server';
import { act } from 'react';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CitationManagerModal } from '@/components/citations/CitationManagerModal';
import { RelatedItemForm } from '@/components/citations/RelatedItemForm';
import { clearIdentifierChecksumCache, IDENTIFIER_CHECKSUM_ENDPOINT } from '@/lib/identifier-checksum';
import type { RelatedItem } from '@/types/related-item';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/components/user-feedback-dialog', () => ({ ResourceFeedbackButton: () => null }));

type Item = { type: string; value: string };

const INVALID_ISBN = '978-0-306-40615-8';
const INVALID_ORCID = '0000-0002-1825-0098';
const INVALID_ROR = 'https://ror.org/04z8jg395';
const MESSAGES: Record<string, string> = {
    ISBN: 'The ISBN check digit is wrong. Please verify the ISBN.',
    ORCID: 'The ORCID check digit is wrong. Please verify the ORCID.',
    ROR: 'The ROR check digit is wrong. Please verify the ROR ID.',
};

const resourceTypes = [{ value: 'Book', label: 'Book' }];
const relationTypes = [{ id: 1, slug: 'Cites', label: 'Cites' }];
const contributorTypes = [{ value: 'Editor', label: 'Editor' }];

/** The invalid fixtures are invalid, everything else is valid. */
function installChecksumServer({ status = 200 }: { status?: number } = {}) {
    const requests: Item[][] = [];
    server.use(
        http.post(IDENTIFIER_CHECKSUM_ENDPOINT, async ({ request }) => {
            const { items } = (await request.json()) as { items: Item[] };
            requests.push(items);
            if (status !== 200) return HttpResponse.json({}, { status });
            return HttpResponse.json({
                results: items.map((item) =>
                    [INVALID_ISBN, INVALID_ORCID, INVALID_ROR].includes(item.value)
                        ? { type: item.type, status: 'invalid', core: item.value, message: MESSAGES[item.type] }
                        : { type: item.type, status: 'valid', core: item.value, message: null },
                ),
            });
        }),
    );
    return requests;
}

const person = (overrides: Record<string, unknown> = {}) => ({
    name: 'Doe, Jane',
    name_type: 'Personal' as const,
    given_name: 'Jane',
    family_name: 'Doe',
    name_identifier: null,
    name_identifier_scheme: null,
    position: 0,
    affiliations: [],
    ...overrides,
});

const storedItem: RelatedItem = {
    id: 5,
    resource_id: 99,
    related_item_type: 'Book',
    relation_type_id: 1,
    identifier: INVALID_ISBN,
    identifier_type: 'ISBN',
    position: 0,
    titles: [{ title: 'A book', title_type: 'MainTitle', position: 0 }],
    creators: [
        person({
            name_identifier: INVALID_ORCID,
            name_identifier_scheme: 'ORCID',
            affiliations: [{ name: 'GFZ', affiliation_identifier: INVALID_ROR, scheme: 'ror' }],
        }),
        person({ name: 'Roe, Rick', name_identifier: '0000-0002-1825-0097', name_identifier_scheme: 'ORCID', position: 1 }),
    ],
    contributors: [
        { ...person({ name: 'Editor, Ed', name_identifier: INVALID_ORCID, name_identifier_scheme: 'orcid' }), contributor_type: 'Editor' },
    ],
};

function renderForm(initialValue: Partial<RelatedItem> = storedItem, serverErrors?: Record<string, string[]> | null) {
    return render(
        <RelatedItemForm
            initialValue={initialValue}
            resourceTypes={resourceTypes}
            relationTypes={relationTypes}
            contributorTypes={contributorTypes}
            onSubmit={vi.fn()}
            enableLookup={false}
            serverErrors={serverErrors}
        />,
    );
}

const settle = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 700));
    });

installCsrfFixture();

beforeEach(() => clearIdentifierChecksumCache());

describe('RelatedItemForm check digit warnings', () => {
    it('warns about a wrong check digit in the identifier with the plain server message', async () => {
        installChecksumServer();
        const user = userEvent.setup();
        renderForm({ titles: [{ title: 'A book', title_type: 'MainTitle', position: 0 }], position: 0 });

        await user.type(screen.getByPlaceholderText('DOI'), 'isbn');
        await user.type(screen.getByPlaceholderText('e.g. 10.1234/abcd'), INVALID_ISBN);

        const warning = await screen.findByTestId('related-item-identifier-checksum-warning', {}, { timeout: 3000 });
        expect(warning).toHaveTextContent(MESSAGES.ISBN);
        expect(warning).not.toHaveTextContent('Drafts');
    });

    it('does not check identifier types without a check digit', async () => {
        const requests = installChecksumServer();
        renderForm({ ...storedItem, identifier: '10.1234/abc', identifier_type: 'DOI', creators: [], contributors: [] });

        await settle();
        expect(requests).toHaveLength(0);
        expect(screen.queryByTestId('related-item-identifier-checksum-warning')).not.toBeInTheDocument();
    });

    it('checks creator and contributor identifiers in one request and marks the sections', async () => {
        const requests = installChecksumServer();
        const user = userEvent.setup();
        renderForm();

        const creatorsTrigger = await screen.findByRole('button', { name: /Creators \(2\).*Check identifiers/ }, { timeout: 3000 });
        expect(screen.getByRole('button', { name: /Contributors \(1\).*Check identifiers/ })).toBeInTheDocument();
        await waitFor(() => expect(requests.flat()).toHaveLength(4));
        expect(requests).toHaveLength(2);
        // One request for the identifier field and one batch for all people; the repeated ORCID is sent once.
        expect(requests.find((items) => items.length === 1)).toEqual([{ type: 'ISBN', value: INVALID_ISBN }]);
        expect(requests.find((items) => items.length === 3)).toEqual(
            expect.arrayContaining([
                { type: 'ORCID', value: INVALID_ORCID },
                { type: 'ROR', value: INVALID_ROR },
                { type: 'ORCID', value: '0000-0002-1825-0097' },
            ]),
        );

        await user.click(creatorsTrigger);
        expect(screen.getByTestId('related-item-creators-0-name-identifier-checksum-warning')).toHaveTextContent(
            `ORCID ${INVALID_ORCID}: ${MESSAGES.ORCID}`,
        );
        expect(screen.getByTestId('related-item-creators-0-affiliation-0-checksum-warning')).toHaveTextContent(
            `Affiliation GFZ (${INVALID_ROR}): ${MESSAGES.ROR}`,
        );
        expect(screen.queryByTestId('related-item-creators-1-name-identifier-checksum-warning')).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /Contributors \(1\)/ }));
        expect(screen.getByTestId('related-item-contributors-0-name-identifier-checksum-warning')).toHaveTextContent(MESSAGES.ORCID);
    });

    it('reports a failed check for a creator name identifier', async () => {
        installChecksumServer({ status: 503 });
        const user = userEvent.setup();
        renderForm({
            ...storedItem,
            identifier: null,
            identifier_type: null,
            creators: [person({ name_identifier: '0000000121032683', name_identifier_scheme: 'ISNI' })],
            contributors: [],
        });

        await user.click(await screen.findByRole('button', { name: /Creators \(1\).*Check identifiers/ }, { timeout: 3000 }));
        expect(screen.getByTestId('related-item-creators-0-name-identifier-checksum-warning')).toHaveTextContent(
            'ISNI 0000000121032683: Could not verify the check digit',
        );
    });

    it('shows 422 errors on the identifier and on creator and contributor identifiers', async () => {
        installChecksumServer();
        renderForm(storedItem, {
            identifier: [MESSAGES.ISBN],
            'creators.0.name_identifier': [MESSAGES.ORCID],
            'creators.0.affiliations.0.affiliation_identifier': [MESSAGES.ROR],
            'contributors.0.name_identifier': ['The ORCID of the editor is wrong.'],
        });

        // Sections with errors open automatically.
        expect(await screen.findByTestId('related-item-creators-0-name-identifier-error')).toHaveTextContent(MESSAGES.ORCID);
        expect(screen.getByTestId('related-item-creators-0-name-identifier-error')).toHaveAttribute('role', 'alert');
        expect(screen.getByTestId('related-item-creators-0-affiliation-0-error')).toHaveTextContent(MESSAGES.ROR);
        expect(screen.getByTestId('related-item-contributors-0-name-identifier-error')).toHaveTextContent('The ORCID of the editor is wrong.');

        const identifierSection = screen.getByPlaceholderText('e.g. 10.1234/abcd').closest('[data-slot="accordion-content"]') as HTMLElement;
        expect(within(identifierSection).getByText(MESSAGES.ISBN)).toBeInTheDocument();
        // The live hint does not repeat the server error.
        await settle();
        expect(screen.queryByTestId('related-item-identifier-checksum-warning')).not.toBeInTheDocument();
        expect(screen.queryByTestId('related-item-creators-0-name-identifier-checksum-warning')).not.toBeInTheDocument();
    });

    it('opens the titles section for title errors', async () => {
        installChecksumServer();
        renderForm({ ...storedItem, creators: [], contributors: [] }, { 'titles.0.title': ['The title is required.'], ignored: [] });

        expect(await screen.findByText('The title is required.')).toBeInTheDocument();
    });
});

describe('CitationManagerModal validation errors', () => {
    const base = '/resources/99/related-items';

    function renderModal() {
        return render(
            <CitationManagerModal
                open
                onOpenChange={() => {}}
                resourceId={99}
                resourceTypes={resourceTypes}
                relationTypes={relationTypes}
                contributorTypes={contributorTypes}
            />,
        );
    }

    it('shows the field errors of a 422 response and clears them when the form is left', async () => {
        installChecksumServer();
        server.use(
            http.get(base, () => HttpResponse.json({ data: [{ ...storedItem, creators: [], contributors: [] }] })),
            http.put(`${base}/5`, () =>
                HttpResponse.json(
                    {
                        message: `${MESSAGES.ISBN} (and 1 more error)`,
                        errors: { identifier: [MESSAGES.ISBN], 'creators.0.name_identifier': [MESSAGES.ORCID] },
                    },
                    { status: 422 },
                ),
            ),
        );
        const user = userEvent.setup();
        renderModal();

        await user.click(await screen.findByRole('button', { name: /Edit related item/i }));
        await user.click(screen.getByRole('button', { name: /^Save$/ }));

        const identifierSection = screen.getByPlaceholderText('e.g. 10.1234/abcd').closest('[data-slot="accordion-content"]') as HTMLElement;
        expect(await within(identifierSection).findByText(MESSAGES.ISBN)).toBeInTheDocument();
        expect(toast.error).toHaveBeenCalledWith(`${MESSAGES.ISBN} (and 1 more error)`);

        await user.click(screen.getByRole('button', { name: /^Cancel$/ }));
        await user.click(await screen.findByRole('button', { name: /Edit related item/i }));
        expect(screen.queryByText(MESSAGES.ISBN, { selector: '[data-slot="form-message"]' })).not.toBeInTheDocument();
    });

    it('keeps the generic toast for errors without field details', async () => {
        installChecksumServer();
        server.use(
            http.get(base, () =>
                HttpResponse.json({ data: [{ ...storedItem, identifier: null, identifier_type: null, creators: [], contributors: [] }] }),
            ),
            http.put(`${base}/5`, () => HttpResponse.json({ message: 'Server Error' }, { status: 500 })),
        );
        const user = userEvent.setup();
        renderModal();

        await user.click(await screen.findByRole('button', { name: /Edit related item/i }));
        await user.click(screen.getByRole('button', { name: /^Save$/ }));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Server Error'));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it.each([
        ['without an errors object', { message: 'The given data was invalid.' }],
        ['with an errors list', { message: 'The given data was invalid.', errors: ['nope'] }],
        ['with empty messages', { message: 'The given data was invalid.', errors: { identifier: [] } }],
    ])('ignores a 422 response %s', async (_label, body) => {
        installChecksumServer();
        server.use(
            http.get(base, () => HttpResponse.json({ data: [] })),
            http.post(base, () => HttpResponse.json(body, { status: 422 })),
        );
        const user = userEvent.setup();
        render(
            <CitationManagerModal
                open
                onOpenChange={() => {}}
                resourceId={99}
                resourceTypes={[{ value: 'JournalArticle', label: 'Journal Article' }]}
                relationTypes={[{ id: 2, slug: 'IsSupplementTo', label: 'Is Supplement To' }]}
                contributorTypes={contributorTypes}
            />,
        );

        await user.click(await screen.findByRole('button', { name: /Add forthcoming publication/i }));
        await user.type(screen.getByPlaceholderText('Title'), 'Paper');
        await user.click(screen.getByRole('button', { name: /^Save$/ }));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The given data was invalid.'));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
});

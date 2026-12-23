import userEvent from '@testing-library/user-event';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { http, HttpResponse, server } from '@tests/vitest/helpers/msw-server';
import { render, screen, waitFor, within } from '@tests/vitest/utils/render';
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

function renderForm(
    initialValue: Partial<RelatedItem> = storedItem,
    serverErrors?: Record<string, string[]> | null,
    onSubmit: (values: unknown) => void = vi.fn(),
) {
    return render(
        <RelatedItemForm
            initialValue={initialValue}
            resourceTypes={resourceTypes}
            relationTypes={relationTypes}
            contributorTypes={contributorTypes}
            onSubmit={onSubmit}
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
        // A flagged identifier gets an input, described by the warning.
        const orcidInput = screen.getByRole('textbox', { name: 'ORCID of Doe, Jane' });
        expect(orcidInput).toHaveValue(INVALID_ORCID);
        expect(orcidInput).toHaveAttribute('aria-describedby', 'related-item-creators-0-name-identifier-message');
        expect(screen.getByTestId('related-item-creators-0-name-identifier-checksum-warning')).toHaveTextContent(MESSAGES.ORCID);
        expect(screen.getByRole('textbox', { name: 'ROR of affiliation GFZ' })).toHaveValue(INVALID_ROR);
        expect(screen.getByTestId('related-item-creators-0-affiliation-0-checksum-warning')).toHaveTextContent(MESSAGES.ROR);
        // Valid identifiers stay out of the way.
        expect(screen.queryByTestId('related-item-creators-1-name-identifier-checksum-warning')).not.toBeInTheDocument();
        expect(screen.queryByRole('textbox', { name: 'ORCID of Roe, Rick' })).not.toBeInTheDocument();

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
        expect(screen.getByTestId('related-item-creators-0-name-identifier-checksum-warning')).toHaveTextContent('Could not verify the check digit');
        expect(screen.getByRole('textbox', { name: 'ISNI of Doe, Jane' })).toHaveValue('0000000121032683');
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

    it('lets curators correct a flagged identifier and keeps the input while they type', async () => {
        installChecksumServer();
        const onSubmit = vi.fn();
        const user = userEvent.setup();
        renderForm({ ...storedItem, identifier: null, identifier_type: null, contributors: [] }, undefined, onSubmit);

        await user.click(await screen.findByRole('button', { name: /Creators \(2\).*Check identifiers/ }, { timeout: 3000 }));
        const orcidInput = screen.getByRole('textbox', { name: 'ORCID of Doe, Jane' });

        await user.clear(orcidInput);
        await settle();
        expect(screen.getByRole('textbox', { name: 'ORCID of Doe, Jane' })).toHaveValue('');
        expect(screen.getByRole('button', { name: 'Remove ORCID of Doe, Jane' })).toBeDisabled();

        await user.type(orcidInput, '0000-0002-1825-0097');
        await settle();
        expect(screen.queryByTestId('related-item-creators-0-name-identifier-checksum-warning')).not.toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'ORCID of Doe, Jane' })).toHaveValue('0000-0002-1825-0097');

        await user.click(screen.getByRole('button', { name: /^Save$/ }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0][0].creators[0]).toMatchObject({
            name: 'Doe, Jane',
            name_identifier: '0000-0002-1825-0097',
            name_identifier_scheme: 'ORCID',
        });
    });

    it('removes a flagged identifier without removing the person or the affiliation', async () => {
        installChecksumServer();
        const onSubmit = vi.fn();
        const user = userEvent.setup();
        renderForm({ ...storedItem, identifier: null, identifier_type: null, contributors: [] }, undefined, onSubmit);

        await user.click(await screen.findByRole('button', { name: /Creators \(2\).*Check identifiers/ }, { timeout: 3000 }));
        await user.click(screen.getByRole('button', { name: 'Remove ORCID of Doe, Jane' }));
        await user.click(screen.getByRole('button', { name: 'Remove ROR of affiliation GFZ' }));
        await settle();

        expect(screen.queryByTestId('related-item-creators-0-name-identifier-checksum-warning')).not.toBeInTheDocument();
        expect(screen.queryByTestId('related-item-creators-0-affiliation-0-checksum-warning')).not.toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'ROR of affiliation GFZ' })).toHaveValue('');
        expect(screen.getByRole('button', { name: /^Creators \(2\)$/ })).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /^Save$/ }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const [jane, rick] = onSubmit.mock.calls[0][0].creators;
        expect(jane).toMatchObject({ name: 'Doe, Jane', name_identifier: null });
        expect(jane.affiliations).toEqual([expect.objectContaining({ name: 'GFZ', affiliation_identifier: null })]);
        expect(rick).toMatchObject({ name: 'Roe, Rick', name_identifier: '0000-0002-1825-0097' });
    });

    it('clears a server error as soon as the identifier is edited', async () => {
        installChecksumServer();
        const user = userEvent.setup();
        renderForm({ ...storedItem, identifier: null, identifier_type: null, contributors: [] }, { 'creators.0.name_identifier': [MESSAGES.ORCID] });

        const input = await screen.findByRole('textbox', { name: 'ORCID of Doe, Jane' });
        expect(input).toHaveAttribute('aria-invalid', 'true');
        expect(screen.getByTestId('related-item-creators-0-name-identifier-error')).toHaveTextContent(MESSAGES.ORCID);

        await user.clear(input);
        expect(screen.queryByTestId('related-item-creators-0-name-identifier-error')).not.toBeInTheDocument();
        expect(input).toHaveAttribute('aria-invalid', 'false');
        // The live check takes over for the edited value.
        await user.type(input, INVALID_ORCID);
        await settle();
        expect(screen.getByTestId('related-item-creators-0-name-identifier-checksum-warning')).toHaveTextContent(MESSAGES.ORCID);
    });

    it.each([
        ['the error of a removed creator does not move to the next one', 'creators.0.name_identifier', 'Remove creator 1', null],
        ['an error moves with its creator when a row above is removed', 'creators.1.name_identifier', 'Remove creator 1', 'Rick has a wrong ORCID.'],
    ])('%s', async (_label, errorKey, removeLabel, expectedError) => {
        installChecksumServer();
        const user = userEvent.setup();
        renderForm(
            {
                ...storedItem,
                identifier: null,
                identifier_type: null,
                creators: [
                    person({ name_identifier: '0000-0001-5109-3700', name_identifier_scheme: 'ORCID' }),
                    person({ name: 'Roe, Rick', name_identifier: '0000-0002-1825-0097', name_identifier_scheme: 'ORCID', position: 1 }),
                ],
                contributors: [],
            },
            { [errorKey]: [errorKey.startsWith('creators.1') ? 'Rick has a wrong ORCID.' : 'Jane has a wrong ORCID.'] },
        );

        await screen.findByTestId(`related-item-${errorKey.replace(/\.name_identifier$/, '').replace('.', '-')}-name-identifier-error`);
        await user.click(screen.getByRole('button', { name: removeLabel }));

        expect(screen.getByRole('button', { name: /^Creators \(1\)/ })).toBeInTheDocument();
        if (expectedError === null) {
            expect(screen.queryByTestId('related-item-creators-0-name-identifier-error')).not.toBeInTheDocument();
            expect(screen.queryByRole('textbox', { name: 'ORCID of Roe, Rick' })).not.toBeInTheDocument();
            expect(screen.queryByText('Check identifiers')).not.toBeInTheDocument();
        } else {
            expect(screen.getByTestId('related-item-creators-0-name-identifier-error')).toHaveTextContent(expectedError);
            expect(screen.getByRole('textbox', { name: 'ORCID of Roe, Rick' })).toHaveValue('0000-0002-1825-0097');
        }
    });

    it('drops the errors of creators that a DOI lookup replaces', async () => {
        installChecksumServer();
        server.use(
            http.get('/api/v1/citation-lookup', () =>
                HttpResponse.json({
                    source: 'crossref',
                    identifier: '10.1234/x',
                    identifier_type: 'DOI',
                    title: 'Autofilled Title',
                    creators: [{ name: 'Moe, Max', name_type: 'Personal', name_identifier: '0000-0002-1825-0097', name_identifier_scheme: 'ORCID' }],
                }),
            ),
        );
        const user = userEvent.setup();
        render(
            <RelatedItemForm
                initialValue={{ ...storedItem, identifier: '10.1234/x', identifier_type: 'DOI', contributors: [] }}
                resourceTypes={resourceTypes}
                relationTypes={relationTypes}
                contributorTypes={contributorTypes}
                onSubmit={vi.fn()}
                serverErrors={{ 'creators.0.name_identifier': [MESSAGES.ORCID] }}
            />,
        );

        expect(await screen.findByTestId('related-item-creators-0-name-identifier-error')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /Look up DOI metadata/i }));

        expect(await screen.findByRole('button', { name: /^Creators \(1\)$/ }, { timeout: 3000 })).toBeInTheDocument();
        expect(screen.queryByTestId('related-item-creators-0-name-identifier-error')).not.toBeInTheDocument();
        expect(screen.queryByRole('textbox', { name: 'ORCID of Moe, Max' })).not.toBeInTheDocument();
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

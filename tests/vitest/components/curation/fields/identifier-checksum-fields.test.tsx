import { createTagifyMock } from '@test-helpers/tagify-mock';
import { installCsrfFixture } from '@tests/vitest/helpers/csrf-fixture';
import { http, HttpResponse, server } from '@tests/vitest/helpers/msw-server';
import { fireEvent, render, screen, waitFor } from '@tests/vitest/utils/render';
import { act, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FundingReferenceItem } from '@/components/curation/fields/funding-reference/funding-reference-item';
import type { FundingReferenceEntry } from '@/components/curation/fields/funding-reference/types';
import { IdentifierChecksumHint } from '@/components/curation/fields/identifier-checksum-hint';
import { RorCatalogContext, RorInputFeedback } from '@/components/curation/fields/ror-input-feedback';
import { TagInputField } from '@/components/curation/fields/tag-input-field';
import { RorInputDraftContext, useRorInputDrafts } from '@/hooks/use-ror-input-drafts';
import { clearIdentifierChecksumCache, IDENTIFIER_CHECKSUM_ENDPOINT } from '@/lib/identifier-checksum';
import { indexRorSuggestions } from '@/lib/ror-input';
import type { AffiliationTag } from '@/types/affiliations';

vi.mock('@yaireo/tagify', () => createTagifyMock());

type Item = { type: string; value: string };

const KNOWN_ROR = 'https://ror.org/04z8jg394';
const TYPO_ROR = 'https://ror.org/04z8jg395';
const ROR_MESSAGE = 'The ROR check digit is wrong. Please verify the ROR ID.';
const ISNI_MESSAGE = 'The ISNI check digit is wrong. Please verify the ISNI.';
const DRAFT_NOTE = 'Save Draft keeps this value, but Validate rejects it.';

/** Every value is reported as invalid with the type's message; status 500 simulates an outage. */
function installChecksumServer({ status = 200 }: { status?: number } = {}) {
    const requests: Item[][] = [];
    server.use(
        http.post(IDENTIFIER_CHECKSUM_ENDPOINT, async ({ request }) => {
            const { items } = (await request.json()) as { items: Item[] };
            requests.push(items);
            if (status !== 200) return HttpResponse.json({}, { status });
            return HttpResponse.json({
                results: items.map((item) => ({
                    type: item.type,
                    status: 'invalid',
                    core: item.value,
                    message: item.type === 'ROR' ? ROR_MESSAGE : ISNI_MESSAGE,
                })),
            });
        }),
    );
    return requests;
}

const settle = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 700));
    });

installCsrfFixture();

beforeEach(() => clearIdentifierChecksumCache());

describe('IdentifierChecksumHint', () => {
    it('renders nothing unless the check digit is wrong or could not be checked', () => {
        const { container, rerender } = render(<IdentifierChecksumHint id="hint" state={{ status: 'valid' }} />);
        expect(container).toBeEmptyDOMElement();

        rerender(<IdentifierChecksumHint id="hint" state={{ status: 'checking' }} />);
        expect(container).toBeEmptyDOMElement();

        rerender(<IdentifierChecksumHint id="hint" state={{ status: 'error' }} data-testid="hint" />);
        expect(screen.getByTestId('hint')).toHaveTextContent('Could not verify the check digit');
    });

    it('names the value and adds the draft note on request', () => {
        render(
            <IdentifierChecksumHint id="hint" state={{ status: 'invalid', message: ISNI_MESSAGE }} label="ISNI 0000" draftHint className="mt-4" />,
        );

        const hint = screen.getByRole('status');
        expect(hint).toHaveAttribute('id', 'hint');
        expect(hint).toHaveClass('text-amber-700', 'mt-4');
        expect(hint).toHaveTextContent(`ISNI 0000: ${ISNI_MESSAGE} ${DRAFT_NOTE}`);
    });
});

describe('Manual ROR input', () => {
    const index = indexRorSuggestions([{ value: 'GFZ', rorId: KNOWN_ROR, searchTerms: [] }]);
    const feedbackProps = { open: true, onSelect: vi.fn(), onDiscard: vi.fn() };

    it('checks a typed ROR ID that is not in the local directory and shows the plain server message', async () => {
        const requests = installChecksumServer();
        render(<RorInputFeedback id="aff" text="Custom (04z8jg395)" index={index} {...feedbackProps} />);

        const warning = await screen.findByTestId('aff-ror-checksum-warning', {}, { timeout: 3000 });
        expect(warning).toHaveTextContent(ROR_MESSAGE);
        expect(warning).not.toHaveTextContent('Drafts');
        expect(warning.closest('#aff-ror-feedback')).not.toBeNull();
        expect(requests).toEqual([[{ type: 'ROR', value: TYPO_ROR }]]);
        expect(screen.getByText('ROR ID not found in the local directory.')).toBeInTheDocument();
    });

    it.each([
        ['an ID from the local directory', '04z8jg394', false],
        ['a plain name', 'Potsdam University', false],
        ['malformed input', 'https://ror.org/bad', false],
        ['any input while the directory loads', '04z8jg395', true],
    ])('does not check %s', async (_label, text, isLoading) => {
        const requests = installChecksumServer();
        render(<RorInputFeedback id="aff" text={text} index={index} isLoading={isLoading} {...feedbackProps} />);

        await settle();
        expect(requests).toHaveLength(0);
        expect(screen.queryByTestId('aff-ror-checksum-warning')).not.toBeInTheDocument();
    });

    it('warns in author affiliations when a typed ROR ID has a wrong check digit', async () => {
        installChecksumServer();

        function Harness() {
            const [tags, setTags] = useState<AffiliationTag[]>([]);
            const drafts = useRorInputDrafts();
            const suggestions = [{ value: 'GFZ', rorId: KNOWN_ROR, searchTerms: [] }];
            return (
                <RorInputDraftContext.Provider value={drafts}>
                    <RorCatalogContext.Provider value={{ index: indexRorSuggestions(suggestions), suggestions, isLoading: false, error: null }}>
                        <TagInputField
                            id="author-1-affiliations"
                            label="Affiliations"
                            value={tags}
                            onChange={({ tags: next }) => setTags(next)}
                            ror={{ suggestions, section: 'authors' }}
                        />
                    </RorCatalogContext.Provider>
                </RorInputDraftContext.Provider>
            );
        }

        render(<Harness />);
        const input = document.querySelector('.tagify__input') as HTMLElement;
        input.textContent = '04z8jg395';
        fireEvent.input(input);

        expect(await screen.findByTestId('author-1-affiliations-ror-checksum-warning', {}, { timeout: 3000 })).toHaveTextContent(ROR_MESSAGE);
    });
});

describe('Funding reference identifier check digits', () => {
    const baseFunding: FundingReferenceEntry = {
        id: 'fund',
        funderName: 'Funder',
        funderIdentifier: '',
        funderIdentifierType: null,
        awardNumber: '',
        awardUri: '',
        awardTitle: '',
        isExpanded: false,
    };

    function renderFunding(funding: Partial<FundingReferenceEntry>, index = 0) {
        return render(
            <FundingReferenceItem
                funding={{ ...baseFunding, ...funding }}
                index={index}
                canRemove
                rorFunders={[{ prefLabel: 'GFZ', rorId: KNOWN_ROR, otherLabel: [] }]}
                onFieldsChange={vi.fn()}
                onFunderNameChange={vi.fn()}
                onAwardNumberChange={vi.fn()}
                onAwardUriChange={vi.fn()}
                onAwardTitleChange={vi.fn()}
                onToggleExpanded={vi.fn()}
                onRemove={vi.fn()}
            />,
        );
    }

    it.each([
        ['ISNI', 'https://isni.org/isni/0000000121032684', ISNI_MESSAGE],
        ['isni', '0000 0001 2103 2684', ISNI_MESSAGE],
        ['ROR', TYPO_ROR, ROR_MESSAGE],
    ])('warns under the field when a %s funder identifier has a wrong check digit', async (type, identifier, message) => {
        const requests = installChecksumServer();
        renderFunding({ funderIdentifier: identifier, funderIdentifierType: type }, 1);

        const warning = await screen.findByTestId('funding-reference-checksum-warning-1', {}, { timeout: 3000 });
        expect(warning).toHaveTextContent(`${message} ${DRAFT_NOTE}`);
        expect(warning).toHaveAttribute('id', 'fund-funder-identifier-checksum');
        expect(screen.getByRole('link')).toHaveAttribute('aria-describedby', 'fund-funder-identifier-checksum');
        expect(requests).toEqual([[{ type: type.toUpperCase(), value: identifier }]]);
    });

    it.each([
        ['ISNI', '0000000121032684', null, ISNI_MESSAGE],
        ['ISNI', 'https://isni.org/isni/0000000121032684', '', ISNI_MESSAGE],
        ['ROR', TYPO_ROR, '  ', ROR_MESSAGE],
    ])('detects a missing type like Validate and checks the %s %s', async (type, identifier, storedType, message) => {
        const requests = installChecksumServer();
        renderFunding({ funderIdentifier: identifier, funderIdentifierType: storedType });

        expect(await screen.findByTestId('funding-reference-checksum-warning-0', {}, { timeout: 3000 })).toHaveTextContent(message);
        expect(screen.getByRole('link')).toHaveTextContent(`${type}: ${identifier}`);
        expect(requests).toEqual([[{ type, value: identifier }]]);
    });

    it('treats an untyped ROR ID from the local directory as known', async () => {
        const requests = installChecksumServer();
        renderFunding({ funderIdentifier: KNOWN_ROR, funderIdentifierType: null });

        await settle();
        expect(requests).toHaveLength(0);
        expect(screen.getByRole('link')).toHaveTextContent(`ROR: ${KNOWN_ROR}`);
    });

    it('warns that the check could not be performed when the request fails', async () => {
        installChecksumServer({ status: 500 });
        renderFunding({ funderIdentifier: '0000000121032684', funderIdentifierType: 'ISNI' });

        expect(await screen.findByTestId('funding-reference-checksum-warning-0', {}, { timeout: 3000 })).toHaveTextContent(
            'Could not verify the check digit',
        );
    });

    it.each([
        ['a ROR ID from the local directory', KNOWN_ROR, 'ROR'],
        ['a Crossref Funder ID', 'https://doi.org/10.13039/501100001659', 'Crossref Funder ID'],
        ['a GRID ID', 'grid.23731.34', 'GRID'],
        ['a missing identifier', '', 'ISNI'],
        ['an untyped identifier that is neither ROR nor ISNI', 'funder-42', null],
        ['an untyped Crossref Funder ID', 'https://doi.org/10.13039/501100001659', ''],
    ])('does not check %s', async (_label, identifier, type) => {
        const requests = installChecksumServer();
        renderFunding({ funderIdentifier: identifier, funderIdentifierType: type });

        await settle();
        expect(requests).toHaveLength(0);
        expect(screen.queryByTestId('funding-reference-checksum-warning-0')).not.toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('link')?.getAttribute('aria-describedby') ?? null).toBeNull());
    });
});

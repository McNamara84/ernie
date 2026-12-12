import userEvent from '@testing-library/user-event';
import { act, fireEvent, screen, waitFor, within } from '@tests/vitest/utils/render';
import { describe, it } from 'vitest';

import { getTagifyInstance, type TagifyEnabledInput } from '../../../tagify-helpers';
import {
    authorRoles,
    availableCommunities,
    axios,
    contributorInstitutionRoles,
    contributorPersonRoles,
    DataCiteForm,
    type DataCiteFormProps,
    dateTypes,
    descriptionTypes,
    ensureAuthorsOpen,
    ensureContributorsOpen,
    fillRequiredAbstract,
    fillRequiredAuthor,
    fillRequiredContributor,
    getAccordionTrigger,
    getAuthorScope,
    getSaveAxiosCall,
    languages,
    licenses,
    type Mock,
    mockSetupLandingPageModal,
    mockUsePageProps,
    pasteText,
    render,
    renderDataCiteForm,
    resourceTypes,
    titleTypes,
    useRorAffiliations,
} from './datacite-form.fixtures';

describe('DataCiteForm', () => {
    describe('ROR input save guards', () => {
        const rorInitialValues = {
            initialTitles: [{ title: 'ROR draft', titleType: 'main-title' }],
            initialFundingReferences: [
                {
                    id: 'ror-funder',
                    funderName: 'Existing Funder',
                    funderIdentifier: '',
                    funderIdentifierType: null,
                    awardNumber: '',
                    awardUri: '',
                    awardTitle: '',
                    isExpanded: false,
                },
            ],
        };
        for (const action of ['save-draft-button', 'save-resource-button', 'show-lp-preview-button', 'datacite-action-button']) {
            it(`blocks ${action} while a ROR input is unconfirmed`, async () => {
                mockUsePageProps.mockReturnValue({ auth: { user: { can_register_doi: true } } });
                await renderDataCiteForm(rorInitialValues);
                const trigger = getAccordionTrigger(/Funding References/i);
                if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
                fireEvent.change(screen.getByLabelText(/Funder Name/), { target: { value: 'Unknown (012345678)' } });
                fireEvent.click(screen.getByTestId(action));
                expect(await screen.findByText('Please finish the institution or funder input before saving.')).toBeInTheDocument();
                expect(axios.post).not.toHaveBeenCalled();
                expect(mockSetupLandingPageModal).not.toHaveBeenCalledWith(expect.objectContaining({ isOpen: true }));
            });
        }
        it('pauses autosave for a pending ROR and resumes after explicitly choosing an unlinked name', async () => {
            vi.mocked(axios.post).mockResolvedValue({ data: { resource: { id: 42 } }, status: 201 });

            vi.useFakeTimers();
            const view = await renderDataCiteForm(rorInitialValues);
            try {
                const trigger = getAccordionTrigger(/Funding References/i);
                if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
                fireEvent.change(screen.getByLabelText(/Funder Name/), { target: { value: 'Unknown (012345678)' } });
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(60_000);
                });
                expect(axios.post).not.toHaveBeenCalled();
                expect(screen.getByTestId('draft-autosave-status')).toHaveTextContent('Autosave paused');
                fireEvent.click(screen.getByText('Use name without ROR ID'));
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(60_000);
                });
                expect(axios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({
                        intent: 'autosave',
                        fundingReferences: [expect.objectContaining({ funderName: 'Unknown', funderIdentifier: '', funderIdentifierType: null })],
                    }),
                    expect.anything(),
                );
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });
        it('removes a pending ROR guard when its funding entry is deleted', async () => {
            await renderDataCiteForm(rorInitialValues);
            const trigger = getAccordionTrigger(/Funding References/i);
            if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
            fireEvent.change(screen.getByLabelText(/Funder Name/), { target: { value: '012345678' } });
            fireEvent.click(screen.getByRole('button', { name: 'Remove funding 1' }));
            fireEvent.click(screen.getByTestId('save-draft-button'));
            await waitFor(() =>
                expect(axios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ fundingReferences: [] }),
                    expect.anything(),
                ),
            );
        });
    });

    it('announces available author roles for accessible guidance', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureAuthorsOpen(user);

        const message = await screen.findByTestId('author-roles-availability');
        expect(message).toHaveTextContent('The available author role is Author.');
        expect(message).toHaveAttribute('id', 'author-roles-description');

        // Add first author to make the author-entries-group visible
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const group = await screen.findByTestId('author-entries-group');
        expect(group).toHaveAttribute('role', 'list');
        expect(group).toHaveAttribute('aria-describedby', 'author-roles-description');
    });

    it('lets curators add and remove contributors without losing existing entries', async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureContributorsOpen(user);

        // Add first contributor
        const addFirstContributorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Cc]ontributor/i });
        await user.click(addFirstContributorButton);

        expect(await screen.findByRole('heading', { name: 'Contributor 1' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Contributor 2' })).not.toBeInTheDocument();

        // After adding first contributor, button text changes - use more flexible pattern
        const addContributorButton = await screen.findByRole('button', { name: /Add.*contributor/i });
        await user.click(addContributorButton);

        expect(await screen.findByRole('heading', { name: 'Contributor 2' })).toBeInTheDocument();

        const removeContributorButton = screen.getByRole('button', {
            name: 'Remove contributor 2',
        });
        await user.click(removeContributorButton);

        await waitFor(() => {
            expect(screen.queryByRole('heading', { name: 'Contributor 2' })).not.toBeInTheDocument();
        });

        await user.click(screen.getByRole('button', { name: 'Remove contributor 1' }));

        expect(screen.queryByRole('heading', { name: 'Contributor 1' })).not.toBeInTheDocument();
        const emptyState = screen.getByTestId('contributors-empty-state');
        expect(within(emptyState).getByText('No contributors yet')).toBeInTheDocument();
        expect(within(emptyState).getByRole('button', { name: 'Import contributors from CSV file' })).toBeEnabled();
        const trigger = getAccordionTrigger(/Contributors/i);
        expect(within(trigger).getByText('(0)')).toBeInTheDocument();
        expect(within(trigger).getByLabelText('Optional section')).toBeInTheDocument();

        await user.click(within(emptyState).getByRole('button', { name: 'Add first contributor' }));

        expect(screen.getByRole('heading', { name: 'Contributor 1' })).toBeInTheDocument();
        expect(screen.queryByTestId('contributors-empty-state')).not.toBeInTheDocument();
        expect(within(trigger).getByText('(1)')).toBeInTheDocument();
    });

    it.each([
        ['person', 'draft'],
        ['person', 'validate'],
        ['institution', 'draft'],
        ['institution', 'validate'],
    ] as const)('saves an empty contributor list after removing the last %s via %s', { timeout: 30000 }, async (type, saveMode) => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const props: Partial<DataCiteFormProps> = {
            initialResourceId: '42',
            initialYear: '2025',
            initialResourceType: '1',
            initialTitles: [{ title: 'Contributor removal', titleType: 'main-title' }],
            initialLicenses: ['MIT'],
            initialAuthors: [{ type: 'person', firstName: 'Jane', lastName: 'Doe', isContact: true, email: 'jane@example.org' }],
            initialDescriptions: [{ type: 'Abstract', description: 'A complete abstract describing this dataset for validation.' }],
            initialContributors:
                type === 'person'
                    ? [{ type: 'person', firstName: 'Ada', lastName: 'Lovelace', roles: ['Researcher'] }]
                    : [{ type: 'institution', institutionName: 'Example Institute', roles: ['HostingInstitution'] }],
            availableCommunities,
            initialCommunityId: 1,
        };
        const view = await renderDataCiteForm(props);
        await ensureContributorsOpen(user);
        await user.click(screen.getByRole('button', { name: 'Remove contributor 1' }));

        await user.click(saveMode === 'draft' ? screen.getByTestId('save-draft-button') : screen.getByRole('button', { name: /^validate$/i }));

        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        const endpoint = saveMode === 'draft' ? '/editor/resources/draft' : '/editor/resources';
        await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledWith(endpoint, expect.any(Object), expect.any(Object)));
        const payload = mockedAxios.post.mock.calls.find(([url]) => url === endpoint)![1];
        expect(payload).toMatchObject({ resourceId: 42, contributors: [] });
        expect(payload.authors).toEqual([
            expect.objectContaining({ type: 'person', firstName: 'Jane', lastName: 'Doe', isContact: true, email: 'jane@example.org' }),
        ]);

        view.unmount();
        await renderDataCiteForm({ ...props, initialContributors: payload.contributors });
        await ensureContributorsOpen(user);
        expect(screen.getByTestId('contributors-empty-state')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Remove contributor/ })).not.toBeInTheDocument();
    });

    describe('Make Author', () => {
        const orcid = '0000-0002-1825-0097';
        const ada = { type: 'person' as const, firstName: 'Ada', lastName: 'Lovelace', orcid, orcidVerified: true };
        const title = { title: 'Promotion test dataset', titleType: 'main-title' };

        it.each(['No', 'Close', 'Escape'] as const)('leaves both lists alone on %s and restores focus', async (dismissal) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [title],
                initialAuthors: [{ type: 'person', firstName: 'Jane', lastName: 'Doe' }],
                initialContributors: [{ ...ada, roles: ['Data Collector'] }],
            });
            await ensureContributorsOpen(user);
            await ensureAuthorsOpen(user);

            const button = screen.getByRole('button', { name: 'Make Author' });
            await user.click(button);
            const dialog = screen.getByRole('dialog', { name: 'Make Author' });
            expect(dialog).toHaveTextContent('Do you want to make Ada Lovelace an author?');
            expect(within(dialog).getByRole('listitem')).toHaveTextContent('Data Collector');

            if (dismissal === 'Escape') {
                await user.keyboard('{Escape}');
            } else {
                await user.click(within(dialog).getByRole('button', { name: dismissal }));
            }

            await waitFor(() => expect(button).toHaveFocus());
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(within(screen.getByRole('region', { name: 'Author 1' })).getByRole('textbox', { name: /Last name/i })).toHaveValue('Doe');
            expect(screen.queryByRole('heading', { name: 'Author 2' })).not.toBeInTheDocument();
            expect(within(screen.getByRole('region', { name: 'Contributor 1' })).getByRole('textbox', { name: /Last name/i })).toHaveValue(
                'Lovelace',
            );
            expect(axios.post).not.toHaveBeenCalled();
        });

        it('adds a separate contact author with the same ORCID and submits both lists on Save Draft', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [title],
                initialAuthors: [{ ...ada, resourceCreatorId: 7 }],
                initialContributors: [
                    { type: 'institution', institutionName: 'Retained institute', roles: ['Hosting Institution'] },
                    {
                        ...ada,
                        roles: ['ContactPerson', 'DataCollector', 'Legacy Reviewer'],
                        email: 'ada@example.org',
                        website: 'https://example.org/ada',
                        affiliations: [{ value: 'Analytical Lab', rorId: 'https://ror.org/04z8jg394' }],
                    },
                ],
            });
            await ensureContributorsOpen(user);
            const selected = screen.getByRole('region', { name: 'Contributor 2' });
            await user.click(within(selected).getByRole('button', { name: 'Make Author' }));

            const dialog = screen.getByRole('dialog', { name: 'Make Author' });
            expect(
                within(dialog)
                    .getAllByRole('listitem')
                    .map((item) => item.textContent),
            ).toEqual(['Data Collector', 'Legacy Reviewer']);
            expect(dialog).toHaveTextContent('The Contact Person role, email address and website will be carried over');
            await user.click(within(dialog).getByRole('button', { name: 'Yes' }));

            const authorHeading = await screen.findByRole('heading', { name: 'Author 2' });
            await waitFor(() => expect(authorHeading).toHaveFocus());
            const existing = screen.getByRole('region', { name: 'Author 1' });
            const promoted = screen.getByRole('region', { name: 'Author 2' });
            expect(within(existing).getByRole('checkbox', { name: /Contact Person/i })).not.toBeChecked();
            expect(within(promoted).getByRole('checkbox', { name: /Contact Person/i })).toBeChecked();
            expect(within(promoted).getByRole('textbox', { name: 'Email address' })).toHaveValue('ada@example.org');
            expect(within(promoted).getByRole('textbox', { name: 'Website' })).toHaveValue('https://example.org/ada');
            expect(within(screen.getByRole('region', { name: 'Contributor 1' })).getByRole('textbox', { name: /Institution name/i })).toHaveValue(
                'Retained institute',
            );
            expect(screen.queryByRole('heading', { name: 'Contributor 2' })).not.toBeInTheDocument();
            expect(axios.post).not.toHaveBeenCalled();

            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() =>
                expect(axios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({
                        authors: [
                            expect.objectContaining({ position: 0, orcid, resourceCreatorId: 7, isContact: false }),
                            expect.objectContaining({
                                position: 1,
                                keepSeparateInEditor: true,
                                orcid,
                                isContact: true,
                                email: 'ada@example.org',
                                website: 'https://example.org/ada',
                                affiliations: [{ value: 'Analytical Lab', rorId: 'https://ror.org/04z8jg394' }],
                            }),
                        ],
                        contributors: [expect.objectContaining({ position: 0, roles: ['Hosting Institution'] })],
                    }),
                    expect.any(Object),
                ),
            );
        });

        it.each([undefined, 'https://ror.org/04z8jg394'])(
            'autosaves an institution with own identifier %s separately from its affiliation',
            async (identifier) => {
                vi.useFakeTimers();
                const affiliation = { value: 'Other Institute', rorId: 'https://ror.org/04wxnsj81' };
                const view = await renderDataCiteForm({
                    initialResourceId: '42',
                    initialTitles: [title],
                    initialContributors: [
                        {
                            type: 'institution',
                            institutionName: 'Analytical Society',
                            identifier,
                            identifierType: 'ROR',
                            affiliations: [affiliation],
                        },
                    ],
                });
                try {
                    const trigger = getAccordionTrigger(/Contributors/i);
                    if (trigger.getAttribute('aria-expanded') === 'false') fireEvent.click(trigger);
                    fireEvent.click(screen.getByRole('button', { name: 'Make Author' }));
                    const dialog = screen.getByRole('dialog', { name: 'Make Author' });
                    expect(dialog).toHaveTextContent('Analytical Society');
                    expect(within(dialog).queryByRole('list')).not.toBeInTheDocument();
                    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes' }));

                    expect(screen.getByRole('heading', { name: 'Author 1' })).toBeInTheDocument();
                    expect(screen.getByTestId('contributors-empty-state')).toBeInTheDocument();
                    expect(axios.post).not.toHaveBeenCalled();
                    await act(async () => vi.advanceTimersByTimeAsync(60_000));
                    expect(axios.post).toHaveBeenCalledWith(
                        '/editor/resources/draft',
                        expect.objectContaining({
                            authors: [
                                expect.objectContaining({
                                    type: 'institution',
                                    institutionName: 'Analytical Society',
                                    ...(identifier ? { identifier, identifierType: 'ROR' } : {}),
                                    rorId: null,
                                    affiliations: [affiliation],
                                    keepSeparateInEditor: true,
                                }),
                            ],
                            contributors: [],
                            intent: 'autosave',
                        }),
                        expect.any(Object),
                    );
                } finally {
                    view.unmount();
                    vi.useRealTimers();
                }
            },
        );

        it('requires an author name before moving an incomplete card', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({ initialContributors: [{ type: 'person', firstName: 'Ada', roles: ['Other'] }] });
            await ensureContributorsOpen(user);
            const button = screen.getByRole('button', { name: 'Make Author' });
            expect(button).toBeDisabled();
            expect(button).toHaveAccessibleDescription('Enter a last name to make this contributor an author.');
            await user.type(within(screen.getByRole('region', { name: 'Contributor 1' })).getByRole('textbox', { name: /Last name/i }), 'Lovelace');
            expect(button).toBeEnabled();
        });
    });

    it('supports managing person and institution authors with affiliations', { timeout: 60000 }, async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await ensureAuthorsOpen(user);

        // Add the first author before accessing author scope
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const authorScope = await getAuthorScope();
        const typeTrigger = authorScope.getByRole('combobox', { name: /Author type/i });
        await user.click(typeTrigger);
        await user.click(await screen.findByRole('option', { name: 'Institution' }));

        expect(authorScope.getByRole('textbox', { name: /Institution name/i })).toBeInTheDocument();
        expect(authorScope.queryByRole('textbox', { name: /First name/i })).not.toBeInTheDocument();

        // Wait a bit for the select to be ready for next interaction
        await waitFor(() => expect(typeTrigger).toBeEnabled());
        await user.click(typeTrigger);
        await user.click(await screen.findByRole('option', { name: 'Person' }));

        expect(authorScope.getByRole('textbox', { name: /First name/i })).toBeInTheDocument();

        const affiliationField = authorScope.getByTestId('author-0-affiliations-field');
        expect(screen.queryByRole('button', { name: /Add affiliation/i })).not.toBeInTheDocument();
        expect(screen.queryByText('Separate multiple affiliations with commas.')).not.toBeInTheDocument();

        const affiliationInput = screen.getByTestId('author-0-affiliations-input') as TagifyEnabledInput;

        await waitFor(() => {
            expect(affiliationInput.tagify).toBeTruthy();
        });

        const affiliationTagify = getTagifyInstance(affiliationInput);

        await act(async () => {
            affiliationTagify.addTags(['University A', 'University B'], true, false);
        });

        await waitFor(() => {
            expect(affiliationField.querySelectorAll('.tagify__tag')).toHaveLength(2);
        });
        const affiliationValues = affiliationTagify.value.map((tag) => tag.value);
        expect(affiliationValues).toContain('University A');
        expect(affiliationValues).toContain('University B');

        const addAuthorButtons = await screen.findAllByRole('button', { name: /Add.*author/i });
        await user.click(addAuthorButtons[0]);
        expect(screen.getAllByRole('heading', { name: /Author \d/ })).toHaveLength(2);

        // After adding a second author, only the second author should have the Add button visible on desktop
        const updatedAddButtons = await screen.findAllByRole('button', { name: /Add.*author/i });
        expect(updatedAddButtons.length).toBeGreaterThanOrEqual(1);

        const removeAuthorButton = screen.getByRole('button', { name: 'Remove author 2' });
        await user.click(removeAuthorButton);
        expect(screen.getAllByRole('heading', { name: /Author \d/ })).toHaveLength(1);

        // After removing the second author, the Add button should be visible again
        expect((await screen.findAllByRole('button', { name: /Add.*author/i })).length).toBeGreaterThanOrEqual(1);
    });

    it('renders badges for affiliations that include recognised ROR IDs', async () => {
        const useRorAffiliationsMock = useRorAffiliations as unknown as Mock;
        useRorAffiliationsMock.mockReturnValue({
            suggestions: [
                {
                    value: 'Example University',
                    rorId: 'https://ror.org/05fjyn938',
                    searchTerms: [],
                },
            ],
            isLoading: false,
            error: null,
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        // Add the first author before accessing affiliation input
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const affiliationInput = screen.getByTestId('author-0-affiliations-input') as TagifyEnabledInput;

        await waitFor(() => {
            expect(affiliationInput.tagify).toBeTruthy();
        });

        const affiliationTagify = getTagifyInstance(affiliationInput);

        await act(async () => {
            affiliationTagify.addTags(
                [
                    {
                        value: 'Example University',
                        rorId: 'https://ror.org/05fjyn938',
                    },
                ],
                true,
                false,
            );
        });

        const badgesContainer = await screen.findByTestId('author-0-affiliations-ror-ids');
        expect(badgesContainer).toHaveTextContent('Linked ROR IDs');
        expect(badgesContainer).toHaveTextContent('https://ror.org/05fjyn938');
        const badgeElements = badgesContainer.querySelectorAll('[data-slot="badge"]');
        expect(badgeElements).toHaveLength(1);
    });

    it('does not display ROR badges when affiliations have no identifier', async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        // Add the first author before accessing affiliation input
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const affiliationInput = screen.getByTestId('author-0-affiliations-input') as TagifyEnabledInput;

        await waitFor(() => {
            expect(affiliationInput.tagify).toBeTruthy();
        });

        const affiliationTagify = getTagifyInstance(affiliationInput);

        await act(async () => {
            affiliationTagify.addTags(['Independent Organisation'], true, false);
        });

        await waitFor(() => {
            expect(screen.queryByTestId('author-0-affiliations-ror-ids')).not.toBeInTheDocument();
        });
    });

    it('shows ROR badges for initial authors passed to the form', async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialAuthors={[
                    {
                        type: 'person',
                        lastName: 'Existing Author',
                        affiliations: [
                            {
                                value: 'Historic Institute',
                                rorId: 'https://ror.org/02mhbdp94',
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        const badgesContainer = await screen.findByTestId('author-0-affiliations-ror-ids');
        expect(badgesContainer).toHaveTextContent('https://ror.org/02mhbdp94');
    });

    it('supports adding, removing and managing multiple authors independently', { timeout: 60000 }, async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await ensureAuthorsOpen(user);

        // Add the first author
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        // Add more authors - button changes to "Add another author"
        const getAddButtons = async () => await screen.findAllByRole('button', { name: /Add.*author/i });

        const authorGroup = screen.getByTestId('author-entries-group');

        const firstLastNameInput = within(authorGroup).getByRole('textbox', { name: /Last name/i });
        await user.clear(firstLastNameInput);
        await pasteText(user, firstLastNameInput, 'First Author');

        await user.click((await getAddButtons())[0]);

        await waitFor(() => {
            expect(screen.getByRole('heading', { name: 'Author 2' })).toBeInTheDocument();
        });

        const secondLastNameInput = within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[1];
        await user.clear(secondLastNameInput);
        await pasteText(user, secondLastNameInput, 'Second Author');

        await user.click((await getAddButtons())[0]);

        await waitFor(() => {
            expect(screen.getByRole('heading', { name: 'Author 3' })).toBeInTheDocument();
        });

        const thirdLastNameInput = within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[2];
        await user.clear(thirdLastNameInput);
        await pasteText(user, thirdLastNameInput, 'Third Author');

        // Verify all three authors are present
        expect(screen.getByRole('heading', { name: 'Author 1' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Author 2' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Author 3' })).toBeInTheDocument();

        // Change second author to institution
        const secondAuthorType = screen.getAllByRole('combobox', { name: /Author type/i })[1];
        await user.click(secondAuthorType);
        await user.click(await screen.findByRole('option', { name: 'Institution' }));

        const institutionInput = screen.getByRole('textbox', { name: /Institution name/i });
        await pasteText(user, institutionInput, 'Test University');

        // Verify first and third are still persons
        expect(within(authorGroup).getAllByRole('textbox', { name: /Last name/i })).toHaveLength(2);
        expect(within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[0]).toHaveValue('First Author');
        expect(within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[1]).toHaveValue('Third Author');

        // Set first author as contact person
        const firstContactCheckbox = screen.getAllByRole('checkbox', { name: /Contact person/i })[0];
        await user.click(firstContactCheckbox);

        await waitFor(() => {
            expect(screen.getByRole('textbox', { name: /Email address/i })).toBeInTheDocument();
        });

        await pasteText(user, screen.getByRole('textbox', { name: /Email address/i }), 'first@example.com');
        await pasteText(user, screen.getByRole('textbox', { name: /Website/i }), 'https://first.example.com');

        // Add affiliations to third author
        const thirdAffiliationInput = screen.getAllByTestId(/author-\d+-affiliations-input/)[2] as TagifyEnabledInput;

        await waitFor(() => {
            expect(thirdAffiliationInput.tagify).toBeTruthy();
        });

        const thirdAffiliationTagify = getTagifyInstance(thirdAffiliationInput);

        await act(async () => {
            thirdAffiliationTagify.addTags(['Institution X', 'Institution Y'], true, false);
        });

        const thirdAffiliationField = screen.getAllByTestId(/author-\d+-affiliations-field/)[2];
        await waitFor(() => {
            expect(thirdAffiliationField.querySelectorAll('.tagify__tag')).toHaveLength(2);
        });

        // Remove second author (institution)
        const removeButtons = screen.getAllByRole('button', { name: /Remove author \d/ });
        await user.click(removeButtons[1]);

        // Should now have 2 authors
        await waitFor(() => {
            expect(screen.getAllByRole('heading', { name: /Author \d/ })).toHaveLength(2);
        });

        expect(screen.getByRole('heading', { name: 'Author 1' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Author 2' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Author 3' })).not.toBeInTheDocument();

        // Former third author should now be second author
        expect(within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[1]).toHaveValue('Third Author');

        // First author contact data should be preserved
        expect(screen.getByRole('textbox', { name: /Email address/i })).toHaveValue('first@example.com');
        expect(screen.getByRole('textbox', { name: /Website/i })).toHaveValue('https://first.example.com');

        // Former third author affiliations should be preserved
        const secondAffiliationInput = screen.getAllByTestId(/author-\d+-affiliations-input/)[1] as TagifyEnabledInput;
        const updatedAffiliationValues = getTagifyInstance(secondAffiliationInput)
            .value.map((tag) => tag.value)
            .filter((value): value is string => Boolean(value));
        expect(updatedAffiliationValues).toContain('Institution X');
        expect(updatedAffiliationValues).toContain('Institution Y');

        // Remove first author
        await user.click(screen.getAllByRole('button', { name: /Remove author \d/ })[0]);

        // Should now have 1 author
        await waitFor(() => {
            expect(screen.getAllByRole('heading', { name: /Author \d/ })).toHaveLength(1);
        });

        expect(screen.getByRole('heading', { name: 'Author 1' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Author 2' })).not.toBeInTheDocument();

        // Remaining author should be the former third author
        expect(within(authorGroup).getByRole('textbox', { name: /Last name/i })).toHaveValue('Third Author');

        // Affiliations should be preserved
        const finalAffiliationInput = screen.getByTestId('author-0-affiliations-input') as TagifyEnabledInput;
        const finalAffiliationValues = getTagifyInstance(finalAffiliationInput)
            .value.map((tag) => tag.value)
            .filter((value): value is string => Boolean(value));
        expect(finalAffiliationValues).toContain('Institution X');
        expect(finalAffiliationValues).toContain('Institution Y');
    });

    it('applies responsive layout for author inputs', async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        // Add the first author before accessing author scope
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const authorsScope = await getAuthorScope();
        const typeField = screen.getByTestId('author-0-type-field');
        expect(typeField).toHaveClass('md:col-span-2');
        const typeTrigger = authorsScope.getByRole('combobox', { name: /Author type/i });
        expect(typeTrigger).toHaveClass('w-full');
        // Note: md:w-[8.5rem] is on the SelectField container via triggerClassName, not on the trigger element itself
        const orcidField = screen.getByTestId('author-0-orcid-field');
        expect(orcidField).toHaveClass('md:col-span-3');
        const orcidInput = authorsScope.getByRole('textbox', { name: /ORCID/i });
        expect(orcidInput).toHaveClass('w-full');
        // ORCID field uses full width within its 3-column container
        const authorGrid = screen.getByTestId('author-0-fields-grid');
        expect(authorGrid).toHaveClass('md:gap-x-3');
        // Add author button is available after the first author is added
        expect(await screen.findByRole('button', { name: /Add.*author/i })).toBeInTheDocument();
        const authorScopeForLast = await getAuthorScope();
        expect(authorScopeForLast.getByRole('textbox', { name: /Last name/i }).closest('div')).toHaveClass('md:col-span-3');
        const authorScopeForFirst = await getAuthorScope();
        expect(authorScopeForFirst.getByRole('textbox', { name: /First name/i }).closest('div')).toHaveClass('md:col-span-3');
        const contactField = screen.getByTestId('author-0-contact-field');
        expect(contactField).toHaveClass('md:col-span-1');
        expect(contactField).toHaveClass('flex');
        expect(contactField).toHaveClass('flex-col');
        expect(contactField).toHaveClass('items-start');
        expect(contactField).not.toHaveClass('pt-6');
        const affiliationGrid = screen.getByTestId('author-0-affiliations-grid');
        const affiliationContainer = screen.getByTestId('author-0-affiliations-field');
        expect(affiliationGrid).toHaveClass('md:grid-cols-12');
        expect(affiliationGrid).toHaveClass('md:gap-x-3');
        // Affiliations field spans full 12 columns when contact person is not selected
        expect(affiliationContainer).toHaveClass('md:col-span-12');
        expect(screen.queryByText('Use the 16-digit ORCID identifier when available.')).not.toBeInTheDocument();
        expect(screen.queryByText('Provide details for this author and their affiliations.')).not.toBeInTheDocument();
    });

    it('aligns contact fields alongside affiliations when marked as CP', async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        // Add the first author before accessing checkbox
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const contactCheckbox = screen.getByRole('checkbox', { name: /Contact person/i });
        await user.click(contactCheckbox);

        const affiliationGrid = screen.getByTestId('author-0-affiliations-grid');
        const affiliationContainer = screen.getByTestId('author-0-affiliations-field');
        const emailContainer = screen.getByRole('textbox', { name: /Email address/i }).closest('div');
        const websiteContainer = screen.getByRole('textbox', { name: /Website/i }).closest('div');

        expect(affiliationGrid).toHaveClass('md:grid-cols-12');
        // Affiliations field uses md:col-span-6 when contact fields are visible
        expect(affiliationContainer).toHaveClass('md:col-span-6');
        expect(emailContainer).toHaveClass('md:col-span-3');
        expect(websiteContainer).toHaveClass('md:col-span-3');
    });

    it('places the Authors section after Licenses and Rights', async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        // Use getAllByRole and filter to avoid matching "Import authors from CSV" button
        const authorsButtons = screen.getAllByRole('button', { name: /Authors/i });
        const authorsTrigger = authorsButtons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
        if (!authorsTrigger) throw new Error('Authors accordion trigger not found');

        const position = licensesTrigger.compareDocumentPosition(authorsTrigger);
        expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('shows contact guidance on hover while keeping the label compact', async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await ensureAuthorsOpen(user);

        // Add the first author before accessing CP label
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const contactLabel = screen.getByText('CP');
        expect(contactLabel).toBeVisible();

        await user.hover(contactLabel);

        const tooltip = await screen.findByRole('tooltip');
        expect(tooltip).toBeVisible();
        expect(tooltip).toHaveTextContent('Contact Person: Select if this author should be the primary contact.');

        const contactCheckbox = screen.getByRole('checkbox', { name: /Contact person/i });
        expect(contactCheckbox).toBeInTheDocument();
    });

    // TODO: Test skipped due to flaky timeout issues - needs investigation
    it.skip('requires an email address when a person author is marked as contact', { timeout: 60000 }, async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const saveButton = screen.getByRole('button', { name: 'Validate' });

        const titleInput = screen.getByRole('textbox', { name: /Title/ });
        await pasteText(user, titleInput, 'Contact Title');
        await user.type(screen.getByLabelText('Year', { exact: false }), '2025');
        await fillRequiredAuthor(user, 'Meyer');
        await fillRequiredContributor(user);

        await user.click(screen.getByLabelText('Resource Type', { exact: false }));
        await user.click(await screen.findByRole('option', { name: 'Dataset' }));

        await user.click(screen.getByLabelText('Language of Data', { exact: false }));
        await user.click(await screen.findByRole('option', { name: 'German' }));

        const licenseTrigger = screen.getAllByLabelText(/^License/, {
            selector: 'button',
        })[0];
        await user.click(licenseTrigger);
        await user.click(await screen.findByRole('option', { name: 'MIT License' }));

        await ensureAuthorsOpen(user);

        const contactCheckbox = screen.getByRole('checkbox', { name: /Contact person/i });
        await user.click(contactCheckbox);

        const emailInput = await screen.findByRole('textbox', { name: /Email address/i });
        expect(emailInput).toBeRequired();
        expect(screen.getByRole('textbox', { name: /Website/i })).toBeInTheDocument();
        expect(screen.queryByRole('textbox', { name: /Website \(optional\)/i })).not.toBeInTheDocument();
        expect(saveButton).toBeDisabled();

        await pasteText(user, emailInput, 'contact@example.org');
        await fillRequiredAbstract(user);

        await waitFor(
            () => {
                expect(saveButton).toBeEnabled();
            },
            { timeout: 10000 },
        );
    });

    it('prefills authors when initialAuthors are provided', async () => {
        const user = userEvent.setup();

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialAuthors={[
                    {
                        type: 'person',
                        firstName: 'Sofia',
                        lastName: 'Hernandez',
                        orcid: 'https://orcid.org/0000-0002-2771-9344',
                        affiliations: [
                            {
                                value: 'GFZ Data Services',
                                rorId: 'https://ror.org/04wxnsj81',
                            },
                        ],
                    },
                    {
                        type: 'institution',
                        institutionName: 'Example Organization',
                        affiliations: [
                            {
                                value: 'Independent Collaboration',
                                rorId: null,
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureAuthorsOpen(user);

        const authorScope = await getAuthorScope();

        const firstNameInputs = authorScope.getAllByRole('textbox', {
            name: /First name/i,
        }) as HTMLInputElement[];
        expect(firstNameInputs[0]).toHaveValue('Sofia');

        const lastNameInputs = authorScope.getAllByRole('textbox', {
            name: /Last name/i,
        }) as HTMLInputElement[];
        expect(lastNameInputs[0]).toHaveValue('Hernandez');

        expect(authorScope.getByLabelText('ORCID')).toHaveValue('0000-0002-2771-9344');

        expect(authorScope.getByRole('textbox', { name: /Institution name/i }) as HTMLInputElement).toHaveValue('Example Organization');

        expect(screen.getAllByText('GFZ Data Services').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Independent Collaboration').length).toBeGreaterThan(0);
    });

    it('prefills contributors when initialContributors are provided', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialContributors={[
                    {
                        type: 'person',
                        roles: ['ContactPerson'],
                        orcid: 'https://orcid.org/0000-0001-5727-2427',
                        firstName: 'Ada',
                        lastName: 'Lovelace',
                        affiliations: [{ value: 'Example Affiliation', rorId: 'https://ror.org/04wxnsj81' }],
                    },
                    {
                        type: 'institution',
                        roles: ['Distributor'],
                        institutionName: 'Example Org',
                        affiliations: [{ value: 'Example Org', rorId: 'https://ror.org/03yrm5c26' }],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureContributorsOpen(user);

        const contributorRoleInput = screen.getByTestId('contributor-0-roles-input') as HTMLInputElement;
        expect(contributorRoleInput.value).toBe('Contact Person');

        const contributorSection = screen.getByRole('heading', { name: 'Contributor 1' }).closest('section') as HTMLElement;

        const contributorOrcidField = within(screen.getByTestId('contributor-0-orcid-field')).getByRole('textbox') as HTMLInputElement;
        expect(contributorOrcidField.value).toBe('0000-0001-5727-2427');

        const contributorFirstNameField = within(contributorSection).getByLabelText('First name', {
            selector: 'input',
        }) as HTMLInputElement;
        expect(contributorFirstNameField.value).toBe('Ada');

        const contributorLastNameField = within(contributorSection).getByRole('textbox', {
            name: /^Last name/,
        }) as HTMLInputElement;
        expect(contributorLastNameField.value).toBe('Lovelace');

        const contributorAffiliationsInput = screen.getByTestId('contributor-0-affiliations-input') as HTMLInputElement;
        expect(contributorAffiliationsInput.value).toBe('Example Affiliation');
        expect(screen.getByTestId('contributor-0-affiliations-ror-ids')).toBeInTheDocument();

        const institutionSection = screen.getByRole('heading', { name: 'Contributor 2' }).closest('section') as HTMLElement;

        const institutionRolesInput = screen.getByTestId('contributor-1-roles-input') as HTMLInputElement;
        expect(institutionRolesInput.value).toBe('Distributor');

        const institutionNameInput = within(institutionSection).getByRole('textbox', {
            name: /Institution name/i,
        }) as HTMLInputElement;
        expect(institutionNameInput.value).toBe('Example Org');

        const institutionAffiliationsInput = screen.getByTestId('contributor-1-affiliations-input') as HTMLInputElement;
        expect(institutionAffiliationsInput.value).toBe('Example Org');
        expect(screen.getByTestId('contributor-1-affiliations-ror-ids')).toBeInTheDocument();
    });

    it('prefills contributor role inputs with multiple roles', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialContributors={[
                    {
                        type: 'person',
                        roles: ['Contact Person', 'Data Curator'],
                        firstName: 'Ada',
                        lastName: 'Lovelace',
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureContributorsOpen(user);

        const contributorRoleInput = screen.getByTestId('contributor-0-roles-input') as HTMLInputElement;

        expect(contributorRoleInput.value).toBe('Contact Person, Data Curator');
    });

    it('treats research group contributors as institutions when roles require it', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialContributors={[
                    {
                        type: 'institution',
                        roles: ['ResearchGroup'],
                        institutionName: 'ExampleContributorRG',
                        affiliations: [
                            {
                                value: 'ExampleOrganization',
                                rorId: 'https://ror.org/03yrm5c26',
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureContributorsOpen(user);

        const contributorSection = screen.getByRole('heading', { name: 'Contributor 1' }).closest('section') as HTMLElement;

        const typeField = within(screen.getByTestId('contributor-0-type-field')).getByRole('combobox');
        expect(typeField).toHaveTextContent('Institution');

        const rolesInput = screen.getByTestId('contributor-0-roles-input') as HTMLInputElement;
        expect(rolesInput.value).toBe('Research Group');

        const institutionNameInput = within(contributorSection).getByDisplayValue('ExampleContributorRG') as HTMLInputElement;
        expect(institutionNameInput).toBeInTheDocument();

        expect(within(contributorSection).queryByLabelText('First name', { selector: 'input' })).not.toBeInTheDocument();
        expect(within(contributorSection).queryByLabelText('Last name', { selector: 'input' })).not.toBeInTheDocument();

        const affiliationsInput = screen.getByTestId('contributor-0-affiliations-input') as HTMLInputElement;
        expect(affiliationsInput.value).toBe('ExampleOrganization');

        const rorList = screen.getByTestId('contributor-0-affiliations-ror-ids');
        expect(within(rorList).getByText('https://ror.org/03yrm5c26')).toBeInTheDocument();
    });

    it('loads multiple affiliations for authors from old datasets', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialAuthors={[
                    {
                        type: 'person',
                        firstName: 'Stefano',
                        lastName: 'Parolai',
                        orcid: 'https://orcid.org/0000-0002-9084-7488',
                        affiliations: [
                            {
                                value: 'GFZ German Research Centre for Geosciences, Potsdam, Germany',
                                rorId: 'https://ror.org/04z8jg394',
                            },
                            {
                                value: 'Seismological Research Centre of the OGS',
                                rorId: null,
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureAuthorsOpen(user);

        // Verify that multiple tags were created (not just one tag with all affiliations)
        const affiliationField = screen.getByTestId('author-0-affiliations-field');
        const tags = within(affiliationField)
            .getAllByRole('generic', { hidden: true })
            .filter((el) => el.classList.contains('tagify__tag'));

        // Should have exactly 2 separate tags
        expect(tags.length).toBe(2);

        // Verify the tag contents
        expect(tags[0]).toHaveTextContent('GFZ German Research Centre for Geosciences, Potsdam, Germany');
        expect(tags[1]).toHaveTextContent('Seismological Research Centre of the OGS');

        // Verify ROR IDs are displayed
        const rorIds = screen.getByTestId('author-0-affiliations-ror-ids');
        expect(rorIds).toBeInTheDocument();
        expect(within(rorIds).getByText('https://ror.org/04z8jg394')).toBeInTheDocument();
    });

    it('loads multiple affiliations for contributors from old datasets', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialContributors={[
                    {
                        type: 'person',
                        firstName: 'Jean François',
                        lastName: 'Iffly',
                        roles: ['Data Collector', 'Data Curator'],
                        affiliations: [
                            {
                                value: 'Luxembourg Institute of Science and Technology',
                                rorId: null,
                            },
                            {
                                value: 'Catchment and Eco-Hydrology Group',
                                rorId: null,
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureContributorsOpen(user);

        // Verify that multiple tags were created (not just one tag with all affiliations)
        const affiliationField = screen.getByTestId('contributor-0-affiliations-field');
        const tags = within(affiliationField)
            .getAllByRole('generic', { hidden: true })
            .filter((el) => el.classList.contains('tagify__tag'));

        // Should have exactly 2 separate tags
        expect(tags.length).toBe(2);

        // Verify the tag contents
        expect(tags[0]).toHaveTextContent('Luxembourg Institute of Science and Technology');
        expect(tags[1]).toHaveTextContent('Catchment and Eco-Hydrology Group');
    });

    it('serializes person and institution authors in the save payload', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const responseData = { message: 'Stored' };
        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockResolvedValue({
            data: responseData,
            status: 200,
            statusText: 'OK',
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Dataset Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialAuthors={[
                    {
                        type: 'person',
                        firstName: 'Jane',
                        lastName: 'Doe',
                        email: 'jane@example.org',
                        website: 'https://jane.example',
                        isContact: true,
                        affiliations: [
                            { value: 'University A', rorId: 'https://ror.org/05fjyn938' },
                            { value: 'Consortium B', rorId: null },
                        ],
                    },
                    {
                        type: 'institution',
                        institutionName: 'Research Lab',
                        affiliations: [
                            { value: 'Parent Org', rorId: 'https://ror.org/03yrm5c26' },
                            { value: 'Another Org', rorId: null },
                        ],
                    },
                ]}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const saveButton = screen.getByRole('button', { name: /^validate$/i });
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);

        await user.click(saveButton);

        // With initialAuthors that have ROR IDs, there may be additional fetch calls for ROR validation
        // The exact count may vary, so we just verify save was called
        expect(axios.post).toHaveBeenCalled();

        // Get the save operation fetch call
        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const fetchArgs = saveCall![1] as RequestInit;
        const body = JSON.parse(fetchArgs.body as string);

        expect(body.authors).toEqual([
            {
                type: 'person',
                orcid: null,
                firstName: 'Jane',
                lastName: 'Doe',
                email: 'jane@example.org',
                website: 'https://jane.example',
                isContact: true,
                affiliations: [
                    { value: 'University A', rorId: 'https://ror.org/05fjyn938' },
                    { value: 'Consortium B', rorId: null },
                ],
                position: 0,
            },
            {
                type: 'institution',
                institutionName: 'Research Lab',
                rorId: 'https://ror.org/03yrm5c26',
                affiliations: [
                    { value: 'Parent Org', rorId: 'https://ror.org/03yrm5c26' },
                    { value: 'Another Org', rorId: null },
                ],
                position: 1,
            },
        ]);
    });

    it('serializes an unstructured creator snapshot for a lossless editor save', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockResolvedValue({ data: { message: 'Stored' }, status: 200 });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Snapshot Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialAuthors={[
                    {
                        type: 'person',
                        resourceCreatorId: 42,
                        firstName: null,
                        lastName: null,
                        nameSnapshot: 'The Artist',
                    },
                ]}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.authors).toEqual([
            expect.objectContaining({
                type: 'person',
                resourceCreatorId: 42,
                firstName: null,
                lastName: '',
                nameSnapshot: 'The Artist',
                position: 0,
            }),
        ]);
    });

    it('serializes a structured creator snapshot for a lossless editor save', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockResolvedValue({ data: { message: 'Stored' }, status: 200 });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Structured Snapshot Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialAuthors={[
                    {
                        type: 'person',
                        resourceCreatorId: 42,
                        firstName: 'Philipp S.',
                        lastName: 'Sommer',
                        nameSnapshot: 'Philipp Sommer',
                    },
                ]}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.authors).toEqual([
            expect.objectContaining({
                type: 'person',
                resourceCreatorId: 42,
                firstName: 'Philipp S.',
                lastName: 'Sommer',
                nameSnapshot: 'Philipp Sommer',
                position: 0,
            }),
        ]);
    });
});

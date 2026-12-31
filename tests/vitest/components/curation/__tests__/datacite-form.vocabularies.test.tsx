import userEvent from '@testing-library/user-event';
import { act, screen, waitFor, within } from '@tests/vitest/utils/render';
import { describe, it } from 'vitest';

import { getTagifyInstance, type TagifyEnabledInput } from '../../../tagify-helpers';
import {
    authorRoles,
    availableCommunities,
    contributorInstitutionRoles,
    contributorPersonRoles,
    createDefaultFetchResponse,
    createDeferred,
    createJsonResponse,
    DataCiteForm,
    dateTypes,
    descriptionTypes,
    ensureControlledVocabulariesOpen,
    ensureFreeKeywordsOpen,
    fillRequiredAbstract,
    fillRequiredAuthor,
    fillRequiredContributor,
    getAccordionTrigger,
    getSaveRequest,
    languages,
    licenses,
    mockApi,
    render,
    renderDataCiteForm,
    resourceTypes,
    thesauriAvailabilityResponse,
    titleTypes,
} from './datacite-form.fixtures';

const instrumentListRequested = () => vi.mocked(fetch).mock.calls.some(([input]) => input.toString().includes('/vocabularies/pid4inst-instruments'));

describe('DataCiteForm', () => {
    it('shows the used instruments section when PID4INST is enabled', async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(fetch).toHaveBeenCalledWith('/api/v1/vocabularies/pid-availability', expect.anything());
        });

        expect(await screen.findByText('Add Instrument')).toBeInTheDocument();
        expect(screen.getByTestId('used-instruments-section')).toBeInTheDocument();
    });

    it('keeps the used instruments section in place while PID4INST availability is still loading', async () => {
        const pidAvailabilityRequest = createDeferred<Response>();

        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return pidAvailabilityRequest.promise;
            }

            return createDefaultFetchResponse(url);
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(fetch).toHaveBeenCalledWith('/api/v1/vocabularies/pid-availability', expect.anything());
        });

        // PID4INST is usually available, so the section shows while that is checked.
        const section = screen.getByTestId('used-instruments-section');
        expect(within(section).getByRole('combobox', { name: 'Add Instrument' })).toBeDisabled();
        expect(within(section).getByText('Loading instruments…')).toBeInTheDocument();
        expect(instrumentListRequested()).toBe(false);

        pidAvailabilityRequest.resolve(
            createJsonResponse({
                pid4inst: { available: true },
                ror: { available: true },
            }),
        );

        await waitFor(() => {
            expect(within(section).getByRole('combobox', { name: 'Add Instrument' })).toBeEnabled();
        });
        expect(within(section).queryByText('Loading instruments…')).not.toBeInTheDocument();
        expect(instrumentListRequested()).toBe(true);
    });

    it('hides the used instruments section when PID4INST is disabled', async () => {
        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return Promise.resolve(
                    createJsonResponse({
                        pid4inst: { available: false },
                        ror: { available: true },
                    }),
                );
            }

            return createDefaultFetchResponse(url);
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(fetch).toHaveBeenCalledWith('/api/v1/vocabularies/pid-availability', expect.anything());
        });

        await waitFor(() => {
            expect(screen.queryByTestId('used-instruments-section')).not.toBeInTheDocument();
        });

        expect(screen.queryByText('Unable to load instrument data')).not.toBeInTheDocument();
        expect(instrumentListRequested()).toBe(false);
    });

    it('keeps selected instruments without requesting the instrument list when PID4INST is disabled', async () => {
        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return Promise.resolve(createJsonResponse({ pid4inst: { available: false } }));
            }

            if (url.includes('/vocabularies/pid4inst-instruments')) {
                // The server's answer while PID4INST is disabled.
                return Promise.resolve(createJsonResponse({ error: 'PID4INST is disabled' }, { status: 404 }));
            }

            return createDefaultFetchResponse(url);
        });

        await renderDataCiteForm({
            initialInstruments: [
                { pid: '21.T11998/0000-001A-3905-1', pidType: 'Handle', name: 'Fluxgate Magnetometer', resolution: { status: 'matched' } },
            ],
        });

        expect(await screen.findByText('Instrument selection is disabled. Existing instruments are retained.')).toBeInTheDocument();
        const section = screen.getByTestId('used-instruments-section');
        expect(within(section).getByRole('heading', { name: 'Fluxgate Magnetometer' })).toBeInTheDocument();
        expect(within(section).getByRole('combobox', { name: 'Add Instrument' })).toBeDisabled();
        expect(screen.queryByText('Unable to load instrument data')).not.toBeInTheDocument();
        expect(instrumentListRequested()).toBe(false);
    });

    it('keeps the used instruments section visible when the PID availability check returns non-OK', async () => {
        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return Promise.resolve(createJsonResponse({}, { status: 500 }));
            }

            return createDefaultFetchResponse(url);
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(await screen.findByTestId('used-instruments-section')).toBeInTheDocument();
        expect(await screen.findByText('Add Instrument')).toBeInTheDocument();
    });

    it('keeps the used instruments section visible when the PID availability check throws', async () => {
        using diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {});

        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return Promise.reject(new Error('network down'));
            }

            return createDefaultFetchResponse(url);
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(await screen.findByTestId('used-instruments-section')).toBeInTheDocument();
        expect(await screen.findByText('Add Instrument')).toBeInTheDocument();

        expect(diagnostic).toHaveBeenCalledExactlyOnceWith(
            'Failed to check PID availability, keeping PID-dependent fields visible',
            expect.objectContaining({ message: 'network down' }),
        );
    });

    it('does not warn about PID availability after the form unmounts', async () => {
        const pidAvailabilityRequest = createDeferred<Response>();
        const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return pidAvailabilityRequest.promise;
            }

            return createDefaultFetchResponse(url);
        });

        const { unmount } = await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(fetch).toHaveBeenCalledWith('/api/v1/vocabularies/pid-availability', expect.anything());
        });

        unmount();

        await act(async () => {
            pidAvailabilityRequest.reject(new Error('network down'));
            await Promise.resolve();
        });

        expect(consoleWarnSpy).not.toHaveBeenCalled();
    });

    it('submits more than twenty historical MSL laboratories while the vocabulary is disabled', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const historicalLaboratories = Array.from({ length: 21 }, (_, index) => ({
            identifier: `historical-lab-${index + 1}`,
            name: `Historical Laboratory ${index + 1}`,
            affiliation_name: `Historical Institution ${index + 1}`,
            affiliation_ror: null,
        }));

        global.fetch = vi.fn((input: RequestInfo | URL) => {
            const url = input.toString();
            if (url.includes('/api/v1/vocabularies/thesauri-availability')) {
                return Promise.resolve(
                    createJsonResponse({
                        ...thesauriAvailabilityResponse,
                        msl_laboratories: { available: false },
                    }),
                );
            }

            return createDefaultFetchResponse(url);
        });
        mockApi.post.mockResolvedValue({ message: 'Resource stored!' });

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
                initialTitles={[{ title: 'Historical MSL Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                initialMslLaboratories={historicalLaboratories}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(screen.getByText('Laboratory vocabulary unavailable')).toBeInTheDocument();
            expect(screen.getByText('Selected Laboratories (21)')).toBeInTheDocument();
        });

        await fillRequiredAuthor(user);
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveRequest();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.mslLaboratories).toEqual(historicalLaboratories);
        expect(body.mslLaboratories).toHaveLength(21);
    });

    describe('MSL Vocabulary Notification', () => {
        beforeEach(() => {
            // Clear all mocks before each test
            vi.clearAllMocks();
        });

        it('shows toast notification when MSL trigger keyword is added', async () => {
            const { toast } = await import('sonner');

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

            // Open Free Keywords section
            await ensureFreeKeywordsOpen(user);

            // Find the free keywords input
            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add EPOS keyword
            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            // Wait for toast notification
            await waitFor(() => {
                expect(toast.info).toHaveBeenCalledWith(
                    'MSL Vocabulary Available',
                    expect.objectContaining({
                        description: expect.stringContaining('EPOS/MSL keywords detected'),
                    }),
                );
            });
        });

        it('does not unlock the section for the old free-keyword alias MSL', async () => {
            const { toast } = await import('sonner');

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

            // Open Free Keywords section
            await ensureFreeKeywordsOpen(user);

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add MSL keyword
            await act(async () => {
                tagify.addTags(['MSL'], true, false);
            });

            await waitFor(() => {
                expect(toast.info).not.toHaveBeenCalled();
                expect(screen.queryByText(/Originating Multi-Scale Laboratories/i)).not.toBeInTheDocument();
            });
        });

        it('does not show toast notification when initial data contains MSL keywords', async () => {
            const { toast } = await import('sonner');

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
                    initialFreeKeywords={['EPOS', 'test keyword']}
                />,
            );

            // Wait a bit to ensure any potential toast would have been called
            await waitFor(
                () => {
                    expect(toast.info).not.toHaveBeenCalled();
                },
                { timeout: 1000 },
            );
        });

        it('does not show toast notification when MSL keyword from old dataset', async () => {
            const { toast } = await import('sonner');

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
                    initialFreeKeywords={['Multi-Scale Laboratories', 'research']}
                />,
            );

            // Wait a bit to ensure any potential toast would have been called
            await waitFor(
                () => {
                    expect(toast.info).not.toHaveBeenCalled();
                },
                { timeout: 1000 },
            );
        });

        it('shows MSL Laboratories section when EPOS keyword is added', async () => {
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

            // Initially, MSL section should not exist
            expect(screen.queryByText(/Originating Multi-Scale Laboratories/i)).not.toBeInTheDocument();

            // Open Free Keywords section - use getAllByRole and filter for accordion trigger
            const freeKeywordsTriggers = screen.getAllByRole('button', { name: /Free Keywords/i });
            const freeKeywordsTrigger = freeKeywordsTriggers.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
            if (freeKeywordsTrigger && freeKeywordsTrigger.getAttribute('aria-expanded') === 'false') {
                await user.click(freeKeywordsTrigger);
            }

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add EPOS keyword
            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            // MSL section should now appear - use getAllByText as text appears in multiple elements
            await waitFor(() => {
                const matches = screen.getAllByText(/Originating Multi-Scale Laboratories/i);
                expect(matches.length).toBeGreaterThan(0);
            });
        });

        it('accepts exact free keywords after trimming and case normalization', async () => {
            const { toast } = await import('sonner');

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
            await ensureFreeKeywordsOpen(user);
            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;
            const tagify = getTagifyInstance(freeKeywordsInput);

            await act(async () => {
                tagify.addTags(['  ePoS  '], true, false);
            });

            await waitFor(() => {
                expect(screen.getAllByText(/Originating Multi-Scale Laboratories/i).length).toBeGreaterThan(0);
            });
            expect(toast.info).toHaveBeenCalledTimes(1);
        });

        it.each(['depositional', 'MSL', 'Multi Scale Laboratories', 'EPOS dataset'])(
            'does not unlock laboratories for the non-exact free keyword %s',
            async (keyword) => {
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
                        initialFreeKeywords={[keyword]}
                    />,
                );

                await waitFor(() => {
                    expect(screen.queryByText(/Originating Multi-Scale Laboratories/i)).not.toBeInTheDocument();
                });
            },
        );

        it('keeps an existing laboratory visible without a trigger and while the vocabulary is disabled', async () => {
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();
                if (url.includes('/api/v1/vocabularies/thesauri-availability')) {
                    return Promise.resolve(
                        createJsonResponse({
                            ...thesauriAvailabilityResponse,
                            msl_laboratories: { available: false },
                        }),
                    );
                }

                return createDefaultFetchResponse(url);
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
                    initialMslLaboratories={[
                        {
                            identifier: 'historic-lab',
                            name: 'Historic Laboratory',
                            affiliation_name: 'Historic Institution',
                            affiliation_ror: null,
                        },
                    ]}
                />,
            );

            await waitFor(() => {
                expect(screen.getByText('Historic Laboratory')).toBeInTheDocument();
            });
            expect(screen.getByText('Laboratory vocabulary unavailable')).toBeInTheDocument();
            expect(screen.queryByText('Add Laboratory')).not.toBeInTheDocument();
        });

        it('treats an empty triggered laboratory section as optional and has no artificial maximum', async () => {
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
                    initialFreeKeywords={['EPOS']}
                />,
            );

            await waitFor(() => {
                const trigger = getAccordionTrigger(/Originating Multi-Scale Laboratories/i);
                expect(within(trigger).getByLabelText('Optional section')).toBeInTheDocument();
                expect(within(trigger).queryByText(/\/ 20/)).not.toBeInTheDocument();
            });
        });

        it('shows MSL tab in Controlled Vocabularies when triggered', async () => {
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

            // Open Controlled Vocabularies section
            await ensureControlledVocabulariesOpen(user);

            // Initially, MSL Vocabulary tab should not exist
            await waitFor(() => {
                expect(screen.queryByRole('tab', { name: /MSL Vocabulary/i })).not.toBeInTheDocument();
            });

            // Open Free Keywords section and add EPOS keyword
            await ensureFreeKeywordsOpen(user);

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            // MSL Vocabulary tab should now appear
            await waitFor(() => {
                expect(screen.getByRole('tab', { name: /MSL Vocabulary/i })).toBeInTheDocument();
            });
        });

        it('shows MSL tab when initial controlled MSL keywords exist', async () => {
            const { toast } = await import('sonner');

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
                    initialGcmdKeywords={[
                        {
                            id: 'https://epos-msl.uu.nl/voc/keyword/deformation',
                            text: 'Deformation',
                            path: 'Rock and Melt Physics > Deformation',
                            language: 'en',
                            scheme: 'EPOS MSL vocabulary',
                            schemeURI: 'https://epos-msl.uu.nl/voc',
                        },
                    ]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await ensureControlledVocabulariesOpen(user);

            await waitFor(() => {
                expect(screen.getByRole('tab', { name: /MSL Vocabulary/i })).toBeInTheDocument();
            });

            expect(screen.getByText('Rock and Melt Physics > Deformation')).toBeInTheDocument();
            expect(screen.getAllByText(/Originating Multi-Scale Laboratories/i).length).toBeGreaterThan(0);
            expect(toast.info).not.toHaveBeenCalled();
        });

        it('only notifies once when multiple MSL keywords are added', async () => {
            const { toast } = await import('sonner');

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

            // Open Free Keywords section
            await ensureFreeKeywordsOpen(user);

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add first MSL keyword
            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            await waitFor(() => {
                expect(toast.info).toHaveBeenCalledTimes(1);
            });

            // Add second MSL keyword
            await act(async () => {
                tagify.addTags(['MSL'], true, false);
            });

            // Toast should still only have been called once
            await waitFor(() => {
                expect(toast.info).toHaveBeenCalledTimes(1);
            });
        });

        it('hides MSL section when all MSL keywords are removed', async () => {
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

            // Open Free Keywords section
            await ensureFreeKeywordsOpen(user);

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add EPOS keyword
            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            // MSL section should appear - use getAllByText as text appears in multiple elements
            await waitFor(() => {
                const matches = screen.getAllByText(/Originating Multi-Scale Laboratories/i);
                expect(matches.length).toBeGreaterThan(0);
            });

            // Remove all keywords
            await act(async () => {
                // oxlint-disable-next-line typescript/no-explicit-any
                (tagify as any).removeAllTags();
            });

            // MSL section should disappear
            await waitFor(() => {
                expect(screen.queryByText(/Originating Multi-Scale Laboratories/i)).not.toBeInTheDocument();
            });
        });

        it('does not remove or hide an existing selection when its trigger is removed', async () => {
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
                    initialFreeKeywords={['EPOS']}
                    initialMslLaboratories={[
                        {
                            identifier: 'historic-lab',
                            name: 'Historic Laboratory',
                            affiliation_name: 'Historic Institution',
                            affiliation_ror: null,
                        },
                    ]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureFreeKeywordsOpen(user);
            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;
            const tagify = getTagifyInstance(freeKeywordsInput);

            await act(async () => {
                // oxlint-disable-next-line typescript/no-explicit-any
                (tagify as any).removeAllTags();
            });

            await waitFor(() => {
                expect(screen.getByText('Historic Laboratory')).toBeInTheDocument();
                expect(screen.getAllByText(/Originating Multi-Scale Laboratories/i).length).toBeGreaterThan(0);
            });
        });
    });

    describe('Vocabularies without data', () => {
        const notDownloaded =
            'This vocabulary has not been downloaded yet. An Admin or Group Leader can download it under Thesauri in the Data Editor Settings.';

        it.each([
            { tab: 'GEMET', type: 'gemet', slug: 'gemet', available: true },
            { tab: 'MSL Vocabulary', type: 'msl_keywords', slug: 'msl', available: true },
            // The server reports Simple Lithology as unavailable until its file exists.
            { tab: 'Simple Lithology', type: 'simple_lithology', slug: 'cgi-simple-lithology', available: false },
        ])('says that $tab has not been downloaded and who can do it', async ({ tab, type, slug, available }) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            vi.spyOn(console, 'error').mockImplementation(() => {});
            vi.mocked(fetch).mockImplementation(async (input) => {
                const url = input.toString();
                if (url === '/api/v1/vocabularies/thesauri-availability') {
                    return createJsonResponse({ ...thesauriAvailabilityResponse, [type]: { available, needsDownload: true } });
                }
                if (url === `/vocabularies/${slug}`) return createJsonResponse({ error: 'Vocabulary file not found.' }, { status: 404 });
                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm({ initialFreeKeywords: ['EPOS'] });
            await ensureControlledVocabulariesOpen(user);
            await user.click(await screen.findByRole('tab', { name: tab }));

            expect(await screen.findByText(notDownloaded)).toBeVisible();
            expect(screen.queryByText('No keywords available')).not.toBeInTheDocument();
        });

        it.each([
            { tab: 'GEMET', slug: 'gemet' },
            { tab: 'MSL Vocabulary', slug: 'msl' },
        ])('says that $tab could not be loaded when the request is interrupted', async ({ tab, slug }) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            vi.spyOn(console, 'error').mockImplementation(() => {});
            vi.mocked(fetch).mockImplementation(async (input) => {
                const url = input.toString();
                if (url === `/vocabularies/${slug}`) throw new TypeError('Failed to fetch');
                if (url === '/vocabularies/gcmd-platforms') {
                    return createJsonResponse({ data: [{ id: 'platform-1', text: 'Research aircraft', children: [] }] });
                }
                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm({ initialFreeKeywords: ['EPOS'] });
            await ensureControlledVocabulariesOpen(user);
            await user.click(await screen.findByRole('tab', { name: tab }));
            expect(await screen.findByText('This vocabulary could not be loaded. Please try again later.')).toBeVisible();

            await user.click(screen.getByRole('tab', { name: 'Platforms' }));
            expect(await screen.findByText('Research aircraft')).toBeVisible();
        });

        it('reports no problem when a downloaded vocabulary has no entries', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            vi.mocked(fetch).mockImplementation(async (input) => {
                const url = input.toString();
                return url === '/vocabularies/gemet' ? createJsonResponse({}) : createDefaultFetchResponse(url);
            });

            await renderDataCiteForm();
            await ensureControlledVocabulariesOpen(user);
            await user.click(await screen.findByRole('tab', { name: 'GEMET' }));

            expect(await screen.findByText('No keywords available')).toBeVisible();
        });
    });

    it('loads vocabulary trees as background requests and shows available trees when one fails', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(fetch).mockImplementation(async (input) => {
            const url = input.toString();
            if (url === '/api/v1/vocabularies/thesauri-availability') {
                return createJsonResponse({ ...thesauriAvailabilityResponse, simple_lithology: { available: true } });
            }
            if (url === '/vocabularies/gcmd-instruments') return createJsonResponse({}, { status: 503 });
            if (url === '/vocabularies/gcmd-platforms') {
                return createJsonResponse({ data: [{ id: 'platform-1', text: 'Research aircraft', children: [] }] });
            }
            return createDefaultFetchResponse(url);
        });

        await renderDataCiteForm({ initialFreeKeywords: ['EPOS'] });
        await ensureControlledVocabulariesOpen(user);
        await user.click(await screen.findByRole('tab', { name: 'Platforms' }));
        expect(await screen.findByText('Research aircraft')).toBeVisible();
        expect(error).toHaveBeenCalledWith('Failed to load vocabulary: instruments');
        await user.click(screen.getByRole('tab', { name: 'Instruments' }));
        expect(await screen.findByText('This vocabulary could not be loaded. Please try again later.')).toBeVisible();

        for (const slug of [
            'gcmd-science-keywords',
            'gcmd-platforms',
            'gcmd-instruments',
            'chronostrat-timescale',
            'gemet',
            'analytical-methods',
            'euroscivoc',
            'cgi-simple-lithology',
            'msl',
        ]) {
            const path = `/vocabularies/${slug}`;
            const request = vi.mocked(fetch).mock.calls.find(([url]) => url === path);
            expect(new Headers(request?.[1]?.headers).get('X-Requested-With'), path).toBe('XMLHttpRequest');
        }
    });
});

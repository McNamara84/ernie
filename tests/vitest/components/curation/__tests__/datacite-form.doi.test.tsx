import userEvent from '@testing-library/user-event';
import { act, screen, waitFor, within } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    ApiError,
    authorRoles,
    availableCommunities,
    contributorInstitutionRoles,
    contributorPersonRoles,
    DataCiteForm,
    dateTypes,
    descriptionTypes,
    ensureRelatedWorkOpen,
    fillRequiredAbstract,
    fillRequiredAuthor,
    fillRequiredContributor,
    languages,
    licenses,
    mockApi,
    mockRouterVisit,
    mockSetupLandingPageModal,
    type MockSetupLandingPageModalProps,
    mockUsePageProps,
    render,
    renderDataCiteForm,
    resourceTypes,
    titleTypes,
    toast,
} from './datacite-form.fixtures';

describe('DataCiteForm', () => {
    it('prefills DOI when initialDoi is provided', async () => {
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
                initialDoi="10.1234/abc"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('DOI')).toHaveValue('10.1234/abc');
    });

    it.each([
        ['10.5880/cl(s);2:3', false],
        ['10.5880/cl?2', true],
    ])('checks on leaving the field whether %s can have a landing page', async (doi, rejected) => {
        const user = userEvent.setup();
        await renderDataCiteForm();

        const doiInput = screen.getByLabelText('DOI');
        await user.type(doiInput, doi);
        expect(doiInput).toHaveValue(doi);
        await user.tab();

        if (rejected) {
            expect(await screen.findByText(/cannot provide a landing page/)).toBeInTheDocument();
            expect(doiInput).toHaveAttribute('aria-invalid', 'true');
        } else {
            expect(screen.queryByText(/cannot provide a landing page/)).not.toBeInTheDocument();
            expect(doiInput).not.toHaveAttribute('aria-invalid', 'true');
        }
    });

    describe('availability of an entered DOI', () => {
        const alreadyRegistered = /already registered at doi\.org/;
        const checkFailed = /could not check at doi\.org/;

        const answerDoiCheck = (...answers: object[]) => {
            const fetchMock = vi.mocked(global.fetch);
            const defaultFetch = fetchMock.getMockImplementation()!;
            const requests: Array<Record<string, unknown>> = [];
            fetchMock.mockImplementation(async (input, init) => {
                if (!String(input).endsWith('/api/v1/doi/validate')) return defaultFetch(input, init);
                requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
                return new Response(JSON.stringify({ is_valid_format: true, ...(answers[requests.length - 1] ?? answers.at(-1)) }), {
                    headers: { 'Content-Type': 'application/json' },
                });
            });
            return requests;
        };

        const enterDoi = async (doi: string) => {
            const user = userEvent.setup();
            const doiInput = screen.getByLabelText('DOI');
            await user.clear(doiInput);
            await user.type(doiInput, doi);
            await user.tab();
            return doiInput;
        };

        beforeEach(() => {
            vi.mocked(toast.success).mockClear();
        });

        it('confirms a DOI that neither ERNIE nor doi.org knows', async () => {
            answerDoiCheck({ exists: false, registration_status: 'not_registered' });
            await renderDataCiteForm();

            await enterDoi('10.5880/gfz.new.2026.001');

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('DOI is available', { duration: 2000 }));
            expect(screen.queryByText(alreadyRegistered)).not.toBeInTheDocument();
            expect(screen.queryByText(checkFailed)).not.toBeInTheDocument();
        });

        it.each([
            ['registered', alreadyRegistered],
            ['unknown', checkFailed],
        ])('warns without blocking when the registration status is %s', async (status, warning) => {
            answerDoiCheck({ exists: false, registration_status: status });
            await renderDataCiteForm();

            const doiInput = await enterDoi('10.5880/GFZ.1.4.2016.001');

            expect(await screen.findByText(warning)).toBeInTheDocument();
            expect(doiInput).not.toHaveAttribute('aria-invalid', 'true');
            expect(toast.success).not.toHaveBeenCalled();

            // The warning belongs to the checked DOI only.
            await userEvent.setup().type(doiInput, '2');
            expect(screen.queryByText(warning)).not.toBeInTheDocument();
        });

        it('makes no claim about the DOI that the resource already has', async () => {
            const requests = answerDoiCheck({ exists: false, registration_status: null });
            await renderDataCiteForm({ initialResourceId: '42', initialDoi: '10.5880/own.2026.001', initialPublicStatus: 'draft', canEditDoi: true });

            const doiInput = await enterDoi('10.5880/own.2026.001');

            await waitFor(() => expect(requests).toHaveLength(1));
            await waitFor(() => expect(doiInput).toBeEnabled());
            expect(requests[0]).toMatchObject({ exclude_resource_id: 42, check_registration: true });
            expect(toast.success).not.toHaveBeenCalled();
            expect(screen.queryByText(alreadyRegistered)).not.toBeInTheDocument();
        });

        it('checks a suggested DOI at doi.org as well', async () => {
            const requests = answerDoiCheck(
                {
                    exists: true,
                    existing_resource: { id: 7, title: 'Existing' },
                    last_assigned_doi: '10.5880/gfz.2026.001',
                    suggested_doi: '10.5880/gfz.2026.002',
                },
                { exists: false, registration_status: 'registered' },
            );
            await renderDataCiteForm();
            await enterDoi('10.5880/gfz.2026.001');

            await userEvent.setup().click(await screen.findByRole('button', { name: 'Use suggestion' }));

            expect(await screen.findByText(alreadyRegistered)).toBeInTheDocument();
            expect(screen.getByLabelText('DOI')).toHaveValue('10.5880/gfz.2026.002');
            expect(requests[1]).toMatchObject({ doi: '10.5880/gfz.2026.002', check_registration: true });
        });
    });

    describe('saved DOI editing', () => {
        it.each(['draft', 'curation', 'review'] as const)('keeps an authorized DOI editable in %s status', async (publicStatus) => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/original.001',
                initialPublicStatus: publicStatus,
                canEditDoi: true,
            });

            const doiInput = screen.getByLabelText('DOI');
            expect(doiInput).not.toHaveAttribute('readonly');

            await user.clear(doiInput);
            expect(doiInput).toHaveValue('');
            await user.type(doiInput, '10.5880/replacement.001');
            expect(doiInput).toHaveValue('10.5880/replacement.001');
        });

        it('locks a saved DOI when the user lacks edit permission before publication', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/beginner.001',
                initialPublicStatus: 'draft',
                canEditDoi: false,
            });

            expect(screen.getByLabelText('DOI')).toHaveAttribute('readonly');

            await user.hover(screen.getByText('DOI'));
            expect(await screen.findByText('You do not have permission to change this saved DOI.')).toBeInTheDocument();
        });

        it('locks an empty DOI field on a persisted resource when the user lacks edit permission', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialPublicStatus: 'curation',
                canEditDoi: false,
            });

            expect(screen.getByLabelText('DOI')).toHaveAttribute('readonly');

            await user.hover(screen.getByText('DOI'));
            expect(await screen.findByText('You do not have permission to change this saved DOI.')).toBeInTheDocument();
        });

        it('allows an authorized user to enter the first DOI on a persisted resource', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialPublicStatus: 'review',
                canEditDoi: true,
            });

            const doiInput = screen.getByLabelText('DOI');
            expect(doiInput).not.toHaveAttribute('readonly');

            await user.type(doiInput, '10.5880/first-persisted.001');
            expect(doiInput).toHaveValue('10.5880/first-persisted.001');
        });

        it('locks a published DOI for a non-admin even if an earlier capability is stale', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/published.001',
                initialPublicStatus: 'published',
                canEditDoi: true,
                isUserAdmin: false,
            });

            expect(screen.getByLabelText('DOI')).toHaveAttribute('readonly');

            await user.hover(screen.getByText('DOI'));
            expect(await screen.findByText('Published DOIs can only be changed by administrators.')).toBeInTheDocument();
        });

        it('allows an admin to edit a published DOI and warns about broken links', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/admin.001',
                initialPublicStatus: 'published',
                canEditDoi: true,
                isUserAdmin: true,
            });

            expect(screen.getByLabelText('DOI')).not.toHaveAttribute('readonly');

            await user.hover(screen.getByText('DOI'));
            expect(
                await screen.findByText('As an administrator, you can edit this published DOI. Changing it can break existing links.'),
            ).toBeInTheDocument();
        });

        it('keeps first-time DOI entry editable for an unsaved resource', async () => {
            await renderDataCiteForm({
                initialDoi: '10.5880/imported.001',
                canEditDoi: false,
            });

            expect(screen.getByLabelText('DOI')).not.toHaveAttribute('readonly');
        });
    });

    describe('Editor DataCite actions', () => {
        beforeEach(() => {
            mockUsePageProps.mockReturnValue({
                auth: { user: { can_register_doi: true } },
                curationAccordionOpenItems: null,
                curationAccordionRevision: null,
            });
        });

        it('does nothing on confirmation cancel, then saves, sets up a landing page, registers, and celebrates', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // The server offers no publication as long as the saved resource has no landing page.
            mockApi.get.mockImplementation((url: string) => {
                if (url.endsWith('/datacite-status')) {
                    return Promise.resolve({ state: 'unassigned', mode: 'test', can_update: false, can_publish: false, publication: null });
                }

                return url === '/api/datacite/prefixes'
                    ? Promise.resolve({ test: ['10.83279'], production: ['10.5880'], test_mode: true })
                    : undefined;
            });
            mockApi.post.mockImplementation((url: string) => {
                if (url === '/editor/resources') {
                    return Promise.resolve({ message: 'Validated', resource: { id: 42, publicStatus: 'review' } });
                }

                if (url === '/resources/42/publish-doi') {
                    return Promise.resolve({
                        success: true,
                        message: 'DOI registered successfully',
                        doi: '10.83279/example',
                        mode: 'test',
                        updated: false,
                        publishedRecordCounts: { resources: 120, igsns: 5, total: 125 },
                    });
                }

                throw new Error(`Unexpected POST ${url}`);
            });

            await renderDataCiteForm({
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Registration Dataset', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableCommunities,
                initialCommunityId: 1,
            });

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            await user.click(screen.getByTestId('datacite-action-button'));
            expect(await screen.findByTestId('editor-datacite-confirmation-dialog')).toBeInTheDocument();
            expect(mockApi.post).not.toHaveBeenCalled();

            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            expect(mockApi.post).not.toHaveBeenCalled();

            await user.click(screen.getByTestId('datacite-action-button'));
            const confirmButton = await screen.findByTestId('confirm-editor-datacite-action');
            await waitFor(() => expect(confirmButton).toBeEnabled());
            await user.click(confirmButton);

            await waitFor(() => expect(screen.getByTestId('setup-landing-page-modal')).toBeInTheDocument());
            expect(mockApi.post).toHaveBeenCalledTimes(1);
            expect(mockApi.post.mock.calls[0][0]).toBe('/editor/resources');

            let modalProps = mockSetupLandingPageModal.mock.lastCall?.[0] as MockSetupLandingPageModalProps;
            expect(modalProps.context).toBe('editor-registration');
            act(() => modalProps.onClose?.());
            expect(toast.info).toHaveBeenCalledWith('DataCite registration cancelled. Your validated resource has been saved.');
            expect(mockApi.post).toHaveBeenCalledTimes(1);

            await user.click(screen.getByTestId('datacite-action-button'));
            const secondConfirmButton = await screen.findByTestId('confirm-editor-datacite-action');
            await waitFor(() => expect(secondConfirmButton).toBeEnabled());
            await user.click(secondConfirmButton);
            await waitFor(() => expect(screen.getByTestId('setup-landing-page-modal')).toBeInTheDocument());
            expect(mockApi.post).toHaveBeenCalledTimes(2);

            modalProps = mockSetupLandingPageModal.mock.lastCall?.[0] as MockSetupLandingPageModalProps;
            await act(async () => {
                await modalProps.onSuccess?.({
                    id: 7,
                    resource_id: 42,
                    template: 'default_gfz',
                    status: 'published',
                    view_count: 0,
                    created_at: '2026-08-25T00:00:00Z',
                    updated_at: '2026-08-25T00:00:00Z',
                    public_url: 'https://example.test/landing-page',
                    preview_url: 'https://example.test/landing-page/preview',
                });
            });

            await waitFor(() => expect(mockApi.post).toHaveBeenCalledTimes(3));
            expect(mockApi.post.mock.calls[2]).toEqual([
                '/resources/42/publish-doi',
                { prefix: '10.83279', force: false, confirm_publication: true },
            ]);
            expect(await screen.findByTestId('doi-registration-success-dialog')).toBeInTheDocument();
            expect(screen.getByTestId('published-record-total')).toHaveTextContent('125');
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it.each(['published', 'dead'] as const)('shows only Update Metadata and Show LP for a %s record', async (publicStatus) => {
            await renderDataCiteForm({
                initialDoi: '10.5880/example',
                initialPublicStatus: publicStatus,
                initialTitles: [{ title: 'Published Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 7,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/landing-page',
                    preview_url: null,
                    external_url: null,
                },
            });

            expect(screen.getByRole('button', { name: 'Update DataCite metadata' })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Show LP' })).toBeInTheDocument();
            expect(screen.queryByTestId('save-draft-button')).not.toBeInTheDocument();
            expect(screen.queryByTestId('save-resource-button')).not.toBeInTheDocument();
        });

        it('offers local validation on a published resource while URL label updates are pending', async () => {
            const user = userEvent.setup();
            const url = 'https://example.org/catalogue';
            mockApi.post.mockResolvedValue({
                occurrences: [
                    {
                        id: 8,
                        resourceId: 7,
                        resourceTitle: 'Earlier record',
                        identifier: url,
                        relationType: 'Cites',
                        label: 'Old',
                        token: 'proof',
                    },
                ],
                nextCursor: null,
            });
            await renderDataCiteForm({ initialResourceId: '42', initialPublicStatus: 'published' });
            await ensureRelatedWorkOpen(user);
            const section = within(screen.getByTestId('related-work-section'));
            await user.click(section.getByRole('button', { name: 'Import CSV' }));
            const file = new File([], 'labels.csv', { type: 'text/csv' });
            Object.defineProperty(file, 'text', { value: async () => 'identifier;relation_type;label\n' + url + ';Cites;Replacement' });
            await user.upload(document.getElementById('csv-upload')!, file);

            const dialog = within(await screen.findByRole('dialog', { name: 'Review URL labels' }));
            await user.click(dialog.getByRole('radio', { name: /CSV.*Replacement/ }));
            await user.click(dialog.getByRole('checkbox', { name: /Earlier record/ }));
            await user.click(dialog.getByRole('button', { name: /Import 1/ }));
            expect(screen.getByTestId('save-resource-button')).toBeEnabled();
            expect(screen.queryByTestId('save-draft-button')).not.toBeInTheDocument();

            await user.click(section.getByRole('button', { name: 'Discard pending updates' }));
            expect(screen.queryByTestId('save-resource-button')).not.toBeInTheDocument();
        });

        it.each(['draft', 'curation', 'review'] as const)('offers explicit publication for a preassigned DOI in %s status', async (publicStatus) => {
            await renderDataCiteForm({
                initialDoi: ' 10.5880/legacy-resource ',
                initialPublicStatus: publicStatus,
                initialTitles: [{ title: 'Imported legacy dataset', titleType: 'main-title' }],
            });

            expect(screen.getByRole('button', { name: 'Publish DOI and landing page' })).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'Update DataCite metadata' })).not.toBeInTheDocument();
            expect(screen.getByTestId('save-draft-button')).toBeInTheDocument();
            expect(screen.getByTestId('save-resource-button')).toBeInTheDocument();
        });

        it('opens publication confirmation without requiring a prefix for an imported review resource', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/legacy-resource',
                initialPublicStatus: 'review',
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Imported legacy dataset', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableCommunities,
                initialCommunityId: 1,
                initialLandingPage: {
                    id: 7,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/landing-page',
                    preview_url: 'https://example.test/landing-page/preview',
                    external_url: null,
                },
            });

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);
            await user.click(screen.getByRole('button', { name: 'Publish DOI and landing page' }));

            expect(await screen.findByRole('heading', { name: 'Confirm DOI and landing page publication' })).toBeInTheDocument();
            expect(screen.getByText('Existing DOI')).toBeInTheDocument();
            expect(screen.queryByLabelText(/DOI prefix/)).not.toBeInTheDocument();
            await waitFor(() => expect(screen.getByRole('button', { name: 'Publish DOI and landing page' })).toBeEnabled());
        });

        it.each(['published', 'dead'] as const)('opens a %s landing page without saving invalid editor changes', async (publicStatus) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);

            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/example',
                initialPublicStatus: publicStatus,
                initialTitles: [{ title: '', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 7,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/landing-page',
                    preview_url: null,
                    external_url: null,
                },
            });

            const showLandingPageButton = screen.getByRole('button', { name: 'Show LP' });
            expect(showLandingPageButton).toBeEnabled();

            await user.click(showLandingPageButton);

            expect(openSpy).toHaveBeenCalledWith('https://example.test/landing-page', '_blank', 'noopener,noreferrer');
            expect(mockApi.post).not.toHaveBeenCalled();
        });

        it('saves corrected metadata and explicitly publishes a missing DOI for a public landing page', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            mockApi.get.mockImplementation((url) => {
                if (url.endsWith('/datacite-status')) {
                    return Promise.resolve({ state: 'missing', mode: 'production', can_update: false, can_publish: true, publication: null });
                }

                return url === '/api/datacite/prefixes'
                    ? Promise.resolve({ test: ['10.83279'], production: ['10.5880'], test_mode: false })
                    : undefined;
            });
            mockApi.post
                .mockResolvedValueOnce({ message: 'Validated', resource: { id: 42, publicStatus: 'published' } })
                .mockResolvedValueOnce({ success: true, doi: '10.5880/preassigned', mode: 'production', updated: false });

            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/preassigned',
                initialPublicStatus: 'published',
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Dataset with a preassigned DOI', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableCommunities,
                initialCommunityId: 1,
                initialLandingPage: {
                    id: 7,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/landing-page',
                    preview_url: null,
                    external_url: null,
                },
            });

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);
            await user.click(screen.getByRole('button', { name: 'Update DataCite metadata' }));
            const confirmButton = await screen.findByRole('button', { name: 'Publish DOI and landing page' });
            expect(mockApi.post).not.toHaveBeenCalled();
            await user.click(confirmButton);

            await waitFor(() => expect(mockApi.post).toHaveBeenCalledTimes(2));
            expect(mockApi.post.mock.calls[0][0]).toBe('/editor/resources');
            expect(mockApi.post).toHaveBeenNthCalledWith(2, '/resources/42/publish-doi', { prefix: '', force: false, confirm_publication: true });
        });

        it.each(['success', 'temporary-busy', 'superseded'] as const)(
            'confirms, saves, and updates a published record after %s',
            { timeout: 60000 },
            async (outcome) => {
                using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});

                const user = userEvent.setup({ pointerEventsCheck: 0 });
                const busyMessage =
                    outcome === 'superseded'
                        ? 'A newer DOI update superseded this request. Reload the resource before retrying.'
                        : 'Your metadata is saved in ERNIE. DataCite is temporarily busy; the external update has not been confirmed. Please retry shortly.';
                let updateAttempts = 0;

                mockApi.post.mockImplementation((url: string) => {
                    if (url === '/editor/resources') {
                        return Promise.resolve({
                            message: 'Validated',
                            resource: { id: 42, publicStatus: 'published' },
                            relatedWorkLabels: [{ id: 11, citation_label: 'Accepted citation', citation_label_hash: 'accepted' }],
                        });
                    }

                    if (url === '/resources/42/update-datacite-metadata') {
                        if (outcome !== 'success' && updateAttempts++ === 0) {
                            return Promise.reject(
                                new ApiError('Request failed', outcome === 'superseded' ? 409 : 503, {
                                    error: outcome === 'superseded' ? 'doi_update_superseded' : 'datacite_temporarily_busy',
                                    message: busyMessage,
                                }),
                            );
                        }
                        return Promise.resolve({
                            success: true,
                            message: 'DOI metadata updated successfully',
                            doi: '10.5880/example',
                            mode: 'production',
                            updated: true,
                        });
                    }

                    throw new Error(`Unexpected POST ${url}`);
                });

                await renderDataCiteForm({
                    initialResourceId: '42',
                    initialDoi: '10.5880/example',
                    initialPublicStatus: 'published',
                    initialYear: '2024',
                    initialResourceType: '1',
                    initialTitles: [{ title: 'Published Dataset', titleType: 'main-title' }],
                    initialRelatedWorks: [{ identifier: '10.1234/related', identifier_type: 'DOI', relation_type: 'Cites' }],
                    initialLicenses: ['MIT'],
                    availableCommunities,
                    initialCommunityId: 1,
                    initialLandingPage: {
                        id: 7,
                        is_published: true,
                        status: 'published',
                        public_url: 'https://example.test/landing-page',
                        preview_url: null,
                        external_url: null,
                    },
                });

                await fillRequiredAuthor(user);
                await fillRequiredContributor(user);
                await fillRequiredAbstract(user);
                await user.click(screen.getByRole('button', { name: 'Update DataCite metadata' }));
                expect(mockApi.post).not.toHaveBeenCalled();

                const confirmButton = await screen.findByTestId('confirm-editor-datacite-action');
                await waitFor(() => expect(confirmButton).toBeEnabled());
                await user.click(confirmButton);

                await waitFor(() => expect(mockApi.post).toHaveBeenCalledTimes(2));
                expect(mockApi.post.mock.calls[0][0]).toBe('/editor/resources');
                expect(mockApi.post.mock.calls[1]).toEqual(['/resources/42/update-datacite-metadata', { prefix: '', force: false }]);
                if (outcome !== 'success') {
                    expect(await screen.findByText(busyMessage)).toBeInTheDocument();
                    expect(mockRouterVisit).not.toHaveBeenCalled();
                    expect(screen.getByDisplayValue('Published Dataset')).toBeInTheDocument();
                    await waitFor(() => expect(confirmButton).toBeEnabled());
                    await user.click(confirmButton);
                    await waitFor(() => expect(mockApi.post).toHaveBeenCalledTimes(3));
                    expect(mockApi.post.mock.calls.filter(([url]) => url === '/editor/resources')).toHaveLength(1);
                }
                expect(mockRouterVisit).toHaveBeenCalledWith('/resources');
                expect(screen.queryByTestId('doi-registration-success-dialog')).not.toBeInTheDocument();
                const unload = new Event('beforeunload', { cancelable: true });
                window.dispatchEvent(unload);
                expect(unload.defaultPrevented).toBe(false);

                expect(diagnostic).toHaveBeenCalledTimes(outcome === 'success' ? 0 : 1);
                if (outcome !== 'success')
                    expect(diagnostic).toHaveBeenCalledWith(
                        'Editor DataCite action failed',
                        expect.objectContaining({ name: 'ApiError', status: outcome === 'superseded' ? 409 : 503 }),
                    );
            },
        );
    });
});

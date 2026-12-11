import userEvent from '@testing-library/user-event';
import { act, screen, waitFor, within } from '@tests/vitest/utils/render';
import { describe, it } from 'vitest';

import {
    authorRoles,
    availableCommunities,
    axios,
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
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

            mockedAxios.post.mockImplementation((url: string) => {
                if (url === '/editor/resources') {
                    return Promise.resolve({
                        data: { message: 'Validated', resource: { id: 42, publicStatus: 'review' } },
                        status: 200,
                    });
                }

                if (url === '/resources/42/publish-doi') {
                    return Promise.resolve({
                        data: {
                            success: true,
                            message: 'DOI registered successfully',
                            doi: '10.83279/example',
                            mode: 'test',
                            updated: false,
                            publishedRecordCounts: { resources: 120, igsns: 5, total: 125 },
                        },
                        status: 200,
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
            expect(mockedAxios.post).not.toHaveBeenCalled();

            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            expect(mockedAxios.post).not.toHaveBeenCalled();

            await user.click(screen.getByTestId('datacite-action-button'));
            const confirmButton = await screen.findByTestId('confirm-editor-datacite-action');
            await waitFor(() => expect(confirmButton).toBeEnabled());
            await user.click(confirmButton);

            await waitFor(() => expect(screen.getByTestId('setup-landing-page-modal')).toBeInTheDocument());
            expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            expect(mockedAxios.post.mock.calls[0][0]).toBe('/editor/resources');

            let modalProps = mockSetupLandingPageModal.mock.lastCall?.[0] as MockSetupLandingPageModalProps;
            expect(modalProps.context).toBe('editor-registration');
            act(() => modalProps.onClose?.());
            expect(toast.info).toHaveBeenCalledWith('DataCite registration cancelled. Your validated resource has been saved.');
            expect(mockedAxios.post).toHaveBeenCalledTimes(1);

            await user.click(screen.getByTestId('datacite-action-button'));
            const secondConfirmButton = await screen.findByTestId('confirm-editor-datacite-action');
            await waitFor(() => expect(secondConfirmButton).toBeEnabled());
            await user.click(secondConfirmButton);
            await waitFor(() => expect(screen.getByTestId('setup-landing-page-modal')).toBeInTheDocument());
            expect(mockedAxios.post).toHaveBeenCalledTimes(2);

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

            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(3));
            expect(mockedAxios.post.mock.calls[2]).toEqual([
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
            vi.mocked(axios.post).mockResolvedValue({
                data: {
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
                },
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
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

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
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('saves corrected metadata and explicitly publishes a missing DOI for a public landing page', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            vi.mocked(axios.get).mockImplementation((url) =>
                Promise.resolve({
                    data: url.endsWith('/datacite-status')
                        ? { state: 'missing', mode: 'production', can_update: false, can_publish: true, publication: null }
                        : { test: ['10.83279'], production: ['10.5880'], test_mode: false },
                }),
            );
            vi.mocked(axios.post)
                .mockResolvedValueOnce({ data: { message: 'Validated', resource: { id: 42, publicStatus: 'published' } } })
                .mockResolvedValueOnce({ data: { success: true, doi: '10.5880/preassigned', mode: 'production', updated: false } });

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
            expect(axios.post).not.toHaveBeenCalled();
            await user.click(confirmButton);

            await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(2));
            expect(vi.mocked(axios.post).mock.calls[0][0]).toBe('/editor/resources');
            expect(axios.post).toHaveBeenNthCalledWith(2, '/resources/42/publish-doi', { prefix: '', force: false, confirm_publication: true });
        });

        it.each(['success', 'temporary-busy', 'superseded'] as const)(
            'confirms, saves, and updates a published record after %s',
            { timeout: 60000 },
            async (outcome) => {
                using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});

                const user = userEvent.setup({ pointerEventsCheck: 0 });
                const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
                const busyMessage =
                    outcome === 'superseded'
                        ? 'A newer DOI update superseded this request. Reload the resource before retrying.'
                        : 'Your metadata is saved in ERNIE. DataCite is temporarily busy; the external update has not been confirmed. Please retry shortly.';
                let updateAttempts = 0;

                mockedAxios.post.mockImplementation((url: string) => {
                    if (url === '/editor/resources') {
                        return Promise.resolve({
                            data: {
                                message: 'Validated',
                                resource: { id: 42, publicStatus: 'published' },
                                relatedWorkLabels: [{ id: 11, citation_label: 'Accepted citation', citation_label_hash: 'accepted' }],
                            },
                            status: 200,
                        });
                    }

                    if (url === '/resources/42/update-datacite-metadata') {
                        if (outcome !== 'success' && updateAttempts++ === 0) {
                            return Promise.reject({
                                isAxiosError: true,
                                response: {
                                    status: outcome === 'superseded' ? 409 : 503,
                                    data: {
                                        error: outcome === 'superseded' ? 'doi_update_superseded' : 'datacite_temporarily_busy',
                                        message: busyMessage,
                                    },
                                },
                            });
                        }
                        return Promise.resolve({
                            data: {
                                success: true,
                                message: 'DOI metadata updated successfully',
                                doi: '10.5880/example',
                                mode: 'production',
                                updated: true,
                            },
                            status: 200,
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
                expect(mockedAxios.post).not.toHaveBeenCalled();

                const confirmButton = await screen.findByTestId('confirm-editor-datacite-action');
                await waitFor(() => expect(confirmButton).toBeEnabled());
                await user.click(confirmButton);

                await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(2));
                expect(mockedAxios.post.mock.calls[0][0]).toBe('/editor/resources');
                expect(mockedAxios.post.mock.calls[1]).toEqual(['/resources/42/update-datacite-metadata', { prefix: '', force: false }]);
                if (outcome !== 'success') {
                    expect(await screen.findByText(busyMessage)).toBeInTheDocument();
                    expect(mockRouterVisit).not.toHaveBeenCalled();
                    expect(screen.getByDisplayValue('Published Dataset')).toBeInTheDocument();
                    await waitFor(() => expect(confirmButton).toBeEnabled());
                    await user.click(confirmButton);
                    await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(3));
                    expect(mockedAxios.post.mock.calls.filter(([url]) => url === '/editor/resources')).toHaveLength(1);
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
                        expect.objectContaining({
                            isAxiosError: true,
                            response: expect.objectContaining({ status: outcome === 'superseded' ? 409 : 503 }),
                        }),
                    );
            },
        );
    });
});

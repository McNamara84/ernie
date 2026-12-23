import userEvent from '@testing-library/user-event';
import { act, fireEvent, screen, waitFor, within } from '@tests/vitest/utils/render';
import { describe, it } from 'vitest';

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
    ensureDatesOpen,
    ensureRelatedWorkOpen,
    fillRequiredAbstract,
    fillRequiredAuthor,
    fillRequiredContributor,
    getAccordionTrigger,
    getResourceInfoSection,
    getSaveAxiosCall,
    languages,
    licenses,
    mockRouterPut,
    mockRouterReplace,
    mockRouterVisit,
    pasteText,
    render,
    renderDataCiteForm,
    resourceTypes,
    titleTypes,
    toast,
} from './datacite-form.fixtures';

describe('DataCiteForm', () => {
    it('save button is always enabled regardless of required fields', { timeout: 60000 }, async () => {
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

        const saveButton = screen.getByRole('button', { name: 'Validate' });

        // Save button should always be enabled, even when required fields are empty
        expect(saveButton).toBeEnabled();
        expect(saveButton).toHaveAttribute('aria-disabled', 'false');
    });

    it('shows validation error list when saving with missing required fields', { timeout: 60000 }, async () => {
        const { container } = await render(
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

        // Submit the form without filling any required fields
        const formElement = container.querySelector('form')!;
        await act(async () => {
            fireEvent.submit(formElement);
        });

        // ValidationAlert should show with the error summary
        await waitFor(() => {
            expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
        });

        // Individual missing field messages should be listed
        expect(screen.getByRole('button', { name: /^Main Title is required\.$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Publication Year is required\.$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Resource Type is required\.$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^At least one License is required\.$/i })).toBeInTheDocument();
    });

    it('shows validation error list on every save attempt, not just the first', { timeout: 60000 }, async () => {
        const { container } = await render(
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

        const formElement = container.querySelector('form')!;

        // First save attempt
        await act(async () => {
            fireEvent.submit(formElement);
        });
        await waitFor(() => {
            expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
        });
        expect(screen.getByRole('button', { name: /^Main Title is required\.$/i })).toBeInTheDocument();

        // Second save attempt — error list must still appear
        await act(async () => {
            fireEvent.submit(formElement);
        });
        await waitFor(() => {
            expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
        });
        expect(screen.getByRole('button', { name: /^Main Title is required\.$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Publication Year is required\.$/i })).toBeInTheDocument();
    });

    it('shows validation feedback when saving fails', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const validationResponse = {
            message: 'Validation failed',
            errors: {
                titles: ['A main title is required.'],
            },
        };

        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockRejectedValue({
            response: {
                status: 422,
                data: validationResponse,
            },
            isAxiosError: true,
        });

        const view = await render(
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
                initialTitles={[
                    { title: 'Primary Dataset', titleType: 'main-title' },
                    { title: 'Only Subtitle', titleType: 'subtitle' },
                ]}
                initialLicenses={['MIT']}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const saveButton = screen.getByRole('button', { name: /^validate$/i });
        await fillRequiredAuthor(user);
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);

        vi.mocked(axios.put).mockClear();

        const focusOrder: EventTarget[] = [];
        const recordFocus = (event: FocusEvent) => {
            if (event.target) focusOrder.push(event.target);
        };
        view.container.addEventListener('focusin', recordFocus);
        try {
            await user.click(saveButton);

            expect(axios.post).toHaveBeenCalledWith(
                '/editor/resources',
                expect.any(Object), // data payload
                expect.any(Object), // config (headers, etc.)
            );

            // Get the save operation axios call
            const saveCall = getSaveAxiosCall();
            expect(saveCall).toBeDefined();
            const fetchArgs = saveCall![1];
            expect(fetchArgs).toBeDefined();
            const headers = (fetchArgs as RequestInit).headers as Record<string, string>;

            // Note: In real usage, axios interceptors add CSRF headers.
            // In tests with mocked axios, we verify basic request structure.
            expect(headers).toMatchObject({
                'Content-Type': 'application/json',
                Accept: 'application/json',
            });

            const body = JSON.parse((fetchArgs as RequestInit).body as string);
            expect(body).toMatchObject({
                licenses: ['MIT'],
                titles: [
                    {
                        title: 'Primary Dataset',
                        titleType: 'main-title',
                    },
                    {
                        title: 'Only Subtitle',
                        titleType: 'subtitle',
                    },
                ],
            });

            const alert = await screen.findByTestId('global-validation-alert');
            const title = screen.getByTestId('main-title-input');
            await waitFor(() => expect(focusOrder.includes(alert)).toBe(true));
            // After announcing the summary, the editor moves focus to the invalid field.
            await waitFor(() => expect(document.activeElement === title).toBe(true));
            expect(focusOrder.indexOf(title)).toBeGreaterThan(focusOrder.indexOf(alert));
            expect(screen.getByText('Validation failed')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /^A main title is required\.$/i })).toBeInTheDocument();
            // Should NOT redirect on validation failure (Issue #624)
            expect(mockRouterVisit).not.toHaveBeenCalled();
            // Observe beyond the preference debounce: validation-driven expansion must not be persisted.
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 450));
            });
            expect(axios.put).not.toHaveBeenCalled();
            expect(mockRouterPut).not.toHaveBeenCalled();
        } finally {
            view.container.removeEventListener('focusin', recordFocus);
            await act(async () => {
                view.unmount();
            });
        }
    });

    it('marks the community field invalid for backend community element errors', { timeout: 20000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const backendErrorCommunities = [
            { id: 1, name: 'Invalid Community' },
            { id: 2, name: 'Replacement Community' },
        ];

        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockRejectedValue({
            response: {
                status: 422,
                data: {
                    message: 'Validation failed',
                    errors: {
                        'communities.0': ['Selected community is invalid.'],
                    },
                },
            },
            isAxiosError: true,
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
                initialTitles={[{ title: 'Primary Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                availableCommunities={backendErrorCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /^Selected community is invalid\.$/i })).toBeInTheDocument();
        });

        const communitySelect = screen.getByTestId('community-select');
        expect(communitySelect).toHaveAttribute('aria-invalid', 'true');
        expect(communitySelect.parentElement).not.toBeNull();
        expect(within(communitySelect.parentElement!).getByText('Selected community is invalid.')).toBeInTheDocument();

        await user.click(communitySelect);
        await user.click(screen.getByText('Replacement Community'));

        await waitFor(() => {
            expect(communitySelect).toHaveAttribute('aria-invalid', 'false');
            expect(within(communitySelect.parentElement!).queryByText('Selected community is invalid.')).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /^Selected community is invalid\.$/i })).not.toBeInTheDocument();
        });
    });

    it('renders client-side submit blockers as clickable navigation errors for community selection', { timeout: 20000 }, async () => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(performance.now());
            return 1;
        });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
                availableCommunities={availableCommunities}
            />,
        );

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user, 'This is a sufficiently long abstract for client-side validation coverage.');

        const communitySelect = screen.getByTestId('community-select');
        const communityScrollSpy = vi.spyOn(communitySelect, 'scrollIntoView');

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /^A community is required\.$/i })).toBeInTheDocument();
        });
        expect(axios.post).not.toHaveBeenCalled();
        expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
        await waitFor(() => {
            expect(communityScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
        });

        communityScrollSpy.mockClear();

        await user.click(screen.getByRole('button', { name: /^A community is required\.$/i }));

        await waitFor(() => {
            expect(communityScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
        });
        expect(getResourceInfoSection()).toBeVisible();
        expect(getResourceInfoSection().querySelector('[data-slot="accordion-trigger"]')).toBeNull();
        expect(axios.put).not.toHaveBeenCalled();
        expect(mockRouterPut).not.toHaveBeenCalled();
    });

    it('clears the inline required community error after a community is selected', { timeout: 20000 }, async () => {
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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
                availableCommunities={availableCommunities}
            />,
        );

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user, 'This is a sufficiently long abstract for community inline error clearing.');

        const communitySelect = screen.getByTestId('community-select');

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(communitySelect).toHaveAttribute('aria-invalid', 'true');
        });
        expect(communitySelect.parentElement).not.toBeNull();
        expect(within(communitySelect.parentElement!).getByText('A community is required.')).toBeInTheDocument();

        await user.click(communitySelect);
        await user.click(screen.getByText('Test Community'));

        await waitFor(() => {
            expect(communitySelect).toHaveAttribute('aria-invalid', 'false');
            expect(within(communitySelect.parentElement!).queryByText('A community is required.')).not.toBeInTheDocument();
        });
    });

    it('reopens and scrolls to the authors section when a client-side author error is clicked', { timeout: 20000 }, async () => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(performance.now());
            return 1;
        });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
                availableCommunities={availableCommunities}
            />,
        );

        await fillRequiredAbstract(user, 'This is a sufficiently long abstract for author navigation coverage.');

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /^At least one author is required\.$/i })).toBeInTheDocument();
        });
        expect(axios.post).not.toHaveBeenCalled();

        const authorsTrigger = getAccordionTrigger(/Authors/i);
        const authorsScrollSpy = vi.spyOn(authorsTrigger, 'scrollIntoView');

        await user.click(screen.getByRole('button', { name: /^At least one author is required\.$/i }));

        await waitFor(() => {
            expect(authorsTrigger).toHaveAttribute('aria-expanded', 'true');
            expect(authorsScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
        });

        authorsScrollSpy.mockClear();
        await user.click(authorsTrigger);
        expect(authorsTrigger).toHaveAttribute('aria-expanded', 'false');

        await user.click(screen.getByRole('button', { name: /^At least one author is required\.$/i }));

        await waitFor(() => {
            expect(authorsTrigger).toHaveAttribute('aria-expanded', 'true');
            expect(authorsScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
        });
    });

    it('stops scrolling to an error when the editor is left', { timeout: 20000 }, async () => {
        const scrollAnchoring = () => document.documentElement.style.getPropertyValue('overflow-anchor');
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const view = await renderDataCiteForm({ initialTitles: [{ title: 'Primary Title', titleType: 'main-title' }] });

        await user.click(screen.getByRole('button', { name: /^validate$/i }));
        await user.click(await screen.findByRole('button', { name: /^At least one author is required\.$/i }));
        expect(scrollAnchoring()).toBe('none');

        view.unmount();
        expect(scrollAnchoring()).toBe('');
    });

    it('shows clickable funding reference navigation errors before submit reaches the backend', { timeout: 20000 }, async () => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(performance.now());
            return 1;
        });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                initialDescriptions={[
                    {
                        type: 'Abstract',
                        description: 'This is a sufficiently long abstract for funding validation coverage.',
                    },
                ]}
                initialCommunityId={1}
                initialFundingReferences={[
                    {
                        id: 'funding-1',
                        funderName: '',
                        funderIdentifier: '',
                        funderIdentifierType: null,
                        awardNumber: '',
                        awardUri: '',
                        awardTitle: '',
                        isExpanded: false,
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
                availableCommunities={availableCommunities}
            />,
        );

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(
                screen.getByRole('button', { name: /^Please fix the validation errors in the Funding References section before submitting\.$/i }),
            ).toBeInTheDocument();
        });
        expect(axios.post).not.toHaveBeenCalled();

        const fundingTrigger = getAccordionTrigger(/Funding References/i);
        await user.click(fundingTrigger);
        expect(fundingTrigger).toHaveAttribute('aria-expanded', 'false');
        await waitFor(() => {
            expect(axios.put).toHaveBeenCalled();
        });
        vi.mocked(axios.put).mockClear();

        const fundingScrollSpy = vi.spyOn(fundingTrigger, 'scrollIntoView');

        vi.useFakeTimers();
        const animationFrameSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(performance.now());
            return 1;
        });

        try {
            fireEvent.click(
                screen.getByRole('button', { name: /^Please fix the validation errors in the Funding References section before submitting\.$/i }),
            );
            expect(fundingTrigger).toHaveAttribute('aria-expanded', 'true');

            await act(async () => {
                await vi.advanceTimersByTimeAsync(200);
            });

            expect(fundingScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });

            await act(async () => {
                await vi.advanceTimersByTimeAsync(250);
            });

            expect(axios.put).not.toHaveBeenCalled();
            expect(mockRouterPut).not.toHaveBeenCalled();
        } finally {
            animationFrameSpy.mockRestore();
            vi.useRealTimers();
        }
    });

    describe('Local validation actions', () => {
        const renderFormWithDefaults = async (overrides = {}) =>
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
                    initialTitles={[{ title: 'Test Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                    {...overrides}
                />,
            );

        it('does not synchronize with DataCite or redirect after local validation', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: {
                    message: 'Resource saved!',
                    resource: { id: 1 },
                    dataCiteSync: {
                        attempted: true,
                        success: true,
                        errorMessage: null,
                        doi: '10.5880/test.2024.001',
                    },
                },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource saved!'));

            expect(window.location.search).toBe('?resourceId=1');
            expect(mockRouterReplace).toHaveBeenCalledWith(expect.objectContaining({ url: '/editor?resourceId=1' }));
            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(toast.success).not.toHaveBeenCalledWith('DataCite metadata synchronized', expect.anything());
        });

        it('ignores obsolete DataCite warning fields in a local-save response', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: {
                    message: 'Resource saved!',
                    resource: { id: 1 },
                    dataCiteSync: {
                        attempted: true,
                        success: false,
                        errorMessage: 'API timeout',
                        doi: '10.5880/test.2024.001',
                    },
                },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource saved!'));

            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(toast.warning).not.toHaveBeenCalledWith('DataCite update failed', expect.anything());
        });

        it('does not show DataCite feedback during local validation', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: {
                    message: 'Resource saved!',
                    resource: { id: 1 },
                    dataCiteSync: {
                        attempted: true,
                        success: true,
                        errorMessage: null,
                        doi: null,
                    },
                },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource saved!'));

            expect(toast.success).not.toHaveBeenCalledWith('DataCite metadata synchronized', expect.anything());
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('stays in the editor after successful validation', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Make router.visit call onError instead of onSuccess
            mockRouterVisit.mockImplementation((_url: string, options?: { onError?: () => void }) => {
                options?.onError?.();
            });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: { message: 'Resource saved!' },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource saved!'));
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('persists the resource ID so a second local validation updates instead of duplicating', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // First save: backend returns resource ID, but navigation fails
            mockRouterVisit.mockImplementation((_url: string, options?: { onError?: () => void }) => {
                options?.onError?.();
            });

            const mockPost = (axios as unknown as { post: ReturnType<typeof vi.fn> }).post;
            mockPost.mockResolvedValue({
                data: { message: 'Resource saved!', resource: { id: 42 } },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(mockPost).toHaveBeenCalledOnce());

            // Reset mocks for second save — navigation succeeds this time
            mockPost.mockClear();
            mockPost.mockResolvedValue({
                data: { message: 'Resource updated!' },
                status: 200,
            });
            mockRouterVisit.mockClear();

            // Second save
            await user.click(saveButton);

            await waitFor(() => {
                expect(mockPost).toHaveBeenCalled();
            });

            // The second save payload should include the resource ID from the first save
            const secondPayload = mockPost.mock.calls[0][1];
            expect(secondPayload.resourceId).toBe(42);
        });

        it('keeps the retained GeoLocation ID on the next draft save after merging a new copy', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const entry = {
                id: 'new-first',
                type: 'point' as const,
                latMin: '52',
                lonMin: '13',
                latMax: '',
                lonMax: '',
                startDate: '',
                endDate: '',
                startTime: '',
                endTime: '',
                timezone: '',
                description: 'GFZ',
            };
            const mockPost = vi.mocked(axios.post);
            mockPost.mockResolvedValue({
                status: 200,
                data: {
                    resource: { id: 99 },
                    geoLocationChanges: {
                        removedCount: 1,
                        idMap: { 'new-first': '21', 'new-copy': '21' },
                        removedIds: ['new-copy'],
                    },
                },
            });
            await renderDataCiteForm({
                initialTitles: [{ title: 'Location draft', titleType: 'main-title' }],
                initialSpatialTemporalCoverages: [entry, { ...entry, id: 'new-copy' }],
            });
            const spatialTrigger = screen.getByRole('button', { name: /^Spatial and Temporal Coverage/ });
            if (spatialTrigger.getAttribute('aria-expanded') !== 'true') await user.click(spatialTrigger);
            await user.click(screen.getByText('Coverage Entry #1'));
            const descriptionField = document.getElementById('description-new-first');
            expect(descriptionField).not.toBeNull();
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(toast.info).toHaveBeenCalledWith('1 identical location entry was merged.'));
            expect(document.getElementById('description-new-first')).toBe(descriptionField);
            mockPost.mockClear();
            mockPost.mockResolvedValue({ status: 200, data: { resource: { id: 99 } } });
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockPost).toHaveBeenCalled());
            expect(mockPost.mock.calls[0][1]).toEqual(
                expect.objectContaining({
                    spatialTemporalCoverages: [expect.objectContaining({ id: '21', description: 'GFZ' })],
                }),
            );
        });

        it('uses the saved resource ID on subsequent draft saves without leaving the editor', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockPost = (axios as unknown as { post: ReturnType<typeof vi.fn> }).post;
            mockPost.mockResolvedValue({
                data: { message: 'Draft saved!', resource: { id: 99 } },
                status: 200,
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

            // Fill title to enable draft save
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await pasteText(user, mainTitleInput, 'Test Draft Title');

            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            await waitFor(() => {
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=99');
            });
            expect(mockRouterVisit).not.toHaveBeenCalled();

            // Reset mocks for second draft save
            mockPost.mockClear();
            mockPost.mockResolvedValue({
                data: { message: 'Draft updated!' },
                status: 200,
            });
            // Second draft save
            await user.click(draftButton);

            await waitFor(() => {
                expect(mockPost).toHaveBeenCalled();
            });

            // The second draft save payload should include the resource ID from the first save
            const secondPayload = mockPost.mock.calls[0][1];
            expect(secondPayload.resourceId).toBe(99);
            expect(mockRouterReplace).toHaveBeenCalledTimes(2);
        });

        it('does not redirect on client-side validation failure', { timeout: 60000 }, async () => {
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

            // Submit without filling required fields
            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            // Should stay on editor — no redirect
            expect(mockRouterVisit).not.toHaveBeenCalled();

            // Validation error should be displayed
            await waitFor(() => {
                expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
            });
        });

        it('does not redirect on backend 422 validation error', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockRejectedValue({
                response: {
                    status: 422,
                    data: { message: 'Validation failed', errors: { year: ['Year is required.'] } },
                },
                isAxiosError: true,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            // Should NOT redirect on backend error
            await waitFor(() => {
                expect(screen.getByText('Validation failed')).toBeInTheDocument();
            });
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('does not redirect on network error', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            vi.spyOn(console, 'error').mockImplementation(() => {});

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockRejectedValue(new Error('Network Error'));

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            // Should NOT redirect on network error
            await waitFor(() => {
                expect(screen.getByText('A network error prevented saving the resource. Please try again.')).toBeInTheDocument();
            });
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('does not redirect on CSRF 419 error', { timeout: 60000 }, async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});

            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockRejectedValue({
                response: { status: 419, data: {} },
                isAxiosError: true,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            // Should NOT redirect on CSRF error
            await waitFor(() => {
                expect(screen.getByText('Your session has expired. Please refresh the page and try again.')).toBeInTheDocument();
            });
            expect(mockRouterVisit).not.toHaveBeenCalled();

            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('CSRF token mismatch detected');
        });

        it('uses the local-validation default success message when the backend returns none', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: {},
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource is valid and has been saved.'));
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('no success modal is rendered in the DOM', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: { message: 'Saved!' },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved!'));

            // No success dialog should ever appear
            expect(screen.queryByRole('dialog', { name: /successfully saved resource/i })).not.toBeInTheDocument();
        });
    });

    describe('Section-level validation alerts suppressed until submit', () => {
        const renderForm = async (overrides = {}) =>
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
                    {...overrides}
                />,
            );

        it('does not show author validation alert on initial render', { timeout: 30000 }, async () => {
            await renderForm();

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureAuthorsOpen(user);

            expect(screen.queryByText('Required fields missing')).not.toBeInTheDocument();
            expect(screen.queryByText('At least one author is required')).not.toBeInTheDocument();
        });

        it('does not show author validation alert after adding an empty author', { timeout: 30000 }, async () => {
            await renderForm();

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureAuthorsOpen(user);

            const addButton =
                screen.queryByRole('button', { name: /Add [Ff]irst [Aa]uthor/i }) ?? screen.getByRole('button', { name: /Add [Aa]uthor/i });
            await user.click(addButton);

            expect(screen.queryByText('Last name is required', { exact: false })).not.toBeInTheDocument();
        });

        it('shows author validation alert after submit attempt with empty authors', { timeout: 60000 }, async () => {
            await renderForm({
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Test', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableCommunities,
                initialCommunityId: 1,
            });

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const saveButton = screen.getByRole('button', { name: /^validate$/i });

            // Fill abstract so author is the only missing field in that section
            await fillRequiredAbstract(user);
            await fillRequiredContributor(user);

            await user.click(saveButton);

            await ensureAuthorsOpen(user);
            await waitFor(() => {
                expect(screen.getByText('At least one author is required')).toBeInTheDocument();
            });
        });

        it('stays on the editor after successful local validation', { timeout: 60000 }, async () => {
            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: { message: 'Saved!' },
                status: 200,
            });

            await renderForm({
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Test', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableCommunities,
                initialCommunityId: 1,
            });

            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved!'));
            expect(mockRouterVisit).not.toHaveBeenCalled();

            // Should NOT show success modal
            expect(screen.queryByRole('dialog', { name: /successfully saved resource/i })).not.toBeInTheDocument();
        });

        it('does not show date validation alert on initial render', { timeout: 30000 }, async () => {
            await renderForm();

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureDatesOpen(user);

            expect(screen.queryByText('Date validation issues')).not.toBeInTheDocument();
        });

        it('hides date validation alert after successful draft save', { timeout: 60000 }, async () => {
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 99 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderForm();

            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Fill Main Title to enable draft button
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await pasteText(user, mainTitleInput, 'Draft Dataset');

            // Save draft
            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            await waitFor(() => {
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=99');
            });
            expect(screen.getByRole('textbox', { name: /Title/ })).toHaveValue('Draft Dataset');
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('keeps an empty Related Work card when the section is collapsed and reopened', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderForm();

            const relatedWorkTrigger = await ensureRelatedWorkOpen(user);
            await user.click(screen.getByRole('button', { name: 'Add Related Work' }));

            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('');
            expect(screen.getByRole('textbox', { name: /Citation label/i })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Add Related Work' })).toBeDisabled();
            expect(relatedWorkTrigger.textContent).not.toContain('(1)');

            await user.click(relatedWorkTrigger);
            expect(screen.queryByTestId('related-work-0-identifier-input')).not.toBeInTheDocument();

            await user.click(relatedWorkTrigger);
            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('');
            expect(screen.getByRole('textbox', { name: /Citation label/i })).toBeInTheDocument();
        });

        it('keeps Related Work card values when the section is collapsed and reopened', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderForm();

            const relatedWorkTrigger = await ensureRelatedWorkOpen(user);
            await user.click(screen.getByRole('button', { name: 'Add Related Work' }));
            await user.type(screen.getByTestId('related-work-0-identifier-input'), 'ark:12148/btv1b8449691v/f29');
            await pasteText(user, screen.getByRole('textbox', { name: /Citation label/i }), 'Curated related work');

            await waitFor(() => expect(relatedWorkTrigger).toHaveTextContent('(1)'));
            await user.click(relatedWorkTrigger);
            await user.click(relatedWorkTrigger);

            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:12148/btv1b8449691v/f29');
            expect(screen.getByRole('textbox', { name: /Citation label/i })).toHaveValue('Curated related work');
        });

        it(
            'preserves canonical Related Work payload order after editing, collapsing, saving and deleting sorted cards',
            { timeout: 60000 },
            async () => {
                const user = userEvent.setup({ pointerEventsCheck: 0 });
                const post = vi.mocked(axios.post).mockResolvedValue({ data: { resource: { id: 42 }, message: 'Draft saved.' }, status: 200 });
                await renderDataCiteForm({
                    initialResourceId: '42',
                    initialTitles: [{ title: 'Sorted related works', titleType: 'main-title' }],
                    initialRelatedWorks: [
                        {
                            id: 30,
                            identifier: 'ark:/z',
                            identifier_type: 'ARK',
                            relation_type: 'Cites',
                            citation_label: 'Zulu',
                            source: 'relation_suggestion_assistant',
                        },
                        { id: 10, identifier: 'ark:/a', identifier_type: 'ARK', relation_type: 'References', citation_label: 'Alpha' },
                        { id: 20, identifier: 'ark:/b', identifier_type: 'ARK', relation_type: 'Documents', citation_label: 'Beta' },
                    ],
                });
                const trigger = await ensureRelatedWorkOpen(user);
                expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/a');
                expect(screen.getByTestId('related-work-1-identifier-input')).toHaveValue('ark:/b');
                expect(screen.getByTestId('related-work-2-identifier-input')).toHaveValue('ark:/z');
                fireEvent.change(screen.getAllByRole('textbox', { name: 'Citation label' })[0], { target: { value: 'ZZZ edited' } });
                await user.click(trigger);
                await user.click(trigger);
                expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/a');
                expect(screen.getAllByRole('textbox', { name: 'Citation label' })[0]).toHaveValue('ZZZ edited');
                await user.click(screen.getByTestId('save-draft-button'));
                await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
                const expected = [
                    {
                        id: 30,
                        identifier: 'ark:/z',
                        identifierType: 'ARK',
                        relationType: 'Cites',
                        citationLabel: 'Zulu',
                        source: 'relation_suggestion_assistant',
                    },
                    { id: 10, identifier: 'ark:/a', identifierType: 'ARK', relationType: 'References', citationLabel: 'ZZZ edited' },
                    { id: 20, identifier: 'ark:/b', identifierType: 'ARK', relationType: 'Documents', citationLabel: 'Beta' },
                ];
                expect((post.mock.calls[0][1] as { relatedIdentifiers: unknown[] }).relatedIdentifiers).toEqual(expected);
                expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/a');
                await waitFor(() => expect(screen.getByTestId('save-draft-button')).toBeEnabled());
                await user.click(screen.getAllByRole('button', { name: 'Remove related work' })[1]);
                await user.click(screen.getByTestId('save-draft-button'));
                await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
                expect((post.mock.calls[1][1] as { relatedIdentifiers: unknown[] }).relatedIdentifiers).toEqual(expected.slice(0, 2));
            },
        );

        it('sorts new Related Works only on a fresh saved-editor mount, not on the first save or section remount', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            vi.mocked(axios.post).mockResolvedValue({ data: { resource: { id: 42 }, message: 'Draft saved.' }, status: 201 });
            const values: DataCiteFormProps['initialRelatedWorks'] = [
                { identifier: 'ark:/z', identifier_type: 'ARK', relation_type: 'Cites', citation_label: 'Zulu' },
                { identifier: 'ark:/a', identifier_type: 'ARK', relation_type: 'References', citation_label: 'Alpha' },
            ];
            const view = await renderDataCiteForm({
                initialTitles: [{ title: 'First save', titleType: 'main-title' }],
                initialRelatedWorks: values,
            });
            let trigger = await ensureRelatedWorkOpen(user);
            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/z');
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockRouterReplace).toHaveBeenCalled());
            await user.click(trigger);
            await user.click(trigger);
            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/z');
            view.unmount();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'First save', titleType: 'main-title' }],
                initialRelatedWorks: values,
            });
            trigger = await ensureRelatedWorkOpen(user);
            expect(trigger).toHaveAttribute('aria-expanded', 'true');
            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/a');
        });

        it('excludes an empty Related Work card from the draft payload', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderForm({
                initialTitles: [{ title: 'Draft with empty Related Work card', titleType: 'main-title' }],
                initialRelatedWorks: [
                    {
                        identifier: '',
                        identifier_type: 'DOI',
                        relation_type: 'Cites',
                        citation_label: null,
                    },
                ],
            });

            await user.click(screen.getByTestId('save-draft-button'));

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledWith('/editor/resources/draft', expect.any(Object), expect.any(Object)));
            const draftCall = mockedAxios.post.mock.calls.find((call) => call[0] === '/editor/resources/draft');
            const body = draftCall?.[1] as { relatedIdentifiers: unknown[] };

            expect(body.relatedIdentifiers).toEqual([]);
        });

        it('trims Related Work payload values, omits whitespace metadata, and excludes empty cards', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: { message: 'Resource stored!' },
                status: 200,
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
                    initialTitles={[{ title: 'First Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    initialRelatedWorks={[
                        {
                            id: 12,
                            identifier: '  10.1234/example  ',
                            identifier_type: 'DOI',
                            relation_type: 'IsReferencedBy',
                            relation_type_information: '  Journal article  ',
                            citation_label: '  Doe, J. (2024): Manual citation. Publisher.  ',
                            source: 'relation_suggestion_assistant',
                            is_repository_curation: true,
                        },
                        {
                            identifier: 'https://example.org/related-work',
                            identifier_type: 'URL',
                            relation_type: 'References',
                            relation_type_information: '   ',
                            citation_label: ' \t ',
                        },
                        {
                            identifier: '   ',
                            identifier_type: 'DOI',
                            relation_type: 'Cites',
                            relation_type_information: null,
                            citation_label: '',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            const saveCall = getSaveAxiosCall();
            expect(saveCall).toBeDefined();

            const body = JSON.parse((saveCall![1] as RequestInit).body as string);
            expect(body.relatedIdentifiers).toEqual([
                {
                    id: 12,
                    identifier: '10.1234/example',
                    identifierType: 'DOI',
                    relationType: 'IsReferencedBy',
                    relationTypeInformation: 'Journal article',
                    citationLabel: 'Doe, J. (2024): Manual citation. Publisher.',
                    source: 'relation_suggestion_assistant',
                },
                {
                    identifier: 'https://example.org/related-work',
                    identifierType: 'URL',
                    relationType: 'References',
                },
            ]);
        });
    });
});

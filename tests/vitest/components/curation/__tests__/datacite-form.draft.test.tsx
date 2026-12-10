import userEvent from '@testing-library/user-event';
import { act, fireEvent, screen, waitFor, within } from '@tests/vitest/utils/render';
import { describe, it } from 'vitest';

import {
    authorRoles,
    availableCommunities,
    axios,
    contributorInstitutionRoles,
    contributorPersonRoles,
    createDeferred,
    DataCiteForm,
    dateTypes,
    descriptionTypes,
    ensureDatesOpen,
    fillRequiredAbstract,
    fillRequiredAuthor,
    fillRequiredContributor,
    getAccordionTrigger,
    getSaveAxiosCall,
    languages,
    licenses,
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
    it('submits data and stays in the editor after local validation', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const responseData = { message: 'Resource stored!' };

        (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({ data: responseData, status: 200 });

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
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const saveButton = screen.getByRole('button', { name: /^validate$/i });
        await fillRequiredAuthor(user);
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);

        await user.click(saveButton);

        // axios.post(url, data, config) - check it was called with the URL
        expect(axios.post).toHaveBeenCalledWith(
            '/editor/resources',
            expect.any(Object), // data payload
            expect.objectContaining({
                headers: expect.objectContaining({
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                }),
            }),
        );

        // Get the save operation axios call
        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const fetchArgs = saveCall![1];
        expect(fetchArgs).toBeDefined();
        const headers = (fetchArgs as RequestInit).headers as Record<string, string>;

        // Note: In real usage, axios interceptors would add CSRF headers automatically.
        // In tests, we verify that axios.post is called with proper structure.
        expect(headers).toMatchObject({
            'Content-Type': 'application/json',
            Accept: 'application/json',
        });

        const body = JSON.parse((fetchArgs as RequestInit).body as string);
        expect(body).toMatchObject({
            year: 2024,
            resourceType: 1,
            accessLevel: 'open',
            language: '',
            titles: [
                {
                    title: 'First Title',
                    titleType: 'main-title',
                },
            ],
            licenses: ['MIT'],
        });
        expect(body.authors).toEqual([
            {
                type: 'person',
                orcid: null,
                firstName: null,
                lastName: 'Curator',
                email: null,
                website: null,
                isContact: false,
                affiliations: [],
                position: 0,
            },
        ]);

        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource stored!'));
        expect(mockRouterVisit).not.toHaveBeenCalled();
    });

    it('rejects a custom license with an FTP URL and submits the corrected HTTPS license', { timeout: 60000 }, async () => {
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
                initialTitles={[{ title: 'Custom License Dataset', titleType: 'main-title' }]}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        await user.click(screen.getByRole('button', { name: 'Custom' }));
        await pasteText(user, screen.getByRole('textbox', { name: /^License name/ }), 'Community Data License');
        const licenseUrl = screen.getByRole('textbox', { name: /^License text URL/ });
        await pasteText(user, licenseUrl, 'ftp://example.test/license');
        await user.click(screen.getByRole('button', { name: /^validate$/i }));
        expect(await screen.findByRole('button', { name: 'Custom license URL must use http or https.' })).toBeVisible();
        expect(getSaveAxiosCall()).toBeNull();

        await user.clear(licenseUrl);
        await pasteText(user, licenseUrl, 'https://example.test/licenses/community-data');
        await user.click(screen.getByRole('button', { name: 'Catalog' }));
        await user.click(screen.getByRole('button', { name: 'Custom' }));

        expect(screen.getByRole('textbox', { name: /^License name/ })).toHaveValue('Community Data License');
        expect(screen.getByRole('textbox', { name: /^License text URL/ })).toHaveValue('https://example.test/licenses/community-data');

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.licenses).toEqual([]);
        expect(body.customLicenses).toEqual([
            {
                name: 'Community Data License',
                uri: 'https://example.test/licenses/community-data',
            },
        ]);
        expect(body.rawRights).toEqual([]);
    });

    it('restores an imported catalog license and excludes the inactive custom draft from the payload', { timeout: 60000 }, async () => {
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
                initialTitles={[{ title: 'Catalog License Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        expect(screen.getByLabelText(/^License/, { selector: 'button' })).toHaveTextContent('MIT License');

        await user.click(screen.getByRole('button', { name: 'Custom' }));
        await pasteText(user, screen.getByRole('textbox', { name: /^License name/ }), 'Temporary Custom License');
        await pasteText(user, screen.getByRole('textbox', { name: /^License text URL/ }), 'https://example.test/licenses/temporary');
        await user.click(screen.getByRole('button', { name: 'Catalog' }));

        expect(screen.getByLabelText(/^License/, { selector: 'button' })).toHaveTextContent('MIT License');

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.licenses).toEqual(['MIT']);
        expect(body.customLicenses).toEqual([]);
        expect(body.rawRights).toEqual([]);
    });

    it('indexes custom license inputs by custom payload order when catalog rows come first', async () => {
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
                initialLicenses={['MIT']}
                initialRawRights={[
                    {
                        sourceResourceRightId: 123,
                        rights: 'Imported Community License',
                        rightsUri: 'https://example.test/licenses/imported-community',
                        source: 'xml-upload',
                    },
                ]}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        expect(screen.getByTestId('custom-license-name-0')).toHaveValue('Imported Community License');
        expect(screen.getByTestId('custom-license-uri-0')).toHaveValue('https://example.test/licenses/imported-community');
        expect(screen.queryByTestId('custom-license-name-1')).not.toBeInTheDocument();
        expect(screen.queryByTestId('custom-license-uri-1')).not.toBeInTheDocument();
    });

    it('accepts a complete later license when the first license row is blank', { timeout: 60000 }, async () => {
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
                initialTitles={[{ title: 'Later License Dataset', titleType: 'main-title' }]}
                initialLicenses={['', 'MIT']}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(screen.queryByRole('button', { name: /^At least one License is required\.$/i })).not.toBeInTheDocument();
        expect(body.licenses).toEqual(['MIT']);
    });

    it('preserves imported raw rights without a URL as raw rights', { timeout: 60000 }, async () => {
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
                initialTitles={[{ title: 'Text Only Rights Dataset', titleType: 'main-title' }]}
                initialRawRights={[
                    {
                        sourceResourceRightId: 456,
                        rights: 'HyMap imagery is available under commercial End User Licencing Agreements',
                        source: 'legacy-sumario',
                    },
                ]}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        expect(screen.getByRole('textbox', { name: /^License name/ })).toHaveValue(
            'HyMap imagery is available under commercial End User Licencing Agreements',
        );
        const licenseTextUrlInput = screen.getByRole('textbox', { name: /^License text URL/ });
        expect(licenseTextUrlInput).toHaveValue('');
        expect(licenseTextUrlInput).not.toBeRequired();

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.customLicenses).toEqual([]);
        expect(body.rawRights).toEqual([
            {
                rights: 'HyMap imagery is available under commercial End User Licencing Agreements',
                rightsUri: null,
                source: 'legacy-sumario',
                sourceResourceRightId: 456,
            },
        ]);
    });

    it('round-trips imported raw rights as custom licenses with source row IDs', { timeout: 60000 }, async () => {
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
                initialTitles={[{ title: 'Imported Rights Dataset', titleType: 'main-title' }]}
                initialRawRights={[
                    {
                        sourceResourceRightId: 123,
                        rights: 'Imported Community License',
                        rightsUri: 'https://example.test/licenses/imported-community',
                        source: 'xml-upload',
                    },
                ]}
                availableCommunities={availableCommunities}
                initialCommunityId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        await user.click(screen.getByRole('button', { name: 'Catalog' }));
        await user.click(screen.getByRole('button', { name: 'Custom' }));

        expect(screen.getByRole('textbox', { name: /^License name/ })).toHaveValue('Imported Community License');
        expect(screen.getByRole('textbox', { name: /^License text URL/ })).toHaveValue('https://example.test/licenses/imported-community');

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.customLicenses).toEqual([
            {
                name: 'Imported Community License',
                uri: 'https://example.test/licenses/imported-community',
                sourceResourceRightId: 123,
            },
        ]);
        expect(body.rawRights).toEqual([]);
    });

    it('includes the resource identifier when updating an existing dataset', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const responseData = { message: 'Resource updated!' };
        (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({ data: responseData, status: 200 });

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
                initialYear="2025"
                initialResourceType="1"
                initialTitles={[{ title: 'Existing Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialResourceId=" 7 "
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

        await user.click(saveButton);

        // axios.post is called once for saving (vocabularies use fetch)
        expect(axios.post).toHaveBeenCalledTimes(1);

        // Get the save operation fetch call
        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const fetchArgs = saveCall![1] as RequestInit;
        const body = JSON.parse(fetchArgs.body as string);

        expect(body).toMatchObject({
            resourceId: 7,
            year: 2025,
            resourceType: 1,
            licenses: ['MIT'],
        });
        expect(body.authors).toEqual([
            expect.objectContaining({
                type: 'person',
                lastName: 'Curator',
                position: 0,
            }),
        ]);

        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource updated!'));
        expect(mockRouterVisit).not.toHaveBeenCalled();
    });

    it('shows a network error message when saving throws', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        // Mock axios.post to throw a network error
        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockRejectedValue(new Error('Network Error'));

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

        await waitFor(() => expect(saveButton).toBeEnabled(), { timeout: 10000 });
        await user.click(saveButton);

        await waitFor(() => {
            expect(axios.post).toHaveBeenCalled();
        });

        // Use findAllByRole and filter to find the network error alert specifically
        const alerts = await screen.findAllByRole('alert');
        const networkErrorAlert = alerts.find((alert) => alert.textContent?.includes('A network error prevented saving the resource'));
        expect(networkErrorAlert).toBeDefined();
        expect(networkErrorAlert).toHaveTextContent('A network error prevented saving the resource. Please try again.');
        expect(consoleSpy).toHaveBeenCalledWith('Failed to save resource', expect.any(Error));
    });

    describe('Save Draft', () => {
        it('disables the draft button when no Main Title is entered', { timeout: 30000 }, async () => {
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

            const draftButton = screen.getByTestId('save-draft-button');
            expect(draftButton).toBeDisabled();
        });

        it('enables the draft button when a Main Title is entered', { timeout: 30000 }, async () => {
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

            const draftButton = screen.getByTestId('save-draft-button');
            expect(draftButton).toBeDisabled();

            // Fill in the Main Title
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await pasteText(user, mainTitleInput, 'My Draft Dataset');

            expect(draftButton).toBeEnabled();
        });

        it('disables the draft button when Main Title is only whitespace', { timeout: 30000 }, async () => {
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

            const draftButton = screen.getByTestId('save-draft-button');
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await pasteText(user, mainTitleInput, '   ');

            expect(draftButton).toBeDisabled();
        });

        it('sends draft save request to the correct endpoint', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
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

            // Fill Main Title
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await pasteText(user, mainTitleInput, 'Draft Dataset');

            // Click Save Draft
            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            });

            const [url, data] = mockedAxios.post.mock.calls[0];
            expect(url).toBe('/editor/resources/draft');
            expect(data.intent).toBe('save-draft');
            expect(data.titles).toEqual([{ title: 'Draft Dataset', titleType: 'main-title', language: null }]);
        });

        it('preserves entry-specific legacy institution roles in the draft payload', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

            await renderDataCiteForm({
                initialTitles: [{ title: 'Legacy contributor roles', titleType: 'main-title' }],
                initialContributors: [
                    {
                        type: 'institution',
                        institutionName: 'Geological Survey of Estonia',
                        roles: ['Data Collector'],
                    },
                    {
                        type: 'institution',
                        institutionName: 'GFZ Helmholtz-Zentrum für Geoforschung',
                        roles: ['Hosting Institution'],
                    },
                    {
                        type: 'institution',
                        institutionName: 'GEOFON Community',
                        roles: ['Data Manager'],
                    },
                ],
            });

            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            });

            const payload = mockedAxios.post.mock.calls[0][1];
            expect(payload.contributors).toEqual([
                expect.objectContaining({
                    type: 'institution',
                    institutionName: 'Geological Survey of Estonia',
                    roles: ['Data Collector'],
                }),
                expect.objectContaining({
                    type: 'institution',
                    institutionName: 'GFZ Helmholtz-Zentrum für Geoforschung',
                    roles: ['Hosting Institution'],
                }),
                expect.objectContaining({
                    type: 'institution',
                    institutionName: 'GEOFON Community',
                    roles: ['Data Manager'],
                }),
            ]);
        });

        it('omits an unresolved access level from the draft payload', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
            });

            await renderDataCiteForm({
                initialAccessLevel: '',
                initialTitles: [{ title: 'Unresolved Access Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            });

            const payload = mockedAxios.post.mock.calls[0][1];
            expect(payload).not.toHaveProperty('accessLevel');
        });

        it('preserves temporal instant semantics in the draft payload', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Coverage Instant Dataset', titleType: 'main-title' }],
                initialSpatialTemporalCoverages: [
                    {
                        id: 'coverage-instant',
                        type: 'point',
                        latMin: '',
                        latMax: '',
                        lonMin: '',
                        lonMax: '',
                        startDate: '2026-05',
                        endDate: '',
                        temporalMode: 'instant',
                        startTime: '',
                        endTime: '',
                        timezone: '',
                        description: '',
                    },
                ],
            });

            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            expect(mockedAxios.post.mock.calls[0][1].spatialTemporalCoverages[0]).toMatchObject({
                startDate: '2026-05',
                endDate: '',
                temporalMode: 'instant',
            });
        });

        it('shows collection-level community validation errors inline when saving a draft', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

            mockedAxios.post.mockRejectedValue({
                response: {
                    status: 422,
                    data: {
                        message: 'Draft validation failed.',
                        errors: {
                            communities: ['The selected community is invalid.'],
                        },
                    },
                },
                isAxiosError: true,
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Draft Dataset', titleType: 'main-title' }],
                availableCommunities,
            });

            await user.click(screen.getByTestId('save-draft-button'));

            const communitySelect = screen.getByTestId('community-select');
            await waitFor(() => {
                expect(communitySelect).toHaveAttribute('aria-invalid', 'true');
                expect(within(communitySelect.parentElement!).getByText('The selected community is invalid.')).toBeInTheDocument();
            });
            expect(window.location.pathname + window.location.search).toBe('/editor');
            expect(mockRouterReplace).not.toHaveBeenCalled();
        });

        it('focuses the submitted date row named by a backend error after empty rows are omitted', { timeout: 60000 }, async () => {
            vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
                callback(performance.now());
                return 1;
            });
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockRejectedValue({
                response: {
                    status: 422,
                    data: { errors: { 'dates.0.startDate': ['[Dates] The submitted date is invalid.'] } },
                },
                isAxiosError: true,
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Dated Dataset', titleType: 'main-title' }],
                initialDates: [
                    { dateType: 'available', startDate: '', endDate: '' },
                    { dateType: 'available', startDate: '2020-09-24', endDate: '' },
                ],
            });
            await ensureDatesOpen(user);
            const dateInputs = screen.getAllByRole('textbox', { name: 'Date' });
            expect(dateInputs).toHaveLength(2);

            await user.click(screen.getByTestId('save-draft-button'));
            const errorLink = await screen.findByTestId('error-link-dates.0.startDate-0');
            await user.click(errorLink);

            await waitFor(() => expect(dateInputs[1]).toHaveFocus());
            expect(dateInputs[0]).not.toHaveFocus();
        });

        it('blocks draft save when a selected date period is incomplete', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn();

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
                    initialDates={[{ dateType: 'collected', startDate: '2024-01-01', endDate: '' }]}
                />,
            );

            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await pasteText(user, mainTitleInput, 'Draft Dataset');

            await ensureDatesOpen(user);
            await user.click(screen.getByText('Period'));

            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(screen.getAllByText(/End date is required for periods/).length).toBeGreaterThan(0);
        });

        it('uses a generic date validation header when draft save is blocked by invalid single dates', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn();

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
                    initialTitles={[{ title: 'Draft Dataset', titleType: 'main-title' }]}
                    initialDates={[{ dateType: 'created', dateMode: 'single', startDate: '2999-01-01', endDate: '' }]}
                />,
            );

            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(screen.getByText('Please resolve the date validation issues before saving your draft.')).toBeInTheDocument();
            expect(screen.queryByText('Please complete the date period before saving your draft.')).not.toBeInTheDocument();
        });

        it('blocks a reversed timed period and saves it after its end time is corrected', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 200 });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Timed Dataset', titleType: 'main-title' }],
                initialDates: [
                    {
                        dateType: 'collected',
                        dateMode: 'range',
                        startDate: '2020-09-24T16:00:00Z',
                        endDate: '2020-09-24T09:00:00Z',
                    },
                ],
            });
            await ensureDatesOpen(user);

            await user.click(screen.getByTestId('save-draft-button'));
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(screen.getAllByText('Date 1: End date must be after start date').length).toBeGreaterThan(0);

            fireEvent.change(screen.getByLabelText('End Time (optional)'), { target: { value: '17:00:00' } });
            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            expect(mockedAxios.post.mock.calls[0][1].dates).toMatchObject([{ startDate: '2020-09-24T16:00:00Z', endDate: '2020-09-24T17:00:00Z' }]);
        });

        it('saves German typed dates as ISO without changing their precision', { timeout: 60000 }, async () => {
            vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('de-DE');
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 200 });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Historic Dataset', titleType: 'main-title' }],
                initialDates: [{ dateType: 'collected', dateMode: 'range', startDate: '2020-06', endDate: '2020-09-24' }],
            });
            await ensureDatesOpen(user);
            const start = screen.getByRole('textbox', { name: 'Start Date' });
            const end = screen.getByRole('textbox', { name: 'End Date' });
            expect(start).toHaveValue('2020-06');
            expect(end).toHaveValue('24.09.2020');

            await user.clear(end);
            await user.type(end, '25.09.2020');
            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            expect(mockedAxios.post.mock.calls[0][1].dates).toMatchObject([
                { dateType: 'collected', dateMode: 'range', startDate: '2020-06', endDate: '2020-09-25' },
            ]);
        });

        it('clears only the edited endpoint time when a date is committed with reduced precision', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 200 });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Timed Dataset', titleType: 'main-title' }],
                initialDates: [
                    {
                        dateType: 'collected',
                        dateMode: 'range',
                        startDate: '2020-06-15T09:30:00Z',
                        endDate: '2020-06-20T16:45:00+02:00',
                    },
                ],
            });
            await ensureDatesOpen(user);

            const start = screen.getByRole('textbox', { name: 'Start Date' });
            const end = screen.getByRole('textbox', { name: 'End Date' });
            expect(screen.getByLabelText('Start Time (optional)')).toHaveValue('09:30:00');
            expect(screen.getByLabelText('End Time (optional)')).toHaveValue('16:45:00');

            await user.clear(start);
            await user.type(start, '2020');
            await user.tab();

            expect(screen.getByLabelText('Start Time (optional)')).toHaveValue('');
            expect(screen.getByLabelText('End Time (optional)')).toHaveValue('16:45:00');
            expect(screen.getAllByRole('combobox').find((element) => element.id.includes('startTimezone'))).toHaveTextContent('No timezone');

            await user.clear(end);
            await user.type(end, '2020-06');
            await user.tab();

            expect(screen.queryByLabelText('Start Time (optional)')).not.toBeInTheDocument();
            expect(screen.queryByLabelText('End Time (optional)')).not.toBeInTheDocument();

            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            expect(mockedAxios.post.mock.calls[0][1].dates).toMatchObject([
                { dateType: 'collected', dateMode: 'range', startDate: '2020', endDate: '2020-06' },
            ]);
        });

        it('blocks draft save instead of sending the previous date when typed input is invalid', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn();

            await renderDataCiteForm({
                initialTitles: [{ title: 'Historic Dataset', titleType: 'main-title' }],
                initialDates: [{ dateType: 'available', startDate: '2020-09-24', endDate: '' }],
            });
            await ensureDatesOpen(user);
            const date = screen.getByRole('textbox', { name: 'Date' });
            await user.clear(date);
            await user.type(date, '2020-02-30');
            await user.click(screen.getByTestId('save-draft-button'));

            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(date).toHaveValue('2020-02-30');
            expect(screen.getByText('Please resolve the date validation issues before saving your draft.')).toBeInTheDocument();
        });

        it('keeps a new draft in the editor and makes its URL reloadable', { timeout: 60000 }, async () => {
            window.history.replaceState(window.history.state, '', '/editor?xmlSession=staged-upload');
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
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

            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            fireEvent.change(mainTitleInput, { target: { value: 'Draft Dataset' } });

            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            });

            await waitFor(() => {
                expect(mockRouterReplace).toHaveBeenCalledWith(
                    expect.objectContaining({
                        url: '/editor?resourceId=42',
                        preserveState: true,
                        preserveScroll: true,
                    }),
                );
            });
            const replaceOptions = mockRouterReplace.mock.calls[0][0];
            expect(mockedAxios.post.mock.calls[0][1].titles).toEqual([{ title: 'Draft Dataset', titleType: 'main-title', language: null }]);
            expect(replaceOptions.props({ titles: [] })).toEqual({
                titles: [],
                resourceId: '42',
                refreshSavedDraftOnRestore: true,
                draftSaveTransition: { fromUrl: '/editor?xmlSession=staged-upload', resourceId: '42' },
            });
            expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
            expect(mainTitleInput).toHaveValue('Draft Dataset');
            expect(mockRouterVisit).not.toHaveBeenCalled();

            const { toast } = await import('sonner');
            expect(toast.success).toHaveBeenCalledWith('Draft saved.');
        });

        it('keeps an existing draft on its resource URL after saving', { timeout: 60000 }, async () => {
            window.history.replaceState(window.history.state, '', '/editor?resourceId=42');
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft updated.', resource: { id: 42 } }, status: 200 });
            await renderDataCiteForm({ initialResourceId: '42', initialTitles: [{ title: 'Existing draft', titleType: 'main-title' }] });

            await userEvent.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Draft updated.'));

            expect(mockedAxios.post.mock.calls[0][1]).toMatchObject({ resourceId: 42, intent: 'save-draft' });
            expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
            expect(screen.getByTestId('main-title-input')).toHaveValue('Existing draft');
            expect(mockRouterReplace).toHaveBeenCalledWith(
                expect.objectContaining({ url: '/editor?resourceId=42', preserveState: true, preserveScroll: true }),
            );
            expect(mockRouterReplace.mock.calls[0][0].props({})).not.toHaveProperty('draftSaveTransition');
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('keeps the resource URL after manual save when autosave created the draft first', { timeout: 60000 }, async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 201 });
            const view = await renderDataCiteForm({ initialTitles: [{ title: 'Autosaved draft', titleType: 'main-title' }] });

            try {
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(mockedAxios.post.mock.calls[0][1].intent).toBe('autosave');
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
                expect(mockRouterReplace).toHaveBeenCalledTimes(1);

                await act(async () => {
                    fireEvent.click(screen.getByTestId('save-draft-button'));
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post.mock.calls[1][1]).toMatchObject({ intent: 'save-draft', resourceId: 42 });
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
                expect(mockRouterReplace).toHaveBeenCalledTimes(2);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('waits for an in-flight autosave before allowing the first manual draft save', { timeout: 60000 }, async () => {
            vi.useFakeTimers();
            const autosaveResponse = createDeferred<{ data: { resource: { id: number } }; status: number }>();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post
                .mockReturnValueOnce(autosaveResponse.promise)
                .mockResolvedValueOnce({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 200 });
            const view = await renderDataCiteForm({ initialTitles: [{ title: 'Concurrent draft', titleType: 'main-title' }] });

            try {
                const draftButton = screen.getByTestId('save-draft-button');
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    // Click before React commits the disabled state, too.
                    fireEvent.click(draftButton);
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(mockedAxios.post.mock.calls[0][1]).toMatchObject({ intent: 'autosave' });
                expect(mockedAxios.post.mock.calls[0][1]).not.toHaveProperty('resourceId');
                expect(draftButton).toBeDisabled();
                fireEvent.click(draftButton);
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);

                await act(async () => {
                    autosaveResponse.resolve({ data: { resource: { id: 42 } }, status: 201 });
                });
                expect(draftButton).toBeEnabled();

                await act(async () => {
                    fireEvent.click(draftButton);
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(2);
                expect(mockedAxios.post.mock.calls[1][1]).toMatchObject({ intent: 'save-draft', resourceId: 42 });
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('does not start autosave while the first manual draft save is in flight', { timeout: 60000 }, async () => {
            vi.useFakeTimers();
            const manualSaveResponse = createDeferred<{ data: { resource: { id: number } }; status: number }>();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockReturnValueOnce(manualSaveResponse.promise);
            const view = await renderDataCiteForm({ initialTitles: [{ title: 'Concurrent draft', titleType: 'main-title' }] });

            try {
                await act(async () => {
                    fireEvent.click(screen.getByTestId('save-draft-button'));
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(mockedAxios.post.mock.calls[0][1]).toMatchObject({ intent: 'save-draft' });
                expect(mockedAxios.post.mock.calls[0][1]).not.toHaveProperty('resourceId');

                await act(async () => {
                    manualSaveResponse.resolve({ data: { resource: { id: 42 } }, status: 201 });
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('updates the autosave signature without showing autosave status after manual draft save', { timeout: 60000 }, async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            const view = await renderDataCiteForm();

            try {
                const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
                await act(async () => {
                    fireEvent.change(mainTitleInput, { target: { value: 'Draft Dataset' } });
                });

                const draftButton = screen.getByTestId('save-draft-button');
                await act(async () => {
                    fireEvent.click(draftButton);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(screen.queryByTestId('draft-autosave-status')).not.toBeInTheDocument();
                expect(mockRouterReplace).toHaveBeenCalledWith(expect.objectContaining({ url: '/editor?resourceId=42' }));
                expect(mockRouterVisit).not.toHaveBeenCalled();

                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('autosaves changed draft data without redirecting', { timeout: 30000 }, async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft autosaved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            const view = await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Initial Draft', titleType: 'main-title' }],
                initialRelatedWorks: [
                    { identifier: 'ark:/z', identifier_type: 'ARK', relation_type: 'Cites', citation_label: 'Zulu' },
                    { identifier: 'ark:/a', identifier_type: 'ARK', relation_type: 'References', citation_label: 'Alpha' },
                ],
            });

            try {
                const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
                fireEvent.change(mainTitleInput, { target: { value: 'Changed Draft' } });

                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });

                await act(async () => {
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({
                        resourceId: 42,
                        intent: 'autosave',
                        titles: [{ title: 'Changed Draft', titleType: 'main-title', language: null }],
                        relatedIdentifiers: [
                            { identifier: 'ark:/z', identifierType: 'ARK', relationType: 'Cites', citationLabel: 'Zulu' },
                            { identifier: 'ark:/a', identifierType: 'ARK', relationType: 'References', citationLabel: 'Alpha' },
                        ],
                    }),
                    expect.objectContaining({
                        headers: expect.objectContaining({
                            'Content-Type': 'application/json',
                            Accept: 'application/json',
                        }),
                    }),
                );
                expect(mockRouterVisit).not.toHaveBeenCalled();

                const autosaveStatus = screen.getByTestId('draft-autosave-status');
                expect(autosaveStatus.textContent).toMatch(/Draft autosaved/);
                expect(autosaveStatus).toHaveClass('group-focus-within:opacity-100');
                expect(autosaveStatus).not.toHaveClass('focus-within:opacity-100');
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('does not autosave an unchanged loaded draft', { timeout: 30000 }, async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft autosaved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            const view = await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Initial Draft', titleType: 'main-title' }],
                initialRelatedWorks: [
                    { identifier: 'ark:/z', identifier_type: 'ARK', relation_type: 'Cites', citation_label: 'Zulu' },
                    { identifier: 'ark:/a', identifier_type: 'ARK', relation_type: 'References', citation_label: 'Alpha' },
                ],
            });

            try {
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });

                expect(mockedAxios.post).not.toHaveBeenCalled();
                expect(screen.queryByTestId('draft-autosave-status')).not.toBeInTheDocument();
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });
    });
});

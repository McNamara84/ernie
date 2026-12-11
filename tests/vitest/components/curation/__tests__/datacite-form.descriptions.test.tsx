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
    dateTypes,
    descriptionTypes,
    fillRequiredAuthor,
    fillRequiredContributor,
    getAccordionTrigger,
    getSaveAxiosCall,
    languages,
    licenses,
    pasteText,
    render,
    resourceTypes,
    titleTypes,
} from './datacite-form.fixtures';

describe('DataCiteForm', () => {
    describe('Descriptions', () => {
        it('renders the Descriptions accordion section', async () => {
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

            expect(getAccordionTrigger(/Descriptions/i)).toBeInTheDocument();
        });

        it('shows Abstract validation error when saving without Abstract', async () => {
            const user = userEvent.setup();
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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            // Save button should be enabled even without Abstract
            expect(saveButton).toBeEnabled();

            // Submit the form — should show validation error about missing Abstract
            const formElement = container.querySelector('form')!;
            await act(async () => {
                fireEvent.submit(formElement);
            });
            await waitFor(() => {
                expect(screen.getByRole('button', { name: /^Abstract is required\.$/i })).toBeInTheDocument();
            });
        });

        it('attaches the required error to the first Abstract after other description types', async () => {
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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    initialDescriptions={[
                        { type: 'Methods', description: 'Methods remain optional.' },
                        { type: 'Abstract', description: '' },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const methodsTextarea = screen.getByPlaceholderText(/Describe the methods/i);
            const abstractTextarea = screen.getByPlaceholderText(/Enter a brief summary/i);

            fireEvent.submit(container.querySelector('form')!);

            await waitFor(() => expect(abstractTextarea).toHaveAttribute('aria-invalid', 'true'));
            expect(methodsTextarea).toHaveAttribute('aria-invalid', 'false');
            expect(screen.getAllByText('Abstract is required.').length).toBeGreaterThan(0);
        });

        it('shows the required error at group level when no Abstract entry exists', async () => {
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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    initialDescriptions={[{ type: 'Methods', description: 'Methods remain optional.' }]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const methodsTextarea = screen.getByPlaceholderText(/Describe the methods/i);
            expect(screen.queryByPlaceholderText(/Enter a brief summary/i)).not.toBeInTheDocument();

            fireEvent.submit(container.querySelector('form')!);

            await waitFor(() => expect(screen.getAllByText('Abstract is required.').length).toBeGreaterThan(0));
            expect(methodsTextarea).toHaveAttribute('aria-invalid', 'false');
        });

        it('maps backend description indexes after empty UI entries are omitted from the payload', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockRejectedValue({
                response: {
                    status: 422,
                    data: {
                        message: 'Validation failed.',
                        errors: {
                            'descriptions.0.description': ['Backend rejected the submitted Abstract.'],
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
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    initialDescriptions={[
                        { type: 'Methods', description: '' },
                        {
                            type: 'Abstract',
                            description: 'This submitted Abstract is valid and contains more than fifty characters.',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const methodsTextarea = screen.getByPlaceholderText(/Describe the methods/i);
            const abstractTextarea = screen.getByPlaceholderText(/Enter a brief summary/i);

            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            await waitFor(() => {
                expect(abstractTextarea).toHaveAttribute('aria-invalid', 'true');
                expect(
                    within(abstractTextarea.closest('[data-testid="description-entry"]')!).getByText('Backend rejected the submitted Abstract.'),
                ).toBeInTheDocument();
            });
            expect(methodsTextarea).toHaveAttribute('aria-invalid', 'false');
            expect(mockedAxios.post.mock.calls[0][1].descriptions).toEqual([expect.objectContaining({ descriptionType: 'Abstract' })]);
        });

        it('maps backend errors inline for non-Abstract description entries', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockRejectedValue({
                response: {
                    status: 422,
                    data: {
                        message: 'Validation failed.',
                        errors: {
                            'descriptions.1.description': ['Backend rejected the submitted Methods description.'],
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
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    initialDescriptions={[
                        {
                            type: 'Abstract',
                            description: 'This submitted Abstract is valid and contains more than fifty characters.',
                        },
                        { type: 'Methods', description: 'Submitted methods description.' },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const abstractTextarea = screen.getByPlaceholderText(/Enter a brief summary/i);
            const methodsTextarea = screen.getByPlaceholderText(/Describe the methods/i);

            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            await waitFor(() => {
                expect(methodsTextarea).toHaveAttribute('aria-invalid', 'true');
                expect(
                    within(methodsTextarea.closest('[data-testid="description-entry"]')!).getByText(
                        'Backend rejected the submitted Methods description.',
                    ),
                ).toBeInTheDocument();
            });
            expect(abstractTextarea).toHaveAttribute('aria-invalid', 'false');
        });

        it('save button remains enabled when Abstract is filled', { timeout: 60000 }, async () => {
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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            // Fill Abstract
            const abstractTextarea = screen.getByRole('textbox', { name: /Abstract/i });
            await pasteText(user, abstractTextarea, 'This is a sufficiently long abstract for save button coverage.');

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await waitFor(() => expect(saveButton).toBeEnabled());
        });

        it('accepts a non-empty Abstract shorter than 50 characters', async () => {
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
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    initialAuthors={[
                        {
                            type: 'person',
                            lastName: 'Curator',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const abstractTextarea = screen.getByRole('textbox', { name: /Abstract/i });
            await pasteText(user, abstractTextarea, 'Short abstract');

            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            await waitFor(() => {
                expect(getSaveAxiosCall()).toBeDefined();
            });

            const saveCall = getSaveAxiosCall();
            const body = JSON.parse((saveCall![1] as RequestInit).body as string);

            expect(screen.queryByText(/Abstract must be at least/i)).not.toBeInTheDocument();
            expect(body.descriptions).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        descriptionType: 'Abstract',
                        description: 'Short abstract',
                    }),
                ]),
            );
        });

        it('accepts short Abstracts when repeated Abstracts are validated', async () => {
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
                    initialDescriptions={[
                        {
                            type: 'Abstract',
                            description: 'This first Abstract is valid and contains more than fifty characters.',
                        },
                        {
                            type: 'Abstract',
                            description: 'This second Abstract initially contains enough characters to be valid.',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const firstAbstract = screen.getByPlaceholderText(/Enter a brief summary/i);
            await user.click(screen.getByRole('tab', { name: 'Language not specified 2' }));
            const secondAbstract = screen.getByPlaceholderText(/Enter a brief summary/i);
            await user.clear(secondAbstract);
            await pasteText(user, secondAbstract, 'Too short');
            await user.tab();

            await waitFor(() => {
                expect(secondAbstract).toHaveAttribute('aria-invalid', 'false');
            });
            expect(screen.queryByText(/Abstract 2 must be at least/i)).not.toBeInTheDocument();
            expect(firstAbstract).not.toBeInTheDocument();

            await user.click(screen.getByRole('tab', { name: 'Language not specified 1' }));
            expect(screen.getByPlaceholderText(/Enter a brief summary/i)).toHaveAttribute('aria-invalid', 'false');
        });

        it('blocks Save & Validate when an Abstract exceeds 17,500 characters', async () => {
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
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    initialDescriptions={[{ type: 'Abstract', description: 'x'.repeat(17_501) }]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            await waitFor(() => {
                expect(screen.getByRole('button', { name: /Abstract must not exceed 17500 characters \(current: 17501\)/i })).toBeInTheDocument();
            });
            expect(getSaveAxiosCall()).toBeNull();
        });

        it('includes descriptions in the payload when submitting', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const responseData = { message: 'Success', resource: { id: 1 } };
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
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    initialDescriptions={[
                        {
                            type: 'Abstract',
                            description: 'This is a sufficiently long abstract for payload submission tests.',
                            language: 'en',
                        },
                        { type: 'Methods', description: 'First test methodology', language: 'en' },
                        { type: 'Methods', description: 'Second test methodology', language: 'de' },
                    ]}
                    initialDates={[
                        {
                            dateType: 'collected',
                            dateMode: 'single',
                            startDate: '2024-01-15',
                            endDate: '',
                            dateInformation: 'First collection event',
                        },
                        {
                            dateType: 'collected',
                            dateMode: 'single',
                            startDate: '2024-02-15',
                            endDate: '',
                            dateInformation: 'Second collection event',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            const methodsGroup = screen.getAllByTestId('description-entry').find((element) => element.dataset.descriptionType === 'Methods');
            expect(methodsGroup).toBeDefined();
            expect(within(methodsGroup!).getByRole('tab', { name: 'English (en)' })).toBeInTheDocument();
            expect(within(methodsGroup!).getByRole('tab', { name: 'German (de)' })).toBeInTheDocument();

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await waitFor(() => expect(saveButton).toBeEnabled());
            await user.click(saveButton);

            await waitFor(() => {
                expect(axios.post).toHaveBeenCalled();
            });

            // Get the save operation fetch call
            const fetchCall = getSaveAxiosCall();
            expect(fetchCall).toBeDefined();
            const requestBody = JSON.parse(fetchCall![1].body);

            expect(requestBody.descriptions).toBeDefined();
            expect(requestBody.descriptions).toHaveLength(3);
            expect(requestBody.descriptions).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        descriptionType: 'Abstract',
                        description: 'This is a sufficiently long abstract for payload submission tests.',
                        language: 'en',
                    }),
                    expect.objectContaining({
                        descriptionType: 'Methods',
                        description: 'First test methodology',
                        language: 'en',
                    }),
                    expect.objectContaining({
                        descriptionType: 'Methods',
                        description: 'Second test methodology',
                        language: 'de',
                    }),
                ]),
            );
            expect(requestBody.dates).toEqual([
                expect.objectContaining({
                    dateType: 'collected',
                    startDate: '2024-01-15',
                    dateInformation: 'First collection event',
                }),
                expect.objectContaining({
                    dateType: 'collected',
                    startDate: '2024-02-15',
                    dateInformation: 'Second collection event',
                }),
            ]);
        }); // Increased timeout for this long-running test with multiple user interactions

        it('does not include empty descriptions in the payload', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const responseData = { message: 'Success', resource: { id: 1 } };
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
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            // Fill only Abstract
            const abstractTextarea = screen.getByRole('textbox', { name: /Abstract/i });
            await pasteText(user, abstractTextarea, 'This is a sufficiently long abstract for payload submission tests.');

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await waitFor(() => expect(saveButton).toBeEnabled());
            await user.click(saveButton);

            await waitFor(() => {
                expect(axios.post).toHaveBeenCalled();
            });

            // Get the save operation fetch call
            const fetchCall = getSaveAxiosCall();
            expect(fetchCall).toBeDefined();
            const requestBody = JSON.parse(fetchCall![1].body);

            expect(requestBody.descriptions).toBeDefined();
            expect(requestBody.descriptions).toHaveLength(1);
            expect(requestBody.descriptions[0]).toEqual({
                descriptionType: 'Abstract',
                description: 'This is a sufficiently long abstract for payload submission tests.',
                language: null,
            });
        });

        it('trims whitespace from description values', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const responseData = { message: 'Success', resource: { id: 1 } };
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
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableCommunities={availableCommunities}
                    initialCommunityId={1}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            // Fill Abstract with whitespace
            const abstractTextarea = screen.getByRole('textbox', { name: /Abstract/i });
            await pasteText(user, abstractTextarea, '   This is a sufficiently long abstract with spaces for trimming tests.   ');

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await waitFor(() => expect(saveButton).toBeEnabled());
            await user.click(saveButton);

            await waitFor(() => {
                expect(axios.post).toHaveBeenCalled();
            });

            // Get the save operation fetch call
            const fetchCall = getSaveAxiosCall();
            expect(fetchCall).toBeDefined();
            const requestBody = JSON.parse(fetchCall![1].body);

            expect(requestBody.descriptions[0].description).toBe('This is a sufficiently long abstract with spaces for trimming tests.');
        });
    });
});

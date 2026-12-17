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
    type DataCiteFormProps,
    dateTypes,
    descriptionTypes,
    ensureDatesOpen,
    fillRequiredAbstract,
    fillRequiredAuthor,
    fillRequiredContributor,
    languages,
    licenses,
    render,
    renderDataCiteForm,
    resourceTypes,
    titleTypes,
} from './datacite-form.fixtures';

describe('DataCiteForm', () => {
    describe('Dates Form Group', () => {
        const savedResource: Partial<DataCiteFormProps> = {
            initialResourceId: '42',
            initialYear: '2019',
            initialResourceType: '1',
            initialAccessLevel: 'open',
            initialTitles: [{ title: 'Historical and projected dataset dates', titleType: 'main-title' }],
            initialLicenses: ['MIT'],
            initialAuthors: [{ type: 'person', firstName: 'Jane', lastName: 'Doe', isContact: true, email: 'jane@example.org' }],
            initialDescriptions: [
                { type: 'Abstract', description: 'A complete abstract describing historical observations and projected model results.' },
            ],
            availableCommunities,
            initialCommunityId: 1,
        };

        const dateRow = (rowNumber: number) => within(screen.getByRole('group', { name: `Date entry ${rowNumber}` }));

        it.each(['draft', 'validate'] as const)(
            'saves the reported historical and projected date rows through %s',
            { timeout: 60000 },
            async (mode) => {
                const user = userEvent.setup({ pointerEventsCheck: 0 });
                const dates: DataCiteFormProps['initialDates'] = [
                    { dateType: 'other', dateMode: 'range', startDate: '2006', endDate: '2099' },
                    { dateType: 'collected', dateMode: 'range', startDate: '2100', endDate: '2299' },
                    { dateType: 'collected', dateMode: 'range', startDate: '1861', endDate: '2005' },
                    { dateType: 'collected', dateMode: 'range', startDate: '1661', endDate: '1860' },
                    { dateType: 'created', dateMode: 'single', startDate: '2017', endDate: '' },
                ];
                await renderDataCiteForm({ ...savedResource, initialDates: dates });
                await ensureDatesOpen(user);
                await user.click(mode === 'draft' ? screen.getByTestId('save-draft-button') : screen.getByRole('button', { name: /^validate$/i }));
                const endpoint = mode === 'draft' ? '/editor/resources/draft' : '/editor/resources';
                await waitFor(() => expect(axios.post).toHaveBeenCalledWith(endpoint, expect.any(Object), expect.any(Object)));
                const payload = vi.mocked(axios.post).mock.calls.find(([url]) => url === endpoint)![1] as { dates: unknown[]; accessLevel: string };
                expect(payload.dates).toEqual(dates.map((date) => ({ ...date, endDate: date.endDate || null })));
                expect(payload.accessLevel).toBe('open');
                expect(screen.queryByText('Date validation issues')).not.toBeInTheDocument();
            },
        );

        it.each(['Collected', 'Valid', 'Other'])(
            'serializes both future %s timestamps without enabling an embargo',
            { timeout: 60000 },
            async (dateType) => {
                const user = userEvent.setup({ pointerEventsCheck: 0 });
                await renderDataCiteForm({
                    initialTitles: [{ title: 'Future model results', titleType: 'main-title' }],
                    initialAccessLevel: 'open',
                    initialDates: [{ dateType, dateMode: 'range', startDate: '2299-01-01T09:30:45+02:00', endDate: '9999-12-31T23:59:59Z' }],
                });
                await user.click(screen.getByTestId('save-draft-button'));
                await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/editor/resources/draft', expect.any(Object), expect.any(Object)));
                const payload = vi.mocked(axios.post).mock.calls.find(([url]) => url === '/editor/resources/draft')![1] as {
                    dates: unknown[];
                    accessLevel: string;
                };
                expect(payload).toMatchObject({
                    accessLevel: 'open',
                    dates: [
                        {
                            dateType: dateType.toLowerCase(),
                            dateMode: 'range',
                            startDate: '2299-01-01T09:30:45+02:00',
                            endDate: '9999-12-31T23:59:59Z',
                        },
                    ],
                });
            },
        );

        const getEditorDateInputs = () =>
            Array.from(document.querySelectorAll<HTMLInputElement>('input[id$="-date"], input[id$="-startDate"], input[id$="-endDate"]'));

        it.each([true, false])('locks stored Submitted dates even when the type is inactive (active: %s)', async (isActive) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDates: [
                    { dateType: 'Created', startDate: '2019', endDate: '' },
                    { dateType: 'SUBMITTED', startDate: '2020-01-15T09:30:00+01:00', endDate: '' },
                ],
                dateTypes: [
                    ...(isActive ? [{ id: 1, name: 'Submitted', slug: 'Submitted', description: '' }] : []),
                    { id: 2, name: 'Collected', slug: 'Collected', description: '' },
                    { id: 3, name: 'Created', slug: 'Created', description: '' },
                ],
            });
            await ensureDatesOpen(user);

            expect(dateRow(2).getByRole('button', { name: 'Remove date' })).toBeDisabled();
            await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeDisabled();
            expect(screen.getByRole('textbox', { name: 'Date' })).toBeDisabled();
            expect(screen.getByRole('textbox', { name: 'Date' })).toHaveValue('2020-01-15');
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toBeDisabled();
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Submitted');
            expect(screen.getByLabelText('Time (optional)')).toHaveValue('09:30:00');

            await user.click(screen.getByRole('button', { name: /^add date$/i }));
            const selects = screen.getAllByRole('combobox', { name: 'Date Type' });
            expect(selects[1]).toHaveTextContent('Collected');
            expect(screen.getAllByRole('textbox', { name: 'Date' })[1]).toBeEnabled();
            await user.click(selects[1]);
            expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Collected', 'Created']);
        });

        it('does not add a duplicate when Submitted is the only enabled date type', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDates: [{ dateType: 'Submitted', startDate: '2020', endDate: '' }],
                dateTypes: [{ id: 1, name: 'Submitted', slug: 'Submitted', description: '' }],
            });
            await ensureDatesOpen(user);
            const add = screen.getByRole('button', { name: /^add date$/i });
            expect(add).toBeDisabled();
            await user.click(add);
            expect(screen.getAllByRole('textbox', { name: 'Date' })).toHaveLength(1);
        });

        it('allows a missing Submitted date to be added and locks it after its first draft save', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 200 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Resource without submission date', titleType: 'main-title' }],
                initialDates: [{ dateType: 'Created', startDate: '2020', endDate: '' }],
                dateTypes: [
                    { id: 1, name: 'Submitted', slug: 'Submitted', description: '' },
                    { id: 2, name: 'Created', slug: 'Created', description: '' },
                ],
            });
            await ensureDatesOpen(user);
            await user.click(screen.getByRole('button', { name: /^add date$/i }));
            await user.click(dateRow(2).getByRole('button', { name: 'Remove date' }));
            expect(screen.getAllByRole('combobox', { name: 'Date Type' })).toHaveLength(1);
            await user.click(screen.getByRole('button', { name: /^add date$/i }));
            const submittedInput = screen.getAllByRole('textbox', { name: 'Date' })[1];
            const submittedType = screen.getAllByRole('combobox', { name: 'Date Type' })[1];
            expect(submittedType).toHaveTextContent('Submitted');
            expect(submittedType).toBeEnabled();
            await user.click(submittedInput);
            await user.paste('2020-02-15');
            await user.tab();
            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => expect(submittedInput).toBeDisabled());
            expect(submittedType).toBeDisabled();
            expect(dateRow(2).getByRole('button', { name: 'Remove date' })).toBeDisabled();
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeEnabled();
            expect(mockedAxios.post.mock.calls.find(([url]) => url === '/editor/resources/draft')?.[1].dates).toContainEqual(
                expect.objectContaining({ dateType: 'submitted', startDate: '2020-02-15' }),
            );
        });

        it('keeps an imported Submitted value editable after a failed save and locks it after a successful retry', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockRejectedValueOnce(new Error('Save failed'));
            await renderDataCiteForm({
                initialTitles: [{ title: 'XML-imported resource', titleType: 'main-title' }],
                hasUnpersistedPrefill: true,
                initialDates: [{ dateType: 'Submitted', startDate: '2020-01-15', endDate: '' }],
            });
            await ensureDatesOpen(user);
            const dateInput = screen.getByRole('textbox', { name: 'Date' });
            expect(dateInput).toBeEnabled();
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});

            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(screen.getByTestId('save-draft-button')).toBeEnabled());
            expect(mockedAxios.post).toHaveBeenCalledOnce();
            expect(dateInput).toBeEnabled();
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeEnabled();

            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 201 });
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(dateInput).toBeDisabled());
            expect(dateInput).toHaveValue('2020-01-15');
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeDisabled();

            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to save draft', expect.objectContaining({ message: 'Save failed' }));
        });

        it.each(['edited', 'removed'])('restores and locks the saved Submitted value if it was %s while a save was in flight', async (change) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const response = createDeferred<{ data: { resource: { id: number } }; status: number }>();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockReturnValue(response.promise);
            await renderDataCiteForm({
                initialTitles: [{ title: 'Submission snapshot', titleType: 'main-title' }],
                initialDates: [{ dateType: 'Submitted', startDate: '2020-01-15', endDate: '' }],
            });
            await ensureDatesOpen(user);
            const dateInput = screen.getByRole('textbox', { name: 'Date' });
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledOnce());
            if (change === 'removed') {
                await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));
                expect(screen.getByRole('status', { name: 'No dates added' })).toBeInTheDocument();
            } else {
                await user.clear(dateInput);
                await user.paste('2021-01-15');
                expect(dateInput).toHaveValue('2021-01-15');
            }
            await act(async () => response.resolve({ data: { resource: { id: 42 } }, status: 201 }));

            const savedInput = dateRow(1).getByRole('textbox', { name: 'Date' });
            expect(savedInput).toBeDisabled();
            expect(savedInput).toHaveValue('2020-01-15');
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeDisabled();
        });

        it('locks the first Submitted value after autosave succeeds', async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 201 });
            const view = await renderDataCiteForm({
                initialTitles: [{ title: 'Autosaved submission', titleType: 'main-title' }],
                initialDates: [{ dateType: 'Submitted', startDate: '2020-01-15', endDate: '' }],
                hasUnpersistedPrefill: true,
            });
            try {
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ intent: 'autosave' }),
                    expect.any(Object),
                );
                // Open the accordion after returning to real timers so userEvent can complete.
                vi.useRealTimers();
                await ensureDatesOpen(userEvent.setup({ pointerEventsCheck: 0 }));
                expect(screen.getByRole('textbox', { name: 'Date' })).toBeDisabled();
                expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeDisabled();
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('renders the Dates accordion section', async () => {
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
            const datesTrigger = await ensureDatesOpen(user);
            expect(datesTrigger).toBeInTheDocument();
            expect(datesTrigger).toHaveAttribute('aria-expanded', 'true');
        });

        it('starts with an empty dates array when no editable dates are provided', async () => {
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

            // No date fields should be present by default.
            const dateInputs = document.querySelectorAll('input[type="date"]');
            expect(dateInputs).toHaveLength(0);
        });

        it('preserves date type usage order and defaults new rows to the first editable type', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                dateTypes: [
                    { id: 1, name: 'Accepted', slug: 'Accepted', description: '' },
                    { id: 2, name: 'Issued', slug: 'Issued', description: '' },
                    { id: 3, name: 'Updated', slug: 'Updated', description: '' },
                    { id: 4, name: 'Coverage', slug: 'Coverage', description: '' },
                    { id: 5, name: 'Withdrawn', slug: 'Withdrawn', description: '' },
                    { id: 6, name: 'Created', slug: 'Created', description: '' },
                    { id: 7, name: 'Collected', slug: 'Collected', description: '' },
                    { id: 8, name: 'Available', slug: 'Available', description: '' },
                ],
            });
            await ensureDatesOpen(user);
            expect(screen.queryByRole('combobox', { name: 'Date Type' })).not.toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /^add date$/i }));
            const dateTypeSelect = screen.getByRole('combobox', { name: 'Date Type' });
            expect(dateTypeSelect).toHaveTextContent('Withdrawn');

            await user.click(dateTypeSelect);
            expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Withdrawn', 'Created', 'Collected', 'Available']);
            await user.click(screen.getByRole('option', { name: 'Collected' }));
            await user.type(screen.getByRole('textbox', { name: 'Date' }), '2020-01-01');
            await user.tab();
            await user.click(screen.getByRole('button', { name: /^add date$/i }));

            const dateTypeSelects = screen.getAllByRole('combobox', { name: 'Date Type' });
            expect(dateTypeSelects).toHaveLength(2);
            expect(dateTypeSelects[0]).toHaveTextContent('Collected');
            expect(dateTypeSelects[1]).toHaveTextContent('Withdrawn');
        });

        it('keeps imported date types when usage order changes while using the new order for added rows', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const props: Partial<DataCiteFormProps> = {
                dateTypes: [
                    { id: 1, name: 'Collected', slug: 'Collected', description: '' },
                    { id: 2, name: 'Created', slug: 'Created', description: '' },
                ],
                initialDates: [{ dateType: 'Created', startDate: '2020-01-01', endDate: '' }],
            };
            const view = await renderDataCiteForm(props);
            await ensureDatesOpen(user);
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Created');

            view.rerender(
                <DataCiteForm
                    resourceTypes={resourceTypes}
                    titleTypes={titleTypes}
                    dateTypes={[
                        { id: 1, name: 'Withdrawn', slug: 'Withdrawn', description: '' },
                        { id: 2, name: 'Created', slug: 'Created', description: '' },
                        { id: 3, name: 'Collected', slug: 'Collected', description: '' },
                    ]}
                    licenses={licenses}
                    languages={languages}
                    contributorPersonRoles={contributorPersonRoles}
                    contributorInstitutionRoles={contributorInstitutionRoles}
                    authorRoles={authorRoles}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                    initialDates={props.initialDates}
                />,
            );
            await user.click(screen.getByRole('button', { name: /^add date$/i }));

            const dateTypeSelects = screen.getAllByRole('combobox', { name: 'Date Type' });
            expect(dateTypeSelects[0]).toHaveTextContent('Created');
            expect(dateTypeSelects[1]).toHaveTextContent('Withdrawn');
            expect(screen.getAllByRole('textbox', { name: 'Date' })[0]).toHaveValue('2020-01-01');
        });

        it('supports adding date types (excludes accepted, issued, updated, and coverage)', async () => {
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

            const addButton = screen.getByRole('button', { name: 'Add Date' });
            await user.click(addButton);

            // The new row has a text input; the date type still uses a select.
            const allComboboxes = screen.getAllByRole('combobox');
            const datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes.length).toBeGreaterThanOrEqual(1);

            // Verify system-managed date types are not available, while Created is editable.
            const dateTypeTriggers = allComboboxes.filter((el) => el.getAttribute('id')?.includes('dateType'));
            await user.click(dateTypeTriggers[0]);

            const acceptedOption = screen.queryByRole('option', { name: 'Accepted' });
            const issuedOption = screen.queryByRole('option', { name: 'Issued' });
            const updatedOption = screen.queryByRole('option', { name: 'Updated' });
            const coverageOption = screen.queryByRole('option', { name: 'Coverage' });
            const createdOption = screen.queryByRole('option', { name: 'Created' });
            expect(acceptedOption).not.toBeInTheDocument();
            expect(issuedOption).not.toBeInTheDocument();
            expect(updatedOption).not.toBeInTheDocument();
            expect(coverageOption).not.toBeInTheDocument();
            expect(createdOption).toBeInTheDocument();
        });

        it('saves a future Available date entered with the seeded slug for Embargoed access', { timeout: 60000 }, async () => {
            vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('de-DE');
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            const futureIso = `${futureYear}-10-12`;

            await renderDataCiteForm({
                initialYear: String(new Date().getFullYear()),
                initialResourceType: '1',
                initialTitles: [{ title: 'Embargo Dataset', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableCommunities,
                initialCommunityId: 1,
                initialAccessLevel: 'embargoed',
            });
            await ensureDatesOpen(user);
            await user.click(screen.getByRole('button', { name: 'Add Date' }));
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Available');

            const dateInput = screen.getByRole('textbox', { name: 'Date' });
            await user.type(dateInput, `12.10.${futureYear}`);
            await user.tab();
            expect(dateInput).toHaveValue(`12.10.${futureYear}`);
            expect(dateInput).not.toHaveAttribute('aria-invalid', 'true');
            expect(screen.queryByText('Date cannot be in the future.')).not.toBeInTheDocument();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);
            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            const mockPost = axios.post as ReturnType<typeof vi.fn>;
            await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/editor/resources', expect.any(Object), expect.any(Object)));
            expect(mockPost.mock.calls.find(([url]) => url === '/editor/resources')?.[1]).toMatchObject({
                accessLevel: 'embargoed',
                dates: [{ dateType: 'available', dateMode: 'single', startDate: futureIso, endDate: null }],
            });
        });

        it('chooses a future Available day from the editor calendar with seeded slugs', async () => {
            vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('en-US');
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            await renderDataCiteForm({
                initialAccessLevel: 'embargoed',
                initialDates: [{ dateType: 'Available', startDate: `${futureYear}-10-12`, endDate: '' }],
            });
            await ensureDatesOpen(user);

            await user.click(screen.getByRole('button', { name: 'Choose date' }));
            const dayLabel = new Date(futureYear, 9, 13).toLocaleDateString();
            const dayButton = document.querySelector<HTMLButtonElement>(`button[data-day="${dayLabel}"]`);
            expect(dayButton).toBeTruthy();
            expect(dayButton).toBeEnabled();
            await user.click(dayButton!);

            expect(screen.getByRole('textbox', { name: 'Date' })).toHaveValue(`${futureYear}-10-13`);
        });

        it('automatically selects Embargoed access for a future Available date', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            await renderDataCiteForm({
                initialYear: String(new Date().getFullYear()),
                initialResourceType: '1',
                initialTitles: [{ title: 'Open Dataset', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableCommunities,
                initialCommunityId: 1,
                initialAccessLevel: 'open',
                initialDates: [{ dateType: 'Available', startDate: `${futureYear}-10-12`, endDate: '' }],
            });
            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);
            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            expect(axios.post).toHaveBeenCalledWith('/editor/resources', expect.objectContaining({ accessLevel: 'embargoed' }), expect.anything());
            expect(screen.queryByText('A future Available date requires Embargoed access.')).not.toBeInTheDocument();
            expect(screen.getByRole('combobox', { name: /Access Level/i })).toHaveTextContent('Embargoed access');
        });

        it('rejects a future Created date with seeded slugs', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            await renderDataCiteForm({
                initialTitles: [{ title: 'Future Created Dataset', titleType: 'main-title' }],
                initialDates: [{ dateType: 'Created', startDate: `${futureYear}-10-12`, endDate: '' }],
            });
            await ensureDatesOpen(user);
            await user.click(screen.getByTestId('save-draft-button'));

            expect(axios.post).not.toHaveBeenCalled();
            expect(screen.getAllByText(/Date cannot be in the future/).length).toBeGreaterThan(0);
        });

        it.each(['Available', 'available'])('loads and saves an existing %s date type', { timeout: 60000 }, async (dateType) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            const futureIso = `${futureYear}-10-12`;
            await renderDataCiteForm({
                initialTitles: [{ title: 'Existing Embargo Dataset', titleType: 'main-title' }],
                initialAccessLevel: 'embargoed',
                initialDates: [{ dateType, startDate: futureIso, endDate: '' }],
            });
            await ensureDatesOpen(user);
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Available');
            expect(screen.getByRole('textbox', { name: 'Date' })).toHaveValue(futureIso);

            await user.click(screen.getByTestId('save-draft-button'));
            const mockPost = axios.post as ReturnType<typeof vi.fn>;
            await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/editor/resources/draft', expect.any(Object), expect.any(Object)));
            expect(mockPost.mock.calls.find(([url]) => url === '/editor/resources/draft')?.[1].dates).toMatchObject([
                { dateType: 'available', startDate: futureIso },
            ]);
        });

        it.each([
            ['Save Draft', '/editor/resources/draft'],
            ['Validate', '/editor/resources'],
        ])('saves the remaining period after removing the first date with %s', async (action, endpoint) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const period = {
                dateType: 'collected',
                dateMode: 'range',
                startDate: '2015-06-01T08:30:00+02:00',
                endDate: '2017-08-12T13:45:00Z',
                dateInformation: 'Second survey',
            } as const;
            await renderDataCiteForm({
                ...savedResource,
                initialDates: [{ dateType: 'collected', startDate: '2001', endDate: '' }, period],
            });
            await ensureDatesOpen(user);
            expect(dateRow(2).queryByText('Start Date', { selector: 'label' })).not.toBeInTheDocument();
            await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));

            expect(screen.getAllByRole('group', { name: /^Date entry / })).toHaveLength(1);
            const remaining = dateRow(1);
            const start = remaining.getByRole('textbox', { name: 'Start Date' });
            expect(remaining.getByText('Start Date', { selector: 'label' })).toHaveAttribute('for', start.id);
            expect(start).toHaveValue('2015-06-01');
            expect(remaining.getByRole('textbox', { name: 'End Date' })).toHaveValue('2017-08-12');
            expect(remaining.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Collected');
            fireEvent.change(remaining.getByLabelText('Start Time (optional)'), { target: { value: '09:15:30' } });
            fireEvent.change(remaining.getByLabelText('End Time (optional)'), { target: { value: '14:10:45' } });
            await user.click(screen.getByRole('button', { name: action }));
            const updatedPeriod = { ...period, startDate: '2015-06-01T09:15:30+02:00', endDate: '2017-08-12T14:10:45Z' };
            await waitFor(() =>
                expect(axios.post).toHaveBeenCalledWith(endpoint, expect.objectContaining({ dates: [updatedPeriod] }), expect.anything()),
            );
        });

        it('requires a replacement Available date to validate an embargo after removing its only date', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                ...savedResource,
                initialAccessLevel: 'embargoed',
                initialDates: [{ dateType: 'Available', startDate: '2099-01-01', endDate: '' }],
            });
            await ensureDatesOpen(user);
            await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));
            await user.click(screen.getByRole('button', { name: 'Validate' }));
            expect(screen.getAllByText('Embargoed access requires exactly one day-precision Available date.').length).toBeGreaterThan(0);
            expect(axios.post).not.toHaveBeenCalledWith('/editor/resources', expect.anything(), expect.anything());
            await user.click(screen.getByRole('button', { name: 'Save Draft' }));
            await waitFor(() =>
                expect(axios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ accessLevel: 'embargoed', dates: [] }),
                    expect.anything(),
                ),
            );
        });

        it('can discard an incomplete period while adding another date is disabled', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialDates: [{ dateType: 'Collected', dateMode: 'range', startDate: '2015', endDate: '' }],
            });
            await ensureDatesOpen(user);
            expect(screen.getByRole('button', { name: 'Add Date' })).toBeDisabled();
            await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));
            const emptyState = screen.getByRole('status', { name: 'No dates added' });
            await user.click(within(emptyState).getByRole('button', { name: 'Add Date' }));
            expect(dateRow(1).getByRole('textbox', { name: 'Date' })).toHaveValue('');
            expect(screen.getByRole('button', { name: 'Add Date' })).toBeDisabled();
        });

        it('allows a date type to be used more than once', async () => {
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
                    initialDates={[{ dateType: 'available', startDate: '2024-01-15', endDate: '' }]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const addButton = screen.getByRole('button', { name: 'Add Date' });
            await user.click(addButton);

            const dateTypeTriggers = screen.getAllByRole('combobox').filter((el) => el.getAttribute('id')?.includes('dateType'));
            await user.click(dateTypeTriggers[1]);

            const availableOption = screen.getByRole('option', { name: 'Available' });
            expect(availableOption).toBeInTheDocument();
            await user.click(availableOption);
            expect(dateTypeTriggers[0]).toHaveTextContent('Available');
            expect(dateTypeTriggers[1]).toHaveTextContent('Available');

            await user.click(dateTypeTriggers[1]);
            const acceptedOption = screen.queryByRole('option', { name: 'Accepted' });
            const issuedOption = screen.queryByRole('option', { name: 'Issued' });
            const createdOption = screen.queryByRole('option', { name: 'Created' });
            const updatedOption = screen.queryByRole('option', { name: 'Updated' });
            const coverageOption = screen.queryByRole('option', { name: 'Coverage' });
            expect(acceptedOption).not.toBeInTheDocument();
            expect(issuedOption).not.toBeInTheDocument();
            expect(createdOption).toBeInTheDocument();
            expect(updatedOption).not.toBeInTheDocument();
            expect(coverageOption).not.toBeInTheDocument();
        });

        it('displays description for selected date type', async () => {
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
                    initialDates={[{ dateType: 'available', startDate: '', endDate: '' }]}
                />,
            );

            const description = screen.getByText(/The date the resource is made publicly available/);
            expect(description).toBeInTheDocument();
        });

        it('shows period mode only after selecting it for supported date types', async () => {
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
                    initialDates={[{ dateType: 'created', startDate: '', endDate: '' }]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            expect(screen.getByRole('radiogroup', { name: /date mode/i })).toBeInTheDocument();
            expect(screen.getByText('Single date')).toBeInTheDocument();
            expect(screen.getByText('Period')).toBeInTheDocument();

            let datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(1);

            await user.click(screen.getByText('Period'));

            datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(2);
        });

        it('clears endDate when switching from "valid" to another date type', async () => {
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
                    initialDates={[{ dateType: 'valid', startDate: '2024-01-01', endDate: '2024-12-31' }]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Initially, the valid period shows both dates.
            let datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(2);
            expect(datePickerComboboxes[0]).toHaveValue('2024-01-01');
            expect(datePickerComboboxes[1]).toHaveValue('2024-12-31');

            // Open the date type selector and change to "available" (a single-date-only type).
            const dateTypeTrigger = screen.getAllByRole('combobox').find((el) => el.getAttribute('id')?.includes('dateType'));
            expect(dateTypeTrigger).toBeDefined();
            if (dateTypeTrigger) {
                await user.click(dateTypeTrigger);
                const availableOption = screen.getByRole('option', { name: /Available/ });
                await user.click(availableOption);
            }

            // After changing to "available", should only have 1 date picker
            datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(1);
            // startDate should be preserved
            expect(datePickerComboboxes[0]).toHaveValue('2024-01-01');
        });

        it('hydrates space-separated datetime values into date, time, and timezone controls', async () => {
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
                    initialDates={[{ dateType: 'available', startDate: '2024-01-15 09:35:20Z', endDate: '' }]}
                />,
            );

            const allComboboxes = screen.getAllByRole('combobox');
            const datePickerComboboxes = getEditorDateInputs();
            const timeInput = screen.getByLabelText('Time (optional)') as HTMLInputElement;
            const timezoneTrigger = allComboboxes.find((el) => el.getAttribute('id')?.includes('startTimezone'));

            expect(datePickerComboboxes).toHaveLength(1);
            expect(datePickerComboboxes[0]).toHaveValue('2024-01-15');
            expect(timeInput).toHaveValue('09:35:20');
            expect(timezoneTrigger).toHaveTextContent('UTC');
        });

        it('filters out accepted, issued, updated, and coverage dates from initialDates', async () => {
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
                    initialDates={[
                        { dateType: 'accepted', startDate: '2024-01-10', endDate: '' },
                        { dateType: 'issued', startDate: '2024-02-10', endDate: '' },
                        { dateType: 'updated', startDate: '2024-06-15', endDate: '' },
                        { dateType: 'coverage', startDate: '2024-03-01', endDate: '2024-03-31' },
                        { dateType: 'created', startDate: '2024-01-01', endDate: '' },
                    ]}
                />,
            );

            // Only 'created' should be shown; Accepted/Issued/Updated are system-managed and Coverage is edited elsewhere.
            // Editor dates use text inputs.
            const datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(1);
            expect(datePickerComboboxes[0]).toHaveValue('2024-01-01');
        });
    });
});

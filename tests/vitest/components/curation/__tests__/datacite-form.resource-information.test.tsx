import userEvent from '@testing-library/user-event';
import { fireEvent, screen, waitFor } from '@tests/vitest/utils/render';
import { describe, it } from 'vitest';

import { type Language } from '@/types';

import {
    authorRoles,
    canAddLicense,
    canAddTitle,
    contributorInstitutionRoles,
    contributorPersonRoles,
    createDefaultFetchResponse,
    createJsonResponse,
    DataCiteForm,
    dateTypes,
    descriptionTypes,
    ensureAuthorsOpen,
    ensureContributorsOpen,
    getAccordionTrigger,
    getResourceInfoSection,
    languages,
    licenses,
    mockApi,
    pasteText,
    render,
    renderDataCiteForm,
    resourceTypes,
    titleTypes,
    useRorAffiliations,
} from './datacite-form.fixtures';

describe('DataCiteForm', () => {
    it('renders fields, title options and supports adding/removing titles', { timeout: 60000 }, async () => {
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
        expect(useRorAffiliations).toHaveBeenCalled();
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        // form sections
        const resourceSection = getResourceInfoSection();
        // Use getAllByRole and filter for Authors/Contributors to avoid matching Import CSV buttons
        const authorsButtons = screen.getAllByRole('button', { name: /Authors/i });
        const authorsTrigger = authorsButtons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
        if (!authorsTrigger) throw new Error('Authors accordion trigger not found');

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);

        const contributorsButtons = screen.getAllByRole('button', { name: /Contributors/i });
        const contributorsTrigger = contributorsButtons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
        if (!contributorsTrigger) throw new Error('Contributors accordion trigger not found');

        expect(resourceSection).toBeVisible();
        expect(resourceSection.querySelector('[data-slot="accordion-trigger"]')).toBeNull();
        expect(authorsTrigger).toHaveAttribute('aria-expanded', 'true');
        expect(licensesTrigger).toHaveAttribute('aria-expanded', 'true');
        expect(contributorsTrigger).toHaveAttribute('aria-expanded', 'true');
        expect(authorsTrigger).toBeInTheDocument();

        // basic fields
        expect(screen.getByLabelText('DOI')).toBeInTheDocument();
        expect(screen.getByLabelText('Year', { exact: false })).toBeInTheDocument();
        expect(screen.getByLabelText('Version')).toBeInTheDocument();

        // resource type option
        const resourceTypeTrigger = screen.getByLabelText('Resource Type', { exact: false });
        await user.click(resourceTypeTrigger);
        expect(await screen.findByRole('option', { name: 'Dataset' })).toBeInTheDocument();

        // language options
        const languageTrigger = screen.getByLabelText('Language of Data', {
            exact: false,
        });
        expect(languageTrigger).not.toHaveAttribute('aria-required');
        expect(languageTrigger).toHaveTextContent('Select language');
        const languageLabel = screen.getByText(/Language of Data/, { selector: 'label' });
        expect(languageLabel).not.toHaveTextContent('*');
        await user.click(languageTrigger);
        for (const option of languages) {
            expect(await screen.findByRole('option', { name: option.name })).toBeInTheDocument();
        }
        await user.keyboard('{Escape}');

        // license field
        let licenseTriggers = screen.getAllByLabelText(/^License/, {
            selector: 'button',
        });
        const licenseTrigger = licenseTriggers[0];
        expect(licenseTrigger).toHaveAttribute('aria-required', 'true');
        const licenseLabel = screen.getAllByText('License', { selector: 'label' })[0];
        expect(licenseLabel).toHaveTextContent('*');
        expect(screen.queryByRole('button', { name: 'Add license' })).not.toBeInTheDocument();
        await user.click(licenseTrigger);
        const mitOption = await screen.findByRole('option', {
            name: 'MIT License',
        });
        await user.click(mitOption);
        const addLicenseButton = screen.getByRole('button', { name: 'Add license' });
        await user.click(addLicenseButton);
        licenseTriggers = screen.getAllByLabelText(/^License/, {
            selector: 'button',
        });
        expect(licenseTriggers).toHaveLength(2);
        expect(licenseTriggers[1]).not.toHaveAttribute('aria-required', 'true');
        expect(screen.getByRole('button', { name: 'Remove license' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Add license' })).not.toBeInTheDocument();

        // title fields
        const titleInput = screen.getByRole('textbox', { name: /Title/ });
        expect(titleInput).toBeInTheDocument();
        const titleTypeTrigger = screen.getByRole('combobox', { name: /Title Type/ });
        expect(titleTypeTrigger).toHaveTextContent('Main Title');

        await ensureAuthorsOpen(user);

        // Add first author
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        await ensureContributorsOpen(user);

        // Add first contributor
        const addFirstContributorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Cc]ontributor/i });
        await user.click(addFirstContributorButton);

        // author fields
        expect(await screen.findByText('Author type')).toBeInTheDocument();
        // After adding both author and contributor, expect 2 ORCID fields
        expect(await screen.findAllByLabelText('ORCID')).toHaveLength(2);
        expect(screen.getAllByText('Affiliations', { selector: 'label' })).toHaveLength(2);
        // Multiple "Add author" buttons exist (desktop + mobile), use getAllByRole
        expect(screen.getAllByRole('button', { name: /Add.*author/i }).length).toBeGreaterThan(0);

        expect(await screen.findByText('Contributor type')).toBeInTheDocument();
        expect(screen.getByLabelText(/^Roles/)).toBeInTheDocument();
        // After adding first contributor, button text changes - use more flexible pattern
        expect(screen.getAllByRole('button', { name: /Add.*contributor/i }).length).toBeGreaterThan(0);

        // add and remove title rows
        const addButton = screen.getByRole('button', { name: 'Add title' });
        expect(addButton).toBeDisabled();
        await pasteText(user, titleInput, 'First Title');
        expect(addButton).toBeEnabled();
        await user.click(addButton);
        const titleInputs = screen.getAllByRole('textbox', { name: /Title/ });
        expect(titleInputs).toHaveLength(2);
        expect(addButton).toBeDisabled();
        const secondTitleTypeTrigger = screen.getAllByRole('combobox', {
            name: /Title Type/,
        })[1];
        expect(secondTitleTypeTrigger).toHaveTextContent('Subtitle');
        await user.click(secondTitleTypeTrigger);
        expect(screen.queryByRole('option', { name: 'Main Title' })).not.toBeInTheDocument();
        await user.click(secondTitleTypeTrigger);
        const removeButton = screen.getByRole('button', { name: 'Remove title' });
        await user.click(removeButton);
        expect(screen.getAllByRole('textbox', { name: /Title/ })).toHaveLength(1);
    });

    it('prefills the publication year and validates edits on blur', async () => {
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
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        const year = screen.getByRole('spinbutton', { name: /^Year/ });
        expect(year).toHaveValue(2024);

        fireEvent.change(year, { target: { value: '' } });
        fireEvent.blur(year);
        expect(await screen.findByText('Year is required')).toBeVisible();

        fireEvent.change(year, { target: { value: '1899' } });
        fireEvent.blur(year);
        expect(await screen.findByText(/^Year must be between 1900 and /)).toBeVisible();

        fireEvent.change(year, { target: { value: '2024' } });
        fireEvent.blur(year);
        await waitFor(() => expect(screen.queryByText(/^Year must be between /)).not.toBeInTheDocument());
        expect(year).toHaveValue(2024);
    });

    it('accepts a publication year up to the end of the embargo', async () => {
        const embargoEnd = new Date().getFullYear() + 4;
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
                initialDates={[{ dateType: 'available', startDate: `${embargoEnd}-06-30`, endDate: '' }]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        const year = screen.getByRole('spinbutton', { name: /^Year/ });

        fireEvent.change(year, { target: { value: String(embargoEnd + 1) } });
        fireEvent.blur(year);
        expect(await screen.findByText(`Year must be between 1900 and ${embargoEnd}`)).toBeVisible();

        fireEvent.change(year, { target: { value: String(embargoEnd) } });
        fireEvent.blur(year);
        await waitFor(() => expect(screen.queryByText(/^Year must be between /)).not.toBeInTheDocument());
    });

    it('prefills Version when initialVersion is provided', async () => {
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
                initialVersion="1.5"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Version')).toHaveValue('1.5');
    });

    it('accepts DataCite-style version 1.0 without inline validation errors', async () => {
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

        const versionInput = screen.getByLabelText('Version');

        fireEvent.change(versionInput, { target: { value: '1.0' } });
        fireEvent.blur(versionInput);

        await waitFor(() => {
            expect(versionInput).toHaveValue('1.0');
        });

        expect(screen.queryByText('Version must not exceed 50 characters')).not.toBeInTheDocument();
    });

    it('applies the native 50 character limit on the Version input', async () => {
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

        const versionInput = screen.getByLabelText('Version');

        expect(versionInput).toHaveAttribute('maxLength', '50');
    });

    it('disables add license when entries list is empty', () => {
        expect(canAddLicense([])).toBe(false);
    });

    it('allows adding a license when the last entry is filled', () => {
        expect(canAddLicense([{ id: '1', license: 'MIT' }])).toBe(true);
    });

    it('prevents adding license when last entry is empty', () => {
        expect(
            canAddLicense([
                { id: '1', license: 'MIT' },
                { id: '2', license: '' },
            ]),
        ).toBe(false);
    });

    it('determines whether titles can be added', () => {
        expect(canAddTitle([])).toBe(false);
        expect(canAddTitle([{ id: '1', title: '', titleType: 'main-title' }])).toBe(false);
        expect(canAddTitle([{ id: '1', title: 'First', titleType: 'main-title' }])).toBe(true);
    });

    it('prefills Language when initialLanguage code is provided', async () => {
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
                initialLanguage="de"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('German');
    });

    it('allows an imported language selection to be cleared', async () => {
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
                initialLanguage="de"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const languageTrigger = screen.getByLabelText('Language of Data', { exact: false });
        expect(languageTrigger).toHaveTextContent('German');

        await user.click(languageTrigger);
        await user.click(await screen.findByRole('option', { name: 'Clear language selection' }));

        expect(languageTrigger).toHaveTextContent('Select language');

        await user.click(languageTrigger);
        expect(screen.queryByRole('option', { name: 'Clear language selection' })).not.toBeInTheDocument();
    });

    it('leaves Language empty when initialLanguage is missing', async () => {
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
        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
    });

    it('does not default Language when English is not the first option', async () => {
        const shuffledLanguages: Language[] = [
            { id: 2, code: 'de', name: 'German' },
            { id: 3, code: 'fr', name: 'French' },
            { id: 1, code: 'en', name: 'English' },
        ];

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={shuffledLanguages}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
    });

    it('prefills Language when initialLanguage name is provided', async () => {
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
                initialLanguage="German"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('German');
    });

    it('prefills French when initialLanguage indicates French', async () => {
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
                initialLanguage="French"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('French');
    });

    it('does not fall back to the first language when English is unavailable', async () => {
        const limitedLanguages = [
            { id: 4, code: 'de', name: 'German' },
            { id: 5, code: 'fr', name: 'French' },
        ] satisfies Language[];

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={limitedLanguages}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
    });

    it('leaves Language empty when languages include incomplete entries', async () => {
        const incompleteLanguages = [
            { id: 1, code: ' ', name: ' ' },
            { id: 2, code: 'en', name: 'English' },
            { id: 3, code: 'de', name: 'German' },
        ] satisfies Language[];

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={incompleteLanguages}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
    });

    it('prefills Resource Type when initialResourceType is provided', async () => {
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
                initialResourceType="1"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Resource Type', { exact: false })).toHaveTextContent('Dataset');
    });

    it('prefills licenses when initialLicenses are provided', async () => {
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
                initialLicenses={['MIT', 'Apache-2.0']}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        const triggers = screen.getAllByLabelText(/^License/, { selector: 'button' });
        expect(triggers[0]).toHaveTextContent('MIT License');
        expect(triggers[1]).toHaveTextContent('Apache License 2.0');
    });

    it('marks year, resource type and license as required', async () => {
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
        const yearInput = screen.getByLabelText('Year', { exact: false });
        expect(yearInput).toBeRequired();
        const resourceTrigger = screen.getByLabelText('Resource Type', { exact: false });
        expect(resourceTrigger).toHaveAttribute('aria-required', 'true');
        const licenseTriggers = screen.getAllByLabelText('License', { exact: false });
        const licenseTrigger = licenseTriggers.find((el) => el.tagName === 'BUTTON')!;
        expect(licenseTrigger).toHaveAttribute('aria-required', 'true');
        const yearLabel = screen.getAllByText('Year', { selector: 'label' })[0];
        const resourceLabel = screen.getAllByText('Resource Type', { selector: 'label' })[0];
        const licenseLabel2 = screen.getAllByText('License', { selector: 'label' })[0];
        expect(yearLabel).toHaveTextContent('*');
        expect(resourceLabel).toHaveTextContent('*');
        expect(licenseLabel2).toHaveTextContent('*');
    });

    it('marks title type as required for all titles', async () => {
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

        const firstTitleTypeTrigger = screen.getByRole('combobox', {
            name: /Title Type/,
        });
        expect(firstTitleTypeTrigger).toHaveAttribute('aria-required', 'true');
        const firstTitleTypeLabel = screen.getAllByText(/Title Type/, {
            selector: 'label',
        })[0];
        expect(firstTitleTypeLabel).toHaveTextContent('*');

        const titleInput = screen.getByRole('textbox', { name: /Title/ });
        await user.click(titleInput);
        await user.paste('Main Title');
        const addButton = screen.getByRole('button', { name: 'Add title' });
        await user.click(addButton);

        const typeTriggers = screen.getAllByRole('combobox', { name: /Title Type/ });
        expect(typeTriggers).toHaveLength(2);
        for (const trigger of typeTriggers) {
            expect(trigger).toHaveAttribute('aria-required', 'true');
        }

        const typeLabels = screen.getAllByText(/Title Type/, { selector: 'label' });
        expect(typeLabels).toHaveLength(2);
        typeLabels.forEach((label) => {
            expect(label).toHaveTextContent('*');
        });
    });

    it('marks only main title as required', async () => {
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
        const firstInput = screen.getByRole('textbox', { name: /Title/ });
        expect(firstInput).toBeRequired();
        const addButton = screen.getByRole('button', { name: 'Add title' });
        await pasteText(user, firstInput, 'My Title');
        await user.click(addButton);
        let inputs = screen.getAllByRole('textbox', { name: /Title/ });
        expect(inputs[1]).not.toBeRequired();
        let labels = screen.getAllByText(/Title/, { selector: 'label' }).filter((l) => ['Title', 'Title*'].includes(l.textContent?.trim() ?? ''));
        expect(labels[0]).toHaveTextContent('*');
        expect(labels[1]).not.toHaveTextContent('*');

        const typeTriggers = screen.getAllByRole('combobox', { name: /Title Type/ });
        await user.click(typeTriggers[0]);
        const subtitleOption = await screen.findByRole('option', { name: 'Subtitle' });
        await user.click(subtitleOption);
        await user.click(typeTriggers[1]);
        const mainOption = await screen.findByRole('option', { name: 'Main Title' });
        await user.click(mainOption);

        inputs = screen.getAllByRole('textbox', { name: /Title/ });
        labels = screen.getAllByText(/Title/, { selector: 'label' }).filter((l) => ['Title', 'Title*'].includes(l.textContent?.trim() ?? ''));
        expect(inputs[0]).not.toBeRequired();
        expect(inputs[1]).toBeRequired();
        expect(labels[0]).not.toHaveTextContent('*');
        expect(labels[1]).toHaveTextContent('*');
    });

    it('prefills titles when initialTitles are provided', async () => {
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
                initialTitles={[
                    { title: 'Example Title', titleType: 'main-title' },
                    { title: 'Example Subtitle', titleType: 'subtitle' },
                    { title: 'Example TranslatedTitle', titleType: 'translated-title' },
                    { title: 'Example AlternativeTitle', titleType: 'alternative-title' },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        const inputs = screen.getAllByRole('textbox', { name: /Title/ });
        expect(inputs[0]).toHaveValue('Example Title');
        expect(inputs[1]).toHaveValue('Example Subtitle');
        expect(inputs[2]).toHaveValue('Example TranslatedTitle');
        expect(inputs[3]).toHaveValue('Example AlternativeTitle');
        const selects = screen.getAllByRole('combobox', { name: /Title Type/ });
        expect(selects[0]).toHaveTextContent('Main Title');
        expect(selects[1]).toHaveTextContent('Subtitle');
        expect(selects[2]).toHaveTextContent('TranslatedTitle');
        expect(selects[3]).toHaveTextContent('Alternative Title');
    });

    it('prefills a single main title', async () => {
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
                initialTitles={[{ title: 'A mandatory Event', titleType: 'main-title' }]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByRole('textbox', { name: /Title/ })).toHaveValue('A mandatory Event');
        expect(screen.getByRole('combobox', { name: /Title Type/ })).toHaveTextContent('Main Title');
    });

    it('asks to shorten imported titles that are too long as soon as the editor opens', async () => {
        const importedTitle = 'x'.repeat(466);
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
                initialTitles={[
                    { title: importedTitle, titleType: 'main-title' },
                    { title: 'y'.repeat(255), titleType: 'subtitle' },
                    { title: 'z'.repeat(256), titleType: 'alternative-title' },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        const [mainTitle, subtitle, alternativeTitle] = screen.getAllByRole('textbox', { name: /Title/ });

        expect(mainTitle).toHaveValue(importedTitle);
        expect(mainTitle).toHaveAccessibleDescription('Title must not exceed 255 characters (current: 466)');
        expect(subtitle).toHaveAttribute('aria-invalid', 'false');
        expect(alternativeTitle).toHaveAccessibleDescription('Title must not exceed 255 characters (current: 256)');

        // The same rule applies while typing, so the message appears once and disappears again.
        fireEvent.blur(mainTitle);
        expect(await screen.findAllByText('Title must not exceed 255 characters (current: 466)')).toHaveLength(1);
        fireEvent.change(mainTitle, { target: { value: 'x'.repeat(255) } });
        await waitFor(() => expect(screen.queryByText(/current: 466/)).not.toBeInTheDocument());
        expect(mainTitle).toHaveAttribute('aria-invalid', 'false');
    });

    it('allows title rows beyond the former configured limit', async () => {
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
        const user = userEvent.setup();
        const addButton = screen.getByRole('button', { name: 'Add title' });
        const firstInput = screen.getByRole('textbox', { name: /Title/ });
        await user.type(firstInput, 'One');
        await user.click(addButton);
        const secondInput = screen.getAllByRole('textbox', { name: /Title/ })[1];
        await user.type(secondInput, 'Two');
        await user.click(addButton);
        expect(screen.getAllByRole('textbox', { name: /Title/ })).toHaveLength(3);
        const thirdInput = screen.getAllByRole('textbox', { name: /Title/ })[2];
        await user.type(thirdInput, 'Three');
        expect(addButton).toBeEnabled();
    }, 10000);

    it('offers only resource-specific license choices for a new license entry', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const fetchMock = vi.fn((input: RequestInfo | URL) =>
            input.toString().includes('/api/v1/licenses/ernie?')
                ? Promise.resolve(createJsonResponse([licenses[1]]))
                : createDefaultFetchResponse(input.toString()),
        );
        global.fetch = fetchMock;
        await renderDataCiteForm({ initialResourceType: '1' });
        await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/licenses/ernie?resource_type_id=1', expect.any(Object)));
        const section = getAccordionTrigger(/Licenses and Rights/i);
        if (section.getAttribute('aria-expanded') === 'false') await user.click(section);
        await waitFor(() => expect(screen.queryByText('Loading license choices…')).not.toBeInTheDocument());
        await user.click(screen.getByTestId('license-select-0'));
        expect(screen.getByRole('option', { name: 'Apache License 2.0' })).toBeInTheDocument();
        expect(screen.queryByRole('option', { name: 'MIT License' })).not.toBeInTheDocument();
    });

    it('preserves saved rights when resource-specific license choices exclude them', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        global.fetch = vi.fn((input: RequestInfo | URL) =>
            input.toString().includes('/api/v1/licenses/ernie?')
                ? Promise.resolve(createJsonResponse([licenses[1]]))
                : createDefaultFetchResponse(input.toString()),
        );
        await renderDataCiteForm({
            initialResourceType: '1',
            initialLicenses: ['MIT'],
            initialTitles: [{ title: 'Existing licensed resource', titleType: 'main-title' }],
        });
        const section = getAccordionTrigger(/Licenses and Rights/i);
        if (section.getAttribute('aria-expanded') === 'false') await user.click(section);
        await waitFor(() => expect(screen.queryByText('Loading license choices…')).not.toBeInTheDocument());
        expect(screen.getByTestId('license-select-0')).toHaveTextContent('MIT License');
        await user.click(screen.getByTestId('save-draft-button'));
        await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith('/editor/resources/draft', expect.objectContaining({ licenses: ['MIT'] })));
    });
});

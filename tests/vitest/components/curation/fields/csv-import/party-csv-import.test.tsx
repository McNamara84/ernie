import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AuthorCsvImport from '@/components/curation/fields/author-csv-import';
import ContributorCsvImport from '@/components/curation/fields/contributor-csv-import';

const onImport = vi.fn();
const onClose = vi.fn();

function csvFile(lines: string[], { name = 'people.csv', type = 'text/csv' } = {}) {
    return new File([lines.join('\n')], name, { type });
}

function renderImporter(noun: 'Author' | 'Contributor') {
    const Importer = noun === 'Author' ? AuthorCsvImport : ContributorCsvImport;
    render(<Importer onImport={onImport} onClose={onClose} />);

    return document.getElementById(`csv-upload-${noun.toLowerCase()}s`) as HTMLInputElement;
}

beforeEach(() => {
    onImport.mockClear();
    onClose.mockClear();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe.each(['Author', 'Contributor'] as const)('%s CSV import dialog', (noun) => {
    const plural = `${noun.toLowerCase()}s`;
    const dropArea = () => document.querySelector('.border-dashed')!;

    it('shows the instructions and a disabled import button', () => {
        renderImporter(noun);

        expect(screen.getByText('CSV Bulk Import')).toBeInTheDocument();
        expect(screen.getByText(`Import multiple ${plural} from a CSV file`)).toBeInTheDocument();
        expect(screen.getByText('Drop your CSV file here or click to browse')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    });

    it.each(['Close CSV import', 'Cancel'])('closes with the button "%s"', async (name) => {
        renderImporter(noun);
        await userEvent.click(screen.getByRole('button', { name }));

        expect(onClose).toHaveBeenCalledOnce();
        expect(onImport).not.toHaveBeenCalled();
    });

    it('offers an example file that can be imported', async () => {
        const user = userEvent.setup();
        const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:example');
        const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        let fileName = '';
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            fileName = this.download;
        });
        const input = renderImporter(noun);
        await user.click(screen.getByRole('button', { name: 'Download Example' }));

        expect(fileName).toBe(`${plural}-example.csv`);
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:example');
        const example = createObjectURL.mock.calls[0][0] as Blob;
        await user.upload(input, new File([example], fileName, { type: example.type }));
        await user.click(await screen.findByRole('button', { name: `Import 4 ${noun}s` }));
        expect(onImport.mock.calls[0][0]).toHaveLength(4);
    });

    it('highlights the drop area until the file leaves it', () => {
        renderImporter(noun);
        fireEvent.dragOver(dropArea());
        expect(dropArea()).toHaveClass('border-primary');
        // jsdom does not set relatedTarget on drag events.
        const leaveToChild = createEvent.dragLeave(dropArea());
        Object.defineProperty(leaveToChild, 'relatedTarget', { value: dropArea().querySelector('label') });
        fireEvent(dropArea(), leaveToChild);
        expect(dropArea()).toHaveClass('border-primary');
        fireEvent.dragLeave(dropArea());
        expect(dropArea()).not.toHaveClass('border-primary');
    });

    it('reads a dropped file and shows its name and size', async () => {
        renderImporter(noun);
        fireEvent.drop(dropArea(), { dataTransfer: { files: [csvFile(['First Name,Last Name', 'Max,Mustermann'], { name: 'dropped.csv' })] } });

        expect(await screen.findByRole('button', { name: `Import 1 ${noun}` })).toBeEnabled();
        expect(screen.getByText('dropped.csv')).toBeInTheDocument();
        expect(screen.getByText('(0.03 KB)')).toBeInTheDocument();
        expect(dropArea()).not.toHaveClass('border-primary');
    });
});

describe('author and contributor CSV import', () => {
    it('imports the authors of a file with all columns', async () => {
        const user = userEvent.setup();
        await user.upload(
            renderImporter('Author'),
            csvFile([
                'Type,First Name,Last Name,ORCID,Email,Institution Name,Affiliations,Contact Person',
                'person, Max ,Mustermann,0000-0002-1234-5678,max@example.com,,"GFZ, University of Potsdam",Ja',
                'person,Erika,Musterfrau,,,,,no',
                'institution,,,,,German Research Foundation,,yes',
            ]),
        );

        expect(await screen.findByText(/Successfully parsed 3 authors\. Ready to import!/)).toBeInTheDocument();
        expect(screen.getByText('Max Mustermann (0000-0002-1234-5678) - GFZ, University of Potsdam')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Import 3 Authors' }));

        expect(onImport).toHaveBeenCalledExactlyOnceWith([
            {
                type: 'person',
                firstName: 'Max',
                lastName: 'Mustermann',
                orcid: '0000-0002-1234-5678',
                email: 'max@example.com',
                affiliations: ['GFZ', 'University of Potsdam'],
                isContact: true,
            },
            { type: 'person', firstName: 'Erika', lastName: 'Musterfrau', orcid: '', email: '', affiliations: [], isContact: false },
            { type: 'institution', institutionName: 'German Research Foundation', affiliations: [], isContact: false },
        ]);
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('imports the role of contributors', async () => {
        const user = userEvent.setup();
        await user.upload(
            renderImporter('Contributor'),
            csvFile([
                'Type,First Name,Last Name,Institution Name,Contributor Role',
                'person,Anna,Schmidt,,DataCollector',
                'institution,,,GFZ,Sponsor',
            ]),
        );

        expect(await screen.findByText('Anna Schmidt - DataCollector')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Import 2 Contributors' }));

        expect(onImport).toHaveBeenCalledExactlyOnceWith([
            expect.objectContaining({ type: 'person', firstName: 'Anna', lastName: 'Schmidt', contributorRole: 'DataCollector' }),
            { type: 'institution', institutionName: 'GFZ', affiliations: [], contributorRole: 'Sponsor' },
        ]);
    });

    it('reads German column names and semicolons', async () => {
        const user = userEvent.setup();
        await user.upload(renderImporter('Author'), csvFile(['Typ;Vorname;Nachname', 'person;Jürgen;Groß']));
        await user.click(await screen.findByRole('button', { name: 'Import 1 Author' }));

        expect(onImport).toHaveBeenCalledWith([expect.objectContaining({ firstName: 'Jürgen', lastName: 'Groß' })]);
    });

    it.each(['Author', 'Contributor'] as const)('accepts CSV files that Windows reports as Excel files for %s import', async (noun) => {
        const user = userEvent.setup({ applyAccept: false });
        await user.upload(renderImporter(noun), csvFile(['First Name,Last Name', 'Max,Mustermann'], { type: 'application/vnd.ms-excel' }));

        expect(await screen.findByRole('button', { name: `Import 1 ${noun}` })).toBeEnabled();
    });

    it.each(['Author', 'Contributor'] as const)('explains why a workbook is rejected for %s import', async (noun) => {
        const user = userEvent.setup({ applyAccept: false });
        await user.upload(renderImporter(noun), new File(['workbook'], 'people.xls', { type: 'application/vnd.ms-excel' }));

        expect(screen.getByText('Export people.xls as CSV UTF-8 (.csv) and upload the resulting file.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    });

    it('lists the errors of each row and blocks the import', async () => {
        const user = userEvent.setup();
        await user.upload(
            renderImporter('Author'),
            csvFile(['Type,First Name,Last Name,ORCID,Institution Name', 'person,,,1234,', 'institution,,,,', 'person,Max,Mustermann,,']),
        );

        expect(await screen.findByText('Found 3 validation errors:')).toBeInTheDocument();
        expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
            'Row 2, name: First name or last name required for person type',
            'Row 2, orcid: Invalid ORCID format (expected: 0000-0000-0000-0000)',
            'Row 3, institution name: Institution name required for institution type',
        ]);
        expect(screen.queryByText(/Successfully parsed/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Import 1 Author' })).toBeDisabled();
    });

    it('reports a file without data rows', async () => {
        const user = userEvent.setup();
        await user.upload(renderImporter('Author'), csvFile(['Type,First Name,Last Name']));

        expect(await screen.findByText('CSV file is empty or has no data rows')).toBeInTheDocument();
    });

    it('keeps the current file when the file dialog is canceled', async () => {
        const input = renderImporter('Author');
        await userEvent.upload(input, csvFile(['First Name,Last Name', 'Max,Mustermann']));
        await screen.findByRole('button', { name: 'Import 1 Author' });

        fireEvent.change(input, { target: { files: [] } });

        expect(screen.getByText('people.csv')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Import 1 Author' })).toBeEnabled();
    });

    it('starts over after clearing the file and accepts the same file again', async () => {
        const user = userEvent.setup();
        const input = renderImporter('Author');
        const file = csvFile(['First Name,Last Name', 'Max,Mustermann']);
        await user.upload(input, file);
        await screen.findByRole('button', { name: 'Import 1 Author' });

        await user.click(screen.getByRole('button', { name: 'Clear selected file' }));
        expect(screen.queryByText('people.csv')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
        expect(input.value).toBe('');

        await user.upload(input, file);
        expect(await screen.findByRole('button', { name: 'Import 1 Author' })).toBeEnabled();
    });
});

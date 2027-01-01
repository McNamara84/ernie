import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { fireEvent, render, screen, waitFor } from '@tests/vitest/utils/render';
import { describe, expect, it, vi } from 'vitest';

import RelatedWorkCsvImport from '@/components/curation/fields/related-work/related-work-csv-import';

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

describe('RelatedWorkCsvImport', () => {
    const onImport = vi.fn();
    const onClose = vi.fn();

    function renderComponent({ onSubmit }: { onSubmit?: () => void } = {}) {
        return render(
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    onSubmit?.();
                }}
            >
                <RelatedWorkCsvImport onImport={onImport} onClose={onClose} />
            </form>,
        );
    }

    function getImportButton() {
        const buttons = screen.getAllByRole('button');
        return buttons[buttons.length - 1];
    }

    it('renders the CSV import UI with header and instructions', () => {
        renderComponent();
        expect(screen.getByText('CSV Bulk Import')).toBeInTheDocument();
        expect(screen.getByText(/in Excel, save the worksheet as CSV UTF-8 \(\.csv\)/i)).toBeVisible();
        expect(screen.getByText(/drop your csv file here/i)).toBeInTheDocument();
    });

    it('renders the example download button', () => {
        renderComponent();
        expect(screen.getByRole('button', { name: /download example/i })).toBeInTheDocument();
    });

    it('marks every local importer action as a non-submit button', () => {
        renderComponent();

        expect(screen.getByRole('button', { name: /close csv import/i })).toHaveAttribute('type', 'button');
        expect(screen.getByRole('button', { name: /download example/i })).toHaveAttribute('type', 'button');
        expect(screen.getByRole('button', { name: /cancel/i })).toHaveAttribute('type', 'button');
        expect(getImportButton()).toHaveAttribute('type', 'button');
    });

    it('calls onClose when close button is clicked', async () => {
        const user = userEvent.setup();
        const onSubmit = vi.fn();
        renderComponent({ onSubmit });
        await user.click(screen.getByRole('button', { name: /close csv import/i }));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('calls onClose when cancel button is clicked', async () => {
        const user = userEvent.setup();
        const onSubmit = vi.fn();
        renderComponent({ onSubmit });
        await user.click(screen.getByRole('button', { name: /cancel/i }));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('has import button disabled initially', () => {
        renderComponent();
        expect(getImportButton()).toBeDisabled();
        expect(getImportButton()).toHaveTextContent('Import');
    });

    it('renders required columns info text', () => {
        renderComponent();
        expect(screen.getByText(/required columns: identifier, relation_type/i)).toBeInTheDocument();
    });

    it('renders file input with csv accept attribute', () => {
        renderComponent();
        const input = document.getElementById('csv-upload') as HTMLInputElement;
        expect(input).toBeInTheDocument();
        expect(input.accept).toBe('.csv,text/csv');
    });

    it('downloads example CSV on button click', async () => {
        const user = userEvent.setup();
        const onSubmit = vi.fn();
        const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
        const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const clickSpy = vi.fn();

        const originalCreateElement = document.createElement.bind(document);
        vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
            if (tag === 'a') {
                return { href: '', download: '', click: clickSpy } as unknown as HTMLAnchorElement;
            }
            return originalCreateElement(tag);
        });

        renderComponent({ onSubmit });
        await user.click(screen.getByRole('button', { name: /download example/i }));

        expect(createObjectURLSpy).toHaveBeenCalled();
        expect(clickSpy).toHaveBeenCalled();
        expect(revokeObjectURLSpy).toHaveBeenCalled();
        expect(onSubmit).not.toHaveBeenCalled();

        vi.restoreAllMocks();
    });

    it('imports valid CSV rows without submitting the enclosing editor form', async () => {
        const user = userEvent.setup();
        const onSubmit = vi.fn();
        const file = new File(['identifier,relation_type\n10.1234/example,Cites'], 'related-works.csv', { type: 'text/csv' });

        Object.defineProperty(file, 'text', {
            value: vi.fn().mockResolvedValue('identifier,relation_type\n10.1234/example,Cites'),
        });

        renderComponent({ onSubmit });
        await user.upload(document.getElementById('csv-upload') as HTMLInputElement, file);

        const importButton = await screen.findByRole('button', { name: 'Import 1 Item' });
        await waitFor(() => expect(importButton).toBeEnabled());
        await user.click(importButton);

        expect(onImport).toHaveBeenCalledWith([
            {
                identifier: '10.1234/example',
                identifierType: 'DOI',
                relationType: 'Cites',
            },
        ]);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('round-trips the downloadable example through the actual importer', async () => {
        const user = userEvent.setup();
        const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csv');
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        mockApi.post.mockResolvedValue({ occurrences: [], nextCursor: null });
        renderComponent();
        await user.click(screen.getByRole('button', { name: /download example/i }));
        const example = create.mock.calls[0][0] as Blob;
        const header = new TextEncoder().encode('\uFEFFidentifier,relation_type,label\r\n');
        const downloadedHeader = new Uint8Array(await example.slice(0, header.length).arrayBuffer());
        expect([...downloadedHeader]).toEqual([...header]);
        const file = new File([example], 'example.csv', { type: example.type });
        await user.upload(document.getElementById('csv-upload') as HTMLInputElement, file);
        await waitFor(() => expect(screen.getByRole('button', { name: /import 2 items/i })).toBeEnabled());
        await user.click(screen.getByRole('button', { name: /import 2 items/i }));
        expect(onImport).toHaveBeenLastCalledWith([
            { identifier: '10.5194/nhess-15-1463-2015', relationType: 'Cites', identifierType: 'DOI' },
            {
                identifier: 'https://example.org/dataset/123',
                relationType: 'IsSupplementTo',
                identifierType: 'URL',
                citationLabel: 'Müller, A.; Schmidt, B. (2025). "Volume 1".',
            },
        ]);
        vi.restoreAllMocks();
    });

    it.each(['20.500.12345/abc', 'hdl:20.500.12345/abc', '2142/103380'])('detects %s as Handle', async (identifier) => {
        renderComponent();
        await userEvent.upload(
            document.getElementById('csv-upload') as HTMLInputElement,
            new File([`identifier,relation_type\n${identifier},Cites`], 'related-works.csv', { type: 'text/csv' }),
        );
        await waitFor(() => expect(getImportButton()).toBeEnabled());
        await userEvent.click(getImportButton());

        expect(onImport).toHaveBeenLastCalledWith([expect.objectContaining({ identifier, identifierType: 'Handle' })]);
    });

    it('reports an oversized Unicode label at its CSV row', async () => {
        const csv = 'identifier;relation_type;label\n10.1234/abc;Cites;' + '🌍'.repeat(65536);
        const file = new File([csv], 'example.csv', { type: 'text/csv' });
        Object.defineProperty(file, 'text', { value: async () => csv });
        renderComponent();
        await userEvent.upload(document.getElementById('csv-upload') as HTMLInputElement, file);
        expect(await screen.findByText(/Row 2, label: Citation labels can contain up to 65,535 characters/)).toBeVisible();
        expect(getImportButton()).toBeDisabled();
    });

    describe('validation', () => {
        async function uploadLines(lines: string[], activeIdentifierTypes?: string[]) {
            render(<RelatedWorkCsvImport onImport={onImport} onClose={onClose} activeIdentifierTypes={activeIdentifierTypes} />);
            await userEvent.upload(
                document.getElementById('csv-upload') as HTMLInputElement,
                new File([lines.join('\n')], 'related-works.csv', { type: 'text/csv' }),
            );
            await screen.findByText(/^Found \d+ validation errors?:$/);

            return screen.getAllByRole('listitem').map((item) => item.textContent);
        }

        it.each([
            ['only a header', ['identifier,relation_type'], 'CSV file is empty or has no data rows'],
            [
                'a missing column',
                ['identifier,label', '10.1234/a,Example'],
                'Missing required columns: relation_type. Optional: identifier_type (auto-detected if not provided)',
            ],
            ['an unterminated quote', ['identifier,relation_type', '10.1234/a,Cites', '"10.1234/b,Cites'], 'Row 3, file: Quoted field unterminated'],
            ['a short row', ['identifier,relation_type', '10.1234/a'], 'Row 2, row: Row has insufficient columns'],
            ['no identifier', ['identifier,relation_type', ',Cites'], 'Row 2, identifier: Identifier is required'],
            [
                'an overlong identifier',
                ['identifier,relation_type', `10.1234/${'a'.repeat(2183)},Cites`],
                'Row 2, identifier: Identifiers can contain up to 2,183 characters.',
            ],
            [
                'an unknown relation type',
                ['identifier,relation_type', '10.1234/a,Nope'],
                'Row 2, relation_type: Invalid relation type. Must be one of DataCite Schema 4.7 types',
            ],
        ])('reports a file with %s', async (_case, lines, message) => {
            expect(await uploadLines(lines)).toEqual([message]);
            expect(getImportButton()).toBeDisabled();
        });

        it('lists the allowed types for an unknown identifier type', async () => {
            const lines = ['identifier,identifier_type,relation_type', '10.1234/a,Nope,Cites'];

            expect(await uploadLines(lines, ['DOI', 'URL'])).toEqual(['Row 2, identifier_type: Invalid identifier type. Must be one of: DOI, URL']);
        });

        it('asks for the identifier type when the detected one is not active', async () => {
            expect(await uploadLines(['identifier,relation_type', 'https://example.org/a,Cites'], ['DOI'])).toEqual([
                'Row 2, identifier_type: Could not auto-detect identifier type. Please provide identifier_type column.',
            ]);
        });
    });

    describe('drag and drop visual feedback', () => {
        function getDropzone(): HTMLElement {
            return document.querySelector('.border-dashed') as HTMLElement;
        }

        it('highlights drop zone on drag over', () => {
            renderComponent();
            const dropzone = getDropzone();
            fireEvent.dragOver(dropzone);
            expect(dropzone.className).toContain('border-primary');
        });

        it('removes highlight on drag leave', () => {
            renderComponent();
            const dropzone = getDropzone();
            fireEvent.dragOver(dropzone);
            fireEvent.dragLeave(dropzone);
            expect(dropzone.className).not.toContain('border-primary');
        });

        it.each(['drop', 'browse'])('explains how to replace an Excel workbook with a CSV export on %s', async (method) => {
            const user = userEvent.setup({ applyAccept: false });
            const workbook = new File(['workbook'], 'sources.xlsx', {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });
            const readWorkbook = vi.fn();
            Object.defineProperty(workbook, 'text', { value: readWorkbook });
            const content = 'identifier;relation_type;label\r\n10.1234/abc;Cites;Excel export';
            const csv = new File([content], 'sources.CSV', { type: 'application/vnd.ms-excel' });
            Object.defineProperty(csv, 'text', { value: async () => content });
            renderComponent();
            const input = document.getElementById('csv-upload') as HTMLInputElement;
            await user.upload(input, csv);
            expect(await screen.findByRole('button', { name: 'Import 1 Item' })).toBeEnabled();

            if (method === 'drop') fireEvent.drop(getDropzone(), { dataTransfer: { files: [workbook] } });
            else await user.upload(input, workbook);

            const error = screen.getByText('Export sources.xlsx as CSV UTF-8 (.csv) and upload the resulting file.');
            expect(error).toBeVisible();
            expect(getImportButton()).toBeDisabled();
            expect(readWorkbook).not.toHaveBeenCalled();

            await user.upload(input, csv);
            expect(await screen.findByRole('button', { name: 'Import 1 Item' })).toBeEnabled();
            expect(error).not.toBeInTheDocument();
        });
    });
});

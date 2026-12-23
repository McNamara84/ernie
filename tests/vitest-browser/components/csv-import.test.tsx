import AuthorCsvImport from '@/components/curation/fields/author-csv-import';
import CoordinateCsvImport from '@/components/curation/fields/spatial-temporal-coverage/coordinate-csv-import';

import { expect, page, render, test, vi } from '../helpers/test';

function dataTransfer(content: string, name: string, type: string): DataTransfer {
    const transfer = new DataTransfer();
    transfer.items.add(new File([content], name, { type }));

    return transfer;
}

const dropArea = () => document.querySelector<HTMLElement>('.border-dashed')!;
const drag = (target: Element, type: string, init: DragEventInit) =>
    target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, ...init }));

test('imports a dropped author file that Windows reports as an Excel file', async () => {
    const onImport = vi.fn();
    await render(<AuthorCsvImport onImport={onImport} onClose={vi.fn()} />);
    const transfer = dataTransfer('Vorname;Nachname;ORCID\nJürgen;Groß;0000-0002-1234-5678', 'authors.csv', 'application/vnd.ms-excel');
    const child = dropArea().querySelector('label')!;

    drag(dropArea(), 'dragover', { dataTransfer: transfer });
    await expect.element(dropArea()).toHaveClass('border-primary');
    drag(dropArea(), 'dragleave', { dataTransfer: transfer, relatedTarget: child });
    await expect.element(dropArea()).toHaveClass('border-primary');
    drag(child, 'drop', { dataTransfer: transfer });

    await expect.element(page.getByText('Jürgen Groß (0000-0002-1234-5678)')).toBeVisible();
    await expect.element(dropArea()).not.toHaveClass('border-primary');
    await page.getByRole('button', { name: 'Import 1 Author' }).click();
    expect(onImport).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ firstName: 'Jürgen', lastName: 'Groß' })]);
});

test('selects the same coordinate file again after clearing it', async ({ user }) => {
    const onImport = vi.fn();
    await render(<CoordinateCsvImport onImport={onImport} onClose={vi.fn()} existingPointCount={4} geoType="line" />);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['lat,lon\n52.1,13.1\n95,13.2\n52.3,13.3'], 'line.csv', { type: 'text/csv' });

    await user.upload(input, file);
    await expect.element(page.getByText('Row 3, latitude: 95 is out of range (must be -90 to +90)')).toBeVisible();
    await page.getByRole('button', { name: 'Clear selected file' }).click();
    await expect.element(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();

    await user.upload(input, file);
    await page.getByRole('radio', { name: 'Append imported data to existing 4 points' }).click();
    await page.getByRole('button', { name: 'Import 2 Points' }).click();
    expect(onImport).toHaveBeenCalledExactlyOnceWith(
        [
            { lat: 52.1, lon: 13.1 },
            { lat: 52.3, lon: 13.3 },
        ],
        'append',
    );
});

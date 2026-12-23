import Papa from 'papaparse';

export type CsvRow = Record<string, string>;

export const EMPTY_CSV_MESSAGE = 'CSV file is empty or has no data rows';

/**
 * Browsers do not agree on the MIME type of a CSV file. Windows reports `application/vnd.ms-excel` when Excel is
 * installed, and some systems report nothing, so the extension decides first. That Excel type alone is not enough,
 * because it is also the type of a real .xls workbook.
 */
export function isCsvFile(file: File): boolean {
    return /\.csv$/i.test(file.name) || /csv|comma-separated-values/i.test(file.type);
}

/** Read a CSV file with a header row. Throws when it has no data rows. */
export async function readCsvRows(file: File): Promise<CsvRow[]> {
    const { data } = Papa.parse<CsvRow>(await file.text(), { header: true, skipEmptyLines: true });
    if (data.length === 0) throw new Error(EMPTY_CSV_MESSAGE);

    return data;
}

export function downloadCsv(fileName: string, content: string): void {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
}

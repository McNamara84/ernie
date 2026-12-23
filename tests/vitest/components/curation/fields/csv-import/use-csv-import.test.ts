import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { isCsvFile } from '@/components/curation/fields/csv-import/csv-file';
import { type CsvImportResult, type CsvParseContext, useCsvImport } from '@/components/curation/fields/csv-import/use-csv-import';

const csvFile = (name: string) => new File(['content'], name, { type: 'text/csv' });

/** Parser whose runs are finished by the test. */
function controlledParser() {
    const runs: { context: CsvParseContext; resolve: (result: CsvImportResult<string>) => void; reject: (error: unknown) => void }[] = [];
    const parse = (_file: File, context: CsvParseContext) =>
        new Promise<CsvImportResult<string>>((resolve, reject) => runs.push({ context, resolve, reject }));

    return { runs, parse };
}

describe('useCsvImport', () => {
    it('reports the progress and the result of the selected file', async () => {
        const { runs, parse } = controlledParser();
        const { result } = renderHook(() => useCsvImport(parse));

        act(() => void result.current.selectFile(csvFile('a.csv')));
        expect(result.current).toMatchObject({ progress: 0, result: null, errors: [] });
        act(() => runs[0].context.onProgress(40));
        expect(result.current.progress).toBe(40);

        const errors = [{ row: 2, field: 'name', message: 'Missing' }];
        await act(async () => runs[0].resolve({ data: ['x'], errors }));
        expect(result.current).toMatchObject({ progress: null, result: { data: ['x'] }, errors });
    });

    it('ignores the outcome of a replaced file', async () => {
        const { runs, parse } = controlledParser();
        const { result } = renderHook(() => useCsvImport(parse));

        act(() => void result.current.selectFile(csvFile('first.csv')));
        act(() => void result.current.selectFile(csvFile('second.csv')));
        expect(runs[0].context.signal.aborted).toBe(true);
        await act(async () => runs[1].resolve({ data: ['second'], errors: [] }));
        await act(async () => runs[0].resolve({ data: ['first'], errors: [] }));

        expect(result.current.file?.name).toBe('second.csv');
        expect(result.current.result?.data).toEqual(['second']);
    });

    it.each([
        ['the message of an error', new Error('Broken file'), 'Broken file'],
        ['a general message for any other reason', 'unknown', 'Failed to parse CSV file'],
    ])('reports a rejected file with %s', async (_case, reason, message) => {
        const { runs, parse } = controlledParser();
        const { result } = renderHook(() => useCsvImport(parse));

        act(() => void result.current.selectFile(csvFile('a.csv')));
        act(() => runs[0].reject(reason));

        await waitFor(() => expect(result.current.errors).toEqual([{ row: 0, field: 'file', message }]));
        expect(result.current.progress).toBeNull();
    });

    it('drops the previous result when the next file is not a CSV file', async () => {
        const { runs, parse } = controlledParser();
        const { result } = renderHook(() => useCsvImport(parse));
        act(() => void result.current.selectFile(csvFile('a.csv')));
        await act(async () => runs[0].resolve({ data: ['x'], errors: [] }));

        act(() => void result.current.selectFile(new File(['x'], 'notes.txt', { type: 'text/plain' })));

        expect(runs).toHaveLength(1);
        expect(result.current).toMatchObject({ file: null, result: null, fileError: expect.stringContaining('Export notes.txt as CSV') });
    });

    it('stops parsing when the importer closes', () => {
        const { runs, parse } = controlledParser();
        const { result, unmount } = renderHook(() => useCsvImport(parse));
        act(() => void result.current.selectFile(csvFile('a.csv')));
        unmount();

        expect(runs[0].context.signal.aborted).toBe(true);
    });
});

describe('isCsvFile', () => {
    it.each([
        ['data.csv', 'text/csv', true],
        ['DATA.CSV', 'application/vnd.ms-excel', true],
        ['data.csv', '', true],
        ['export', 'text/x-comma-separated-values', true],
        ['data.xls', 'application/vnd.ms-excel', false],
        ['data.txt', 'text/plain', false],
    ])('%s with type "%s" → %s', (name, type, expected) => {
        expect(isCsvFile(new File([''], name, { type }))).toBe(expected);
    });
});

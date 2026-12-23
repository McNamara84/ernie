import { useEffect, useRef, useState } from 'react';

import { isCsvFile } from './csv-file';

export interface CsvImportError {
    /** Line in the CSV file. 0 stands for the whole file. */
    row: number;
    field: string;
    message: string;
}

export interface CsvImportResult<T> {
    data: T[];
    errors: CsvImportError[];
}

export interface CsvParseContext {
    /** Aborted when another file is selected, the file is cleared or the importer closes. */
    signal: AbortSignal;
    onProgress: (percent: number) => void;
}

interface CsvImportState<R> {
    file: File | null;
    /** The selected file is not a CSV file and was not read. */
    fileError: string | null;
    /** null while no file is being read. */
    progress: number | null;
    result: R | null;
    parseError: string | null;
}

const EMPTY_STATE = { file: null, fileError: null, progress: null, result: null, parseError: null };

/** File selection and parsing state of a CSV importer. `parse` throws to reject the file as a whole. */
export function useCsvImport<R extends CsvImportResult<unknown>>(parse: (file: File, context: CsvParseContext) => Promise<R>) {
    const [state, setState] = useState<CsvImportState<R>>(EMPTY_STATE);
    const controllerRef = useRef<AbortController | null>(null);

    useEffect(() => () => controllerRef.current?.abort(), []);

    const clear = () => {
        controllerRef.current?.abort();
        setState(EMPTY_STATE);
    };

    const selectFile = async (file: File) => {
        controllerRef.current?.abort();

        if (!isCsvFile(file)) {
            setState({ ...EMPTY_STATE, fileError: `Export ${file.name} as CSV UTF-8 (.csv) and upload the resulting file.` });
            return;
        }

        const controller = new AbortController();
        controllerRef.current = controller;
        const update = (changes: Partial<CsvImportState<R>>) => {
            if (!controller.signal.aborted) setState((current) => ({ ...current, ...changes }));
        };

        setState({ ...EMPTY_STATE, file, progress: 0 });
        try {
            const result = await parse(file, { signal: controller.signal, onProgress: (progress) => update({ progress }) });
            update({ result, progress: null });
        } catch (error) {
            update({ parseError: error instanceof Error && error.message ? error.message : 'Failed to parse CSV file', progress: null });
        }
    };

    const errors: CsvImportError[] = state.parseError ? [{ row: 0, field: 'file', message: state.parseError }] : (state.result?.errors ?? []);

    return { file: state.file, fileError: state.fileError, progress: state.progress, result: state.result, errors, selectFile, clear };
}

export type CsvImport = Omit<ReturnType<typeof useCsvImport>, 'result'>;

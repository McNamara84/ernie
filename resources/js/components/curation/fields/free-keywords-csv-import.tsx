import { formatNumber } from '@/lib/format';

import { type CsvRow, readCsvRows } from './csv-import/csv-file';
import { CsvImportActions, CsvImportPanel, CsvImportPreviewList, CsvImportSuccess } from './csv-import/csv-import-panel';
import { type CsvImportError, type CsvImportResult, useCsvImport } from './csv-import/use-csv-import';

const MAX_KEYWORD_LENGTH = 255;
const MAX_KEYWORDS_COUNT = 1000;
const PREVIEW_COUNT = 10;

const EXAMPLE_CSV = `Keyword
climate change
temperature
precipitation
seismology
geophysics
remote sensing
hydrology
geochemistry
paleomagnetism
crustal deformation`;

interface FreeKeywordsCsvImportProps {
    onImport: (keywords: string[]) => void;
    onClose: () => void;
    existingKeywords: string[];
}

interface KeywordCsvResult extends CsvImportResult<string> {
    /** Repeated keywords within the file. */
    duplicates: number;
    /** Keywords that the resource already has. */
    existing: number;
}

const normalizeKeyword = (keyword: string) => keyword.trim().toLowerCase();

/** Reads the "Keyword" column, or the first column when no header contains that word. */
function readKeyword(row: CsvRow): string {
    const headers = Object.keys(row);

    return row[headers.find((header) => header.toLowerCase().includes('keyword')) ?? headers[0]]?.trim() ?? '';
}

async function parseKeywords(file: File, existingKeywords: string[]): Promise<KeywordCsvResult> {
    const rows = await readCsvRows(file);
    if (rows.length > MAX_KEYWORDS_COUNT) {
        throw new Error(`Too many keywords. Maximum is ${formatNumber(MAX_KEYWORDS_COUNT)}, found ${formatNumber(rows.length)}`);
    }

    const errors: CsvImportError[] = [];
    const keywords = new Map<string, string>();
    let duplicates = 0;

    rows.forEach((row, index) => {
        const keyword = readKeyword(row);
        const error = !keyword
            ? 'Keyword cannot be empty'
            : keyword.length > MAX_KEYWORD_LENGTH
              ? `Keyword is too long (max ${MAX_KEYWORD_LENGTH} characters)`
              : null;

        if (error) errors.push({ row: index + 2, field: 'keyword', message: error });
        else if (keywords.has(normalizeKeyword(keyword))) duplicates++;
        else keywords.set(normalizeKeyword(keyword), keyword);
    });

    const existing = new Set(existingKeywords.map(normalizeKeyword));
    const data = [...keywords].filter(([normalized]) => !existing.has(normalized)).map(([, keyword]) => keyword);

    return { data, errors, duplicates, existing: keywords.size - data.length };
}

export default function FreeKeywordsCsvImport({ onImport, onClose, existingKeywords }: FreeKeywordsCsvImportProps) {
    const csv = useCsvImport((file) => parseKeywords(file, existingKeywords));
    const { data: keywords = [], duplicates = 0, existing = 0 } = csv.result ?? {};
    const canImport = keywords.length > 0 && csv.errors.length === 0;

    const handleImport = () => {
        onImport(keywords);
        onClose();
    };

    return (
        <CsvImportPanel
            csv={csv}
            inputId="csv-upload-free-keywords"
            description="Import multiple free keywords from a CSV file"
            example={{ fileName: 'free-keywords-example.csv', content: EXAMPLE_CSV }}
            requirements='Required: One keyword per row with "Keyword" header'
            onClose={onClose}
        >
            {canImport && (
                <CsvImportSuccess
                    message={
                        `Successfully parsed ${formatNumber(keywords.length)} keyword${keywords.length > 1 ? 's' : ''}` +
                        (duplicates > 0 ? ` (${duplicates} duplicate${duplicates > 1 ? 's' : ''} removed)` : '') +
                        (existing > 0 ? `, ${existing} already exist${existing > 1 ? '' : 's'}` : '') +
                        '. Ready to import!'
                    }
                >
                    <CsvImportPreviewList items={keywords} limit={PREVIEW_COUNT} />
                </CsvImportSuccess>
            )}
            <CsvImportActions count={keywords.length} noun="Keyword" disabled={!canImport} onImport={handleImport} onClose={onClose} />
        </CsvImportPanel>
    );
}

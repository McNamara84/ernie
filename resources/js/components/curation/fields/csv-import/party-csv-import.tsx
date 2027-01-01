import { formatNumber } from '@/lib/format';

import { type CsvRow, readCsvRows } from './csv-file';
import { CsvImportActions, CsvImportPanel, CsvImportPreviewList, CsvImportSuccess } from './csv-import-panel';
import { type CsvImportError, type CsvImportResult, useCsvImport } from './use-csv-import';

const PREVIEW_COUNT = 5;

export interface ParsedParty {
    type: 'person' | 'institution';
    firstName?: string;
    lastName?: string;
    orcid?: string;
    email?: string;
    institutionName?: string;
    affiliations: string[];
}

/** Trimmed value of the first column whose lowercase header matches, or an empty string. */
export function readCell(row: CsvRow, matches: (header: string) => boolean): string {
    const header = Object.keys(row).find((key) => matches(key.toLowerCase()));

    return header === undefined ? '' : row[header].trim();
}

function readParty(row: CsvRow): ParsedParty {
    const affiliations = readCell(row, (header) => header.includes('affiliation'))
        .split(',')
        .map((affiliation) => affiliation.trim())
        .filter(Boolean);

    if (readCell(row, (header) => header.includes('typ')).toLowerCase() === 'institution') {
        return {
            type: 'institution',
            institutionName: readCell(row, (header) => ['institution name', 'institution', 'institutionname'].includes(header)),
            affiliations,
        };
    }

    return {
        type: 'person',
        firstName: readCell(row, (header) => /first|vorname|given/.test(header)),
        lastName: readCell(row, (header) => /last|nachname|family/.test(header)),
        orcid: readCell(row, (header) => header.includes('orcid')),
        email: readCell(row, (header) => header.includes('mail')),
        affiliations,
    };
}

function validateParty(party: ParsedParty, orcid: string, row: number): CsvImportError[] {
    const errors: CsvImportError[] = [];
    if (party.type === 'person' && !party.firstName && !party.lastName) {
        errors.push({ row, field: 'name', message: 'First name or last name required for person type' });
    }
    if (party.type === 'institution' && !party.institutionName) {
        errors.push({ row, field: 'institution name', message: 'Institution name required for institution type' });
    }
    if (orcid && !/^\d{4}-\d{4}-\d{4}-\d{3}[0-9X]$/.test(orcid)) {
        errors.push({ row, field: 'orcid', message: 'Invalid ORCID format (expected: 0000-0000-0000-0000)' });
    }

    return errors;
}

async function parseParties<Extra>(file: File, readExtra: (row: CsvRow, party: ParsedParty) => Extra): Promise<CsvImportResult<ParsedParty & Extra>> {
    const data: (ParsedParty & Extra)[] = [];
    const errors: CsvImportError[] = [];

    (await readCsvRows(file)).forEach((row, index) => {
        const party = readParty(row);
        const rowErrors = validateParty(
            party,
            readCell(row, (header) => header.includes('orcid')),
            index + 2, // The header is line 1.
        );
        errors.push(...rowErrors);
        if (rowErrors.length === 0) data.push({ ...party, ...readExtra(row, party) });
    });

    return { data, errors };
}

interface PartyCsvImportProps<Extra> {
    /** Singular label of the imported people and institutions. */
    noun: 'Author' | 'Contributor';
    exampleCsv: string;
    /** Reads the columns that only this kind of party has. */
    readExtra: (row: CsvRow, party: ParsedParty) => Extra;
    /** Additional text after the name in the preview. */
    previewDetail?: (party: ParsedParty & Extra) => string | undefined;
    onImport: (data: (ParsedParty & Extra)[]) => void;
    onClose: () => void;
}

/** CSV importer for people and institutions. */
export function PartyCsvImport<Extra>({ noun, exampleCsv, readExtra, previewDetail, onImport, onClose }: PartyCsvImportProps<Extra>) {
    const csv = useCsvImport((file) => parseParties(file, readExtra));
    const parties = csv.result?.data ?? [];
    const plural = `${noun.toLowerCase()}s`;
    const canImport = parties.length > 0 && csv.errors.length === 0;

    const describe = (party: ParsedParty & Extra) => {
        const name =
            party.type === 'person' ? `${party.firstName} ${party.lastName}${party.orcid ? ` (${party.orcid})` : ''}` : party.institutionName;

        return [name, previewDetail?.(party), party.affiliations.join(', ')].filter(Boolean).join(' - ');
    };

    const handleImport = () => {
        onImport(parties);
        onClose();
    };

    return (
        <CsvImportPanel
            csv={csv}
            inputId={`csv-upload-${plural}`}
            description={`Import multiple ${plural} from a CSV file`}
            example={{ fileName: `${plural}-example.csv`, content: exampleCsv }}
            requirements="Required: Type, First Name/Last Name (for persons) or Institution Name (for institutions)"
            onClose={onClose}
        >
            {canImport && (
                <CsvImportSuccess
                    message={`Successfully parsed ${formatNumber(parties.length)} ${parties.length > 1 ? plural : noun.toLowerCase()}. Ready to import!`}
                >
                    <CsvImportPreviewList items={parties.map(describe)} limit={PREVIEW_COUNT} />
                </CsvImportSuccess>
            )}
            <CsvImportActions count={parties.length} noun={noun} disabled={!canImport} onImport={handleImport} onClose={onClose} />
        </CsvImportPanel>
    );
}

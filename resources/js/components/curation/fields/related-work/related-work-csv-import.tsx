import { AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { formatNumber } from '@/lib/format';
import { checkIdentifiers, supportsChecksum } from '@/lib/identifier-checksum';
import { readRelatedWorkCsv } from '@/lib/related-work-csv';
import { isSwhidCandidate, normalizeSwhid, validateSwhid } from '@/lib/swhid';
import type { IdentifierType, RelatedIdentifierFormData, RelationType } from '@/types';

import { EMPTY_CSV_MESSAGE } from '../csv-import/csv-file';
import { CsvImportActions, CsvImportPanel, CsvImportPreviewList, CsvImportSuccess } from '../csv-import/csv-import-panel';
import { type CsvImportError, type CsvImportResult, useCsvImport } from '../csv-import/use-csv-import';
import type { RelatedWorkEditorEntry, ReviewedImportRow } from './types';
import UrlLabelReview from './url-label-review';

const PREVIEW_COUNT = 5;
const MAX_LISTED_WARNINGS = 10;
const MAX_IDENTIFIER_LENGTH = 2183;
const MAX_LABEL_LENGTH = 65535;
const DOI_URL = /^https?:\/\/(?:doi\.org|dx\.doi\.org)\/(.+)/i;

const EXAMPLE_CSV =
    '\uFEFF' +
    [
        'identifier,relation_type,label',
        '10.5194/nhess-15-1463-2015,Cites,',
        'https://example.org/dataset/123,IsSupplementTo,"Müller, A.; Schmidt, B. (2025). ""Volume 1""."',
    ].join('\r\n');

const DEFAULT_IDENTIFIER_TYPES = [
    'ARK',
    'arXiv',
    'bibcode',
    'CSTR',
    'DOI',
    'EAN13',
    'EISSN',
    'Handle',
    'IGSN',
    'ISBN',
    'ISSN',
    'ISTC',
    'LISSN',
    'LSID',
    'PMID',
    'PURL',
    'RAiD',
    'RRID',
    'SWHID',
    'UPC',
    'URL',
    'URN',
    'w3id',
];

const DEFAULT_RELATION_TYPES = [
    'Cites',
    'IsCitedBy',
    'References',
    'IsReferencedBy',
    'IsSupplementTo',
    'IsSupplementedBy',
    'IsContinuedBy',
    'Continues',
    'Describes',
    'IsDescribedBy',
    'HasMetadata',
    'IsMetadataFor',
    'HasVersion',
    'IsVersionOf',
    'IsNewVersionOf',
    'IsPreviousVersionOf',
    'IsPartOf',
    'HasPart',
    'IsPublishedIn',
    'IsDocumentedBy',
    'Documents',
    'IsCompiledBy',
    'Compiles',
    'IsVariantFormOf',
    'IsOriginalFormOf',
    'IsIdenticalTo',
    'IsReviewedBy',
    'Reviews',
    'IsDerivedFrom',
    'IsSourceOf',
    'IsRequiredBy',
    'Requires',
];

interface RelatedWorkCsvImportProps {
    onImport: (data: ReviewedImportRow[]) => void;
    entries?: RelatedWorkEditorEntry[];
    resourceId?: number | null;
    onClose: () => void;
    activeRelationTypes?: string[];
    activeIdentifierTypes?: string[];
}

interface RelatedWorkCsvResult extends CsvImportResult<RelatedIdentifierFormData> {
    /** CSV line of each entry in `data`. */
    rows: number[];
}

/** A row that is imported although the server reported a wrong check digit. */
interface ChecksumWarning {
    row: number;
    identifier: string;
    message: string;
}

function detectIdentifierType(identifier: string): IdentifierType {
    if (isSwhidCandidate(identifier)) return 'SWHID';
    if (DOI_URL.test(identifier) || /^10\.\d{4,}\/\S+/.test(identifier)) return 'DOI';
    if (/^(?:hdl:(?:\/\/)?)?\d+(?:\.\w+)*\/\S+$/i.test(identifier)) return 'Handle';

    return 'URL';
}

function normalizeIdentifier(identifier: string, identifierType: string): string {
    if (identifierType === 'SWHID') return normalizeSwhid(identifier);
    if (identifierType === 'DOI') return identifier.match(DOI_URL)?.[1] ?? identifier;

    return identifier;
}

async function parseRelatedWorks(file: File, identifierTypes: string[], relationTypes: string[]): Promise<RelatedWorkCsvResult> {
    const parsed = readRelatedWorkCsv(await file.text());
    if (parsed.errors.length > 0) {
        return { data: [], rows: [], errors: parsed.errors.map((error) => ({ row: (error.row ?? 0) + 1, field: 'file', message: error.message })) };
    }

    const [headerLine, ...lines] = parsed.data;
    if (lines.length === 0) throw new Error(EMPTY_CSV_MESSAGE);

    const header = headerLine.map((name) => name.trim().toLowerCase());
    const missingColumns = ['identifier', 'relation_type'].filter((column) => !header.includes(column));
    if (missingColumns.length > 0) {
        throw new Error(`Missing required columns: ${missingColumns.join(', ')}. Optional: identifier_type (auto-detected if not provided)`);
    }

    const identifierIndex = header.indexOf('identifier');
    const relationIndex = header.indexOf('relation_type');
    const identifierTypeIndex = header.indexOf('identifier_type');
    const labelIndex = header.indexOf('label');
    const minColumns = Math.max(identifierIndex, relationIndex, identifierTypeIndex) + 1;

    const data: RelatedIdentifierFormData[] = [];
    const rows: number[] = [];
    const errors: CsvImportError[] = [];

    lines.forEach((line, index) => {
        const row = index + 2; // The header is line 1.
        const values = line.map((value) => value.trim());
        if (values.length < minColumns) {
            errors.push({ row, field: 'row', message: 'Row has insufficient columns' });
            return;
        }

        const identifier = values[identifierIndex];
        const relationType = values[relationIndex];
        const label = values[labelIndex] ?? '';
        const identifierType = values[identifierTypeIndex] || detectIdentifierType(identifier);
        const normalizedIdentifier = normalizeIdentifier(identifier, identifierType);
        const errorCount = errors.length;

        if (Array.from(identifier).length > MAX_IDENTIFIER_LENGTH) {
            errors.push({ row, field: 'identifier', message: 'Identifiers can contain up to 2,183 characters.' });
        }
        if (labelIndex >= 0 && values.length > header.length) {
            errors.push({ row, field: 'label', message: 'Unexpected columns after the quoted label.' });
        }
        if (Array.from(label).length > MAX_LABEL_LENGTH) {
            errors.push({ row, field: 'label', message: 'Citation labels can contain up to 65,535 characters.' });
        }
        if (identifierType === 'SWHID') {
            const validation = validateSwhid(identifier);
            if (!validation.valid) errors.push({ row, field: 'identifier', message: validation.errors[0].message });
        }
        if (!normalizedIdentifier) {
            errors.push({ row, field: 'identifier', message: 'Identifier is required' });
        }
        if (!identifierTypes.includes(identifierType)) {
            errors.push({
                row,
                field: 'identifier_type',
                message:
                    identifierTypeIndex >= 0
                        ? `Invalid identifier type. Must be one of: ${identifierTypes.join(', ')}`
                        : 'Could not auto-detect identifier type. Please provide identifier_type column.',
            });
        }
        if (!relationTypes.includes(relationType)) {
            errors.push({ row, field: 'relation_type', message: 'Invalid relation type. Must be one of DataCite Schema 4.7 types' });
        }

        if (errors.length === errorCount) {
            data.push({
                identifier: normalizedIdentifier,
                identifierType: identifierType as IdentifierType,
                relationType: relationType as RelationType,
                ...(label ? { citationLabel: label } : {}),
            });
            rows.push(row);
        }
    });

    return { data, rows, errors };
}

/** Checks the check digits of the parsed rows. They never block the import, so the outcome is only a list of warnings. */
function useChecksumWarnings(result: RelatedWorkCsvResult | null) {
    const [check, setCheck] = useState<{ result: RelatedWorkCsvResult; warnings: ChecksumWarning[] | null } | null>(null);

    useEffect(() => {
        const checkable = result?.data.flatMap((item, index) => (supportsChecksum(item.identifierType) ? [{ item, row: result.rows[index] }] : []));
        if (!result || !checkable?.length) return;

        const controller = new AbortController();
        const finish = (warnings: ChecksumWarning[] | null) => {
            if (!controller.signal.aborted) setCheck({ result, warnings });
        };
        checkIdentifiers(
            checkable.map(({ item }) => ({ type: item.identifierType, value: item.identifier })),
            { signal: controller.signal },
        ).then(
            (checks) =>
                finish(
                    checks.flatMap(({ status, message }, index) =>
                        status === 'invalid'
                            ? [{ row: checkable[index].row, identifier: checkable[index].item.identifier, message: message ?? '' }]
                            : [],
                    ),
                ),
            () => finish(null),
        );

        return () => controller.abort();
    }, [result]);

    // A check of a replaced file does not count for the current one.
    const current = check !== null && check.result === result ? check : null;

    return {
        isChecking: current === null && (result?.data.some((item) => supportsChecksum(item.identifierType)) ?? false),
        hasFailed: current !== null && current.warnings === null,
        warnings: current?.warnings ?? [],
    };
}

function ChecksumNotice({ result }: { result: RelatedWorkCsvResult | null }) {
    const { isChecking, hasFailed, warnings } = useChecksumWarnings(result);
    const several = warnings.length > 1;

    if (isChecking) {
        return (
            <p role="status" className="text-xs text-muted-foreground">
                Checking check digits…
            </p>
        );
    }
    if (!hasFailed && warnings.length === 0) return null;

    return (
        <Alert
            role="status"
            className="border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
            data-testid="related-work-csv-checksum-warnings"
        >
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="text-amber-900 dark:text-amber-100">
                {hasFailed ? (
                    <p>Could not verify the check digit of the imported identifiers. The rows can still be imported.</p>
                ) : (
                    <div className="space-y-2">
                        <p className="font-semibold">
                            Found {formatNumber(warnings.length)} identifier{several ? 's' : ''} with a wrong check digit. The{' '}
                            {several ? 'rows are' : 'row is'} still imported. Save Draft keeps {several ? 'them' : 'it'}, but Validate rejects{' '}
                            {several ? 'them' : 'it'}.
                        </p>
                        <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
                            {warnings.slice(0, MAX_LISTED_WARNINGS).map((warning) => (
                                <li key={warning.row} className="font-mono text-xs">
                                    Row {warning.row}, identifier {warning.identifier}: {warning.message}
                                </li>
                            ))}
                            {warnings.length > MAX_LISTED_WARNINGS && (
                                <li className="italic">... and {warnings.length - MAX_LISTED_WARNINGS} more warnings</li>
                            )}
                        </ul>
                    </div>
                )}
            </AlertDescription>
        </Alert>
    );
}

/** CSV importer for related works. URLs without a label go through the label review before the import. */
export default function RelatedWorkCsvImport({
    onImport,
    onClose,
    activeRelationTypes = DEFAULT_RELATION_TYPES,
    activeIdentifierTypes = DEFAULT_IDENTIFIER_TYPES,
    entries = [],
    resourceId,
}: RelatedWorkCsvImportProps) {
    const csv = useCsvImport((file) => parseRelatedWorks(file, activeIdentifierTypes, activeRelationTypes));
    const works = csv.result?.data ?? [];
    const canImport = works.length > 0 && csv.errors.length === 0;

    return (
        <CsvImportPanel
            csv={csv}
            inputId="csv-upload"
            description="In Excel, save the worksheet as CSV UTF-8 (.csv) before uploading it."
            example={{ fileName: 'related-works-example.csv', content: EXAMPLE_CSV }}
            requirements="Required columns: identifier, relation_type. Optional columns: identifier_type (auto-detected) and label (last). Comma and semicolon files are supported."
            onClose={onClose}
        >
            <ChecksumNotice result={csv.result} />

            {canImport && (
                <CsvImportSuccess message={`Successfully parsed ${formatNumber(works.length)} related work${works.length > 1 ? 's' : ''}.`}>
                    <CsvImportPreviewList
                        items={works.map((work) => `${work.relationType}: ${work.identifier} (${work.identifierType}) ${work.citationLabel ?? ''}`)}
                        limit={PREVIEW_COUNT}
                    />
                </CsvImportSuccess>
            )}

            {canImport ? (
                <UrlLabelReview rows={works} entries={entries} resourceId={resourceId} onImport={onImport} onClose={onClose} />
            ) : (
                <CsvImportActions count={works.length} noun="Item" disabled onClose={onClose} />
            )}
        </CsvImportPanel>
    );
}

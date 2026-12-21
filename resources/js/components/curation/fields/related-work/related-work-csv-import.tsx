import { AlertTriangle, FileUp, Info, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { checkIdentifiers, supportsChecksum } from '@/lib/identifier-checksum';
import { readRelatedWorkCsv } from '@/lib/related-work-csv';
import { isSwhidCandidate, normalizeSwhid, validateSwhid } from '@/lib/swhid';
import type { IdentifierType, RelatedIdentifierFormData, RelationType } from '@/types';

import type { RelatedWorkEditorEntry, ReviewedImportRow } from './types';
import UrlLabelReview from './url-label-review';

/**
 * Detect identifier type from identifier value
 */
function detectIdentifierType(identifier: string): IdentifierType {
    if (isSwhidCandidate(identifier)) return 'SWHID';
    // Check for DOI URL first (before generic URL pattern)
    const doiUrlMatch = identifier.match(/^https?:\/\/(?:doi\.org|dx\.doi\.org)\/(.+)/i);
    if (doiUrlMatch) {
        return 'DOI';
    }

    // Check for bare DOI pattern (e.g., 10.1234/example)
    if (identifier.match(/^10\.\d{4,}\/\S+/)) {
        return 'DOI';
    }

    // Check for URL pattern
    if (identifier.match(/^https?:\/\//i)) {
        return 'URL';
    }

    // Check for Handle pattern (e.g., 1234/5678)
    if (identifier.match(/^\d+\/\d+/)) {
        return 'Handle';
    }

    // Default to URL for safety
    return 'URL';
}

interface RelatedWorkCsvImportProps {
    onImport: (data: ReviewedImportRow[]) => void;
    entries?: RelatedWorkEditorEntry[];
    resourceId?: number | null;
    onClose: () => void;
    activeRelationTypes?: string[];
    activeIdentifierTypes?: string[];
}

interface CsvRow {
    identifier: string;
    identifier_type: string;
    relation_type: string;
}

interface ValidationError {
    row: number;
    field: string;
    value: string;
    message: string;
}

/** A row that is imported although the server reported a wrong check digit. */
interface ChecksumWarning {
    row: number;
    identifier: string;
    message: string;
}

type ChecksumCheckStatus = 'idle' | 'checking' | 'done' | 'failed';

/**
 * RelatedWorkCsvImport Component
 *
 * CSV bulk import for related works:
 * - Drag & drop or file selection
 * - Validation with detailed error reporting
 * - Preview of parsed data
 * - Example CSV template download
 */
export default function RelatedWorkCsvImport({
    onImport,
    onClose,
    activeRelationTypes,
    activeIdentifierTypes,
    entries = [],
    resourceId,
}: RelatedWorkCsvImportProps) {
    const readVersion = useRef(0);
    const [file, setFile] = useState<File | null>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [progress, setProgress] = useState(0);
    const [errors, setErrors] = useState<ValidationError[]>([]);
    const [parsedData, setParsedData] = useState<RelatedIdentifierFormData[]>([]);
    const [checksumWarnings, setChecksumWarnings] = useState<ChecksumWarning[]>([]);
    const [checksumStatus, setChecksumStatus] = useState<ChecksumCheckStatus>('idle');
    const checksumController = useRef<AbortController | null>(null);

    useEffect(() => () => checksumController.current?.abort(), []);

    const parseCSV = useCallback(
        async (csvFile?: File) => {
            if (!csvFile) return;
            const version = ++readVersion.current;
            const defaultIdentifierTypes = [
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

            const defaultRelationTypes = [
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
                'IsReferencedBy',
                'References',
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

            const validIdentifierTypes = activeIdentifierTypes ?? defaultIdentifierTypes;
            const validRelationTypes = activeRelationTypes ?? defaultRelationTypes;

            setIsProcessing(true);
            setErrors([]);
            setParsedData([]);
            setProgress(0);
            checksumController.current?.abort();
            checksumController.current = null;
            setChecksumWarnings([]);
            setChecksumStatus('idle');

            try {
                if (csvFile.type !== 'text/csv' && !/\.csv$/i.test(csvFile.name)) {
                    setFile(null);
                    throw new Error(`Export ${csvFile.name} as CSV UTF-8 (.csv) and upload the resulting file.`);
                }
                setFile(csvFile);
                const text = await csvFile.text();
                if (version !== readVersion.current) return;
                const parsed = readRelatedWorkCsv(text);
                if (parsed.errors.length > 0) {
                    setErrors(parsed.errors.map((error) => ({ row: (error.row ?? 0) + 1, field: 'file', value: '', message: error.message })));
                    return;
                }
                const lines = parsed.data;

                if (lines.length < 2) {
                    setErrors([
                        {
                            row: 0,
                            field: 'file',
                            value: '',
                            message: 'CSV file is empty or has no data rows',
                        },
                    ]);
                    setIsProcessing(false);
                    return;
                }

                // Parse header
                const header = lines[0].map((h) => h.trim().toLowerCase());

                // Required: identifier and relation_type
                // Optional: identifier_type (will be auto-detected if missing)
                const requiredColumns = ['identifier', 'relation_type'];
                const missingColumns = requiredColumns.filter((col) => !header.includes(col));

                if (missingColumns.length > 0) {
                    setErrors([
                        {
                            row: 0,
                            field: 'header',
                            value: header.join(', '),
                            message: `Missing required columns: ${missingColumns.join(', ')}. Optional: identifier_type (auto-detected if not provided)`,
                        },
                    ]);
                    setIsProcessing(false);
                    return;
                }

                const identifierIndex = header.indexOf('identifier');
                const relationIndex = header.indexOf('relation_type');
                const identifierTypeIndex = header.indexOf('identifier_type');
                const hasIdentifierType = identifierTypeIndex >= 0;
                const labelIndex = header.indexOf('label');
                const minColumns = Math.max(identifierIndex, relationIndex, identifierTypeIndex) + 1;

                // Parse data rows
                const validationErrors: ValidationError[] = [];
                const data: RelatedIdentifierFormData[] = [];
                const dataRows: number[] = [];

                for (let i = 1; i < lines.length; i++) {
                    const values = lines[i].map((v) => v.trim());
                    const previousErrorCount = validationErrors.length;
                    if (values.length < minColumns) {
                        validationErrors.push({
                            row: i + 1,
                            field: 'row',
                            value: values.join(', '),
                            message: 'Row has insufficient columns',
                        });
                        continue;
                    }

                    const identifier = values[identifierIndex];
                    const providedType = hasIdentifierType ? values[identifierTypeIndex] : null;
                    const relationType = values[relationIndex];
                    const label = values[labelIndex] ?? '';
                    if (Array.from(identifier).length > 2183) {
                        validationErrors.push({
                            row: i + 1,
                            field: 'identifier',
                            value: '',
                            message: 'Identifiers can contain up to 2,183 characters.',
                        });
                    }
                    if (labelIndex >= 0 && values.length > header.length) {
                        validationErrors.push({ row: i + 1, field: 'label', value: '', message: 'Unexpected columns after the quoted label.' });
                    }
                    if (Array.from(label).length > 65535) {
                        validationErrors.push({
                            row: i + 1,
                            field: 'label',
                            value: '',
                            message: 'Citation labels can contain up to 65,535 characters.',
                        });
                    }

                    // Auto-detect identifier type if not provided
                    const identifierType = providedType || detectIdentifierType(identifier);

                    // Normalize DOI if it has URL prefix
                    let normalizedIdentifier = identifier;
                    if (identifierType === 'SWHID') {
                        normalizedIdentifier = normalizeSwhid(identifier);
                        const validation = validateSwhid(identifier);
                        if (!validation.valid) {
                            validationErrors.push({ row: i + 1, field: 'identifier', value: identifier, message: validation.errors[0].message });
                        }
                    }
                    if (identifierType === 'DOI') {
                        const doiUrlMatch = identifier.match(/^https?:\/\/(?:doi\.org|dx\.doi\.org)\/(.+)/i);
                        if (doiUrlMatch) {
                            normalizedIdentifier = doiUrlMatch[1];
                        }
                    }

                    const row: CsvRow = {
                        identifier: normalizedIdentifier,
                        identifier_type: identifierType,
                        relation_type: relationType,
                    };

                    // Validate identifier
                    if (!row.identifier || row.identifier.length === 0) {
                        validationErrors.push({
                            row: i + 1,
                            field: 'identifier',
                            value: row.identifier,
                            message: 'Identifier is required',
                        });
                    }

                    // Validate identifier_type (whether auto-detected or provided)
                    if (!validIdentifierTypes.includes(row.identifier_type)) {
                        validationErrors.push({
                            row: i + 1,
                            field: 'identifier_type',
                            value: row.identifier_type,
                            message: hasIdentifierType
                                ? `Invalid identifier type. Must be one of: ${validIdentifierTypes.join(', ')}`
                                : `Could not auto-detect identifier type. Please provide identifier_type column.`,
                        });
                    }

                    // Validate relation_type
                    if (!validRelationTypes.includes(row.relation_type)) {
                        validationErrors.push({
                            row: i + 1,
                            field: 'relation_type',
                            value: row.relation_type,
                            message: `Invalid relation type. Must be one of DataCite Schema 4.6 types`,
                        });
                    }

                    // If valid, add to data
                    if (validationErrors.length === previousErrorCount) {
                        data.push({
                            identifier: row.identifier,
                            identifierType: row.identifier_type as IdentifierType,
                            relationType: row.relation_type as RelationType,
                            ...(label ? { citationLabel: label } : {}),
                        });
                        dataRows.push(i + 1);
                    }

                    setProgress(Math.round((i / lines.length) * 100));
                }

                setErrors(validationErrors);
                setParsedData(data);
                setProgress(100);

                // Check digits never block the import: invalid rows are imported and listed as warnings.
                const checkable = data.flatMap((item, index) => (supportsChecksum(item.identifierType) ? [{ item, row: dataRows[index] }] : []));
                if (checkable.length > 0) {
                    const controller = new AbortController();
                    checksumController.current = controller;
                    setChecksumStatus('checking');
                    checkIdentifiers(
                        checkable.map(({ item }) => ({ type: item.identifierType, value: item.identifier })),
                        { signal: controller.signal },
                    )
                        .then((results) => {
                            if (controller.signal.aborted || version !== readVersion.current) return;
                            setChecksumWarnings(
                                results.flatMap((result, index) =>
                                    result.status === 'invalid'
                                        ? [{ row: checkable[index].row, identifier: checkable[index].item.identifier, message: result.message ?? '' }]
                                        : [],
                                ),
                            );
                            setChecksumStatus('done');
                        })
                        .catch(() => {
                            if (controller.signal.aborted || version !== readVersion.current) return;
                            setChecksumStatus('failed');
                        });
                }
            } catch (error) {
                if (version !== readVersion.current) return;
                setErrors([
                    {
                        row: 0,
                        field: 'file',
                        value: '',
                        message: error instanceof Error ? error.message : 'Failed to parse CSV file',
                    },
                ]);
            } finally {
                if (version === readVersion.current) setIsProcessing(false);
            }
        },
        [activeRelationTypes, activeIdentifierTypes],
    );

    const handleDragOver = (event: React.DragEvent) => {
        event.preventDefault();
        setIsDragging(true);
    };

    const handleDragLeave = () => {
        setIsDragging(false);
    };

    const handleDrop = (event: React.DragEvent) => {
        event.preventDefault();
        setIsDragging(false);

        void parseCSV(event.dataTransfer.files[0]);
    };

    const downloadExample = () => {
        const exampleCSV =
            '\uFEFF' +
            [
                'identifier,relation_type,label',
                '10.5194/nhess-15-1463-2015,Cites,',
                'https://example.org/dataset/123,IsSupplementTo,"Müller, A.; Schmidt, B. (2025). ""Volume 1""."',
            ].join('\r\n');

        const blob = new Blob([exampleCSV], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'related-works-example.csv';
        a.click();
        URL.revokeObjectURL(url);
    };

    return (
        <div className="space-y-4">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div className="space-y-1">
                    <Label className="text-base font-semibold">CSV Bulk Import</Label>
                    <p className="text-sm text-muted-foreground">In Excel, save the worksheet as CSV UTF-8 (.csv) before uploading it.</p>
                </div>
                <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close CSV import">
                    <X className="h-4 w-4" />
                </Button>
            </div>

            {/* Example Download */}
            <Alert>
                <Info className="h-4 w-4" />
                <AlertDescription className="flex items-center justify-between">
                    <span className="text-sm">Need a template? Download our example CSV file</span>
                    <Button type="button" variant="outline" size="sm" onClick={downloadExample}>
                        <FileUp className="mr-2 h-3 w-3" />
                        Download Example
                    </Button>
                </AlertDescription>
            </Alert>

            {/* File Upload Area */}
            <div
                className={`relative rounded-lg border-2 border-dashed p-8 text-center transition-colors ${isDragging ? 'border-primary bg-primary/5' : 'border-muted-foreground/25'} ${file ? 'bg-muted/50' : ''} `}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
            >
                <input
                    type="file"
                    id="csv-upload"
                    accept=".csv,text/csv"
                    onChange={(event) => {
                        void parseCSV(event.currentTarget.files?.[0]);
                        event.currentTarget.value = '';
                    }}
                    className="sr-only"
                />

                {!file ? (
                    <label htmlFor="csv-upload" className="flex cursor-pointer flex-col items-center gap-2">
                        <Upload className="h-10 w-10 text-muted-foreground" />
                        <div className="space-y-1">
                            <p className="text-sm font-medium">Drop your CSV file here or click to browse</p>
                            <p className="text-xs text-muted-foreground">
                                Required columns: identifier, relation_type. Optional columns: identifier_type (auto-detected) and label (last). Comma
                                and semicolon files are supported.
                            </p>
                        </div>
                    </label>
                ) : (
                    <div className="space-y-2">
                        <div className="flex items-center justify-center gap-2">
                            <FileUp className="h-5 w-5 text-green-600" />
                            <span className="font-medium">{file.name}</span>
                            <span className="text-sm text-muted-foreground">({(file.size / 1024).toFixed(2)} KB)</span>
                        </div>
                        {isProcessing && (
                            <div className="space-y-2">
                                <Progress value={progress} className="h-2" />
                                <p className="text-xs text-muted-foreground">Processing... {progress}%</p>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Validation Errors */}
            {errors.length > 0 && (
                <Alert variant="destructive">
                    <Info className="h-4 w-4" />
                    <AlertDescription>
                        <div className="space-y-2">
                            <p className="font-semibold">
                                Found {errors.length} validation error{errors.length > 1 ? 's' : ''}:
                            </p>
                            <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
                                {errors.slice(0, 10).map((error, index) => (
                                    <li key={index} className="font-mono text-xs">
                                        {error.row > 0 && `Row ${error.row}, ${error.field}: `}
                                        {error.message}
                                    </li>
                                ))}
                                {errors.length > 10 && <li className="text-muted-foreground italic">... and {errors.length - 10} more errors</li>}
                            </ul>
                        </div>
                    </AlertDescription>
                </Alert>
            )}

            {/* Check digit warnings (rows are still imported) */}
            {checksumStatus === 'checking' && (
                <p role="status" className="text-xs text-muted-foreground">
                    Checking check digits…
                </p>
            )}
            {(checksumWarnings.length > 0 || checksumStatus === 'failed') && (
                <Alert
                    role="status"
                    className="border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
                    data-testid="related-work-csv-checksum-warnings"
                >
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <AlertDescription className="text-amber-900 dark:text-amber-100">
                        {checksumStatus === 'failed' ? (
                            <p>Could not verify the check digit of the imported identifiers. The rows can still be imported.</p>
                        ) : (
                            <div className="space-y-2">
                                <p className="font-semibold">
                                    Found {checksumWarnings.length} identifier{checksumWarnings.length > 1 ? 's' : ''} with a wrong check digit. The{' '}
                                    {checksumWarnings.length > 1 ? 'rows are' : 'row is'} still imported. Save Draft keeps{' '}
                                    {checksumWarnings.length > 1 ? 'them' : 'it'}, but Validate rejects {checksumWarnings.length > 1 ? 'them' : 'it'}.
                                </p>
                                <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
                                    {checksumWarnings.slice(0, 10).map((warning) => (
                                        <li key={warning.row} className="font-mono text-xs">
                                            Row {warning.row}, identifier {warning.identifier}: {warning.message}
                                        </li>
                                    ))}
                                    {checksumWarnings.length > 10 && <li className="italic">... and {checksumWarnings.length - 10} more warnings</li>}
                                </ul>
                            </div>
                        )}
                    </AlertDescription>
                </Alert>
            )}

            {/* Success Preview */}
            {parsedData.length > 0 && errors.length === 0 && (
                <Alert className="border-green-500 bg-green-50">
                    <Info className="h-4 w-4 text-green-600" />
                    <AlertDescription>
                        <p className="text-sm text-green-800">
                            ✓ Successfully parsed {parsedData.length} related work{parsedData.length > 1 ? 's' : ''}.
                        </p>
                        {parsedData.length > 0 && (
                            <div className="mt-2 max-h-40 overflow-y-auto rounded border bg-white p-2">
                                <p className="mb-1 text-xs font-semibold">Preview (first 5):</p>
                                <ul className="space-y-1 text-xs">
                                    {parsedData.slice(0, 5).map((item, index) => (
                                        <li key={index} className="font-mono">
                                            {item.relationType}: {item.identifier} ({item.identifierType}) {item.citationLabel}
                                        </li>
                                    ))}
                                    {parsedData.length > 5 && <li className="text-muted-foreground italic">... and {parsedData.length - 5} more</li>}
                                </ul>
                            </div>
                        )}
                    </AlertDescription>
                </Alert>
            )}

            {/* Action Buttons */}
            {parsedData.length > 0 && errors.length === 0 && !isProcessing ? (
                <UrlLabelReview rows={parsedData} entries={entries} resourceId={resourceId} onImport={onImport} onClose={onClose} />
            ) : (
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type="button" disabled>
                        Import {parsedData.length > 0 && `${parsedData.length} ${parsedData.length === 1 ? 'Item' : 'Items'}`}
                    </Button>
                </div>
            )}
        </div>
    );
}

import { Info } from 'lucide-react';
import Papa from 'papaparse';
import { useId, useState } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatNumber } from '@/lib/format';

import { type CsvRow, EMPTY_CSV_MESSAGE } from '../csv-import/csv-file';
import { CsvImportActions, CsvImportPanel, CsvImportSuccess } from '../csv-import/csv-import-panel';
import { type CsvImportError, type CsvImportResult, type CsvParseContext, useCsvImport } from '../csv-import/use-csv-import';
import { MAX_COORDINATE_DECIMALS } from './coordinate-points';
import type { PolygonPoint } from './types';

const MAX_POINTS_COUNT = 10_000;
const PREVIEW_COUNT = 10;
const LAT_HEADERS = ['latitude', 'lat'];
const LON_HEADERS = ['longitude', 'lon', 'lng'];

const EXAMPLE_CSV = {
    polygon: `latitude,longitude
52.3810,13.0660
52.3820,13.0680
52.3815,13.0700
52.3800,13.0690
52.3805,13.0650`,
    line: `latitude,longitude
52.3810,13.0660
52.3815,13.0670
52.3820,13.0680`,
};

interface CoordinateCsvImportProps {
    onImport: (points: PolygonPoint[], mode: 'replace' | 'append') => void;
    onClose: () => void;
    existingPointCount: number;
    geoType: 'polygon' | 'line';
}

interface CoordinateColumns {
    latKey: string;
    lonKey: string;
    /** The headers were not recognized, so the order latitude, longitude is assumed. */
    assumed: boolean;
}

interface CoordinateCsvResult extends CsvImportResult<PolygonPoint> {
    duplicates: number;
    columnsAssumed: boolean;
}

function detectColumns(headers: string[]): CoordinateColumns | null {
    const latKey = headers.find((header) => LAT_HEADERS.includes(header.trim().toLowerCase()));
    const lonKey = headers.find((header) => LON_HEADERS.includes(header.trim().toLowerCase()));

    if (latKey !== undefined && lonKey !== undefined) return { latKey, lonKey, assumed: false };
    if (headers.length === 2 && latKey === undefined && lonKey === undefined) return { latKey: headers[0], lonKey: headers[1], assumed: true };

    return null;
}

function validateCoordinate(text: string, field: 'Latitude' | 'Longitude', limit: number): string | null {
    if (!text) return `${field} is empty`;

    const value = parseFloat(text);
    if (Number.isNaN(value)) return `"${text}" is not a valid number`;

    return Math.abs(value) > limit ? `${value} is out of range (must be -${limit} to +${limit})` : null;
}

function roundCoordinate(text: string): number {
    return Number(parseFloat(text).toFixed(MAX_COORDINATE_DECIMALS));
}

function withoutConsecutiveDuplicates(points: PolygonPoint[]): PolygonPoint[] {
    return points.filter((point, index) => index === 0 || point.lat !== points[index - 1].lat || point.lon !== points[index - 1].lon);
}

/** Reads the file in chunks, so an oversized file is rejected without loading all of it. */
function parseCoordinates(file: File, { signal, onProgress }: CsvParseContext): Promise<CoordinateCsvResult> {
    return new Promise((resolve, reject) => {
        const points: PolygonPoint[] = [];
        const errors: CsvImportError[] = [];
        let columns: CoordinateColumns | null = null;
        let rowCount = 0;

        Papa.parse<CsvRow>(file, {
            header: true,
            skipEmptyLines: true,
            chunkSize: 64 * 1024,
            chunk: (results, parser) => {
                const fail = (message: string) => {
                    reject(new Error(message));
                    parser.abort();
                };

                if (signal.aborted) {
                    parser.abort();
                    return;
                }

                columns ??= detectColumns(results.meta.fields ?? []);
                if (!columns) {
                    fail('Could not detect latitude/longitude columns. Use headers like "latitude,longitude" or "lat,lon"');
                    return;
                }

                for (const row of results.data) {
                    rowCount++;
                    if (rowCount > MAX_POINTS_COUNT) {
                        const maximum = formatNumber(MAX_POINTS_COUNT);
                        fail(`Too many coordinate pairs. Maximum is ${maximum}, file contains more than ${maximum} rows`);
                        return;
                    }
                    // PapaParse collects surplus columns of a row in an array.
                    if (
                        Object.values(row)
                            .flat()
                            .every((value) => !value.trim())
                    )
                        continue;

                    const lat = row[columns.latKey]?.trim() ?? '';
                    const lon = row[columns.lonKey]?.trim() ?? '';
                    const latError = validateCoordinate(lat, 'Latitude', 90);
                    const error = latError ?? validateCoordinate(lon, 'Longitude', 180);

                    if (error) errors.push({ row: rowCount + 1, field: latError ? 'latitude' : 'longitude', message: error });
                    else points.push({ lat: roundCoordinate(lat), lon: roundCoordinate(lon) });
                }

                onProgress(Math.min(Math.round((results.meta.cursor / file.size) * 100), 99));
            },
            complete: () => {
                if (rowCount === 0) {
                    reject(new Error(EMPTY_CSV_MESSAGE));
                    return;
                }

                const data = withoutConsecutiveDuplicates(points);
                resolve({ data, errors, duplicates: points.length - data.length, columnsAssumed: columns?.assumed ?? false });
            },
            error: reject,
        });
    });
}

/** CSV importer for the points of a polygon or line. Rows with errors are skipped, the valid ones can be imported. */
export default function CoordinateCsvImport({ onImport, onClose, existingPointCount, geoType }: CoordinateCsvImportProps) {
    const inputId = useId();
    const csv = useCsvImport(parseCoordinates);
    const [importMode, setImportMode] = useState<'replace' | 'append'>('replace');

    const { data: points = [], duplicates = 0, columnsAssumed = false } = csv.result ?? {};
    const minPoints = geoType === 'polygon' ? 3 : 2;
    const appends = importMode === 'append' && existingPointCount > 0;
    const totalPoints = appends ? existingPointCount + points.length : points.length;
    const meetsMinPoints = totalPoints >= minPoints;
    const existingLabel = `${formatNumber(existingPointCount)} point${existingPointCount > 1 ? 's' : ''}`;

    const handleImport = () => {
        onImport(points, importMode);
        onClose();
    };

    return (
        <CsvImportPanel
            csv={csv}
            inputId={`csv-upload-coordinates-${inputId}`}
            title="CSV Coordinate Import"
            description={`Import coordinate pairs for your ${geoType} from a CSV file`}
            example={{
                fileName: `${geoType}-coordinates-example.csv`,
                content: EXAMPLE_CSV[geoType],
                label: 'Example CSV',
                hint: (
                    <>
                        Need a template? Supports <code className="rounded bg-muted px-1 text-xs">latitude,longitude</code> or{' '}
                        <code className="rounded bg-muted px-1 text-xs">lon,lat</code> column headers
                    </>
                ),
            }}
            requirements="One coordinate pair per row with latitude and longitude columns"
            onClose={onClose}
        >
            {columnsAssumed && points.length > 0 && (
                <Alert>
                    <Info className="h-4 w-4" />
                    <AlertDescription className="text-sm">
                        No recognized column headers found. Assuming column order: <strong>latitude</strong>, <strong>longitude</strong>. For explicit
                        mapping, use headers like &quot;latitude,longitude&quot; or &quot;lat,lon&quot;.
                    </AlertDescription>
                </Alert>
            )}

            {points.length > 0 && (
                <CsvImportSuccess
                    message={
                        `Successfully parsed ${formatNumber(points.length)} coordinate pair${points.length > 1 ? 's' : ''}` +
                        (duplicates > 0 ? ` (${formatNumber(duplicates)} consecutive duplicate${duplicates > 1 ? 's' : ''} removed)` : '') +
                        '. Ready to import!'
                    }
                >
                    {!meetsMinPoints && (
                        <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">
                            ⚠️ A valid {geoType} requires at least {minPoints} points.{' '}
                            {appends ? `Total after append: ${formatNumber(totalPoints)}.` : `Only ${formatNumber(points.length)} parsed.`}
                        </p>
                    )}
                    <div className="mt-2 max-h-48 overflow-y-auto rounded border bg-white p-2 dark:bg-transparent">
                        <p className="mb-1 text-xs font-semibold">Preview (first {Math.min(PREVIEW_COUNT, points.length)}):</p>
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="h-8 w-10 px-2 text-xs">#</TableHead>
                                    <TableHead className="h-8 px-2 text-xs">Latitude</TableHead>
                                    <TableHead className="h-8 px-2 text-xs">Longitude</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {points.slice(0, PREVIEW_COUNT).map((point, index) => (
                                    <TableRow key={index}>
                                        <TableCell className="px-2 py-1 font-mono text-xs">{index + 1}</TableCell>
                                        <TableCell className="px-2 py-1 font-mono text-xs">{point.lat}</TableCell>
                                        <TableCell className="px-2 py-1 font-mono text-xs">{point.lon}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                        {points.length > PREVIEW_COUNT && (
                            <p className="mt-1 text-xs text-muted-foreground italic">... and {formatNumber(points.length - PREVIEW_COUNT)} more</p>
                        )}
                    </div>
                </CsvImportSuccess>
            )}

            {existingPointCount > 0 && points.length > 0 && (
                <div className="space-y-3 rounded-lg border p-4">
                    <Label className="text-sm font-medium">Import Mode</Label>
                    <RadioGroup value={importMode} onValueChange={(value) => setImportMode(value as 'replace' | 'append')}>
                        <div className="flex items-center space-x-2">
                            <RadioGroupItem value="replace" id="mode-replace" />
                            <Label htmlFor="mode-replace" className="cursor-pointer text-sm font-normal">
                                Replace existing {existingLabel} with imported data
                            </Label>
                        </div>
                        <div className="flex items-center space-x-2">
                            <RadioGroupItem value="append" id="mode-append" />
                            <Label htmlFor="mode-append" className="cursor-pointer text-sm font-normal">
                                Append imported data to existing {existingLabel}
                            </Label>
                        </div>
                    </RadioGroup>
                </div>
            )}

            <CsvImportActions
                count={points.length}
                noun="Point"
                disabled={points.length === 0 || !meetsMinPoints}
                onImport={handleImport}
                onClose={onClose}
            />
        </CsvImportPanel>
    );
}

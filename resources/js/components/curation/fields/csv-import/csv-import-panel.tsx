import { Download, FileUp, Info, Upload, X } from 'lucide-react';
import { type DragEvent, type ReactNode, useState } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

import { downloadCsv } from './csv-file';
import type { CsvImport } from './use-csv-import';

const MAX_LISTED_ERRORS = 10;

interface CsvImportPanelProps {
    csv: CsvImport;
    inputId: string;
    title?: string;
    description: string;
    example: { fileName: string; content: string; hint?: ReactNode; label?: string };
    /** Expected columns, shown below the upload prompt. */
    requirements: string;
    onClose: () => void;
    /** Preview, warnings and actions. */
    children: ReactNode;
}

/** Upload area, example download and validation errors shared by all CSV importers of the Data Editor. */
export function CsvImportPanel({
    csv,
    inputId,
    title = 'CSV Bulk Import',
    description,
    example,
    requirements,
    onClose,
    children,
}: CsvImportPanelProps) {
    const [isDragging, setIsDragging] = useState(false);
    const { file, fileError, progress, errors } = csv;

    const selectFirst = (files: FileList | null) => {
        if (files?.[0]) void csv.selectFile(files[0]);
    };

    const handleDragOver = (event: DragEvent) => {
        event.preventDefault();
        setIsDragging(true);
    };

    const handleDragLeave = (event: DragEvent) => {
        // Moving over a child element also fires dragleave.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false);
    };

    const handleDrop = (event: DragEvent) => {
        event.preventDefault();
        setIsDragging(false);
        selectFirst(event.dataTransfer.files);
    };

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between">
                <div className="space-y-1">
                    <Label className="text-base font-semibold">{title}</Label>
                    <p className="text-sm text-muted-foreground">{description}</p>
                </div>
                <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close CSV import">
                    <X className="h-4 w-4" />
                </Button>
            </div>

            {fileError && (
                <Alert variant="destructive">
                    <AlertDescription>{fileError}</AlertDescription>
                </Alert>
            )}

            <Alert>
                <Info className="h-4 w-4" />
                <AlertDescription className="flex items-center justify-between">
                    <span className="text-sm">{example.hint ?? 'Need a template? Download our example CSV file'}</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => downloadCsv(example.fileName, example.content)}>
                        <Download className="mr-2 h-3 w-3" />
                        {example.label ?? 'Download Example'}
                    </Button>
                </AlertDescription>
            </Alert>

            <div
                className={cn(
                    'relative rounded-lg border-2 border-dashed p-8 text-center transition-colors',
                    isDragging ? 'border-primary bg-primary/5' : 'border-muted-foreground/25',
                    file && 'bg-muted/50',
                )}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
            >
                <input
                    type="file"
                    id={inputId}
                    accept=".csv,text/csv"
                    onChange={(event) => {
                        selectFirst(event.currentTarget.files);
                        // Allows selecting the same file again after correcting it.
                        event.currentTarget.value = '';
                    }}
                    className="sr-only"
                />

                {!file ? (
                    <label htmlFor={inputId} className="flex cursor-pointer flex-col items-center gap-2">
                        <Upload className="h-10 w-10 text-muted-foreground" />
                        <div className="space-y-1">
                            <p className="text-sm font-medium">Drop your CSV file here or click to browse</p>
                            <p className="text-xs text-muted-foreground">{requirements}</p>
                        </div>
                    </label>
                ) : (
                    <div className="space-y-2">
                        <div className="flex items-center justify-center gap-2">
                            <FileUp className="h-5 w-5 text-green-600" />
                            <span className="font-medium">{file.name}</span>
                            <span className="text-sm text-muted-foreground">({(file.size / 1024).toFixed(2)} KB)</span>
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={csv.clear}
                                aria-label="Clear selected file"
                            >
                                <X className="h-3 w-3" />
                            </Button>
                        </div>
                        {progress !== null && (
                            <div className="space-y-2">
                                <Progress value={progress} className="h-2" />
                                <p className="text-xs text-muted-foreground">Processing... {progress}%</p>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {errors.length > 0 && (
                <Alert variant="destructive">
                    <Info className="h-4 w-4" />
                    <AlertDescription>
                        <div className="space-y-2">
                            <p className="font-semibold">
                                Found {formatNumber(errors.length)} validation error{errors.length > 1 ? 's' : ''}:
                            </p>
                            <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
                                {errors.slice(0, MAX_LISTED_ERRORS).map((error, index) => (
                                    <li key={index} className="font-mono text-xs">
                                        {error.row > 0 && `Row ${error.row}, ${error.field}: `}
                                        {error.message}
                                    </li>
                                ))}
                                {errors.length > MAX_LISTED_ERRORS && (
                                    <li className="text-muted-foreground italic">... and {errors.length - MAX_LISTED_ERRORS} more errors</li>
                                )}
                            </ul>
                        </div>
                    </AlertDescription>
                </Alert>
            )}

            {children}
        </div>
    );
}

/** Success message of an importer, with the preview as children. */
export function CsvImportSuccess({ message, children }: { message: ReactNode; children: ReactNode }) {
    return (
        <Alert className="border-green-500 bg-green-50 dark:bg-green-950/20">
            <Info className="h-4 w-4 text-green-600" />
            <AlertDescription>
                <p className="text-sm text-green-800 dark:text-green-200">✓ {message}</p>
                {children}
            </AlertDescription>
        </Alert>
    );
}

export function CsvImportPreviewList({ items, limit }: { items: ReactNode[]; limit: number }) {
    return (
        <div className="mt-2 max-h-40 overflow-y-auto rounded border bg-white p-2 dark:bg-transparent">
            <p className="mb-1 text-xs font-semibold">Preview (first {limit}):</p>
            <ul className="space-y-1 text-xs">
                {items.slice(0, limit).map((item, index) => (
                    <li key={index} className="font-mono">
                        {item}
                    </li>
                ))}
                {items.length > limit && <li className="text-muted-foreground italic">... and {items.length - limit} more</li>}
            </ul>
        </div>
    );
}

interface CsvImportActionsProps {
    count: number;
    /** Singular label of the imported things, such as "Author". */
    noun: string;
    disabled: boolean;
    onImport?: () => void;
    onClose: () => void;
}

export function CsvImportActions({ count, noun, disabled, onImport, onClose }: CsvImportActionsProps) {
    return (
        <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
                Cancel
            </Button>
            <Button type="button" onClick={onImport} disabled={disabled}>
                {count > 0 ? `Import ${formatNumber(count)} ${noun}${count > 1 ? 's' : ''}` : 'Import'}
            </Button>
        </div>
    );
}

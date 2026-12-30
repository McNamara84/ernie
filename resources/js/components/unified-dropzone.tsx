import { router } from '@inertiajs/react';
import { AlertCircle, CheckCircle2, ExternalLink, FileSpreadsheet, FileText, Upload } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';

import { IgsnCsvImportProgress } from '@/components/igsns/igsn-csv-import-progress';
import { MissingTitleNotice } from '@/components/missing-title-notice';
import { RelatedIdentifierImportNotice } from '@/components/related-identifier-import-notice';
import { ShortenedTitlesNotice } from '@/components/shortened-titles-notice';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { useIgsnCsvImport } from '@/hooks/use-igsn-csv-import';
import { feedback } from '@/lib/feedback';
import type { RelatedIdentifierReport } from '@/lib/related-identifier-import-report';

type FileType = 'xml' | 'json' | 'csv' | 'unknown';
type UploadState = 'idle' | 'uploading' | 'success' | 'error';

export type DataCiteUploadResult = {
    success: true;
    uploadKind: 'datacite';
    filename: string;
    resourceId?: string | null;
    sessionKey?: string | null;
    editorUrl: string;
    message?: string;
    relatedIdentifierReport?: RelatedIdentifierReport;
    /** Original titles that were too long to be stored completely */
    shortenedTitles?: string[];
    /** The file has no main title */
    missingMainTitle?: boolean;
};

type UnifiedDropzoneProps = {
    onXmlUpload: (files: File[]) => Promise<DataCiteUploadResult | undefined>;
    onJsonUpload: (files: File[]) => Promise<DataCiteUploadResult | undefined>;
    userId?: number;
};

function requireDataCiteEditorTarget(result: DataCiteUploadResult | undefined, filename: string): DataCiteUploadResult {
    if (!result?.editorUrl || result.editorUrl.trim() === '') {
        throw new Error(`Upload completed for ${filename}, but no editor target was returned. Please try again or contact support.`);
    }

    return result;
}

export function UnifiedDropzone({ onXmlUpload, onJsonUpload, userId }: UnifiedDropzoneProps) {
    const csv = useIgsnCsvImport(userId);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [uploadState, setUploadState] = useState<UploadState>('idle');
    const [uploadProgress, setUploadProgress] = useState(0);
    const [successResult, setSuccessResult] = useState<DataCiteUploadResult | null>(null);
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [lastUploadType, setLastUploadType] = useState<FileType>('unknown');

    const resetState = useCallback(() => {
        setUploadState('idle');
        setUploadProgress(0);
        setSuccessResult(null);
        setSelectedFile(null);
        setError(null);
        setLastUploadType('unknown');
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    }, []);

    const detectFileType = (file: File): FileType => {
        const name = file.name.toLowerCase();
        if (name.endsWith('.xml') || file.type === 'text/xml' || file.type === 'application/xml') {
            return 'xml';
        }
        if (name.endsWith('.json') || name.endsWith('.jsonld') || file.type === 'application/json' || file.type === 'application/ld+json') {
            return 'json';
        }
        if (name.endsWith('.csv') || name.endsWith('.txt') || file.type === 'text/csv') {
            return 'csv';
        }
        return 'unknown';
    };

    const uploadXml = useCallback(
        async (file: File) => {
            setUploadState('uploading');
            setUploadProgress(50);
            setSelectedFile(file);
            setLastUploadType('xml');
            setError(null);
            setSuccessResult(null);

            try {
                const result = requireDataCiteEditorTarget(await onXmlUpload([file]), file.name);
                setUploadProgress(100);
                setSuccessResult(result);
                setUploadState('success');
                // A success toast would contradict the notices about incomplete entries.
                if (!result.relatedIdentifierReport && !result.shortenedTitles && !result.missingMainTitle) {
                    feedback.uploadSucceeded(file.name, 'Draft metadata is ready to review from the upload panel.');
                }
            } catch (err) {
                setUploadState('error');
                const errorMessage = err instanceof Error ? err.message : 'Upload failed';
                setError(errorMessage);

                feedback.uploadFailed(file.name, errorMessage);
            }
        },
        [onXmlUpload],
    );

    const uploadJson = useCallback(
        async (file: File) => {
            setUploadState('uploading');
            setUploadProgress(50);
            setSelectedFile(file);
            setLastUploadType('json');
            setError(null);
            setSuccessResult(null);

            try {
                const result = requireDataCiteEditorTarget(await onJsonUpload([file]), file.name);
                setUploadProgress(100);
                setSuccessResult(result);
                setUploadState('success');
                if (!result.shortenedTitles && !result.missingMainTitle) {
                    feedback.uploadSucceeded(file.name, 'Draft metadata is ready to review from the upload panel.');
                }
            } catch (err) {
                setUploadState('error');
                const errorMessage = err instanceof Error ? err.message : 'Upload failed';
                setError(errorMessage);

                feedback.uploadFailed(file.name, errorMessage);
            }
        },
        [onJsonUpload],
    );

    const uploadCsv = csv.upload;
    const handleFile = useCallback(
        async (file: File) => {
            const type = detectFileType(file);

            if (type === 'xml') {
                await uploadXml(file);
            } else if (type === 'json') {
                await uploadJson(file);
            } else if (type === 'csv') {
                uploadCsv(file);
            } else {
                resetState();
                setSelectedFile(file);
                setUploadState('error');
                setError('Unsupported file type. Please upload an XML, JSON, or CSV file.');
            }
        },
        [uploadXml, uploadJson, uploadCsv, resetState],
    );

    const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        setIsDragging(true);
    };

    const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        const related = event.relatedTarget as Node | null;
        if (!related || !event.currentTarget.contains(related)) {
            setIsDragging(false);
        }
    };

    const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        setIsDragging(false);
        const files = Array.from(event.dataTransfer.files);
        if (files.length > 0) {
            void handleFile(files[0]);
        }
    };

    const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = event.target.files;
        if (files && files.length > 0) {
            void handleFile(files[0]);
        }
    };

    if (csv.active) {
        return <IgsnCsvImportProgress upload={csv} />;
    }

    if (uploadState === 'error') {
        return (
            <div data-testid="dropzone-error-state" className="flex w-full flex-col items-center gap-4">
                <Alert variant="destructive" data-testid="dropzone-error-alert" className="max-w-2xl text-left">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>We couldn't import this file</AlertTitle>
                    <AlertDescription>
                        {selectedFile && <span className="font-medium">{selectedFile.name}: </span>}
                        {error || 'An error occurred during upload.'}
                    </AlertDescription>
                </Alert>
                <Button onClick={resetState} variant="outline">
                    Try Again
                </Button>
            </div>
        );
    }

    // Render uploading state
    if (uploadState === 'uploading') {
        return (
            <div data-testid="dropzone-uploading-state" className="flex w-full flex-col items-center gap-4" aria-busy="true">
                <Alert className="max-w-2xl text-left">
                    <Spinner size="sm" />
                    <AlertTitle>Import in progress</AlertTitle>
                    <AlertDescription>
                        Uploading {lastUploadType === 'json' ? 'JSON' : 'XML'} metadata now. The result will appear here when the import is ready.
                    </AlertDescription>
                </Alert>
                <div className="w-full max-w-md space-y-2">
                    <Progress value={uploadProgress} className="w-full" />
                    {selectedFile && <p className="text-sm text-muted-foreground">{selectedFile.name}</p>}
                </div>
            </div>
        );
    }

    // Render success state
    if (uploadState === 'success' && successResult) {
        return (
            <div data-testid="dropzone-success-state" className="flex w-full flex-col items-center gap-4">
                <Alert data-testid="dropzone-success-alert" className="max-w-2xl text-left">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    <AlertTitle className="text-green-700">DataCite upload complete</AlertTitle>
                    <AlertDescription>
                        <span className="font-medium">{successResult.filename}</span> uploaded successfully.{' '}
                        {successResult.resourceId
                            ? `Draft resource #${successResult.resourceId} is ready to review.`
                            : 'The parsed metadata is ready to open in the editor.'}
                        {successResult.message && <p className="mt-2">{successResult.message}</p>}
                    </AlertDescription>
                </Alert>
                {successResult.missingMainTitle && <MissingTitleNotice />}
                {successResult.relatedIdentifierReport && <RelatedIdentifierImportNotice report={successResult.relatedIdentifierReport} />}
                {successResult.shortenedTitles && <ShortenedTitlesNotice titles={successResult.shortenedTitles} />}

                <div className="flex flex-wrap justify-center gap-2">
                    <Button type="button" onClick={() => router.visit(successResult.editorUrl)}>
                        <ExternalLink className="h-4 w-4" />
                        Open in editor
                    </Button>
                    <Button type="button" onClick={resetState} variant="outline">
                        Upload another file
                    </Button>
                </div>
            </div>
        );
    }

    // Render idle state (dropzone)
    return (
        <div
            data-testid="unified-dropzone"
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            className={`flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition-colors sm:p-10 ${
                isDragging ? 'border-primary bg-accent/60 shadow-sm' : 'border-muted-foreground/25 bg-muted/60'
            }`}
        >
            <div className="mb-3 rounded-full border bg-background/80 px-3 py-1 text-xs font-medium tracking-[0.16em] text-muted-foreground uppercase">
                Start from a file
            </div>
            <Upload className="mb-3 h-9 w-9 text-muted-foreground" />
            <p className="mb-2 text-base font-medium text-foreground">Drag &amp; drop files here</p>
            <p className="mb-4 max-w-lg text-sm leading-6 text-muted-foreground">
                Import DataCite metadata or IGSN sample files without leaving the dashboard.
            </p>
            <div className="mb-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1 rounded-full bg-background/70 px-2.5 py-1">
                    <FileText className="h-3 w-3" /> DataCite (XML/JSON/JSON-LD)
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-background/70 px-2.5 py-1">
                    <FileSpreadsheet className="h-3 w-3" /> CSV (IGSN)
                </span>
            </div>
            <input
                ref={fileInputRef}
                data-testid="unified-file-input"
                type="file"
                accept=".xml,.json,.jsonld,.csv,.txt"
                className="hidden"
                onChange={handleFileSelect}
            />
            <Button type="button" data-testid="unified-upload-button" onClick={() => fileInputRef.current?.click()}>
                Browse Files
            </Button>
        </div>
    );
}

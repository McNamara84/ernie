import { FileSpreadsheet, Upload } from 'lucide-react';
import { useRef, useState } from 'react';

import { IgsnCsvImportProgress } from '@/components/igsns/igsn-csv-import-progress';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useIgsnCsvImport } from '@/hooks/use-igsn-csv-import';

export function IgsnCsvUpload({ userId }: { userId?: number } = {}) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [isDragging, setIsDragging] = useState(false);
    const csv = useIgsnCsvImport(userId);

    function uploadFile(files: FileList | null) {
        const file = Array.from(files ?? []).find((item) => item.type === 'text/csv' || /\.(csv|txt)$/i.test(item.name));
        if (file) csv.upload(file);
    }

    return (
        <Card className="flex flex-col">
            <CardHeader className="items-center text-center">
                <CardTitle className="flex items-center gap-2">
                    <FileSpreadsheet className="h-5 w-5" />
                    IGSN CSV Upload
                </CardTitle>
                <CardDescription>Upload a pipe-delimited CSV file containing IGSN sample metadata.</CardDescription>
            </CardHeader>
            <CardContent className="flex w-full flex-col items-center gap-4">
                {csv.active ? (
                    <IgsnCsvImportProgress upload={csv} />
                ) : (
                    <div
                        data-testid="igsn-dropzone"
                        onDrop={(event) => {
                            event.preventDefault();
                            setIsDragging(false);
                            uploadFile(event.dataTransfer.files);
                        }}
                        onDragOver={(event) => {
                            event.preventDefault();
                            setIsDragging(true);
                        }}
                        onDragLeave={(event) => {
                            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false);
                        }}
                        className={`flex w-full flex-col items-center justify-center rounded-md border-2 border-dashed p-8 text-center transition-colors ${isDragging ? 'border-primary bg-accent' : 'border-muted-foreground/25 bg-muted'}`}
                    >
                        <Upload className="mb-4 h-10 w-10 text-muted-foreground" />
                        <p className="mb-4 text-sm text-muted-foreground">Drag &amp; drop a CSV file here, or click to select</p>
                        <input
                            ref={fileInputRef}
                            data-testid="igsn-file-input"
                            type="file"
                            accept=".csv,.txt"
                            className="hidden"
                            onChange={(event) => uploadFile(event.target.files)}
                        />
                        <Button type="button" data-testid="igsn-upload-button" onClick={() => fileInputRef.current?.click()}>
                            Select CSV File
                        </Button>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}

import { router } from '@inertiajs/react';
import { AlertCircle, CheckCircle2, PauseCircle } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import type { useIgsnCsvImport } from '@/hooks/use-igsn-csv-import';
import { formatDateTime, formatNumber } from '@/lib/format';
import { dashboard } from '@/routes';
import { index as igsns } from '@/routes/igsns';

type CsvImport = ReturnType<typeof useIgsnCsvImport>;
type Issue = NonNullable<NonNullable<CsvImport['run']>['errors']>[number];

function RowIssues({ issues }: { issues: Issue[] }) {
    return (
        <ul className="max-h-60 space-y-1 overflow-y-auto text-sm">
            {issues.map((issue, index) => (
                <li key={index}>
                    {!!issue.row && <strong>Row {issue.row}: </strong>}
                    {issue.identifier && <code className="mr-1 rounded bg-muted px-1">{issue.identifier}</code>}
                    {issue.message}
                </li>
            ))}
        </ul>
    );
}

export function IgsnCsvImportProgress({ upload }: { upload: CsvImport }) {
    const { run, failure, uploading, filename } = upload;

    if (failure) {
        return (
            <div data-testid="dropzone-error-state" className="flex w-full flex-col items-center gap-4">
                <Alert variant="destructive" data-testid="dropzone-error-alert" className="max-w-2xl text-left">
                    <AlertCircle className="size-4" />
                    <AlertTitle>{failure.action === 'retry-upload' ? 'Import status unknown' : 'IGSN CSV import'}</AlertTitle>
                    <AlertDescription>{failure.message}</AlertDescription>
                </Alert>
                {!!failure.issues?.length && <RowIssues issues={failure.issues} />}
                <div className="flex flex-wrap justify-center gap-2">
                    {failure.action === 'login' && (
                        <Button asChild>
                            <a href={dashboard.url()}>Log in again</a>
                        </Button>
                    )}
                    {failure.action === 'reload' && <Button onClick={() => window.location.reload()}>Reload page</Button>}
                    {failure.action === 'retry-upload' && <Button onClick={upload.retryUpload}>Retry upload</Button>}
                    {failure.action === 'retry-status' && <Button onClick={upload.retryStatus}>Check status again</Button>}
                    {failure.action !== 'login' && failure.action !== 'reload' && (
                        <Button onClick={upload.clear} variant="outline">
                            {failure.action === 'choose-file' ? 'Try Again' : 'Choose another file'}
                        </Button>
                    )}
                </div>
            </div>
        );
    }

    if (run?.status === 'completed' || run?.status === 'failed') {
        const failed = run.status === 'failed';
        const partial = run.failed > 0;
        const remaining = run.total === null ? 0 : run.total - run.processed;
        return (
            <div data-testid={failed ? 'dropzone-error-state' : 'dropzone-success-state'} className="flex w-full flex-col items-center gap-4">
                <Alert
                    data-testid={failed ? 'dropzone-error-alert' : 'dropzone-success-alert'}
                    variant={failed ? 'destructive' : 'default'}
                    className="max-w-2xl text-left"
                >
                    {failed || partial ? <AlertCircle className="size-4" /> : <CheckCircle2 className="size-4 text-green-600" />}
                    <AlertTitle>{failed ? 'IGSN import failed' : partial ? 'IGSN import completed with errors' : 'IGSN import complete'}</AlertTitle>
                    <AlertDescription>
                        <span className="font-medium">{run.filename}</span> imported {formatNumber(run.created)} IGSN resource(s).
                        {failed && run.message && <p>{run.message}</p>}
                        {partial && <p>{formatNumber(run.failed)} row(s) could not be saved.</p>}
                        {remaining > 0 && <p>{formatNumber(remaining)} row(s) were not processed.</p>}
                    </AlertDescription>
                </Alert>
                {run.errors.length > 0 && (
                    <Alert variant="destructive" className="max-w-2xl text-left">
                        <AlertCircle className="size-4" />
                        <AlertTitle>Row errors</AlertTitle>
                        <AlertDescription>
                            <RowIssues issues={run.errors} />
                        </AlertDescription>
                    </Alert>
                )}
                {run.warnings.length > 0 && (
                    <Alert data-testid="igsn-import-warnings" className="max-w-2xl text-left">
                        <AlertCircle className="size-4" />
                        <AlertTitle>Import warnings</AlertTitle>
                        <AlertDescription>
                            <RowIssues issues={run.warnings} />
                        </AlertDescription>
                    </Alert>
                )}
                {run.last_page > 1 && (
                    <nav aria-label="Import diagnostics" className="flex items-center gap-3">
                        <Button variant="outline" size="sm" disabled={run.page <= 1} onClick={() => upload.setPage(run.page - 1)}>
                            Previous
                        </Button>
                        <span className="text-sm">
                            Page {run.page} of {run.last_page}
                        </span>
                        <Button variant="outline" size="sm" disabled={run.page >= run.last_page} onClick={() => upload.setPage(run.page + 1)}>
                            Next
                        </Button>
                    </nav>
                )}
                <div className="flex flex-wrap justify-center gap-2">
                    {run.created > 0 && (
                        <Button
                            type="button"
                            onClick={() => {
                                upload.clear();
                                router.visit(igsns.url());
                            }}
                        >
                            View IGSNs
                        </Button>
                    )}
                    <Button type="button" onClick={upload.clear} variant="outline">
                        {failed ? 'Try Again' : 'Upload another file'}
                    </Button>
                </div>
            </div>
        );
    }

    const title = uploading
        ? 'Uploading IGSN CSV'
        : (
              {
                  queued: 'Waiting for an import worker',
                  validating: 'Validating CSV',
                  importing: 'Importing IGSNs',
                  paused: 'IGSN import paused',
              } as const
          )[run?.status ?? 'queued'];
    const total = run?.total ?? 0;
    const paused = run?.status === 'paused';
    return (
        <div data-testid="dropzone-uploading-state" className="flex w-full flex-col items-center gap-4">
            <Alert role="status" className="max-w-2xl text-left">
                {paused ? <PauseCircle className="size-4" /> : <Spinner size="sm" />}
                <AlertTitle>{title}</AlertTitle>
                <AlertDescription>
                    {run?.filename ?? filename}
                    {paused && run.pause_expires_at && (
                        <p>
                            Resume before <time dateTime={run.pause_expires_at}>{formatDateTime(run.pause_expires_at)}</time> (local time). After
                            that, the import expires. Saved samples remain available.
                        </p>
                    )}
                    {run && total > 0 && (
                        <p>
                            {formatNumber(run.processed)} of {formatNumber(total)} rows processed
                        </p>
                    )}
                    {run?.pace && (
                        <p>
                            {formatNumber(run.pace.rowsPerMinute)} rows/min · About {run.pace.minutesRemaining} min remaining
                        </p>
                    )}
                </AlertDescription>
            </Alert>
            {run && total > 0 && <Progress aria-label="IGSN import progress" value={(run.processed / total) * 100} className="w-full max-w-md" />}
            {run && (
                <Button type="button" variant="outline" disabled={upload.changingPause} onClick={() => void upload.setPaused(!paused)}>
                    {upload.changingPause ? (paused ? 'Resuming…' : 'Pausing after this batch…') : paused ? 'Resume import' : 'Pause import'}
                </Button>
            )}
        </div>
    );
}

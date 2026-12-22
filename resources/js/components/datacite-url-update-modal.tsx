import { useQuery, useQueryClient } from '@tanstack/react-query';
import axios, { isAxiosError } from 'axios';
import { AlertTriangle, CheckCircle2, CircleSlash2, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { LoadingButton } from '@/components/ui/loading-button';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { buildCsrfHeaders } from '@/lib/csrf-token';
import { queryKeys } from '@/lib/query-keys';

export type DataCiteUrlUpdateScope = 'resources' | 'igsns';

export interface DataCiteUrlUpdateRun {
    id: string;
    scope: DataCiteUrlUpdateScope;
    scope_label: string;
    status: 'preparing' | 'queued' | 'running' | 'paused' | 'cancel_requested' | 'cancelled' | 'completed' | 'failed';
    test_mode: boolean;
    datacite_endpoint: string;
    target_base_url: string;
    total: number;
    processed: number;
    updated: number;
    already_current: number;
    skipped: number;
    failed: number;
    pause_reason: string | null;
    last_error: string | null;
    started_at: string | null;
    paused_at: string | null;
    cancelled_at: string | null;
    completed_at: string | null;
    created_at: string | null;
    can_cancel: boolean;
    can_resume: boolean;
    can_retry_failed: boolean;
}

interface PreviewItem {
    resource_id: number;
    identifier: string;
    before_url: string | null;
    target_url: string;
    datacite_state: string | null;
    target_reachable: boolean;
    outcome: 'ready' | 'target_unreachable' | 'already_current' | 'remote_missing' | 'authentication_failed' | 'datacite_unavailable';
    message: string | null;
}

interface PreviewResponse {
    scope: DataCiteUrlUpdateScope;
    scope_label: string;
    total: number;
    sample_count: number;
    target_base_url: string;
    test_mode: boolean;
    datacite_endpoint: string;
    can_start: boolean;
    blocking_message: string | null;
    items: PreviewItem[];
}

interface RunItem {
    id: number;
    resource_id: number | null;
    identifier: string;
    status: string;
    before_url: string | null;
    target_url: string;
    error_message: string | null;
}

interface RunItemsResponse {
    items: RunItem[];
    pagination: {
        current_page: number;
        last_page: number;
        total: number;
    };
}

interface DataCiteUrlUpdateModalProps {
    scope: DataCiteUrlUpdateScope;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    initialRun?: DataCiteUrlUpdateRun | null;
}

const terminalStatuses = new Set<DataCiteUrlUpdateRun['status']>(['cancelled', 'completed', 'failed']);

const STATUS_POLL_INTERVAL_MS = 3000;

/** The run makes no progress by itself: it has ended or waits for a curator to resume it. */
const hasStopped = (run: DataCiteUrlUpdateRun): boolean => terminalStatuses.has(run.status) || run.status === 'paused';

const statusLabel: Record<DataCiteUrlUpdateRun['status'], string> = {
    preparing: 'Preparing candidates',
    queued: 'Queued',
    running: 'Updating DataCite',
    paused: 'Paused',
    cancel_requested: 'Cancellation requested',
    cancelled: 'Cancelled',
    completed: 'Completed',
    failed: 'Failed',
};

function responseError(error: unknown, fallback: string): string {
    if (!isAxiosError(error)) return fallback;

    const data = error.response?.data;
    if (typeof data?.message === 'string') return data.message;
    if (data?.errors && typeof data.errors === 'object') {
        const first = Object.values(data.errors)
            .flat()
            .find((value): value is string => typeof value === 'string');
        if (first) return first;
    }

    return error.message || fallback;
}

function outcomeBadge(item: PreviewItem) {
    if (item.outcome === 'ready') return <Badge>Ready</Badge>;
    if (item.outcome === 'already_current') return <Badge variant="secondary">Already current</Badge>;
    if (item.outcome === 'remote_missing') return <Badge variant="outline">Will be skipped</Badge>;
    return <Badge variant="destructive">Blocked</Badge>;
}

async function fetchIssues(runId: string): Promise<RunItem[]> {
    const issues: RunItem[] = [];
    let lastPage = 1;

    for (let page = 1; page <= lastPage; page += 1) {
        const { data } = await axios.get<RunItemsResponse>(`/datacite/landing-page-url-updates/${runId}/items`, { params: { issues: 1, page } });
        issues.push(...data.items);
        lastPage = data.pagination.last_page;
    }

    return issues;
}

export function DataCiteUrlUpdateModal({ scope, open, onOpenChange, initialRun }: DataCiteUrlUpdateModalProps) {
    const queryClient = useQueryClient();
    // Without a run, the dialog previews the first comparisons and offers to start one.
    const [selectedRun, setSelectedRun] = useState<DataCiteUrlUpdateRun | null>(initialRun ?? null);
    const runId = selectedRun?.id ?? null;
    const [isActing, setIsActing] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);

    useEffect(() => {
        if (open) return;

        setActionError(null);
        setSelectedRun((current) => current ?? initialRun ?? null);
    }, [initialRun, open]);

    const runQuery = useQuery({
        queryKey: queryKeys.dataciteUrlUpdate.run(runId),
        queryFn: async () => (await axios.get<{ run: DataCiteUrlUpdateRun }>(`/datacite/landing-page-url-updates/${runId}`)).data.run,
        enabled: open && runId !== null,
        // The page may have loaded a while ago, so its state is shown but counts as outdated.
        initialData: selectedRun ?? undefined,
        initialDataUpdatedAt: 0,
        refetchInterval: ({ state }) => (state.data && hasStopped(state.data) ? false : STATUS_POLL_INTERVAL_MS),
        // Do not ask again right after an action returned the new state.
        staleTime: 1000,
        gcTime: 0,
        retry: false,
    });
    const run = runQuery.data ?? null;
    const isRunLoaded = runQuery.dataUpdatedAt > 0;
    const runLoadFailed = runQuery.isError && !isRunLoaded;

    const showsIssues = run !== null && hasStopped(run);
    const issuesQuery = useQuery({
        queryKey: queryKeys.dataciteUrlUpdate.issues(runId),
        queryFn: () => fetchIssues(runId as string),
        enabled: open && showsIssues && isRunLoaded,
        staleTime: 0,
        gcTime: 0,
        retry: false,
    });
    const issues = showsIssues ? (issuesQuery.data ?? []) : [];

    // The comparisons are the basis for the confirmation, so an earlier preview is never shown while a new one loads.
    const previewQuery = useQuery({
        queryKey: queryKeys.dataciteUrlUpdate.preview(scope),
        queryFn: async () => (await axios.get<PreviewResponse>('/datacite/landing-page-url-updates/preview', { params: { scope } })).data,
        enabled: open && runId === null,
        refetchOnReconnect: false,
        staleTime: 0,
        gcTime: 0,
        retry: false,
    });
    const isLoading = previewQuery.isFetching;
    const isLoadingRun = runQuery.isFetching && !isRunLoaded && !runLoadFailed;
    const previewFailed = runId === null && previewQuery.isError && !isLoading;
    const preview = runId === null && previewQuery.isSuccess && !isLoading ? previewQuery.data : null;

    let error = actionError;
    if (!error && previewFailed) {
        error = responseError(previewQuery.error, 'The DataCite URL preview could not be loaded.');
    } else if (!error && runLoadFailed) {
        error = responseError(runQuery.error, 'The previous DataCite URL update could not be loaded.');
    } else if (!error && runQuery.isError) {
        error = responseError(runQuery.error, 'The DataCite URL update status could not be refreshed.');
    } else if (!error && showsIssues && issuesQuery.isError) {
        error = responseError(issuesQuery.error, 'The issues of the DataCite URL update could not be loaded.');
    }

    /** Show the state the server returned for an action without asking for it again. */
    const showRun = (nextRun: DataCiteUrlUpdateRun) => {
        const queryKey = queryKeys.dataciteUrlUpdate.run(nextRun.id);
        void queryClient.cancelQueries({ queryKey });
        queryClient.setQueryData(queryKey, nextRun);
        setSelectedRun(nextRun);
    };

    const prepareAnotherRun = () => {
        setActionError(null);
        setSelectedRun(null);
    };

    const start = async () => {
        if (!preview?.can_start) return;
        setIsActing(true);
        setActionError(null);

        try {
            const response = await axios.post<{ run: DataCiteUrlUpdateRun }>(
                '/datacite/landing-page-url-updates',
                { scope },
                { headers: buildCsrfHeaders() },
            );
            showRun(response.data.run);
            toast.success('DataCite landing-page URL update started.');
        } catch (requestError) {
            setActionError(responseError(requestError, 'The DataCite URL update could not be started.'));
        } finally {
            setIsActing(false);
        }
    };

    const control = async (action: 'cancel' | 'resume' | 'retry-failed') => {
        if (!run) return;
        setIsActing(true);
        setActionError(null);

        try {
            const response = await axios.post<{ run: DataCiteUrlUpdateRun }>(
                `/datacite/landing-page-url-updates/${run.id}/${action}`,
                {},
                { headers: buildCsrfHeaders() },
            );
            showRun(response.data.run);
            toast.success(action === 'cancel' ? 'Cancellation requested.' : 'DataCite URL update queued.');
        } catch (requestError) {
            setActionError(responseError(requestError, 'The requested action could not be completed.'));
        } finally {
            setIsActing(false);
        }
    };

    const progress = useMemo(() => (run && run.total > 0 ? Math.round((run.processed / run.total) * 100) : 0), [run]);
    const displayedScope = preview?.scope_label ?? run?.scope_label ?? (scope === 'resources' ? 'Resources' : 'IGSNs');

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex max-h-[90vh] max-w-5xl flex-col overflow-hidden" data-testid="datacite-url-update-modal">
                <DialogHeader>
                    <div className="flex flex-wrap items-center gap-2">
                        <DialogTitle>Update DataCite landing-page URLs — {displayedScope}</DialogTitle>
                        {(preview || run) && (
                            <Badge variant={(preview?.test_mode ?? run?.test_mode) ? 'secondary' : 'destructive'}>
                                {(preview?.test_mode ?? run?.test_mode) ? 'DataCite Test' : 'DataCite Production'}
                            </Badge>
                        )}
                    </div>
                    <DialogDescription>
                        Only published, internally hosted landing pages are eligible. External landing pages are always excluded.
                    </DialogDescription>
                </DialogHeader>

                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
                    {error && (
                        <Alert variant="destructive">
                            <XCircle />
                            <AlertTitle>Unable to continue</AlertTitle>
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    )}

                    {isLoading && (
                        <div className="flex min-h-48 items-center justify-center gap-3 text-muted-foreground">
                            <Spinner />
                            Checking the first ten identifiers at DataCite…
                        </div>
                    )}

                    {isLoadingRun && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                            <Spinner />
                            Loading the existing DataCite URL update...
                        </div>
                    )}

                    {preview && (
                        <>
                            <div className="grid gap-3 rounded-md border p-4 text-sm sm:grid-cols-2">
                                <div>
                                    <span className="font-medium">Eligible in ERNIE:</span> {preview.total}
                                </div>
                                <div>
                                    <span className="font-medium">DataCite endpoint:</span> {preview.datacite_endpoint}
                                </div>
                                <div className="break-all">
                                    <span className="font-medium">Canonical APP_URL:</span> {preview.target_base_url}
                                </div>
                            </div>

                            {!preview.can_start && (
                                <Alert variant="destructive">
                                    <ShieldAlert />
                                    <AlertTitle>Safety check failed</AlertTitle>
                                    <AlertDescription>{preview.blocking_message ?? 'The update cannot be started safely.'}</AlertDescription>
                                </Alert>
                            )}

                            {preview.total === 0 ? (
                                <Alert>
                                    <CircleSlash2 />
                                    <AlertTitle>No eligible records</AlertTitle>
                                    <AlertDescription>There are no published internal landing pages requiring this workflow.</AlertDescription>
                                </Alert>
                            ) : (
                                <div className="space-y-2">
                                    <h3 className="font-medium">First {preview.sample_count} URL comparisons</h3>
                                    <Table containerClassName="max-h-[48vh] rounded-md border">
                                        <TableHeader className="sticky top-0 bg-background">
                                            <TableRow>
                                                <TableHead>Identifier</TableHead>
                                                <TableHead>Before at DataCite</TableHead>
                                                <TableHead>After</TableHead>
                                                <TableHead>Status</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {preview.items.map((item) => (
                                                <TableRow key={item.resource_id}>
                                                    <TableCell className="font-mono text-xs">{item.identifier}</TableCell>
                                                    <TableCell className="max-w-72 text-xs break-all">{item.before_url ?? '—'}</TableCell>
                                                    <TableCell className="max-w-72 text-xs break-all">{item.target_url}</TableCell>
                                                    <TableCell>
                                                        <div className="space-y-1">
                                                            {outcomeBadge(item)}
                                                            {item.message && <p className="max-w-56 text-xs text-muted-foreground">{item.message}</p>}
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </div>
                            )}

                            <Alert>
                                <AlertTriangle />
                                <AlertTitle>Production-safe partial update</AlertTitle>
                                <AlertDescription>
                                    After confirmation, every identifier and its current URL are checked again. ERNIE sends only the URL derived from
                                    the current APP_URL; metadata and DOI state are not changed.
                                </AlertDescription>
                            </Alert>
                        </>
                    )}

                    {run && (
                        <>
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-4">
                                <div>
                                    <p className="font-medium">{statusLabel[run.status]}</p>
                                    <p className="text-xs text-muted-foreground">{run.datacite_endpoint}</p>
                                </div>
                                <Badge variant={run.status === 'paused' || run.status === 'failed' ? 'destructive' : 'outline'}>{run.status}</Badge>
                            </div>

                            <div className="space-y-2">
                                <div className="flex justify-between text-sm">
                                    <span>Progress</span>
                                    <span>
                                        {run.processed} / {run.total}
                                    </span>
                                </div>
                                <Progress value={progress} />
                            </div>

                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                                {(
                                    [
                                        ['Updated', run.updated],
                                        ['Already current', run.already_current],
                                        ['Skipped', run.skipped],
                                        ['Failed', run.failed],
                                        ['Remaining', Math.max(0, run.total - run.processed)],
                                    ] as Array<[string, number]>
                                ).map(([label, value]) => (
                                    <div key={String(label)} className="rounded-md border p-3 text-center">
                                        <p className="text-2xl font-semibold">{value}</p>
                                        <p className="text-xs text-muted-foreground">{label}</p>
                                    </div>
                                ))}
                            </div>

                            {(run.pause_reason || run.last_error) && (
                                <Alert variant="destructive">
                                    <ShieldAlert />
                                    <AlertTitle>The run needs attention</AlertTitle>
                                    <AlertDescription>{run.pause_reason ?? run.last_error}</AlertDescription>
                                </Alert>
                            )}

                            {run.status === 'completed' && run.failed === 0 && (
                                <Alert className="border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-950">
                                    <CheckCircle2 className="text-green-600" />
                                    <AlertTitle>DataCite URL update completed</AlertTitle>
                                    <AlertDescription>
                                        {run.updated} updated, {run.already_current} already current, and {run.skipped} safely skipped.
                                    </AlertDescription>
                                </Alert>
                            )}

                            {issues.length > 0 && (
                                <div className="space-y-2">
                                    <h3 className="font-medium">Issues and skipped records</h3>
                                    <div className="max-h-64 space-y-2 overflow-y-auto rounded-md border p-2">
                                        {issues.map((item) => (
                                            <div key={item.id} className="rounded border p-2 text-xs">
                                                <div className="flex flex-wrap justify-between gap-2">
                                                    <span className="font-mono">{item.identifier}</span>
                                                    <Badge variant={item.status === 'failed' ? 'destructive' : 'outline'}>{item.status}</Badge>
                                                </div>
                                                {item.error_message && <p className="mt-1 text-muted-foreground">{item.error_message}</p>}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>

                <DialogFooter className="border-t pt-4">
                    {preview && (
                        <>
                            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isActing}>
                                Cancel
                            </Button>
                            <LoadingButton
                                type="button"
                                onClick={() => void start()}
                                loading={isActing}
                                disabled={isActing || !preview.can_start || preview.total === 0}
                                data-testid="datacite-url-update-confirm"
                            >
                                Start URL update
                            </LoadingButton>
                        </>
                    )}
                    {run && (
                        <>
                            {run.can_cancel && run.status !== 'cancel_requested' && (
                                <Button type="button" variant="destructive" onClick={() => void control('cancel')} disabled={isActing}>
                                    Request cancellation
                                </Button>
                            )}
                            {run.can_resume && (
                                <Button type="button" onClick={() => void control('resume')} disabled={isActing}>
                                    <RefreshCw /> Resume
                                </Button>
                            )}
                            {run.can_retry_failed && (
                                <Button type="button" onClick={() => void control('retry-failed')} disabled={isActing}>
                                    <RefreshCw /> Retry failed
                                </Button>
                            )}
                            {terminalStatuses.has(run.status) && (
                                <Button type="button" variant="outline" onClick={prepareAnotherRun} disabled={isActing || isLoading || isLoadingRun}>
                                    Prepare another run
                                </Button>
                            )}
                            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isActing}>
                                Close
                            </Button>
                        </>
                    )}
                    {(previewFailed || runLoadFailed) && (
                        <Button type="button" variant="outline" onClick={() => void (previewFailed ? previewQuery : runQuery).refetch()}>
                            {previewFailed ? 'Retry preview' : 'Retry run status'}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

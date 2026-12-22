import { keepPreviousData, useQuery } from '@tanstack/react-query';
import axios, { isAxiosError } from 'axios';
import { AlertTriangle, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { IgsnRegistrationPreview } from '@/components/igsns/igsn-registration-preview';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { buildCsrfHeaders } from '@/lib/csrf-token';
import { queryKeys } from '@/lib/query-keys';

export interface IgsnRegistrationRun {
    id: string;
    status: 'preparing' | 'queued' | 'running' | 'paused' | 'cancel_requested' | 'cancelled' | 'completed' | 'failed';
    test_mode: boolean;
    is_simulation?: boolean;
    preview_confirmed_at?: string | null;
    datacite_endpoint: string;
    total: number;
    processed: number;
    registered: number;
    already_registered?: number;
    updated: number;
    failed: number;
    cancelled: number;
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

interface IgsnRegistrationItem {
    id: number;
    resource_id: number | null;
    identifier: string;
    status: string;
    operation: string | null;
    attempts: number;
    last_http_status: number | null;
    error_message: string | null;
    processed_at: string | null;
}

interface ItemsResponse {
    items: IgsnRegistrationItem[];
    pagination: {
        current_page: number;
        last_page: number;
        total: number;
    };
}

interface IgsnRegistrationRunModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    initialRun: IgsnRegistrationRun | null;
    onRunChange?: (run: IgsnRegistrationRun) => void;
    onTerminal?: () => void;
}

const terminalStatuses = new Set<IgsnRegistrationRun['status']>(['cancelled', 'completed', 'failed']);

const STATUS_POLL_INTERVAL_MS = 3000;

/** The run makes no progress by itself: it has ended or waits for a curator to resume it. */
const hasStopped = (run: IgsnRegistrationRun): boolean => terminalStatuses.has(run.status) || run.status === 'paused';

const statusLabels: Record<IgsnRegistrationRun['status'], string> = {
    preparing: 'Preparing registration',
    queued: 'Queued',
    running: 'Registering at DataCite',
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

    return fallback;
}

export function IgsnRegistrationRunModal({ open, onOpenChange, initialRun, onRunChange, onTerminal }: IgsnRegistrationRunModalProps) {
    // The page owns the run and may refresh it as well, so the polled state is merged into this copy.
    const [run, setRun] = useState<IgsnRegistrationRun | null>(initialRun);
    const [issuePage, setIssuePage] = useState(1);
    const [isActing, setIsActing] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const terminalNotificationRef = useRef<string | null>(null);
    const initialRunId = initialRun?.id ?? null;

    useEffect(() => {
        setRun(initialRun);
    }, [initialRun]);

    useEffect(() => {
        setIssuePage(1);
        setActionError(null);
    }, [initialRunId]);

    const acceptRun = (nextRun: IgsnRegistrationRun) => {
        setRun(nextRun);
        onRunChange?.(nextRun);

        if (!terminalStatuses.has(nextRun.status)) {
            terminalNotificationRef.current = null;
        } else if (!nextRun.is_simulation && terminalNotificationRef.current !== nextRun.id) {
            terminalNotificationRef.current = nextRun.id;
            onTerminal?.();
        }
    };

    const runQuery = useQuery({
        queryKey: queryKeys.igsnRegistration.run(initialRunId),
        queryFn: async () => (await axios.get<{ run: IgsnRegistrationRun }>(`/igsns/batch-register/${initialRunId}`)).data.run,
        enabled: open && initialRunId !== null,
        // The page may have loaded a while ago, so its state is shown but counts as outdated.
        initialData: initialRun ?? undefined,
        initialDataUpdatedAt: 0,
        refetchInterval: run && !hasStopped(run) ? STATUS_POLL_INTERVAL_MS : false,
        staleTime: 0,
        gcTime: 0,
        retry: false,
    });
    const { data: loadedRun, dataUpdatedAt } = runQuery;
    const isRunLoaded = dataUpdatedAt > 0;

    const acceptLoadedRun = useEffectEvent((nextRun: IgsnRegistrationRun) => {
        acceptRun(nextRun);
        setActionError(null);
    });
    useEffect(() => {
        if (loadedRun && dataUpdatedAt > 0) acceptLoadedRun(loadedRun);
    }, [loadedRun, dataUpdatedAt]);

    const showsIssues = run !== null && !run.is_simulation && hasStopped(run);
    const issuesQuery = useQuery({
        queryKey: queryKeys.igsnRegistration.issues(initialRunId, issuePage),
        queryFn: async () =>
            (await axios.get<ItemsResponse>(`/igsns/batch-register/${initialRunId}/items`, { params: { issues: 1, page: issuePage } })).data,
        enabled: open && showsIssues && isRunLoaded,
        placeholderData: keepPreviousData,
        staleTime: 0,
        gcTime: 0,
        retry: false,
    });
    const issues = showsIssues ? issuesQuery.data : undefined;
    const isLoading = (runQuery.isFetching && !isRunLoaded && !runQuery.isError) || issuesQuery.isFetching;

    let error = actionError;
    if (!error && runQuery.isError) {
        error = responseError(
            runQuery.error,
            isRunLoaded ? 'The registration status could not be refreshed.' : 'The registration status could not be loaded.',
        );
    } else if (!error && showsIssues && issuesQuery.isError) {
        error = responseError(issuesQuery.error, 'The registration issues could not be loaded.');
    }

    const control = async (action: 'cancel' | 'resume' | 'retry-failed') => {
        if (!run) return;

        setIsActing(true);
        setActionError(null);
        try {
            const response = await axios.post<{ run: IgsnRegistrationRun }>(
                `/igsns/batch-register/${run.id}/${action}`,
                {},
                { headers: buildCsrfHeaders() },
            );
            acceptRun(response.data.run);
            setIssuePage(1);
            toast.success(action === 'cancel' ? 'Cancellation requested.' : 'IGSN registration queued.');
        } catch (requestError) {
            setActionError(responseError(requestError, 'The requested registration action failed.'));
        } finally {
            setIsActing(false);
        }
    };

    const close = async () => {
        if (isActing) return;
        if (
            run?.is_simulation &&
            terminalStatuses.has(run.status) &&
            !run.preview_confirmed_at &&
            run.processed > run.failed + run.cancelled + (run.already_registered ?? 0)
        ) {
            setIsActing(true);
            setActionError(null);
            try {
                const { data } = await axios.post<{ run: IgsnRegistrationRun }>(
                    `/igsns/batch-register/${run.id}/confirm-preview`,
                    {},
                    { headers: buildCsrfHeaders() },
                );
                acceptRun(data.run);
                onTerminal?.();
                if (data.run.failed > run.failed) {
                    setActionError('Some samples changed after the preview. Review the results and start a new preview for those samples.');
                    return;
                }
            } catch (requestError) {
                const message = responseError(requestError, 'The simulation could not be saved. Close the dialog to try again.');
                if (isAxiosError(requestError) && requestError.response?.status === 409) {
                    toast.warning(message);
                    onTerminal?.();
                    onOpenChange(false);
                } else {
                    setActionError(message);
                }
                return;
            } finally {
                setIsActing(false);
            }
        }
        onOpenChange(false);
    };

    const progress = useMemo(() => (run && run.total > 0 ? Math.round((run.processed / run.total) * 100) : 0), [run]);

    const allAlreadyRegistered = run && run.total > 0 && run.already_registered === run.total;
    const showProgress = run && (allAlreadyRegistered || !(run.is_simulation && run.total === 1 && terminalStatuses.has(run.status)));

    return (
        <Dialog open={open} onOpenChange={(nextOpen) => (nextOpen ? onOpenChange(true) : void close())}>
            <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col overflow-hidden" data-testid="igsn-registration-run-modal">
                <DialogHeader>
                    <div className="flex flex-wrap items-center gap-2">
                        <DialogTitle>{run?.is_simulation ? 'IGSN registration preview' : 'IGSN batch registration'}</DialogTitle>
                        {run && (
                            <Badge variant={run.test_mode ? 'secondary' : 'destructive'}>
                                {run.is_simulation ? 'Local simulation' : run.test_mode ? 'DataCite Test' : 'DataCite Production'}
                            </Badge>
                        )}
                    </div>
                    <DialogDescription>
                        {run?.is_simulation
                            ? 'Close the finished preview to save the simulation results.'
                            : 'The registration continues on the DataCite queue when this dialog or browser is closed.'}
                    </DialogDescription>
                </DialogHeader>

                <div className="min-h-0 space-y-4 overflow-y-auto py-1">
                    {!run && (
                        <Alert>
                            <AlertTriangle />
                            <AlertTitle>No registration run</AlertTitle>
                            <AlertDescription>Select IGSNs and start a registration from the bulk actions toolbar.</AlertDescription>
                        </Alert>
                    )}

                    {run && (
                        <>
                            {showProgress && (
                                <>
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-4">
                                        <div>
                                            <p className="font-medium">
                                                {run.is_simulation && run.status === 'running' ? 'Preparing JSON previews' : statusLabels[run.status]}
                                            </p>
                                            <p className="text-xs text-muted-foreground">{run.datacite_endpoint}</p>
                                        </div>
                                        <Badge variant={run.status === 'paused' || run.status === 'failed' ? 'destructive' : 'outline'}>
                                            {run.status}
                                        </Badge>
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
                                                ...(run.is_simulation
                                                    ? [['Previews', run.processed - run.failed - run.cancelled - (run.already_registered ?? 0)]]
                                                    : [
                                                          ['Registered', run.registered],
                                                          ['Updated', run.updated],
                                                      ]),
                                                ...(run.already_registered ? [['Already registered', run.already_registered]] : []),
                                                ['Failed', run.failed],
                                                ['Cancelled', run.cancelled],
                                                ['Remaining', Math.max(0, run.total - run.processed)],
                                            ] as Array<[string, number]>
                                        ).map(([label, value]) => (
                                            <div key={label} className="rounded-md border p-3 text-center">
                                                <p className="text-2xl font-semibold">{value}</p>
                                                <p className="text-xs text-muted-foreground">{label}</p>
                                            </div>
                                        ))}
                                    </div>
                                </>
                            )}

                            {(run.pause_reason || run.last_error || error) && (
                                <Alert variant="destructive">
                                    <XCircle />
                                    <AlertTitle>The registration needs attention</AlertTitle>
                                    <AlertDescription>{error ?? run.pause_reason ?? run.last_error}</AlertDescription>
                                </Alert>
                            )}

                            {run.is_simulation && !allAlreadyRegistered && terminalStatuses.has(run.status) && (
                                <IgsnRegistrationPreview key={`${run.id}-${run.failed}`} runId={run.id} />
                            )}
                            {!run.is_simulation && run.status === 'completed' && run.failed === 0 && (
                                <Alert className="border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-950">
                                    <CheckCircle2 className="text-green-600" />
                                    <AlertTitle>IGSN registration completed</AlertTitle>
                                    <AlertDescription>
                                        {run.registered} registered{run.updated ? ` and ${run.updated} updated` : ''} successfully.
                                        {run.already_registered ? ` ${run.already_registered} already registered.` : ''}
                                    </AlertDescription>
                                </Alert>
                            )}

                            {issues && issues.pagination.total > 0 && (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <h3 className="font-medium">Issues ({issues.pagination.total})</h3>
                                        <span className="text-xs text-muted-foreground">
                                            Page {issues.pagination.current_page} of {issues.pagination.last_page}
                                        </span>
                                    </div>
                                    <div className="max-h-64 space-y-2 overflow-y-auto rounded-md border p-2">
                                        {issues.items.map((item) => (
                                            <div key={item.id} className="rounded border p-2 text-xs">
                                                <div className="flex flex-wrap justify-between gap-2">
                                                    <span className="font-mono">{item.identifier}</span>
                                                    <Badge variant={item.status === 'failed' ? 'destructive' : 'outline'}>{item.status}</Badge>
                                                </div>
                                                {item.error_message && <p className="mt-1 text-muted-foreground">{item.error_message}</p>}
                                            </div>
                                        ))}
                                    </div>
                                    {issues.pagination.last_page > 1 && (
                                        <div className="flex justify-end gap-2">
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                disabled={isLoading || issues.pagination.current_page <= 1}
                                                onClick={() => setIssuePage(issues.pagination.current_page - 1)}
                                            >
                                                Previous
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                disabled={isLoading || issues.pagination.current_page >= issues.pagination.last_page}
                                                onClick={() => setIssuePage(issues.pagination.current_page + 1)}
                                            >
                                                Next
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            )}

                            {isLoading && (
                                <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                                    <Spinner size="sm" /> Refreshing registration status…
                                </div>
                            )}
                        </>
                    )}
                </div>

                <DialogFooter className="border-t pt-4">
                    {run?.can_cancel && run.status !== 'cancel_requested' && (
                        <Button variant="destructive" disabled={isActing} onClick={() => void control('cancel')}>
                            Request cancellation
                        </Button>
                    )}
                    {run?.can_resume && (
                        <Button disabled={isActing} onClick={() => void control('resume')}>
                            <RefreshCw /> Resume
                        </Button>
                    )}
                    {run?.can_retry_failed && (
                        <Button disabled={isActing} onClick={() => void control('retry-failed')}>
                            <RefreshCw /> Retry failed
                        </Button>
                    )}
                    <Button variant="outline" disabled={isActing} onClick={() => void close()}>
                        {run?.is_simulation ? 'Close preview' : 'Close'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

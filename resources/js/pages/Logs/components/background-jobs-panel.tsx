import { Link } from '@inertiajs/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import axios from 'axios';
import {
    Ban,
    CheckCircle2,
    CircleSlash,
    Clock3,
    History,
    Loader2,
    type LucideIcon,
    PauseCircle,
    RefreshCw,
    RotateCcw,
    Unplug,
    XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';

import { BackgroundJobActionDialog, type JobAction } from './background-job-action-dialog';

type JobStatus = 'queued' | 'running' | 'paused' | 'cancel_requested' | 'completed' | 'failed' | 'cancelled' | 'interrupted';

export interface BackgroundJob {
    id: number;
    kind: 'queue' | 'run' | 'aggregate' | 'task';
    label: string;
    subject: string | null;
    status: JobStatus;
    attempts: number;
    max_tries: number | null;
    processed: number | null;
    total: number | null;
    failed_items: number | null;
    message: string | null;
    error: string | null;
    queued_at: string | null;
    started_at: string | null;
    finished_at: string | null;
    duration_seconds: number | null;
    initiated_by: string | null;
    url: string | null;
    /** What happens to the job, or null if the action is not available */
    cancel_effect: string | null;
    retry_effect: string | null;
    action_hint: string | null;
}

export interface BackgroundJobsResponse {
    enabled: boolean;
    retention_days: number;
    active: { total: number; jobs: BackgroundJob[] };
    waiting: Array<{ queue: string; count: number; oldest_seconds: number }>;
    finished: { data: BackgroundJob[]; current_page: number; last_page: number; total: number };
    types: Array<{ value: string; label: string }>;
}

type RequestAction = (action: JobAction, trigger: HTMLElement) => void;

interface BackgroundJobsPanelProps {
    onActiveCountChange?: (count: number) => void;
}

const ACTIVE_POLL_INTERVAL_MS = 5_000;
const IDLE_POLL_INTERVAL_MS = 30_000;
const ALL = 'all';

const statusContent: Record<JobStatus, { label: string; icon: LucideIcon; className: string }> = {
    queued: { label: 'Waiting', icon: Clock3, className: 'bg-secondary text-secondary-foreground' },
    running: { label: 'Running', icon: Loader2, className: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-100' },
    paused: { label: 'Paused', icon: PauseCircle, className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100' },
    cancel_requested: { label: 'Cancelling', icon: Ban, className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100' },
    completed: { label: 'Completed', icon: CheckCircle2, className: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100' },
    failed: { label: 'Failed', icon: XCircle, className: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-100' },
    cancelled: { label: 'Cancelled', icon: CircleSlash, className: 'bg-secondary text-secondary-foreground' },
    interrupted: { label: 'Interrupted', icon: Unplug, className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100' },
};

const finishedStatuses: JobStatus[] = ['completed', 'failed', 'cancelled', 'interrupted'];

const formatNumber = (value: number): string => value.toLocaleString('en-US');

function formatDuration(seconds: number): string {
    if (seconds < 60) return `${seconds} s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return seconds % 60 === 0 ? `${minutes} min` : `${minutes} min ${seconds % 60} s`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
    const days = Math.floor(hours / 24);

    return hours % 24 === 0 ? `${days} d` : `${days} d ${hours % 24} h`;
}

function formatTime(value: string | null): string {
    return value === null
        ? '—'
        : new Intl.DateTimeFormat(undefined, { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

/** What the numbers of a job mean, or null when it reports none. */
function progressText(job: BackgroundJob): string | null {
    if (job.kind === 'aggregate') {
        return `${formatNumber(job.processed ?? 0)} ${job.processed === 1 ? 'job' : 'jobs'} within one hour`;
    }
    const parts = [
        job.processed !== null && job.total !== null ? `${formatNumber(job.processed)} of ${formatNumber(job.total)}` : null,
        job.failed_items ? `${formatNumber(job.failed_items)} failed` : null,
    ].filter(Boolean);

    return parts.length > 0 ? parts.join(' · ') : null;
}

function attemptText(job: BackgroundJob): string | null {
    if (job.kind !== 'queue' || job.attempts < 2) return null;

    return job.max_tries === null ? `Attempt ${job.attempts}` : `Attempt ${job.attempts} of ${job.max_tries}`;
}

/** Jobs that were active in the previous list and have another status now. */
function describeChanges(previous: BackgroundJob[], next: BackgroundJobsResponse): string {
    const before = new Map(previous.map((job) => [job.id, job.status]));
    const changed = [...next.active.jobs, ...next.finished.data].filter((job) => before.has(job.id) && before.get(job.id) !== job.status);

    return changed.length > 3
        ? `${changed.length} background jobs changed their status.`
        : changed.map((job) => `${job.label}: ${statusContent[job.status].label}.`).join(' ');
}

function timeText(job: BackgroundJob): string {
    if (job.duration_seconds === null) return `Queued ${formatTime(job.queued_at)}`;

    return job.status === 'paused' ? `Started ${formatDuration(job.duration_seconds)} ago` : `Running for ${formatDuration(job.duration_seconds)}`;
}

/** Null when ERNIE added the job itself or when the user no longer exists. */
function initiator(job: BackgroundJob): string | null {
    return job.kind === 'task' ? 'Schedule' : job.initiated_by;
}

function StatusBadge({ status }: { status: JobStatus }) {
    const { label, icon: Icon, className } = statusContent[status];

    return (
        <Badge className={className}>
            <Icon aria-hidden="true" className={cn(status === 'running' && 'motion-safe:animate-spin')} />
            {label}
        </Badge>
    );
}

function JobName({ job }: { job: BackgroundJob }) {
    return (
        <p className="font-medium break-words">
            {job.url ? (
                <Link href={job.url} className="underline decoration-muted-foreground/60 underline-offset-4 hover:decoration-current">
                    {job.label}
                </Link>
            ) : (
                job.label
            )}
            {job.subject && <span className="font-normal text-muted-foreground"> · {job.subject}</span>}
        </p>
    );
}

/** The server decides which actions a job has, and explains why one is missing. */
function JobActions({ job, onAction }: { job: BackgroundJob; onAction: RequestAction }) {
    const name = job.subject ? `${job.label} (${job.subject})` : job.label;
    const actions = [
        { kind: 'cancel', label: 'Cancel', icon: Ban, effect: job.cancel_effect },
        { kind: 'retry', label: 'Retry', icon: RotateCcw, effect: job.retry_effect },
    ] as const;

    return (
        <>
            {actions.map(
                ({ kind, label, icon: Icon, effect }) =>
                    effect !== null && (
                        <Button
                            key={kind}
                            type="button"
                            variant="outline"
                            size="sm"
                            className="mt-2"
                            aria-label={`${label} ${name}`}
                            onClick={(event) => onAction({ kind, jobId: job.id, name, effect }, event.currentTarget)}
                        >
                            <Icon aria-hidden="true" />
                            {label}
                        </Button>
                    ),
            )}
            {job.action_hint && <p className="mt-1 text-xs break-words text-muted-foreground">{job.action_hint}</p>}
        </>
    );
}

function ActiveJob({ job, onAction }: { job: BackgroundJob; onAction: RequestAction }) {
    const percent = job.processed !== null && job.total ? Math.min(100, Math.round((job.processed / job.total) * 100)) : null;
    const startedBy = initiator(job);
    const details = [progressText(job), attemptText(job), timeText(job), startedBy && `Started by ${startedBy}`].filter(Boolean);

    return (
        <li className="space-y-2 rounded-md border p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 basis-48">
                    <JobName job={job} />
                </div>
                <StatusBadge status={job.status} />
            </div>
            {percent !== null && <Progress value={percent} aria-label={`${job.label} progress`} />}
            {job.message && <p className="text-sm break-words">{job.message}</p>}
            {job.error && <p className="text-sm break-words text-destructive">{job.error}</p>}
            <div>
                <p className="text-xs break-words text-muted-foreground">{details.join(' · ')}</p>
                <JobActions job={job} onAction={onAction} />
            </div>
        </li>
    );
}

function FinishedJobRow({ job, onAction }: { job: BackgroundJob; onAction: RequestAction }) {
    const details = [progressText(job), attemptText(job)].filter(Boolean).join(' · ');

    return (
        <TableRow>
            <TableCell className="align-top">
                <StatusBadge status={job.status} />
            </TableCell>
            <TableCell className="min-w-56 whitespace-normal">
                <JobName job={job} />
                {details && <p className="text-xs text-muted-foreground">{details}</p>}
                {job.error && <p className="mt-1 max-w-2xl text-sm break-words text-destructive">{job.error}</p>}
                <JobActions job={job} onAction={onAction} />
            </TableCell>
            <TableCell className="align-top tabular-nums">{formatTime(job.finished_at)}</TableCell>
            <TableCell className="align-top tabular-nums">{job.duration_seconds === null ? '—' : formatDuration(job.duration_seconds)}</TableCell>
            <TableCell className="align-top">{initiator(job) ?? 'System'}</TableCell>
        </TableRow>
    );
}

function EmptyMessage({ title, description }: { title: string; description: string }) {
    return (
        <div className="rounded-md border border-dashed px-4 py-8 text-center">
            <p className="font-medium">{title}</p>
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
    );
}

export default function BackgroundJobsPanel({ onActiveCountChange }: BackgroundJobsPanelProps) {
    const [status, setStatus] = useState(ALL);
    const [type, setType] = useState(ALL);
    const [page, setPage] = useState(1);
    const [announcement, setAnnouncement] = useState('');
    const [action, setAction] = useState<JobAction | null>(null);
    const previouslyActive = useRef<BackgroundJob[]>([]);
    const actionTrigger = useRef<HTMLElement | null>(null);
    const refreshButton = useRef<HTMLButtonElement>(null);

    const { data, isPlaceholderData, isError, refetch } = useQuery({
        queryKey: queryKeys.logs.backgroundJobs(status, type, page),
        queryFn: async ({ signal }) =>
            (
                await axios.get<BackgroundJobsResponse>('/logs/background-jobs', {
                    params: { ...(status === ALL ? {} : { status }), ...(type === ALL ? {} : { type }), page },
                    signal,
                })
            ).data,
        placeholderData: keepPreviousData,
        staleTime: 0,
        // A hidden browser tab pauses the interval and refreshes when it is shown again.
        refetchInterval: ({ state }) => (state.data?.active.total ? ACTIVE_POLL_INTERVAL_MS : IDLE_POLL_INTERVAL_MS),
        refetchOnWindowFocus: true,
    });

    useEffect(() => {
        if (!data || isPlaceholderData) return;
        onActiveCountChange?.(data.active.total);
        const changes = describeChanges(previouslyActive.current, data);
        previouslyActive.current = data.active.jobs;
        if (changes) setAnnouncement(changes);
    }, [data, isPlaceholderData, onActiveCountChange]);

    const filter = (apply: () => void) => {
        apply();
        setPage(1);
    };

    const requestAction: RequestAction = (requested, trigger) => {
        actionTrigger.current = trigger;
        setAction(requested);
    };

    /** The button that opened the dialog is gone if the job has left its list. */
    const restoreFocus = (event: Event) => {
        event.preventDefault();
        (actionTrigger.current?.isConnected ? actionTrigger.current : refreshButton.current)?.focus();
    };

    if (!data) {
        return isError ? (
            <Card className="border-destructive/50">
                <CardContent className="flex flex-col items-center gap-3 py-8 text-center">
                    <p className="text-sm text-destructive" role="alert">
                        Background jobs could not be loaded.
                    </p>
                    <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
                        <RefreshCw aria-hidden="true" className="mr-2 size-4" />
                        Try again
                    </Button>
                </CardContent>
            </Card>
        ) : (
            <div role="status" aria-label="Loading background jobs" className="space-y-4">
                <Skeleton className="h-40 w-full" />
                <Skeleton className="h-72 w-full" />
            </div>
        );
    }

    const { active, waiting, finished } = data;
    const isFiltered = status !== ALL || type !== ALL;
    const hiddenActiveJobs = active.total - active.jobs.length;

    return (
        <div className="min-w-0 space-y-4">
            <p className="sr-only" role="status" aria-live="polite">
                {announcement}
            </p>
            <BackgroundJobActionDialog action={action} onClose={() => setAction(null)} onSettled={refetch} onCloseAutoFocus={restoreFocus} />

            {!data.enabled && (
                <Alert>
                    <AlertDescription>
                        Recording is switched off in this environment. Jobs still run, but only entries recorded earlier are shown.
                    </AlertDescription>
                </Alert>
            )}
            {isError && (
                <Alert variant="destructive">
                    <AlertDescription>The list could not be updated and may be out of date. ERNIE keeps trying.</AlertDescription>
                </Alert>
            )}

            <Card className="min-w-0 overflow-hidden">
                <CardHeader className="flex flex-col gap-3 space-y-0 px-4 sm:flex-row sm:items-start sm:justify-between sm:px-6">
                    <div className="min-w-0">
                        <CardTitle>Running and waiting</CardTitle>
                        <CardDescription>Updates automatically while this page is open.</CardDescription>
                    </div>
                    <Button ref={refreshButton} type="button" variant="outline" size="sm" className="self-start" onClick={() => void refetch()}>
                        <RefreshCw aria-hidden="true" className="mr-2 size-4" />
                        Refresh
                    </Button>
                </CardHeader>
                <CardContent className="min-w-0 space-y-3 px-4 sm:px-6">
                    {active.jobs.length === 0 ? (
                        <EmptyMessage title="No background jobs are running" description="New jobs appear here as soon as ERNIE starts them." />
                    ) : (
                        <ul className="space-y-2" aria-label="Running and waiting jobs">
                            {active.jobs.map((job) => (
                                <ActiveJob key={job.id} job={job} onAction={requestAction} />
                            ))}
                        </ul>
                    )}
                    {hiddenActiveJobs > 0 && (
                        <p className="text-sm text-muted-foreground">{formatNumber(hiddenActiveJobs)} more active jobs are not listed.</p>
                    )}
                    {waiting.length > 0 && (
                        <p className="text-sm break-words text-muted-foreground">
                            Waiting steps by queue:{' '}
                            {waiting
                                .map(
                                    ({ queue, count, oldest_seconds }) =>
                                        `${queue} ${formatNumber(count)} (oldest: ${formatDuration(oldest_seconds)})`,
                                )
                                .join(' · ')}
                        </p>
                    )}
                </CardContent>
            </Card>

            <Card className="min-w-0 overflow-hidden">
                <CardHeader className="flex flex-col gap-3 space-y-0 px-4 sm:px-6 lg:flex-row lg:items-start lg:justify-between">
                    <div className="flex min-w-0 items-start gap-2">
                        <History aria-hidden="true" className="size-6 shrink-0" />
                        <div className="min-w-0">
                            <CardTitle>Recently finished</CardTitle>
                            <CardDescription>
                                {formatNumber(finished.total)} {finished.total === 1 ? 'entry' : 'entries'} · kept for {data.retention_days} days
                            </CardDescription>
                        </div>
                    </div>
                    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                        <Select value={status} onValueChange={(value) => filter(() => setStatus(value))}>
                            <SelectTrigger size="sm" className="w-full sm:w-40" aria-label="Filter by status">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={ALL}>All statuses</SelectItem>
                                {finishedStatuses.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {statusContent[value].label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Select value={type} onValueChange={(value) => filter(() => setType(value))}>
                            <SelectTrigger size="sm" className="w-full sm:w-56" aria-label="Filter by job type">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={ALL}>All job types</SelectItem>
                                {data.types.map((option) => (
                                    <SelectItem key={option.value} value={option.value}>
                                        {option.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                </CardHeader>
                <CardContent className={cn('min-w-0 px-4 sm:px-6', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
                    {finished.data.length === 0 ? (
                        isFiltered ? (
                            <EmptyMessage title="No matching jobs" description="Choose another status or job type." />
                        ) : (
                            <EmptyMessage title="No finished jobs yet" description="Jobs appear here once they have ended." />
                        )
                    ) : (
                        <div className="max-w-full min-w-0 overflow-hidden rounded-md border">
                            <Table containerClassName="max-w-full" aria-label="Recently finished jobs">
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="w-32">Status</TableHead>
                                        <TableHead>Job</TableHead>
                                        <TableHead className="w-36">Finished</TableHead>
                                        <TableHead className="w-32">Duration</TableHead>
                                        <TableHead className="w-40">Started by</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {finished.data.map((job) => (
                                        <FinishedJobRow key={job.id} job={job} onAction={requestAction} />
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    )}
                    {finished.last_page > 1 && (
                        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <p className="text-sm text-muted-foreground">
                                Page {finished.current_page} of {finished.last_page}
                            </p>
                            {/* Not disabled while loading, because that would take the keyboard focus away. */}
                            <div className="flex gap-2">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setPage(finished.current_page - 1)}
                                    disabled={finished.current_page === 1}
                                >
                                    Previous
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setPage(finished.current_page + 1)}
                                    disabled={finished.current_page === finished.last_page}
                                >
                                    Next
                                </Button>
                            </div>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}

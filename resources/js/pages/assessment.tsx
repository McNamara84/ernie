import { Head, Link, router } from '@inertiajs/react';
import { RefreshCw } from 'lucide-react';
import { useEffect, useEffectEvent, useState } from 'react';
import { toast } from 'sonner';

import { FairImprovementIndicator } from '@/components/assessment/fair-improvement-indicator';
import { JobStatusPoller } from '@/components/job-status-poller';
import { ResourceImpactFilters } from '@/components/resource-impact-filters';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { LoadingButton } from '@/components/ui/loading-button';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import AppLayout from '@/layouts/app-layout';
import { apiErrorBody, apiRequest, isApiStatus } from '@/lib/api-client';
import { formatDateTime, formatNumber } from '@/lib/format';
import { type BreadcrumbItem } from '@/types';
import {
    type AssessmentEntry,
    type AssessmentJobStatus,
    type AssessmentPageProps,
    type AssessmentScope,
    type AssessmentSummary,
} from '@/types/assessment';
import type { ResourceImpactFilterState } from '@/types/resource-impact-filters';

const breadcrumbs: BreadcrumbItem[] = [
    {
        title: 'Assessment',
        href: '/assessment',
    },
];

type ScopeState = {
    isChecking: boolean;
    isCancelling: boolean;
    progress: string;
    status?: AssessmentJobStatus['status'];
    jobId?: string;
    error?: string;
    totalResources?: number;
    processedResources?: number;
    assessedResources?: number;
    failedResources?: number;
    serviceErrorResources?: number;
    skippedResources?: number;
    pendingResources?: number;
    startedAt?: string | null;
    updatedAt?: string | null;
};

const RELOAD_KEYS = [
    'resourcesNeedingAttention',
    'igsnsNeedingAttention',
    'resourceAssessmentSummary',
    'igsnAssessmentSummary',
    'communityOptions',
    'resourceAssessmentRun',
    'igsnAssessmentRun',
] as const;

const ASSESSMENT_SERVICE_UNAVAILABLE_MESSAGE = 'The FAIR assessment service is currently unavailable. Please try again shortly.';

type AssessmentErrorPayload = {
    error?: string;
    progress?: string;
};

function userFacingAssessmentMessage(message: string): string {
    return message.replace(/F-?UJI/gi, 'FAIR assessment service');
}

function scopeLabel(scope: AssessmentScope): string {
    return scope === 'igsn' ? 'IGSNs' : 'Resources';
}

function scopeNoun(scope: AssessmentScope): string {
    return scope === 'igsn' ? 'IGSNs' : 'resources';
}

function getAssessmentErrorMessage(error: unknown, fallback: string): string {
    const payload = apiErrorBody<AssessmentErrorPayload>(error);

    if (typeof payload?.progress === 'string' && payload.progress.trim() !== '') {
        return userFacingAssessmentMessage(payload.progress);
    }

    if (typeof payload?.error === 'string' && payload.error.trim() !== '') {
        return userFacingAssessmentMessage(payload.error);
    }

    return fallback;
}

function summaryText(summary: AssessmentSummary): string {
    return `${formatNumber(summary.assessed)} assessed, ${formatNumber(summary.failed)} failed, ${formatNumber(summary.serviceErrors)} service errors, ${formatNumber(summary.skipped)} skipped, ${formatNumber(summary.unassessed)} remaining.`;
}

function assessmentLabel(scope: AssessmentScope): string {
    return scope === 'resource' ? 'resource assessments' : 'IGSN assessments';
}

function isActiveAssessmentStatus(status: AssessmentJobStatus['status']): boolean {
    return ['preparing', 'queued', 'running', 'cancel_requested'].includes(status);
}

function isCancellableAssessmentStatus(status?: AssessmentJobStatus['status']): boolean {
    return status !== undefined && ['preparing', 'queued', 'running', 'paused', 'cancel_requested'].includes(status);
}

function initialScopeState(run?: AssessmentJobStatus | null): ScopeState {
    if (run === null || run === undefined) {
        return { isChecking: false, isCancelling: false, progress: '' };
    }

    const isChecking = isActiveAssessmentStatus(run.status);

    return {
        isChecking,
        isCancelling: false,
        progress: run.status === 'unknown' ? '' : run.progress,
        status: run.status,
        jobId: run.jobId,
        error: run.error,
        totalResources: run.totalResources,
        processedResources: run.processedResources,
        assessedResources: run.assessedResources,
        failedResources: run.failedResources,
        serviceErrorResources: run.serviceErrorResources,
        skippedResources: run.skippedResources,
        pendingResources: run.pendingResources,
        startedAt: run.startedAt,
        updatedAt: run.updatedAt,
    };
}

function assessmentProgressFallback(scope: AssessmentScope, status: AssessmentJobStatus['status']): string {
    const label = scopeLabel(scope);

    switch (status) {
        case 'preparing':
            return `${label} assessment is being prepared.`;
        case 'queued':
            return `${label} assessment is waiting to start.`;
        case 'running':
            return `Assessing ${scopeNoun(scope)}...`;
        case 'paused':
            return `${label} assessment paused.`;
        case 'cancel_requested':
            return `${label} assessment cancellation requested.`;
        case 'cancelled':
            return `${label} assessment cancelled.`;
        case 'completed':
            return `${label} assessment completed.`;
        case 'failed':
            return `${label} assessment failed.`;
        case 'unknown':
            return '';
    }
}

function stateFromStatus(status: Partial<AssessmentJobStatus>, jobId: string, scope: AssessmentScope): ScopeState {
    const normalizedRunStatus = status.status ?? 'queued';
    const normalizedStatus: AssessmentJobStatus = {
        ...status,
        jobId,
        status: normalizedRunStatus,
        progress:
            typeof status.progress === 'string' && status.progress.trim() !== ''
                ? userFacingAssessmentMessage(status.progress)
                : assessmentProgressFallback(scope, normalizedRunStatus),
    };

    return {
        ...initialScopeState(normalizedStatus),
        jobId,
    };
}

function hasCuratorAction(entry: AssessmentEntry): boolean {
    return (
        entry.improvementOpportunity.status === 'available' &&
        entry.improvementOpportunity.suggestions.some((suggestion) => suggestion.actor === 'curator')
    );
}

function assistanceUrl(doi: string): string {
    return '/assistance?' + new URLSearchParams({ doi }).toString();
}

function doiResolverUrl(doi: string): string {
    const encodedDoi = encodeURI(doi).replaceAll('?', '%3F').replaceAll('#', '%23');

    return `https://doi.org/${encodedDoi}`;
}

function AssessmentDoi({ doi }: { doi: string | null }) {
    if (doi === null) {
        return <span className="block truncate">N/A</span>;
    }

    return (
        <a
            href={doiResolverUrl(doi)}
            target="_blank"
            rel="noopener noreferrer"
            className="block truncate text-primary underline decoration-dotted underline-offset-2 hover:text-primary/80"
            title={doi}
        >
            {doi}
        </a>
    );
}

const ASSESSMENT_STATE_LABELS: Record<NonNullable<AssessmentEntry['assessmentState']>, string> = {
    provisional: 'Provisional: landing page not published',
    pending: 'Reassessment pending after publication',
    processing: 'Reassessment running after publication',
    failed: 'Automatic reassessment failed',
    stale: 'Reassessment needed after changes',
    current: 'Current assessment',
};

function AssessmentProvenance({ entry }: { entry: AssessmentEntry }) {
    const details = entry.diagnostics;
    if (!details) {
        return null;
    }

    return (
        <details className="mt-1 text-xs font-normal text-muted-foreground">
            <summary className="cursor-pointer">F-UJI details</summary>
            <div className="mt-1 grid gap-1 pl-2 break-all">
                <div>
                    Software: {details.softwareVersion ?? 'not reported'}; metrics: {details.metricVersion ?? 'not reported'}
                </div>
                <div>F4 searchable metadata: {details.f4Status ?? 'not reported'}</div>
                <div>Resolved URL: {details.resolvedUrl ?? 'not reported'}</div>
                {details.metadataSources.length === 0 ? (
                    <div>Metadata sources: not reported</div>
                ) : (
                    details.metadataSources.map((source, index) => (
                        <div key={index}>
                            Metadata source {index + 1}:{' '}
                            {[source.source, source.format, source.schema, source.url].filter(Boolean).join(' · ') || 'unspecified'}
                        </div>
                    ))
                )}
            </div>
        </details>
    );
}

function emptyStateMessage(summary: AssessmentSummary, scope: AssessmentScope, canRunAssessments: boolean, hasActiveFilters = false): string {
    if (hasActiveFilters && summary.total === 0) {
        return `No ${scopeNoun(scope)} match the active DOI and Community filters.`;
    }

    if (summary.total === 0) {
        return `No ${scopeNoun(scope)} are available.`;
    }

    if (summary.assessed === 0 && summary.failed === 0 && summary.serviceErrors === 0 && summary.skipped === 0) {
        if (scope === 'igsn') {
            return 'No IGSN assessment results are available yet.';
        }
        return canRunAssessments
            ? 'No assessment results available yet. Run Check Resources to populate this list.'
            : 'No assessment results are available yet. Ask an Admin or Group Leader to run Check Resources.';
    }

    if (summary.assessed === 0) {
        return `No completed ${assessmentLabel(scope)} are available yet.`;
    }

    return `No ${scopeNoun(scope)} currently require attention.`;
}

export function AssessmentTable({
    entries,
    summary,
    scope,
    canRunAssessments,
    canAccessAssistance,
    showImprovementActorLabels,
    hasActiveFilters = false,
}: {
    entries: AssessmentEntry[];
    summary: AssessmentSummary;
    scope: AssessmentScope;
    canRunAssessments: boolean;
    canAccessAssistance: boolean;
    showImprovementActorLabels: boolean;
    hasActiveFilters?: boolean;
}) {
    if (entries.length === 0) {
        return <p className="text-sm text-muted-foreground">{emptyStateMessage(summary, scope, canRunAssessments, hasActiveFilters)}</p>;
    }

    return (
        <Table className="table-fixed">
            <TableHeader>
                <TableRow>
                    <TableHead className="hidden w-40 sm:table-cell">DOI</TableHead>
                    <TableHead>Main Title</TableHead>
                    <TableHead className="w-28 text-center">FAIR opportunity</TableHead>
                    <TableHead className="w-20 text-right">Score</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {entries.map((entry) => (
                    <TableRow key={entry.id}>
                        <TableCell className="hidden overflow-hidden font-mono text-xs text-muted-foreground sm:table-cell">
                            <AssessmentDoi doi={entry.doi} />
                        </TableCell>
                        <TableCell className="min-w-0 overflow-hidden font-medium">
                            <span className="block truncate" title={entry.mainTitle}>
                                {entry.mainTitle}
                            </span>
                            {entry.assessmentState && (
                                <span className="block text-xs font-normal text-muted-foreground" data-testid={`assessment-state-${entry.id}`}>
                                    {ASSESSMENT_STATE_LABELS[entry.assessmentState]}
                                </span>
                            )}
                            {showImprovementActorLabels && <AssessmentProvenance entry={entry} />}
                            <span className="block truncate font-mono text-[11px] font-normal text-muted-foreground sm:hidden">
                                <AssessmentDoi doi={entry.doi} />
                            </span>
                            {scope === 'resource' && hasCuratorAction(entry) && (
                                <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs font-normal">
                                    <Link
                                        href={'/editor?resourceId=' + entry.id}
                                        className="text-primary underline underline-offset-4 hover:text-primary/80"
                                    >
                                        Open in Data Editor
                                    </Link>
                                    {canAccessAssistance && entry.doi !== null && entry.hasPendingSuggestions && (
                                        <Link
                                            href={assistanceUrl(entry.doi)}
                                            className="text-primary underline underline-offset-4 hover:text-primary/80"
                                        >
                                            Check Assistant
                                        </Link>
                                    )}
                                </span>
                            )}
                        </TableCell>
                        <TableCell className="text-center">
                            <FairImprovementIndicator opportunity={entry.improvementOpportunity} showActorLabels={showImprovementActorLabels} />
                        </TableCell>
                        <TableCell className="text-right font-semibold">{entry.score.toFixed(2)}%</TableCell>
                    </TableRow>
                ))}
            </TableBody>
        </Table>
    );
}

export default function Assessment({
    fujiConfigured,
    fujiHealthy,
    fujiStatusMessage,
    fujiStatusCode,
    canRunAssessments,
    canAccessAssistance,
    showImprovementActorLabels,
    includeExternalResources,
    includeDraftReviewResources,
    filters = { doi: null, community_id: null },
    communityOptions = [],
    resourcesNeedingAttention,
    igsnsNeedingAttention,
    resourceAssessmentSummary,
    igsnAssessmentSummary,
    resourceAssessmentRun = null,
    igsnAssessmentRun = null,
}: AssessmentPageProps) {
    const [states, setStates] = useState<Record<AssessmentScope, ScopeState>>({
        resource: initialScopeState(resourceAssessmentRun),
        igsn: initialScopeState(igsnAssessmentRun),
    });
    const fujiConfiguredForActions = fujiConfigured;

    const hasAutomaticReassessment = [...resourcesNeedingAttention, ...igsnsNeedingAttention].some(
        (entry) => entry.assessmentState === 'pending' || entry.assessmentState === 'processing',
    );

    useEffect(() => {
        if (!hasAutomaticReassessment) {
            return;
        }

        const timer = setTimeout(() => router.reload({ only: ['resourcesNeedingAttention', 'igsnsNeedingAttention'] }), 15000);

        return () => clearTimeout(timer);
    }, [hasAutomaticReassessment, resourcesNeedingAttention, igsnsNeedingAttention]);

    // A reload can reveal a run that this page did not start itself.
    const adoptActiveRun = useEffectEvent((scope: AssessmentScope, run: AssessmentJobStatus | null) => {
        if (run?.jobId && isActiveAssessmentStatus(run.status)) {
            patchState(scope, stateFromStatus(run, run.jobId, scope));
        }
    });

    useEffect(() => adoptActiveRun('resource', resourceAssessmentRun), [resourceAssessmentRun]);
    useEffect(() => adoptActiveRun('igsn', igsnAssessmentRun), [igsnAssessmentRun]);

    function patchState(scope: AssessmentScope, patch: Partial<ScopeState>) {
        setStates((current) => ({
            ...current,
            [scope]: {
                ...current[scope],
                ...patch,
            },
        }));
    }

    function handleStatus(scope: AssessmentScope, jobId: string, data: Partial<AssessmentJobStatus>) {
        patchState(scope, stateFromStatus(data, jobId, scope));

        switch (data.status) {
            case 'completed':
                if ((data.failedResources ?? 0) > 0 || (data.serviceErrorResources ?? 0) > 0) {
                    toast.warning(
                        `${scopeLabel(scope)} assessment completed with ${formatNumber(data.failedResources ?? 0)} failed resources and ${formatNumber(data.serviceErrorResources ?? 0)} service errors.`,
                    );
                } else {
                    toast.success(`${scopeLabel(scope)} assessment completed.`);
                }
                break;
            case 'paused':
                toast.warning(userFacingAssessmentMessage(data.error ?? `${scopeLabel(scope)} assessment paused.`));
                break;
            case 'failed':
                toast.error(userFacingAssessmentMessage(data.error ?? `${scopeLabel(scope)} assessment failed.`));
                break;
            case 'cancelled':
                toast.warning(`${scopeLabel(scope)} assessment cancelled.`);
                break;
            default:
                return;
        }

        router.reload({ only: [...RELOAD_KEYS] });
    }

    function handleStatusError(scope: AssessmentScope, error: unknown) {
        // Without a status the run is no longer followed.
        patchState(scope, { isChecking: false, status: undefined, progress: '' });

        if (isApiStatus(error, 404)) {
            toast.warning(getAssessmentErrorMessage(error, 'Job not found.'));

            return;
        }

        toast.error(getAssessmentErrorMessage(error, `Failed to check ${scopeLabel(scope)} assessment status.`));
    }

    async function handleCheckResources(endpoint: string) {
        patchState('resource', { isChecking: true, progress: assessmentProgressFallback('resource', 'queued') });

        try {
            const data = await apiRequest<(AssessmentJobStatus & { jobId: string }) | { resourceJobId: string }>(endpoint, { method: 'POST' });
            const run = 'resourceJobId' in data ? { jobId: data.resourceJobId } : data;
            patchState('resource', stateFromStatus(run, run.jobId, 'resource'));
        } catch (error) {
            patchState('resource', { isChecking: false, progress: '' });

            if (isApiStatus(error, 409)) {
                toast.warning(apiErrorBody<{ error: string }>(error)?.error ?? 'Resources assessment is already running.');

                return;
            }

            if (isApiStatus(error, 503)) {
                toast.error(getAssessmentErrorMessage(error, ASSESSMENT_SERVICE_UNAVAILABLE_MESSAGE));

                return;
            }

            toast.error('Failed to start Resources assessment.');
        }
    }

    async function handleCancel(scope: AssessmentScope) {
        const jobId = states[scope].jobId;
        if (!jobId) {
            return;
        }

        patchState(scope, { isCancelling: true });

        try {
            const data = await apiRequest<AssessmentJobStatus>(`/assessment/check/${scope}/${jobId}`, { method: 'DELETE' });
            patchState(scope, stateFromStatus(data, jobId, scope));
            router.reload({ only: [...RELOAD_KEYS] });
            toast.warning(`${scopeLabel(scope)} assessment cancelled.`);
        } catch (error) {
            patchState(scope, { isCancelling: false });
            toast.error(getAssessmentErrorMessage(error, `Failed to cancel ${scopeLabel(scope)} assessment.`));
        }
    }

    async function handleRetryServiceErrors(scope: AssessmentScope) {
        const jobId = states[scope].jobId;
        if (!jobId) {
            return;
        }

        patchState(scope, { isChecking: true });

        try {
            const data = await apiRequest<AssessmentJobStatus>(`/assessment/check/${scope}/${jobId}/retry-service-failures`, { method: 'POST' });
            patchState(scope, stateFromStatus(data, jobId, scope));
            router.reload({ only: [...RELOAD_KEYS] });
            toast.success(`${scopeLabel(scope)} service errors queued for retry.`);
        } catch (error) {
            patchState(scope, { isChecking: false });
            toast.error(getAssessmentErrorMessage(error, `Failed to retry ${scopeLabel(scope)} service errors.`));
        }
    }

    function assessmentQuery(nextFilters: ResourceImpactFilterState, includeExternal: boolean, includeDraftReview: boolean) {
        return {
            ...(nextFilters.doi !== null ? { doi: nextFilters.doi } : {}),
            ...(nextFilters.community_id !== null ? { community_id: nextFilters.community_id } : {}),
            ...(includeExternal ? { include_external_resources: true } : {}),
            ...(includeDraftReview ? { include_draft_review_resources: true } : {}),
        };
    }

    function handleFiltersChange(nextFilters: ResourceImpactFilterState) {
        router.get('/assessment', assessmentQuery(nextFilters, includeExternalResources, includeDraftReviewResources), {
            only: ['filters', ...RELOAD_KEYS],
            preserveScroll: true,
            preserveState: true,
            replace: true,
        });
    }

    function handleExternalResourcesChange(checked: boolean) {
        router.get('/assessment', assessmentQuery(filters, checked, includeDraftReviewResources), {
            only: ['includeExternalResources', 'resourcesNeedingAttention'],
            preserveScroll: true,
            preserveState: true,
            replace: true,
        });
    }

    function handleDraftReviewResourcesChange(checked: boolean) {
        router.get('/assessment', assessmentQuery(filters, includeExternalResources, checked), {
            only: ['includeDraftReviewResources', 'resourcesNeedingAttention'],
            preserveScroll: true,
            preserveState: true,
            replace: true,
        });
    }

    const resourceCheckEndpoint =
        states.resource.status === 'paused' && states.resource.jobId
            ? `/assessment/check/resource/${states.resource.jobId}/resume`
            : '/assessment/check-resources';
    const hasActiveFilters = filters.doi !== null || filters.community_id !== null;
    const fujiAvailabilityMessage = !fujiConfigured
        ? 'The FAIR assessment service is not configured for this environment.'
        : !fujiHealthy
          ? userFacingAssessmentMessage(fujiStatusMessage ?? ASSESSMENT_SERVICE_UNAVAILABLE_MESSAGE)
          : null;

    const fujiStatusDetail =
        !fujiConfigured || fujiHealthy
            ? null
            : fujiStatusCode === 0
              ? 'Connection refused or DNS failure — check the assessment service configuration and network connectivity.'
              : fujiStatusCode !== null
                ? `HTTP ${fujiStatusCode} — check the assessment service configuration and service logs.`
                : null;

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title="Assessment" />

            {(['resource', 'igsn'] as const).map((scope) => {
                const { jobId, status, isCancelling } = states[scope];

                return (
                    jobId !== undefined &&
                    status !== undefined &&
                    isActiveAssessmentStatus(status) &&
                    !isCancelling && (
                        <JobStatusPoller<Partial<AssessmentJobStatus>>
                            key={scope}
                            url={`/assessment/check/${scope}/${jobId}/status`}
                            onStatus={(data) => handleStatus(scope, jobId, data)}
                            onError={(error) => handleStatusError(scope, error)}
                        />
                    )
                );
            })}

            <div className="w-full space-y-6 p-6">
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight">Assessment</h1>
                        <p className="text-sm text-muted-foreground">Check all skips records with the Physical Object resource type (IGSNs).</p>
                    </div>

                    {canRunAssessments && (
                        <LoadingButton
                            onClick={() => handleCheckResources('/assessment/check-all')}
                            disabled={!fujiConfiguredForActions || states.resource.isCancelling}
                            loading={states.resource.isChecking}
                        >
                            {states.resource.isChecking ? (
                                'Checking...'
                            ) : (
                                <>
                                    <RefreshCw className="mr-2 h-4 w-4" />
                                    Check all
                                </>
                            )}
                        </LoadingButton>
                    )}
                </div>

                <ResourceImpactFilters filters={filters} communityOptions={communityOptions} onChange={handleFiltersChange} />

                {fujiAvailabilityMessage !== null && (
                    <div className="rounded-lg border border-dashed bg-muted/30 p-4 text-sm text-muted-foreground">
                        <p>{fujiAvailabilityMessage}</p>
                        {fujiStatusDetail !== null && <p className="mt-1 text-xs opacity-75">{fujiStatusDetail}</p>}
                    </div>
                )}

                {(['resource', 'igsn'] as AssessmentScope[]).map((scope) => {
                    const state = states[scope];

                    if (state.progress === '') {
                        return null;
                    }

                    return (
                        <div key={scope} className="flex items-start gap-3 rounded-lg border bg-muted/50 p-3 text-sm text-muted-foreground">
                            {state.isChecking && <Spinner size="sm" className="mt-0.5" />}
                            <div className="min-w-0 flex-1 space-y-1">
                                <p>{state.progress}</p>
                                {state.totalResources !== undefined && (
                                    <p className="text-xs">
                                        {formatNumber(state.processedResources ?? 0)}/{formatNumber(state.totalResources)} processed;{' '}
                                        {formatNumber(state.assessedResources ?? 0)} assessed, {formatNumber(state.failedResources ?? 0)} failed,{' '}
                                        {formatNumber(state.serviceErrorResources ?? 0)} service errors, {formatNumber(state.skippedResources ?? 0)}{' '}
                                        skipped, {formatNumber(state.pendingResources ?? 0)} pending.
                                    </p>
                                )}
                                {state.error && state.error !== state.progress && (
                                    <p className="text-xs">{userFacingAssessmentMessage(state.error)}</p>
                                )}
                                {(state.startedAt || state.updatedAt) && (
                                    <p className="text-xs">
                                        {state.startedAt && (
                                            <>
                                                Started <time dateTime={state.startedAt}>{formatDateTime(state.startedAt)}</time>
                                            </>
                                        )}
                                        {state.startedAt && state.updatedAt && ' · '}
                                        {state.updatedAt && (
                                            <>
                                                Updated <time dateTime={state.updatedAt}>{formatDateTime(state.updatedAt)}</time>
                                            </>
                                        )}
                                    </p>
                                )}
                            </div>
                            {canRunAssessments && state.jobId && isCancellableAssessmentStatus(state.status) && (
                                <LoadingButton
                                    variant="outline"
                                    size="sm"
                                    loading={state.isCancelling}
                                    disabled={state.isCancelling}
                                    onClick={() => handleCancel(scope)}
                                >
                                    {state.isCancelling ? 'Cancelling...' : `Cancel ${scopeLabel(scope)}`}
                                </LoadingButton>
                            )}
                            {canRunAssessments &&
                                scope === 'resource' &&
                                state.jobId &&
                                state.status === 'completed' &&
                                (state.serviceErrorResources ?? 0) > 0 && (
                                    <LoadingButton
                                        variant="outline"
                                        size="sm"
                                        loading={state.isChecking}
                                        disabled={state.isChecking || !fujiConfiguredForActions}
                                        onClick={() => handleRetryServiceErrors(scope)}
                                    >
                                        {state.isChecking ? 'Retrying...' : 'Retry service errors'}
                                    </LoadingButton>
                                )}
                        </div>
                    );
                })}

                <div className="grid gap-6" data-testid="assessment-card-stack">
                    <Card>
                        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 space-y-0">
                            <div className="space-y-1.5">
                                <CardTitle>Resources needing your attention</CardTitle>
                                <CardDescription>{summaryText(resourceAssessmentSummary)}</CardDescription>
                                <div className="flex items-center gap-2 pt-1">
                                    <Switch
                                        id="include-external-resources"
                                        size="sm"
                                        checked={includeExternalResources}
                                        onCheckedChange={handleExternalResourcesChange}
                                    />
                                    <Label htmlFor="include-external-resources" className="text-xs text-muted-foreground">
                                        Include resources with external landing pages
                                    </Label>
                                </div>
                                <div className="flex items-center gap-2 pt-1">
                                    <Switch
                                        id="include-draft-review-resources"
                                        size="sm"
                                        checked={includeDraftReviewResources}
                                        onCheckedChange={handleDraftReviewResourcesChange}
                                    />
                                    <Label htmlFor="include-draft-review-resources" className="text-xs text-muted-foreground">
                                        Include resources with Draft or Review status
                                    </Label>
                                </div>
                            </div>
                            {canRunAssessments && (
                                <LoadingButton
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleCheckResources(resourceCheckEndpoint)}
                                    disabled={!fujiConfiguredForActions || states.resource.isCancelling}
                                    loading={states.resource.isChecking}
                                >
                                    {states.resource.isChecking
                                        ? 'Checking...'
                                        : states.resource.status === 'paused'
                                          ? 'Resume Resources'
                                          : 'Check Resources'}
                                </LoadingButton>
                            )}
                        </CardHeader>
                        <CardContent>
                            <AssessmentTable
                                entries={resourcesNeedingAttention}
                                summary={resourceAssessmentSummary}
                                scope="resource"
                                canRunAssessments={canRunAssessments}
                                canAccessAssistance={canAccessAssistance}
                                showImprovementActorLabels={showImprovementActorLabels}
                                hasActiveFilters={hasActiveFilters}
                            />
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
                            <div className="space-y-1.5">
                                <CardTitle>IGSNs needing your attention</CardTitle>
                                <CardDescription>{summaryText(igsnAssessmentSummary)}</CardDescription>
                                <p id="igsn-assessment-unavailable" className="text-sm text-muted-foreground">
                                    Manual IGSN checks are paused until an IGSN-specific FAIR metric is available.
                                </p>
                            </div>
                            {canRunAssessments && (
                                <Button variant="outline" size="sm" disabled aria-describedby="igsn-assessment-unavailable">
                                    Check IGSNs
                                </Button>
                            )}
                        </CardHeader>
                        <CardContent>
                            <AssessmentTable
                                entries={igsnsNeedingAttention}
                                summary={igsnAssessmentSummary}
                                scope="igsn"
                                canRunAssessments={canRunAssessments}
                                canAccessAssistance={canAccessAssistance}
                                showImprovementActorLabels={showImprovementActorLabels}
                                hasActiveFilters={hasActiveFilters}
                            />
                        </CardContent>
                    </Card>
                </div>
            </div>
        </AppLayout>
    );
}

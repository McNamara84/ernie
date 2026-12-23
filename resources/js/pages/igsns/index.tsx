import { Head, router, usePage } from '@inertiajs/react';
import axios, { isAxiosError } from 'axios';
import { Braces, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, CloudUpload, FileJson, Globe, RefreshCw, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { CitationLabelReviewDialog } from '@/components/citations/citation-label-review-dialog';
import { DataCiteUrlUpdateModal, type DataCiteUrlUpdateRun } from '@/components/datacite-url-update-modal';
import { DataCiteIcon } from '@/components/icons/datacite-icon';
import { BulkActionsToolbar } from '@/components/igsns/bulk-actions-toolbar';
import { CollectorReviewDialog } from '@/components/igsns/collector-review-dialog';
import { IgsnCommunityDialog } from '@/components/igsns/igsn-community-dialog';
import { type IgsnFilterOptions, IgsnFilters, type IgsnFilterState } from '@/components/igsns/igsn-filters';
import { IgsnBranchIndent, IgsnHierarchyCell } from '@/components/igsns/igsn-hierarchy-cell';
import { IgsnLandingPageSetupDialog, IgsnLandingPageSetupProgress } from '@/components/igsns/igsn-landing-page-setup';
import { IgsnParentRegistrationDialog, type IgsnRegistrationPlan } from '@/components/igsns/igsn-parent-registration-dialog';
import { type IgsnRegistrationRun, IgsnRegistrationRunModal } from '@/components/igsns/igsn-registration-run-modal';
import SetupIgsnLandingPageModal from '@/components/landing-pages/modals/SetupIgsnLandingPageModal';
import { ReviewLinkDialog } from '@/components/resources/review-link-dialog';
import { WorkflowStatusBadge } from '@/components/resources/workflow-status-badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SortableTableHeader, type SortDirection, type SortState } from '@/components/ui/sortable-table-header';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { type ValidationError, ValidationErrorModal } from '@/components/ui/validation-error-modal';
import { ResourceFeedbackButton } from '@/components/user-feedback-dialog';
import { type IgsnListRow as Igsn, type IgsnPageUnit, type IgsnSampleRow, useIgsnHierarchy } from '@/hooks/use-igsn-hierarchy';
import AppLayout from '@/layouts/app-layout';
import { extractErrorMessageFromBlob, parseValidationErrorFromBlob } from '@/lib/blob-utils';
import {
    clearStoredIgsnCommunityFilter,
    persistIgsnCommunityFilter,
    readStoredIgsnCommunityFilter,
    storedIgsnCommunityFilterToState,
} from '@/lib/igsns-community-filter-storage';
import { IGSNS_PAGE_SIZE_OPTIONS, isIgsnsPageSize, persistIgsnsPageSize, readStoredIgsnsPageSize } from '@/lib/igsns-page-size-storage';
import { type IgsnsView, persistIgsnsView, readStoredIgsnsView } from '@/lib/igsns-view-storage';
import { cn } from '@/lib/utils';
import { type BreadcrumbItem, type SharedData } from '@/types';

// ============================================================================
// Types
// ============================================================================

function isMetadataUpdate(igsn: Igsn): boolean {
    return igsn.registration_operation ? igsn.registration_operation === 'update' : igsn.upload_status === 'registered';
}

type IgsnRegistrationAction = { type: 'single' | 'update'; ids: [number] } | { type: 'batch'; ids: number[] };

interface IgsnRegistrationResponse {
    success?: boolean;
    doi?: string;
    mode?: string;
    updated?: boolean;
    message?: string;
    run?: IgsnRegistrationRun;
}

interface IgsnRegistrationError {
    error?: string;
    message?: string;
    errors?: { parents?: string[] };
    plan?: IgsnRegistrationPlan;
}

interface PaginationInfo {
    unit?: IgsnPageUnit;
    current_page: number;
    last_page: number | null;
    per_page: number;
    total: number | null;
    from: number | null;
    to: number | null;
    has_more: boolean;
    count_status: 'pending' | 'ready' | 'failed';
    filter_fingerprint: string;
}

interface IgsnCountResponse {
    filter_fingerprint: string;
    filtered_total: number;
    pagination_total?: number;
    inventory_total: number;
    last_page: number;
    count_status: 'ready';
}

interface IgsnsPageProps {
    contactSelection?: import('@/types/contact-persons').ContactSelection | null;
    igsns: Igsn[];
    view?: IgsnsView;
    refreshListingOnRestore?: boolean;
    pagination: PaginationInfo;
    sort: SortState<SortKey>;
    canDelete: boolean;
    canRegister: boolean;
    canSendReviewLinks?: boolean;
    canUpdateDataCiteLandingPageUrls?: boolean;
    dataCiteUrlUpdateRun?: DataCiteUrlUpdateRun | null;
    igsnRegistrationRun?: IgsnRegistrationRun | null;
    landingPageSetupRunId?: string | null;
    search: string;
    totalCount: number | null;
    filters: {
        contact?: string;
        prefix: string;
        status: string;
        community_id?: number;
        without_community?: boolean;
    };
    filterOptions: IgsnFilterOptions;
}

// ============================================================================
// Constants
// ============================================================================

const breadcrumbs: BreadcrumbItem[] = [
    {
        title: 'IGSNs',
        href: '/igsns',
    },
];

type SortKey = 'id' | 'igsn' | 'title' | 'sample_type' | 'material' | 'collection_date' | 'publicstatus' | 'created_at' | 'updated_at';

const DEFAULT_SORT: SortState<SortKey> = { key: 'updated_at', direction: 'desc' };

// Match the maximum accepted by the IGSN batch endpoints.
const MAX_SELECTED_IGSNS = 1000;

const PAGE_SIZE_LABEL: Record<IgsnPageUnit, string> = {
    samples: 'Rows per page',
    roots: 'Top-level samples per page',
    matches: 'Matches per page',
};

function paginationSummary(pagination: PaginationInfo, unit: IgsnPageUnit, inventory: number | null, contextCount: number): string {
    const { from, to, total, count_status } = pagination;
    const singular = total === 1;
    const noun =
        unit === 'roots' ? (singular ? 'top-level sample' : 'top-level samples') : unit === 'matches' ? (singular ? 'match' : 'matches') : 'samples';
    const wholePage = unit !== 'samples' && total !== null && from === 1 && to === total;
    const range = wholePage ? String(total) : `Showing ${from ?? 0} to ${to ?? 0}${total === null ? '' : ` of ${total}`}`;
    const countStatus = total === null ? (count_status === 'failed' ? ' (count unavailable)' : ' (counting total...)') : '';
    const inventoryLabel = unit === 'roots' && inventory !== null ? ` · ${inventory} samples total` : '';
    const contextLabel = contextCount > 0 ? ` · ${contextCount} parent ${contextCount === 1 ? 'sample' : 'samples'} shown for context` : '';

    return `${range} ${noun}${countStatus}${inventoryLabel}${contextLabel}`;
}

const DEFAULT_DIRECTION_BY_KEY: Record<SortKey, SortDirection> = {
    id: 'asc',
    igsn: 'asc',
    title: 'asc',
    sample_type: 'asc',
    material: 'asc',
    collection_date: 'desc',
    publicstatus: 'asc',
    created_at: 'desc',
    updated_at: 'desc',
};

// ============================================================================
// Helper Functions
// ============================================================================
// ============================================================================

const formatDateRange = (dateString: string | null): { start: string; end: string | null } => {
    if (!dateString) return { start: '-', end: null };

    // Check if it's a date range (contains " – " separator)
    if (dateString.includes(' – ')) {
        const [start, end] = dateString.split(' – ');
        return { start, end };
    }

    return { start: dateString, end: null };
};

const determineNextDirection = (currentState: SortState<SortKey>, targetKey: SortKey): SortDirection => {
    if (currentState.key !== targetKey) {
        return DEFAULT_DIRECTION_BY_KEY[targetKey];
    }
    return currentState.direction === 'asc' ? 'desc' : 'asc';
};

// ============================================================================
// Main Component
// ============================================================================

function IgsnsPage(props: IgsnsPageProps) {
    // The live listing stays mounted while a size change is pending. A restored entry needs fresh rows.
    const [mustRefreshRestoredListing] = useState(() => props.refreshListingOnRestore ?? false);
    useEffect(() => {
        if (mustRefreshRestoredListing) window.location.reload();
    }, [mustRefreshRestoredListing]);

    if (mustRefreshRestoredListing) {
        return (
            <AppLayout breadcrumbs={breadcrumbs}>
                <Head title="IGSNs" />
                <div className="flex items-center gap-2 p-4" role="status">
                    <Spinner size="sm" aria-hidden /> Loading IGSNs…
                </div>
            </AppLayout>
        );
    }

    return <IgsnListing {...props} />;
}

function IgsnListing({
    contactSelection,
    igsns,
    view = 'list',
    pagination: initialPagination,
    sort: initialSort,
    canDelete,
    canRegister,
    canSendReviewLinks,
    canUpdateDataCiteLandingPageUrls,
    dataCiteUrlUpdateRun,
    igsnRegistrationRun: initialIgsnRegistrationRun,
    landingPageSetupRunId: initialSetupRunId,
    search: initialSearch,
    totalCount: initialTotalCount,
    filters: initialFilters,
    filterOptions: initialFilterOptions,
}: IgsnsPageProps) {
    const canSetup = usePage<SharedData>().props.auth.user?.can_manage_landing_pages === true;
    const [setupIds, setSetupIds] = useState<number[] | null>(null);
    const [lastSetupRun, setLastSetupRun] = useState(initialSetupRunId);
    const [watchedSetupRun, setWatchedSetupRun] = useState<string | null>(null);
    const [showSetupProgress, setShowSetupProgress] = useState(false);
    const preserveSelection = useRef<string | null>(null);
    const [pagination, setPagination] = useState<PaginationInfo>(initialPagination);
    const [totalCount, setTotalCount] = useState<number | null>(initialTotalCount);
    const [sortState, setSortState] = useState<SortState<SortKey>>(initialSort || DEFAULT_SORT);
    const [searchQuery, setSearchQuery] = useState(initialSearch || '');
    const [isNavigating, setIsNavigating] = useState(false);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const [exportingIgsns, setExportingIgsns] = useState<Set<number>>(new Set());
    const [exportingJsonLdIgsns, setExportingJsonLdIgsns] = useState<Set<number>>(new Set());
    const [exportValidation, setExportValidation] = useState<{
        errors: ValidationError[];
        resourceId: number;
        format: 'JSON' | 'JSON-LD';
        schemaVersion?: string;
    } | null>(null);
    const [isLandingPageModalOpen, setIsLandingPageModalOpen] = useState(false);
    const [isDataCiteUrlUpdateModalOpen, setIsDataCiteUrlUpdateModalOpen] = useState(false);
    const [isIgsnRegistrationRunModalOpen, setIsIgsnRegistrationRunModalOpen] = useState(false);
    const [igsnRegistrationRun, setIgsnRegistrationRun] = useState<IgsnRegistrationRun | null>(initialIgsnRegistrationRun ?? null);
    const [selectedIgsnForLandingPage, setSelectedIgsnForLandingPage] = useState<Igsn | null>(null);
    const [registrationAction, setRegistrationAction] = useState<IgsnRegistrationAction | null>(null);
    const registrationInProgress = useRef(false);
    const [parentRegistration, setParentRegistration] = useState<
        { plan: IgsnRegistrationPlan; action: IgsnRegistrationAction } | { issues: string[] } | null
    >(null);

    // Filter state
    const [activeFilters, setActiveFilters] = useState<IgsnFilterState>({
        contact: initialFilters?.contact,
        search: initialSearch || undefined,
        prefix: initialFilters?.prefix || undefined,
        status: initialFilters?.status || undefined,
        community_id: initialFilters?.community_id,
        without_community: initialFilters?.without_community || undefined,
    });
    // Filter options are delivered as Inertia props to avoid extra network requests on remount
    const [filterOptions, setFilterOptions] = useState<IgsnFilterOptions>(initialFilterOptions);
    const attemptedPreferenceRestoreRef = useRef(false);

    // Selection state for bulk actions
    const [citationReviewIds, setCitationReviewIds] = useState<number[] | null>(null);
    const [communityTargets, setCommunityTargets] = useState<Igsn[] | null>(null);
    const [selection, setSelectedIds] = useState<Set<number>>(new Set());
    const [reviewLinkDialogOpen, setReviewLinkDialogOpen] = useState(false);
    const [sendingReviewLinks, setSendingReviewLinks] = useState(false);
    const unit = initialPagination.unit ?? 'samples';
    const listScope = [
        view,
        unit,
        initialPagination.filter_fingerprint,
        initialPagination.current_page,
        initialPagination.per_page,
        initialSort?.key,
        initialSort?.direction,
    ].join('/');
    const { rows, toggleBranch, loadChildren, rememberBranches, cancelBranchRestore, refreshRememberedBranches } = useIgsnHierarchy(
        igsns,
        unit,
        sortState,
        isNavigating,
        listScope,
    );
    const refreshIgsnRows = useCallback(
        (only?: string[], keepSelection = false) => {
            preserveSelection.current = keepSelection ? listScope : null;
            rememberBranches();
            const cancel = () => {
                preserveSelection.current = null;
                cancelBranchRestore();
            };
            router.reload({
                only,
                onSuccess: (page) => {
                    // Inertia reuses equal props when only a child changed. The roots will not trigger the hierarchy effect.
                    if (page.props.igsns === igsns) {
                        preserveSelection.current = null;
                        refreshRememberedBranches();
                    }
                },
                onCancel: cancel,
                onError: cancel,
            });
        },
        [cancelBranchRestore, igsns, listScope, refreshRememberedBranches, rememberBranches],
    );
    const refreshIgsnRowsRef = useRef(refreshIgsnRows);
    useEffect(() => {
        refreshIgsnRowsRef.current = refreshIgsnRows;
    }, [refreshIgsnRows]);
    const refreshAfterSetup = () => refreshIgsnRows(['igsns', 'pagination', 'landingPageSetupRunId'], true);
    const { selectable, contextCount } = useMemo(() => {
        const selectable = new Map<number, Igsn>();
        let contextCount = 0;
        for (const row of rows) {
            if (row.type !== 'sample') continue;
            if (row.sample.hierarchy?.context) contextCount++;
            else selectable.set(row.sample.id, row.sample);
        }
        return { selectable, contextCount };
    }, [rows]);
    const selectedIds = useMemo(() => new Set([...selection].filter((id) => selectable.has(id))), [selection, selectable]);

    const reviewLinkUnavailable =
        selectedIds.size > 100
            ? 'Select at most 100 samples to send review links.'
            : [...selectedIds].some((id) => selectable.get(id)?.publicstatus !== 'review' || !selectable.get(id)?.review_url)
              ? 'Every selected sample needs to be in Review with a saved preview link.'
              : undefined;

    // Update state when props change (after navigation)
    useEffect(() => {
        setSortState(initialSort || DEFAULT_SORT);
        setSearchQuery(initialSearch || '');
        setActiveFilters({
            contact: initialFilters?.contact,
            search: initialSearch || undefined,
            prefix: initialFilters?.prefix || undefined,
            status: initialFilters?.status || undefined,
            community_id: initialFilters?.community_id,
            without_community: initialFilters?.without_community || undefined,
        });
        setFilterOptions(initialFilterOptions);
        if (preserveSelection.current !== listScope) setSelectedIds(new Set());
        preserveSelection.current = null;
    }, [igsns, initialSort, initialSearch, initialFilters, initialFilterOptions, listScope]);

    useEffect(() => {
        setLastSetupRun(initialSetupRunId);
    }, [initialSetupRunId]);

    useEffect(() => {
        setPagination(initialPagination);
        setTotalCount(initialTotalCount);
    }, [initialPagination, initialTotalCount]);

    useEffect(() => {
        setIgsnRegistrationRun(initialIgsnRegistrationRun ?? null);
    }, [initialIgsnRegistrationRun]);

    const handleExport = useCallback(async (igsn: Igsn, format: 'json' | 'jsonld') => {
        const isLinkedData = format === 'jsonld';
        const label = isLinkedData ? 'JSON-LD' : 'DataCite JSON';
        const setExporting = isLinkedData ? setExportingJsonLdIgsns : setExportingIgsns;
        setExporting((previous) => new Set(previous).add(igsn.id));

        try {
            const response = await axios.get<Blob>(`/igsns/${igsn.id}/export/${format}`, {
                responseType: 'blob',
            });

            const blob = new Blob([response.data], { type: isLinkedData ? 'application/ld+json' : 'application/json' });
            const contentDisposition = response.headers['content-disposition'] as string | undefined;
            const filename = contentDisposition?.match(/filename="?([^"]+)"?/)?.[1] ?? `igsn-${igsn.igsn ?? `resource-${igsn.id}`}.${format}`;
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = filename;
            document.body.appendChild(link);
            link.click();

            document.body.removeChild(link);
            window.URL.revokeObjectURL(url);

            toast.success(`${label} exported successfully`);
        } catch (error) {
            const failureMessage = `Failed to export ${label}`;
            console.error(failureMessage, error);
            const response = isAxiosError(error) ? error.response : undefined;
            if (response?.status === 422) {
                const validationError = await parseValidationErrorFromBlob(response.data);
                if (validationError) {
                    setExportValidation({
                        errors: validationError.errors,
                        resourceId: igsn.id,
                        format: isLinkedData ? 'JSON-LD' : 'JSON',
                        schemaVersion: validationError.schema_version,
                    });
                    return;
                }
            }

            toast.error(await extractErrorMessageFromBlob(response?.data, failureMessage));
        } finally {
            setExporting((previous) => {
                const next = new Set(previous);
                next.delete(igsn.id);
                return next;
            });
        }
    }, []);

    const buildParams = useCallback(
        (
            overrides: {
                view?: IgsnsView;
                sort?: SortState<SortKey>;
                search?: string;
                page?: number;
                perPage?: number;
                filters?: IgsnFilterState;
            } = {},
        ) => {
            const sort = overrides.sort ?? sortState;
            const currentFilters = overrides.filters ?? activeFilters;
            const search = overrides.search ?? currentFilters.search ?? searchQuery;
            const params = new URLSearchParams();
            if (overrides.view || view === 'hierarchy' || new URLSearchParams(window.location.search).has('view')) {
                params.set('view', overrides.view ?? view);
            }
            if (currentFilters.contact) params.set('contact', currentFilters.contact);
            params.set('sort', sort.key);
            params.set('direction', sort.direction);
            if (search) {
                params.set('search', search);
            }
            if (currentFilters.prefix) {
                params.set('prefix', currentFilters.prefix);
            }
            if (currentFilters.status) {
                params.set('status', currentFilters.status);
            }
            if (currentFilters.without_community) {
                params.set('without_community', '1');
            } else if (currentFilters.community_id) {
                params.set('community_id', String(currentFilters.community_id));
            }
            if (overrides.page && overrides.page > 1) {
                params.set('page', String(overrides.page));
            }
            // Always carry the current page size so navigation never silently resets it.
            params.set('per_page', String(overrides.perPage ?? pagination.per_page));
            return params;
        },
        [sortState, searchQuery, activeFilters, pagination.per_page, view],
    );

    useEffect(() => {
        if (!initialPagination.filter_fingerprint || initialPagination.count_status === 'ready') {
            return;
        }

        const controller = new AbortController();
        const expectedFingerprint = initialPagination.filter_fingerprint;
        const params = new URLSearchParams({ per_page: String(initialPagination.per_page) });

        if (view === 'hierarchy') params.set('view', view);
        if (initialSearch) params.set('search', initialSearch);
        if (initialFilters.contact) params.set('contact', initialFilters.contact);
        if (initialFilters.prefix) params.set('prefix', initialFilters.prefix);
        if (initialFilters.status) params.set('status', initialFilters.status);
        if (initialFilters.without_community) {
            params.set('without_community', '1');
        } else if (initialFilters.community_id) {
            params.set('community_id', String(initialFilters.community_id));
        }

        void axios
            .get<IgsnCountResponse>('/igsns/count', { params, signal: controller.signal })
            .then(({ data }) => {
                if (controller.signal.aborted || data.filter_fingerprint !== expectedFingerprint) {
                    return;
                }

                setPagination((current) =>
                    current.filter_fingerprint === data.filter_fingerprint && current.per_page === initialPagination.per_page
                        ? {
                              ...current,
                              total: data.pagination_total ?? data.filtered_total,
                              last_page: data.last_page,
                              count_status: 'ready',
                          }
                        : current,
                );
                setTotalCount(data.inventory_total);
            })
            .catch((error: unknown) => {
                if (controller.signal.aborted || (isAxiosError(error) && error.code === 'ERR_CANCELED')) {
                    return;
                }

                setPagination((current) => (current.filter_fingerprint === expectedFingerprint ? { ...current, count_status: 'failed' } : current));
            });

        return () => controller.abort();
    }, [
        initialFilters.contact,
        initialFilters.community_id,
        initialFilters.prefix,
        initialFilters.status,
        initialFilters.without_community,
        initialPagination,
        initialSearch,
        view,
    ]);

    useEffect(() => {
        if (attemptedPreferenceRestoreRef.current || typeof window === 'undefined') {
            return;
        }

        attemptedPreferenceRestoreRef.current = true;

        const searchParams = new URLSearchParams(window.location.search);
        const storedView = readStoredIgsnsView();
        const shouldRestoreView = !searchParams.has('view') && storedView !== null && storedView !== view;
        const storedPageSize = readStoredIgsnsPageSize();
        const shouldRestorePageSize = !searchParams.has('per_page') && storedPageSize !== null && storedPageSize !== pagination.per_page;
        let restoredFilters: IgsnFilterState | null = null;

        if (window.location.pathname === '/igsns' && window.location.search === '') {
            const storedFilter = readStoredIgsnCommunityFilter();

            if (
                storedFilter?.type === 'community' &&
                !(filterOptions.communities ?? []).some((community) => community.id === storedFilter.communityId)
            ) {
                clearStoredIgsnCommunityFilter();
            } else if (storedFilter) {
                restoredFilters = storedIgsnCommunityFilterToState(storedFilter);
                setActiveFilters(restoredFilters);
            }
        }

        if (!shouldRestoreView && !shouldRestorePageSize && restoredFilters === null) {
            return;
        }

        const params = buildParams({
            ...(restoredFilters === null ? {} : { filters: restoredFilters, search: '' }),
            ...(shouldRestorePageSize ? { perPage: storedPageSize } : {}),
            ...(shouldRestoreView ? { view: storedView } : {}),
        });
        setIsNavigating(true);
        router.visit(`/igsns?${params.toString()}`, {
            preserveState: false,
            replace: true,
            onFinish: () => setIsNavigating(false),
        });
    }, [buildParams, filterOptions.communities, pagination.per_page, view]);

    const handleViewChange = (next: IgsnsView, search: string) => {
        persistIgsnsView(next);
        const params = buildParams({ view: next, search });
        setIsNavigating(true);
        router.visit(`/igsns?${params.toString()}`, {
            preserveState: false,
            onFinish: () => setIsNavigating(false),
        });
    };

    const handlePageChange = useCallback(
        (page: number) => {
            if (page < 1 || (pagination.last_page !== null && page > pagination.last_page) || page === pagination.current_page) {
                return;
            }

            const params = buildParams({ page });
            setIsNavigating(true);
            router.visit(`/igsns?${params.toString()}`, {
                preserveState: false,
                replace: true,
                onFinish: () => setIsNavigating(false),
            });
        },
        [buildParams, pagination.current_page, pagination.last_page],
    );

    const handlePageSizeChange = useCallback(
        (value: string) => {
            const pageSize = Number(value);
            if (!isIgsnsPageSize(pageSize) || pageSize === pagination.per_page) {
                return;
            }

            const previousUrl = new URL(window.location.href);
            if (!previousUrl.searchParams.get('per_page')) {
                previousUrl.searchParams.set('per_page', String(pagination.per_page));
            }

            const url = `/igsns?${buildParams({ page: 1, perPage: pageSize })}`;
            const target = new URL(url, previousUrl).href;
            const historyOptions = { preserveState: true, preserveScroll: true, preserveFlash: true };
            const finish = () => setIsNavigating(false);

            setIsNavigating(true);
            const restorePageSize = persistIgsnsPageSize(pageSize);
            // Commit the new URL before loading the rows so a browser reload requests the chosen size.
            router.replace({
                ...historyOptions,
                url,
                props: (props) => ({ ...props, refreshListingOnRestore: true }),
                onFinish: () => {
                    if (window.location.href !== target) {
                        finish();
                        return;
                    }

                    let failed = false;
                    const reportFailure = () => {
                        failed = true;
                        if (window.location.href === target) {
                            toast.error('Unable to change the IGSN page size. Please try again.');
                        }
                        return false;
                    };
                    router.visit(url, {
                        preserveState: false,
                        replace: true,
                        onError: reportFailure,
                        onHttpException: reportFailure,
                        onNetworkError: reportFailure,
                        onFinish: ({ cancelled, interrupted }) => {
                            if ((failed || cancelled || interrupted) && window.location.href === target) {
                                restorePageSize();
                                router.replace({
                                    ...historyOptions,
                                    url: `${previousUrl.pathname}${previousUrl.search}${previousUrl.hash}`,
                                    props: (props) => ({ ...props, refreshListingOnRestore: false }),
                                    onFinish: finish,
                                });
                            } else {
                                finish();
                            }
                        },
                    });
                },
            });
        },
        [buildParams, pagination.per_page],
    );

    const handleSortChange = useCallback(
        (key: SortKey) => {
            const newDirection = determineNextDirection(sortState, key);
            const newSort = { key, direction: newDirection };
            setSortState(newSort);

            const params = buildParams({ sort: newSort });
            setIsNavigating(true);
            router.visit(`/igsns?${params.toString()}`, {
                preserveState: false,
                replace: true,
                onFinish: () => setIsNavigating(false),
            });
        },
        [sortState, buildParams],
    );

    const handleFilterChange = useCallback(
        (newFilters: IgsnFilterState) => {
            setActiveFilters(newFilters);
            setSearchQuery(newFilters.search || '');
            persistIgsnCommunityFilter(newFilters);

            const params = buildParams({ filters: newFilters, search: newFilters.search || '' });
            setIsNavigating(true);
            router.visit(`/igsns?${params.toString()}`, {
                preserveState: false,
                replace: true,
                onFinish: () => setIsNavigating(false),
            });
        },
        [buildParams],
    );

    // Selection handlers for bulk actions
    const selectionLimitExceeded = selectable.size > MAX_SELECTED_IGSNS;
    const handleSelectAll = useCallback(
        (checked: boolean | 'indeterminate') => {
            // Only select all when explicitly checked (true), not for indeterminate state
            if (checked === true && !selectionLimitExceeded) {
                setSelectedIds(new Set(selectable.keys()));
            } else {
                setSelectedIds(new Set());
            }
        },
        [selectable, selectionLimitExceeded],
    );

    const handleSelectOne = (id: number, checked: boolean) => {
        setSelectedIds((previous) => {
            const next = new Set([...previous].filter((selected) => selectable.has(selected)));
            if (checked && selectable.has(id) && next.size < MAX_SELECTED_IGSNS) next.add(id);
            if (!checked) next.delete(id);
            return next;
        });
    };

    const handleToggleBranch = (row: IgsnSampleRow) => {
        if (row.open) {
            const index = rows.indexOf(row);
            const depth = row.continuation.length;
            const next = new Set(selectedIds);
            for (const descendant of rows.slice(index + 1)) {
                if (descendant.continuation.length <= depth) break;
                if (descendant.type === 'sample') next.delete(descendant.sample.id);
            }
            setSelectedIds(next);
        }
        toggleBranch(row);
    };

    const handleBulkDeleteClick = useCallback(() => {
        if (selectedIds.size === 0) return;
        setDeleteDialogOpen(true);
    }, [selectedIds]);

    const handleSetupLandingPage = useCallback((igsn: Igsn) => {
        setSelectedIgsnForLandingPage(igsn);
        setIsLandingPageModalOpen(true);
    }, []);

    const handleCloseLandingPageModal = useCallback(() => {
        setIsLandingPageModalOpen(false);
        setSelectedIgsnForLandingPage(null);
    }, []);

    const registerIgsns = useCallback(
        async (action: IgsnRegistrationAction, parentApproval?: string) => {
            if (registrationInProgress.current) return;
            registrationInProgress.current = true;
            setRegistrationAction(action);
            const batch = action.type === 'batch';
            try {
                if (!parentApproval && action.type !== 'update') {
                    const { data } = await axios.post<{ plan: IgsnRegistrationPlan }>('/igsns/registration-plan', { ids: action.ids });
                    if (batch && data.plan.requires_submission === false && data.plan.already_registered) {
                        toast.info(`0 to register. ${data.plan.already_registered} already registered.`);
                        setSelectedIds(new Set());
                        refreshIgsnRowsRef.current();
                        return;
                    }
                    if (data.plan.approval) {
                        setParentRegistration({ plan: data.plan, action });
                        return;
                    }
                }

                const endpoint = batch
                    ? '/igsns/batch-register'
                    : `/igsns/${action.ids[0]}/${action.type === 'update' ? 'update-metadata' : 'register'}`;
                const response = await axios.post<IgsnRegistrationResponse>(endpoint, {
                    ...(batch ? { ids: action.ids } : {}),
                    ...(parentApproval ? { parent_approval: parentApproval } : {}),
                });
                setParentRegistration(null);

                if (response.data.run) {
                    const skipped = response.data.run.already_registered ?? 0;
                    if (batch) {
                        setSelectedIds(new Set());
                        if (skipped > 0) refreshIgsnRowsRef.current();
                        if (skipped === response.data.run.total && skipped > 0) {
                            toast.info(`0 to register. ${skipped} already registered.`);
                            return;
                        }
                    }
                    setIgsnRegistrationRun(response.data.run);
                    setIsIgsnRegistrationRunModalOpen(true);
                    if (batch || parentApproval) {
                        const message = response.data.run.is_simulation
                            ? 'Preparing IGSN previews.'
                            : `${response.data.run.total - skipped} IGSN(s) queued for DataCite registration.`;
                        toast.success(skipped ? `${message} ${skipped} already registered.` : message);
                    }
                    return;
                }

                if (response.status === 202 || response.data.success !== true) {
                    toast.warning(response.data.message || 'DOI publication needs reconciliation. Resume registration to check the saved attempt.');
                } else {
                    const { doi, mode, updated } = response.data;
                    toast.success(updated ? `Metadata updated at DataCite (${mode})` : `IGSN registered at DataCite (${mode}): ${doi}`);
                }
                refreshIgsnRowsRef.current();
            } catch (error) {
                const data = isAxiosError<IgsnRegistrationError>(error) ? error.response?.data : undefined;
                if (data?.plan?.approval) {
                    setParentRegistration({ plan: data.plan, action });
                } else if (data?.errors?.parents?.length) {
                    setParentRegistration({ issues: Array.from(new Set(data.errors.parents)) });
                } else {
                    setParentRegistration(null);
                    toast.error(data?.message || (batch ? 'Batch registration failed.' : 'Failed to register IGSN at DataCite'));
                    if (data?.error === 'igsn_already_registered') refreshIgsnRowsRef.current();
                }
            } finally {
                registrationInProgress.current = false;
                setRegistrationAction(null);
            }
        },
        [setSelectedIds],
    );

    const handleBulkRegister = useCallback(() => {
        if (selectedIds.size === 0) return;

        void registerIgsns({ type: 'batch', ids: Array.from(selectedIds) });
    }, [registerIgsns, selectedIds]);

    const confirmParentRegistration = useCallback(() => {
        if (!parentRegistration || !('plan' in parentRegistration)) return;
        const { action, plan } = parentRegistration;
        if (!plan.approval) return;
        if (action.type === 'batch' && (action.ids.length !== selectedIds.size || action.ids.some((id) => !selectedIds.has(id)))) {
            setParentRegistration(null);
            handleBulkRegister();
            return;
        }
        void registerIgsns(action, plan.approval);
    }, [handleBulkRegister, parentRegistration, registerIgsns, selectedIds]);

    const handleRegistrationTerminal = useCallback(() => {
        refreshIgsnRowsRef.current(['igsns', 'pagination', 'igsnRegistrationRun', 'filterOptions']);
    }, []);

    const handleBulkDeleteConfirm = useCallback(() => {
        if (selectedIds.size === 0) return;

        setIsDeleting(true);
        const url = view === 'hierarchy' ? `/igsns/batch?${buildParams()}` : '/igsns/batch';
        router.delete(url, {
            data: { ids: Array.from(selectedIds) },
            onSuccess: () => {
                setDeleteDialogOpen(false);
                setSelectedIds(new Set());
                setIsDeleting(false);
            },
            onError: (errors) => {
                setIsDeleting(false);
                setDeleteDialogOpen(false);

                // Extract error message from Inertia errors object
                // Laravel may return 'ids' for array-level errors or 'ids.0', 'ids.1' for item-level errors
                let errorMessage = 'Failed to delete IGSNs. Please try again.';
                if (errors && typeof errors === 'object') {
                    if ('ids' in errors) {
                        errorMessage = errors.ids as string;
                    } else {
                        // Check for ids.* keys (e.g., ids.0, ids.1) from ids.* validation rule
                        const idsErrorKey = Object.keys(errors).find((key) => key.startsWith('ids.'));
                        if (idsErrorKey) {
                            errorMessage = errors[idsErrorKey] as string;
                        }
                    }
                }
                toast.error(errorMessage);
            },
        });
    }, [selectedIds, view, buildParams]);

    // Computed values for selection state
    const allSelected = selectable.size > 0 && selectedIds.size === selectable.size;
    const someSelected = selectedIds.size > 0 && selectedIds.size < selectable.size;

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title="IGSNs" />
            <div className="flex h-full flex-1 flex-col gap-4 overflow-x-auto rounded-xl p-4">
                <Card>
                    <CardHeader>
                        <div className="flex items-center justify-between">
                            <div>
                                <CardTitle>Physical Samples (IGSNs)</CardTitle>
                                <CardDescription>Manage physical sample metadata with International Generic Sample Numbers.</CardDescription>
                            </div>
                            {(canUpdateDataCiteLandingPageUrls || (canRegister && igsnRegistrationRun) || (canSetup && lastSetupRun)) && (
                                <div className="flex flex-wrap items-center gap-2">
                                    {canUpdateDataCiteLandingPageUrls && (
                                        <Button
                                            variant="outline"
                                            onClick={() => setIsDataCiteUrlUpdateModalOpen(true)}
                                            data-testid="igsns-datacite-url-update"
                                        >
                                            <DataCiteIcon className="mr-2 size-4" aria-hidden="true" />
                                            Update DataCite landing-page URLs
                                        </Button>
                                    )}
                                    {canRegister && igsnRegistrationRun && (
                                        <Button
                                            variant="outline"
                                            onClick={() => setIsIgsnRegistrationRunModalOpen(true)}
                                            data-testid="igsns-registration-progress"
                                        >
                                            <CloudUpload className="mr-2 size-4" />
                                            View registration progress
                                        </Button>
                                    )}
                                    {canSetup && lastSetupRun && (
                                        <Button
                                            variant="outline"
                                            onClick={() => {
                                                setWatchedSetupRun(lastSetupRun);
                                                setShowSetupProgress(true);
                                            }}
                                        >
                                            View setup progress
                                        </Button>
                                    )}
                                </div>
                            )}
                        </div>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-4">
                            {/* Filters (Search + Prefix + Status) */}
                            <IgsnFilters
                                contactSelection={contactSelection}
                                filters={activeFilters}
                                onFilterChange={handleFilterChange}
                                view={view}
                                onViewChange={handleViewChange}
                                filterOptions={filterOptions}
                                resultCount={unit === 'roots' ? totalCount : pagination.total}
                                totalCount={totalCount}
                                countStatus={pagination.count_status}
                                isLoading={isNavigating}
                            />

                            {selectionLimitExceeded && (
                                <Alert>
                                    <AlertDescription>
                                        Select up to {MAX_SELECTED_IGSNS.toLocaleString('en-US')} samples individually, or collapse branches to use
                                        Select all.
                                    </AlertDescription>
                                </Alert>
                            )}

                            {/* Bulk Actions Toolbar */}
                            <BulkActionsToolbar
                                selectedCount={selectedIds.size}
                                onDelete={handleBulkDeleteClick}
                                onReviewCitations={() => setCitationReviewIds([...selectedIds])}
                                onRegister={canRegister ? handleBulkRegister : undefined}
                                onSetupLandingPages={canSetup ? () => setSetupIds([...selectedIds]) : undefined}
                                onAssignCommunity={() => setCommunityTargets([...selectable.values()].filter((igsn) => selectedIds.has(igsn.id)))}
                                onSendReviewLinks={canSendReviewLinks ? () => setReviewLinkDialogOpen(true) : undefined}
                                reviewLinkUnavailable={reviewLinkUnavailable}
                                canDelete={canDelete}
                                isDeleting={isDeleting}
                                isRegistering={registrationAction !== null}
                            />

                            {igsns.length === 0 ? (
                                <Alert>
                                    <AlertDescription>No IGSNs found. Upload a CSV file from the Dashboard to add physical samples.</AlertDescription>
                                </Alert>
                            ) : (
                                <Table containerClassName="max-h-[calc(100vh-350px)] rounded-md border">
                                    <TableHeader className="sticky top-0 z-10 bg-background">
                                        <TableRow>
                                            <TableHead className="w-12">
                                                <Checkbox
                                                    checked={allSelected}
                                                    indeterminate={someSelected}
                                                    disabled={selectable.size === 0 || selectionLimitExceeded}
                                                    onCheckedChange={handleSelectAll}
                                                    aria-label="Select all"
                                                />
                                            </TableHead>
                                            <TableHead className="w-32">Actions</TableHead>
                                            <SortableTableHeader<SortKey>
                                                label="IGSN"
                                                sortKey="igsn"
                                                sortState={sortState}
                                                onSort={handleSortChange}
                                                className={unit === 'samples' ? 'w-48' : 'w-[17rem] min-w-60'}
                                            />
                                            <SortableTableHeader<SortKey>
                                                label="Title"
                                                sortKey="title"
                                                sortState={sortState}
                                                onSort={handleSortChange}
                                                className="min-w-[250px]"
                                            />
                                            <SortableTableHeader<SortKey>
                                                label="Sample Type"
                                                sortKey="sample_type"
                                                sortState={sortState}
                                                onSort={handleSortChange}
                                                className="w-36"
                                            />
                                            <SortableTableHeader<SortKey>
                                                label="Material"
                                                sortKey="material"
                                                sortState={sortState}
                                                onSort={handleSortChange}
                                                className="w-36"
                                            />
                                            <SortableTableHeader<SortKey>
                                                label="Collection Date"
                                                sortKey="collection_date"
                                                sortState={sortState}
                                                onSort={handleSortChange}
                                                className="w-40"
                                                defaultDirection="desc"
                                            />
                                            <SortableTableHeader<SortKey>
                                                label="Status"
                                                sortKey="publicstatus"
                                                sortState={sortState}
                                                onSort={handleSortChange}
                                                className="w-28"
                                            />
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {rows.map((row) => {
                                            if (row.type === 'branch') {
                                                const parentLabel = row.parent.igsn || row.parent.title;
                                                return (
                                                    <TableRow key={`branch-${row.parent.id}`} className="bg-muted/25">
                                                        <TableCell colSpan={2} />
                                                        <TableCell colSpan={6}>
                                                            <div className="flex items-center gap-2 text-muted-foreground">
                                                                <IgsnBranchIndent depth={row.continuation.length} />
                                                                {row.state === 'loading' && (
                                                                    <span role="status" className="inline-flex items-center gap-2">
                                                                        <Spinner size="sm" /> Loading children…
                                                                    </span>
                                                                )}
                                                                {row.state === 'empty' && <span role="status">No children available.</span>}
                                                                {row.state === 'error' && <span role="status">Could not load children.</span>}
                                                                {(row.state === 'more' || row.state === 'error') && (
                                                                    <Button
                                                                        type="button"
                                                                        variant="outline"
                                                                        size="sm"
                                                                        disabled={isNavigating}
                                                                        aria-label={`${row.state === 'error' ? 'Retry loading' : 'Load more'} children of ${parentLabel}`}
                                                                        onClick={() => loadChildren(row.parent.id)}
                                                                    >
                                                                        {row.state === 'error' ? 'Retry' : 'Load more'}
                                                                    </Button>
                                                                )}
                                                            </div>
                                                        </TableCell>
                                                    </TableRow>
                                                );
                                            }

                                            const igsn = row.sample;
                                            const context = igsn.hierarchy?.context;
                                            return (
                                                <TableRow
                                                    key={igsn.id}
                                                    className={cn(
                                                        unit === 'samples' && igsn.parent_resource_id && 'bg-muted/30',
                                                        unit === 'roots' &&
                                                            row.continuation.length === 0 &&
                                                            !!igsn.hierarchy?.child_count &&
                                                            'bg-muted/60',
                                                        unit === 'matches' && (context ? 'bg-muted/40' : 'bg-blue-50 dark:bg-blue-950/40'),
                                                    )}
                                                    data-state={selectedIds.has(igsn.id) ? 'selected' : undefined}
                                                >
                                                    <TableCell>
                                                        {!context && (
                                                            <Checkbox
                                                                checked={selectedIds.has(igsn.id)}
                                                                disabled={!selectedIds.has(igsn.id) && selectedIds.size >= MAX_SELECTED_IGSNS}
                                                                onCheckedChange={(checked) => handleSelectOne(igsn.id, checked === true)}
                                                                aria-label={`Select ${igsn.igsn || igsn.title}`}
                                                            />
                                                        )}
                                                    </TableCell>
                                                    <TableCell>
                                                        {!context && (
                                                            <div className="flex items-center gap-0.5">
                                                                {igsn.can_export_datacite && (
                                                                    <>
                                                                        <Tooltip>
                                                                            <TooltipTrigger asChild>
                                                                                <Button
                                                                                    variant="ghost"
                                                                                    size="icon"
                                                                                    className="size-8"
                                                                                    onClick={() => void handleExport(igsn, 'json')}
                                                                                    disabled={exportingIgsns.has(igsn.id)}
                                                                                    aria-label="Export as DataCite JSON"
                                                                                >
                                                                                    <FileJson className="size-4" />
                                                                                </Button>
                                                                            </TooltipTrigger>
                                                                            <TooltipContent>Export as DataCite JSON</TooltipContent>
                                                                        </Tooltip>
                                                                        <Tooltip>
                                                                            <TooltipTrigger asChild>
                                                                                <Button
                                                                                    variant="ghost"
                                                                                    size="icon"
                                                                                    className="size-8"
                                                                                    onClick={() => void handleExport(igsn, 'jsonld')}
                                                                                    disabled={exportingJsonLdIgsns.has(igsn.id)}
                                                                                    aria-label="Export as JSON-LD"
                                                                                >
                                                                                    <Braces className="size-4" />
                                                                                </Button>
                                                                            </TooltipTrigger>
                                                                            <TooltipContent>Export as JSON-LD (Linked Data)</TooltipContent>
                                                                        </Tooltip>
                                                                    </>
                                                                )}
                                                                <Tooltip>
                                                                    <TooltipTrigger asChild>
                                                                        <Button
                                                                            variant="ghost"
                                                                            size="icon"
                                                                            className="size-8"
                                                                            onClick={() => handleSetupLandingPage(igsn)}
                                                                            aria-label="Setup Landing Page"
                                                                        >
                                                                            <Globe className="size-4" />
                                                                        </Button>
                                                                    </TooltipTrigger>
                                                                    <TooltipContent>Setup Landing Page</TooltipContent>
                                                                </Tooltip>
                                                                <Tooltip>
                                                                    <TooltipTrigger asChild>
                                                                        <Button
                                                                            variant="ghost"
                                                                            size="icon"
                                                                            className="size-8"
                                                                            onClick={() => setCommunityTargets([igsn])}
                                                                            aria-label="Assign Community"
                                                                        >
                                                                            <Users className="size-4" />
                                                                        </Button>
                                                                    </TooltipTrigger>
                                                                    <TooltipContent>Assign Community</TooltipContent>
                                                                </Tooltip>
                                                                {canRegister && (
                                                                    <Tooltip>
                                                                        <TooltipTrigger asChild>
                                                                            <span tabIndex={0} className="inline-flex">
                                                                                <Button
                                                                                    variant="ghost"
                                                                                    size="icon"
                                                                                    className="size-8"
                                                                                    onClick={() =>
                                                                                        void registerIgsns({
                                                                                            type: isMetadataUpdate(igsn) ? 'update' : 'single',
                                                                                            ids: [igsn.id],
                                                                                        })
                                                                                    }
                                                                                    disabled={!igsn.has_landing_page || registrationAction !== null}
                                                                                    aria-label={
                                                                                        isMetadataUpdate(igsn)
                                                                                            ? 'Update Metadata at DataCite'
                                                                                            : 'Register at DataCite'
                                                                                    }
                                                                                >
                                                                                    {registrationAction &&
                                                                                    registrationAction.type !== 'batch' &&
                                                                                    registrationAction.ids[0] === igsn.id ? (
                                                                                        <Spinner size="sm" />
                                                                                    ) : isMetadataUpdate(igsn) ? (
                                                                                        <RefreshCw className="size-4" />
                                                                                    ) : (
                                                                                        <CloudUpload className="size-4" />
                                                                                    )}
                                                                                </Button>
                                                                            </span>
                                                                        </TooltipTrigger>
                                                                        <TooltipContent>
                                                                            {!igsn.has_landing_page
                                                                                ? 'Set up a landing page first'
                                                                                : isMetadataUpdate(igsn)
                                                                                  ? 'Update Metadata at DataCite'
                                                                                  : 'Register at DataCite'}
                                                                        </TooltipContent>
                                                                    </Tooltip>
                                                                )}
                                                            </div>
                                                        )}
                                                    </TableCell>
                                                    <TableCell className={unit === 'samples' ? 'font-mono text-sm' : 'relative'}>
                                                        {unit === 'samples' ? (
                                                            <>
                                                                {igsn.parent_resource_id && <span className="mr-2 text-muted-foreground">└</span>}
                                                                {igsn.igsn || '-'}
                                                            </>
                                                        ) : (
                                                            <IgsnHierarchyCell
                                                                row={row}
                                                                filtered={unit === 'matches'}
                                                                disabled={isNavigating}
                                                                onToggle={() => handleToggleBranch(row)}
                                                            />
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="max-w-[350px] break-words whitespace-normal">{igsn.title}</TableCell>
                                                    <TableCell>{igsn.sample_type || '-'}</TableCell>
                                                    <TableCell>{igsn.material || '-'}</TableCell>
                                                    <TableCell>
                                                        {(() => {
                                                            const { start, end } = formatDateRange(igsn.collection_date);
                                                            return (
                                                                <div className="text-sm">
                                                                    <div>{start}</div>
                                                                    {end && <div>{end}</div>}
                                                                </div>
                                                            );
                                                        })()}
                                                    </TableCell>
                                                    <TableCell>
                                                        <div className="flex flex-col items-start gap-1">
                                                            <WorkflowStatusBadge
                                                                status={igsn.publicstatus}
                                                                doi={igsn.published_doi}
                                                                previewUrl={canSendReviewLinks ? igsn.review_url : null}
                                                            />
                                                            {igsn.upload_error_message && (
                                                                <span className="text-xs text-destructive">{igsn.upload_error_message}</span>
                                                            )}
                                                            {igsn.collector_review && (
                                                                <CollectorReviewDialog
                                                                    sampleId={igsn.id}
                                                                    collector={igsn.collector_review}
                                                                    onSaved={handleRegistrationTerminal}
                                                                />
                                                            )}
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                            );
                                        })}
                                    </TableBody>
                                </Table>
                            )}

                            {/* Pagination */}
                            {(igsns.length > 0 || pagination.current_page > 1) && (
                                <div className="flex flex-col gap-4 px-2 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
                                    <span className="flex-1">{paginationSummary(pagination, unit, totalCount, contextCount)}</span>
                                    <div className="flex flex-wrap items-center gap-4 sm:justify-end">
                                        <div className="flex items-center gap-2">
                                            <span className="font-medium text-foreground">{PAGE_SIZE_LABEL[unit]}</span>
                                            <Select value={String(pagination.per_page)} onValueChange={handlePageSizeChange} disabled={isNavigating}>
                                                <SelectTrigger className="h-8 w-[80px]" aria-label={PAGE_SIZE_LABEL[unit]}>
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent side="top">
                                                    {IGSNS_PAGE_SIZE_OPTIONS.map((pageSize) => (
                                                        <SelectItem key={pageSize} value={String(pageSize)}>
                                                            {pageSize}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <span className="min-w-24 text-center font-medium text-foreground">
                                            Page {pagination.current_page}
                                            {pagination.last_page === null ? '' : ` of ${pagination.last_page}`}
                                        </span>
                                        <div className="flex items-center gap-2">
                                            <Button
                                                variant="outline"
                                                size="icon"
                                                className="hidden size-8 sm:inline-flex"
                                                onClick={() => handlePageChange(1)}
                                                disabled={isNavigating || pagination.current_page === 1}
                                                aria-label="Go to first page"
                                            >
                                                <ChevronsLeft className="size-4" />
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="icon"
                                                className="size-8"
                                                onClick={() => handlePageChange(pagination.current_page - 1)}
                                                disabled={isNavigating || pagination.current_page === 1}
                                                aria-label="Go to previous page"
                                            >
                                                <ChevronLeft className="size-4" />
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="icon"
                                                className="size-8"
                                                onClick={() => handlePageChange(pagination.current_page + 1)}
                                                disabled={isNavigating || !pagination.has_more}
                                                aria-label="Go to next page"
                                            >
                                                <ChevronRight className="size-4" />
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="icon"
                                                className="hidden size-8 sm:inline-flex"
                                                onClick={() => pagination.last_page !== null && handlePageChange(pagination.last_page)}
                                                disabled={
                                                    isNavigating || pagination.last_page === null || pagination.current_page === pagination.last_page
                                                }
                                                aria-label="Go to last page"
                                            >
                                                <ChevronsRight className="size-4" />
                                            </Button>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Delete Confirmation Dialog */}
            <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete {selectedIds.size === 1 ? 'IGSN' : 'IGSNs'}</AlertDialogTitle>
                        <AlertDialogDescription>
                            Are you sure you want to delete {selectedIds.size} {selectedIds.size === 1 ? 'IGSN' : 'IGSNs'}? This action cannot be
                            undone.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <ResourceFeedbackButton
                            resourceId={selectedIds.size === 1 ? selectedIds.values().next().value : undefined}
                            disabled={isDeleting}
                        />
                        <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={handleBulkDeleteConfirm}
                            disabled={isDeleting}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                            {isDeleting ? 'Deleting...' : 'Delete'}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {exportValidation && (
                <ValidationErrorModal
                    open
                    onOpenChange={(open) => !open && setExportValidation(null)}
                    errors={exportValidation.errors}
                    resourceType="IGSN"
                    format={exportValidation.format}
                    schemaVersion={exportValidation.schemaVersion}
                    feedbackAction={<ResourceFeedbackButton resourceId={exportValidation.resourceId} />}
                />
            )}

            {communityTargets && (
                <IgsnCommunityDialog
                    igsns={communityTargets}
                    igsnCommunities={filterOptions.communities ?? []}
                    onClose={() => setCommunityTargets(null)}
                    onAssigned={() => {
                        setCommunityTargets(null);
                        refreshIgsnRows(['igsns', 'pagination', 'filterOptions'], true);
                    }}
                />
            )}
            {canSetup && setupIds && (
                <IgsnLandingPageSetupDialog
                    ids={setupIds}
                    onClose={() => setSetupIds(null)}
                    onStarted={(id) => {
                        setLastSetupRun(id);
                        setWatchedSetupRun(id);
                        setSetupIds(null);
                        setShowSetupProgress(true);
                    }}
                />
            )}
            {canSetup && watchedSetupRun && (
                <IgsnLandingPageSetupProgress
                    key={watchedSetupRun}
                    runId={watchedSetupRun}
                    open={showSetupProgress}
                    onClose={() => setShowSetupProgress(false)}
                    onTerminal={refreshAfterSetup}
                />
            )}
            {/* IGSN Landing Page Setup Modal */}
            {selectedIgsnForLandingPage && (
                <SetupIgsnLandingPageModal
                    resource={{
                        id: selectedIgsnForLandingPage.id,
                        doi: selectedIgsnForLandingPage.igsn,
                        title: selectedIgsnForLandingPage.title,
                    }}
                    isOpen={isLandingPageModalOpen}
                    onClose={handleCloseLandingPageModal}
                    onSuccess={handleRegistrationTerminal}
                />
            )}

            {canUpdateDataCiteLandingPageUrls && (
                <DataCiteUrlUpdateModal
                    scope="igsns"
                    open={isDataCiteUrlUpdateModalOpen}
                    onOpenChange={setIsDataCiteUrlUpdateModalOpen}
                    initialRun={dataCiteUrlUpdateRun}
                />
            )}
            {canRegister && (
                <IgsnParentRegistrationDialog
                    plan={parentRegistration && 'plan' in parentRegistration ? parentRegistration.plan : undefined}
                    issues={parentRegistration && 'issues' in parentRegistration ? parentRegistration.issues : undefined}
                    submitting={registrationAction !== null}
                    onCancel={() => setParentRegistration(null)}
                    onConfirm={confirmParentRegistration}
                />
            )}
            {canRegister && (
                <IgsnRegistrationRunModal
                    key={igsnRegistrationRun?.id}
                    open={isIgsnRegistrationRunModalOpen}
                    onOpenChange={setIsIgsnRegistrationRunModalOpen}
                    initialRun={igsnRegistrationRun}
                    onRunChange={setIgsnRegistrationRun}
                    onTerminal={handleRegistrationTerminal}
                />
            )}
            {canSendReviewLinks && (
                <ReviewLinkDialog
                    reviewLinkEmailKind={reviewLinkDialogOpen && !reviewLinkUnavailable ? 'invitation' : null}
                    selectedResourceIds={[...selectedIds]}
                    isSendingReviewLinks={sendingReviewLinks}
                    setIsSendingReviewLinks={setSendingReviewLinks}
                    onClose={() => setReviewLinkDialogOpen(false)}
                    onQueued={() => setSelectedIds(new Set())}
                />
            )}
            {citationReviewIds && <CitationLabelReviewDialog ids={citationReviewIds} onClose={() => setCitationReviewIds(null)} />}
        </AppLayout>
    );
}

IgsnsPage.layout = null;

export default IgsnsPage;

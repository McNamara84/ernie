import { Head, router, usePage } from '@inertiajs/react';
import { Filter, List, Map as MapIcon, MapPin, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { PortalFilters } from '@/components/portal/PortalFilters';
import { PortalMap } from '@/components/portal/PortalMap';
import { PortalResultList } from '@/components/portal/PortalResultList';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useNavigationStatus } from '@/hooks/use-navigation-status';
import { usePortalFilters } from '@/hooks/use-portal-filters';
import { usePortalNavigation } from '@/hooks/use-portal-navigation';
import { usePortalPagination } from '@/hooks/use-portal-pagination';
import PortalLayout from '@/layouts/portal-layout';
import { formatNumber } from '@/lib/format';
import { buildPortalFilterUrl } from '@/lib/portal-filter-url';
import { isPortalWorld, PORTAL_WORLD_BOUNDS, portalBoundsKey } from '@/lib/portal-map-bounds';
import { cn } from '@/lib/utils';
import type { GeoBounds, PortalPageProps, TemporalFilterValue } from '@/types/portal';

const STORAGE_KEY_COLLAPSED = 'portal-map-collapsed';
const STORAGE_KEY_LAYOUT = 'portal-panel-layout';
const DEFAULT_RESULTS_SIZE = 55;
const DEFAULT_MAP_SIZE = 45;
const DESKTOP_QUERY = '(min-width: 1280px)';

export default function Portal({
    portal,
    mapConfig,
    resources,
    pagination,
    filters: serverFilters,
    sorting,
    thesaurusFacets = [],
    igsnFacets = null,
    temporalRange,
    resourceTypeFacets,
    communityFacets,
}: PortalPageProps) {
    const { url } = usePage();
    const { navigate, retry, remaining } = usePortalNavigation(url);
    const filters = useMemo(() => {
        if (serverFilters.mapFilterEnabled !== undefined) return serverFilters;
        const enabled = new URL(url, 'http://localhost').searchParams.get('map_filter') !== '0';
        const bounds = enabled && serverFilters.bounds && !isPortalWorld(serverFilters.bounds) ? serverFilters.bounds : null;
        return { ...serverFilters, mapFilterEnabled: enabled, bounds };
    }, [serverFilters, url]);
    const geoFilterEnabled = filters.mapFilterEnabled !== false;
    const isDesktop = useMediaQuery(DESKTOP_QUERY);
    const [isFilterCollapsed, setIsFilterCollapsed] = useState(false);
    const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
    const [mobileView, setMobileView] = useState<'results' | 'map'>('results');
    const [searchDraft, setSearchDraft] = useState(filters.query ?? '');
    const { pagination: resolvedPagination, retryCount } = usePortalPagination(portal.basePath, pagination);
    const { isNavigating: isRefreshing } = useNavigationStatus('results');

    useEffect(() => setSearchDraft(filters.query ?? ''), [filters.query]);
    useEffect(() => {
        if (isDesktop) setIsFilterDrawerOpen(false);
    }, [isDesktop]);

    const [isMapCollapsed, setIsMapCollapsed] = useState(() => {
        if (typeof window === 'undefined') return false;
        return localStorage.getItem(STORAGE_KEY_COLLAPSED) === 'true';
    });
    const [panelSizes, setPanelSizes] = useState<{ results: number; map: number }>(() => {
        if (typeof window === 'undefined') return { results: DEFAULT_RESULTS_SIZE, map: DEFAULT_MAP_SIZE };
        const saved = localStorage.getItem(STORAGE_KEY_LAYOUT);
        if (!saved) return { results: DEFAULT_RESULTS_SIZE, map: DEFAULT_MAP_SIZE };

        try {
            const parsed = JSON.parse(saved) as { results?: number; map?: number };
            return { results: parsed.results ?? DEFAULT_RESULTS_SIZE, map: parsed.map ?? DEFAULT_MAP_SIZE };
        } catch {
            return { results: DEFAULT_RESULTS_SIZE, map: DEFAULT_MAP_SIZE };
        }
    });

    useEffect(() => localStorage.setItem(STORAGE_KEY_COLLAPSED, String(isMapCollapsed)), [isMapCollapsed]);

    const handleLayoutChanged = useCallback((layout: { [panelId: string]: number }) => {
        const next = { results: layout.results ?? DEFAULT_RESULTS_SIZE, map: layout.map ?? DEFAULT_MAP_SIZE };
        setPanelSizes(next);
        localStorage.setItem(STORAGE_KEY_LAYOUT, JSON.stringify(next));
    }, []);

    const {
        setSearch,
        setType,
        setCommunity,
        setKeywords,
        setFreeKeywords,
        setSearchAndKeywords,
        setThesaurusKeywords,
        setSampleTypes,
        setMaterials,
        setClassifications,
        setGeologicalAges,
        setGeologicalUnits,
        setBounds,
        setMapFilterEnabled,
        setTemporal,
        setPublicationYears,
        setSort,
        clearFilters,
        clearTopic,
        hasActiveFilters,
    } = usePortalFilters({ filters, currentPage: pagination.current_page, basePath: portal.basePath, perPage: pagination.per_page, navigate });
    const hasLegacyKeywordFilters =
        filters.keywords.length > 0 && (filters.freeKeywords?.length ?? 0) === 0 && (filters.thesaurusKeywords?.length ?? 0) === 0;
    const selectedKeywordValues = useMemo(
        () => (hasLegacyKeywordFilters ? filters.keywords : (filters.freeKeywords ?? [])),
        [filters.freeKeywords, filters.keywords, hasLegacyKeywordFilters],
    );

    const [temporalFilterEnabled, setTemporalFilterEnabled] = useState(() => filters.temporal !== null);
    const [viewportSearch, setViewportSearch] = useState<string | null>(null);
    const [mapViewRevision, setMapViewRevision] = useState(0);
    const [publicationYearFormRevision, setPublicationYearFormRevision] = useState(0);
    const [geoCount, setGeoCount] = useState(0);
    const viewportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => setTemporalFilterEnabled(filters.temporal !== null), [filters.temporal]);

    const cancelViewportUpdate = useCallback(() => {
        if (viewportTimerRef.current !== null) clearTimeout(viewportTimerRef.current);
        viewportTimerRef.current = null;
    }, []);

    useEffect(() => {
        setViewportSearch(null);
        if (!geoFilterEnabled) cancelViewportUpdate();
    }, [cancelViewportUpdate, filters, geoFilterEnabled]);

    const handleViewportChange = useCallback(
        (bounds: GeoBounds) => {
            cancelViewportUpdate();
            if (!geoFilterEnabled || (isRefreshing && viewportSearch === null)) return;
            const key = portalBoundsKey(bounds);
            if (key === (viewportSearch ?? portalBoundsKey(filters.bounds ?? PORTAL_WORLD_BOUNDS))) return;
            viewportTimerRef.current = setTimeout(() => {
                viewportTimerRef.current = null;
                setViewportSearch(key);
                setBounds(bounds);
            }, 500);
        },
        [cancelViewportUpdate, filters.bounds, geoFilterEnabled, isRefreshing, setBounds, viewportSearch],
    );

    useEffect(() => {
        const cancelPendingPan = () => {
            if (viewportTimerRef.current !== null) {
                cancelViewportUpdate();
                setMapViewRevision((revision) => revision + 1);
            }
        };
        const unsubscribe = router.on('before', cancelPendingPan);
        const restoreHistory = () => {
            cancelViewportUpdate();
            setViewportSearch(null);
            // A pan can have an in-flight request even after its debounce timer has fired.
            setMapViewRevision((revision) => revision + 1);
        };
        window.addEventListener('popstate', restoreHistory);
        return () => {
            unsubscribe();
            window.removeEventListener('popstate', restoreHistory);
            cancelViewportUpdate();
        };
    }, [cancelViewportUpdate]);

    const handleGeoFilterToggle = useCallback(
        (enabled: boolean) => {
            cancelViewportUpdate();
            setViewportSearch(null);
            setMapFilterEnabled(enabled);
        },
        [cancelViewportUpdate, setMapFilterEnabled],
    );

    const handleBoundsChange = useCallback(
        (bounds: GeoBounds | null) => {
            cancelViewportUpdate();
            setViewportSearch(null);
            if (portalBoundsKey(bounds ?? PORTAL_WORLD_BOUNDS) === portalBoundsKey(filters.bounds ?? PORTAL_WORLD_BOUNDS)) {
                setMapViewRevision((revision) => revision + 1);
            }
            setBounds(bounds);
        },
        [cancelViewportUpdate, filters.bounds, setBounds],
    );

    const handleTemporalChange = useCallback((temporal: TemporalFilterValue | null) => setTemporal(temporal), [setTemporal]);

    const handleKeywordChange = useCallback(
        (keywords: string[]) => (hasLegacyKeywordFilters ? setKeywords(keywords) : setFreeKeywords(keywords)),
        [hasLegacyKeywordFilters, setFreeKeywords, setKeywords],
    );

    const handleKeywordSelect = useCallback(
        (keyword: string) => {
            const nextKeywords = selectedKeywordValues.includes(keyword) ? selectedKeywordValues : [...selectedKeywordValues, keyword];
            setSearchDraft('');
            setSearchAndKeywords('', nextKeywords, hasLegacyKeywordFilters);
        },
        [hasLegacyKeywordFilters, selectedKeywordValues, setSearchAndKeywords],
    );

    const handleClearAllFilters = useCallback(() => {
        cancelViewportUpdate();
        setViewportSearch(null);
        if (geoFilterEnabled && filters.bounds === null) setMapViewRevision((revision) => revision + 1);
        setTemporalFilterEnabled(false);
        // Also empty years that were entered but not applied.
        setPublicationYearFormRevision((revision) => revision + 1);
        setSearchDraft('');
        clearFilters();
    }, [cancelViewportUpdate, clearFilters, filters.bounds, geoFilterEnabled]);

    const handlePageChange = useCallback(
        (page: number) =>
            navigate(
                buildPortalFilterUrl(filters, portal.basePath),
                { page, per_page: pagination.per_page },
                { preserveState: true, preserveScroll: false },
            ),
        [filters, pagination.per_page, portal.basePath, navigate],
    );

    const handlePageSizeChange = (perPage: number) => {
        navigate(
            buildPortalFilterUrl(filters, portal.basePath),
            { per_page: perPage },
            {
                preserveState: true,
                preserveScroll: false,
                onSuccess: () => {
                    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
                    try {
                        document.cookie = `portal_page_size=${perPage}; Path=${portal.basePath}; Max-Age=${365 * 24 * 60 * 60}; SameSite=Lax${secure}`;
                    } catch {
                        // The URL carries the selected size when cookie storage is unavailable.
                    }
                },
            },
        );
    };

    const sharedFilterProps = {
        basePath: portal.basePath,
        filters,
        searchValue: searchDraft,
        onSearchValueChange: setSearchDraft,
        onSearchChange: setSearch,
        onKeywordSelect: handleKeywordSelect,
        onTypeChange: setType,
        onCommunityChange: setCommunity,
        onKeywordsChange: handleKeywordChange,
        onThesaurusKeywordsChange: setThesaurusKeywords,
        onSampleTypesChange: setSampleTypes,
        onMaterialsChange: setMaterials,
        onClassificationsChange: setClassifications,
        onGeologicalAgesChange: setGeologicalAges,
        onGeologicalUnitsChange: setGeologicalUnits,
        onClearFilters: handleClearAllFilters,
        onClearTopic: clearTopic,
        hasActiveFilters,
        geoFormRevision: mapViewRevision,
        thesaurusFacets,
        igsnFacets,
        geoFilterEnabled,
        onGeoFilterToggle: handleGeoFilterToggle,
        onBoundsChange: handleBoundsChange,
        publicationYearFormRevision,
        onPublicationYearsChange: setPublicationYears,
        temporalRange,
        temporalFilterEnabled,
        onTemporalFilterToggle: setTemporalFilterEnabled,
        onTemporalChange: handleTemporalChange,
        resourceTypeFacets,
        communityFacets,
        showResourceTypeFilter: portal.showResourceTypeFilter,
    };

    const results = (
        <PortalResultList
            basePath={portal.basePath}
            resources={resources}
            pagination={resolvedPagination}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
            sorting={sorting}
            onSortChange={setSort}
            isLoading={isRefreshing}
            hasActiveFilters={hasActiveFilters}
            onClearFilters={handleClearAllFilters}
            onRetryCount={() => void retryCount()}
        />
    );

    const map = (
        <PortalMap
            basePath={portal.basePath}
            filters={filters}
            maxZoom={mapConfig.maxZoom}
            basemap={mapConfig.basemap}
            hideHeader
            geoFilterEnabled={geoFilterEnabled}
            onViewportChange={handleViewportChange}
            onLocationCountChange={setGeoCount}
            viewportSearch={viewportSearch}
            viewRevision={mapViewRevision}
        />
    );

    return (
        <PortalLayout portalKind={portal.kind}>
            <Head title={portal.title} />

            {retry && (
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-muted px-4 py-2 text-sm">
                    <p id="portal-navigation-error" role="alert">
                        Too many requests. The portal could not update your search results.
                    </p>
                    {remaining > 0 && (
                        <span>
                            Try again in {remaining} {remaining === 1 ? 'second' : 'seconds'}.
                        </span>
                    )}
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-describedby="portal-navigation-error"
                        disabled={remaining > 0}
                        onClick={retry}
                    >
                        Try again
                    </Button>
                </div>
            )}
            <div className="flex min-h-0 flex-1 overflow-hidden" data-testid="portal-workspace">
                {isDesktop ? (
                    <>
                        <PortalFilters
                            {...sharedFilterProps}
                            isCollapsed={isFilterCollapsed}
                            onToggleCollapse={() => setIsFilterCollapsed((collapsed) => !collapsed)}
                        />

                        <div className="flex min-w-0 flex-1 overflow-hidden">
                            <ResizablePanelGroup orientation="horizontal" className="h-full" onLayoutChanged={handleLayoutChanged}>
                                <ResizablePanel id="results" defaultSize={isMapCollapsed ? 100 : panelSizes.results} minSize={30}>
                                    <div className="flex h-full min-w-0 flex-col overflow-hidden">{results}</div>
                                </ResizablePanel>

                                {!isMapCollapsed && <ResizableHandle withHandle />}

                                {!isMapCollapsed && (
                                    <ResizablePanel id="map" defaultSize={panelSizes.map} minSize={20}>
                                        <div className="flex h-full min-w-0 flex-col border-l">
                                            <div className="flex h-12 shrink-0 items-center justify-between border-b px-4">
                                                <div className="flex min-w-0 items-center gap-2">
                                                    <MapIcon className="h-4 w-4 shrink-0" />
                                                    <span className="font-medium">Map</span>
                                                    <span className="truncate text-sm text-muted-foreground">
                                                        ({formatNumber(geoCount)} {geoCount === 1 ? 'location' : 'locations'})
                                                    </span>
                                                    {geoFilterEnabled && filters.bounds && (
                                                        <Badge variant="secondary" className="text-xs">
                                                            <MapPin className="mr-1 h-3 w-3" />
                                                            Spatial filter
                                                        </Badge>
                                                    )}
                                                </div>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={() => setIsMapCollapsed(true)}
                                                    title="Collapse map"
                                                    aria-label="Collapse map"
                                                >
                                                    <PanelRightClose className="h-4 w-4" />
                                                </Button>
                                            </div>
                                            <div className="min-h-0 flex-1">{map}</div>
                                        </div>
                                    </ResizablePanel>
                                )}
                            </ResizablePanelGroup>

                            {isMapCollapsed && (
                                <div className="flex w-12 shrink-0 flex-col items-center border-l">
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="mt-2"
                                        onClick={() => setIsMapCollapsed(false)}
                                        title="Show map"
                                        aria-label="Show map"
                                    >
                                        <PanelRightOpen className="h-4 w-4" />
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        className="h-auto w-full flex-1 rounded-none px-0 py-2 text-xs font-normal text-muted-foreground [writing-mode:vertical-lr]"
                                        onClick={() => setIsMapCollapsed(false)}
                                    >
                                        Show Map ({formatNumber(geoCount)})
                                    </Button>
                                </div>
                            )}
                        </div>
                    </>
                ) : (
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                        <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setIsFilterDrawerOpen(true)}
                                className="relative"
                                data-testid="portal-filter-drawer-trigger"
                            >
                                <Filter className="mr-1.5 h-4 w-4" /> Filters
                                {hasActiveFilters && (
                                    <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary" />
                                )}
                            </Button>
                            <div className="ml-auto flex rounded-md border p-0.5" aria-label="Portal view">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    aria-pressed={mobileView === 'results'}
                                    onClick={() => setMobileView('results')}
                                    className={cn('h-8', mobileView === 'results' && 'bg-muted')}
                                    data-testid="portal-mobile-results-tab"
                                >
                                    <List className="mr-1.5 h-4 w-4" /> Results
                                </Button>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    aria-pressed={mobileView === 'map'}
                                    onClick={() => setMobileView('map')}
                                    className={cn('h-8', mobileView === 'map' && 'bg-muted')}
                                    data-testid="portal-mobile-map-tab"
                                >
                                    <MapIcon className="mr-1.5 h-4 w-4" /> Map
                                </Button>
                            </div>
                        </div>

                        <Sheet open={isFilterDrawerOpen} onOpenChange={setIsFilterDrawerOpen}>
                            <SheetContent
                                side="left"
                                className="w-[min(92vw,20rem)] gap-0 p-0 sm:max-w-xs"
                                onEscapeKeyDown={(event) => {
                                    // The sheet receives Escape before the focused search field.
                                    if (event.target instanceof Element && event.target.matches('input[role="combobox"][aria-expanded="true"]')) {
                                        event.preventDefault();
                                    }
                                }}
                            >
                                <SheetHeader className="sr-only">
                                    <SheetTitle>Search filters</SheetTitle>
                                    <SheetDescription>Filter published datasets and samples.</SheetDescription>
                                </SheetHeader>
                                <PortalFilters
                                    {...sharedFilterProps}
                                    isCollapsed={false}
                                    onToggleCollapse={() => setIsFilterDrawerOpen(false)}
                                    showCollapseButton={false}
                                    className="w-full border-r-0"
                                />
                            </SheetContent>
                        </Sheet>

                        <div className="min-h-0 flex-1 overflow-hidden">
                            {mobileView === 'results' ? (
                                <div className="flex h-full flex-col" data-testid="portal-mobile-results-view">
                                    {results}
                                </div>
                            ) : (
                                <div className="h-full" data-testid="portal-mobile-map-view">
                                    {map}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </PortalLayout>
    );
}

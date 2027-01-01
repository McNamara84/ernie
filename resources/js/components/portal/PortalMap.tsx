import 'leaflet/dist/leaflet.css';

import L from 'leaflet';
import { ChevronDown, ChevronUp, Map as MapIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Polygon, Polyline, Popup, Rectangle, useMap } from 'react-leaflet';

import { type BasemapStatus, OpenFreeMapBasemap } from '@/components/maps/OpenFreeMapBasemap';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useMediaQuery } from '@/hooks/use-media-query';
import { usePortalMapClusterMembers } from '@/hooks/use-portal-map-cluster-members';
import { usePortalMapData } from '@/hooks/use-portal-map-data';
import { formatNumber } from '@/lib/format';
import { PORTAL_WORLD_BOUNDS, portalBoundsKey } from '@/lib/portal-map-bounds';
import { formatAuthorsShort, getMaterialCategoryStyle, getMaterialDisplayLabel, getPresentationShapePathOptions } from '@/lib/portal-map-config';
import { normalizeLongitude, unwrapLongitudeBounds, unwrapPathLongitudes } from '@/lib/portal-map-longitude';
import { normalizePortalMapMaxZoom, PORTAL_MAP_MIN_ZOOM } from '@/lib/portal-map-zoom';
import { cn } from '@/lib/utils';
import type { BasemapConfig } from '@/types/basemap';
import type {
    GeoBounds,
    PortalBasePath,
    PortalFilters,
    PortalMapClusterFeature,
    PortalMapFeature,
    PortalMapResourceFeature,
    PortalMapViewport,
} from '@/types/portal';

import { ClusterLayer } from './PortalMapCluster';
import { ClusterMembersLayer, ClusterMembersPanel } from './PortalMapClusterMembers';
import { PortalMapLegend } from './PortalMapLegend';

interface PortalMapProps {
    basePath?: PortalBasePath;
    filters: PortalFilters;
    maxZoom: number;
    basemap: BasemapConfig;
    className?: string;
    hideHeader?: boolean;
    geoFilterEnabled?: boolean;
    onViewportChange?: (bounds: GeoBounds) => void;
    onLocationCountChange?: (count: number) => void;
    viewportSearch?: string | null;
    viewRevision?: number;
}

const VIEWPORT_RESIZE_DEBOUNCE_MS = 250;
const PORTAL_MAP_WIDE_LAYOUT_QUERY = '(min-width: 1536px)';
const PORTAL_MAP_MIN_LATITUDE = -90;
const PORTAL_MAP_MAX_LATITUDE = 90;
const PORTAL_MAP_LONGITUDE_GUARD_HALF_SPAN = 180;
const WEB_MERCATOR_MAX_LATITUDE = 85.0511287798;

function LatitudeBoundsGuard() {
    const map = useMap();

    useEffect(() => {
        let isEnforcing = false;

        const enforceLatitudeBounds = () => {
            if (isEnforcing) return;

            const longitude = map.getCenter().lng;
            const bounds = L.latLngBounds(
                [PORTAL_MAP_MIN_LATITUDE, longitude - PORTAL_MAP_LONGITUDE_GUARD_HALF_SPAN],
                [PORTAL_MAP_MAX_LATITUDE, longitude + PORTAL_MAP_LONGITUDE_GUARD_HALF_SPAN],
            );

            isEnforcing = true;
            try {
                map.panInsideBounds(bounds, { animate: false });
            } finally {
                isEnforcing = false;
            }
        };

        map.on('move', enforceLatitudeBounds);
        enforceLatitudeBounds();

        return () => {
            map.off('move', enforceLatitudeBounds);
        };
    }, [map]);

    return null;
}

function MapResizeHandler({ skipFilterUpdate }: { skipFilterUpdate: React.RefObject<boolean> }) {
    const map = useMap();

    useEffect(() => {
        const container = map.getContainer();
        let rafId: number | null = null;

        const scheduleInvalidate = () => {
            if (rafId !== null) return;
            rafId = requestAnimationFrame(() => {
                rafId = null;
                skipFilterUpdate.current = true;
                try {
                    map.invalidateSize();
                } finally {
                    skipFilterUpdate.current = false;
                }
            });
        };

        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(scheduleInvalidate);
            observer.observe(container);
            return () => {
                observer.disconnect();
                if (rafId !== null) cancelAnimationFrame(rafId);
            };
        }

        window.addEventListener('resize', scheduleInvalidate);
        return () => {
            window.removeEventListener('resize', scheduleInvalidate);
            if (rafId !== null) cancelAnimationFrame(rafId);
        };
    }, [map, skipFilterUpdate]);

    return null;
}

function ViewportTracker({
    onTechnicalViewport,
    onFilterViewport,
    skipFilterUpdate,
}: {
    onTechnicalViewport: (viewport: PortalMapViewport) => void;
    onFilterViewport?: (bounds: GeoBounds) => void;
    skipFilterUpdate: React.RefObject<boolean>;
}) {
    const map = useMap();
    const technicalRef = useRef(onTechnicalViewport);
    const filterRef = useRef(onFilterViewport);

    useEffect(() => {
        technicalRef.current = onTechnicalViewport;
        filterRef.current = onFilterViewport;
    }, [onTechnicalViewport, onFilterViewport]);

    useEffect(() => {
        let resizeTimer: number | null = null;
        let moving = false;

        const reportViewport = (updateFilter: boolean) => {
            const container = map.getContainer();
            if (container.clientWidth === 0 || container.clientHeight === 0) return;

            const mapBounds = map.getBounds();
            const longitudeSpan = mapBounds.getEast() - mapBounds.getWest();
            const bounds: GeoBounds = {
                north: Math.min(90, mapBounds.getNorth()),
                south: Math.max(-90, mapBounds.getSouth()),
                west: longitudeSpan >= 360 ? -180 : normalizeLongitude(mapBounds.getWest()),
                east: longitudeSpan >= 360 ? 180 : normalizeLongitude(mapBounds.getEast()),
            };

            technicalRef.current({
                ...bounds,
                width: container.clientWidth,
                height: container.clientHeight,
                zoom: map.getZoom(),
            });

            if (updateFilter && !skipFilterUpdate.current) {
                const showsWholeWorld =
                    longitudeSpan >= 360 && bounds.north >= WEB_MERCATOR_MAX_LATITUDE && bounds.south <= -WEB_MERCATOR_MAX_LATITUDE;
                filterRef.current?.(showsWholeWorld ? PORTAL_WORLD_BOUNDS : bounds);
            }
        };

        // Leaflet also emits moveend during layout changes, without a movestart.
        const startMove = () => {
            moving = !skipFilterUpdate.current;
        };
        const reportMoveEnd = () => {
            reportViewport(moving);
            moving = false;
        };
        const reportResize = () => {
            if (resizeTimer !== null) window.clearTimeout(resizeTimer);
            resizeTimer = window.setTimeout(() => {
                resizeTimer = null;
                reportViewport(false);
            }, VIEWPORT_RESIZE_DEBOUNCE_MS);
        };

        map.on('movestart', startMove);
        map.on('moveend', reportMoveEnd);
        map.on('resize', reportResize);
        const initialTimer = window.setTimeout(() => reportViewport(false), 0);

        return () => {
            window.clearTimeout(initialTimer);
            if (resizeTimer !== null) window.clearTimeout(resizeTimer);
            map.off('movestart', startMove);
            map.off('moveend', reportMoveEnd);
            map.off('resize', reportResize);
        };
    }, [map, skipFilterUpdate]);

    return null;
}

function FitExtentControl({ extent }: { extent: GeoBounds | null }) {
    const map = useMap();
    const previousExtent = useRef<string | null>(null);

    useEffect(() => {
        if (!extent) return;

        const key = `${extent.north},${extent.south},${extent.east},${extent.west}`;
        if (previousExtent.current === key) return;
        previousExtent.current = key;
        map.invalidateSize();

        const displayLongitudes = unwrapLongitudeBounds(extent, map.getCenter().lng);
        const bounds = L.latLngBounds([extent.south, displayLongitudes.west], [extent.north, displayLongitudes.east]);
        if (bounds.isValid() && bounds.getNorthEast().equals(bounds.getSouthWest())) {
            map.setView(bounds.getCenter(), 10, { animate: false });
        } else if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [30, 30], maxZoom: 10, animate: false });
        }
    }, [extent, map]);

    return null;
}

function MapBoundsUpdater({
    bounds,
    viewportSearch,
    revision,
    skipFilterUpdate,
}: {
    bounds: GeoBounds;
    viewportSearch: string | null;
    revision: number;
    skipFilterUpdate: React.RefObject<boolean>;
}) {
    const map = useMap();
    const applied = useRef<{ key: string; revision: number } | null>(null);

    useEffect(() => {
        const key = portalBoundsKey(bounds);
        const fit = () => {
            const previous = applied.current;
            if (previous?.key === key && previous.revision === revision) return;
            const container = map.getContainer();
            if (!container.clientWidth || !container.clientHeight) return;
            applied.current = { key, revision };
            // A pan has already positioned this map. A newly mounted map still needs the saved search area.
            if (previous?.revision === revision && viewportSearch === key) return;

            const { west, east } = unwrapLongitudeBounds(bounds, map.getCenter().lng);
            skipFilterUpdate.current = true;
            try {
                map.fitBounds(
                    [
                        [bounds.south, west],
                        [bounds.north, east],
                    ],
                    { padding: [20, 20], animate: false },
                );
            } finally {
                skipFilterUpdate.current = false;
            }
        };
        fit();
        if (!applied.current || applied.current.key !== key || applied.current.revision !== revision) {
            map.on('resize', fit);
            return () => {
                map.off('resize', fit);
            };
        }
    }, [bounds, map, revision, skipFilterUpdate, viewportSearch]);

    return null;
}

function ResourcePopupContent({ feature }: { feature: PortalMapResourceFeature }) {
    const resource = feature.resource;
    const resourceType = resource.resourceType;
    const isMaterialPresentation = resource.presentation?.dimension === 'material';
    const materialStyle = isMaterialPresentation ? getMaterialCategoryStyle(resource.presentation?.key ?? null) : null;

    return (
        <div className="max-w-[280px] min-w-[200px]">
            {isMaterialPresentation ? (
                <div className="mb-2 flex flex-wrap gap-1">
                    <Badge
                        variant="outline"
                        style={{ backgroundColor: materialStyle?.color, color: materialStyle?.textColor, borderColor: '#64748b' }}
                    >
                        Material: {getMaterialDisplayLabel(resource.presentation!, resource.igsn?.materialLabel)}
                    </Badge>
                    <Badge variant="secondary">Sample Type: {resource.igsn?.sampleType?.trim() || 'No sample type provided'}</Badge>
                </div>
            ) : (
                <Badge variant={resourceType?.slug === 'physical-object' ? 'secondary' : 'default'} className="mb-2">
                    {resourceType?.name ?? 'Other'}
                </Badge>
            )}
            <h4 className="mb-1 line-clamp-2 text-sm leading-tight font-semibold">{resource.title}</h4>
            <p className="mb-2 text-xs text-muted-foreground">{formatAuthorsShort(resource.creators)}</p>
            {resource.landingPageUrl && (
                <a
                    href={resource.landingPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center text-xs font-medium text-primary hover:underline"
                >
                    View Details →
                </a>
            )}
        </div>
    );
}

function ResourceShapes({ features }: { features: PortalMapFeature[] }) {
    const map = useMap();
    const referenceLongitude = map.getCenter().lng;

    return features.map((feature) => {
        if (feature.kind !== 'resource' || feature.geometry.type === 'point') return null;

        const typeSlug = feature.resource.resourceType?.slug ?? null;
        const presentation = feature.resource.presentation;
        const popup = <ResourcePopupContent feature={feature} />;

        if (feature.geometry.type === 'box') {
            const displayLongitudes = unwrapLongitudeBounds(feature.geometry, referenceLongitude);

            return (
                <Rectangle
                    key={feature.id}
                    bounds={[
                        [feature.geometry.south, displayLongitudes.west],
                        [feature.geometry.north, displayLongitudes.east],
                    ]}
                    pathOptions={getPresentationShapePathOptions(presentation, typeSlug, 'box')}
                >
                    <Popup>{popup}</Popup>
                </Rectangle>
            );
        }

        const positions: L.LatLngExpression[] = unwrapPathLongitudes(feature.geometry.points, referenceLongitude).map((point) => [
            point.latitude,
            point.longitude,
        ]);

        return feature.geometry.type === 'polygon' ? (
            <Polygon key={feature.id} positions={positions} pathOptions={getPresentationShapePathOptions(presentation, typeSlug, 'polygon')}>
                <Popup>{popup}</Popup>
            </Polygon>
        ) : (
            <Polyline key={feature.id} positions={positions} pathOptions={getPresentationShapePathOptions(presentation, typeSlug, 'line')}>
                <Popup>{popup}</Popup>
            </Polyline>
        );
    });
}

/** Explain why the search can have more results than the map has locations. */
function ResultsWithoutPosition({ total = 0, withoutPosition = 0 }: { total?: number; withoutPosition?: number }) {
    if (withoutPosition === 0) return null;

    const results = `${formatNumber(withoutPosition)} of ${formatNumber(total)} ${total === 1 ? 'result' : 'results'}`;

    return (
        <p
            data-testid="portal-map-without-position"
            className="max-w-xs min-w-0 rounded-lg border bg-background/90 px-3 py-2 text-xs shadow-md backdrop-blur-sm"
        >
            {results} {withoutPosition === 1 ? 'has no position or covers' : 'have no position or cover'} the whole globe
        </p>
    );
}

function sameViewport(first: PortalMapViewport, second: PortalMapViewport): boolean {
    return (
        first.zoom === second.zoom &&
        first.width === second.width &&
        first.height === second.height &&
        portalBoundsKey(first) === portalBoundsKey(second)
    );
}

export function PortalMap({
    basePath = '/doi-search',
    filters,
    maxZoom,
    basemap,
    className,
    hideHeader = false,
    geoFilterEnabled = filters.mapFilterEnabled !== false,
    onViewportChange,
    onLocationCountChange,
    viewportSearch = null,
    viewRevision = 0,
}: PortalMapProps) {
    const [isCollapsed, setIsCollapsed] = useState(false);
    const [request, setRequest] = useState<{ viewport: PortalMapViewport; includeExtent: boolean } | null>(null);
    const [expandedCluster, setExpandedCluster] = useState<{
        feature: PortalMapClusterFeature;
        viewport: PortalMapViewport;
        page: number;
    } | null>(null);
    const [locationCount, setLocationCount] = useState(0);
    const [basemapStatus, setBasemapStatus] = useState<BasemapStatus>('loading');
    const skipFilterUpdate = useRef(false);
    const requestExtent = useRef(!geoFilterEnabled);
    const knownTotalLocations = useRef<number | null>(null);
    const filterKey = JSON.stringify({ ...filters, bounds: null, sort: null });
    const boundsKey = portalBoundsKey(filters.bounds ?? PORTAL_WORLD_BOUNDS);
    const previousSearch = useRef({ filterKey, boundsKey });
    const compatibleMaxZoom = normalizePortalMapMaxZoom(maxZoom);
    const isWideLayout = useMediaQuery(PORTAL_MAP_WIDE_LAYOUT_QUERY);

    useEffect(() => {
        const sameFilters = previousSearch.current.filterKey === filterKey;
        if (sameFilters && previousSearch.current.boundsKey === boundsKey) return;
        previousSearch.current = { filterKey, boundsKey };
        requestExtent.current = !geoFilterEnabled;
        knownTotalLocations.current = null;
        // The search can finish synchronizing a map movement after its cluster was opened.
        setExpandedCluster((current) => (current && sameFilters && portalBoundsKey(current.viewport) === boundsKey ? current : null));
        setLocationCount(0);
        setRequest((current) => (current ? { ...current, includeExtent: !geoFilterEnabled } : current));
    }, [boundsKey, filterKey, geoFilterEnabled]);

    const handleTechnicalViewport = useCallback(
        (viewport: PortalMapViewport) => {
            const includeExtent = requestExtent.current && !geoFilterEnabled;
            requestExtent.current = false;
            setExpandedCluster((current) => (current && sameViewport(current.viewport, viewport) ? current : null));
            setRequest({ viewport, includeExtent });
        },
        [geoFilterEnabled],
    );

    const mapQuery = usePortalMapData(filters, request?.viewport ?? null, request?.includeExtent ?? false, basePath, compatibleMaxZoom);
    const features = mapQuery.data?.features ?? [];
    const clusterMembersQuery = usePortalMapClusterMembers(
        filters,
        expandedCluster?.viewport ?? null,
        expandedCluster?.feature.id ?? null,
        expandedCluster?.page ?? 1,
        basePath,
    );
    const handleExpandCluster = useCallback(
        (feature: PortalMapClusterFeature) => {
            if (!request?.viewport) return;
            setExpandedCluster({ feature, viewport: request.viewport, page: 1 });
        },
        [request?.viewport],
    );

    useEffect(() => {
        const meta = mapQuery.data?.meta;
        if (!meta) return;

        if (meta.totalLocations !== null) {
            knownTotalLocations.current = meta.totalLocations;
        }
        const count = knownTotalLocations.current ?? meta.visibleLocations;
        setLocationCount(count);
        onLocationCountChange?.(count);
    }, [mapQuery.data?.meta, onLocationCountChange]);

    const extent = request?.includeExtent ? (mapQuery.data?.meta.extent ?? null) : null;

    const mapContent = (
        <div className="relative h-full w-full" aria-busy={mapQuery.isFetching}>
            <MapContainer
                center={[30, 0]}
                zoom={Math.min(2, compatibleMaxZoom)}
                minZoom={PORTAL_MAP_MIN_ZOOM}
                trackResize={false}
                maxZoom={compatibleMaxZoom}
                className="h-full w-full"
            >
                <OpenFreeMapBasemap config={basemap} maxZoom={compatibleMaxZoom} onStatusChange={setBasemapStatus} />
                <LatitudeBoundsGuard />
                <MapResizeHandler skipFilterUpdate={skipFilterUpdate} />
                <ViewportTracker
                    onTechnicalViewport={handleTechnicalViewport}
                    onFilterViewport={geoFilterEnabled ? onViewportChange : undefined}
                    skipFilterUpdate={skipFilterUpdate}
                />
                {geoFilterEnabled ? (
                    <MapBoundsUpdater
                        bounds={filters.bounds ?? PORTAL_WORLD_BOUNDS}
                        viewportSearch={viewportSearch}
                        revision={viewRevision}
                        skipFilterUpdate={skipFilterUpdate}
                    />
                ) : (
                    <FitExtentControl extent={extent} />
                )}
                <ClusterLayer
                    features={features}
                    maxZoom={compatibleMaxZoom}
                    interactive={!mapQuery.isFetching}
                    onExpandCluster={handleExpandCluster}
                />
                {clusterMembersQuery.data && (
                    <ClusterMembersLayer members={clusterMembersQuery.data.members} total={clusterMembersQuery.data.total} />
                )}
                <ResourceShapes features={features} />
            </MapContainer>

            {/* Stay above the map attribution, which needs two lines on a narrow map. */}
            <div className="pointer-events-none absolute inset-x-4 bottom-10 z-1000 flex items-end gap-2">
                <ResultsWithoutPosition total={mapQuery.data?.meta.totalResources} withoutPosition={mapQuery.data?.meta.resourcesWithoutPosition} />
                <PortalMapLegend features={features} />
            </div>

            {expandedCluster && (
                <ClusterMembersPanel
                    result={clusterMembersQuery.data}
                    isLoading={clusterMembersQuery.isLoading}
                    isError={clusterMembersQuery.isError}
                    onClose={() => setExpandedCluster(null)}
                    onPageChange={(page) => setExpandedCluster((current) => (current ? { ...current, page } : current))}
                />
            )}

            {mapQuery.isFetching && (
                <div
                    className="pointer-events-none absolute top-3 left-1/2 z-1000 -translate-x-1/2 rounded-md bg-background/90 px-3 py-1.5 text-xs shadow"
                    role="status"
                >
                    Updating map...
                </div>
            )}

            {basemapStatus === 'loading' && (
                <div
                    className="pointer-events-none absolute right-4 bottom-10 z-1000 rounded-md bg-background/90 px-3 py-1.5 text-xs shadow"
                    role="status"
                >
                    Loading map background...
                </div>
            )}

            {basemapStatus === 'error' && (
                <div
                    className="pointer-events-none absolute inset-x-4 bottom-10 z-1000 rounded-md border border-destructive/30 bg-background/95 p-3 text-sm shadow"
                    role="alert"
                >
                    The map background is temporarily unavailable. Reload the page later or contact support if the problem continues.
                </div>
            )}

            {mapQuery.isError && (
                <div
                    className="absolute inset-x-4 top-4 z-1000 rounded-md border border-destructive/30 bg-background/95 p-3 text-sm shadow"
                    role="alert"
                >
                    Map data could not be loaded.{' '}
                    <Button variant="link" size="xs" className="h-auto px-1 py-0 align-baseline" onClick={() => void mapQuery.refetch()}>
                        Try again
                    </Button>
                </div>
            )}

            {!mapQuery.isLoading && !mapQuery.isError && mapQuery.data?.meta.visibleLocations === 0 && (
                <div className="pointer-events-none absolute inset-x-4 top-4 z-1000 rounded-md bg-background/90 p-3 text-center text-sm text-muted-foreground shadow">
                    No geographic data in this map area
                </div>
            )}
        </div>
    );

    const headerCount = useMemo(() => `(${formatNumber(locationCount)} ${locationCount === 1 ? 'location' : 'locations'})`, [locationCount]);

    return (
        <div className={cn('flex h-full flex-col', className)} data-testid="portal-map-container">
            {hideHeader && <div className="h-full w-full">{mapContent}</div>}

            {!hideHeader && !isWideLayout && (
                <Collapsible open={!isCollapsed} onOpenChange={(open) => setIsCollapsed(!open)}>
                    <CollapsibleTrigger asChild>
                        <Button
                            variant="ghost"
                            className="flex w-full items-center justify-between rounded-none border-b px-4 py-3 hover:bg-muted/50"
                        >
                            <div className="flex items-center gap-2">
                                <MapIcon className="h-4 w-4" />
                                <span className="font-medium">Map</span>
                                <span className="text-sm text-muted-foreground">{headerCount}</span>
                            </div>
                            {isCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                        </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                        <div className="h-[300px] w-full">{mapContent}</div>
                    </CollapsibleContent>
                </Collapsible>
            )}

            {!hideHeader && isWideLayout && (
                <div className="flex h-full flex-col">
                    <div className="flex items-center gap-2 border-b px-4 py-3">
                        <MapIcon className="h-4 w-4" />
                        <span className="font-medium">Map</span>
                        <span className="text-sm text-muted-foreground">{headerCount}</span>
                    </div>
                    <div className="flex-1">{mapContent}</div>
                </div>
            )}
        </div>
    );
}

import '@testing-library/jest-dom/vitest';

import { act, fireEvent, render, screen, waitFor } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BasemapConfig } from '@/types/basemap';
import type { PortalFilters, PortalMapClusterMembersResponse, PortalMapFeature, PortalMapResponse } from '@/types/portal';

const mapEvents = vi.hoisted(() => new Map<string, () => void>());
const mapQueryState = vi.hoisted(() => ({
    result: {
        data: undefined as PortalMapResponse | undefined,
        isLoading: false,
        isFetching: false,
        isError: false,
        refetch: vi.fn(),
    },
}));
const usePortalMapDataMock = vi.hoisted(() => vi.fn(() => mapQueryState.result));
const clusterMembersQueryState = vi.hoisted(() => ({
    result: {
        data: undefined as PortalMapClusterMembersResponse | undefined,
        isLoading: false,
        isError: false,
    },
}));
const usePortalMapClusterMembersMock = vi.hoisted(() => vi.fn(() => clusterMembersQueryState.result));
const useMediaQueryMock = vi.hoisted(() => vi.fn(() => false));
const latLngBoundsMock = vi.hoisted(() =>
    vi.fn(() => ({
        isValid: (): boolean => true,
        getNorthEast: () => ({ equals: (): boolean => false }),
        getSouthWest: () => ({}),
        getCenter: () => ({ lat: 52, lng: 13 }),
    })),
);
const clusterLayerMock = vi.hoisted(() =>
    vi.fn(
        ({
            features,
            maxZoom,
            interactive,
            onExpandCluster,
        }: {
            features: PortalMapFeature[];
            maxZoom: number;
            interactive?: boolean;
            onExpandCluster?: (feature: Extract<PortalMapFeature, { kind: 'cluster' }>) => void;
        }) => {
            const cluster = features.find((feature) => feature.kind === 'cluster');

            return (
                <button
                    type="button"
                    data-testid="cluster-layer"
                    data-max-zoom={maxZoom}
                    data-interactive={String(interactive)}
                    onClick={() => cluster?.kind === 'cluster' && onExpandCluster?.(cluster)}
                >
                    {features.length}
                </button>
            );
        },
    ),
);

const mockMap = vi.hoisted(() => ({
    fitBounds: vi.fn(),
    panInsideBounds: vi.fn(),
    setView: vi.fn(),
    invalidateSize: vi.fn(),
    getZoom: vi.fn(() => 4),
    getCenter: vi.fn(() => ({ lat: 0, lng: 180 })),
    on: vi.fn((event: string, callback: () => void) => mapEvents.set(event, callback)),
    off: vi.fn((event: string) => mapEvents.delete(event)),
    getBounds: vi.fn(() => ({
        getNorth: (): number => 53,
        getSouth: (): number => 51,
        getEast: (): number => 14,
        getWest: (): number => 12,
    })),
    getContainer: vi.fn(() => {
        const element = document.createElement('div');
        Object.defineProperty(element, 'clientWidth', { value: 800 });
        Object.defineProperty(element, 'clientHeight', { value: 600 });
        return element;
    }),
}));

vi.mock('@/hooks/use-portal-map-data', () => ({ usePortalMapData: usePortalMapDataMock }));
vi.mock('@/hooks/use-portal-map-cluster-members', () => ({ usePortalMapClusterMembers: usePortalMapClusterMembersMock }));
vi.mock('@/hooks/use-media-query', () => ({ useMediaQuery: useMediaQueryMock }));
vi.mock('@/components/portal/PortalMapCluster', () => ({ ClusterLayer: clusterLayerMock }));
vi.mock('@/components/portal/PortalMapClusterMembers', () => ({
    ClusterMembersLayer: ({ members, total }: { members: unknown[]; total: number }) => (
        <div data-testid="cluster-members-layer">{`${members.length}/${total}`}</div>
    ),
    ClusterMembersPanel: ({
        result,
        isLoading,
        isError,
        onClose,
        onPageChange,
    }: {
        result: PortalMapClusterMembersResponse | undefined;
        isLoading: boolean;
        isError: boolean;
        onClose: () => void;
        onPageChange: (page: number) => void;
    }) => (
        <div data-testid="cluster-members-panel">
            {isLoading ? 'loading' : isError ? 'error' : result?.clusterId}
            <button type="button" onClick={() => onPageChange(2)}>
                page 2
            </button>
            <button type="button" onClick={onClose}>
                close
            </button>
        </div>
    ),
}));
vi.mock('@/components/portal/PortalMapLegend', () => ({
    PortalMapLegend: ({ features }: { features: unknown[] }) => <div data-testid="map-legend">{features.length}</div>,
}));
vi.mock('@/components/maps/OpenFreeMapBasemap', () => ({
    OpenFreeMapBasemap: ({
        config,
        maxZoom,
        onStatusChange,
    }: {
        config: BasemapConfig;
        maxZoom: number;
        onStatusChange: (status: 'loading' | 'ready' | 'error') => void;
    }) => (
        <div>
            <div
                data-testid="portal-basemap"
                data-provider={config.provider}
                data-language={config.language}
                data-style-url={config.styleUrl}
                data-max-zoom={maxZoom}
            />
            <button type="button" data-testid="fail-basemap" onClick={() => onStatusChange('error')} />
        </div>
    ),
}));
vi.mock('leaflet/dist/leaflet.css', () => ({}));
vi.mock('leaflet', () => ({
    default: {
        latLngBounds: latLngBoundsMock,
    },
}));
vi.mock('react-leaflet', () => ({
    MapContainer: ({
        children,
        maxBounds,
        maxBoundsViscosity,
        maxZoom,
        minZoom,
        zoom,
    }: {
        children: React.ReactNode;
        maxBounds?: unknown;
        maxBoundsViscosity?: number;
        maxZoom: number;
        minZoom: number;
        zoom: number;
    }) => (
        <div
            data-testid="leaflet-map"
            data-max-bounds={JSON.stringify(maxBounds)}
            data-max-bounds-viscosity={maxBoundsViscosity}
            data-max-zoom={maxZoom}
            data-min-zoom={minZoom}
            data-initial-zoom={zoom}
        >
            {children}
        </div>
    ),
    Popup: ({ children }: { children: React.ReactNode }) => <div data-testid="popup">{children}</div>,
    Rectangle: ({ children, bounds, pathOptions }: { children: React.ReactNode; bounds: unknown; pathOptions: unknown }) => (
        <div data-testid="rectangle" data-bounds={JSON.stringify(bounds)} data-path-options={JSON.stringify(pathOptions)}>
            {children}
        </div>
    ),
    Polygon: ({ children, positions, pathOptions }: { children: React.ReactNode; positions: unknown; pathOptions: unknown }) => (
        <div data-testid="polygon" data-positions={JSON.stringify(positions)} data-path-options={JSON.stringify(pathOptions)}>
            {children}
        </div>
    ),
    Polyline: ({ children, positions, pathOptions }: { children: React.ReactNode; positions: unknown; pathOptions: unknown }) => (
        <div data-testid="polyline" data-positions={JSON.stringify(positions)} data-path-options={JSON.stringify(pathOptions)}>
            {children}
        </div>
    ),
    useMap: () => mockMap,
}));

import { PortalMap } from '@/components/portal/PortalMap';

const filters: PortalFilters = {
    query: null,
    type: [],
    keywords: [],
    freeKeywords: [],
    thesaurusKeywords: [],
    sampleTypes: [],
    materials: [],
    classifications: [],
    geologicalAges: [],
    geologicalUnits: [],
    community: [],
    bounds: null,
    temporal: null,
};

const basemap = {
    provider: 'openfreemap',
    styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
    language: 'en',
} as const;

const response = (overrides: Partial<PortalMapResponse> = {}): PortalMapResponse => ({
    schemaVersion: 3,
    features: [],
    meta: {
        requestedZoom: 4,
        effectiveZoom: 4,
        visibleLocations: 0,
        returnedFeatures: 0,
        totalLocations: 0,
        extent: null,
        coarsened: false,
    },
    ...overrides,
});

describe('PortalMap', () => {
    beforeEach(() => {
        useMediaQueryMock.mockReturnValue(false);
        mapEvents.clear();
        mockMap.getCenter.mockReturnValue({ lat: 0, lng: 180 });
        mapQueryState.result = {
            data: undefined,
            isLoading: false,
            isFetching: false,
            isError: false,
            refetch: vi.fn(),
        };
        clusterMembersQueryState.result = {
            data: undefined,
            isLoading: false,
            isError: false,
        };
    });

    it('requests map data only after Leaflet reports a visible viewport', async () => {
        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);

        await waitFor(() =>
            expect(usePortalMapDataMock).toHaveBeenCalledWith(
                filters,
                expect.objectContaining({ north: 53, south: 51, east: 14, west: 12, width: 800, height: 600, zoom: 4 }),
                false,
                '/doi-search',
                18,
            ),
        );
    });

    it('uses the configured zoom limit for the map, clusters, and requests', async () => {
        render(<PortalMap filters={filters} maxZoom={7} basemap={basemap} />);

        expect(screen.getAllByTestId('leaflet-map')[0]).toHaveAttribute('data-max-zoom', '7');
        expect(screen.getAllByTestId('leaflet-map')[0]).toHaveAttribute('data-min-zoom', '1');
        expect(screen.getAllByTestId('portal-basemap')[0]).toHaveAttribute('data-max-zoom', '7');
        expect(screen.getAllByTestId('portal-basemap')[0]).toHaveAttribute('data-language', 'en');
        expect(screen.getAllByTestId('portal-basemap')[0]).toHaveAttribute('data-style-url', basemap.styleUrl);
        expect(screen.getAllByTestId('cluster-layer')[0]).toHaveAttribute('data-max-zoom', '7');
        await waitFor(() => expect(usePortalMapDataMock).toHaveBeenCalledWith(filters, expect.objectContaining({ zoom: 4 }), false, '/doi-search', 7));
    });

    it('renders only one Leaflet and MapLibre map for each responsive layout', () => {
        const { rerender } = render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);

        expect(screen.getAllByTestId('leaflet-map')).toHaveLength(1);
        expect(screen.getAllByTestId('portal-basemap')).toHaveLength(1);

        useMediaQueryMock.mockReturnValue(true);
        rerender(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);

        expect(screen.getAllByTestId('leaflet-map')).toHaveLength(1);
        expect(screen.getAllByTestId('portal-basemap')).toHaveLength(1);
    });

    it('guards polar panning with finite bounds centered on the active longitude world copy', () => {
        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);

        expect(screen.getByTestId('leaflet-map')).not.toHaveAttribute('data-max-bounds');
        expect(screen.getByTestId('leaflet-map')).not.toHaveAttribute('data-max-bounds-viscosity');
        expect(latLngBoundsMock).toHaveBeenCalledWith([-90, 0], [90, 360]);
        expect(mockMap.panInsideBounds).toHaveBeenCalledWith(expect.anything(), { animate: false });

        mockMap.getCenter.mockReturnValue({ lat: 0, lng: 540 });
        act(() => mapEvents.get('move')?.());

        expect(latLngBoundsMock).toHaveBeenLastCalledWith([-90, 360], [90, 720]);
    });

    it('normalizes a legacy zero zoom limit to the adapter-compatible minimum', async () => {
        render(<PortalMap filters={filters} maxZoom={0} basemap={basemap} />);

        expect(screen.getAllByTestId('leaflet-map')[0]).toHaveAttribute('data-min-zoom', '1');
        expect(screen.getAllByTestId('leaflet-map')[0]).toHaveAttribute('data-max-zoom', '1');
        expect(screen.getAllByTestId('leaflet-map')[0]).toHaveAttribute('data-initial-zoom', '1');
        expect(screen.getAllByTestId('portal-basemap')[0]).toHaveAttribute('data-max-zoom', '1');
        expect(screen.getAllByTestId('cluster-layer')[0]).toHaveAttribute('data-max-zoom', '1');
        await waitFor(() => expect(usePortalMapDataMock).toHaveBeenCalledWith(filters, expect.objectContaining({ zoom: 4 }), false, '/doi-search', 1));
    });

    it('shows a distinct accessible error when the map background fails', () => {
        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} hideHeader />);

        fireEvent.click(screen.getByTestId('fail-basemap'));

        expect(screen.getByRole('alert')).toHaveTextContent(
            'The map background is temporarily unavailable. Reload the page later or contact support if the problem continues.',
        );
        expect(screen.getByRole('alert')).not.toHaveTextContent('OpenFreeMap configuration');
    });

    it('passes bounded server features to marker and legend layers', () => {
        mapQueryState.result.data = response({
            features: [
                {
                    kind: 'cluster',
                    id: 'z2:1:1',
                    position: { lat: 52, lng: 13 },
                    bounds: { north: 53, south: 51, east: 14, west: 12 },
                    count: 25,
                    resourceTypeCounts: { dataset: 25 },
                },
            ],
        });

        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);

        expect(screen.getAllByTestId('cluster-layer')[0]).toHaveTextContent('1');
        expect(screen.getAllByTestId('map-legend')[0]).toHaveTextContent('1');
    });

    it.each([
        ['box', 'rectangle'],
        ['polygon', 'polygon'],
        ['line', 'polyline'],
    ] as const)('renders a returned %s detail geometry', (geometryType, testId) => {
        const geometry =
            geometryType === 'box'
                ? { type: 'box' as const, north: 53, south: 51, east: 14, west: 12 }
                : {
                      type: geometryType,
                      points: [
                          { latitude: 51, longitude: 12 },
                          { latitude: 53, longitude: 14 },
                          { latitude: 52, longitude: 13 },
                      ],
                  };
        mapQueryState.result.data = response({
            features: [
                {
                    kind: 'resource',
                    id: '1',
                    position: { lat: 52, lng: 13 },
                    bounds: { north: 53, south: 51, east: 14, west: 12 },
                    geometry,
                    resource: {
                        id: 1,
                        identifier: '10.1/test',
                        title: 'Mapped resource',
                        creators: [],
                        resourceType: { slug: 'dataset', name: 'Dataset' },
                        landingPageUrl: '/test',
                    },
                },
            ],
        });

        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);

        const renderedGeometry = screen.getAllByTestId(testId)[0];
        expect(renderedGeometry).toBeInTheDocument();
        expect(JSON.parse(renderedGeometry.getAttribute('data-path-options') ?? '{}')).toMatchObject({
            color: '#0C2A63',
            ...(geometryType === 'line' ? {} : { fillColor: '#0C2A63' }),
        });
        expect(screen.getAllByText('Mapped resource')[0]).toBeInTheDocument();
    });

    it.each([
        ['box', 'rectangle'],
        ['polygon', 'polygon'],
        ['line', 'polyline'],
    ] as const)('colors a returned IGSN %s geometry by material', (geometryType, testId) => {
        const geometry =
            geometryType === 'box'
                ? { type: 'box' as const, north: 53, south: 51, east: 14, west: 12 }
                : {
                      type: geometryType,
                      points: [
                          { latitude: 51, longitude: 12 },
                          { latitude: 53, longitude: 14 },
                          { latitude: 52, longitude: 13 },
                      ],
                  };
        mapQueryState.result.data = response({
            schemaVersion: 2,
            features: [
                {
                    kind: 'resource',
                    id: 'igsn-shape',
                    position: { lat: 52, lng: 13 },
                    bounds: { north: 53, south: 51, east: 14, west: 12 },
                    geometry,
                    resource: {
                        id: 2,
                        identifier: '10.60510/test',
                        title: 'Mapped IGSN shape',
                        creators: [],
                        resourceType: { slug: 'physical-object', name: 'Physical Object' },
                        presentation: { dimension: 'material', key: 'rock', label: 'Rock', status: 'value' },
                        igsn: { sampleType: 'Core', material: 'Rock', materialLabel: 'Rock' },
                        landingPageUrl: '/igsn-shape',
                    },
                },
            ],
        });

        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} basePath="/igsn-search" />);

        const renderedGeometry = screen.getAllByTestId(testId)[0];
        expect(JSON.parse(renderedGeometry.getAttribute('data-path-options') ?? '{}')).toMatchObject({
            color: '#6F4E37',
            ...(geometryType === 'line' ? {} : { fillColor: '#6F4E37' }),
        });
    });

    it('renders a wrapped box as the short interval across the antimeridian', () => {
        mapQueryState.result.data = response({
            features: [
                {
                    kind: 'resource',
                    id: 'wrapped-box',
                    position: { lat: 0, lng: 180 },
                    bounds: { north: 10, south: -10, west: 170, east: -170 },
                    geometry: { type: 'box', north: 10, south: -10, west: 170, east: -170 },
                    resource: {
                        id: 1,
                        identifier: '10.1/wrapped-box',
                        title: 'Wrapped box',
                        creators: [],
                        resourceType: { slug: 'dataset', name: 'Dataset' },
                        landingPageUrl: '/wrapped-box',
                    },
                },
            ],
        });

        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);

        expect(screen.getAllByTestId('rectangle')[0]).toHaveAttribute(
            'data-bounds',
            JSON.stringify([
                [-10, 170],
                [10, 190],
            ]),
        );
    });

    it('opens a regional link on the adjacent longitude world copy', async () => {
        render(
            <PortalMap filters={{ ...filters, bounds: { north: 10, south: -10, west: 170, east: -170 } }} maxZoom={18} basemap={basemap} hideHeader />,
        );

        await waitFor(() =>
            expect(mockMap.fitBounds).toHaveBeenCalledWith(
                [
                    [-10, 170],
                    [10, 190],
                ],
                { padding: [20, 20], animate: false },
            ),
        );
    });

    it('unwraps dateline-crossing polygon paths onto one Leaflet world copy', () => {
        mapQueryState.result.data = response({
            features: [
                {
                    kind: 'resource',
                    id: 'wrapped-polygon',
                    position: { lat: 0, lng: 180 },
                    bounds: { north: 10, south: -10, west: 179, east: -179 },
                    geometry: {
                        type: 'polygon',
                        points: [
                            { latitude: -10, longitude: 179 },
                            { latitude: 10, longitude: -179 },
                            { latitude: 0, longitude: 178 },
                        ],
                    },
                    resource: {
                        id: 1,
                        identifier: '10.1/wrapped-polygon',
                        title: 'Wrapped polygon',
                        creators: [],
                        resourceType: { slug: 'dataset', name: 'Dataset' },
                        landingPageUrl: '/wrapped-polygon',
                    },
                },
            ],
        });

        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);

        expect(screen.getAllByTestId('polygon')[0]).toHaveAttribute(
            'data-positions',
            JSON.stringify([
                [-10, 179],
                [10, 181],
                [0, 178],
            ]),
        );
    });

    it('reports move-end bounds to the spatial filter while always refreshing technical map data', async () => {
        const onViewportChange = vi.fn();
        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} geoFilterEnabled onViewportChange={onViewportChange} />);

        await waitFor(() => expect(mapEvents.has('moveend')).toBe(true));
        act(() => mapEvents.get('moveend')?.());
        expect(onViewportChange).not.toHaveBeenCalled();
        act(() => mapEvents.get('movestart')?.());
        act(() => mapEvents.get('moveend')?.());

        expect(onViewportChange).toHaveBeenCalledWith({ north: 53, south: 51, east: 14, west: 12 });
        expect(usePortalMapDataMock).toHaveBeenLastCalledWith(
            filters,
            expect.objectContaining({ width: 800, height: 600 }),
            false,
            '/doi-search',
            18,
        );
    });

    it('fits the world and direct links, ignores a pan acknowledgement, and refits on reset', () => {
        const onViewportChange = vi.fn();
        const mapProps = { maxZoom: 18, basemap, onViewportChange };
        mockMap.getCenter.mockReturnValue({ lat: 0, lng: 0 });
        mockMap.fitBounds.mockImplementation(() => {
            mapEvents.get('movestart')?.();
            mapEvents.get('moveend')?.();
        });
        try {
            const view = render(<PortalMap {...mapProps} filters={filters} />);
            expect(mockMap.fitBounds).toHaveBeenLastCalledWith([[-90, -180], [90, 180]], expect.anything());
            const regional = { ...filters, bounds: { north: 53, south: 51, east: 14, west: 12 } };
            mockMap.fitBounds.mockClear();
            view.rerender(<PortalMap {...mapProps} filters={regional} viewportSearch="53.000000,51.000000,14.000000,12.000000" />);
            expect(mockMap.fitBounds).not.toHaveBeenCalled();
            view.rerender(<PortalMap {...mapProps} filters={regional} viewRevision={1} />);
            expect(mockMap.fitBounds).toHaveBeenLastCalledWith([[51, 12], [53, 14]], expect.anything());
            view.rerender(<PortalMap {...mapProps} filters={filters} viewRevision={1} />);
            expect(mockMap.fitBounds).toHaveBeenLastCalledWith([[-90, -180], [90, 180]], expect.anything());
            expect(onViewportChange).not.toHaveBeenCalled();
        } finally {
            mockMap.fitBounds.mockReset();
        }
    });

    it.each([
        [86, -86, 90, -90],
        [60, -70, 60, -70],
    ])('distinguishes a visible world from a full-width latitude band at %s to %s', (north, south, expectedNorth, expectedSouth) => {
        const onViewportChange = vi.fn();
        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} onViewportChange={onViewportChange} />);
        mockMap.getBounds.mockReturnValueOnce({ getNorth: () => north, getSouth: () => south, getEast: () => 190, getWest: () => -190 });
        act(() => {
            mapEvents.get('movestart')?.();
            mapEvents.get('moveend')?.();
        });
        expect(onViewportChange).toHaveBeenCalledWith({ north: expectedNorth, south: expectedSouth, east: 180, west: -180 });
    });

    it('waits for a hidden container before fitting a saved region', () => {
        const container = document.createElement('div');
        let width = 0;
        Object.defineProperties(container, { clientWidth: { get: () => width }, clientHeight: { value: 400 } });
        mockMap.getContainer.withImplementation(() => container, () => {
            const bounds = { north: 53, south: 52, west: 13, east: 14 };
            render(<PortalMap filters={{ ...filters, bounds }} maxZoom={18} basemap={basemap} />);
            expect(mockMap.fitBounds).not.toHaveBeenCalled();
            width = 400;
            act(() => mapEvents.get('resize')?.());
            expect(mockMap.fitBounds).toHaveBeenCalledWith([[52, 13], [53, 14]], expect.anything());
        });
    });

    it('coalesces window resizes and keeps the next user pan active', () => {
        vi.useFakeTimers();
        vi.stubGlobal('ResizeObserver', undefined);
        try {
            const onViewportChange = vi.fn();
            const move = () => {
                mapEvents.get('movestart')?.();
                mapEvents.get('moveend')?.();
            };
            const { unmount } = render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} onViewportChange={onViewportChange} />);
            mockMap.invalidateSize.mockImplementationOnce(move);
            act(() => {
                window.dispatchEvent(new Event('resize'));
                window.dispatchEvent(new Event('resize'));
                vi.advanceTimersToNextFrame();
            });
            expect(mockMap.invalidateSize).toHaveBeenCalledTimes(1);
            expect(onViewportChange).not.toHaveBeenCalled();
            act(move);
            expect(onViewportChange).toHaveBeenCalledTimes(1);

            window.dispatchEvent(new Event('resize'));
            unmount();
            act(() => vi.advanceTimersToNextFrame());
            expect(mockMap.invalidateSize).toHaveBeenCalledTimes(1);
        } finally {
            vi.unstubAllGlobals();
            vi.useRealTimers();
        }
    });

    it.each([
        { shape: 'one point', north: 52, east: 13, singlePoint: true },
        { shape: 'several locations', north: 53, east: 14, singlePoint: false },
    ])('fits the extent of $shape when the map filter is off', async ({ north, east, singlePoint }) => {
        const extent = { north, south: 52, east, west: 13 };
        mapQueryState.result.data = response({ meta: { ...response().meta, extent } });
        const bounds = {
            isValid: () => true,
            getNorthEast: () => ({ equals: () => singlePoint }),
            getSouthWest: () => ({}),
            getCenter: () => ({ lat: 52, lng: 13 }),
        };
        await latLngBoundsMock.withImplementation(() => bounds, async () => {
            const onViewportChange = vi.fn();
            render(
                <PortalMap filters={{ ...filters, mapFilterEnabled: false }} maxZoom={18} basemap={basemap} onViewportChange={onViewportChange} />,
            );
            await waitFor(() => expect(latLngBoundsMock).toHaveBeenCalledWith([52, 13], [north, east]));
            if (singlePoint) {
                expect(mockMap.setView).toHaveBeenCalledWith(bounds.getCenter(), 10, { animate: false });
            } else {
                expect(mockMap.fitBounds).toHaveBeenCalledWith(bounds, { padding: [30, 30], maxZoom: 10, animate: false });
            }
            act(() => {
                mapEvents.get('movestart')?.();
                mapEvents.get('moveend')?.();
            });
            expect(onViewportChange).not.toHaveBeenCalled();
        });
    });

    it('debounces resize-driven technical viewport requests', () => {
        vi.useFakeTimers();

        try {
            render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} hideHeader />);
            act(() => vi.runOnlyPendingTimers());
            usePortalMapDataMock.mockClear();

            act(() => {
                mapEvents.get('resize')?.();
                mapEvents.get('resize')?.();
                mapEvents.get('resize')?.();
            });

            expect(usePortalMapDataMock).not.toHaveBeenCalled();
            act(() => vi.advanceTimersByTime(249));
            expect(usePortalMapDataMock).not.toHaveBeenCalled();

            act(() => vi.advanceTimersByTime(1));
            expect(usePortalMapDataMock).toHaveBeenCalledTimes(1);
            expect(usePortalMapDataMock).toHaveBeenLastCalledWith(
                filters,
                expect.objectContaining({ north: 53, south: 51, east: 14, west: 12, width: 800, height: 600, zoom: 4 }),
                false,
                '/doi-search',
                18,
            );
        } finally {
            vi.useRealTimers();
        }
    });

    it('shows loading, empty, and recoverable error feedback', () => {
        mapQueryState.result.data = response();
        mapQueryState.result.isFetching = true;
        const { rerender } = render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);
        expect(screen.getAllByRole('status')[0]).toHaveTextContent('Updating map');
        expect(screen.getAllByTestId('leaflet-map')[0].parentElement).toHaveAttribute('aria-busy', 'true');
        expect(screen.getAllByTestId('cluster-layer')[0]).toHaveAttribute('data-interactive', 'false');
        expect(screen.getAllByText(/No geographic data/)[0]).toBeInTheDocument();

        mapQueryState.result.isFetching = false;
        mapQueryState.result.isError = true;
        rerender(<PortalMap filters={filters} maxZoom={18} basemap={basemap} />);
        const retryButton = screen.getAllByRole('button', { name: /try again/i })[0];
        expect(retryButton).toHaveAttribute('data-slot', 'button');
        fireEvent.click(retryButton);
        expect(mapQueryState.result.refetch).toHaveBeenCalled();
    });

    it('loads terminal cluster members for the viewport and supports paging and closing the result panel', async () => {
        const cluster: Extract<PortalMapFeature, { kind: 'cluster' }> = {
            kind: 'cluster',
            id: 'z18:73900:43000',
            position: { lat: 52, lng: 13 },
            bounds: { north: 52, south: 52, east: 13, west: 13 },
            navigationBounds: { north: 52, south: 52, east: 13, west: 13 },
            count: 2,
            resourceTypeCounts: { dataset: 2 },
        };
        mapQueryState.result.data = response({ features: [cluster] });
        clusterMembersQueryState.result.data = {
            schemaVersion: 1,
            clusterId: cluster.id,
            total: 2,
            members: [],
            pagination: { currentPage: 1, lastPage: 1, perPage: 50 },
        };

        const { rerender } = render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} hideHeader />);
        await waitFor(() =>
            expect(usePortalMapDataMock).toHaveBeenCalledWith(filters, expect.objectContaining({ zoom: 4 }), false, '/doi-search', 18),
        );

        fireEvent.click(screen.getByTestId('cluster-layer'));

        await waitFor(() =>
            expect(usePortalMapClusterMembersMock).toHaveBeenLastCalledWith(
                filters,
                expect.objectContaining({ north: 53, south: 51, east: 14, west: 12, zoom: 4 }),
                cluster.id,
                1,
                '/doi-search',
            ),
        );
        expect(screen.getByTestId('cluster-members-panel')).toHaveTextContent(cluster.id);
        expect(screen.getByTestId('cluster-members-layer')).toHaveTextContent('0/2');

        fireEvent.click(screen.getByRole('button', { name: 'page 2' }));
        expect(usePortalMapClusterMembersMock).toHaveBeenLastCalledWith(filters, expect.anything(), cluster.id, 2, '/doi-search');

        // The debounced list response can arrive after the user opens the cluster.
        const synchronized = { ...filters, bounds: { north: 53, south: 51, east: 14, west: 12 } };
        rerender(<PortalMap filters={synchronized} maxZoom={18} basemap={basemap} hideHeader />);
        act(() => mapEvents.get('moveend')?.());
        expect(usePortalMapClusterMembersMock).toHaveBeenLastCalledWith(synchronized, expect.anything(), cluster.id, 2, '/doi-search');

        // Another order of the list changes nothing on the map.
        rerender(<PortalMap filters={{ ...synchronized, sort: 'title-asc' }} maxZoom={18} basemap={basemap} hideHeader />);
        expect(screen.getByTestId('cluster-members-panel')).toHaveTextContent(cluster.id);
        rerender(<PortalMap filters={synchronized} maxZoom={18} basemap={basemap} hideHeader />);

        fireEvent.click(screen.getByRole('button', { name: 'close' }));
        expect(screen.queryByTestId('cluster-members-panel')).not.toBeInTheDocument();
        expect(usePortalMapClusterMembersMock).toHaveBeenLastCalledWith(synchronized, null, null, 1, '/doi-search');

        fireEvent.click(screen.getByTestId('cluster-layer'));
        mockMap.getZoom.mockReturnValueOnce(5);
        act(() => mapEvents.get('moveend')?.());
        expect(screen.queryByTestId('cluster-members-panel')).not.toBeInTheDocument();

        fireEvent.click(screen.getByTestId('cluster-layer'));
        rerender(<PortalMap filters={{ ...synchronized, query: 'ocean' }} maxZoom={18} basemap={basemap} hideHeader />);
        expect(screen.queryByTestId('cluster-members-panel')).not.toBeInTheDocument();
    });

    it.each([
        [17, 19, '17 of 19 results have no position or cover the whole globe'],
        [1, 19, '1 of 19 results has no position or covers the whole globe'],
        [1, 1, '1 of 1 result has no position or covers the whole globe'],
        [1_234, 35_638, '1,234 of 35,638 results have no position or cover the whole globe'],
    ])('names %d of %d results without a position on the map', (resourcesWithoutPosition, totalResources, text) => {
        mapQueryState.result.data = response({ meta: { ...response().meta, totalResources, resourcesWithoutPosition } });

        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} hideHeader />);

        expect(screen.getByTestId('portal-map-without-position')).toHaveTextContent(text);
    });

    it.each([
        ['every result has a position', { totalResources: 19, resourcesWithoutPosition: 0 }],
        ['a cached response has no counts yet', {}],
    ])('shows no note when %s', (_, counts) => {
        mapQueryState.result.data = response({ meta: { ...response().meta, ...counts } });

        render(<PortalMap filters={filters} maxZoom={18} basemap={basemap} hideHeader />);

        expect(screen.queryByTestId('portal-map-without-position')).not.toBeInTheDocument();
    });

    it('reports the total location count returned with an extent request', () => {
        const onLocationCountChange = vi.fn();
        mapQueryState.result.data = response({ meta: { ...response().meta, totalLocations: 35_638, visibleLocations: 120 } });

        render(<PortalMap filters={{ ...filters, mapFilterEnabled: false }} maxZoom={18} basemap={basemap} onLocationCountChange={onLocationCountChange} />);

        expect(onLocationCountChange).toHaveBeenCalledWith(35_638);
        expect(screen.getAllByText(/35[.,]638 locations/)[0]).toBeInTheDocument();
    });
});

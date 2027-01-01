import '@testing-library/jest-dom/vitest';

import { render } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PortalMapFeature } from '@/types/portal';

const leafletState = vi.hoisted(() => ({
    markers: [] as Array<{
        position: [number, number];
        options: Record<string, unknown>;
        events: Record<string, () => void>;
        bindPopup: ReturnType<typeof vi.fn>;
    }>,
    layers: [] as unknown[],
    boundsArguments: [] as Array<[[number, number], [number, number]]>,
}));

const mapMock = vi.hoisted(() => ({
    fitBounds: vi.fn(),
    setView: vi.fn(),
    getBoundsZoom: vi.fn(() => 8),
    getZoom: vi.fn(() => 5),
    getCenter: vi.fn(() => ({ lat: 0, lng: 180 })),
    removeLayer: vi.fn(),
}));

vi.mock('react-leaflet', () => ({ useMap: () => mapMock }));
vi.mock('leaflet', () => ({
    default: {
        divIcon: vi.fn((options) => options),
        layerGroup: vi.fn(() => ({
            addLayer: (layer: unknown) => leafletState.layers.push(layer),
            addTo: vi.fn(),
        })),
        marker: vi.fn((position: [number, number], options: Record<string, unknown>) => {
            const marker = {
                position,
                options,
                events: {} as Record<string, () => void>,
                on(event: string, callback: () => void) {
                    marker.events[event] = callback;
                },
                bindPopup: vi.fn(),
            };
            leafletState.markers.push(marker);
            return marker;
        }),
        latLngBounds: vi.fn((southWest: [number, number], northEast: [number, number]) => {
            leafletState.boundsArguments.push([southWest, northEast]);

            return {
                isValid: () => true,
                getNorthEast: () => ({ equals: () => false }),
                getSouthWest: () => ({}),
            };
        }),
        point: vi.fn((x: number, y: number) => ({ x, y })),
    },
}));

import { ClusterLayer } from '@/components/portal/PortalMapCluster';

describe('PortalMapCluster', () => {
    beforeEach(() => {
        leafletState.markers = [];
        leafletState.layers = [];
        leafletState.boundsArguments = [];
        mapMock.getCenter.mockReturnValue({ lat: 0, lng: 180 });
        mapMock.getZoom.mockReturnValue(5);
        mapMock.getBoundsZoom.mockReturnValue(8);
    });

    it('renders the server-provided cluster distribution and navigates into its anchor bounds on click', () => {
        const features: PortalMapFeature[] = [
            {
                kind: 'cluster',
                id: 'z5:1:2',
                position: { lat: 52, lng: 13 },
                bounds: { north: 53, south: 51, east: 14, west: 12 },
                navigationBounds: { north: 52.2, south: 51.8, east: 13.2, west: 12.8 },
                count: 25,
                resourceTypeCounts: { dataset: 20, 'physical-object': 5 },
            },
        ];

        render(<ClusterLayer features={features} maxZoom={18} />);

        expect(leafletState.markers).toHaveLength(1);
        expect(String((leafletState.markers[0].options.icon as { html: string }).html)).toContain('25');
        leafletState.markers[0].events.click();
        const bounds = leafletState.boundsArguments.at(-1)!;
        expect(bounds[0][0]).toBeCloseTo(51.8);
        expect(bounds[0][1]).toBeCloseTo(12.8);
        expect(bounds[1][0]).toBeCloseTo(52.2);
        expect(bounds[1][1]).toBeCloseTo(13.2);
        const [center, zoom, options] = mapMock.setView.mock.calls.at(-1)!;
        expect(center[0]).toBeCloseTo(52);
        expect(center[1]).toBeCloseTo(13);
        expect(zoom).toBe(8);
        expect(options).toEqual({ animate: true });
        expect(mapMock.fitBounds).not.toHaveBeenCalled();
    });

    it('renders IGSN clusters from their material composition', () => {
        const features: PortalMapFeature[] = [
            {
                kind: 'cluster',
                id: 'z5:material',
                position: { lat: 52, lng: 13 },
                bounds: { north: 53, south: 51, east: 14, west: 12 },
                count: 5,
                resourceTypeCounts: { 'physical-object': 5 },
                composition: {
                    dimension: 'material',
                    counts: { rock: 3, liquid: 2 },
                },
            },
        ];

        render(<ClusterLayer features={features} maxZoom={18} />);

        const html = String((leafletState.markers[0].options.icon as { html: string }).html);
        expect(html).toContain('#6F4E37');
        expect(html).toContain('#0072B2');
        expect(html).not.toContain('#F97316');
    });

    it('rebases an antimeridian cluster and fits its wrapped bounds on the visible world copy', () => {
        const features: PortalMapFeature[] = [
            {
                kind: 'cluster',
                id: 'z5:edge',
                position: { lat: 0, lng: -179 },
                bounds: { north: 5, south: -5, west: 170, east: -170 },
                navigationBounds: { north: 1, south: -1, west: 179, east: -179 },
                count: 2,
                resourceTypeCounts: { dataset: 2 },
            },
        ];

        render(<ClusterLayer features={features} maxZoom={18} />);
        expect(leafletState.markers[0].position).toEqual([0, 181]);
        leafletState.markers[0].events.click();

        expect(leafletState.boundsArguments).toEqual([
            [
                [-1, 179],
                [1, 181],
            ],
        ]);
        expect(mapMock.setView).toHaveBeenCalledWith([0, 181], 8, { animate: true });
    });

    it('never zooms out when legacy geometry bounds cover the world', () => {
        mapMock.getZoom.mockReturnValue(7);
        mapMock.getBoundsZoom.mockReturnValue(1);
        const features: PortalMapFeature[] = [
            {
                kind: 'cluster',
                id: 'z7:spitsbergen',
                position: { lat: 78.39, lng: 14.98 },
                bounds: { north: 90, south: -90, east: 180, west: -180 },
                count: 39,
                resourceTypeCounts: { dataset: 39 },
            },
        ];

        render(<ClusterLayer features={features} maxZoom={18} />);
        leafletState.markers[0].events.click();

        const [center, zoom, options] = mapMock.setView.mock.calls.at(-1)!;
        expect(center[0]).toBeCloseTo(78.39);
        expect(center[1]).toBeCloseTo(14.98);
        expect(zoom).toBe(8);
        expect(options).toEqual({ animate: true });
    });

    it('limits a large cluster expansion to four zoom levels', () => {
        mapMock.getBoundsZoom.mockReturnValue(18);
        const features: PortalMapFeature[] = [
            {
                kind: 'cluster',
                id: 'z5:fast',
                position: { lat: 52, lng: 13 },
                bounds: { north: 53, south: 51, east: 14, west: 12 },
                navigationBounds: { north: 52.01, south: 52, east: 13.01, west: 13 },
                count: 2,
                resourceTypeCounts: { dataset: 2 },
            },
        ];

        render(<ClusterLayer features={features} maxZoom={18} />);
        leafletState.markers[0].events.click();

        expect(mapMock.setView).toHaveBeenCalledWith([52, 13], 9, { animate: true });
    });

    it('opens terminal cluster members at the configured maximum zoom', () => {
        mapMock.getZoom.mockReturnValue(7);
        const onExpandCluster = vi.fn();
        const feature: PortalMapFeature = {
            kind: 'cluster',
            id: 'z7:terminal',
            position: { lat: 52, lng: 13 },
            bounds: { north: 52, south: 52, east: 13, west: 13 },
            navigationBounds: { north: 52, south: 52, east: 13, west: 13 },
            count: 2,
            resourceTypeCounts: { dataset: 2 },
        };

        render(<ClusterLayer features={[feature]} maxZoom={7} onExpandCluster={onExpandCluster} />);
        leafletState.markers[0].events.click();

        expect(onExpandCluster).toHaveBeenCalledWith(feature);
        expect(mapMock.setView).not.toHaveBeenCalled();
    });

    it('leaves placeholder clusters non-interactive while the map refreshes', () => {
        const features: PortalMapFeature[] = [
            {
                kind: 'cluster',
                id: 'z5:stale',
                position: { lat: 52, lng: 13 },
                bounds: { north: 53, south: 51, east: 14, west: 12 },
                count: 2,
                resourceTypeCounts: { dataset: 2 },
            },
        ];

        render(<ClusterLayer features={features} maxZoom={18} interactive={false} />);

        expect(leafletState.markers[0].options.interactive).toBe(false);
        expect(leafletState.markers[0].events.click).toBeUndefined();
    });

    it('binds a resource popup to a point marker', () => {
        const features: PortalMapFeature[] = [
            {
                kind: 'resource',
                id: '12',
                position: { lat: 52.5, lng: -179 },
                bounds: { north: 52.5, south: 52.5, east: -179, west: -179 },
                geometry: { type: 'point', latitude: 52.5, longitude: -179 },
                resource: {
                    id: 4,
                    identifier: '10.5880/test',
                    title: '<Mapped sample>',
                    creators: [{ name: 'Ada Example' }],
                    resourceType: { slug: 'physical-object', name: 'Physical Object' },
                    landingPageUrl: '/10.5880/test/mapped-sample',
                },
            },
        ];

        render(<ClusterLayer features={features} maxZoom={18} />);

        expect(leafletState.markers).toHaveLength(1);
        expect(leafletState.markers[0].position).toEqual([52.5, 181]);
        expect(leafletState.markers[0].bindPopup).toHaveBeenCalledWith(expect.stringContaining('&lt;Mapped sample&gt;'), {
            minWidth: 200,
            maxWidth: 280,
        });
    });

    it.each([
        ['box', { type: 'box' as const, north: 53, south: 51, east: 14, west: 12 }],
        [
            'polygon',
            {
                type: 'polygon' as const,
                points: [
                    { latitude: 51, longitude: 12 },
                    { latitude: 51, longitude: 14 },
                    { latitude: 53, longitude: 13 },
                ],
            },
        ],
    ])('shows a normal marker with a popup for a single %s at detail zoom', (_, geometry) => {
        const features: PortalMapFeature[] = [
            {
                kind: 'resource',
                id: '14',
                position: { lat: 52, lng: 13 },
                bounds: { north: 53, south: 51, east: 14, west: 12 },
                geometry,
                resource: {
                    id: 6,
                    identifier: '10.5880/survey',
                    title: 'Regional survey',
                    creators: [],
                    resourceType: { slug: 'dataset', name: 'Dataset' },
                    landingPageUrl: '/10.5880/survey',
                },
            },
        ];

        render(<ClusterLayer features={features} maxZoom={18} />);

        expect(leafletState.markers).toHaveLength(1);
        expect(leafletState.markers[0].position).toEqual([52, 13]);
        expect(leafletState.markers[0].options.icon).toMatchObject({ className: 'portal-circle-marker' });
        expect(leafletState.markers[0].bindPopup).toHaveBeenCalledWith(expect.stringContaining('Regional survey'), expect.anything());
    });

    it('uses material presentation for an IGSN marker and popup', () => {
        const features: PortalMapFeature[] = [
            {
                kind: 'resource',
                id: '13',
                position: { lat: 52.5, lng: 13 },
                bounds: { north: 52.5, south: 52.5, east: 13, west: 13 },
                geometry: { type: 'point', latitude: 52.5, longitude: 13 },
                resource: {
                    id: 5,
                    identifier: '10.60510/test',
                    title: 'Mapped porewater sample',
                    creators: [{ name: 'Ada Example' }],
                    resourceType: { slug: 'physical-object', name: 'Physical Object' },
                    presentation: { dimension: 'material', key: 'liquid', label: 'Liquid', status: 'value' },
                    igsn: { sampleType: 'Individual Sample', material: 'Liquid>aqueous', materialLabel: 'Liquid › aqueous' },
                    landingPageUrl: '/10.60510/test/mapped-sample',
                },
            },
        ];

        render(<ClusterLayer features={features} maxZoom={18} />);

        const html = String((leafletState.markers[0].options.icon as { html: string }).html);
        expect(html).toContain('#0072B2');
        expect(leafletState.markers[0].bindPopup).toHaveBeenCalledWith(expect.stringContaining('Material: Liquid › aqueous'), {
            minWidth: 200,
            maxWidth: 280,
        });
        expect(leafletState.markers[0].bindPopup).toHaveBeenCalledWith(expect.not.stringContaining('Physical Object'), expect.anything());
    });
});

/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen, within } from '@tests/vitest/utils/render';
import L from 'leaflet';
import { MapContainer } from 'react-leaflet';
import { describe, expect, it, vi } from 'vitest';

const fitBoundsMock = vi.hoisted(() => vi.fn());

vi.mock('@/components/maps/OpenFreeMapBasemap', () => ({ OpenFreeMapBasemap: vi.fn(() => null) }));

// Mock react-leaflet components since they require browser APIs
vi.mock('react-leaflet', () => ({
    MapContainer: vi.fn(({ children, boundsOptions, maxBounds, maxBoundsViscosity, worldCopyJump }) => (
        <div
            data-testid="leaflet-map"
            data-max-bounds={JSON.stringify(maxBounds)}
            data-bounds-options={JSON.stringify(boundsOptions)}
            data-max-bounds-viscosity={String(maxBoundsViscosity)}
            data-world-copy-jump={String(worldCopyJump)}
        >
            {children}
        </div>
    )),
    Marker: vi.fn(({ position, children }) => (
        <div data-testid="marker" data-position={JSON.stringify(position)}>
            {children}
        </div>
    )),
    Popup: vi.fn(({ children }) => <div data-testid="popup">{children}</div>),
    Rectangle: vi.fn(({ bounds, children }) => (
        <div data-testid="rectangle" data-bounds={JSON.stringify(bounds)}>
            {children}
        </div>
    )),
    Polygon: vi.fn(({ positions, children }) => (
        <div data-testid="polygon" data-positions={JSON.stringify(positions)}>
            {children}
        </div>
    )),
    Polyline: vi.fn(({ positions, children }) => (
        <div data-testid="polyline" data-positions={JSON.stringify(positions)}>
            {children}
        </div>
    )),
    CircleMarker: vi.fn(({ center, children, eventHandlers }) => (
        <div
            data-testid="circle-marker"
            data-center={JSON.stringify(center)}
            onMouseOver={() => eventHandlers?.mouseover()}
            onMouseOut={() => eventHandlers?.mouseout()}
        >
            {children}
        </div>
    )),
    Tooltip: vi.fn(({ children, direction, sticky }) => (
        <div data-testid="tooltip" data-direction={direction} data-sticky={String(sticky)}>
            {children}
        </div>
    )),
    useMap: vi.fn(() => ({
        fitBounds: fitBoundsMock,
        getSize: () => ({ x: 400, y: 400 }),
        on: vi.fn(),
        off: vi.fn(),
        invalidateSize: vi.fn(),
        getContainer: vi.fn(() => document.createElement('div')),
    })),
}));

// Mock leaflet
vi.mock('leaflet', async () => {
    const actual = await vi.importActual<typeof L>('leaflet');
    return {
        ...actual,
        default: {
            ...actual,
            latLngBounds: vi.fn((points) => ({
                isValid: () => points.length > 0,
                _southWest: points[0],
                _northEast: points[points.length - 1],
            })),
            Icon: {
                Default: {
                    prototype: {},
                    mergeOptions: vi.fn(),
                },
            },
        },
        latLngBounds: vi.fn((points) => ({
            isValid: () => points.length > 0,
        })),
    };
});

// Mock leaflet CSS import
vi.mock('leaflet/dist/leaflet.css', () => ({}));

// Mock marker icons
vi.mock('leaflet/dist/images/marker-icon-2x.png', () => ({ default: 'marker-icon-2x.png' }));
vi.mock('leaflet/dist/images/marker-icon.png', () => ({ default: 'marker-icon.png' }));
vi.mock('leaflet/dist/images/marker-shadow.png', () => ({ default: 'marker-shadow.png' }));

import { OpenFreeMapBasemap } from '@/components/maps/OpenFreeMapBasemap';
import { LocationSection } from '@/pages/LandingPages/components/LocationSection';

const basemap = {
    provider: 'openfreemap',
    styleUrl: 'https://maps.example.test/light',
    darkStyleUrl: 'https://maps.example.test/dark',
    language: 'en',
} as const;

describe('historical location failures', () => {
    const point = {
        id: 1,
        place: 'GFZ',
        geo_type: 'point',
        point_latitude: 52.38,
        point_longitude: 13.06,
        west_bound_longitude: null,
        east_bound_longitude: null,
        south_bound_latitude: null,
        north_bound_latitude: null,
        polygon_points: null,
    };
    it('renders historical repeated coordinates', () => {
        render(<LocationSection geoLocations={[point, { ...point, id: 2 }, { ...point, id: 3 }]} />);
        expect(screen.getAllByTestId('marker')).toHaveLength(3);
    });
    it('renders valid geometries while identifying invalid stored coordinates', () => {
        render(<LocationSection geoLocations={[point, { ...point, id: 2, point_latitude: NaN }]} />);
        expect(screen.getAllByTestId('marker')).toHaveLength(1);
        expect(screen.getByTestId('invalid-geolocation-message')).toBeInTheDocument();
    });
    it.each(['polygon', 'line'])('omits a malformed %s while drawing a valid sibling location', (geo_type) => {
        const invalidPath = {
            ...point,
            id: 2,
            geo_type,
            point_latitude: null,
            point_longitude: null,
            polygon_points: [
                { latitude: '52,38', longitude: 13.06 },
                { latitude: 53, longitude: 13 },
                { latitude: 53, longitude: 14 },
            ],
        } as unknown as typeof point;
        render(<LocationSection geoLocations={[point, invalidPath]} />);
        expect(screen.getAllByTestId('marker')).toHaveLength(1);
        expect(screen.queryByTestId('polygon')).not.toBeInTheDocument();
        expect(screen.queryByTestId('polyline')).not.toBeInTheDocument();
        expect(screen.getByTestId('invalid-geolocation-message')).toBeInTheDocument();
    });
    it('protects sample metadata formatting from missing coordinates', () => {
        render(<LocationSection geoLocations={[{ ...point, point_latitude: undefined } as unknown as typeof point]} samplingLocation />);
        expect(screen.getByTestId('invalid-geolocation-message')).toBeInTheDocument();
    });
    it('contains unexpected map mount failures and recovers when locations change', () => {
        const original = vi.mocked(MapContainer).getMockImplementation()!;
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(MapContainer).mockImplementation(() => {
            throw new Error('map failed');
        });
        try {
            const { rerender } = render(<LocationSection geoLocations={[point]} />);
            expect(screen.getByRole('status')).toHaveTextContent('The location map is currently unavailable.');
            expect(screen.getByText('Location')).toBeInTheDocument();
            vi.mocked(MapContainer).mockImplementation(original);
            rerender(<LocationSection geoLocations={[{ ...point, point_latitude: 53 }]} />);
            expect(screen.getByTestId('leaflet-map')).toBeInTheDocument();
        } finally {
            vi.mocked(MapContainer).mockImplementation(original);
            consoleError.mockRestore();
        }
    });
});

describe('LocationSection', () => {
    describe('rendering', () => {
        it('does not render when geoLocations is empty', () => {
            const { container } = render(<LocationSection geoLocations={[]} />);
            expect(container.firstChild).toBeNull();
        });

        it('does not render when geoLocations only has place names without coordinates', () => {
            const { container } = render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'Some Place',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: null,
                        },
                    ]}
                />,
            );
            expect(container.firstChild).toBeNull();
        });

        it('renders the section title', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'Test Location',
                            point_longitude: 13.0661,
                            point_latitude: 52.3806,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: null,
                        },
                    ]}
                />,
            );

            expect(screen.getByText('Location')).toBeInTheDocument();
        });

        it('renders MapContainer when valid coordinates exist', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'GFZ Potsdam',
                            point_longitude: 13.0661,
                            point_latitude: 52.3806,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: null,
                        },
                    ]}
                />,
            );

            expect(screen.getByTestId('map-container')).toBeInTheDocument();
        });

        it('renders maps with a 1:1 aspect ratio and a single bounded world', () => {
            render(
                <LocationSection
                    basemap={basemap}
                    geoLocations={[
                        {
                            id: 1,
                            place: 'GFZ Potsdam',
                            point_longitude: 13.0661,
                            point_latitude: 52.3806,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: 'point',
                        },
                    ]}
                />,
            );

            expect(screen.getByTestId('map-container')).toHaveClass('aspect-square');
            expect(screen.getByTestId('leaflet-map').dataset.maxBounds).toBe('[[-90,-180],[90,180]]');
            expect(JSON.parse(screen.getByTestId('leaflet-map').dataset.boundsOptions || '{}')).toEqual({ padding: [20, 20], maxZoom: 2 });
            expect(screen.getByTestId('leaflet-map').dataset.maxBoundsViscosity).toBe('1');
            expect(screen.getByTestId('leaflet-map').dataset.worldCopyJump).toBe('false');
            expect(vi.mocked(MapContainer).mock.lastCall?.[0]).toMatchObject({ minZoom: 1, maxZoom: 18 });
            expect(vi.mocked(OpenFreeMapBasemap).mock.lastCall?.[0]).toMatchObject({ renderWorldCopies: false, maxZoom: 18 });
            expect(fitBoundsMock).toHaveBeenCalledWith(expect.anything(), { padding: [20, 20], maxZoom: 2 });
        });

        it('can render sampling details and the map as independently headed cards', () => {
            const geoLocations = [
                {
                    id: 1,
                    place: 'GFZ Potsdam',
                    point_longitude: 13.0661,
                    point_latitude: 52.3806,
                    west_bound_longitude: null,
                    east_bound_longitude: null,
                    south_bound_latitude: null,
                    north_bound_latitude: null,
                    polygon_points: null,
                    geo_type: 'point',
                },
            ];

            const { rerender } = render(<LocationSection samplingLocation content="details" heading="Location" geoLocations={geoLocations} />);

            expect(screen.getByRole('heading', { name: 'Location' })).toHaveAttribute('id', 'heading-location');
            expect(screen.queryByTestId('map-container')).not.toBeInTheDocument();

            rerender(<LocationSection samplingLocation content="map" heading="Map" geoLocations={geoLocations} />);

            expect(screen.getByRole('heading', { name: 'Map' })).toHaveAttribute('id', 'heading-map');
            expect(screen.getByTestId('map-container')).toBeInTheDocument();
        });
    });

    describe('point locations', () => {
        it('renders a Marker for point coordinates', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'Test Point',
                            point_longitude: 13.0661,
                            point_latitude: 52.3806,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: null,
                        },
                    ]}
                />,
            );

            const marker = screen.getByTestId('marker');
            expect(marker).toBeInTheDocument();
            expect(marker.dataset.position).toBe('[52.3806,13.0661]');
        });

        it('renders multiple Markers for multiple points', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'Point 1',
                            point_longitude: 10.0,
                            point_latitude: 50.0,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: null,
                        },
                        {
                            id: 2,
                            place: 'Point 2',
                            point_longitude: 12.0,
                            point_latitude: 52.0,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: null,
                        },
                    ]}
                />,
            );

            const markers = screen.getAllByTestId('marker');
            expect(markers).toHaveLength(2);
        });

        it('renders the location description in the point marker popup', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'KOU Kourou maintained by: Bureau Central de Magnétisme Terrestre, BCMT',
                            point_longitude: -52.73,
                            point_latitude: 5.21,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: 'point',
                        },
                    ]}
                />,
            );

            expect(screen.getByTestId('popup')).toHaveTextContent('KOU Kourou maintained by: Bureau Central de Magnétisme Terrestre, BCMT');
        });

        it('keeps each description associated with its point marker', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'KOU Kourou',
                            point_longitude: -52.73,
                            point_latitude: 5.21,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: 'point',
                        },
                        {
                            id: 2,
                            place: 'NGK Niemegk',
                            point_longitude: 12.68,
                            point_latitude: 52.07,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: 'point',
                        },
                    ]}
                />,
            );

            const markers = screen.getAllByTestId('marker');
            expect(within(markers[0]).getByTestId('popup')).toHaveTextContent('KOU Kourou');
            expect(within(markers[0]).queryByText('NGK Niemegk')).not.toBeInTheDocument();
            expect(within(markers[1]).getByTestId('popup')).toHaveTextContent('NGK Niemegk');
            expect(within(markers[1]).queryByText('KOU Kourou')).not.toBeInTheDocument();
        });

        it('does not render empty popups for point markers without descriptions', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: null,
                            point_longitude: 10.0,
                            point_latitude: 50.0,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: 'point',
                        },
                        {
                            id: 2,
                            place: '   ',
                            point_longitude: 12.0,
                            point_latitude: 52.0,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: 'point',
                        },
                    ]}
                />,
            );

            expect(screen.getAllByTestId('marker')).toHaveLength(2);
            expect(screen.queryByTestId('popup')).not.toBeInTheDocument();
        });
    });

    describe('bounding box locations', () => {
        it('renders a Rectangle for bounding box coordinates', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'Germany',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: 5.87,
                            east_bound_longitude: 15.04,
                            south_bound_latitude: 47.27,
                            north_bound_latitude: 55.06,
                            polygon_points: null,
                            geo_type: null,
                        },
                    ]}
                />,
            );

            const rectangle = screen.getByTestId('rectangle');
            expect(rectangle).toBeInTheDocument();

            const bounds = JSON.parse(rectangle.dataset.bounds || '[]');
            expect(bounds).toEqual([
                [47.27, 5.87],
                [55.06, 15.04],
            ]);
        });

        it('renders the approved GFLMU0020 sampling-location rows and rectangle, never a line', () => {
            render(
                <LocationSection
                    samplingLocation
                    igsn={{ coordinate_system: null } as never}
                    geoLocations={[
                        {
                            id: 20,
                            place: 'Heppenheim/Bergstraße, Germany',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: 8.68799,
                            east_bound_longitude: 8.69644,
                            south_bound_latitude: 49.6288,
                            north_bound_latitude: 49.6344,
                            polygon_points: null,
                            geo_type: 'box',
                            country: 'Germany',
                            city: 'Heppenheim',
                        },
                    ]}
                />,
            );

            expect(screen.getByRole('heading', { name: 'Sampling Location' })).toBeInTheDocument();
            expect(screen.getByText('49.628800')).toBeInTheDocument();
            expect(screen.getByText('8.687990')).toBeInTheDocument();
            expect(screen.getByText('49.634400')).toBeInTheDocument();
            expect(screen.getByText('8.696440')).toBeInTheDocument();
            expect(screen.getByText('Location Name').nextElementSibling).toHaveTextContent('Heppenheim/Bergstraße, Germany');
            expect(screen.getByTestId('rectangle')).toBeInTheDocument();
            expect(screen.queryByTestId('polyline')).not.toBeInTheDocument();
        });

        it('renders location and locality descriptions as separate sampling-location rows', () => {
            render(
                <LocationSection
                    samplingLocation
                    geoLocations={[
                        {
                            id: 21,
                            place: 'Field site',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: null,
                            location_description: 'General location',
                            locality_description: 'Detailed locality',
                        },
                    ]}
                />,
            );

            expect(screen.getByText('Location Description').nextElementSibling).toHaveTextContent('General location');
            expect(screen.getByText('Locality Description').nextElementSibling).toHaveTextContent('Detailed locality');
        });

        it('renders only the first legacy elevation and final depth without requiring mappable coordinates', () => {
            render(
                <LocationSection
                    samplingLocation
                    geoLocations={[]}
                    igsn={
                        {
                            elevation_ranges: [
                                { start: '100', end: '125', unit: 'm', end_unit: 'm' },
                                { start: '200', end: '225', unit: 'ft', end_unit: 'ft' },
                            ],
                        } as never
                    }
                />,
            );

            expect(screen.getByRole('heading', { name: 'Sampling Location' })).toBeInTheDocument();
            expect(screen.getByText('Elevation').nextElementSibling).toHaveTextContent('100 m');
            expect(screen.getByText('Final Depth').nextElementSibling).toHaveTextContent('125 m');
            expect(screen.queryByText(/200/)).not.toBeInTheDocument();
            expect(screen.queryByText(/225/)).not.toBeInTheDocument();
            expect(screen.queryByTestId('map-container')).not.toBeInTheDocument();
        });

        it('uses the start unit for final depth when the legacy end unit is missing', () => {
            render(
                <LocationSection
                    samplingLocation
                    geoLocations={[]}
                    igsn={{ elevation_ranges: [{ start: '-1911.984', end: '-1912.937', unit: 'm', end_unit: null }] } as never}
                />,
            );

            expect(screen.getByText('Elevation').nextElementSibling).toHaveTextContent('-1911.984 m');
            expect(screen.getByText('Final Depth').nextElementSibling).toHaveTextContent('-1912.937 m');
        });
    });

    describe('polygon locations', () => {
        it('renders a Polygon for polygon coordinates', () => {
            const polygonPoints = [
                { longitude: 9.19, latitude: 47.66 },
                { longitude: 9.37, latitude: 47.5 },
                { longitude: 9.63, latitude: 47.5 },
                { longitude: 9.19, latitude: 47.66 },
            ];

            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'Lake Constance',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: polygonPoints,
                            geo_type: null,
                        },
                    ]}
                />,
            );

            const polygon = screen.getByTestId('polygon');
            expect(polygon).toBeInTheDocument();

            const positions = JSON.parse(polygon.dataset.positions || '[]');
            expect(positions).toEqual([
                [47.66, 9.19],
                [47.5, 9.37],
                [47.5, 9.63],
                [47.66, 9.19],
            ]);
        });

        it('does not render Polygon with less than 3 points', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'Invalid Polygon',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: [
                                { longitude: 9.19, latitude: 47.66 },
                                { longitude: 9.37, latitude: 47.5 },
                            ],
                            geo_type: null,
                        },
                    ]}
                />,
            );

            expect(screen.queryByTestId('polygon')).not.toBeInTheDocument();
            expect(screen.getByTestId('invalid-geolocation-message')).toBeInTheDocument();
        });
    });

    describe('line locations', () => {
        it('renders a Polyline and coordinate tooltips for every waypoint', () => {
            const linePoints = [
                { longitude: 13.0661, latitude: 52.3806 },
                { longitude: 14.1234, latitude: 53.9876 },
                { longitude: 15.5, latitude: 54.25 },
            ];

            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'Survey line',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: linePoints,
                            geo_type: 'line',
                        },
                    ]}
                />,
            );

            expect(screen.getByTestId('polyline')).toBeInTheDocument();
            expect(screen.getAllByTestId('circle-marker')).toHaveLength(3);
            expect(screen.queryByTestId('tooltip')).not.toBeInTheDocument();
            screen.getAllByTestId('circle-marker').forEach((waypoint) => fireEvent.mouseOver(waypoint));
            expect(screen.getAllByTestId('tooltip')).toHaveLength(3);
            expect(screen.getByText('Lat: 52.380600, Lon: 13.066100')).toBeInTheDocument();
            expect(screen.getByText('Lat: 53.987600, Lon: 14.123400')).toBeInTheDocument();
            expect(screen.getByText('Lat: 54.250000, Lon: 15.500000')).toBeInTheDocument();
        });
    });
    describe('mixed locations', () => {
        it('renders all geometry types together', () => {
            render(
                <LocationSection
                    geoLocations={[
                        // Point
                        {
                            id: 1,
                            place: 'Berlin',
                            point_longitude: 13.405,
                            point_latitude: 52.52,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: null,
                        },
                        // Box
                        {
                            id: 2,
                            place: 'Bavaria',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: 8.97,
                            east_bound_longitude: 13.84,
                            south_bound_latitude: 47.27,
                            north_bound_latitude: 50.56,
                            polygon_points: null,
                            geo_type: null,
                        },
                        // Polygon
                        {
                            id: 3,
                            place: 'Alps',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: [
                                { longitude: 10, latitude: 47.5 },
                                { longitude: 12, latitude: 47 },
                                { longitude: 14, latitude: 47.5 },
                                { longitude: 10, latitude: 47.5 },
                            ],
                            geo_type: null,
                        },
                    ]}
                />,
            );

            expect(screen.getByTestId('marker')).toBeInTheDocument();
            expect(screen.getByTestId('rectangle')).toBeInTheDocument();
            expect(screen.getByTestId('polygon')).toBeInTheDocument();
        });

        it('shows a global coverage message without rendering a map for global-only coverage', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'World',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: -180,
                            east_bound_longitude: 180,
                            south_bound_latitude: -90,
                            north_bound_latitude: 90,
                            polygon_points: null,
                            geo_type: 'box',
                        },
                    ]}
                />,
            );

            expect(screen.getByText('Location')).toBeInTheDocument();
            expect(screen.getByTestId('global-coverage-message')).toHaveTextContent('This dataset has global spatial coverage.');
            expect(screen.queryByTestId('map-container')).not.toBeInTheDocument();
            expect(screen.queryByTestId('rectangle')).not.toBeInTheDocument();
        });

        it('renders local point geometry and the message for mixed global and point coverage', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'World',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: -180,
                            east_bound_longitude: 180,
                            south_bound_latitude: -90,
                            north_bound_latitude: 90,
                            polygon_points: null,
                            geo_type: 'box',
                        },
                        {
                            id: 2,
                            place: 'Potsdam',
                            point_longitude: 13.0661,
                            point_latitude: 52.3806,
                            west_bound_longitude: null,
                            east_bound_longitude: null,
                            south_bound_latitude: null,
                            north_bound_latitude: null,
                            polygon_points: null,
                            geo_type: 'point',
                        },
                    ]}
                />,
            );

            expect(screen.getByTestId('global-coverage-message')).toBeInTheDocument();
            expect(screen.getByTestId('marker')).toBeInTheDocument();
            expect(screen.queryByTestId('rectangle')).not.toBeInTheDocument();
        });

        it('renders only local rectangles for mixed global and local box coverage', () => {
            render(
                <LocationSection
                    geoLocations={[
                        {
                            id: 1,
                            place: 'World',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: -180,
                            east_bound_longitude: 180,
                            south_bound_latitude: -90,
                            north_bound_latitude: 90,
                            polygon_points: null,
                            geo_type: 'box',
                        },
                        {
                            id: 2,
                            place: 'Germany',
                            point_longitude: null,
                            point_latitude: null,
                            west_bound_longitude: 5.87,
                            east_bound_longitude: 15.04,
                            south_bound_latitude: 47.27,
                            north_bound_latitude: 55.06,
                            polygon_points: null,
                            geo_type: 'box',
                        },
                    ]}
                />,
            );

            const rectangles = screen.getAllByTestId('rectangle');
            expect(rectangles).toHaveLength(1);
            expect(JSON.parse(rectangles[0].dataset.bounds || '[]')).toEqual([
                [47.27, 5.87],
                [55.06, 15.04],
            ]);
        });
    });

    describe('OpenFreeMap background', () => {
        const sampleGeoLocations = [
            {
                id: 1,
                place: 'Test',
                point_longitude: 10.0,
                point_latitude: 50.0,
                west_bound_longitude: null,
                east_bound_longitude: null,
                south_bound_latitude: null,
                north_bound_latitude: null,
                polygon_points: null,
                geo_type: null,
            },
        ];

        it.each(['map', 'combined'] as const)('switches styles in the %s card without replacing the Leaflet map or geometry', (content) => {
            const props = { basemap, geoLocations: sampleGeoLocations, content };
            const { rerender } = render(<LocationSection {...props} />);
            const map = screen.getByTestId('leaflet-map');
            const marker = screen.getByTestId('marker');
            const layer = vi.mocked(OpenFreeMapBasemap);
            expect(layer.mock.lastCall?.[0].config).toMatchObject({ language: 'en', styleUrl: basemap.styleUrl });
            rerender(<LocationSection {...props} isDark />);
            expect(layer.mock.lastCall?.[0].config).toMatchObject({ language: 'en', styleUrl: basemap.darkStyleUrl });
            expect(screen.getByTestId('leaflet-map')).toBe(map);
            expect(screen.getByTestId('marker')).toBe(marker);
            rerender(<LocationSection {...props} />);
            expect(layer.mock.lastCall?.[0].config.styleUrl).toBe(basemap.styleUrl);
        });

        it('keeps the marker and map available through loading, failure and recovery', () => {
            render(<LocationSection geoLocations={sampleGeoLocations} basemap={basemap} />);
            const marker = screen.getByTestId('marker');
            const { onStatusChange } = vi.mocked(OpenFreeMapBasemap).mock.lastCall![0];
            expect(screen.getByRole('status')).toHaveTextContent('Loading map background...');
            act(() => onStatusChange('error'));
            expect(screen.getByRole('alert')).toHaveTextContent('The map background is temporarily unavailable.');
            expect(screen.getByTestId('marker')).toBe(marker);
            act(() => onStatusChange('ready'));
            expect(screen.queryByRole('alert')).not.toBeInTheDocument();
            expect(screen.queryByRole('status')).not.toBeInTheDocument();
            expect(screen.getByTestId('marker')).toBe(marker);
        });

        it('does not contact a provider if the configuration is absent', () => {
            render(<LocationSection geoLocations={sampleGeoLocations} />);
            expect(OpenFreeMapBasemap).not.toHaveBeenCalled();
            expect(screen.getByRole('alert')).toHaveTextContent('The map background is temporarily unavailable.');
            expect(screen.getByTestId('marker')).toBeInTheDocument();
        });

        it('skips the background for text-only, invalid and global coverage', () => {
            const { rerender } = render(<LocationSection geoLocations={sampleGeoLocations} basemap={basemap} content="details" samplingLocation />);
            rerender(<LocationSection geoLocations={[{ ...sampleGeoLocations[0], point_latitude: 92 }]} basemap={basemap} />);
            expect(screen.getByTestId('invalid-geolocation-message')).toBeInTheDocument();
            rerender(
                <LocationSection
                    geoLocations={[
                        {
                            ...sampleGeoLocations[0],
                            point_longitude: null,
                            point_latitude: null,
                            geo_type: 'box',
                            west_bound_longitude: -180,
                            east_bound_longitude: 180,
                            south_bound_latitude: -90,
                            north_bound_latitude: 90,
                        },
                    ]}
                    basemap={basemap}
                />,
            );
            expect(screen.getByTestId('global-coverage-message')).toBeInTheDocument();
            expect(OpenFreeMapBasemap).not.toHaveBeenCalled();
        });
    });

    describe('fullscreen support', () => {
        it('gracefully handles when fullscreen API is not available', () => {
            // The FullscreenControl checks for requestFullscreen support
            // and only renders when it's available. In jsdom, it may or may not be mocked.
            // The component should not throw an error regardless.
            expect(() =>
                render(
                    <LocationSection
                        geoLocations={[
                            {
                                id: 1,
                                place: 'Test',
                                point_longitude: 10.0,
                                point_latitude: 50.0,
                                west_bound_longitude: null,
                                east_bound_longitude: null,
                                south_bound_latitude: null,
                                north_bound_latitude: null,
                                polygon_points: null,
                                geo_type: null,
                            },
                        ]}
                    />,
                ),
            ).not.toThrow();
        });
    });
});

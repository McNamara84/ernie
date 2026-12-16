import 'leaflet/dist/leaflet.css';

import type { Map as LeafletMap, MaplibreGL } from 'leaflet';
import type { StyleSpecification } from 'maplibre-gl';
import { createRef } from 'react';
import { MapContainer } from 'react-leaflet';

import { OpenFreeMapBasemap } from '@/components/maps/OpenFreeMapBasemap';
import { LocationSection } from '@/pages/LandingPages/components/LocationSection';

import { expect, page, render, test, vi } from '../helpers/test';

test('keeps the full bounding box visible when a landing page map shrinks to 320px', async () => {
    const box = {
        id: 1,
        geo_type: 'box',
        place: 'Broad coverage',
        point_latitude: null,
        point_longitude: null,
        polygon_points: null,
        west_bound_longitude: -170,
        east_bound_longitude: 170,
        south_bound_latitude: -60,
        north_bound_latitude: 80,
    };
    await render(<LocationSection geoLocations={[box]} />);
    const card = page.getByTestId('map-container').element() as HTMLElement;
    const shape = page.getByRole('button', { name: 'Show coverage description for bounding box' });

    for (const width of [320, 640, 320]) {
        card.style.width = `${width}px`;
        await expect.element(page.getByRole('button', { name: 'Zoom out' })).toHaveAttribute('aria-disabled', String(width === 320));
        await expect
            .poll(() => {
                const map = card.getBoundingClientRect();
                const bounds = shape.element().getBoundingClientRect();
                return Math.min(bounds.left - map.left, map.right - bounds.right, bounds.top - map.top, map.bottom - bounds.bottom);
            })
            .toBeGreaterThanOrEqual(20);
    }
});

test('renders a single English name and a local fallback with the real MapLibre worker', { timeout: 25_000 }, async () => {
    // Local GeoJSON and system fonts keep the renderer independent of the public tile service.
    const style: StyleSpecification = {
        version: 8,
        sources: {
            places: {
                type: 'geojson',
                data: {
                    type: 'FeatureCollection',
                    features: [
                        {
                            type: 'Feature',
                            geometry: { type: 'Point', coordinates: [31, 30] },
                            properties: { name: 'القاهرة', 'name:latin': 'Al-Qāhirah', 'name:nonlatin': 'القاهرة', 'name:en': 'Cairo' },
                        },
                        {
                            type: 'Feature',
                            geometry: { type: 'Point', coordinates: [31, 26] },
                            properties: { name: 'الأقصر', 'name:latin': 'Al-Uqsur', 'name:nonlatin': 'الأقصر' },
                        },
                    ],
                },
            },
        },
        layers: [
            {
                id: 'place_city',
                type: 'symbol',
                source: 'places',
                layout: {
                    'text-field': [
                        'case',
                        ['has', 'name:nonlatin'],
                        ['concat', ['get', 'name:latin'], '\n', ['get', 'name:nonlatin']],
                        ['coalesce', ['get', 'name_en'], ['get', 'name']],
                    ],
                },
            },
        ],
    };
    const styleUrl = `data:application/json,${encodeURIComponent(JSON.stringify(style))}`;
    const map = createRef<LeafletMap>();
    const status = vi.fn();
    await render(
        <MapContainer ref={map} center={[28, 31]} zoom={5} minZoom={0} maxZoom={18} style={{ width: 400, height: 400 }}>
            <OpenFreeMapBasemap
                config={{ provider: 'openfreemap', styleUrl, language: 'en' }}
                maxZoom={18}
                renderWorldCopies={false}
                onStatusChange={status}
            />
        </MapContainer>,
    );

    await expect.poll(() => status.mock.lastCall?.[0], { timeout: 15000 }).toBe('ready');
    const layers: MaplibreGL[] = [];
    map.current!.eachLayer((layer) => {
        if ('getMaplibreMap' in layer) layers.push(layer as MaplibreGL);
    });
    expect(layers).toHaveLength(1);
    const background = layers[0].getMaplibreMap();
    expect(background.getRenderWorldCopies()).toBe(false);
    const names = () =>
        background
            .queryRenderedFeatures({ layers: ['place_city'] })
            .flatMap(({ layer }) => (layer.type === 'symbol' ? [String(layer.layout?.['text-field'])] : []))
            .sort();
    await expect.poll(names).toEqual(['Cairo', 'الأقصر']);
    map.current!.setZoom(6, { animate: false });
    await expect.poll(() => background.getZoom()).toBe(5);
    await expect.poll(names).toEqual(['Cairo', 'الأقصر']);
    map.current!.setZoom(0, { animate: false });
    await expect.poll(() => background.getZoom()).toBe(-1);
    expect(background.getMinZoom()).toBe(-1);
    expect(status).not.toHaveBeenCalledWith('error');
});

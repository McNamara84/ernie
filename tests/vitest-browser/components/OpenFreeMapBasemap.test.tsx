import 'leaflet/dist/leaflet.css';

import type { Map as LeafletMap, MaplibreGL } from 'leaflet';
import type { StyleSpecification } from 'maplibre-gl';
import { createRef } from 'react';
import { MapContainer } from 'react-leaflet';

import { OpenFreeMapBasemap } from '@/components/maps/OpenFreeMapBasemap';

import { expect, render, test, vi } from '../helpers/test';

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
        <MapContainer ref={map} center={[28, 31]} zoom={5} minZoom={1} maxZoom={18} style={{ width: 400, height: 400 }}>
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
    expect(status).not.toHaveBeenCalledWith('error');
});

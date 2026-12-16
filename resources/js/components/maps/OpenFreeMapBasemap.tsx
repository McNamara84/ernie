import 'maplibre-gl/dist/maplibre-gl.css';

import type * as L from 'leaflet';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect } from 'react';
import { useMap } from 'react-leaflet';

import { englishMapLabels } from '@/lib/openfreemap-labels';
import type { BasemapConfig } from '@/types/basemap';

export type BasemapStatus = 'loading' | 'ready' | 'error';

export const OPENFREEMAP_ATTRIBUTION =
    '<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> ' +
    '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer">&copy; OpenMapTiles</a> ' +
    'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';

interface OpenFreeMapBasemapProps {
    config: BasemapConfig;
    maxZoom: number;
    renderWorldCopies?: boolean;
    onStatusChange: (status: BasemapStatus) => void;
}

export function OpenFreeMapBasemap({ config, maxZoom, renderWorldCopies = true, onStatusChange }: OpenFreeMapBasemapProps) {
    const map = useMap();
    const styleUrl = config.styleUrl.trim();
    const hasConfiguration = styleUrl !== '';
    const language = config.language;

    useEffect(() => {
        let disposed = false;
        let layer: L.MaplibreGL | null = null;
        let styleLoaded = false;
        let loadFailed = false;
        let recoveryStarted = false;

        onStatusChange('loading');
        map.attributionControl?.addAttribution(OPENFREEMAP_ATTRIBUTION);

        if (!hasConfiguration) {
            onStatusChange('error');
            return () => map.attributionControl?.removeAttribution(OPENFREEMAP_ATTRIBUTION);
        }

        const initialize = async () => {
            try {
                const [{ maplibreGL }, { getGlobalStateForLocalization }, { setWorkerUrl }] = await Promise.all([
                    import('@maplibre/maplibre-gl-leaflet'),
                    import('@americana/diplomat'),
                    import('maplibre-gl'),
                ]);

                if (disposed) return;

                setWorkerUrl(maplibreWorkerUrl);
                layer = maplibreGL({
                    style: styleUrl,
                    globalState: getGlobalStateForLocalization([language]),
                    transformStyle: (_previous, next) => englishMapLabels(next),
                    renderWorldCopies,
                    interactive: false,
                    // The adapter uses MapLibre zoom = Leaflet zoom - 1, including for a fitted world view.
                    minZoom: map.getMinZoom() - 1,
                    maxZoom,
                    attributionControl: false,
                });
                layer.addTo(map);
                const maplibreMap = layer.getMaplibreMap();

                const reportLoadError = (error: unknown) => {
                    if (disposed) return;

                    loadFailed = true;
                    recoveryStarted = false;
                    console.error('OpenFreeMap basemap loading failed.', error);
                    onStatusChange('error');
                };

                const handleDataLoading = () => {
                    if (!disposed && loadFailed) recoveryStarted = true;
                };
                const handleIdle = () => {
                    // MapLibre also becomes idle when requests finish in an errored state.
                    // Require a new loading cycle before treating a post-load error as recovered.
                    if (disposed || !styleLoaded || (loadFailed && !recoveryStarted)) return;

                    loadFailed = false;
                    recoveryStarted = false;
                    onStatusChange('ready');
                };
                const handleError = (event: { error: unknown }) => reportLoadError(event.error);

                maplibreMap.on('style.load', () => {
                    styleLoaded = true;
                });
                maplibreMap.on('dataloading', handleDataLoading);
                maplibreMap.on('idle', handleIdle);
                maplibreMap.on('error', handleError);
            } catch (error) {
                if (layer && !layer.getMaplibreMap()) {
                    // Leaflet registers the layer before MapLibre creates WebGL. The
                    // adapter's normal onRemove assumes that creation succeeded.
                    const failedLayer = layer;
                    failedLayer.onRemove = () => {
                        failedLayer.getContainer()?.remove();
                        return failedLayer;
                    };
                    failedLayer.remove();
                    layer = null;
                }
                if (!disposed) {
                    console.error('OpenFreeMap basemap initialization failed.', error);
                    onStatusChange('error');
                }
            }
        };

        void initialize();

        return () => {
            disposed = true;
            layer?.remove();
            map.attributionControl?.removeAttribution(OPENFREEMAP_ATTRIBUTION);
        };
    }, [hasConfiguration, language, map, maxZoom, onStatusChange, renderWorldCopies, styleUrl]);

    return null;
}

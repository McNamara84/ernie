import '@testing-library/jest-dom/vitest';

import { act, render, waitFor } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BasemapConfig } from '@/types/basemap';

const maplibreEvents = vi.hoisted(() => new Map<string, (...args: unknown[]) => void>());
const maplibreMapMock = vi.hoisted(() => ({
    on: vi.fn((event: string, callback: (...args: unknown[]) => void) => maplibreEvents.set(event, callback)),
}));
const layerMock = vi.hoisted(() => ({
    addTo: vi.fn(),
    getMaplibreMap: vi.fn(() => maplibreMapMock),
    remove: vi.fn(),
}));
const maplibreGLMock = vi.hoisted(() => vi.fn(() => layerMock));
const setWorkerUrlMock = vi.hoisted(() => vi.fn());
const boundaryCountryNames = vi.hoisted(() => ({ DEU: 'Germany', POL: 'Poland' }));
const getGlobalStateForLocalizationMock = vi.hoisted(() => vi.fn(() => ({ diplomat__countryNamesByCode: boundaryCountryNames })));
const attributionControlMock = vi.hoisted(() => ({
    addAttribution: vi.fn(),
    removeAttribution: vi.fn(),
}));
const leafletMapMock = vi.hoisted(() => ({ attributionControl: attributionControlMock, getMinZoom: () => 1 }));

vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: '/build/assets/maplibre-gl-worker-test.js' }));
vi.mock('maplibre-gl', () => ({ setWorkerUrl: setWorkerUrlMock }));
vi.mock('react-leaflet', () => ({ useMap: () => leafletMapMock }));
vi.mock('@maplibre/maplibre-gl-leaflet', () => ({ maplibreGL: maplibreGLMock }));
vi.mock('@americana/diplomat', () => ({
    getGlobalStateForLocalization: getGlobalStateForLocalizationMock,
}));

import { OPENFREEMAP_ATTRIBUTION, OpenFreeMapBasemap } from '@/components/maps/OpenFreeMapBasemap';

const config: BasemapConfig = {
    provider: 'openfreemap',
    styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
    language: 'en',
};

describe('OpenFreeMapBasemap', () => {
    beforeEach(() => {
        maplibreEvents.clear();
        maplibreGLMock.mockImplementation(() => layerMock);
    });

    it('protects attribution links that open in a new tab', () => {
        const container = document.createElement('div');
        container.innerHTML = OPENFREEMAP_ATTRIBUTION;

        const links = Array.from(container.querySelectorAll('a'));
        expect(links).toHaveLength(3);
        expect(links.every((link) => link.target === '_blank' && link.rel === 'noopener noreferrer')).toBe(true);
    });

    it('configures the worker and initializes English labels including boundary country names', async () => {
        const onStatusChange = vi.fn();
        const { unmount } = render(<OpenFreeMapBasemap config={config} maxZoom={9} onStatusChange={onStatusChange} />);

        await waitFor(() => expect(maplibreGLMock).toHaveBeenCalledOnce());
        expect(setWorkerUrlMock).toHaveBeenCalledWith('/build/assets/maplibre-gl-worker-test.js');
        expect(setWorkerUrlMock.mock.invocationCallOrder[0]).toBeLessThan(maplibreGLMock.mock.invocationCallOrder[0]);
        expect(maplibreGLMock).toHaveBeenCalledWith({
            style: 'https://tiles.openfreemap.org/styles/liberty',
            globalState: { diplomat__countryNamesByCode: boundaryCountryNames },
            transformStyle: expect.any(Function),
            renderWorldCopies: true,
            interactive: false,
            minZoom: 0,
            maxZoom: 9,
            attributionControl: false,
        });
        expect(layerMock.addTo).toHaveBeenCalledWith(leafletMapMock);
        expect(attributionControlMock.addAttribution).toHaveBeenCalledWith(OPENFREEMAP_ATTRIBUTION);
        expect(onStatusChange).toHaveBeenCalledWith('loading');

        expect(getGlobalStateForLocalizationMock).toHaveBeenCalledWith(['en']);
        act(() => maplibreEvents.get('idle')?.());
        expect(onStatusChange).toHaveBeenLastCalledWith('loading');
        act(() => maplibreEvents.get('style.load')?.());
        expect(onStatusChange).toHaveBeenLastCalledWith('loading');
        act(() => maplibreEvents.get('idle')?.());
        expect(onStatusChange).toHaveBeenLastCalledWith('ready');

        unmount();
        expect(layerMock.remove).toHaveBeenCalledOnce();
        expect(attributionControlMock.removeAttribution).toHaveBeenCalledWith(OPENFREEMAP_ATTRIBUTION);
    });

    it('replaces only the background on a style change and ignores late events from the previous style', async () => {
        const onStatusChange = vi.fn();
        const { rerender, unmount } = render(
            <OpenFreeMapBasemap config={config} maxZoom={18} onStatusChange={onStatusChange} renderWorldCopies={false} />,
        );
        await waitFor(() => expect(maplibreEvents.has('idle')).toBe(true));
        const firstEvents = new Map(maplibreEvents);
        const dark = { ...config, styleUrl: 'https://tiles.openfreemap.org/styles/dark' };
        rerender(<OpenFreeMapBasemap config={dark} maxZoom={18} onStatusChange={onStatusChange} renderWorldCopies={false} />);
        await waitFor(() => expect(maplibreGLMock).toHaveBeenCalledTimes(2));
        expect(maplibreGLMock).toHaveBeenLastCalledWith(expect.objectContaining({ style: dark.styleUrl, renderWorldCopies: false }));
        expect(layerMock.remove).toHaveBeenCalledOnce();
        expect(attributionControlMock.removeAttribution).toHaveBeenCalledOnce();
        act(() => {
            firstEvents.get('style.load')?.();
            firstEvents.get('idle')?.();
            firstEvents.get('error')?.({ error: new Error('Obsolete request') });
        });
        expect(onStatusChange.mock.calls).toEqual([['loading'], ['loading']]);
        act(() => {
            maplibreEvents.get('style.load')?.();
            maplibreEvents.get('idle')?.();
        });
        expect(onStatusChange).toHaveBeenLastCalledWith('ready');
        unmount();
        expect(layerMock.remove).toHaveBeenCalledTimes(2);
        expect(attributionControlMock.removeAttribution).toHaveBeenCalledTimes(2);
    });

    it('keeps observing resource errors and becomes ready only after a successful recovery cycle', async () => {
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const onStatusChange = vi.fn();
        render(<OpenFreeMapBasemap config={config} maxZoom={18} onStatusChange={onStatusChange} />);
        await waitFor(() => expect(maplibreEvents.has('idle')).toBe(true));

        act(() => {
            maplibreEvents.get('style.load')?.();
            maplibreEvents.get('idle')?.();
        });
        expect(onStatusChange).toHaveBeenLastCalledWith('ready');

        act(() => maplibreEvents.get('error')?.({ error: new Error('Tile request failed') }));
        expect(onStatusChange).toHaveBeenLastCalledWith('error');

        act(() => maplibreEvents.get('idle')?.());
        expect(onStatusChange).toHaveBeenLastCalledWith('error');

        act(() => {
            maplibreEvents.get('dataloading')?.();
            maplibreEvents.get('error')?.({ error: new Error('Tile retry failed') });
            maplibreEvents.get('idle')?.();
        });
        expect(onStatusChange).toHaveBeenLastCalledWith('error');

        act(() => {
            maplibreEvents.get('dataloading')?.();
            maplibreEvents.get('idle')?.();
        });
        expect(onStatusChange).toHaveBeenLastCalledWith('ready');

        expect(diagnostic).toHaveBeenCalledTimes(2);
        expect(diagnostic).toHaveBeenCalledWith('OpenFreeMap basemap loading failed.', expect.objectContaining({ message: 'Tile request failed' }));
        expect(diagnostic).toHaveBeenCalledWith('OpenFreeMap basemap loading failed.', expect.objectContaining({ message: 'Tile retry failed' }));
    });

    it('reports a missing style URL without initializing MapLibre', () => {
        const onStatusChange = vi.fn();
        const { unmount } = render(<OpenFreeMapBasemap config={{ ...config, styleUrl: ' ' }} maxZoom={18} onStatusChange={onStatusChange} />);

        expect(onStatusChange.mock.calls.map(([status]) => status)).toEqual(['loading', 'error']);
        expect(maplibreGLMock).not.toHaveBeenCalled();
        expect(attributionControlMock.addAttribution).toHaveBeenCalledWith(OPENFREEMAP_ATTRIBUTION);

        unmount();
        expect(attributionControlMock.removeAttribution).toHaveBeenCalledWith(OPENFREEMAP_ATTRIBUTION);
    });

    it('reports initialization and pre-load style errors', async () => {
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const initializationStatus = vi.fn();
        maplibreGLMock.mockImplementationOnce(() => {
            throw new Error('WebGL unavailable');
        });

        const firstRender = render(<OpenFreeMapBasemap config={config} maxZoom={18} onStatusChange={initializationStatus} />);
        await waitFor(() => expect(initializationStatus).toHaveBeenLastCalledWith('error'));
        firstRender.unmount();

        maplibreGLMock.mockClear();
        maplibreEvents.clear();
        maplibreGLMock.mockImplementation(() => layerMock);
        const styleStatus = vi.fn();
        render(<OpenFreeMapBasemap config={config} maxZoom={18} onStatusChange={styleStatus} />);
        await waitFor(() => expect(maplibreEvents.has('error')).toBe(true));

        act(() => maplibreEvents.get('error')?.({ error: new Error('Style request failed') }));
        expect(styleStatus).toHaveBeenLastCalledWith('error');

        expect(diagnostic).toHaveBeenCalledTimes(2);
        expect(diagnostic).toHaveBeenCalledWith(
            'OpenFreeMap basemap initialization failed.',
            expect.objectContaining({ message: 'WebGL unavailable' }),
        );
        expect(diagnostic).toHaveBeenCalledWith('OpenFreeMap basemap loading failed.', expect.objectContaining({ message: 'Style request failed' }));
    });

    it('reports localization errors and never adds a layer after unmount', async () => {
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const localizationStatus = vi.fn();
        getGlobalStateForLocalizationMock.mockImplementationOnce(() => {
            throw new Error('Unsupported style');
        });
        const firstRender = render(<OpenFreeMapBasemap config={config} maxZoom={18} onStatusChange={localizationStatus} />);
        await waitFor(() => expect(localizationStatus).toHaveBeenLastCalledWith('error'));
        firstRender.unmount();

        maplibreGLMock.mockClear();
        maplibreEvents.clear();
        const secondRender = render(<OpenFreeMapBasemap config={config} maxZoom={18} onStatusChange={vi.fn()} />);
        secondRender.unmount();

        await act(async () => Promise.resolve());
        expect(maplibreGLMock).not.toHaveBeenCalled();

        expect(diagnostic).toHaveBeenCalledTimes(1);
        expect(diagnostic).toHaveBeenCalledWith(
            'OpenFreeMap basemap initialization failed.',
            expect.objectContaining({ message: 'Unsupported style' }),
        );
    });
});

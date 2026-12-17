// The search portals use Leaflet zoom 1 (MapLibre zoom 0) as their widest view.
export const PORTAL_MAP_MIN_ZOOM = 1;

export function normalizePortalMapMaxZoom(maxZoom: number): number {
    return Math.max(PORTAL_MAP_MIN_ZOOM, Math.floor(maxZoom));
}

export function clampPortalMapZoom(zoom: number, maxZoom: number): number {
    return Math.max(PORTAL_MAP_MIN_ZOOM, Math.min(normalizePortalMapMaxZoom(maxZoom), Math.round(zoom)));
}

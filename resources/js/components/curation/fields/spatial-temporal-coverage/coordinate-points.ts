import type { PolygonPoint } from './types';

/** The database stores points and boxes with eight decimal places. */
export const MAX_COORDINATE_DECIMALS = 8;

/** Rounds a position picked on the map to six decimal places, without added zeros. */
export function formatMapCoordinate(value: number): string {
    return String(Number(value.toFixed(6)));
}

/** Stored malformed coordinates remain editable but must never reach Google Maps. */
export function isValidPolygonPoint(point: PolygonPoint): point is { lat: number; lon: number } {
    return (
        typeof point.lat === 'number' &&
        Number.isFinite(point.lat) &&
        Math.abs(point.lat) <= 90 &&
        typeof point.lon === 'number' &&
        Number.isFinite(point.lon) &&
        Math.abs(point.lon) <= 180
    );
}

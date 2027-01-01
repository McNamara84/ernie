import { formatNumber } from '@/lib/format';
import { type GeoLocation, hasBox, hasPoint, hasPolygon } from '@/lib/landing-page-geolocation';
import type { LandingPageIgsnMetadata } from '@/types/landing-page';

function formatCoordinate(value: number): string {
    return value.toFixed(6);
}

function formatMeasurement(value: string | number | null | undefined, unit: string | null | undefined): string | null {
    if (value === null || value === undefined || String(value).trim() === '') return null;

    return `${String(value).trim()}${unit ? ` ${unit}` : ''}`;
}

export function locationValues(geoLocations: GeoLocation[], igsn?: LandingPageIgsnMetadata | null) {
    const primary = geoLocations[0];
    const primaryElevationRange = igsn?.elevation_ranges?.[0];
    const elevation =
        formatMeasurement(primaryElevationRange?.start, primaryElevationRange?.unit) ??
        formatMeasurement(primary?.elevation, primary?.elevation_unit);
    const finalDepth = formatMeasurement(primaryElevationRange?.end, primaryElevationRange?.end_unit ?? primaryElevationRange?.unit);
    return {
        latitude: primary && hasPoint(primary) ? formatCoordinate(primary.point_latitude!) : null,
        longitude: primary && hasPoint(primary) ? formatCoordinate(primary.point_longitude!) : null,
        south_bound_latitude: primary && hasBox(primary) ? formatCoordinate(primary.south_bound_latitude!) : null,
        west_bound_longitude: primary && hasBox(primary) ? formatCoordinate(primary.west_bound_longitude!) : null,
        north_bound_latitude: primary && hasBox(primary) ? formatCoordinate(primary.north_bound_latitude!) : null,
        east_bound_longitude: primary && hasBox(primary) ? formatCoordinate(primary.east_bound_longitude!) : null,
        polygon: primary && hasPolygon(primary) ? `${formatNumber(primary.polygon_points!.length)} coordinate pairs` : null,
        coordinate_system: igsn?.coordinate_system ?? null,
        elevation: elevation,
        final_depth: finalDepth,
        location_type: primary?.location_type ?? null,
        location_name: primary?.place ?? null,
        location_description: primary?.location_description ?? null,
        locality_description: primary?.locality_description ?? null,
        country: primary?.country ?? null,
        province: primary?.province ?? null,
        county: primary?.county ?? null,
        city: primary?.city ?? null,
    };
}

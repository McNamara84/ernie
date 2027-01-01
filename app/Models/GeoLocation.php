<?php

declare(strict_types=1);

namespace App\Models;

use App\Support\GeoLocations\CoordinateFormatter;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * GeoLocation Model (DataCite #18)
 *
 * Stores geographic locations for a Resource.
 *
 * @property int $id
 * @property int $resource_id
 * @property string|null $geo_type
 * @property string|null $place
 * @property string|null $start_date
 * @property string|null $end_date
 * @property string|null $temporal_mode
 * @property string|null $start_time
 * @property string|null $end_time
 * @property string|null $timezone
 * @property int $position
 * @property string|null $location_type
 * @property string|null $location_description
 * @property string|null $locality_description
 * @property string|null $country
 * @property string|null $province
 * @property string|null $county
 * @property string|null $city
 * @property float|null $point_longitude
 * @property float|null $point_latitude
 * @property float|null $west_bound_longitude
 * @property float|null $east_bound_longitude
 * @property float|null $south_bound_latitude
 * @property float|null $north_bound_latitude
 * @property array<array{longitude: float, latitude: float}>|null $polygon_points
 * @property float|null $in_polygon_point_longitude
 * @property float|null $in_polygon_point_latitude
 * @property float|null $elevation
 * @property string|null $elevation_unit
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 * @property-read Resource $resource
 *
 * @see https://datacite-metadata-schema.readthedocs.io/en/4.7/properties/geolocation/
 */
#[Fillable(['resource_id', 'geo_type', 'place', 'start_date', 'end_date', 'temporal_mode', 'start_time', 'end_time', 'timezone', 'position', 'location_type', 'location_description', 'locality_description', 'country', 'province', 'county', 'city', 'point_longitude', 'point_latitude', 'elevation', 'elevation_unit', 'west_bound_longitude', 'east_bound_longitude', 'south_bound_latitude', 'north_bound_latitude', 'polygon_points', 'in_polygon_point_longitude', 'in_polygon_point_latitude'])]
class GeoLocation extends Model
{
    /** @use HasFactory<Factory<static>> */
    use HasFactory;

    public const GLOBAL_COVERAGE_TOLERANCE = 0.000001;

    protected $casts = [
        'position' => 'integer',
        'point_longitude' => 'decimal:8',
        'point_latitude' => 'decimal:8',
        'elevation' => 'decimal:2',
        'west_bound_longitude' => 'decimal:8',
        'east_bound_longitude' => 'decimal:8',
        'south_bound_latitude' => 'decimal:8',
        'north_bound_latitude' => 'decimal:8',
        'polygon_points' => 'array',
        'in_polygon_point_longitude' => 'decimal:8',
        'in_polygon_point_latitude' => 'decimal:8',
    ];

    // The decimal casts above only detect changes. Reading returns coordinates without their added zeros.
    public function getPointLongitudeAttribute(mixed $value): ?string
    {
        return $this->formatNullableCoordinate($value);
    }

    public function getPointLatitudeAttribute(mixed $value): ?string
    {
        return $this->formatNullableCoordinate($value);
    }

    public function getWestBoundLongitudeAttribute(mixed $value): ?string
    {
        return $this->formatNullableCoordinate($value);
    }

    public function getEastBoundLongitudeAttribute(mixed $value): ?string
    {
        return $this->formatNullableCoordinate($value);
    }

    public function getSouthBoundLatitudeAttribute(mixed $value): ?string
    {
        return $this->formatNullableCoordinate($value);
    }

    public function getNorthBoundLatitudeAttribute(mixed $value): ?string
    {
        return $this->formatNullableCoordinate($value);
    }

    public function getInPolygonPointLongitudeAttribute(mixed $value): ?string
    {
        return $this->formatNullableCoordinate($value);
    }

    public function getInPolygonPointLatitudeAttribute(mixed $value): ?string
    {
        return $this->formatNullableCoordinate($value);
    }

    public function setPointLongitudeAttribute(mixed $value): void
    {
        $this->attributes['point_longitude'] = $this->normaliseNullableDecimal($value);
    }

    public function setPointLatitudeAttribute(mixed $value): void
    {
        $this->attributes['point_latitude'] = $this->normaliseNullableDecimal($value);
    }

    public function setElevationAttribute(mixed $value): void
    {
        $this->attributes['elevation'] = $this->normaliseNullableDecimal($value);
    }

    public function setWestBoundLongitudeAttribute(mixed $value): void
    {
        $this->attributes['west_bound_longitude'] = $this->normaliseNullableDecimal($value);
    }

    public function setEastBoundLongitudeAttribute(mixed $value): void
    {
        $this->attributes['east_bound_longitude'] = $this->normaliseNullableDecimal($value);
    }

    public function setSouthBoundLatitudeAttribute(mixed $value): void
    {
        $this->attributes['south_bound_latitude'] = $this->normaliseNullableDecimal($value);
    }

    public function setNorthBoundLatitudeAttribute(mixed $value): void
    {
        $this->attributes['north_bound_latitude'] = $this->normaliseNullableDecimal($value);
    }

    public function setInPolygonPointLongitudeAttribute(mixed $value): void
    {
        $this->attributes['in_polygon_point_longitude'] = $this->normaliseNullableDecimal($value);
    }

    public function setInPolygonPointLatitudeAttribute(mixed $value): void
    {
        $this->attributes['in_polygon_point_latitude'] = $this->normaliseNullableDecimal($value);
    }

    /** @return BelongsTo<Resource, static> */
    public function resource(): BelongsTo
    {
        /** @var BelongsTo<Resource, static> $relation */
        $relation = $this->belongsTo(Resource::class);

        return $relation;
    }

    /**
     * Check if this has a point defined.
     */
    public function hasPoint(): bool
    {
        return $this->point_longitude !== null
            && $this->point_latitude !== null;
    }

    /**
     * Check if this has a bounding box defined.
     */
    public function hasBox(): bool
    {
        return $this->west_bound_longitude !== null
            && $this->east_bound_longitude !== null
            && $this->south_bound_latitude !== null
            && $this->north_bound_latitude !== null;
    }

    /**
     * Check if this bounding box covers the whole world.
     */
    public function isGlobalCoverage(): bool
    {
        if (! $this->hasBox()) {
            return false;
        }

        if ($this->geo_type !== null && $this->geo_type !== 'box') {
            return false;
        }

        return $this->isNear((float) $this->west_bound_longitude, -180.0)
            && $this->isNear((float) $this->east_bound_longitude, 180.0)
            && $this->isNear((float) $this->south_bound_latitude, -90.0)
            && $this->isNear((float) $this->north_bound_latitude, 90.0);
    }

    /**
     * Check if this has a place name defined.
     */
    public function hasPlace(): bool
    {
        return $this->place !== null;
    }

    /**
     * Check if this has polygon points defined.
     * Excludes lines (geo_type = 'line') which also use polygon_points.
     */
    public function hasPolygon(): bool
    {
        if ($this->geo_type === 'line') {
            return false;
        }

        return $this->polygon_points !== null && count($this->polygon_points) >= 3;
    }

    /**
     * Check if this has line points defined.
     * A line requires at least 2 points and geo_type = 'line'.
     */
    public function hasLine(): bool
    {
        return $this->geo_type === 'line'
            && $this->polygon_points !== null
            && count($this->polygon_points) >= 2;
    }

    /**
     * Check if this has elevation defined.
     */
    public function hasElevation(): bool
    {
        return $this->elevation !== null;
    }

    public function hasSpatialCoverage(): bool
    {
        return $this->hasPoint()
            || $this->hasBox()
            || $this->hasPolygon()
            || $this->hasLine()
            || $this->hasPlace();
    }

    public function hasTemporalCoverage(): bool
    {
        return $this->start_date !== null
            || $this->end_date !== null;
    }

    /** Allowed distance in degrees from the edges of the world for a global bounding box. */
    public static function globalCoverageTolerance(): float
    {
        $configuredTolerance = config('app.geo.global_coverage_tolerance');

        return is_numeric($configuredTolerance)
            ? max(0.0, (float) $configuredTolerance)
            : self::GLOBAL_COVERAGE_TOLERANCE;
    }

    private function isNear(float $actual, float $expected): bool
    {
        return abs($actual - $expected) <= self::globalCoverageTolerance();
    }

    private function formatNullableCoordinate(mixed $value): ?string
    {
        return $value === null ? null : CoordinateFormatter::format((float) $value);
    }

    private function normaliseNullableDecimal(mixed $value): mixed
    {
        if ($value === null) {
            return null;
        }

        if (is_string($value)) {
            $value = trim($value);
        }

        return is_numeric($value) ? $value : null;
    }
}

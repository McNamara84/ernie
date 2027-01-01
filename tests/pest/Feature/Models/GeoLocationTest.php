<?php

declare(strict_types=1);

use App\Models\GeoLocation;
use App\Models\Language;
use App\Models\Resource;
use App\Models\ResourceType;

covers(GeoLocation::class);

beforeEach(function () {
    $resourceType = ResourceType::create([
        'name' => 'Dataset',
        'slug' => 'dataset',
    ]);

    $language = Language::create([
        'code' => 'en',
        'name' => 'English',
    ]);

    $this->resource = Resource::create([
        'doi' => '10.5880/TEST.GEO.001',
        'publication_year' => 2025,
        'version' => '1.0',
        'resource_type_id' => $resourceType->id,
        'language_id' => $language->id,
    ]);

    config()->set('app.geo.global_coverage_tolerance', null);
});

describe('Coordinates without added zeros', function () {
    $columns = [
        'point_longitude', 'point_latitude',
        'west_bound_longitude', 'east_bound_longitude', 'south_bound_latitude', 'north_bound_latitude',
        'in_polygon_point_longitude', 'in_polygon_point_latitude',
    ];

    it('returns the saved digits only', function (string $column) {
        $location = GeoLocation::create(['resource_id' => $this->resource->id, $column => '-19.7']);
        expect($location->fresh()->getAttribute($column))->toBe('-19.7');

        $location->update([$column => '52.38123456']);
        expect($location->fresh()->getAttribute($column))->toBe('52.38123456')
            ->and($location->fresh()->toArray()[$column])->toBe('52.38123456');
    })->with($columns);

    it('does not count the same coordinate as a change', function (string $column) {
        $location = GeoLocation::create(['resource_id' => $this->resource->id, $column => '-19.7'])->fresh();

        $location->setAttribute($column, '-19.70000000');
        expect($location->isDirty())->toBeFalse();

        $location->setAttribute($column, '-19.70000001');
        expect($location->isDirty($column))->toBeTrue();
    })->with($columns);
});

describe('Point locations', function () {
    it('can have a geo location point', function () {
        $geoLocation = GeoLocation::create([
            'resource_id' => $this->resource->id,
            'point_longitude' => 11.527029,
            'point_latitude' => 48.167961,
        ]);

        $this->assertDatabaseHas('geo_locations', [
            'id' => $geoLocation->id,
            'resource_id' => $this->resource->id,
            'point_longitude' => '11.52702900',
            'point_latitude' => '48.16796100',
        ]);

        expect($this->resource->fresh()->geoLocations->count())->toBe(1)
            ->and($geoLocation->hasPoint())->toBeTrue()
            ->and($geoLocation->hasBox())->toBeFalse();
    });

    it('creates a valid point via factory', function () {
        $geoLocation = GeoLocation::factory()->withPoint()->create([
            'resource_id' => $this->resource->id,
        ]);

        expect($geoLocation->hasPoint())->toBeTrue()
            ->and($geoLocation->point_longitude)->not->toBeNull()
            ->and($geoLocation->point_latitude)->not->toBeNull();
    });
});

describe('Box locations', function () {
    it('can have a geo location box', function () {
        $geoLocation = GeoLocation::create([
            'resource_id' => $this->resource->id,
            'west_bound_longitude' => 11.400000,
            'east_bound_longitude' => 11.600000,
            'south_bound_latitude' => 48.100000,
            'north_bound_latitude' => 48.200000,
        ]);

        $this->assertDatabaseHas('geo_locations', [
            'id' => $geoLocation->id,
            'resource_id' => $this->resource->id,
        ]);

        expect($geoLocation->hasBox())->toBeTrue()
            ->and($geoLocation->hasPoint())->toBeFalse();
    });

    it('normalizes blank nullable coordinate values before persisting', function () {
        $geoLocation = GeoLocation::create([
            'resource_id' => $this->resource->id,
            'geo_type' => 'box',
            'west_bound_longitude' => '37.704000',
            'east_bound_longitude' => '',
            'south_bound_latitude' => '-3.316760',
            'north_bound_latitude' => '   ',
            'point_longitude' => 'not-a-coordinate',
            'point_latitude' => null,
            'elevation' => '',
            'in_polygon_point_longitude' => '',
            'in_polygon_point_latitude' => 'not-a-coordinate',
        ]);

        $freshGeoLocation = GeoLocation::find($geoLocation->id);

        expect((string) $freshGeoLocation->west_bound_longitude)->toBe('37.704')
            ->and($freshGeoLocation->east_bound_longitude)->toBeNull()
            ->and((string) $freshGeoLocation->south_bound_latitude)->toBe('-3.31676')
            ->and($freshGeoLocation->north_bound_latitude)->toBeNull()
            ->and($freshGeoLocation->point_longitude)->toBeNull()
            ->and($freshGeoLocation->point_latitude)->toBeNull()
            ->and($freshGeoLocation->elevation)->toBeNull()
            ->and($freshGeoLocation->in_polygon_point_longitude)->toBeNull()
            ->and($freshGeoLocation->in_polygon_point_latitude)->toBeNull();
    });

    it('creates a valid box via factory', function () {
        $geoLocation = GeoLocation::factory()->withBox()->create([
            'resource_id' => $this->resource->id,
        ]);

        expect($geoLocation->hasBox())->toBeTrue();
    });

    it('detects an exact global coverage box', function () {
        $geoLocation = GeoLocation::factory()->withBox(-180, 180, -90, 90)->create([
            'resource_id' => $this->resource->id,
        ]);

        expect($geoLocation->fresh()->isGlobalCoverage())->toBeTrue();
    });

    it('detects legacy global coverage boxes without explicit geo type', function () {
        $geoLocation = GeoLocation::create([
            'resource_id' => $this->resource->id,
            'west_bound_longitude' => -180,
            'east_bound_longitude' => 180,
            'south_bound_latitude' => -90,
            'north_bound_latitude' => 90,
        ]);

        expect($geoLocation->fresh()->isGlobalCoverage())->toBeTrue();
    });

    it('allows tiny coordinate drift for global coverage boxes', function () {
        $geoLocation = GeoLocation::factory()->withBox(-179.9999995, 179.9999995, -89.9999995, 89.9999995)->create([
            'resource_id' => $this->resource->id,
        ]);

        expect($geoLocation->fresh()->isGlobalCoverage())->toBeTrue();
    });

    it('rejects near-world boxes outside the global coverage tolerance', function () {
        $geoLocation = GeoLocation::factory()->withBox(-179.99, 180, -90, 90)->create([
            'resource_id' => $this->resource->id,
        ]);

        expect($geoLocation->fresh()->isGlobalCoverage())->toBeFalse();
    });

    it('uses the configured global coverage tolerance when detecting world boxes', function () {
        config()->set('app.geo.global_coverage_tolerance', 0.02);

        $geoLocation = GeoLocation::factory()->withBox(-179.99, 179.99, -89.99, 89.99)->create([
            'resource_id' => $this->resource->id,
        ]);

        expect($geoLocation->fresh()->isGlobalCoverage())->toBeTrue();
    });

    it('rejects non-box geometry types even when box columns contain world bounds', function () {
        $geoLocation = GeoLocation::factory()->withBox(-180, 180, -90, 90)->create([
            'resource_id' => $this->resource->id,
            'geo_type' => 'polygon',
        ]);

        expect($geoLocation->fresh()->isGlobalCoverage())->toBeFalse();
    });
});

describe('Place locations', function () {
    it('can have a geo location place', function () {
        $geoLocation = GeoLocation::create([
            'resource_id' => $this->resource->id,
            'place' => 'Potsdam, Germany',
        ]);

        $this->assertDatabaseHas('geo_locations', [
            'id' => $geoLocation->id,
            'resource_id' => $this->resource->id,
            'place' => 'Potsdam, Germany',
        ]);

        expect($geoLocation->hasPlace())->toBeTrue();
    });
});

describe('Polygon locations', function () {
    it('can have a polygon geo location', function () {
        $polygonPoints = [
            ['longitude' => 13.0, 'latitude' => 52.0],
            ['longitude' => 14.0, 'latitude' => 52.0],
            ['longitude' => 14.0, 'latitude' => 53.0],
            ['longitude' => 13.0, 'latitude' => 53.0],
        ];

        $geoLocation = GeoLocation::create([
            'resource_id' => $this->resource->id,
            'polygon_points' => $polygonPoints,
            'in_polygon_point_longitude' => 13.5,
            'in_polygon_point_latitude' => 52.5,
        ]);

        $freshGeoLocation = GeoLocation::find($geoLocation->id);

        expect($freshGeoLocation->hasPolygon())->toBeTrue()
            ->and($freshGeoLocation->polygon_points)->toHaveCount(4);
    });
});

describe('Complete locations', function () {
    it('can have a complete geo location with point, box, and place', function () {
        $geoLocation = GeoLocation::create([
            'resource_id' => $this->resource->id,
            'place' => 'GFZ Potsdam',
            'point_longitude' => 13.066035,
            'point_latitude' => 52.380002,
            'west_bound_longitude' => 13.050000,
            'east_bound_longitude' => 13.080000,
            'south_bound_latitude' => 52.370000,
            'north_bound_latitude' => 52.390000,
        ]);

        $freshGeoLocation = GeoLocation::find($geoLocation->id);

        expect($freshGeoLocation->hasPoint())->toBeTrue()
            ->and($freshGeoLocation->hasBox())->toBeTrue()
            ->and($freshGeoLocation->hasPlace())->toBeTrue()
            ->and($freshGeoLocation->place)->toBe('GFZ Potsdam');
    });

    it('can have multiple geo locations', function () {
        GeoLocation::create([
            'resource_id' => $this->resource->id,
            'point_longitude' => 11.527029,
            'point_latitude' => 48.167961,
            'place' => 'Munich, Germany',
        ]);

        GeoLocation::create([
            'resource_id' => $this->resource->id,
            'point_longitude' => 13.404954,
            'point_latitude' => 52.520008,
            'place' => 'Berlin, Germany',
        ]);

        expect($this->resource->fresh()->geoLocations->count())->toBe(2);
    });
});

describe('Cascade deletion', function () {
    it('deletes geo locations when resource is deleted', function () {
        $geoLocation = GeoLocation::create([
            'resource_id' => $this->resource->id,
            'point_longitude' => 11.527029,
            'point_latitude' => 48.167961,
        ]);

        $this->assertDatabaseHas('geo_locations', ['id' => $geoLocation->id]);

        $this->resource->delete();

        $this->assertDatabaseMissing('geo_locations', ['id' => $geoLocation->id]);
    });
});

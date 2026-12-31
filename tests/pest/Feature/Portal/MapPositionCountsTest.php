<?php

declare(strict_types=1);

use App\Models\GeoLocation;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Title;
use App\Models\TitleType;
use App\Services\PortalMapService;

covers(PortalMapService::class);

function createMapPositionResource(ResourceType $type, string $title = 'Mapped resource'): Resource
{
    $resource = Resource::factory()->create(['resource_type_id' => $type->id]);
    $titleType = TitleType::firstOrCreate(['slug' => 'main-title'], ['name' => 'Main Title']);
    Title::factory()->create(['resource_id' => $resource->id, 'title_type_id' => $titleType->id, 'value' => $title]);
    LandingPage::factory()->published()->create(['resource_id' => $resource->id]);

    return $resource;
}

/**
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function mapPositionQuery(array $overrides = []): array
{
    return [
        'viewport' => ['north' => 54, 'south' => 50, 'east' => 16, 'west' => 10, 'width' => 1000, 'height' => 700],
        'zoom' => 8,
        ...$overrides,
    ];
}

beforeEach(function (): void {
    config([
        'bot_protection.enabled' => false,
        'portal_map.enabled' => true,
        'app.geo.global_coverage_tolerance' => null,
    ]);

    $this->datasetType = ResourceType::firstOrCreate(['slug' => 'dataset'], ['name' => 'Dataset', 'is_active' => true]);
    $this->physicalObjectType = ResourceType::firstOrCreate(
        ['slug' => 'physical-object'],
        ['name' => 'Physical Object', 'is_active' => true],
    );
});

it('counts the results that have no position or cover the whole globe', function (): void {
    $inView = createMapPositionResource($this->datasetType);
    GeoLocation::factory()->withPoint(13.4, 52.5)->create(['resource_id' => $inView->id]);

    $outsideView = createMapPositionResource($this->datasetType);
    GeoLocation::factory()->withBox(-44, -43, -23, -22)->create(['resource_id' => $outsideView->id]);

    $globalAndRegional = createMapPositionResource($this->datasetType);
    GeoLocation::factory()->withBox(-180, 180, -90, 90)->create(['resource_id' => $globalAndRegional->id]);
    GeoLocation::factory()->withPoint(13.5, 52.4)->create(['resource_id' => $globalAndRegional->id]);

    createMapPositionResource($this->datasetType);
    GeoLocation::factory()->create(['resource_id' => createMapPositionResource($this->datasetType)->id, 'place' => 'Potsdam']);
    GeoLocation::factory()->withBox(-180, 180, -90, 90)->create([
        'resource_id' => createMapPositionResource($this->datasetType)->id,
    ]);

    $this->getJson(route('portal.doi.map', mapPositionQuery()))
        ->assertOk()
        ->assertJsonPath('meta.visibleLocations', 2)
        ->assertJsonPath('meta.totalResources', 6)
        ->assertJsonPath('meta.resourcesWithoutPosition', 3);
});

it('counts positions within the active filters and the portal scope', function (): void {
    createMapPositionResource($this->datasetType, 'Gravity model');
    createMapPositionResource($this->datasetType, 'Seismic catalogue');
    createMapPositionResource($this->physicalObjectType, 'Gravity core');
    $mapped = createMapPositionResource($this->datasetType, 'Gravity survey');
    GeoLocation::factory()->withPoint(13.4, 52.5)->create(['resource_id' => $mapped->id]);

    $this->getJson(route('portal.doi.map', mapPositionQuery(['q' => 'Gravity'])))
        ->assertOk()
        ->assertJsonPath('meta.totalResources', 2)
        ->assertJsonPath('meta.resourcesWithoutPosition', 1);

    $this->getJson(route('portal.igsn.map', mapPositionQuery()))
        ->assertOk()
        ->assertJsonPath('meta.totalResources', 1)
        ->assertJsonPath('meta.resourcesWithoutPosition', 1);
});

it('keeps global results in the count when the map area is the spatial filter', function (): void {
    $regional = createMapPositionResource($this->datasetType);
    GeoLocation::factory()->withPoint(13.4, 52.5)->create(['resource_id' => $regional->id]);
    GeoLocation::factory()->withBox(-180, 180, -90, 90)->create([
        'resource_id' => createMapPositionResource($this->datasetType)->id,
    ]);
    createMapPositionResource($this->datasetType);

    $this->getJson(route('portal.doi.map', mapPositionQuery(['north' => 54, 'south' => 50, 'east' => 16, 'west' => 10])))
        ->assertOk()
        ->assertJsonPath('meta.totalResources', 2)
        ->assertJsonPath('meta.resourcesWithoutPosition', 1);
});

it('counts a position exactly when the map can show the location', function (array $location, bool $isShown): void {
    GeoLocation::factory()->create([
        'resource_id' => createMapPositionResource($this->datasetType)->id,
        ...$location,
    ]);

    $this->getJson(route('portal.doi.map', mapPositionQuery(['include_extent' => 1])))
        ->assertOk()
        ->assertJsonPath('meta.totalLocations', $isShown ? 1 : 0)
        ->assertJsonPath('meta.resourcesWithoutPosition', $isShown ? 0 : 1);
})->with(function (): array {
    $point = ['point_latitude' => 52.5, 'point_longitude' => 13.4];
    $polygonAnchor = ['in_polygon_point_latitude' => 52.5, 'in_polygon_point_longitude' => 13.4];
    $box = [
        'south_bound_latitude' => 51,
        'west_bound_longitude' => 12,
        'north_bound_latitude' => 52,
        'east_bound_longitude' => 13,
    ];
    $globalBox = [
        'south_bound_latitude' => -90,
        'west_bound_longitude' => -180,
        'north_bound_latitude' => 90,
        'east_bound_longitude' => 180,
    ];
    $points = [
        ['longitude' => 12.0, 'latitude' => 51.0],
        ['longitude' => 13.0, 'latitude' => 51.0],
        ['longitude' => 12.5, 'latitude' => 52.0],
    ];

    return [
        'point' => [['geo_type' => 'point', ...$point], true],
        'point from a polygon anchor' => [['geo_type' => 'point', ...$polygonAnchor], true],
        'point without coordinates' => [['geo_type' => 'point'], false],
        'point without longitude' => [['geo_type' => 'point', 'point_latitude' => 52.5], false],
        'box' => [['geo_type' => 'box', ...$box], true],
        'box without east' => [['geo_type' => 'box', ...$box, 'east_bound_longitude' => null], false],
        'global box' => [['geo_type' => 'box', ...$globalBox], false],
        'nearly global box' => [['geo_type' => 'box', ...$globalBox, 'north_bound_latitude' => 89.9999995], false],
        'box over all longitudes' => [['geo_type' => 'box', ...$globalBox, 'north_bound_latitude' => 60], true],
        'polygon' => [['geo_type' => 'polygon', 'polygon_points' => $points], true],
        'polygon with a global box' => [['geo_type' => 'polygon', ...$globalBox, 'polygon_points' => $points], true],
        'polygon with two points' => [['geo_type' => 'polygon', 'polygon_points' => array_slice($points, 0, 2)], false],
        'line with two points' => [['geo_type' => 'line', 'polygon_points' => array_slice($points, 0, 2)], true],
        'line with one point' => [['geo_type' => 'line', 'polygon_points' => array_slice($points, 0, 1)], false],
        'untyped point' => [['geo_type' => null, ...$point], true],
        'untyped polygon anchor' => [['geo_type' => null, ...$polygonAnchor], true],
        'untyped box' => [['geo_type' => null, ...$box], true],
        'untyped global box with a point' => [['geo_type' => null, ...$globalBox, ...$point], false],
        'untyped incomplete box with a point' => [['geo_type' => null, ...$box, 'east_bound_longitude' => null, ...$point], true],
        'untyped polygon with a global box' => [['geo_type' => null, ...$globalBox, 'polygon_points' => $points], true],
        'unknown type with a point' => [['geo_type' => 'unknown', ...$point], true],
        'place only' => [['geo_type' => null, 'place' => 'Potsdam'], false],
    ];
});

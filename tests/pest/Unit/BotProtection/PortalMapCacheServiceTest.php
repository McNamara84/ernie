<?php

declare(strict_types=1);

use App\Enums\PortalScope;
use App\Services\BotProtection\PortalMapCacheService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

covers(PortalMapCacheService::class);

beforeEach(function (): void {
    Cache::flush();
    config([
        'bot_protection.enabled' => true,
        'portal_map.cache_ttl' => 30,
        'portal_map.extent_cache_ttl' => 300,
    ]);
});

it('reuses a short-lived response for the same canonical map request', function (): void {
    $service = app(PortalMapCacheService::class);
    $request = Request::create('/doi-search/map', 'GET', [
        'type' => ['physical-object', 'dataset'],
        'viewport' => ['west' => 11, 'east' => 15, 'south' => 50, 'north' => 54, 'height' => 700, 'width' => 1000],
        'zoom' => 8,
    ]);
    $calls = 0;
    $resolver = function () use (&$calls): array {
        $calls++;

        return ['schemaVersion' => 1, 'calls' => $calls];
    };

    $first = $service->remember($request, $resolver);
    $second = $service->remember($request, $resolver);

    expect($first)->toBe(['schemaVersion' => 1, 'calls' => 1])
        ->and($second)->toBe($first)
        ->and($calls)->toBe(1);
});

it('generates the same key for semantically identical nested query ordering', function (): void {
    $service = app(PortalMapCacheService::class);
    $first = Request::create('/doi-search/map', 'GET', [
        'type' => ['dataset', 'physical-object'],
        'viewport' => ['north' => 54, 'south' => 50, 'east' => 15, 'west' => 11, 'width' => 1000, 'height' => 700],
        'zoom' => 8,
    ]);
    $second = Request::create('/doi-search/map', 'GET', [
        'zoom' => 8,
        'viewport' => ['height' => 700, 'width' => 1000, 'west' => 11, 'east' => 15, 'south' => 50, 'north' => 54],
        'type' => ['physical-object', 'dataset'],
    ]);

    expect($service->keyForRequest($first))->toBe($service->keyForRequest($second));
});

it('separates cluster-member cache entries by cluster, scope, filters, and viewport', function (): void {
    $service = app(PortalMapCacheService::class);
    $baseQuery = [
        'q' => 'gravity',
        'viewport' => ['north' => 54, 'south' => 50, 'east' => 15, 'west' => 11, 'width' => 1000, 'height' => 700],
        'page' => 1,
    ];
    $base = Request::create('/doi-search/map/clusters/z18:1:1', 'GET', $baseQuery);
    $otherCluster = Request::create('/doi-search/map/clusters/z18:1:2', 'GET', $baseQuery);
    $otherScope = Request::create('/igsn-search/map/clusters/z18:1:1', 'GET', $baseQuery);
    $otherFilter = Request::create('/doi-search/map/clusters/z18:1:1', 'GET', [...$baseQuery, 'q' => 'seismic']);
    $otherViewport = Request::create('/doi-search/map/clusters/z18:1:1', 'GET', [
        ...$baseQuery,
        'viewport' => [...$baseQuery['viewport'], 'west' => 12],
    ]);

    $keys = collect([$base, $otherCluster, $otherScope, $otherFilter, $otherViewport])
        ->map(fn (Request $request): string => $service->keyForRequest($request));

    expect($keys->unique())->toHaveCount(5);
});

it('separates IGSN payloads for material and resource type visualization modes', function (): void {
    $service = app(PortalMapCacheService::class);
    $request = Request::create('/igsn-search/map', 'GET', ['zoom' => 8]);

    config(['portal_map.igsn_material_visualization_enabled' => true]);
    $materialKey = $service->keyForRequest($request);

    config(['portal_map.igsn_material_visualization_enabled' => false]);
    $resourceTypeKey = $service->keyForRequest($request);

    expect($materialKey)->not->toBe($resourceTypeKey);
});

it('shares extent scans across technical viewports with the same semantic filters', function (): void {
    $service = app(PortalMapCacheService::class);
    $calls = 0;
    $resolver = function () use (&$calls): array {
        $calls++;

        return [35_638, ['south' => -80.0, 'west' => -170.0, 'north' => 82.0, 'east' => 175.0]];
    };
    $firstFilters = [
        'query' => 'gravity',
        'type' => ['dataset', 'physical-object'],
        'community' => ['GFZ', 'PANGAEA'],
        'bounds' => null,
        'temporal' => null,
        'page' => 1,
        'per_page' => 20,
        'viewport' => ['north' => 54, 'south' => 50, 'east' => 15, 'west' => 11, 'width' => 1000, 'height' => 700],
    ];
    $secondFilters = [
        ...$firstFilters,
        'type' => ['physical-object', 'dataset'],
        'community' => ['PANGAEA', 'GFZ'],
        'page' => 9,
        'per_page' => 100,
        'viewport' => ['north' => 20, 'south' => -20, 'east' => -170, 'west' => 170, 'width' => 360, 'height' => 640],
    ];

    $first = $service->rememberExtent($firstFilters, $resolver);
    $second = $service->rememberExtent($secondFilters, $resolver);

    expect($second)->toBe($first)
        ->and($calls)->toBe(1)
        ->and($service->extentKeyForFilters($firstFilters))->toBe($service->extentKeyForFilters($secondFilters));
});

it('caches the position counts per semantic filters and separately from the extent', function (): void {
    $service = app(PortalMapCacheService::class);
    $filters = ['portal_scope' => 'doi', 'query' => 'gravity', 'bounds' => null, 'page' => 1];
    $calls = 0;
    $resolver = function () use (&$calls): array {
        $calls++;

        return ['total' => 19, 'withoutPosition' => 17];
    };

    $service->rememberExtent($filters, static fn (): array => [2, null]);
    $first = $service->rememberPositionCounts($filters, $resolver);
    $otherPage = $service->rememberPositionCounts([...$filters, 'page' => 4], $resolver);

    expect($first)->toBe(['total' => 19, 'withoutPosition' => 17])
        ->and($otherPage)->toBe($first)
        ->and($calls)->toBe(1);

    $service->rememberPositionCounts([...$filters, 'query' => 'seismic'], $resolver);
    expect($calls)->toBe(2);

    $service->flushExtent(PortalScope::DOI);
    $service->rememberPositionCounts($filters, $resolver);
    expect($calls)->toBe(3);
});

it('separates extent cache entries when a semantic filter changes', function (): void {
    $service = app(PortalMapCacheService::class);
    $unfiltered = ['query' => null, 'type' => [], 'bounds' => null, 'page' => 1];
    $filtered = [...$unfiltered, 'bounds' => ['north' => 54.0, 'south' => 50.0, 'east' => 15.0, 'west' => 11.0]];

    expect($service->extentKeyForFilters($unfiltered))->not->toBe($service->extentKeyForFilters($filtered));
});

it('separates extent cache entries for every IGSN metadata filter', function (string $key): void {
    $service = app(PortalMapCacheService::class);
    $unfiltered = [
        'portal_scope' => 'igsn',
        'sample_types' => [],
        'materials' => [],
        'classifications' => [],
        'geological_ages' => [],
        'geological_units' => [],
    ];
    $filtered = [...$unfiltered, $key => ['Selected value']];

    expect($service->extentKeyForFilters($unfiltered))->not->toBe($service->extentKeyForFilters($filtered));
})->with([
    'sample type' => 'sample_types',
    'material' => 'materials',
    'classification' => 'classifications',
    'geological age' => 'geological_ages',
    'geological unit' => 'geological_units',
]);

it('separates extent cache entries for DOI and IGSN portal scopes', function (): void {
    $service = app(PortalMapCacheService::class);
    $doiFilters = ['portal_scope' => 'doi', 'query' => null, 'type' => [], 'bounds' => null];
    $igsnFilters = [...$doiFilters, 'portal_scope' => 'igsn'];

    expect($service->extentKeyForFilters($doiFilters))->not->toBe($service->extentKeyForFilters($igsnFilters));
});

it('bypasses the map cache when bot protection is disabled', function (): void {
    config(['bot_protection.enabled' => false]);
    $calls = 0;
    $resolver = function () use (&$calls): array {
        return ['calls' => ++$calls];
    };
    $service = app(PortalMapCacheService::class);
    $request = Request::create('/doi-search/map', 'GET', ['zoom' => 2]);

    expect($service->remember($request, $resolver))->toBe(['calls' => 1])
        ->and($service->remember($request, $resolver))->toBe(['calls' => 2])
        ->and($service->rememberPositionCounts(['query' => null], $resolver))->toBe(['calls' => 3])
        ->and($service->rememberPositionCounts(['query' => null], $resolver))->toBe(['calls' => 4]);
});

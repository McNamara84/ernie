<?php

declare(strict_types=1);

use App\Enums\PortalScope;
use App\Http\Requests\PortalMapRequest;
use App\Models\GeoLocation;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Services\BotProtection\PortalMapCacheService;
use App\Services\IgsnPortalFacetService;
use App\Services\PortalFilterService;
use App\Services\PortalSearchService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\get;
use function Pest\Laravel\getJson;
use function Pest\Laravel\withoutVite;

covers(PortalFilterService::class, PortalMapRequest::class, PortalSearchService::class);

uses(RefreshDatabase::class);

beforeEach(function (): void {
    withoutVite();
    $this->sampleType = ResourceType::factory()->create([
        'name' => 'Physical Object',
        'slug' => PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE,
    ]);
    $this->datasetType = ResourceType::factory()->create(['name' => 'Dataset', 'slug' => 'dataset']);
});

function publishedPortalRecordOfYear(ResourceType $type, ?int $year): Resource
{
    $resource = Resource::factory()->create(['resource_type_id' => $type->id, 'publication_year' => $year]);
    LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => true, 'published_at' => now()]);

    return $resource;
}

/** @return list<int|null> */
function portalYearsFor(string $url): array
{
    $years = [];
    get($url)->assertOk()->assertInertia(function (Assert $page) use (&$years): void {
        $years = collect($page->toArray()['props']['resources'])->pluck('year')->sort()->values()->all();
    });

    return $years;
}

it('shows only records from the entered publication years', function (string $path, string $type): void {
    foreach ([2018, 2019, 2021, 2022, null] as $year) {
        publishedPortalRecordOfYear($this->{$type}, $year);
    }

    expect(portalYearsFor("{$path}?publication_year_from=2019&publication_year_to=2021"))->toBe([2019, 2021])
        ->and(portalYearsFor("{$path}?publication_year_from=2021"))->toBe([2021, 2022])
        ->and(portalYearsFor("{$path}?publication_year_to=2018"))->toBe([2018])
        ->and(portalYearsFor("{$path}?publication_year_from=2020&publication_year_to=2020"))->toBe([]);
})->with([
    'DOI portal' => ['/doi-search', 'datasetType'],
    'IGSN portal' => ['/igsn-search', 'sampleType'],
]);

it('returns the applied years to the page', function (string $query, ?array $expected): void {
    get("/doi-search?{$query}")->assertInertia(
        fn (Assert $page): Assert => $page->where('filters.publicationYears', $expected),
    );
})->with([
    'range' => ['publication_year_from=2019&publication_year_to=2021', ['from' => 2019, 'to' => 2021]],
    'start only' => ['publication_year_from=2019', ['from' => 2019, 'to' => null]],
    'end only' => ['publication_year_to=2021', ['from' => null, 'to' => 2021]],
    'nothing' => ['', null],
    'empty fields' => ['publication_year_from=&publication_year_to=', null],
    'reversed range' => ['publication_year_from=2021&publication_year_to=2019', null],
    'text' => ['publication_year_from=abc', null],
    'one valid field' => ['publication_year_from=abc&publication_year_to=2021', ['from' => null, 'to' => 2021]],
    'list' => ['publication_year_from[]=2019', null],
    'decimal' => ['publication_year_from=2019.5', null],
    'outside four digits' => ['publication_year_from=0&publication_year_to=10000', null],
]);

it('combines the publication year with the time filter parameters', function (): void {
    $request = Request::create('/doi-search', 'GET', [
        'date_type' => 'Created',
        'year_from' => '1990',
        'year_to' => '1995',
        'publication_year_from' => '2019',
    ]);

    $filters = app(PortalFilterService::class)->fromRequest(
        $request,
        ['Created' => ['min' => 1980, 'max' => 2024]],
        PortalScope::DOI,
    );

    expect($filters['temporal'])->toBe(['dateType' => 'Created', 'yearFrom' => 1990, 'yearTo' => 1995])
        ->and($filters['publication_years'])->toBe(['from' => 2019, 'to' => null]);
});

it('applies the publication years to the total', function (): void {
    foreach ([2018, 2020, 2021] as $year) {
        publishedPortalRecordOfYear($this->datasetType, $year);
    }

    $all = getJson('/doi-search/count')->assertOk();
    $filtered = getJson('/doi-search/count?publication_year_from=2020')->assertOk();

    expect($all->json('total'))->toBe(3)
        ->and($filtered->json('total'))->toBe(2)
        ->and($filtered->json('filter_fingerprint'))->not->toBe($all->json('filter_fingerprint'));
});

it('applies the publication years to the map', function (): void {
    foreach ([2018, 2021] as $year) {
        $resource = publishedPortalRecordOfYear($this->datasetType, $year);
        GeoLocation::factory()->withPoint(13.06, 52.38)->create(['resource_id' => $resource->id]);
    }
    $viewport = 'viewport[north]=54&viewport[south]=50&viewport[east]=15&viewport[west]=11&viewport[width]=1000&viewport[height]=700&zoom=8';

    getJson("/doi-search/map?{$viewport}&include_extent=1&publication_year_from=2020")
        ->assertOk()
        ->assertJsonPath('meta.visibleLocations', 1)
        ->assertJsonPath('meta.totalLocations', 1);
    getJson("/doi-search/map?{$viewport}&publication_year_from=2021&publication_year_to=2018")
        ->assertUnprocessable()
        ->assertJsonValidationErrors('publication_year_from');
    getJson("/doi-search/map?{$viewport}&publication_year_from=abc")
        ->assertUnprocessable()
        ->assertJsonValidationErrors('publication_year_from');
});

it('keeps separate map extents for different publication years', function (): void {
    $cache = app(PortalMapCacheService::class);
    $all = ['portal_scope' => 'doi', 'publication_years' => null];
    $limited = ['portal_scope' => 'doi', 'publication_years' => ['from' => 2020, 'to' => null]];

    expect($cache->extentKeyForFilters($all))->not->toBe($cache->extentKeyForFilters($limited));
});

it('counts the values of the IGSN filters only for the entered publication years', function (): void {
    foreach ([2018 => 'Core', 2021 => 'Core', 2022 => 'Cuttings'] as $year => $sampleType) {
        $resource = publishedPortalRecordOfYear($this->sampleType, $year);
        IgsnMetadata::create(['resource_id' => $resource->id, 'sample_type' => $sampleType, 'material' => 'Rock']);
    }

    $facets = app(IgsnPortalFacetService::class)->getFacets([
        'portal_scope' => PortalScope::IGSN->value,
        'publication_years' => ['from' => 2020, 'to' => null],
    ]);

    expect(collect($facets['sampleTypes'])->pluck('count', 'value')->all())->toBe(['Core' => 1, 'Cuttings' => 1]);
});

<?php

declare(strict_types=1);

use App\Enums\PortalScope;
use App\Enums\PortalSort;
use App\Models\AlternateIdentifier;
use App\Models\Description;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Subject;
use App\Models\Title;
use App\Models\TitleType;
use App\Services\IgsnPortalFacetService;
use App\Services\PortalSortService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\get;
use function Pest\Laravel\getJson;
use function Pest\Laravel\withoutVite;

covers(PortalSort::class, PortalSortService::class);

uses(RefreshDatabase::class)->group('mysql-sensitive');

beforeEach(function (): void {
    withoutVite();
    $this->types = [
        '/doi-search' => ResourceType::factory()->create(['name' => 'Dataset', 'slug' => 'dataset']),
        '/igsn-search' => ResourceType::factory()->create([
            'name' => 'Physical Object',
            'slug' => PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE,
        ]),
    ];
    $this->titleTypes = [
        'main' => TitleType::factory()->create(['name' => 'Main Title', 'slug' => 'MainTitle']),
        'translated' => TitleType::factory()->create(['name' => 'Translated Title', 'slug' => 'TranslatedTitle']),
    ];
});

/** Publish a record. A higher number in $publishedDaysAgo means that it was added earlier. */
function sortablePortalRecord(
    string $path,
    ?string $title,
    ?int $year = 2020,
    int $publishedDaysAgo = 0,
    ?string $doi = null,
): Resource {
    $resource = Resource::factory()->create([
        'resource_type_id' => test()->types[$path]->id,
        'publication_year' => $year,
        ...($doi === null ? [] : ['doi' => $doi]),
    ]);
    if ($title !== null) {
        Title::factory()->create([
            'resource_id' => $resource->id,
            'title_type_id' => test()->titleTypes['main']->id,
            'value' => $title,
        ]);
    }
    LandingPage::factory()->create([
        'resource_id' => $resource->id,
        'is_published' => true,
        'published_at' => now()->subDays($publishedDaysAgo),
    ]);

    return $resource;
}

/** @return list<string> */
function portalTitlesInOrder(string $path, array $query = []): array
{
    $titles = [];
    get($path.($query === [] ? '' : '?'.http_build_query($query)))
        ->assertOk()
        ->assertInertia(function (Assert $page) use (&$titles): void {
            $titles = array_column($page->toArray()['props']['resources'], 'title');
        });

    return $titles;
}

dataset('portals', ['DOI portal' => '/doi-search', 'IGSN portal' => '/igsn-search']);

it('sorts by the date of publication in the portal without a chosen order', function (string $path): void {
    sortablePortalRecord($path, 'Oldest entry', 2024, publishedDaysAgo: 3);
    sortablePortalRecord($path, 'Newest entry', 2010, publishedDaysAgo: 1);
    sortablePortalRecord($path, 'Middle entry', 2015, publishedDaysAgo: 2);
    $expected = ['Newest entry', 'Middle entry', 'Oldest entry'];

    expect(portalTitlesInOrder($path))->toBe($expected)
        ->and(portalTitlesInOrder($path, ['sort' => 'recent']))->toBe($expected)
        ->and(portalTitlesInOrder($path, ['sort' => 'unknown']))->toBe($expected)
        ->and(portalTitlesInOrder($path, ['sort' => ['title-asc']]))->toBe($expected)
        // Without a search text, no record is more relevant than another.
        ->and(portalTitlesInOrder($path, ['sort' => 'relevance']))->toBe($expected);
})->with('portals');

it('sorts by publication year and lists records without a year last', function (string $path): void {
    sortablePortalRecord($path, 'Year 2015', 2015, publishedDaysAgo: 1);
    sortablePortalRecord($path, 'No year', null);
    sortablePortalRecord($path, 'Year 2024', 2024, publishedDaysAgo: 9);
    sortablePortalRecord($path, 'Year 2015, added earlier', 2015, publishedDaysAgo: 5);

    expect(portalTitlesInOrder($path, ['sort' => 'year-desc']))
        ->toBe(['Year 2024', 'Year 2015', 'Year 2015, added earlier', 'No year'])
        ->and(portalTitlesInOrder($path, ['sort' => 'year-asc']))
        ->toBe(['Year 2015', 'Year 2015, added earlier', 'Year 2024', 'No year']);
})->with('portals');

it('sorts by main title and lists records without a title last', function (string $path): void {
    sortablePortalRecord($path, 'Magma chamber');
    // The main title counts, even if another title was saved before it.
    $zircon = sortablePortalRecord($path, null);
    foreach (['translated' => 'Alter von Zirkonen', 'main' => 'Zircon ages'] as $type => $title) {
        Title::factory()->create([
            'resource_id' => $zircon->id,
            'title_type_id' => $this->titleTypes[$type]->id,
            'value' => $title,
        ]);
    }
    sortablePortalRecord($path, null);
    sortablePortalRecord($path, 'Basalt cores');

    expect(portalTitlesInOrder($path, ['sort' => 'title-asc']))
        ->toBe(['Basalt cores', 'Magma chamber', 'Zircon ages', 'Untitled'])
        ->and(portalTitlesInOrder($path, ['sort' => 'title-desc']))
        ->toBe(['Zircon ages', 'Magma chamber', 'Basalt cores', 'Untitled']);
})->with('portals');

it('lists the best matches of a text search first', function (string $path): void {
    $subjectOnly = sortablePortalRecord($path, 'Only a keyword', 2026);
    Subject::factory()->create(['resource_id' => $subjectOnly->id, 'value' => 'granite rock']);
    $split = sortablePortalRecord($path, 'Rock collection', 2025);
    Description::factory()->create(['resource_id' => $split->id, 'value' => 'Samples of granite']);
    sortablePortalRecord($path, 'Rock types: granite and gneiss', 2024);
    sortablePortalRecord($path, 'Old granite rock', 2001);
    sortablePortalRecord($path, 'New granite rock', 2023);
    $named = sortablePortalRecord($path, 'Drill hole 7', 1999);
    AlternateIdentifier::create([
        'resource_id' => $named->id,
        'value' => 'Granite Rock',
        'type' => 'Local sample name',
        'position' => 0,
    ]);

    $expected = [
        'Drill hole 7',
        'New granite rock',
        'Old granite rock',
        'Rock types: granite and gneiss',
        'Rock collection',
        'Only a keyword',
    ];

    expect(portalTitlesInOrder($path, ['q' => 'granite rock']))->toBe($expected)
        ->and(portalTitlesInOrder($path, ['q' => ' Granite ROCK ', 'sort' => 'relevance']))->toBe($expected)
        ->and(portalTitlesInOrder($path, ['q' => '"granite rock"']))->toBe([
            'Drill hole 7', 'New granite rock', 'Old granite rock', 'Only a keyword',
        ]);
})->with('portals');

it('lists the record with exactly the searched identifier first', function (string $path, string $query): void {
    $citing = sortablePortalRecord($path, 'About 10.60510/GFABC0001 and GFABC0001', 2026, doi: '10.5880/other.1');
    Description::factory()->create(['resource_id' => $citing->id, 'value' => 'https://doi.org/10.60510/GFABC0001']);
    sortablePortalRecord($path, 'Longer identifier', 2025, doi: '10.60510/GFABC00015');
    sortablePortalRecord($path, 'The searched record', 1990, doi: '10.60510/GFABC0001');

    expect(portalTitlesInOrder($path, ['q' => $query])[0])->toBe('The searched record');
})->with('portals')->with([
    'DOI' => '10.60510/GFABC0001',
    'lower case' => '10.60510/gfabc0001',
    'link' => 'https://doi.org/10.60510/GFABC0001',
    'bare IGSN' => 'GFABC0001',
]);

it('takes special characters in the search text literally when ranking', function (string $path): void {
    sortablePortalRecord($path, '50 percent of 100 samples', 2025);
    $keyword = sortablePortalRecord($path, 'Porosity', 2024);
    Subject::factory()->create(['resource_id' => $keyword->id, 'value' => '50% quartz']);
    sortablePortalRecord($path, 'Water content of 50% and more', 1990);

    expect(portalTitlesInOrder($path, ['q' => '50%']))->toBe(['Water content of 50% and more', 'Porosity']);
})->with('portals');

it('reads an asterisk in the IGSN portal as a wildcard when ranking', function (): void {
    $keyword = sortablePortalRecord('/igsn-search', 'Keyword only', 2026);
    Subject::factory()->create(['resource_id' => $keyword->id, 'value' => 'Geo-Access-12']);
    sortablePortalRecord('/igsn-search', 'Core Geo-Access-12', 1990);

    expect(portalTitlesInOrder('/igsn-search', ['q' => 'Geo*12']))->toBe(['Core Geo-Access-12', 'Keyword only']);
});

it('keeps every chosen order during a text search', function (): void {
    sortablePortalRecord('/doi-search', 'Granite', 2001, publishedDaysAgo: 2);
    sortablePortalRecord('/doi-search', 'A granite collection', 2010, publishedDaysAgo: 1);
    sortablePortalRecord('/doi-search', 'Basalt', 2024);

    expect(portalTitlesInOrder('/doi-search', ['q' => 'granite', 'sort' => 'recent']))->toBe(['A granite collection', 'Granite'])
        ->and(portalTitlesInOrder('/doi-search', ['q' => 'granite', 'sort' => 'year-asc']))->toBe(['Granite', 'A granite collection'])
        ->and(portalTitlesInOrder('/doi-search', ['q' => 'granite', 'sort' => 'title-desc']))->toBe(['Granite', 'A granite collection']);
});

it('shows each record exactly once across the pages when all sort values are equal', function (string $sort): void {
    $publishedAt = now()->subDay()->startOfSecond();
    $resources = Resource::factory()->count(45)->create([
        'resource_type_id' => $this->types['/doi-search']->id,
        'publication_year' => 2020,
        'created_at' => $publishedAt,
    ]);
    foreach ($resources as $resource) {
        Title::factory()->create([
            'resource_id' => $resource->id,
            'title_type_id' => $this->titleTypes['main']->id,
            'value' => 'Granite',
        ]);
        LandingPage::factory()->create([
            'resource_id' => $resource->id,
            'is_published' => true,
            'published_at' => $publishedAt,
        ]);
    }

    $ids = [];
    foreach ([1, 2, 3] as $pageNumber) {
        get("/doi-search?q=granite&sort={$sort}&page={$pageNumber}")->assertInertia(
            function (Assert $page) use (&$ids): void {
                $ids = [...$ids, ...array_column($page->toArray()['props']['resources'], 'id')];
            },
        );
    }

    expect($ids)->toBe($resources->pluck('id')->sortDesc()->values()->all());
})->with(array_map(static fn (PortalSort $sort): string => $sort->value, PortalSort::cases()));

it('tells the page which orders can be chosen and which one is active', function (
    string $url,
    ?string $requested,
    string $active,
    bool $relevance,
): void {
    $options = ['recent', 'year-desc', 'year-asc', 'title-asc', 'title-desc'];

    get($url)->assertInertia(fn (Assert $page): Assert => $page
        ->where('filters.sort', $requested)
        ->where('sorting.active', $active)
        ->where('sorting.options', $relevance ? ['relevance', ...$options] : $options));
})->with([
    'no search text' => ['/doi-search', null, 'recent', false],
    'blank search text' => ['/doi-search?q=%20', null, 'recent', false],
    'search text' => ['/doi-search?q=granite', null, 'relevance', true],
    'chosen order' => ['/doi-search?q=granite&sort=title-asc', 'title-asc', 'title-asc', true],
    'relevance without search text' => ['/doi-search?sort=relevance', 'relevance', 'recent', false],
    'unknown order' => ['/doi-search?sort=views', null, 'recent', false],
    'IGSN search text' => ['/igsn-search?q=granite', null, 'relevance', true],
    'only an asterisk in the IGSN portal' => ['/igsn-search?q=*', null, 'recent', false],
]);

it('does not count results and filter values again for another order', function (): void {
    $facets = app(IgsnPortalFacetService::class);
    $filters = ['portal_scope' => 'igsn', 'query' => 'granite', 'sort' => null];

    expect(getJson('/doi-search/count?q=granite&sort=title-asc')->json('filter_fingerprint'))
        ->toBe(getJson('/doi-search/count?q=granite')->json('filter_fingerprint'))
        ->and($facets->cacheKeyForFilters([...$filters, 'sort' => 'title-asc']))
        ->toBe($facets->cacheKeyForFilters($filters));
});

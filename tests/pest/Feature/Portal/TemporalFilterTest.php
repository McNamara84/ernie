<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use App\Enums\PortalScope;
use App\Models\DateType;
use App\Models\GeoLocation;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceDate;
use App\Models\ResourceType;
use App\Models\Title;
use App\Models\TitleType;
use App\Services\PortalSearchService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\withoutVite;

uses(RefreshDatabase::class);

beforeEach(function () {
    withoutVite();
    CacheKey::PORTAL_TEMPORAL_RANGE->forgetPortalVariants();

    $this->datasetType = ResourceType::factory()->create([
        'name' => 'Dataset',
        'slug' => 'dataset',
    ]);

    $this->mainTitleType = TitleType::firstOrCreate(
        ['slug' => 'MainTitle'],
        ['name' => 'Main Title'],
    );

    $this->createdType = DateType::firstOrCreate(
        ['slug' => 'Created'],
        ['name' => 'Created', 'is_active' => true],
    );

    $this->collectedType = DateType::firstOrCreate(
        ['slug' => 'Collected'],
        ['name' => 'Collected', 'is_active' => true],
    );

    $this->coverageType = DateType::firstOrCreate(
        ['slug' => 'Coverage'],
        ['name' => 'Coverage', 'is_active' => false],
    );

    $this->searchService = app(PortalSearchService::class);
});

function createPublishedTemporalResource(ResourceType $type, string $title): Resource
{
    $mainTitleType = TitleType::firstOrCreate(
        ['slug' => 'MainTitle'],
        ['name' => 'Main Title'],
    );

    $resource = Resource::factory()->create([
        'resource_type_id' => $type->id,
        'publication_year' => 2024,
    ]);

    Title::factory()->create([
        'resource_id' => $resource->id,
        'title_type_id' => $mainTitleType->id,
        'value' => $title,
    ]);

    LandingPage::factory()->create([
        'resource_id' => $resource->id,
        'is_published' => true,
        'published_at' => now(),
    ]);

    return $resource;
}

function createPublishedResourceWithDate(
    ResourceType $type,
    string $title,
    DateType $dateType,
    ?string $dateValue = null,
    ?string $startDate = null,
    ?string $endDate = null,
): Resource {
    $resource = createPublishedTemporalResource($type, $title);

    ResourceDate::create([
        'resource_id' => $resource->id,
        'date_type_id' => $dateType->id,
        'date_value' => $dateValue,
        'start_date' => $startDate,
        'end_date' => $endDate,
    ]);

    return $resource;
}

/** Publish a resource whose period is only entered in "Spatial and Temporal Coverage". */
function createPublishedResourceWithCoveragePeriod(
    ResourceType $type,
    string $title,
    ?string $startDate,
    ?string $endDate = null,
    string $temporalMode = 'interval',
): Resource {
    $resource = createPublishedTemporalResource($type, $title);

    GeoLocation::factory()->withPoint(13.06, 52.38)->create([
        'resource_id' => $resource->id,
        'start_date' => $startDate,
        'end_date' => $endDate,
        'temporal_mode' => $temporalMode,
    ]);

    return $resource;
}

describe('Temporal Filter - Single Dates', function () {
    it('filters resources by Created date type with single date', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Old Dataset', $this->createdType,
            dateValue: '2010',
        );
        createPublishedResourceWithDate(
            $this->datasetType, 'New Dataset', $this->createdType,
            dateValue: '2024',
        );

        $results = $this->searchService->search([
            'temporal' => ['dateType' => 'Created', 'yearFrom' => 2020, 'yearTo' => 2025],
        ]);

        expect($results->total())->toBe(1);
    });

    it('filters resources by Collected date type', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Collected Recent', $this->collectedType,
            dateValue: '2023-06-15',
        );
        createPublishedResourceWithDate(
            $this->datasetType, 'Collected Old', $this->collectedType,
            dateValue: '1990-01',
        );

        $results = $this->searchService->search([
            'temporal' => ['dateType' => 'Collected', 'yearFrom' => 2020, 'yearTo' => 2025],
        ]);

        expect($results->total())->toBe(1);
    });

    it('includes resources where date year exactly matches boundary', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Boundary Dataset', $this->createdType,
            dateValue: '2020',
        );

        $results = $this->searchService->search([
            'temporal' => ['dateType' => 'Created', 'yearFrom' => 2020, 'yearTo' => 2020],
        ]);

        expect($results->total())->toBe(1);
    });
});

describe('Temporal Filter - Date Ranges', function () {
    it('filters resources with closed date range (overlap check)', function () {
        // Range 2015-2020 should match filter 2018-2025
        createPublishedResourceWithDate(
            $this->datasetType, 'Overlapping Range', $this->collectedType,
            startDate: '2015', endDate: '2020',
        );
        // Range 2005-2010 should NOT match filter 2018-2025
        createPublishedResourceWithDate(
            $this->datasetType, 'Non-overlapping Range', $this->collectedType,
            startDate: '2005', endDate: '2010',
        );

        $results = $this->searchService->search([
            'temporal' => ['dateType' => 'Collected', 'yearFrom' => 2018, 'yearTo' => 2025],
        ]);

        expect($results->total())->toBe(1);
    });

    it('handles open-ended date ranges (start_date only)', function () {
        // Open-ended from 2020 should match filter 2018-2025
        createPublishedResourceWithDate(
            $this->datasetType, 'Open Ended', $this->collectedType,
            startDate: '2020',
        );
        // Open-ended from 2030 should NOT match filter 2018-2025
        createPublishedResourceWithDate(
            $this->datasetType, 'Future Open Ended', $this->collectedType,
            startDate: '2030',
        );

        $results = $this->searchService->search([
            'temporal' => ['dateType' => 'Collected', 'yearFrom' => 2018, 'yearTo' => 2025],
        ]);

        expect($results->total())->toBe(1);
    });

    it('matches range that fully encloses the filter range', function () {
        // Range 2000-2030 fully encloses filter 2010-2020
        createPublishedResourceWithDate(
            $this->datasetType, 'Enclosing Range', $this->collectedType,
            startDate: '2000', endDate: '2030',
        );

        $results = $this->searchService->search([
            'temporal' => ['dateType' => 'Collected', 'yearFrom' => 2010, 'yearTo' => 2020],
        ]);

        expect($results->total())->toBe(1);
    });
});

describe('Temporal Filter - Coverage Date Type', function () {
    it('filters by Coverage when date type is active', function () {
        $this->coverageType->update(['is_active' => true]);

        createPublishedResourceWithDate(
            $this->datasetType, 'Coverage Dataset', $this->coverageType,
            dateValue: '2022',
        );

        $results = $this->searchService->search([
            'temporal' => ['dateType' => 'Coverage', 'yearFrom' => 2020, 'yearTo' => 2025],
        ]);

        expect($results->total())->toBe(1);
    });
});

describe('Temporal Filter - Spatial and Temporal Coverage Periods', function () {
    it('matches a coverage period only when it overlaps the filter', function (
        ?string $startDate,
        ?string $endDate,
        string $temporalMode,
        bool $matches,
    ) {
        createPublishedResourceWithCoveragePeriod(
            $this->datasetType, 'Coverage Period', $startDate, $endDate, $temporalMode,
        );

        $results = $this->searchService->search([
            'temporal' => ['dateType' => 'Coverage', 'yearFrom' => 2015, 'yearTo' => 2020],
        ]);

        expect($results->total())->toBe($matches ? 1 : 0);
    })->with([
        'inside the filter' => ['2016-03-01', '2018-04-30', 'interval', true],
        'encloses the filter' => ['2000', '2030', 'interval', true],
        'ends in the first filter year' => ['2010-05', '2015-01', 'interval', true],
        'starts in the last filter year' => ['2020-12-31', '2024', 'interval', true],
        'ends before the filter' => ['2010', '2014-12-31', 'interval', false],
        'starts after the filter' => ['2021', '2024', 'interval', false],
        'open end, started before the filter' => ['2010', null, 'interval', true],
        'open end, started after the filter' => ['2021', null, 'interval', false],
        'open start, ends after the filter began' => [null, '2016', 'interval', true],
        'open start, ends before the filter' => [null, '2014', 'interval', false],
        'instant inside the filter' => ['2017-06-15', null, 'instant', true],
        'instant before the filter' => ['2010-06-15', null, 'instant', false],
    ]);

    it('ignores locations without a period', function () {
        createPublishedResourceWithCoveragePeriod($this->datasetType, 'Location Only', null);

        $results = $this->searchService->search([
            'temporal' => ['dateType' => 'Coverage', 'yearFrom' => 2015, 'yearTo' => 2020],
        ]);

        expect($results->total())->toBe(0);
    });

    it('does not use coverage periods for the other date types', function (string $dateType) {
        createPublishedResourceWithCoveragePeriod($this->datasetType, 'Coverage Period', '2016', '2018');

        $results = $this->searchService->search([
            'temporal' => ['dateType' => $dateType, 'yearFrom' => 2015, 'yearTo' => 2020],
        ]);

        expect($results->total())->toBe(0);
    })->with(['Created', 'Collected']);

    it('keeps the other filters when it matches coverage periods', function () {
        createPublishedResourceWithCoveragePeriod($this->datasetType, 'Earthquake Data', '2016', '2018');
        createPublishedResourceWithCoveragePeriod($this->datasetType, 'Climate Data', '2016', '2018');

        $results = $this->searchService->search([
            'query' => 'Earthquake',
            'temporal' => ['dateType' => 'Coverage', 'yearFrom' => 2015, 'yearTo' => 2020],
        ]);

        expect($results->total())->toBe(1);
    });
});

describe('Temporal Filter - No Temporal Filter', function () {
    it('returns all resources when temporal filter is null', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Dataset A', $this->createdType,
            dateValue: '2010',
        );
        createPublishedResourceWithDate(
            $this->datasetType, 'Dataset B', $this->createdType,
            dateValue: '2024',
        );

        $results = $this->searchService->search([]);

        expect($results->total())->toBe(2);
    });
});

describe('Temporal Filter - Combined With Other Filters', function () {
    it('works in combination with text search', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Earthquake Data', $this->createdType,
            dateValue: '2023',
        );
        createPublishedResourceWithDate(
            $this->datasetType, 'Climate Data', $this->createdType,
            dateValue: '2023',
        );
        createPublishedResourceWithDate(
            $this->datasetType, 'Earthquake Old', $this->createdType,
            dateValue: '2005',
        );

        $results = $this->searchService->search([
            'query' => 'Earthquake',
            'temporal' => ['dateType' => 'Created', 'yearFrom' => 2020, 'yearTo' => 2025],
        ]);

        expect($results->total())->toBe(1);
    });

    it('works in combination with type filter', function () {
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'PhysicalObject',
            'slug' => 'physical-object',
        ]);

        createPublishedResourceWithDate(
            $this->datasetType, 'DOI Resource', $this->createdType,
            dateValue: '2023',
        );
        createPublishedResourceWithDate(
            $physicalObjectType, 'IGSN Sample', $this->createdType,
            dateValue: '2023',
        );

        $results = $this->searchService->search([
            'type' => ['dataset'],
            'temporal' => ['dateType' => 'Created', 'yearFrom' => 2020, 'yearTo' => 2025],
        ]);

        expect($results->total())->toBe(1);
    });
});

describe('Temporal Range Data', function () {
    it('scopes and caches temporal ranges independently for both portals', function () {
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'Physical Object',
            'slug' => 'physical-object',
        ]);

        createPublishedResourceWithDate(
            $this->datasetType, 'DOI Resource', $this->createdType,
            dateValue: '1995',
        );
        createPublishedResourceWithDate(
            $physicalObjectType, 'IGSN Sample', $this->createdType,
            dateValue: '2024',
        );

        expect($this->searchService->getTemporalRange(PortalScope::DOI)['Created'])
            ->toBe(['min' => 1995, 'max' => 1995])
            ->and($this->searchService->getTemporalRange(PortalScope::IGSN)['Created'])
            ->toBe(['min' => 2024, 'max' => 2024]);
    });

    it('returns correct temporal range for active date types', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Old', $this->createdType,
            dateValue: '1995',
        );
        createPublishedResourceWithDate(
            $this->datasetType, 'New', $this->createdType,
            dateValue: '2024',
        );

        $ranges = $this->searchService->getTemporalRange();

        expect($ranges)->toHaveKey('Created');
        expect($ranges['Created']['min'])->toBe(1995);
        expect($ranges['Created']['max'])->toBe(2024);
    });

    it('excludes inactive date types from temporal range', function () {
        $this->coverageType->update(['is_active' => false]);

        createPublishedResourceWithDate(
            $this->datasetType, 'Coverage Data', $this->coverageType,
            dateValue: '2020',
        );

        $ranges = $this->searchService->getTemporalRange();

        expect($ranges)->not->toHaveKey('Coverage');
    });

    it('excludes date types with no published resources', function () {
        // No published resources at all
        $ranges = $this->searchService->getTemporalRange();

        expect($ranges)->toBeEmpty();
    });

    it('returns empty range when all date types are inactive', function () {
        $this->createdType->update(['is_active' => false]);
        $this->collectedType->update(['is_active' => false]);
        $this->coverageType->update(['is_active' => false]);

        createPublishedResourceWithDate(
            $this->datasetType, 'Some Dataset', $this->createdType,
            dateValue: '2020',
        );

        $ranges = $this->searchService->getTemporalRange();

        expect($ranges)->toBeEmpty();
    });

    it('considers date ranges for min/max calculation', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Range Resource', $this->collectedType,
            startDate: '1985', endDate: '2020',
        );

        $ranges = $this->searchService->getTemporalRange();

        expect($ranges)->toHaveKey('Collected');
        expect($ranges['Collected']['min'])->toBe(1985);
        expect($ranges['Collected']['max'])->toBe(2020);
    });

    it('treats open-ended ranges as extending to current year for max calculation', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Open Ended Range', $this->collectedType,
            startDate: '2010',
        );

        $ranges = $this->searchService->getTemporalRange();

        expect($ranges)->toHaveKey('Collected');
        expect($ranges['Collected']['min'])->toBe(2010);
        expect($ranges['Collected']['max'])->toBe((int) date('Y'));
    });

    it('offers coverage periods although the Coverage date type is inactive', function () {
        $this->coverageType->update(['is_active' => false]);

        createPublishedResourceWithCoveragePeriod($this->datasetType, 'Early', '1987-05', '1990');
        createPublishedResourceWithCoveragePeriod($this->datasetType, 'Late', '2016', '2018-04-30');

        expect($this->searchService->getTemporalRange())
            ->toBe(['Coverage' => ['min' => 1987, 'max' => 2018]]);
    });

    it('offers coverage periods when no date type is active', function () {
        DateType::query()->update(['is_active' => false]);

        createPublishedResourceWithCoveragePeriod($this->datasetType, 'Coverage Period', '2016', '2018');

        expect($this->searchService->getTemporalRange())
            ->toBe(['Coverage' => ['min' => 2016, 'max' => 2018]]);
    });

    it('combines coverage dates and coverage periods in one range', function () {
        $this->coverageType->update(['is_active' => true]);

        createPublishedResourceWithDate(
            $this->datasetType, 'Coverage Date', $this->coverageType,
            dateValue: '1995',
        );
        createPublishedResourceWithCoveragePeriod($this->datasetType, 'Coverage Period', '2016', '2018');

        expect($this->searchService->getTemporalRange()['Coverage'])
            ->toBe(['min' => 1995, 'max' => 2018]);
    });

    it('calculates the range of open and single coverage periods', function (
        ?string $startDate,
        ?string $endDate,
        string $temporalMode,
        int $min,
        int $max,
    ) {
        createPublishedResourceWithCoveragePeriod(
            $this->datasetType, 'Coverage Period', $startDate, $endDate, $temporalMode,
        );

        expect($this->searchService->getTemporalRange()['Coverage'])
            ->toBe(['min' => $min, 'max' => $max]);
    })->with([
        'open end' => ['2010', null, 'interval', 2010, (int) date('Y')],
        'open start' => [null, '2010', 'interval', 2010, 2010],
        'instant' => ['2010-06-15', null, 'instant', 2010, 2010],
    ]);

    it('ignores coverage periods of unpublished resources', function () {
        $resource = createPublishedResourceWithCoveragePeriod($this->datasetType, 'Draft', '2016', '2018');
        $resource->landingPage()->update(['is_published' => false]);

        expect($this->searchService->getTemporalRange())->toBeEmpty();
    });

    it('scopes coverage periods to the portal of the resource', function () {
        $physicalObjectType = ResourceType::factory()->create([
            'name' => 'Physical Object',
            'slug' => 'physical-object',
        ]);

        createPublishedResourceWithCoveragePeriod($this->datasetType, 'DOI Resource', '1995', '1996');
        createPublishedResourceWithCoveragePeriod($physicalObjectType, 'IGSN Sample', '2023', '2024');

        expect($this->searchService->getTemporalRange(PortalScope::DOI)['Coverage'])
            ->toBe(['min' => 1995, 'max' => 1996])
            ->and($this->searchService->getTemporalRange(PortalScope::IGSN)['Coverage'])
            ->toBe(['min' => 2023, 'max' => 2024]);
    });

    it('refreshes the range when a coverage period changes', function () {
        $resource = createPublishedResourceWithCoveragePeriod($this->datasetType, 'Coverage Period', '2016', '2018');
        expect($this->searchService->getTemporalRange(PortalScope::DOI)['Coverage']['max'])->toBe(2018);

        $resource->geoLocations()->sole()->update(['end_date' => '2022']);

        expect($this->searchService->getTemporalRange(PortalScope::DOI)['Coverage']['max'])->toBe(2022);
    });
});

describe('Temporal Filter - Controller URL Parsing', function () {
    it('finds a published resource by its coverage period', function (string $startDate, string $endDate) {
        createPublishedResourceWithCoveragePeriod($this->datasetType, 'Coverage Period', $startDate, $endDate);
        createPublishedTemporalResource($this->datasetType, 'No Period');

        $yearFrom = (int) substr($startDate, 0, 4);
        $yearTo = (int) substr($endDate, 0, 4);
        $filter = ['date_type' => 'Coverage', 'year_from' => $yearFrom, 'year_to' => $yearTo];

        $this->get('/doi-search?'.http_build_query($filter))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('temporalRange.Coverage', ['min' => $yearFrom, 'max' => $yearTo])
                ->where('filters.temporal', ['dateType' => 'Coverage', 'yearFrom' => $yearFrom, 'yearTo' => $yearTo])
                ->has('resources', 1)
            );

        $this->getJson('/doi-search/count?'.http_build_query($filter))
            ->assertOk()
            ->assertJsonPath('total', 1);

        $this->getJson('/doi-search/map?'.http_build_query([
            ...$filter,
            'viewport' => ['north' => 60, 'south' => 40, 'east' => 20, 'west' => 0, 'width' => 800, 'height' => 600],
            'zoom' => 5,
        ]))->assertOk();
    })->with([
        'recent period' => ['2016-03-01', '2018-04-30'],
        'historical period' => ['1000', '1899'],
        'projection into the future' => ['2050', '2100'],
    ]);

    it('parses valid temporal filter parameters from URL', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Test Dataset', $this->createdType,
            dateValue: '2023',
        );

        // year_from/year_to are clamped to the computed range (2023–2023)
        $this->get('/doi-search?date_type=Created&year_from=2020&year_to=2025')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal.dateType', 'Created')
                ->where('filters.temporal.yearFrom', 2023)
                ->where('filters.temporal.yearTo', 2023)
                ->has('resources', 1)
            );

        $this->getJson('/doi-search/count?date_type=Created&year_from=2020&year_to=2025')
            ->assertOk()
            ->assertJsonPath('total', 1);
    });

    it('ignores temporal filter when date_type is invalid', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Test Dataset', $this->createdType,
            dateValue: '2023',
        );

        $this->get('/doi-search?date_type=InvalidType&year_from=2020&year_to=2025')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal', null)
                ->has('resources', 1)
            );
    });

    it('ignores temporal filter when year_from > year_to', function () {
        $this->get('/doi-search?date_type=Created&year_from=2025&year_to=2020')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal', null)
            );
    });

    it('ignores temporal filter when parameters are missing', function () {
        $this->get('/doi-search?date_type=Created')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal', null)
            );
    });

    it('passes temporalRange prop to frontend', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Test Dataset', $this->createdType,
            dateValue: '2023',
        );

        $this->get('/doi-search')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('temporalRange')
            );
    });

    it('ignores temporal filter when year_from is not numeric', function () {
        $this->get('/doi-search?date_type=Created&year_from=abc&year_to=2025')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal', null)
            );
    });

    it('ignores temporal filter when year_from is out of range (too low)', function () {
        $this->get('/doi-search?date_type=Created&year_from=1800&year_to=2025')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal', null)
            );
    });

    it('ignores temporal filter when year_to is out of range (too high)', function () {
        $futureYear = (int) date('Y') + 5;
        $this->get("/doi-search?date_type=Created&year_from=2000&year_to={$futureYear}")
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal', null)
            );
    });

    it('ignores temporal filter when date_type exists but is inactive', function () {
        $this->coverageType->update(['is_active' => false]);

        createPublishedResourceWithDate(
            $this->datasetType, 'Coverage Dataset', $this->coverageType,
            dateValue: '2022',
        );

        $this->get('/doi-search?date_type=Coverage&year_from=2020&year_to=2025')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal', null)
            );
    });

    it('clamps year_from and year_to to the computed temporal range', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Dataset A', $this->createdType,
            dateValue: '2015',
        );
        createPublishedResourceWithDate(
            $this->datasetType, 'Dataset B', $this->createdType,
            dateValue: '2020',
        );

        // Range is 2015–2020. year_from=2010 should clamp to 2015, year_to=2025 should clamp to 2020.
        $this->get('/doi-search?date_type=Created&year_from=2010&year_to=2025')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal.dateType', 'Created')
                ->where('filters.temporal.yearFrom', 2015)
                ->where('filters.temporal.yearTo', 2020)
            );
    });

    it('discards temporal filter when clamping inverts the range', function () {
        createPublishedResourceWithDate(
            $this->datasetType, 'Dataset', $this->createdType,
            dateValue: '2020',
        );

        // Range is 2020–2020. year_from=2021 clamps to max(2021,2020)=2021 > year_to=2020 → null
        // Actually year_from=2021 > year_to, so basic validation already rejects.
        // Use a case where both are valid individually but clamping inverts:
        // Range 2020–2020, year_from=1900 year_to=2019 → clamped to 2020..2019 → inverted → null
        $this->get('/doi-search?date_type=Created&year_from=1900&year_to=2019')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.temporal', null)
            );
    });
});

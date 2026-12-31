<?php

declare(strict_types=1);

use App\Enums\AccessLevel;
use App\Http\Resources\ResourceListItemResource;
use App\Jobs\RefreshResourceListingProjectionsForDependencyJob;
use App\Models\DateType;
use App\Models\Description;
use App\Models\LandingPage;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Models\ResourceDate;
use App\Models\ResourceListingProjection;
use App\Models\ResourceRight;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\Title;
use App\Models\User;
use App\Services\ListingCountService;
use App\Services\PortalCacheInvalidationService;
use App\Services\ResourceCacheService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use App\Services\Resources\ResourceListingProjectorService;
use App\Services\Resources\ResourceQueryBuilder;
use Illuminate\Cache\CacheManager;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

use function Pest\Laravel\actingAs;

uses(RefreshDatabase::class);

beforeEach(function (): void {
    $this->withoutVite();
    actingAs(User::factory()->create(['email_verified_at' => now()]));
});

it('maintains denormalized listing values for resource and relation changes', function (): void {
    $curator = User::factory()->create(['name' => 'Projection Curator']);
    $person = Person::factory()->create(['given_name' => 'Ada', 'family_name' => 'Lovelace']);
    $resource = Resource::factory()->create([
        'access_level' => AccessLevel::OPEN,
        'created_by_user_id' => $curator->id,
        'updated_by_user_id' => null,
    ]);
    $title = Title::factory()->create([
        'resource_id' => $resource->id,
        'value' => 'Projected Climate Record',
    ]);
    ResourceCreator::factory()->forPerson($person)->create(['resource_id' => $resource->id]);
    Description::factory()->abstract()->create(['resource_id' => $resource->id]);
    $resource->rights()->attach(Right::factory()->create());

    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $projection = ResourceListingProjection::query()->findOrFail($resource->id);
    expect($projection->workflow_status)->toBe('curation')
        ->and($projection->is_dashboard_draft)->toBeFalse()
        ->and($projection->main_title)->toBe('Projected Climate Record')
        ->and($projection->main_title_sort)->toBe('Projected Climate Record')
        ->and($projection->first_creator_sort)->toBe('Lovelace')
        ->and($projection->curator_name)->toBe('Projection Curator')
        ->and($projection->search_text)->toContain('projected climate record');

    $title->update(['value' => 'Updated Projection Title']);
    $person->update(['family_name' => 'Byron']);
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    (new RefreshResourceListingProjectionsForDependencyJob(
        Person::class,
        $person->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    ))->handle(
        app(ResourceListingProjectionRefreshService::class),
        app(ResourceCacheService::class),
        app(ListingCountService::class),
        app(PortalCacheInvalidationService::class),
    );

    $projection->refresh();
    expect($projection->main_title)->toBe('Updated Projection Title')
        ->and($projection->main_title_sort)->toBe('Updated Projection Title')
        ->and($projection->first_creator_sort)->toBe('Byron');
});

it('sorts an unstructured creator snapshot by its visible name', function (): void {
    $person = Person::factory()->create([
        'given_name' => 'Global',
        'family_name' => 'Identity',
    ]);
    $resource = Resource::factory()->create();
    $creator = ResourceCreator::factory()->forPerson($person)->create([
        'resource_id' => $resource->id,
    ]);
    $creator->forceFill([
        'name_snapshot' => 'The Artist',
        'given_name_snapshot' => null,
        'family_name_snapshot' => null,
    ])->save();

    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $projection = ResourceListingProjection::query()->findOrFail($resource->id);
    $listedResource = app(ResourceQueryBuilder::class)->baseQuery()->findOrFail($resource->id);
    $payload = (new ResourceListItemResource($listedResource))->resolve(request());

    expect($projection->first_creator_sort)->toBe('The Artist')
        ->and($payload['first_author'])->toBe([
            'name' => 'The Artist',
            'givenName' => null,
            'familyName' => null,
        ]);
});

it('derives the dashboard draft flag from all workflow completeness rules', function (): void {
    $resource = Resource::factory()->create(['access_level' => null]);
    Title::factory()->create(['resource_id' => $resource->id]);
    ResourceCreator::factory()->create(['resource_id' => $resource->id]);
    Description::factory()->abstract()->create(['resource_id' => $resource->id]);
    $resource->rights()->attach(Right::factory()->create());

    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $projection = ResourceListingProjection::query()->findOrFail($resource->id);
    expect($projection->workflow_status)->toBe('draft')
        ->and($projection->is_dashboard_draft)->toBeTrue();

    $resource->update(['access_level' => AccessLevel::OPEN]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $projection->refresh();
    expect($projection->workflow_status)->toBe('curation')
        ->and($projection->is_dashboard_draft)->toBeFalse();

    $resource->update(['access_level' => AccessLevel::EMBARGOED]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $projection->refresh();
    expect($projection->workflow_status)->toBe('draft')
        ->and($projection->is_dashboard_draft)->toBeTrue();

    $available = DateType::query()->firstOrCreate(
        ['slug' => 'Available'],
        ['name' => 'Available', 'is_active' => true],
    );
    ResourceDate::query()->create([
        'resource_id' => $resource->id,
        'date_type_id' => $available->id,
        'start_date' => '2027-01-01',
    ]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $projection->refresh();
    expect($projection->workflow_status)->toBe('curation')
        ->and($projection->is_dashboard_draft)->toBeFalse();
});

it('keeps the dashboard draft flag aligned with published status precedence', function (): void {
    $resource = Resource::factory()->create(['access_level' => null]);
    LandingPage::factory()->published()->create(['resource_id' => $resource->id]);

    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $projection = ResourceListingProjection::query()->findOrFail($resource->id);
    expect($projection->workflow_status)->toBe('published')
        ->and($projection->is_dashboard_draft)->toBeFalse();
});

it('stores a bounded title sort key while retaining the complete display title', function (): void {
    $title = str_repeat('Long title segment ', 40);
    $resource = Resource::factory()->create();
    Title::factory()->create(['resource_id' => $resource->id, 'value' => $title]);

    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $projection = ResourceListingProjection::query()->findOrFail($resource->id);
    expect($projection->main_title)->toBe($title)
        ->and($projection->main_title_sort)->toBe(mb_substr($title, 0, 512))
        ->and(mb_strlen($projection->main_title_sort))->toBe(512);
});

it('projects incomplete resources without an assigned type or curator', function (): void {
    $resource = Resource::factory()->create([
        'resource_type_id' => null,
        'created_by_user_id' => null,
        'updated_by_user_id' => null,
    ]);

    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $projection = ResourceListingProjection::query()->findOrFail($resource->id);
    expect($projection->resource_type_slug)->toBeNull()
        ->and($projection->resource_type_sort)->toBe('')
        ->and($projection->curator_user_id)->toBeNull()
        ->and($projection->curator_name)->toBe('');
});

it('projects only linked SPDX catalog rights as SPDX licenses', function (): void {
    $resource = Resource::factory()->create(['doi' => '10.5880/projected-spdx-state']);
    ResourceRight::query()->create([
        'resource_id' => $resource->id,
        'rights_text' => 'Imported permission statement',
        'source' => 'datacite-import',
    ]);
    $customRight = Right::factory()->create([
        'identifier' => 'CUSTOM-PROJECTION-LICENSE',
        'scheme_uri' => null,
    ]);
    $resource->rights()->attach($customRight);

    app(ResourceListingProjectionRefreshService::class)->flushPending();
    expect(ResourceListingProjection::query()->findOrFail($resource->id)->has_spdx_license)->toBeFalse();

    $spdxRight = Right::factory()->create(['identifier' => 'MIT-PROJECTION']);
    $resource->rights()->attach($spdxRight);
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    expect(ResourceListingProjection::query()->findOrFail($resource->id)->has_spdx_license)->toBeTrue();

    $resource->rights()->detach($spdxRight);
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    expect(ResourceListingProjection::query()->findOrFail($resource->id)->has_spdx_license)->toBeFalse();
});

it('orders cursor queries by indexed projection keys and the projection resource id', function (string $sortKey, string $sortColumn): void {
    $query = app(ResourceQueryBuilder::class)->baseQuery();
    app(ResourceQueryBuilder::class)->applySorting($query, $sortKey, 'asc');

    expect($query->getQuery()->orders)->toBe(
        $sortColumn === 'listing_resource_id'
            ? [['column' => 'listing_resource_id', 'direction' => 'asc']]
            : [
                ['column' => $sortColumn, 'direction' => 'asc'],
                ['column' => 'listing_resource_id', 'direction' => 'asc'],
            ],
    );
})->with([
    'id' => ['id', 'listing_resource_id'],
    'DOI' => ['doi', 'listing_sort_doi'],
    'title' => ['title', 'listing_main_title_sort'],
    'resource type' => ['resourcetypegeneral', 'listing_resource_type_sort'],
    'first creator' => ['first_author', 'listing_first_creator_sort'],
    'year' => ['year', 'listing_sort_year'],
    'curator' => ['curator', 'listing_curator_name'],
    'status rank' => ['publicstatus', 'listing_workflow_status_rank'],
    'created date' => ['created_at', 'listing_created_sort'],
    'updated date' => ['updated_at', 'listing_updated_sort'],
]);

it('serves projected display fields without loading source-only relations', function (): void {
    $curator = User::factory()->create(['name' => 'Fast List Curator']);
    $resourceType = ResourceType::factory()->create(['name' => 'Dataset', 'slug' => 'dataset']);
    $resource = Resource::factory()->create([
        'resource_type_id' => $resourceType->id,
        'created_by_user_id' => $curator->id,
        'updated_by_user_id' => null,
    ]);
    Title::factory()->create(['resource_id' => $resource->id, 'value' => 'Projected row title']);
    $createdType = DateType::query()->create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    $updatedType = DateType::query()->create(['name' => 'Updated', 'slug' => 'Updated', 'is_active' => true]);
    ResourceDate::query()->create([
        'resource_id' => $resource->id,
        'date_type_id' => $createdType->id,
        'date_value' => '2020-01-02',
    ]);
    ResourceDate::query()->create([
        'resource_id' => $resource->id,
        'date_type_id' => $updatedType->id,
        'date_value' => '2025-03-04',
    ]);

    app(ResourceListingProjectionRefreshService::class)->flushPending();
    $listedResource = app(ResourceQueryBuilder::class)->baseQuery()->findOrFail($resource->id);
    $payload = (new ResourceListItemResource($listedResource))->resolve(request());

    expect($listedResource->relationLoaded('dates'))->toBeFalse()
        ->and($listedResource->relationLoaded('descriptions'))->toBeFalse()
        ->and($listedResource->relationLoaded('resourceType'))->toBeFalse()
        ->and($listedResource->relationLoaded('createdBy'))->toBeFalse()
        ->and($listedResource->relationLoaded('updatedBy'))->toBeFalse()
        ->and($payload['created_at'])->toBe($resource->fresh()->created_at->toIso8601String())
        ->and($payload['updated_at'])->toBe($resource->fresh()->updated_at->toIso8601String())
        ->and($payload['curator'])->toBe('Fast List Curator')
        ->and($payload['publicstatus'])->toBe($resource->fresh()->publicStatus())
        ->and($payload['resource_type'])->toBe(['name' => 'Dataset', 'slug' => 'dataset'])
        ->and($payload['title'])->toBe('Projected row title');
});

it('keeps the projection consistent across rollbacks, removals, and dependency changes', function (): void {
    $curator = User::factory()->create(['name' => 'Original Curator']);
    $resourceType = ResourceType::factory()->create(['name' => 'Original Type', 'slug' => 'original-type']);
    $person = Person::factory()->create(['family_name' => 'Original Creator']);
    $right = Right::factory()->create();
    $resource = Resource::factory()->create([
        'access_level' => AccessLevel::OPEN,
        'resource_type_id' => $resourceType->id,
        'created_by_user_id' => $curator->id,
    ]);
    $title = Title::factory()->create(['resource_id' => $resource->id, 'value' => 'Original title']);
    ResourceCreator::factory()->forPerson($person)->create(['resource_id' => $resource->id]);
    Description::factory()->abstract()->create(['resource_id' => $resource->id]);
    $resource->rights()->attach($right);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    DB::beginTransaction();
    $title->update(['value' => 'Rolled-back title']);
    DB::rollBack();
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    expect(ResourceListingProjection::query()->findOrFail($resource->id)->main_title)->toBe('Original title');

    $curator->update(['name' => 'Updated Curator']);
    $resourceType->update(['name' => 'Updated Type']);
    $person->update(['family_name' => 'Updated Creator']);
    (new RefreshResourceListingProjectionsForDependencyJob(
        User::class,
        $curator->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    ))->handle(
        app(ResourceListingProjectionRefreshService::class),
        app(ResourceCacheService::class),
        app(ListingCountService::class),
        app(PortalCacheInvalidationService::class),
    );
    (new RefreshResourceListingProjectionsForDependencyJob(
        ResourceType::class,
        $resourceType->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    ))->handle(
        app(ResourceListingProjectionRefreshService::class),
        app(ResourceCacheService::class),
        app(ListingCountService::class),
        app(PortalCacheInvalidationService::class),
    );
    (new RefreshResourceListingProjectionsForDependencyJob(
        Person::class,
        $person->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    ))->handle(
        app(ResourceListingProjectionRefreshService::class),
        app(ResourceCacheService::class),
        app(ListingCountService::class),
        app(PortalCacheInvalidationService::class),
    );

    $projection = ResourceListingProjection::query()->findOrFail($resource->id);
    expect($projection->curator_name)->toBe('Updated Curator')
        ->and($projection->resource_type_sort)->toBe('Updated Type')
        ->and($projection->first_creator_sort)->toBe('Updated Creator')
        ->and($projection->workflow_status)->toBe('curation');

    $right->delete();
    (new RefreshResourceListingProjectionsForDependencyJob(
        Right::class,
        $right->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_DELETED,
        affectedResourceIds: [$resource->id],
    ))->handle(
        app(ResourceListingProjectionRefreshService::class),
        app(ResourceCacheService::class),
        app(ListingCountService::class),
        app(PortalCacheInvalidationService::class),
    );
    expect(ResourceListingProjection::query()->findOrFail($resource->id)->workflow_status)->toBe('draft');

    $resource->delete();
    expect(ResourceListingProjection::query()->find($resource->id))->toBeNull();
});

it('rebuilds missing projection rows in bounded batches', function (): void {
    $resources = Resource::factory()->count(3)->create();
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    ResourceListingProjection::query()->delete();

    app(ResourceListingProjectorService::class)->rebuildAll();

    expect(ResourceListingProjection::query()->count())->toBe(3)
        ->and(ResourceListingProjection::query()->pluck('resource_id')->sort()->values()->all())
        ->toBe($resources->modelKeys());
});

it('paginates forward with opaque cursors without duplicates', function (): void {
    $resources = Resource::factory()->count(5)->create()->sortBy('id')->values();

    $first = $this->getJson('/resources/load-more?per_page=2&sort_key=id&sort_direction=asc')
        ->assertOk()
        ->assertJsonPath('pagination.has_more', true)
        ->assertJsonMissingPath('pagination.total');

    $firstIds = collect($first->json('resources'))->pluck('id')->all();
    $cursor = $first->json('pagination.next_cursor');
    expect($cursor)->toBeString()->not->toBeEmpty();

    $second = $this->getJson('/resources/load-more?per_page=2&sort_key=id&sort_direction=asc&cursor='.urlencode($cursor))
        ->assertOk();
    $secondIds = collect($second->json('resources'))->pluck('id')->all();

    expect($firstIds)->toBe($resources->take(2)->pluck('id')->all())
        ->and($secondIds)->toBe($resources->slice(2, 2)->pluck('id')->all())
        ->and(array_intersect($firstIds, $secondIds))->toBeEmpty();
});

it('paginates in descending order with the same deterministic tie breaker', function (): void {
    $resources = Resource::factory()->count(5)->create()->sortByDesc('id')->values();

    $first = $this->getJson('/resources/load-more?per_page=3&sort_key=id&sort_direction=desc')->assertOk();
    $cursor = (string) $first->json('pagination.next_cursor');
    $second = $this->getJson('/resources/load-more?per_page=3&sort_key=id&sort_direction=desc&cursor='.urlencode($cursor))->assertOk();

    $ids = collect($first->json('resources'))->concat($second->json('resources'))->pluck('id')->all();
    expect($ids)->toBe($resources->pluck('id')->all())
        ->and(array_unique($ids))->toHaveCount(5);
});

it('keeps the without SPDX license filter stable across cursor pages and counts', function (): void {
    $matchingResources = collect(range(1, 3))->map(
        fn (int $number): Resource => Resource::factory()->create([
            'doi' => "10.5880/cursor-without-spdx.{$number}",
        ]),
    );
    $excluded = Resource::factory()->create(['doi' => '10.5880/cursor-with-spdx']);
    $excluded->rights()->attach(Right::factory()->create(['identifier' => 'CC0-CURSOR']));
    Resource::factory()->create(['doi' => null]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $first = $this->getJson('/resources/load-more?without_spdx_license=1&per_page=2&sort_key=id&sort_direction=asc')
        ->assertOk();
    $cursor = (string) $first->json('pagination.next_cursor');
    $second = $this->getJson(
        '/resources/load-more?without_spdx_license=1&per_page=2&sort_key=id&sort_direction=asc&cursor='.urlencode($cursor),
    )->assertOk();

    $ids = collect($first->json('resources'))
        ->concat($second->json('resources'))
        ->pluck('id')
        ->all();

    expect($ids)->toBe($matchingResources->pluck('id')->all())
        ->and($ids)->not->toContain($excluded->id);

    $this->getJson('/resources/count?without_spdx_license=1')
        ->assertOk()
        ->assertJsonPath('total', 3);

    $this->getJson(
        '/resources/load-more?per_page=2&sort_key=id&sort_direction=asc&cursor='.urlencode($cursor),
    )
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['cursor']);
});

it('uses resource id as tie breaker and supports missing source sort values', function (): void {
    $sameTimestamp = now()->startOfSecond();
    $resources = collect([
        Resource::factory()->create(['publication_year' => null, 'updated_at' => $sameTimestamp]),
        Resource::factory()->create(['publication_year' => null, 'updated_at' => $sameTimestamp]),
        Resource::factory()->create(['publication_year' => 2024, 'updated_at' => $sameTimestamp]),
    ])->sortBy('id')->values();

    $first = $this->getJson('/resources/load-more?per_page=2&sort_key=year&sort_direction=asc')->assertOk();
    $cursor = (string) $first->json('pagination.next_cursor');
    $second = $this->getJson('/resources/load-more?per_page=2&sort_key=year&sort_direction=asc&cursor='.urlencode($cursor))->assertOk();

    $ids = collect($first->json('resources'))
        ->concat($second->json('resources'))
        ->pluck('id')
        ->all();

    expect($ids)->toBe($resources->pluck('id')->all())
        ->and(array_unique($ids))->toHaveCount(3);
});

it('rejects manipulated cursors and cursors from another sort context', function (): void {
    Resource::factory()->count(3)->create();

    $this->getJson('/resources/load-more?per_page=2&sort_key=id&sort_direction=asc&cursor=manipulated')
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['cursor'])
        ->assertJsonPath('errors.cursor.0', 'The cursor is invalid.');

    $first = $this->getJson('/resources/load-more?per_page=2&sort_key=id&sort_direction=asc')->assertOk();
    $cursor = (string) $first->json('pagination.next_cursor');

    $this->getJson('/resources/load-more?per_page=2&sort_key=id&sort_direction=desc&cursor='.urlencode($cursor))
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['cursor']);

    $this->getJson('/resources/load-more?per_page=3&sort_key=id&sort_direction=asc&cursor='.urlencode($cursor))
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['cursor']);

    $this->getJson('/resources/load-more?per_page=2&sort_key=id&sort_direction=asc&search=different&cursor='.urlencode($cursor))
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['cursor']);
});

it('resolves exact totals only through the independent count endpoint', function (): void {
    Resource::factory()->count(4)->create();

    $this->get('/resources?per_page=2')
        ->assertOk()
        ->assertInertia(fn ($page) => $page
            ->where('pagination.total', null)
            ->where('pagination.count_status', 'pending')
            ->where('pagination.has_more', true)
            ->where('pagination.filter_fingerprint', fn ($value): bool => is_string($value) && strlen($value) === 64)
        );

    $this->getJson('/resources/count?per_page=2')
        ->assertOk()
        ->assertJsonPath('total', 4)
        ->assertJsonPath('count_status', 'ready')
        ->assertJsonPath('filter_fingerprint', fn ($value): bool => is_string($value) && strlen($value) === 64);
});

it('keeps count fingerprints independent from sort and page size but binds them to filters', function (): void {
    Resource::factory()->count(2)->create();

    $first = $this->getJson('/resources/count?per_page=1&sort_key=title&sort_direction=asc')->assertOk();
    $sameFilters = $this->getJson('/resources/count?per_page=100&sort_key=updated_at&sort_direction=desc')->assertOk();
    $differentFilters = $this->getJson('/resources/count?search=unlikely-search-term')->assertOk();
    $withoutSpdxLicense = $this->getJson('/resources/count?without_spdx_license=1')->assertOk();

    expect($first->json('filter_fingerprint'))->toBe($sameFilters->json('filter_fingerprint'))
        ->and($differentFilters->json('filter_fingerprint'))->not->toBe($first->json('filter_fingerprint'))
        ->and($withoutSpdxLicense->json('filter_fingerprint'))->not->toBe($first->json('filter_fingerprint'));
});

it('returns a recoverable failed count response when the count lock times out', function (): void {
    Resource::factory()->create();
    $lock = Mockery::mock();
    $originalCacheManager = Cache::getFacadeRoot();
    $cacheManager = Mockery::mock(CacheManager::class, [app()])->makePartial();

    $lock->shouldReceive('block')->once()->andThrow(new LockTimeoutException);
    $cacheManager->shouldReceive('lock')->once()->andReturn($lock);
    Cache::swap($cacheManager);

    try {
        $this->getJson('/resources/count?search=lock-timeout-case')
            ->assertStatus(503)
            ->assertJsonPath('total', null)
            ->assertJsonPath('count_status', 'failed')
            ->assertJsonPath('filter_fingerprint', fn ($value): bool => is_string($value) && strlen($value) === 64);
    } finally {
        Cache::swap($originalCacheManager);
    }
});

it('does not execute an exact projection count in the initial list request', function (): void {
    Resource::factory()->count(3)->create();
    $queries = [];
    DB::listen(function ($query) use (&$queries): void {
        $queries[] = mb_strtolower($query->sql);
    });

    $this->get('/resources')->assertOk();

    expect(array_filter(
        $queries,
        static fn (string $sql): bool => str_contains($sql, 'resource_listing_projections')
            && preg_match('/\bcount\s*\(/', $sql) === 1,
    ))->toBeEmpty();
});

it('caches filter options and invalidates them when projected resources change', function (): void {
    $firstType = ResourceType::factory()->create(['name' => 'First Type', 'slug' => 'first-type']);
    Resource::factory()->create(['resource_type_id' => $firstType->id]);

    $first = $this->getJson('/resources/filter-options')->assertOk();
    expect(collect($first->json('resource_types'))->pluck('slug'))->toContain('first-type');

    // Warm the cache before adding a resource with a previously unused type.
    $this->getJson('/resources/filter-options')->assertOk();
    $secondType = ResourceType::factory()->create(['name' => 'Second Type', 'slug' => 'second-type']);
    Resource::factory()->create(['resource_type_id' => $secondType->id]);

    $updated = $this->getJson('/resources/filter-options')->assertOk();
    expect(collect($updated->json('resource_types'))->pluck('slug'))
        ->toContain('first-type', 'second-type');
});

it('accepts the initial Inertia page cursor only with its original listing context', function (): void {
    Resource::factory()->count(51)->create();

    $page = $this->get('/resources')->assertOk()->viewData('page');
    $props = $page['props'];
    expect($props['sort'])->toBe(['key' => 'updated_at', 'direction' => 'desc'])
        ->and($props['pagination']['per_page'])->toBe(50)
        ->and($props['pagination']['has_more'])->toBeTrue()
        ->and($props['resources'])->toHaveCount(50);

    $cursor = $props['pagination']['next_cursor'];
    expect($cursor)->toBeString()->not->toBeEmpty();

    $this->getJson('/resources/load-more?'.http_build_query([
        'per_page' => 50, 'sort_key' => 'id', 'sort_direction' => 'desc', 'cursor' => $cursor,
    ]))->assertUnprocessable()
        ->assertJsonPath('errors.cursor.0', 'The cursor does not match the active filters and sorting.');

    $this->getJson('/resources/load-more?'.http_build_query([
        'per_page' => 50, 'sort_key' => 'updated_at', 'sort_direction' => 'desc', 'cursor' => $cursor,
    ]))->assertOk()->assertJsonCount(1, 'resources')->assertJsonPath('pagination.has_more', false);
});

<?php

declare(strict_types=1);

use App\Enums\AccessLevel;
use App\Enums\CacheKey;
use App\Enums\PortalScope;
use App\Jobs\RefreshResourceListingProjectionsForDependencyJob;
use App\Models\Community;
use App\Models\Description;
use App\Models\LandingPage;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\ResourceListingProjection;
use App\Models\ResourceRight;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\Title;
use App\Models\User;
use App\Observers\ResourceListingProjectionDependencyObserver;
use App\Services\ListingCountService;
use App\Services\PortalCacheInvalidationService;
use App\Services\PortalCacheVersionService;
use App\Services\ResourceCacheService;
use App\Services\Resources\ResourceFilterOptionsCacheInvalidationService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use App\Services\Spdx\SpdxLicenseLookup;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;

uses(RefreshDatabase::class);

function runResourceListingProjectionDependencyJob(RefreshResourceListingProjectionsForDependencyJob $job): void
{
    $job->handle(
        app(ResourceListingProjectionRefreshService::class),
        app(ResourceCacheService::class),
        app(ListingCountService::class),
        app(PortalCacheInvalidationService::class),
    );
}

it('invalidates DOI portal caches only after refreshing a contributor-only person projection', function (): void {
    $resource = Resource::factory()->create();
    LandingPage::factory()->published()->create(['resource_id' => $resource->id]);
    $person = Person::factory()->create(['given_name' => 'Before', 'family_name' => 'Contributor']);
    ResourceContributor::factory()->forPerson($person)->create(['resource_id' => $resource->id]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    Cache::flush();
    Queue::fake();
    app()->forgetInstance(PortalCacheInvalidationService::class);
    $versions = app(PortalCacheVersionService::class);
    foreach ([
        CacheKey::PORTAL_PAGE_PAYLOAD,
        CacheKey::PORTAL_LISTING_COUNT,
        CacheKey::PORTAL_IGSN_FACETS,
        CacheKey::PORTAL_MAP_PAYLOAD,
        CacheKey::PORTAL_MAP_EXTENT,
    ] as $cacheKey) {
        $versions->current($cacheKey, PortalScope::DOI);
    }

    $person->wasRecentlyCreated = false;
    $person->update(['given_name' => 'After']);

    Queue::assertPushed(
        RefreshResourceListingProjectionsForDependencyJob::class,
        fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->dependencyType === Person::class
            && $job->dependencyId === $person->id
            && $job->event === RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    );
    foreach ([
        CacheKey::PORTAL_PAGE_PAYLOAD,
        CacheKey::PORTAL_LISTING_COUNT,
        CacheKey::PORTAL_IGSN_FACETS,
        CacheKey::PORTAL_MAP_PAYLOAD,
        CacheKey::PORTAL_MAP_EXTENT,
    ] as $cacheKey) {
        expect($versions->current($cacheKey, PortalScope::DOI))->toBe(1);
    }

    /** @var RefreshResourceListingProjectionsForDependencyJob $job */
    $job = Queue::pushed(RefreshResourceListingProjectionsForDependencyJob::class)
        ->first(fn (RefreshResourceListingProjectionsForDependencyJob $queuedJob): bool => $queuedJob->dependencyType === Person::class);
    runResourceListingProjectionDependencyJob($job);
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    app(PortalCacheInvalidationService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($resource->id)->party_name_search_text)
        ->toContain('after contributor')
        ->not->toContain('before contributor');
    foreach ([
        CacheKey::PORTAL_PAGE_PAYLOAD,
        CacheKey::PORTAL_LISTING_COUNT,
        CacheKey::PORTAL_IGSN_FACETS,
        CacheKey::PORTAL_MAP_PAYLOAD,
        CacheKey::PORTAL_MAP_EXTENT,
    ] as $cacheKey) {
        expect($versions->current($cacheKey, PortalScope::DOI))->toBe(2);
    }
});

it('refreshes IGSN party-name terms before invalidating public search caches', function (): void {
    $type = ResourceType::factory()->create(['name' => 'Physical Object', 'slug' => 'physical-object']);
    $resource = Resource::factory()->create(['resource_type_id' => $type->id]);
    LandingPage::factory()->published()->create(['resource_id' => $resource->id]);
    $person = Person::factory()->create(['given_name' => 'Before', 'family_name' => 'Researcher']);
    ResourceContributor::factory()->forPerson($person)->create(['resource_id' => $resource->id]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    Cache::flush();
    Queue::fake();
    app()->forgetInstance(PortalCacheInvalidationService::class);
    $versions = app(PortalCacheVersionService::class);
    $keys = [
        CacheKey::PORTAL_PAGE_PAYLOAD,
        CacheKey::PORTAL_LISTING_COUNT,
        CacheKey::PORTAL_IGSN_FACETS,
        CacheKey::PORTAL_MAP_PAYLOAD,
        CacheKey::PORTAL_MAP_EXTENT,
    ];
    foreach ($keys as $key) {
        $versions->current($key, PortalScope::IGSN);
    }

    $person->wasRecentlyCreated = false;
    $person->update(['given_name' => 'After']);
    $job = Queue::pushed(RefreshResourceListingProjectionsForDependencyJob::class)
        ->first(fn (RefreshResourceListingProjectionsForDependencyJob $queuedJob): bool => $queuedJob->dependencyType === Person::class);

    expect($job)->not->toBeNull();
    runResourceListingProjectionDependencyJob($job);
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    app(PortalCacheInvalidationService::class)->flushPending();

    $terms = DB::table('resource_party_name_terms')->where('resource_id', $resource->id)->pluck('term')->implode(' ');
    expect($terms)->toContain('after researcher')->not->toContain('before researcher');
    foreach ($keys as $key) {
        expect($versions->current($key, PortalScope::IGSN))->toBe(2);
    }
});

it('invalidates DOI portal caches only after removing a deleted contributor from the projection', function (): void {
    $resource = Resource::factory()->create();
    LandingPage::factory()->published()->create(['resource_id' => $resource->id]);
    $person = Person::factory()->create(['given_name' => 'Deleted', 'family_name' => 'Contributor']);
    ResourceContributor::factory()->forPerson($person)->create(['resource_id' => $resource->id]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    Cache::flush();
    Queue::fake();
    app()->forgetInstance(PortalCacheInvalidationService::class);
    $versions = app(PortalCacheVersionService::class);
    $cacheKeys = [
        CacheKey::PORTAL_PAGE_PAYLOAD,
        CacheKey::PORTAL_LISTING_COUNT,
        CacheKey::PORTAL_IGSN_FACETS,
        CacheKey::PORTAL_MAP_PAYLOAD,
        CacheKey::PORTAL_MAP_EXTENT,
    ];
    foreach ($cacheKeys as $cacheKey) {
        expect($versions->current($cacheKey, PortalScope::DOI))->toBe(1);
    }

    $person->delete();

    Queue::assertPushed(
        RefreshResourceListingProjectionsForDependencyJob::class,
        fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->dependencyType === Person::class
            && $job->dependencyId === $person->id
            && $job->event === RefreshResourceListingProjectionsForDependencyJob::EVENT_DELETED,
    );
    foreach ($cacheKeys as $cacheKey) {
        expect($versions->current($cacheKey, PortalScope::DOI))->toBe(1);
    }

    /** @var RefreshResourceListingProjectionsForDependencyJob $job */
    $job = Queue::pushed(RefreshResourceListingProjectionsForDependencyJob::class)
        ->first(fn (RefreshResourceListingProjectionsForDependencyJob $queuedJob): bool => $queuedJob->event === RefreshResourceListingProjectionsForDependencyJob::EVENT_DELETED);
    runResourceListingProjectionDependencyJob($job);
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    app(PortalCacheInvalidationService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($resource->id)->party_name_search_text)
        ->not->toContain('deleted contributor');
    foreach ($cacheKeys as $cacheKey) {
        expect($versions->current($cacheKey, PortalScope::DOI))->toBe(2);
    }
});

it('invalidates only the filter-options cache when a community name changes', function (): void {
    Queue::fake();
    $cacheInvalidationService = Mockery::mock(ResourceFilterOptionsCacheInvalidationService::class);
    $cacheInvalidationService->shouldReceive('scheduleAfterCommit')->once();
    $observer = new ResourceListingProjectionDependencyObserver($cacheInvalidationService);
    $community = Community::factory()->create(['name' => 'Original Community']);

    $community->updateQuietly(['name' => 'Renamed Community']);
    $observer->updated($community);

    $community->syncChanges();
    $observer->updated($community);

    Queue::assertNotPushed(RefreshResourceListingProjectionsForDependencyJob::class);
});

it('queues only projection-relevant lookup saves after commit without loading dependent resource ids', function (): void {
    $curator = User::factory()->create(['name' => 'Original Curator']);
    $resourceType = ResourceType::factory()->create(['name' => 'Original Type', 'slug' => 'original-type']);
    $right = Right::factory()->create(['name' => 'Original Right']);
    Resource::factory()->create([
        'created_by_user_id' => $curator->id,
        'resource_type_id' => $resourceType->id,
    ])->rights()->attach($right);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    Queue::fake();
    $queries = [];
    DB::listen(function ($query) use (&$queries): void {
        $queries[] = mb_strtolower($query->sql);
    });

    $curator->update(['name' => 'Updated Curator']);
    $resourceType->update(['name' => 'Updated Type']);
    $right->update(['name' => 'Updated Right']);

    Queue::assertPushed(RefreshResourceListingProjectionsForDependencyJob::class, 2);
    Queue::assertPushed(
        RefreshResourceListingProjectionsForDependencyJob::class,
        fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->dependencyType === User::class
            && $job->dependencyId === $curator->id
            && $job->event === RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED
            && $job->afterCommit === true,
    );
    Queue::assertPushed(
        RefreshResourceListingProjectionsForDependencyJob::class,
        fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->dependencyType === ResourceType::class
            && $job->dependencyId === $resourceType->id
            && $job->event === RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED
            && $job->afterCommit === true,
    );
    Queue::assertNotPushed(
        RefreshResourceListingProjectionsForDependencyJob::class,
        fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->dependencyType === Right::class,
    );

    expect(collect($queries)->filter(
        static fn (string $sql): bool => str_starts_with($sql, 'select')
            && (str_contains($sql, ' from "resources"') || str_contains($sql, ' from "resource_rights"')),
    ))->toBeEmpty();
});

it('queues and refreshes affected projections when a right changes SPDX scheme', function (): void {
    $right = Right::factory()->create([
        'identifier' => 'CUSTOM-SCHEME-CHANGE',
        'scheme_uri' => null,
    ]);
    $resource = Resource::factory()->create(['doi' => '10.5880/spdx-scheme-change']);
    $resource->rights()->attach($right);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($resource->id)->has_spdx_license)->toBeFalse();

    Queue::fake();
    $right->update(['scheme_uri' => SpdxLicenseLookup::SCHEME_URI]);

    Queue::assertPushed(
        RefreshResourceListingProjectionsForDependencyJob::class,
        fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->dependencyType === Right::class
            && $job->dependencyId === $right->id
            && $job->event === RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED
            && $job->afterCommit === true,
    );

    /** @var RefreshResourceListingProjectionsForDependencyJob $job */
    $job = Queue::pushed(RefreshResourceListingProjectionsForDependencyJob::class)
        ->first(fn (RefreshResourceListingProjectionsForDependencyJob $queuedJob): bool => $queuedJob->dependencyType === Right::class);
    runResourceListingProjectionDependencyJob($job);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($resource->id)->has_spdx_license)->toBeTrue();
});

it('updates curator and resource type projection values with targeted set-based writes', function (): void {
    $curator = User::factory()->create(['name' => 'Original Curator']);
    $resourceType = ResourceType::factory()->create(['name' => 'Original Type', 'slug' => 'original-type']);
    $resource = Resource::factory()->create([
        'created_by_user_id' => $curator->id,
        'resource_type_id' => $resourceType->id,
    ]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $curator->updateQuietly(['name' => 'Updated Curator']);
    $resourceType->updateQuietly(['name' => 'Physical Object', 'slug' => 'physical-object']);

    runResourceListingProjectionDependencyJob(new RefreshResourceListingProjectionsForDependencyJob(
        User::class,
        $curator->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    ));
    runResourceListingProjectionDependencyJob(new RefreshResourceListingProjectionsForDependencyJob(
        ResourceType::class,
        $resourceType->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    ));

    $projection = ResourceListingProjection::query()->findOrFail($resource->id);
    expect($projection->curator_name)->toBe('Updated Curator')
        ->and($projection->resource_type_sort)->toBe('Physical Object')
        ->and($projection->resource_type_slug)->toBe('physical-object')
        ->and($projection->is_igsn)->toBeTrue();
});

it('refreshes only resources that referenced a deleted catalog right', function (): void {
    $right = Right::factory()->create();
    $affected = Resource::factory()->create(['access_level' => AccessLevel::OPEN]);
    Title::factory()->create(['resource_id' => $affected->id]);
    ResourceCreator::factory()->create(['resource_id' => $affected->id]);
    Description::factory()->abstract()->create(['resource_id' => $affected->id]);
    $affected->rights()->attach($right);

    $unrelated = Resource::factory()->create();
    ResourceRight::query()->create([
        'resource_id' => $unrelated->id,
        'rights_id' => null,
        'rights_text' => 'Unresolved imported right',
    ]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    expect(ResourceListingProjection::query()->findOrFail($affected->id)->workflow_status)->toBe('curation');

    ResourceListingProjection::query()->whereKey($unrelated->id)->update([
        'main_title' => 'Unrelated projection sentinel',
    ]);

    Queue::fake();
    $right->delete();

    Queue::assertPushed(
        RefreshResourceListingProjectionsForDependencyJob::class,
        1,
    );
    Queue::assertPushed(
        RefreshResourceListingProjectionsForDependencyJob::class,
        fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->dependencyType === Right::class
            && $job->dependencyId === $right->id
            && $job->event === RefreshResourceListingProjectionsForDependencyJob::EVENT_DELETED
            && $job->affectedResourceIds === [$affected->id]
            && $job->afterCommit === true,
    );

    /** @var RefreshResourceListingProjectionsForDependencyJob $job */
    $job = Queue::pushed(RefreshResourceListingProjectionsForDependencyJob::class)->first();
    runResourceListingProjectionDependencyJob($job);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($affected->id)->workflow_status)->toBe('draft')
        ->and(ResourceListingProjection::query()->findOrFail($unrelated->id)->main_title)
        ->toBe('Unrelated projection sentinel');
});

it('chunks resources affected by a deleted catalog right into bounded jobs', function (): void {
    $right = Right::factory()->create();
    $now = now();

    collect(range(1, RefreshResourceListingProjectionsForDependencyJob::BATCH_SIZE + 1))
        ->chunk(100)
        ->each(fn ($chunk) => DB::table('resources')->insert($chunk->map(fn (): array => [
            'created_at' => $now,
            'updated_at' => $now,
        ])->all()));

    $resourceIds = Resource::query()->orderBy('id')->pluck('id');
    $resourceIds->chunk(100)->each(fn ($chunk) => DB::table('resource_rights')->insert(
        $chunk->map(fn (int $resourceId): array => [
            'resource_id' => $resourceId,
            'rights_id' => $right->id,
            'created_at' => $now,
            'updated_at' => $now,
        ])->all(),
    ));

    Queue::fake();
    $right->delete();

    $jobs = Queue::pushed(RefreshResourceListingProjectionsForDependencyJob::class)
        ->filter(fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->dependencyType === Right::class)
        ->values();

    expect($jobs)->toHaveCount(2)
        ->and($jobs->map(fn (RefreshResourceListingProjectionsForDependencyJob $job): int => count($job->affectedResourceIds ?? []))->all())
        ->toBe([RefreshResourceListingProjectionsForDependencyJob::BATCH_SIZE, 1])
        ->and($jobs->flatMap(fn (RefreshResourceListingProjectionsForDependencyJob $job): array => $job->affectedResourceIds ?? [])->all())
        ->toBe($resourceIds->all());
});

it('refreshes at most 500 mixed creator and contributor dependencies without duplicate ids', function (): void {
    $person = Person::factory()->create(['family_name' => 'Chunked Party']);
    $now = now();

    collect(range(1, RefreshResourceListingProjectionsForDependencyJob::BATCH_SIZE + 1))
        ->chunk(100)
        ->each(fn ($chunk) => DB::table('resources')->insert($chunk->map(fn (): array => [
            'created_at' => $now,
            'updated_at' => $now,
        ])->all()));

    $resourceIds = Resource::query()->orderBy('id')->pluck('id');
    $resourceIds->take(251)->chunk(100)->each(fn ($chunk) => DB::table('resource_creators')->insert(
        $chunk->map(fn (int $resourceId): array => [
            'resource_id' => $resourceId,
            'creatorable_type' => Person::class,
            'creatorable_id' => $person->id,
            'position' => 0,
            'is_contact' => false,
            'created_at' => $now,
            'updated_at' => $now,
        ])->all(),
    ));
    $resourceIds->slice(250)->chunk(100)->each(fn ($chunk) => DB::table('resource_contributors')->insert(
        $chunk->map(fn (int $resourceId): array => [
            'resource_id' => $resourceId,
            'contributorable_type' => Person::class,
            'contributorable_id' => $person->id,
            'position' => 0,
            'created_at' => $now,
            'updated_at' => $now,
        ])->all(),
    ));

    Queue::fake();
    runResourceListingProjectionDependencyJob(new RefreshResourceListingProjectionsForDependencyJob(
        Person::class,
        $person->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    ));

    $firstBatchLastId = (int) $resourceIds->get(RefreshResourceListingProjectionsForDependencyJob::BATCH_SIZE - 1);
    expect(ResourceListingProjection::query()->count())
        ->toBe(RefreshResourceListingProjectionsForDependencyJob::BATCH_SIZE);
    Queue::assertPushed(
        RefreshResourceListingProjectionsForDependencyJob::class,
        fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->afterResourceId === $firstBatchLastId
            && $job->afterCommit === true,
    );

    /** @var RefreshResourceListingProjectionsForDependencyJob $nextJob */
    $nextJob = Queue::pushed(RefreshResourceListingProjectionsForDependencyJob::class)
        ->first(fn (RefreshResourceListingProjectionsForDependencyJob $job): bool => $job->afterResourceId === $firstBatchLastId);
    runResourceListingProjectionDependencyJob($nextJob);

    expect(ResourceListingProjection::query()->count())
        ->toBe(RefreshResourceListingProjectionsForDependencyJob::BATCH_SIZE + 1);
});

it('restores a queued datacenter dependency as a community before running or dispatching a continuation', function (): void {
    $community = Community::factory()->create();
    $resource = Resource::factory()->create(['community_id' => $community->id]);
    $scheduler = app(ResourceListingProjectionRefreshService::class);
    $scheduler->flushPending();
    $current = new RefreshResourceListingProjectionsForDependencyJob(Community::class, $community->id, 'updated');
    $values = $current->__serialize();
    $values['dependencyType'] = 'App\\Models\\Datacenter';
    $job = (new ReflectionClass($current))->newInstanceWithoutConstructor();
    $job->__unserialize($values);
    expect($job->dependencyType)->toBe(Community::class);
    Resource::whereKey($resource->id)->update(['community_id' => null]);
    expect(ResourceListingProjection::findOrFail($resource->id)->community_id)->toBe($community->id);
    runResourceListingProjectionDependencyJob($job);
    $scheduler->flushPending();
    expect(ResourceListingProjection::findOrFail($resource->id)->community_id)->toBeNull();
});

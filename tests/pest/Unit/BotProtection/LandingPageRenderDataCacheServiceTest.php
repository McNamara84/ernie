<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use App\Models\Community;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\Resources\IgsnListingHierarchyQueryService;
use Illuminate\Cache\Events\ForgettingKey;
use Illuminate\Cache\Events\RetrievingKey;
use Illuminate\Cache\Events\RetrievingManyKeys;
use Illuminate\Cache\Events\WritingKey;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Storage;

covers(LandingPageRenderDataCacheService::class);

beforeEach(function (): void {
    Cache::flush();

    config([
        'bot_protection.enabled' => true,
        'bot_protection.landing_cache_ttl' => 600,
    ]);
});

function botProtectionRenderCacheLandingPage(bool $published = true): LandingPage
{
    $resource = Resource::factory()->create();

    return LandingPage::factory()->create([
        'resource_id' => $resource->id,
        'is_published' => $published,
        'published_at' => $published ? now() : null,
    ]);
}

it('caches published landing page render data', function (): void {
    $service = new LandingPageRenderDataCacheService;
    $landingPage = botProtectionRenderCacheLandingPage();
    $calls = 0;
    $resolver = function () use (&$calls): array {
        $calls++;

        return ['template' => 'default_gfz', 'props' => ['calls' => $calls]];
    };

    $first = $service->remember($landingPage, $resolver);
    $second = $service->remember($landingPage, $resolver);

    expect($first)->toBe(['template' => 'default_gfz', 'props' => ['calls' => 1]])
        ->and($second)->toBe($first)
        ->and($calls)->toBe(1);
});

it('ignores legacy render entries and leaves them untouched', function (string $legacyPrefix): void {
    $service = new LandingPageRenderDataCacheService;
    $landingPage = botProtectionRenderCacheLandingPage();
    $legacyCacheKey = "{$legacyPrefix}:{$landingPage->id}";
    $versionedCacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);
    $legacyPayload = ['template' => 'default_gfz', 'props' => ['legacy' => true]];
    $calls = 0;
    $resolver = function () use (&$calls): array {
        $calls++;

        return ['template' => 'default_gfz', 'props' => ['calls' => $calls]];
    };
    $cache = Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags());

    $cache->put($legacyCacheKey, $legacyPayload, 600);

    $first = $service->remember($landingPage, $resolver);
    $second = $service->remember($landingPage, $resolver);

    expect($versionedCacheKey)->not->toBe($legacyCacheKey)
        ->and($first)->toBe(['template' => 'default_gfz', 'props' => ['calls' => 1]])
        ->and($second)->toBe($first)
        ->and($calls)->toBe(1)
        ->and($cache->get($legacyCacheKey))->toBe($legacyPayload)
        ->and($cache->has($versionedCacheKey))->toBeTrue();
})->with(['landing_pages:render_data', 'landing_pages:render_data:v10', 'landing_pages:render_data:v11', 'landing_pages:render_data:v12', 'landing_pages:render_data:v13', 'landing_pages:render_data:v14', 'landing_pages:render_data:v23', 'landing_pages:render_data:v25', 'landing_pages:render_data:v26']);

it('does not cache draft landing page render data', function (): void {
    $service = new LandingPageRenderDataCacheService;
    $landingPage = botProtectionRenderCacheLandingPage(published: false);
    $calls = 0;
    $resolver = function () use (&$calls): array {
        $calls++;

        return ['template' => 'default_gfz', 'props' => ['calls' => $calls]];
    };

    $service->remember($landingPage, $resolver);
    $second = $service->remember($landingPage, $resolver);

    expect($second)->toBe(['template' => 'default_gfz', 'props' => ['calls' => 2]])
        ->and($calls)->toBe(2);
});

it('does not cache when bot protection is disabled', function (): void {
    config(['bot_protection.enabled' => false]);

    $service = new LandingPageRenderDataCacheService;
    $landingPage = botProtectionRenderCacheLandingPage();
    $calls = 0;
    $resolver = function () use (&$calls): array {
        $calls++;

        return ['template' => 'default_gfz', 'props' => ['calls' => $calls]];
    };

    $service->remember($landingPage, $resolver);
    $service->remember($landingPage, $resolver);

    expect($calls)->toBe(2);
});

it('does not cache when the landing cache ttl is zero', function (): void {
    config(['bot_protection.landing_cache_ttl' => 0]);

    $service = new LandingPageRenderDataCacheService;
    $landingPage = botProtectionRenderCacheLandingPage();
    $calls = 0;
    $resolver = function () use (&$calls): array {
        $calls++;

        return ['template' => 'default_gfz', 'props' => ['calls' => $calls]];
    };

    $service->remember($landingPage, $resolver);
    $service->remember($landingPage, $resolver);

    expect($calls)->toBe(2);
});

it('forgets cached render data through the tagged cache repository', function (): void {
    $service = new LandingPageRenderDataCacheService;
    $landingPage = botProtectionRenderCacheLandingPage();
    $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);

    Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->put($cacheKey, ['template' => 'default_gfz', 'props' => []], 600);

    expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeTrue()
        ->and($service->forget($landingPage))->toBeTrue()
        ->and(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeFalse();
});

it('invalidates both DCAT flag variants when a landing page changes', function (bool $enabledDuringEdit): void {
    $service = app(LandingPageRenderDataCacheService::class);
    $landingPage = botProtectionRenderCacheLandingPage();
    $old = ['template' => 'default_gfz', 'props' => ['download' => 'https://example.org/old.csv']];
    $new = ['template' => 'default_gfz', 'props' => ['download' => 'https://example.org/new.csv']];

    foreach ([false, true] as $enabled) {
        config(['dcatap.enabled' => $enabled]);
        expect($service->remember($landingPage, fn () => $old))->toBe($old);
    }

    config(['dcatap.enabled' => $enabledDuringEdit]);
    expect($service->forgetById($landingPage->id))->toBeTrue();

    foreach ([false, true] as $enabled) {
        config(['dcatap.enabled' => $enabled]);
        expect($service->remember($landingPage, fn () => $new))->toBe($new);
    }
})->with([false, true]);

it('forgets versioned render data by id without deleting a legacy entry', function (): void {
    $service = new LandingPageRenderDataCacheService;
    $landingPage = botProtectionRenderCacheLandingPage();
    $legacyCacheKey = "landing_pages:render_data:{$landingPage->id}";
    $versionedCacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);
    $cache = Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags());

    $cache->put($legacyCacheKey, ['template' => 'default_gfz', 'props' => ['legacy' => true]], 600);
    $cache->put($versionedCacheKey, ['template' => 'default_gfz', 'props' => []], 600);

    expect($service->forgetById($landingPage->id))->toBeTrue()
        ->and($cache->has($versionedCacheKey))->toBeFalse()
        ->and($cache->has($legacyCacheKey))->toBeTrue();
});

/** @return array{root: LandingPage, members: list<LandingPage>} */
function botProtectionRenderCacheFamily(string $name, int $children): array
{
    $type = ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object']);
    $root = Resource::factory()->for($type)->create(['doi' => "10.60510/{$name}-root", 'identifier_type' => 'IGSN']);
    IgsnMetadata::create(['resource_id' => $root->id, 'upload_status' => IgsnMetadata::STATUS_REGISTERED]);
    $members = [];
    foreach (range(1, $children) as $number) {
        $child = Resource::factory()->for($type)->create(['doi' => "10.60510/{$name}-{$number}", 'identifier_type' => 'IGSN']);
        IgsnMetadata::create([
            'resource_id' => $child->id,
            'parent_resource_id' => $root->id,
            'upload_status' => IgsnMetadata::STATUS_REGISTERED,
        ]);
        $members[] = LandingPage::factory()->published()->for($child)->create();
    }

    return ['root' => LandingPage::factory()->published()->for($root)->create(), 'members' => $members];
}

it('renders every landing page of the same IGSN sample family again', function (string $store): void {
    $family = botProtectionRenderCacheFamily('family', 3);
    $other = botProtectionRenderCacheFamily('other', 1);
    $dataset = botProtectionRenderCacheLandingPage();
    if ($store === 'file') {
        Storage::fake('render-cache-test');
        config(['cache.default' => 'render_test', 'cache.stores.render_test' => [
            'driver' => 'file', 'path' => Storage::disk('render-cache-test')->path('cache'),
        ]]);
    }
    $service = app(LandingPageRenderDataCacheService::class);
    $render = static fn (string $value): array => ['template' => 'default_gfz', 'props' => ['value' => $value]];
    $affected = [$family['root'], ...$family['members']];
    $unaffected = [$other['root'], ...$other['members'], $dataset];
    foreach ([...$affected, ...$unaffected] as $page) {
        expect($service->remember($page, fn () => $render('old')))->toBe($render('old'));
    }

    $service->forgetForIgsnFamilies([$family['members'][1]->resource_id]);

    foreach ($affected as $page) {
        expect($service->remember($page, fn () => $render('new')))->toBe($render('new'))
            ->and($service->remember($page, fn () => $render('newer')))->toBe($render('new'));
    }
    foreach ($unaffected as $page) {
        expect($service->remember($page, fn () => $render('new')))->toBe($render('old'));
    }
})->with(['tagged store' => 'array', 'store without tags' => 'file']);

it('does not serve a render that was in flight while its family changed', function (): void {
    $family = botProtectionRenderCacheFamily('in-flight', 2);
    $service = app(LandingPageRenderDataCacheService::class);
    $render = static fn (string $value): array => ['template' => 'default_gfz', 'props' => ['value' => $value]];

    $result = $service->remember($family['root'], function () use ($service, $family, $render): array {
        $service->forgetForIgsnFamilies([$family['members'][0]->resource_id]);

        return $render('outdated');
    });

    expect($result)->toBe($render('outdated'))
        ->and($service->remember($family['root'], fn () => $render('current')))->toBe($render('current'));
});

it('invalidates a family at a cost that does not depend on its size', function (): void {
    $operations = 0;
    foreach ([RetrievingKey::class, RetrievingManyKeys::class, WritingKey::class, ForgettingKey::class] as $event) {
        Event::listen($event, function () use (&$operations): void {
            $operations++;
        });
    }
    $cost = function (LandingPage $page) use (&$operations): array {
        $service = app(LandingPageRenderDataCacheService::class);
        $service->forgetForIgsnFamilies([$page->resource_id]);
        $operations = 0;
        DB::flushQueryLog();
        DB::enableQueryLog();
        $service->forgetForIgsnFamilies([$page->resource_id]);
        DB::disableQueryLog();

        return ['queries' => count(DB::getQueryLog()), 'cache' => $operations];
    };

    $small = $cost(botProtectionRenderCacheFamily('small', 1)['members'][0]);
    $large = $cost(botProtectionRenderCacheFamily('large', 15)['members'][0]);

    expect($small['queries'])->toBeGreaterThan(0)
        ->and($small['cache'])->toBeGreaterThan(0)
        ->and($large)->toBe($small);
});

it('invalidates a shared IGSN family once on commit and discards rolled back invalidations', function (bool $legacy): void {
    $type = ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object']);
    $parent = Resource::factory()->for($type)->create(['doi' => '10.60510/family-root']);
    $child = Resource::factory()->for($type)->create(['doi' => '10.60510/family-child']);
    IgsnMetadata::create(['resource_id' => $parent->id]);
    IgsnMetadata::create([
        'resource_id' => $child->id,
        'parent_resource_id' => $legacy ? null : $parent->id,
        'description_json' => $legacy ? ['parent_igsn_handle' => $parent->doi] : null,
    ]);
    $parentPage = LandingPage::factory()->published()->for($parent)->create();
    $childPage = LandingPage::factory()->published()->for($child)->create();

    $cache = Mockery::mock(LandingPageRenderDataCacheService::class.'[forgetById]', [new IgsnListingHierarchyQueryService]);
    $cache->shouldReceive('forgetById')->once()->with($parentPage->id)->andReturnTrue();
    $cache->shouldReceive('forgetById')->once()->with($childPage->id)->andReturnTrue();
    DB::beginTransaction();
    $cache->forgetForIgsnParentAfterCommit($parent);
    DB::rollBack();
    DB::transaction(function () use ($cache, $parent, $child): void {
        $cache->forgetForIgsnParentAfterCommit($parent);
        $cache->forgetForIgsnParentAfterCommit($child);
        $cache->forgetForIgsnFamilies([$child->id]);
    });
})->with(['direct parent' => false, 'also shown in General' => true]);

it('reports a failed post-commit page eviction and continues running callbacks', function (): void {
    $parent = Resource::factory()->create();
    $page = LandingPage::factory()->published()->for($parent)->create();
    $cache = Mockery::mock(LandingPageRenderDataCacheService::class.'[forgetById]', [new IgsnListingHierarchyQueryService]);
    $cache->shouldReceive('forgetById')->once()->with($page->id)->andThrow(new RuntimeException('Cache offline'));
    Exceptions::fake();
    $called = false;
    DB::transaction(function () use ($cache, $parent, &$called): void {
        $cache->forgetForIgsnParentAfterCommit($parent);
        DB::afterCommit(static function () use (&$called): void {
            $called = true;
        });
    });

    expect($called)->toBeTrue();
    Exceptions::assertReported(fn (RuntimeException $exception): bool => $exception->getMessage() === 'Cache offline');
});

it('forgets cached render data only for landing pages using a custom template', function (): void {
    $service = new LandingPageRenderDataCacheService;
    $template = LandingPageTemplate::factory()->create();
    $otherTemplate = LandingPageTemplate::factory()->create();
    $affectedLandingPage = LandingPage::factory()->published()->create([
        'resource_id' => Resource::factory()->create()->id,
        'landing_page_template_id' => $template->id,
    ]);
    $unaffectedLandingPage = LandingPage::factory()->published()->create([
        'resource_id' => Resource::factory()->create()->id,
        'landing_page_template_id' => $otherTemplate->id,
    ]);

    $affectedRenderKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($affectedLandingPage->id);
    $unaffectedRenderKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($unaffectedLandingPage->id);

    Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->put($affectedRenderKey, ['template' => 'default_gfz', 'props' => []], 600);
    Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->put($unaffectedRenderKey, ['template' => 'default_gfz', 'props' => []], 600);

    expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($affectedRenderKey))->toBeTrue()
        ->and(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($unaffectedRenderKey))->toBeTrue();

    $service->forgetForTemplate($template);

    expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($affectedRenderKey))->toBeFalse()
        ->and(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($unaffectedRenderKey))->toBeTrue();
});

it('forgets inherited IGSN render data through the community IGSN template slot', function (): void {
    $service = new LandingPageRenderDataCacheService;
    $template = LandingPageTemplate::factory()->igsn()->create();
    $otherTemplate = LandingPageTemplate::factory()->igsn()->create();
    $affectedCommunity = Community::factory()->create(['igsn_landing_page_template_id' => $template->id]);
    $unaffectedCommunity = Community::factory()->create(['igsn_landing_page_template_id' => $otherTemplate->id]);
    $affectedLandingPage = LandingPage::factory()->published()->create([
        'resource_id' => Resource::factory()->create(['community_id' => $affectedCommunity->id])->id,
        'landing_page_template_id' => null,
    ]);
    $unaffectedLandingPage = LandingPage::factory()->published()->create([
        'resource_id' => Resource::factory()->create(['community_id' => $unaffectedCommunity->id])->id,
        'landing_page_template_id' => null,
    ]);
    $cache = Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags());
    $affectedRenderKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($affectedLandingPage->id);
    $unaffectedRenderKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($unaffectedLandingPage->id);

    $cache->put($affectedRenderKey, ['template' => 'default_gfz_igsn', 'props' => []], 600);
    $cache->put($unaffectedRenderKey, ['template' => 'default_gfz_igsn', 'props' => []], 600);

    $service->forgetForTemplate($template);

    expect($cache->has($affectedRenderKey))->toBeFalse()
        ->and($cache->has($unaffectedRenderKey))->toBeTrue();
});

it('forgets cached render data for default-template pages without clearing matching custom-template pages', function (): void {
    $service = new LandingPageRenderDataCacheService;
    $defaultTemplate = LandingPageTemplate::ensureDefaultTemplateExists();
    $customTemplate = LandingPageTemplate::factory()->create();
    $mismatchedTemplate = LandingPageTemplate::factory()->igsn()->create();
    $nullTemplateLandingPage = LandingPage::factory()->published()->create([
        'resource_id' => Resource::factory()->create()->id,
        'landing_page_template_id' => null,
    ]);
    $defaultIdLandingPage = LandingPage::factory()->published()->create([
        'resource_id' => Resource::factory()->create()->id,
        'landing_page_template_id' => $defaultTemplate->id,
    ]);
    $mismatchedTemplateLandingPage = LandingPage::factory()->published()->create([
        'resource_id' => Resource::factory()->create()->id,
        'landing_page_template_id' => $mismatchedTemplate->id,
    ]);
    $customTemplateLandingPage = LandingPage::factory()->published()->create([
        'resource_id' => Resource::factory()->create()->id,
        'landing_page_template_id' => $customTemplate->id,
    ]);

    $nullTemplateRenderKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($nullTemplateLandingPage->id);
    $defaultIdRenderKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($defaultIdLandingPage->id);
    $mismatchedTemplateRenderKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($mismatchedTemplateLandingPage->id);
    $customTemplateRenderKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($customTemplateLandingPage->id);

    foreach ([$nullTemplateRenderKey, $defaultIdRenderKey, $mismatchedTemplateRenderKey, $customTemplateRenderKey] as $renderKey) {
        Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->put($renderKey, ['template' => 'default_gfz', 'props' => []], 600);
    }

    $service->forgetForTemplate($defaultTemplate);

    expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($nullTemplateRenderKey))->toBeFalse()
        ->and(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($defaultIdRenderKey))->toBeFalse()
        ->and(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($mismatchedTemplateRenderKey))->toBeFalse()
        ->and(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($customTemplateRenderKey))->toBeTrue();
});

<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use App\Models\LandingPage;
use App\Models\User;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\Editor\EditorDataTransformer;
use App\Services\LandingPageResourceTransformer;
use App\Services\ResourceStorageService;
use App\Services\Uploads\UploadedResourceDraftService;
use App\Services\VocabularyCacheService;
use Illuminate\Support\Facades\Storage;
use Tests\Support\SubjectDuplicateFixtures as F;

beforeEach(function (): void {
    F::fake();
    $this->actingAs(User::factory()->create());
});

it('projects historical rows without changing storage and preserves translated variants', function (): void {
    $resource = F::resource('instruments');
    $resource->subjects()->create(array_replace(F::rows('instruments')[1], ['language' => 'de']));
    $before = $resource->subjects()->get()->toArray();
    $subjects = app(LandingPageResourceTransformer::class)->transform($resource)['subjects'];
    expect($subjects)->toHaveCount(2)->and($subjects[0]['value_uri'])->toBe(F::INSTRUMENT)
        ->and($resource->subjects()->get()->toArray())->toBe($before);
});

it('recomputes cached landing page identities after vocabulary invalidation', function (): void {
    $resource = F::resource('instruments');
    $page = LandingPage::factory()->published()->create(['resource_id' => $resource->id]);
    $cache = app(LandingPageRenderDataCacheService::class);
    $render = static fn (): array => ['template' => 'default_gfz', 'props' => app(LandingPageResourceTransformer::class)->transform($resource->fresh())];
    expect($cache->remember($page, $render)['props']['subjects'])->toHaveCount(1);
    Storage::disk('local')->delete('gcmd-instruments.json');
    app(VocabularyCacheService::class)->invalidateVocabularyCache(CacheKey::GCMD_INSTRUMENTS);
    expect($cache->remember($page, $render)['props']['subjects'])->toHaveCount(2);
});

it('merges variants across compatible draft inputs and preserves translations on direct editor saves', function (string $case): void {
    $keywords = F::keywords($case);
    $resource = app(UploadedResourceDraftService::class)->storeFromPayload([
        'gcmdKeywords' => [$keywords[0]], 'mslKeywords' => [$keywords[1]],
        'year' => 2026, 'titles' => [['title' => 'Issue 1531', 'titleType' => 'MainTitle']],
    ], 'issue-1531.json', auth()->id());
    expect($resource->subjects)->toHaveCount(1);
    $translated = array_replace($keywords[1], ['language' => 'de']);
    [$saved, $updated] = app(ResourceStorageService::class)->store([
        'resourceId' => $resource->id, 'year' => 2026, 'resourceType' => $resource->resource_type_id,
        'titles' => [['title' => 'Issue 1531', 'titleType' => 'MainTitle']], 'authors' => [],
        'gcmdKeywords' => [...$keywords, $translated], 'freeKeywords' => ['heat storage', 'heat storage'],
    ], auth()->id());
    expect($updated)->toBeTrue()->and($saved->subjects)->toHaveCount(3)
        ->and($saved->subjects->where('subject_scheme', '!=', null)->pluck('language')->sort()->values()->all())->toBe(['de', 'en'])
        ->and(app(EditorDataTransformer::class)->transformGcmdKeywords($saved))->toHaveCount(2);
})->with(['aquifers', 'instruments']);

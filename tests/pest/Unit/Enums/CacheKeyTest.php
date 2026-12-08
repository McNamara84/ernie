<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Storage;

covers(CacheKey::class);

it('centralizes editor format usage with one minute retention and an independent tag', function () {
    expect(CacheKey::EDITOR_FORMAT_USAGE->key())->toBe('editor:resource-format-usage:v1')
        ->and(CacheKey::EDITOR_FORMAT_USAGE->ttl())->toBe(60)
        ->and(CacheKey::EDITOR_FORMAT_USAGE->tags())->toBe(['editor_format_usage']);
});

it('retains editor date type usage for seven days independently of resource caches', function () {
    expect(CacheKey::EDITOR_DATE_TYPE_USAGE->key())->toBe('editor:date_type_usage:v1')
        ->and(CacheKey::EDITOR_DATE_TYPE_USAGE->ttl())->toBe(604800)
        ->and(CacheKey::EDITOR_DATE_TYPE_USAGE->tags())->toBe(['vocabularies', 'editor_date_type_usage'])
        ->and(CacheKey::vocabularyKeys())->not->toContain(CacheKey::EDITOR_DATE_TYPE_USAGE);
});

it('generates correct cache keys without suffix', function () {
    expect(CacheKey::RESOURCE_LIST->key())->toBe('resources:list:v2');
    expect(CacheKey::RESOURCE_DETAIL->key())->toBe('resources:detail:v2');
    expect(CacheKey::RESOURCE_LISTING_COUNT->key())->toBe('resources:listing_count');
    expect(CacheKey::IGSN_LISTING_COUNT->key())->toBe('igsns:listing_count');
    expect(CacheKey::PORTAL_LISTING_COUNT->key())->toBe('portal:listing_count');
    expect(CacheKey::SYSTEM_METRICS_COLLECTION_WARNING->key())->toBe('system:metrics_collection_warning');
    expect(CacheKey::PUBLIC_TRAFFIC_VISITOR->key('2026090912:portal:fingerprint'))
        ->toBe('public-traffic:visitor:2026090912:portal:fingerprint');
    expect(CacheKey::PUBLIC_TRAFFIC_HEALTH_PROBE->key('nonce'))->toBe('public-traffic:health:nonce');
    expect(CacheKey::PUBLIC_TRAFFIC_WARNING->key('recording'))->toBe('public-traffic:warning:recording');
    expect(CacheKey::GCMD_SCIENCE_KEYWORDS->key())->toBe('vocabularies:gcmd:science_keywords');
    expect(CacheKey::RAID_PROJECTS->key())->toBe('vocabularies:raid:projects');
    expect(CacheKey::ROR_AFFILIATION->key())->toBe('ror:affiliation');
    expect(CacheKey::ASSESSMENT_RUN_START_LOCK->key('resource'))->toBe('assessment:run:start:resource');
    expect(CacheKey::FUJI_ASSESSMENT_LIMITER_HISTORY->key())->toBe('fuji:assessment:request-history-ms');
    expect(CacheKey::FUJI_ASSESSMENT_LIMITER_COOLDOWN->key())->toBe('fuji:assessment:cooldown-until-ms');
    expect(CacheKey::FUJI_ASSESSMENT_LIMITER_LOCK->key())->toBe('fuji:assessment:request-limiter-lock');
});

it('generates correct cache keys with string suffix', function () {
    expect(CacheKey::RESOURCE_DETAIL->key('123'))->toBe('resources:detail:v2:123');
    expect(CacheKey::ORCID_PERSON->key('0000-0001-2345-6789'))->toBe('orcid:person:0000-0001-2345-6789');
});

it('generates correct cache keys with integer suffix', function () {
    expect(CacheKey::RESOURCE_DETAIL->key(456))->toBe('resources:detail:v2:456');
    expect(CacheKey::RESOURCE_COUNT->key(100))->toBe('resources:count:100');
});

it('preserves the untagged fifteen-minute IGSN landing page preview key', function (): void {
    $preview = CacheKey::IGSN_LANDING_PAGE_SETUP_PREVIEW;

    expect($preview->key('preview-id'))->toBe('igsn:lp-setup:preview-id')
        ->and($preview->ttl())->toBe(900)
        ->and($preview->tags())->toBe([]);
});

it('versions landing page render data cache keys', function () {
    expect(CacheKey::LANDING_PAGE_RENDER_DATA->key())->toBe('landing_pages:render_data:v22')
        ->and(CacheKey::LANDING_PAGE_RENDER_DATA->key(123))->toBe('landing_pages:render_data:v22:123');
});

it('preserves the shared subject vocabulary revision key independently of vocabulary payloads', function () {
    $key = CacheKey::LANDING_PAGE_SUBJECT_VOCABULARY_REVISION;

    expect($key->key())->toBe('landing_pages:subject_vocabulary_revision')
        ->and($key->ttl())->toBe(86400)
        ->and($key->tags())->toBe([])
        ->and(CacheKey::vocabularyKeys())->not->toContain($key);
});

it('returns correct TTL for resources', function () {
    config(['listing_performance.internal_count_ttl' => 180]);

    // Resource listings - 5 minutes (300 seconds)
    expect(CacheKey::RESOURCE_LIST->ttl())->toBe(300);
    expect(CacheKey::RESOURCE_COUNT->ttl())->toBe(300);

    // Individual resources - 15 minutes (900 seconds)
    expect(CacheKey::RESOURCE_DETAIL->ttl())->toBe(900);

    expect(CacheKey::RESOURCE_LISTING_COUNT->ttl())->toBe(180);
    expect(CacheKey::IGSN_LISTING_COUNT->ttl())->toBe(180);
});

it('returns correct TTL for vocabularies', function () {
    // Vocabularies - 24 hours (86400 seconds)
    expect(CacheKey::GCMD_SCIENCE_KEYWORDS->ttl())->toBe(86400);
    expect(CacheKey::GCMD_INSTRUMENTS->ttl())->toBe(86400);
    expect(CacheKey::GCMD_PLATFORMS->ttl())->toBe(86400);
    expect(CacheKey::GCMD_PROVIDERS->ttl())->toBe(86400);
    expect(CacheKey::MSL_KEYWORDS->ttl())->toBe(86400);
    expect(CacheKey::RAID_PROJECTS->ttl())->toBe(86400);
});

it('returns correct TTL for ROR and ORCID', function () {
    // ROR - 7 days (604800 seconds)
    expect(CacheKey::ROR_AFFILIATION->ttl())->toBe(604800);

    // ORCID - 24 hours (86400 seconds)
    expect(CacheKey::ORCID_PERSON->ttl())->toBe(86400);
});

it('assigns Handle resolution evidence to the cleared vocabulary group', function () {
    expect(CacheKey::B2INST_HANDLE->key('hash'))->toBe('b2inst:handle:hash')
        ->and(CacheKey::B2INST_HANDLE->tags())->toBe(['vocabularies'])
        ->and(CacheKey::vocabularyKeys())->not->toContain(CacheKey::B2INST_HANDLE);
});

it('returns configurable TTLs for public page payload caches', function () {
    config([
        'bot_protection.portal_cache_ttl' => 45,
        'bot_protection.landing_cache_ttl' => 90,
        'portal_map.cache_ttl' => 30,
        'portal_map.extent_cache_ttl' => 300,
    ]);

    expect(CacheKey::PORTAL_PAGE_PAYLOAD->ttl())->toBe(45)
        ->and(CacheKey::PORTAL_MAP_PAYLOAD->ttl())->toBe(30)
        ->and(CacheKey::PORTAL_MAP_EXTENT->ttl())->toBe(300)
        ->and(CacheKey::LANDING_PAGE_RENDER_DATA->ttl())->toBe(90);
});

it('clamps public page payload cache TTLs to zero', function () {
    config([
        'bot_protection.portal_cache_ttl' => -10,
        'bot_protection.landing_cache_ttl' => -20,
        'portal_map.cache_ttl' => -30,
        'portal_map.extent_cache_ttl' => -300,
    ]);

    expect(CacheKey::PORTAL_PAGE_PAYLOAD->ttl())->toBe(0)
        ->and(CacheKey::PORTAL_MAP_PAYLOAD->ttl())->toBe(0)
        ->and(CacheKey::PORTAL_MAP_EXTENT->ttl())->toBe(0)
        ->and(CacheKey::LANDING_PAGE_RENDER_DATA->ttl())->toBe(0);
});

it('returns correct tags for resources', function () {
    expect(CacheKey::RESOURCE_LIST->tags())->toBe(['resources']);
    expect(CacheKey::RESOURCE_DETAIL->tags())->toBe(['resources']);
    expect(CacheKey::RESOURCE_COUNT->tags())->toBe(['resources']);
    expect(CacheKey::RESOURCE_LISTING_COUNT->tags())->toBe(['resources', 'internal_listing_counts']);
    expect(CacheKey::IGSN_LISTING_COUNT->tags())->toBe(['resources', 'internal_listing_counts']);
    expect(CacheKey::PORTAL_LISTING_COUNT->tags())->toBe(['portal_listing_counts']);
});

it('returns correct tags for vocabularies', function () {
    expect(CacheKey::GCMD_SCIENCE_KEYWORDS->tags())->toBe(['vocabularies']);
    expect(CacheKey::GCMD_INSTRUMENTS->tags())->toBe(['vocabularies']);
    expect(CacheKey::MSL_KEYWORDS->tags())->toBe(['vocabularies']);
    expect(CacheKey::RAID_PROJECTS->tags())->toBe(['vocabularies']);
});

it('preserves the API 1.2 snapshot key pattern and the tags of both ROR entries', function (): void {
    $key = CacheKey::PUBLIC_VOCABULARY_SNAPSHOT;

    expect($key->key('msl'))->toBe('vocabularies:public:1.2:msl')
        ->and($key->key('ror-affiliations:file'))->toBe('vocabularies:public:1.2:ror-affiliations:file')
        ->and($key->tags('msl'))->toBe(['vocabularies'])
        ->and($key->tags('ror-affiliations'))->toBe(['vocabularies', 'ror'])
        ->and($key->tags('ror-affiliations:file'))->toBe(['vocabularies', 'ror'])
        ->and($key->ttl())->toBe(86400)
        ->and(CacheKey::vocabularyKeys())->not->toContain($key);
});

it('forgets only the entry in the cache repository bound by a worker', function (CacheKey $key, string $driver): void {
    $manager = Cache::getFacadeRoot();
    $application = $key->repository('test-worker');
    $worker = $manager->build(['driver' => $driver, 'path' => Storage::fake('worker-cache')->path('cache')]);
    $tags = $key->tags('test-worker');
    $workerEntries = $tags !== [] && $worker->supportsTags() ? $worker->tags($tags) : $worker;
    $name = $key->key('test-worker');
    $application->forever($name, 'application');
    $workerEntries->forever($name, 'worker');

    Cache::swap($worker);
    try {
        expect($key->forget('test-worker'))->toBeTrue()
            ->and($workerEntries->has($name))->toBeFalse()
            ->and($application->get($name))->toBe('application');
    } finally {
        Cache::swap($manager);
        $application->forget($name);
    }
})->with([
    'untagged entry on a taggable store' => [CacheKey::LANDING_PAGE_DOWNLOAD_URL_SUGGESTIONS, 'array'],
    'tagged vocabulary entry' => [CacheKey::PUBLIC_VOCABULARY_SNAPSHOT, 'array'],
    'vocabulary entry on a file store' => [CacheKey::PUBLIC_VOCABULARY_SNAPSHOT, 'file'],
]);

it('returns correct tags for ROR', function () {
    expect(CacheKey::ROR_AFFILIATION->tags())->toBe(['ror', 'affiliations']);
});

it('returns correct tags for ORCID', function () {
    expect(CacheKey::ORCID_PERSON->tags())->toBe(['orcid']);
});

it('returns correct tags for system', function () {
    expect(CacheKey::CACHE_STATS->tags())->toBe(['system'])
        ->and(CacheKey::SYSTEM_METRICS_COLLECTION_WARNING->ttl())->toBe(3600)
        ->and(CacheKey::SYSTEM_METRICS_COLLECTION_WARNING->tags())->toBe(['system', 'system_metrics']);
});

it('centralizes public traffic cache lifetimes and tags', function () {
    config(['public_traffic.deduplication_grace_seconds' => 300]);

    expect(CacheKey::PUBLIC_TRAFFIC_VISITOR->ttl())->toBe(3900)
        ->and(CacheKey::PUBLIC_TRAFFIC_HEALTH_PROBE->ttl())->toBe(10)
        ->and(CacheKey::PUBLIC_TRAFFIC_WARNING->ttl())->toBe(3600)
        ->and(CacheKey::PUBLIC_TRAFFIC_VISITOR->tags())->toBe([])
        ->and(CacheKey::PUBLIC_TRAFFIC_HEALTH_PROBE->tags())->toBe([])
        ->and(CacheKey::PUBLIC_TRAFFIC_WARNING->tags())->toBe([]);
});

it('returns correct tags for public page payload caches', function () {
    expect(CacheKey::PORTAL_PAGE_PAYLOAD->tags())->toBe(['portal_page_payloads'])
        ->and(CacheKey::PORTAL_MAP_PAYLOAD->tags())->toBe(['portal_map_payloads'])
        ->and(CacheKey::PORTAL_MAP_EXTENT->tags())->toBe(['portal_map_extents'])
        ->and(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->toBe(['resources', 'landing_pages']);
});

it('returns correct tags for assessment summary metrics', function () {
    expect(CacheKey::ASSESSMENT_AVERAGE_SUMMARY->tags())->toBe(['assessments'])
        ->and(CacheKey::ASSESSMENT_RUN_START_LOCK->tags())->toBe([])
        ->and(CacheKey::FUJI_ASSESSMENT_LIMITER_HISTORY->tags())->toBe([])
        ->and(CacheKey::FUJI_ASSESSMENT_LIMITER_COOLDOWN->tags())->toBe([])
        ->and(CacheKey::FUJI_ASSESSMENT_LIMITER_LOCK->tags())->toBe([]);
});

it('all cache keys have unique values', function () {
    $cases = CacheKey::cases();
    $values = array_map(fn (CacheKey $key) => $key->value, $cases);

    expect($values)->toHaveCount(count(array_unique($values)));
});

it('defines successful relation correction cache lifetimes and ownership', function (CacheKey $key) {
    expect($key->ttl())->toBe(86400)->and($key->tags())->toBe(['assistance', 'relation_correction']);
})->with([CacheKey::RELATION_CORRECTION_RAW, CacheKey::RELATION_CORRECTION_SUPPORT]);

it('preserves citation cache keys and lifetimes and invalidates them with the citations tag', function (CacheKey $key, string $prefix, int $ttl): void {
    $name = $key->key('sample');
    expect($name)->toBe($prefix.':sample')
        ->and($key->ttl())->toBe($ttl)
        ->and($key->tags())->toBe(CacheKey::DOI_CITATION->tags());

    $cache = $key->repository();
    $cache->put($name, 'cached', $key->ttl());
    Cache::tags(['citations'])->flush();
    expect($cache->has($name))->toBeFalse();
})->with([
    'review snapshot' => [CacheKey::CITATION_REVIEW_SNAPSHOT, 'citations:review', 1800],
    'native paper metadata' => [CacheKey::CITATION_NATIVE_PAPER, 'citations:native-paper', 86400],
    'rendered APA parts' => [CacheKey::CITATION_APA_PARTS, 'citations:related-work:apa-7', 86400],
]);

it('returns all vocabulary keys', function () {
    $vocabularyKeys = CacheKey::vocabularyKeys();

    expect($vocabularyKeys)->toHaveCount(13)
        ->each->toBeInstanceOf(CacheKey::class);

    $expectedKeys = [
        CacheKey::GCMD_SCIENCE_KEYWORDS,
        CacheKey::GCMD_INSTRUMENTS,
        CacheKey::GCMD_PLATFORMS,
        CacheKey::GCMD_PROVIDERS,
        CacheKey::MSL_KEYWORDS,
        CacheKey::MSL_LABORATORIES,
        CacheKey::PID4INST_INSTRUMENTS,
        CacheKey::RAID_PROJECTS,
        CacheKey::CHRONOSTRAT_TIMESCALE,
        CacheKey::GEMET_THESAURUS,
        CacheKey::ANALYTICAL_METHODS,
        CacheKey::EUROSCIVOC,
        CacheKey::CGI_SIMPLE_LITHOLOGY,
    ];

    expect($vocabularyKeys)->toEqual($expectedKeys);
});

it('vocabulary keys all have vocabularies tag', function () {
    foreach (CacheKey::vocabularyKeys() as $key) {
        expect($key->tags())->toContain('vocabularies');
    }
});

it('vocabulary keys do not include non-vocabulary keys', function () {
    $vocabularyKeys = CacheKey::vocabularyKeys();

    expect($vocabularyKeys)->not->toContain(CacheKey::RESOURCE_LIST)
        ->not->toContain(CacheKey::ROR_AFFILIATION)
        ->not->toContain(CacheKey::ORCID_PERSON)
        ->not->toContain(CacheKey::CACHE_STATS);
});

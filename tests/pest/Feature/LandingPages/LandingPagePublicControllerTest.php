<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use App\Http\Controllers\LandingPagePublicController;
use App\Models\Community;
use App\Models\DateType;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\LandingPageDailyStatistic;
use App\Models\LandingPageDomain;
use App\Models\LandingPageTemplate;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceRight;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\Title;
use App\Models\User;
use App\Support\IgsnFieldLayout;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\RateLimiter;

covers(LandingPagePublicController::class);

uses()->group('landing-pages', 'public');

beforeEach(function () {
    $this->resource = Resource::factory()->create([
        'doi' => '10.5880/test.public.001',
    ]);
});

/**
 * Helper to build the semantic URL for a landing page.
 * Uses the model's public_url accessor to avoid duplicating URL generation logic.
 *
 * @param  LandingPage  $landingPage  The landing page model
 * @param  string|null  $preview  Optional preview token to append as query parameter
 * @return string The full URL path
 */
function landingPageUrl(LandingPage $landingPage, ?string $preview = null): string
{
    $url = $landingPage->public_url;

    return $preview ? "{$url}?preview={$preview}" : $url;
}

function landingPageDailyViewCount(LandingPage $landingPage): ?int
{
    return LandingPageDailyStatistic::query()
        ->where('landing_page_id', $landingPage->id)
        ->whereDate('statistic_date', now()->toDateString())
        ->value('page_view_count');
}

function landingPageDailyDownloadCount(LandingPage $landingPage): ?int
{
    return LandingPageDailyStatistic::query()
        ->where('landing_page_id', $landingPage->id)
        ->whereDate('statistic_date', now()->toDateString())
        ->value('file_download_click_count');
}

function invokeLandingPagePublicControllerHelper(string $method, mixed ...$arguments): mixed
{
    $controller = new LandingPagePublicController;
    $reflection = new ReflectionMethod($controller, $method);
    $reflection->setAccessible(true);

    return $reflection->invokeArgs($controller, $arguments);
}

describe('Public Landing Page Access', function () {
    test('resolves map styles outside the landing page render cache even when portal maps are disabled', function () {
        config([
            'portal_map.enabled' => false,
            'portal_map.basemap_style_url' => 'https://tiles.openfreemap.org/styles/liberty',
            'portal_map.landing_page_dark_style_url' => '',
        ]);
        $page = LandingPage::factory()->published()->create([
            'resource_id' => $this->resource->id,
            'doi_prefix' => $this->resource->doi,
            'slug' => 'map-styles',
        ]);

        $this->get(landingPageUrl($page))->assertOk()->assertInertia(fn ($inertia) => $inertia
            ->where('mapConfig.basemap.provider', 'openfreemap')
            ->where('mapConfig.basemap.language', 'en')
            ->where('mapConfig.basemap.styleUrl', 'https://tiles.openfreemap.org/styles/liberty')
            ->where('mapConfig.basemap.darkStyleUrl', 'https://tiles.openfreemap.org/styles/dark')
        );

        config(['portal_map.basemap_style_url' => 'https://maps.example.test/custom']);
        $this->get(landingPageUrl($page))->assertOk()->assertInertia(fn ($inertia) => $inertia
            ->where('mapConfig.basemap.styleUrl', 'https://maps.example.test/custom')
            ->where('mapConfig.basemap.darkStyleUrl', 'https://maps.example.test/custom')
        );
    });

    test('passes the configured basemap to public and draft IGSN templates', function (bool $draft) {
        config([
            'portal_map.basemap_style_url' => 'https://maps.example.test/light',
            'portal_map.landing_page_dark_style_url' => ' https://maps.example.test/dark ',
        ]);
        $resource = Resource::factory()->create([
            'doi' => '10.60510/test.map',
            'resource_type_id' => ResourceType::firstOrCreate(
                ['slug' => 'physical-object'],
                ['name' => 'Physical Object', 'is_active' => true],
            )->id,
        ]);
        $factory = LandingPage::factory();
        $page = ($draft ? $factory->draft() : $factory->published())->create([
            'resource_id' => $resource->id,
            'doi_prefix' => $resource->doi,
            'slug' => 'igsn-map',
            'template' => 'default_gfz_igsn',
        ]);

        $this->get(landingPageUrl($page, $draft ? $page->preview_token : null))
            ->assertOk()->assertInertia(fn ($inertia) => $inertia
            ->component('LandingPages/default_gfz_igsn')
            ->where('isPreview', $draft)
            ->where('mapConfig.basemap.language', 'en')
            ->where('mapConfig.basemap.styleUrl', 'https://maps.example.test/light')
            ->where('mapConfig.basemap.darkStyleUrl', 'https://maps.example.test/dark')
            );
    })->with([true, false]);

    test('uses the main title and public brand in Inertia and raw HTML', function () {
        Title::factory()->for($this->resource)->create([
            'value' => 'Published research dataset',
        ]);
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'published-document-title',
                'template' => 'default_gfz',
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('documentTitle', 'Published research dataset | GFZ Data Services')
                ->where('isPreview', false)
            )
            ->assertSee('<title inertia>Published research dataset | GFZ Data Services</title>', false)
            ->assertDontSee('name="robots"', false)
            ->assertDontSee('Published research dataset | GFZ Data Services - ERNIE', false);
    });

    test('escapes markup-like main title characters in raw HTML', function () {
        $dangerousTitle = 'Research <dataset> & "observations"';
        Title::factory()->for($this->resource)->create(['value' => $dangerousTitle]);
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'escaped-document-title',
                'template' => 'default_gfz',
            ]);

        $response = $this->get(landingPageUrl($landingPage))->assertOk();

        $response->assertInertia(fn ($page) => $page
            ->where('documentTitle', $dangerousTitle.' | GFZ Data Services')
        );

        expect($response->getContent())
            ->toContain('<title inertia>'.e($dangerousTitle.' | GFZ Data Services').'</title>')
            ->not->toContain('<title inertia>'.$dangerousTitle.' | GFZ Data Services</title>');
    });

    test('uses the local sample name for published IGSNs whose main title is tba', function () {
        $physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'is_active' => true],
        );
        $resource = Resource::factory()->create([
            'doi' => '10.60510/test.document.title',
            'resource_type_id' => $physicalObjectType->id,
        ]);
        Title::factory()->for($resource)->create(['value' => ':tba']);
        IgsnMetadata::query()->create([
            'resource_id' => $resource->id,
            'upload_status' => IgsnMetadata::STATUS_REGISTERED,
        ]);
        $resource->alternateIdentifiers()->create([
            'value' => 'Local sample GFZ-001',
            'type' => 'Local accession number',
            'position' => 0,
        ]);
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $resource->id,
                'doi_prefix' => $resource->doi,
                'slug' => 'igsn-local-document-title',
                'template' => 'default_gfz_igsn',
            ]);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertHeader('X-ERNIE-Resource-Id', (string) $resource->id)
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz_igsn')
                ->where('documentTitle', 'Local sample GFZ-001 | GFZ Data Services')
            )
            ->assertSee('<title inertia>Local sample GFZ-001 | GFZ Data Services</title>', false);
    });

    test('can access published landing page', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'test-dataset',
                'template' => 'default_gfz',
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertStatus(200)
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->has('resource')
                ->has('landingPage')
                ->has('citationStyles', 5)
                ->where('citationStyles.0.id', 'apa-7')
                ->where('citationStyles.1.id', 'harvard')
                ->where('citationStyles.2.id', 'copernicus')
                ->where('citationStyles.3.id', 'agu')
                ->where('citationStyles.4.id', 'gsa')
                ->where('citationStyles.4.html', fn ($html) => is_string($html)
                    && str_contains($html, 'https://doi.org/10.5880/test.public.001')
                    && ! str_contains($html, 'doi:10.5880/test.public.001'))
                ->where('citationStyles.4.text', fn ($text) => is_string($text)
                    && str_contains($text, 'https://doi.org/10.5880/test.public.001')
                    && ! str_contains($text, 'doi:10.5880/test.public.001'))
                ->where('isPreview', false)
            );
    });

    test('cannot access draft landing page without token', function () {
        $landingPage = LandingPage::factory()
            ->draft()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'draft-dataset',
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertStatus(404);
    });

    test('cannot access draft landing page without preview token', function () {
        // Draft landing pages are not publicly accessible without a valid preview token
        // Note: Published landing pages cannot be unpublished because DOIs are persistent
        $landingPage = LandingPage::factory()
            ->draft()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'draft-only-dataset',
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertStatus(404);
    });

    test('returns 404 when landing page does not exist', function () {
        // Using a non-existent DOI/slug combination
        $response = $this->get('/10.5880/nonexistent/nonexistent-slug');

        $response->assertStatus(404);
    });

    test('strongly throttles known ai bots on public landing pages', function () {
        config([
            'bot_protection.enabled' => true,
            'bot_protection.ai_user_agents' => ['GPTBot'],
            'bot_protection.limits.ai_bot_public_per_minute' => 1,
            'bot_protection.limits.public_landing_per_minute' => 10,
        ]);

        RateLimiter::clear('landing-page:ai-bot:203.0.113.20');

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'throttled-ai-bot-test',
                'template' => 'default_gfz',
            ]);

        $this->withServerVariables([
            'REMOTE_ADDR' => '203.0.113.20',
            'HTTP_USER_AGENT' => 'GPTBot',
        ])->get(landingPageUrl($landingPage))->assertOk();

        $this->withServerVariables([
            'REMOTE_ADDR' => '203.0.113.20',
            'HTTP_USER_AGENT' => 'GPTBot',
        ])->get(landingPageUrl($landingPage))->assertTooManyRequests();
    });
});

describe('Preview Token Access', function () {
    test('marks token previews in the title and raw robots metadata', function () {
        Title::factory()->for($this->resource)->create([
            'value' => 'Draft research dataset',
        ]);
        $landingPage = LandingPage::factory()
            ->draft()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'draft-document-title',
                'template' => 'default_gfz',
            ]);

        $response = $this->get(landingPageUrl($landingPage, $landingPage->preview_token));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('documentTitle', 'Preview: Draft research dataset | GFZ Data Services')
                ->where('isPreview', true)
                ->missing('feedbackResourceId')
            )
            ->assertSee('<title inertia>Preview: Draft research dataset | GFZ Data Services</title>', false)
            ->assertSee('<meta data-inertia="landing-page-robots" name="robots" content="noindex, nofollow">', false)
            ->assertDontSee('Preview: Draft research dataset | GFZ Data Services - ERNIE', false);
    });

    test('can access draft with valid preview token', function () {
        config([
            'portal_map.basemap_style_url' => ' ',
            'portal_map.landing_page_dark_style_url' => 'https://maps.example.test/dark',
        ]);
        $landingPage = LandingPage::factory()
            ->draft()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'draft-preview-test',
                'template' => 'default_gfz',
            ]);

        $response = $this->get(landingPageUrl($landingPage, $landingPage->preview_token));

        $response->assertStatus(200)
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('isPreview', true)
                ->where('mapConfig.basemap.styleUrl', '')
                ->where('mapConfig.basemap.darkStyleUrl', '')
            );
    });

    test('cannot access draft with invalid preview token', function () {
        $landingPage = LandingPage::factory()
            ->draft()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'invalid-token-test',
            ]);

        $response = $this->get(landingPageUrl($landingPage, 'invalid-token'));

        $response->assertStatus(403);
    });

    test('ignores preview query parameters for published pages', function () {
        config([
            'bot_protection.enabled' => true,
            'bot_protection.landing_cache_ttl' => 600,
        ]);
        Cache::flush();

        Title::factory()->for($this->resource)->create([
            'value' => 'Published query dataset',
        ]);
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'published-preview-test',
                'ftp_url' => 'https://downloads.example.org/published.zip',
                'view_count' => 0,
            ]);

        $response = $this->get(landingPageUrl($landingPage, 'irrelevant-token'));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('documentTitle', 'Published query dataset | GFZ Data Services')
                ->where('isPreview', false)
                ->where('landingPage.tracked_ftp_url', route('landing-page.download.primary', ['landingPage' => $landingPage->id]))
                ->has('metadataLinks')
            )
            ->assertSee('<title inertia>Published query dataset | GFZ Data Services</title>', false)
            ->assertSee('<script type="application/ld+json">', false)
            ->assertDontSee('name="robots"', false)
            ->assertDontSee('Preview: Published query dataset', false);

        expect($landingPage->fresh()->view_count)->toBe(1)
            ->and(landingPageDailyViewCount($landingPage))->toBe(1)
            ->and(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has(
                CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id),
            ))->toBeTrue();
    });
});

describe('Landing Page Caching', function () {
    test('draft previews are not cached (no cache key created)', function () {
        $landingPage = LandingPage::factory()
            ->draft()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'draft-cache-test',
            ]);

        $this->get(landingPageUrl($landingPage, $landingPage->preview_token));

        expect(Cache::has("landing_page.{$this->resource->id}"))->toBeFalse();
    });

    test('published pages return fresh data when bot protection cache is disabled', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'cached-response-test',
            ]);

        // Expected cache keys if caching were implemented
        $semanticCacheKey = "landing-page.{$landingPage->doi_prefix}.{$landingPage->slug}";
        $resourceIdCacheKey = "landing-page.{$this->resource->id}";

        // First request
        $response1 = $this->get(landingPageUrl($landingPage));
        $response1->assertStatus(200);

        // Verify no legacy cache keys were created while the new cache is disabled
        expect(Cache::has($semanticCacheKey))->toBeFalse(
            "Expected legacy semantic cache key '{$semanticCacheKey}' to not exist"
        );
        expect(Cache::has($resourceIdCacheKey))->toBeFalse(
            "Expected legacy resource ID cache key '{$resourceIdCacheKey}' to not exist"
        );

        // Modify landing page
        $landingPage->update(['ftp_url' => 'https://new-url.com']);

        // Second request - should reflect the change because caching is disabled
        $response2 = $this->get(landingPageUrl($landingPage));
        $response2->assertStatus(200);

        // Still no legacy caching after the second request
        expect(Cache::has($semanticCacheKey))->toBeFalse();
        expect(Cache::has($resourceIdCacheKey))->toBeFalse();
    });

    test('cache respects template changes', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'template-change-cache-test',
                'template' => 'default_gfz',
            ]);

        // Access the page
        $this->get(landingPageUrl($landingPage));

        // Change template (this should invalidate the cache)
        $landingPage->update(['template' => 'minimal']);

        // Access again - should show the new template (not cached old version)
        $response = $this->get(landingPageUrl($landingPage));
        $response->assertStatus(200);

        // Note: Published landing pages cannot be unpublished because DOIs are persistent
        // and must always resolve to a valid landing page
    });

    test('published landing page render data is cached and invalidated after landing page updates', function () {
        config([
            'bot_protection.enabled' => true,
            'bot_protection.landing_cache_ttl' => 600,
        ]);

        Cache::flush();

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'render-cache-test',
                'template' => 'default_gfz',
                'ftp_url' => 'https://data.gfz.de/old.zip',
            ]);

        $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page->where('landingPage.ftp_url', 'https://data.gfz.de/old.zip'));

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeTrue();

        $landingPage->update(['ftp_url' => 'https://data.gfz.de/new.zip']);

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has($cacheKey))->toBeFalse();

        $landingPage->refresh();

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page->where('landingPage.ftp_url', 'https://data.gfz.de/new.zip'));
    });

    test('ignores a legacy unversioned render payload and caches complete head data under the versioned key', function () {
        config([
            'bot_protection.enabled' => true,
            'bot_protection.landing_cache_ttl' => 600,
        ]);

        Cache::flush();

        Title::factory()->for($this->resource)->create([
            'value' => 'Cached document title',
        ]);

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'legacy-render-cache-test',
                'template' => 'default_gfz',
            ]);

        $tags = CacheKey::LANDING_PAGE_RENDER_DATA->tags();
        $legacyKey = "landing_pages:render_data:{$landingPage->id}";
        $versionedKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id);

        Cache::tags($tags)->put($legacyKey, [
            'template' => 'default_gfz',
            'props' => [
                'resource' => [],
                'landingPage' => [],
            ],
        ], 600);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->has('citationStyles', 5)
                ->where('citationStyles.0.id', 'apa-7')
                ->where('documentTitle', 'Cached document title | GFZ Data Services')
            );

        expect(Cache::tags($tags)->has($legacyKey))->toBeTrue()
            ->and(Cache::tags($tags)->has($versionedKey))->toBeTrue();
    });

    test('draft preview token requests are not stored in the public render cache', function () {
        config([
            'bot_protection.enabled' => true,
            'bot_protection.landing_cache_ttl' => 600,
        ]);

        Cache::flush();

        $landingPage = LandingPage::factory()
            ->draft()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'preview-cache-test',
            ]);

        $this->get(landingPageUrl($landingPage, $landingPage->preview_token))->assertOk();

        expect(Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags())->has(
            CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPage->id),
        ))->toBeFalse();
    });
});

describe('View Counter', function () {
    test('increments view count for published pages', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'view-count-test',
                'view_count' => 0,
            ]);

        $this->get(landingPageUrl($landingPage));

        expect($landingPage->fresh()->view_count)->toBe(1);
        expect(landingPageDailyViewCount($landingPage))->toBe(1);
    });

    test('does not increment view count for draft previews', function () {
        $landingPage = LandingPage::factory()
            ->draft()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'draft-view-count-test',
                'view_count' => 0,
            ]);

        $this->get(landingPageUrl($landingPage, $landingPage->preview_token));

        expect($landingPage->fresh()->view_count)->toBe(0);
        expect(landingPageDailyViewCount($landingPage))->toBeNull();
    });

    test('increments view count for repeated requests when bot protection is disabled', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'multiple-view-test',
                'view_count' => 0,
            ]);

        // First request
        $this->get(landingPageUrl($landingPage));
        expect($landingPage->fresh()->view_count)->toBe(1);
        expect(landingPageDailyViewCount($landingPage))->toBe(1);

        // Second request
        $this->get(landingPageUrl($landingPage));
        expect($landingPage->fresh()->view_count)->toBe(2);
        expect(landingPageDailyViewCount($landingPage))->toBe(2);
    });

    test('debounces view count per visitor when bot protection is enabled', function () {
        config([
            'bot_protection.enabled' => true,
            'bot_protection.ai_user_agents' => ['GPTBot'],
            'bot_protection.view_count_debounce_seconds' => 3600,
        ]);

        Cache::flush();

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'debounced-view-test',
                'view_count' => 0,
            ]);

        $server = [
            'REMOTE_ADDR' => '203.0.113.30',
            'HTTP_USER_AGENT' => 'Mozilla/5.0',
        ];

        $this->withServerVariables($server)->get(landingPageUrl($landingPage))->assertOk();
        expect($landingPage->fresh()->view_count)->toBe(1);
        expect(landingPageDailyViewCount($landingPage))->toBe(1);

        $this->withServerVariables($server)->get(landingPageUrl($landingPage))->assertOk();
        expect($landingPage->fresh()->view_count)->toBe(1);
        expect(landingPageDailyViewCount($landingPage))->toBe(1);

        $this->withServerVariables([
            'REMOTE_ADDR' => '203.0.113.31',
            'HTTP_USER_AGENT' => 'Mozilla/5.0',
        ])->get(landingPageUrl($landingPage))->assertOk();
        expect($landingPage->fresh()->view_count)->toBe(2);
        expect(landingPageDailyViewCount($landingPage))->toBe(2);
    });

    test('does not count known ai bot landing page views when bot protection is enabled', function () {
        config([
            'bot_protection.enabled' => true,
            'bot_protection.ai_user_agents' => ['GPTBot'],
            'bot_protection.limits.ai_bot_public_per_minute' => 10,
        ]);

        Cache::flush();

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'ai-bot-view-test',
                'view_count' => 0,
            ]);

        $this->withServerVariables([
            'REMOTE_ADDR' => '203.0.113.40',
            'HTTP_USER_AGENT' => 'GPTBot',
        ])->get(landingPageUrl($landingPage))->assertOk();

        expect($landingPage->fresh()->view_count)->toBe(0);
        expect(landingPageDailyViewCount($landingPage))->toBeNull();
    });
});

describe('Resource Data Loading', function () {
    test('loads all required resource relationships', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'resource-loading-test',
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertInertia(fn ($page) => $page
            ->has('resource')
            ->has('resource.titles')
            ->has('resource.descriptions')
            ->has('resource.funding_references')
            ->has('resource.related_identifiers')
        );
    });

    test('resolves data publication team availability outside the cached landing page payload', function () {
        Cache::flush();
        config(['mail.landing_page_contact_cc' => 'datapub@example.test']);

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'team-recipient-availability',
            ]);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('hasDataPublicationTeamRecipient', true)
            );

        config(['mail.landing_page_contact_cc' => '']);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('hasDataPublicationTeamRecipient', false)
            );
    });
});

describe('Tracked Download URLs', function () {
    test('published landing pages expose tracked download URLs in the public payload', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'tracked-downloads-test',
                'ftp_url' => 'https://downloads.example.org/dataset.zip',
                'primary_download_label' => 'Download dataset package',
            ]);

        $file = $landingPage->files()->create([
            'url' => 'https://downloads.example.org/supplement.csv',
            'label' => 'Supplementary table',
            'position' => 0,
        ]);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('landingPage.ftp_url', 'https://downloads.example.org/dataset.zip')
                ->where('landingPage.primary_download_label', 'Download dataset package')
                ->where('landingPage.tracked_ftp_url', route('landing-page.download.primary', ['landingPage' => $landingPage->id]))
                ->where('landingPage.files.0.url', 'https://downloads.example.org/supplement.csv')
                ->where('landingPage.files.0.label', 'Supplementary table')
                ->where('landingPage.files.0.tracked_url', route('landing-page.download.file', ['landingPage' => $landingPage->id, 'landingPageFile' => $file->id]))
            );
    });

    test('published landing pages hide download payloads when downloads are unavailable', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->downloadsUnavailable()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'downloads-unavailable-test',
                'ftp_url' => 'https://downloads.example.org/dataset.zip',
                'primary_download_label' => 'Hidden download',
            ]);

        $landingPage->files()->create([
            'url' => 'https://downloads.example.org/supplement.csv',
            'position' => 0,
        ]);
        $landingPage->links()->create([
            'url' => 'https://example.org/supporting-repository',
            'label' => 'Supporting repository',
            'position' => 0,
        ]);
        $right = Right::factory()->create([
            'identifier' => 'CC-BY-NC-4.0',
            'name' => 'Creative Commons Attribution Non Commercial 4.0 International',
            'uri' => 'https://spdx.org/licenses/CC-BY-NC-4.0.html',
            'scheme_uri' => 'https://spdx.org/licenses/',
        ]);
        $linkedRight = ResourceRight::create([
            'resource_id' => $this->resource->id,
            'rights_id' => $right->id,
            'rights_text' => 'Creative Commons Attribution-NonCommercial 4.0 International',
        ]);
        $rawRight = ResourceRight::create([
            'resource_id' => $this->resource->id,
            'rights_text' => 'Software source access requires individual permission.',
            'rights_uri' => 'https://example.org/software-rights',
        ]);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->where('landingPage.downloads_unavailable', true)
                ->where('landingPage.ftp_url', null)
                ->where('landingPage.tracked_ftp_url', null)
                ->where('landingPage.primary_download_label', null)
                ->where('landingPage.files', [])
                ->where('landingPage.links', [])
                ->where('resource.licenses.0.resource_right_id', $linkedRight->id)
                ->where('resource.licenses.0.spdx_id', 'CC-BY-NC-4.0')
                ->where('resource.licenses.0.source', 'catalog')
                ->where('resource.licenses.1.resource_right_id', $rawRight->id)
                ->where('resource.licenses.1.name', 'Software source access requires individual permission.')
                ->where('resource.licenses.1.reference', 'https://example.org/software-rights')
                ->where('resource.licenses.1.source', 'raw')
            );

        expect($landingPage->fresh()->ftp_url)->toBe('https://downloads.example.org/dataset.zip')
            ->and($landingPage->fresh()->files)->toHaveCount(1)
            ->and($landingPage->fresh()->links)->toHaveCount(1);
    });

    test('preview payloads do not expose tracked download URLs', function () {
        $landingPage = LandingPage::factory()
            ->draft()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'tracked-download-preview-test',
                'ftp_url' => 'https://downloads.example.org/dataset.zip',
            ]);

        $landingPage->files()->create([
            'url' => 'https://downloads.example.org/supplement.csv',
            'position' => 0,
        ]);

        $this->get(landingPageUrl($landingPage, $landingPage->preview_token))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->missing('landingPage.tracked_ftp_url')
                ->missing('landingPage.files.0.tracked_url')
            );
    });

    test('tracked download helper clears malformed file payloads and omits blank primary download urls', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'tracked-download-helper-test',
            ]);

        $result = invokeLandingPagePublicControllerHelper('attachTrackedDownloadUrls', [
            'ftp_url' => '   ',
            'files' => 'invalid-payload',
        ], $landingPage);

        expect($result['tracked_ftp_url'])->toBeNull()
            ->and($result['files'])->toBe([]);
    });

    test('tracked download helper leaves malformed file entries untouched', function () {
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'tracked-download-helper-invalid-file-test',
                'ftp_url' => 'https://downloads.example.org/dataset.zip',
            ]);

        $result = invokeLandingPagePublicControllerHelper('attachTrackedDownloadUrls', [
            'ftp_url' => 'https://downloads.example.org/dataset.zip',
            'files' => [
                'plain-string',
                ['id' => 'not-numeric', 'url' => 'https://downloads.example.org/ignored.zip'],
                ['id' => 42, 'url' => 'https://downloads.example.org/tracked.zip'],
            ],
        ], $landingPage);

        expect($result['files'][0])->toBe('plain-string')
            ->and($result['files'][1])->toBe([
                'id' => 'not-numeric',
                'url' => 'https://downloads.example.org/ignored.zip',
            ])
            ->and($result['files'][2]['tracked_url'])->toBe(route('landing-page.download.file', [
                'landingPage' => $landingPage->id,
                'landingPageFile' => 42,
            ]));
    });
});

describe('External Landing Page Redirect', function () {
    test('published external landing page returns 301 redirect', function () {
        $domain = LandingPageDomain::factory()->withDomain('https://geofon.gfz.de/')->create();

        $landingPage = LandingPage::factory()
            ->published()
            ->external()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'external-redirect-test',
                'external_domain_id' => $domain->id,
                'external_path' => 'doi/network/GE1',
            ]);

        // Use getPublicPath() since public_url returns the external URL for external pages
        $response = $this->get($landingPage->getPublicPath());

        $response->assertRedirect('https://geofon.gfz.de/doi/network/GE1');
        $response->assertStatus(301);
    });

    test('external redirect increments view count for published pages', function () {
        $domain = LandingPageDomain::factory()->create();

        $landingPage = LandingPage::factory()
            ->published()
            ->external()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'external-views-test',
                'external_domain_id' => $domain->id,
                'external_path' => 'test/path',
                'view_count' => 0,
            ]);

        $this->get($landingPage->getPublicPath());

        expect($landingPage->fresh()->view_count)->toBe(1);
        expect(landingPageDailyViewCount($landingPage))->toBe(1);
    });

    test('external draft is not accessible without preview token', function () {
        $domain = LandingPageDomain::factory()->create();

        $landingPage = LandingPage::factory()
            ->draft()
            ->external()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'external-draft-test',
                'external_domain_id' => $domain->id,
                'external_path' => 'test/path',
            ]);

        $response = $this->get($landingPage->getPublicPath());

        $response->assertStatus(404);
    });

    test('external draft redirects with valid preview token', function () {
        $domain = LandingPageDomain::factory()->withDomain('https://data.gfz.de/')->create();

        $landingPage = LandingPage::factory()
            ->draft()
            ->external()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'external-preview-test',
                'external_domain_id' => $domain->id,
                'external_path' => 'dataset/preview',
            ]);

        $response = $this->get($landingPage->getPublicPath().'?preview='.$landingPage->preview_token);

        $response->assertRedirect('https://data.gfz.de/dataset/preview');
        // Draft previews use temporary redirect (302) to avoid browser caching
        $response->assertStatus(302);
    });

    test('published external page ignores preview query and uses permanent redirect', function () {
        $domain = LandingPageDomain::factory()->withDomain('https://data.gfz.de/')->create();

        $landingPage = LandingPage::factory()
            ->published()
            ->external()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'external-published-preview-test',
                'external_domain_id' => $domain->id,
                'external_path' => 'dataset/published',
                'view_count' => 0,
            ]);

        $response = $this->get($landingPage->getPublicPath().'?preview=irrelevant-token');

        $response->assertRedirect('https://data.gfz.de/dataset/published');
        $response->assertStatus(301);

        expect($landingPage->fresh()->view_count)->toBe(1)
            ->and(landingPageDailyViewCount($landingPage))->toBe(1);
    });

    test('external draft does not increment view count with preview token', function () {
        $domain = LandingPageDomain::factory()->create();

        $landingPage = LandingPage::factory()
            ->draft()
            ->external()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'external-no-views-test',
                'external_domain_id' => $domain->id,
                'external_path' => 'test/path',
                'view_count' => 0,
            ]);

        $this->get($landingPage->getPublicPath().'?preview='.$landingPage->preview_token);

        expect($landingPage->fresh()->view_count)->toBe(0);
    });

    test('external landing page strips leading slash from path', function () {
        $domain = LandingPageDomain::factory()->withDomain('https://example.org/')->create();

        $landingPage = LandingPage::factory()
            ->published()
            ->external()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'external-slash-test',
                'external_domain_id' => $domain->id,
                'external_path' => '/leading/slash/path',
            ]);

        $response = $this->get($landingPage->getPublicPath());

        // Should strip the leading slash to avoid double-slash
        $response->assertRedirect('https://example.org/leading/slash/path');
    });
});

describe('Landing Page with Custom Template', function () {
    test('inherits a cross-column Resource layout from the resource community', function () {
        $left = [
            'abstract',
            'methods',
            'licenses',
            'citation',
            'dates',
            'contact',
            'related_work',
            'location',
        ];
        $right = [
            'files',
            'technical_info',
            'series_information',
            'table_of_contents',
            'other',
            'creators',
            'contributors',
            'funders',
            'keywords',
            'metadata_download',
        ];
        $template = LandingPageTemplate::factory()->create([
            'left_column_order' => $left,
            'right_column_order' => $right,
        ]);
        $community = Community::factory()->create([
            'landing_page_template_id' => $template->id,
        ]);
        $resource = Resource::factory()->create([
            'doi' => '10.5880/test.public.resource.inherited',
            'community_id' => $community->id,
        ]);
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $resource->id,
                'doi_prefix' => '10.5880/test.public.resource.inherited',
                'slug' => 'resource-inherited-cross-column-template',
                'template' => 'default_gfz',
                'landing_page_template_id' => null,
            ]);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('landingPageTemplateSource', 'community')
                ->where('effectiveLandingPageTemplate.id', $template->id)
                ->where('sectionOrder.leftColumn', $left)
                ->where('sectionOrder.rightColumn', [...$right, 'usage'])
            );
    });

    test('inherits a custom Resource template and header logo from the GFZ community', function () {
        $template = LandingPageTemplate::factory()->create([
            'logo_path' => 'landing-page-logos/gfz-resource/header.png',
            'card_titles' => ['dataset_description' => 'Research data'],
            'creator_display_limit' => 17,
        ]);
        $gfz = Community::factory()->create([
            'name' => Community::GFZ_NAME,
            'landing_page_template_id' => $template->id,
        ]);
        $resource = Resource::factory()->create([
            'doi' => '10.5880/test.public.gfz.resource',
            'community_id' => $gfz->id,
        ]);
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $resource->id,
                'doi_prefix' => '10.5880/test.public.gfz.resource',
                'slug' => 'gfz-resource-inherited-template',
                'template' => 'default_gfz',
                'landing_page_template_id' => null,
            ]);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('landingPageTemplateSource', 'community')
                ->where('effectiveLandingPageTemplate.id', $template->id)
                ->where('displayLimits.creators', 17)
                ->where('cardTitles.dataset_description', 'Research data')
                ->missing('igsnFieldLayout')
                ->missing('showMissingValues')
                ->where('customLogoUrl', fn ($url) => str_contains($url, 'landing-page-logos/gfz-resource/header.png'))
            );
    });

    test('inherits a custom IGSN template and header logo from the GFZ community', function () {
        $physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'slug' => 'physical-object', 'is_active' => true]
        );
        $template = LandingPageTemplate::factory()->igsn()->create([
            'card_titles' => ['general' => 'Sample information'],
            'igsn_field_layout' => ['general' => ['purpose']] + IgsnFieldLayout::defaults(),
            'show_missing_values' => false,
            'logo_path' => 'landing-page-logos/gfz-igsn/header.png',
        ]);
        $gfz = Community::factory()->create([
            'name' => Community::GFZ_NAME,
            'igsn_landing_page_template_id' => $template->id,
        ]);
        $resource = Resource::factory()->create([
            'doi' => '10.5880/test.public.gfz.igsn',
            'resource_type_id' => $physicalObjectType->id,
            'community_id' => $gfz->id,
        ]);
        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $resource->id,
                'doi_prefix' => '10.5880/test.public.gfz.igsn',
                'slug' => 'gfz-igsn-inherited-template',
                'template' => 'default_gfz_igsn',
                'landing_page_template_id' => null,
            ]);

        $this->get(landingPageUrl($landingPage))
            ->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz_igsn')
                ->where('landingPageTemplateSource', 'community')
                ->where('effectiveLandingPageTemplate.id', $template->id)
                ->where('cardTitles.general', 'Sample information')
                ->where('igsnFieldLayout.general.0', 'purpose')
                ->where('showMissingValues', false)
                ->where('sectionOrder.hiddenSections', LandingPageTemplate::IGSN_HIDDEN_SECTIONS)
                ->where('customLogoUrl', fn ($url) => str_contains($url, 'landing-page-logos/gfz-igsn/header.png'))
            );
    });

    test('renders landing page with custom template section order and logo', function () {
        $dateType = DateType::factory()->create([
            'name' => 'Hidden Public Date',
            'slug' => 'HiddenPublicDate',
        ]);
        $relationType = RelationType::query()->create([
            'name' => 'Hidden Public Relation',
            'slug' => 'HiddenPublicRelation',
            'is_active' => false,
        ]);
        $template = LandingPageTemplate::factory()->create([
            'created_by' => User::factory()->admin()->create()->id,
            'right_column_order' => ['location', 'abstract', 'methods', 'technical_info', 'series_information', 'table_of_contents', 'other', 'creators', 'contributors', 'funders', 'keywords', 'metadata_download'],
            'left_column_order' => ['contact', 'files', 'model_description', 'related_work'],
            'logo_path' => 'landing-page-logos/test/custom-logo.png',
            'creator_display_limit' => 12,
            'contributor_display_limit' => 34,
            'citation_author_display_limit' => 8,
        ]);
        $template->excludedDateTypes()->attach($dateType->id);
        $template->excludedRelationTypes()->attach($relationType->id);

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'template-test',
                'template' => 'default_gfz',
                'landing_page_template_id' => $template->id,
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->has('sectionOrder', fn ($order) => $order
                    ->has('rightColumn')
                    ->has('leftColumn')
                    ->where('hiddenSections', [])
                )
                ->where('sectionOrder.leftColumn', [
                    'contact',
                    'files',
                    'licenses',
                    'related_work',
                    'dates',
                    'citation',
                ])
                ->where('displayLimits.creators', 12)
                ->where('displayLimits.contributors', 34)
                ->where('displayLimits.citationAuthors', 8)
                ->where('typeVisibility.excludedDateTypes', ['HiddenPublicDate'])
                ->where('typeVisibility.excludedRelationTypes', ['HiddenPublicRelation'])
                ->where('customLogoUrl', fn ($url) => str_contains($url, 'landing-page-logos/test/custom-logo.png'))
            );
    });

    test('renders landing page without custom template (default)', function () {
        LandingPageTemplate::ensureDefaultTemplateExists()->update([
            'creator_display_limit' => 22,
            'contributor_display_limit' => 44,
            'citation_author_display_limit' => 66,
        ]);

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'no-template-test',
                'template' => 'default_gfz',
                'landing_page_template_id' => null,
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->has('sectionOrder.rightColumn')
                ->has('sectionOrder.leftColumn')
                ->where('customLogoUrl', null)
                ->where('cardTitles', null)
                ->missing('igsnFieldLayout')
                ->where('displayLimits.creators', 22)
                ->where('displayLimits.contributors', 44)
                ->where('displayLimits.citationAuthors', 66)
                ->where('typeVisibility.excludedDateTypes', [])
                ->where('typeVisibility.excludedRelationTypes', [])
            );
    });

    test('reads existing default template display limits without normalizing the system template during render', function () {
        Cache::flush();

        $defaultTemplate = LandingPageTemplate::ensureDefaultTemplateExists();
        $originalTimestamp = now()->subHour()->startOfSecond();

        LandingPageTemplate::query()
            ->whereKey($defaultTemplate->id)
            ->update([
                'is_default' => false,
                'creator_display_limit' => 23,
                'contributor_display_limit' => 43,
                'citation_author_display_limit' => 63,
                'updated_at' => $originalTimestamp,
            ]);

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.001',
                'slug' => 'existing-default-template-read-test',
                'template' => 'default_gfz',
                'landing_page_template_id' => null,
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('displayLimits.creators', 23)
                ->where('displayLimits.contributors', 43)
                ->where('displayLimits.citationAuthors', 63)
            );

        $freshDefaultTemplate = $defaultTemplate->fresh();

        expect($freshDefaultTemplate?->is_default)->toBeFalse()
            ->and($freshDefaultTemplate?->updated_at?->equalTo($originalTimestamp))->toBeTrue();
    });

    test('normalizes legacy Physical Object landing pages to the igsn renderer and keeps matching igsn custom templates', function () {
        $physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'slug' => 'physical-object', 'is_active' => true]
        );

        $resource = Resource::factory()->create([
            'doi' => '10.5880/test.public.igsn.001',
            'resource_type_id' => $physicalObjectType->id,
        ]);

        $template = LandingPageTemplate::factory()->igsn()->create([
            'created_by' => User::factory()->admin()->create()->id,
            'right_column_order' => ['location', 'abstract', 'methods', 'technical_info', 'series_information', 'table_of_contents', 'other', 'creators', 'contributors', 'funders', 'keywords', 'metadata_download'],
            'left_column_order' => ['contact', 'general', 'acquisition', 'model_description', 'related_work'],
            'logo_path' => 'landing-page-logos/test/igsn-logo.png',
            'creator_display_limit' => 21,
            'contributor_display_limit' => 31,
            'citation_author_display_limit' => 41,
        ]);
        $domain = LandingPageDomain::factory()->withDomain('https://legacy.example.org/')->create();

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $resource->id,
                'doi_prefix' => '10.5880/test.public.igsn.001',
                'slug' => 'legacy-igsn-template-test',
                'template' => 'default_gfz',
                'landing_page_template_id' => $template->id,
                'ftp_url' => 'https://datapub.gfz-potsdam.de/download/legacy.zip',
                'external_domain_id' => $domain->id,
                'external_path' => 'stale/external/path',
            ]);
        $landingPage->links()->create([
            'url' => 'https://example.org/file.zip',
            'label' => 'Legacy link',
            'position' => 0,
        ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz_igsn')
                ->where('landingPage.template', 'default_gfz_igsn')
                ->where('landingPage.ftp_url', null)
                ->where('landingPage.links', [])
                ->where('landingPage.external_domain_id', null)
                ->where('landingPage.external_path', null)
                ->where('landingPage.external_domain', null)
                ->where('landingPage.external_url', null)
                ->where('landingPage.landing_page_template_id', $template->id)
                ->has('sectionOrder', fn ($order) => $order
                    ->has('rightColumn')
                    ->has('leftColumn')
                    ->has('hiddenSections')
                )
                ->where('displayLimits.creators', 21)
                ->where('displayLimits.contributors', 31)
                ->where('displayLimits.citationAuthors', 41)
                ->where('sectionOrder.hiddenSections', [
                    'igsn_methods',
                    'igsn_drilling',
                    'licenses',
                    'sample_image',
                    'sample_family',
                    'repositories',
                    'map',
                    'dates',
                    'citation',
                ])
                ->where('customLogoUrl', fn ($url) => str_contains($url, 'landing-page-logos/test/igsn-logo.png'))
            );
    });

    test('normalizes legacy igsn custom template left-column order before rendering', function () {
        $physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'slug' => 'physical-object', 'is_active' => true]
        );

        $resource = Resource::factory()->create([
            'doi' => '10.5880/test.public.igsn.001a',
            'resource_type_id' => $physicalObjectType->id,
        ]);

        $template = LandingPageTemplate::factory()->igsn()->create([
            'created_by' => User::factory()->admin()->create()->id,
            'left_column_order' => ['contact', 'files', 'model_description', 'related_work'],
        ]);

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $resource->id,
                'doi_prefix' => '10.5880/test.public.igsn.001a',
                'slug' => 'legacy-igsn-left-order-test',
                'template' => 'default_gfz_igsn',
                'landing_page_template_id' => $template->id,
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz_igsn')
                ->where('landingPage.landing_page_template_id', $template->id)
                ->where('sectionOrder.leftColumn', [
                    'contact',
                    'model_description',
                    'related_work',
                ])
                ->where('sectionOrder.hiddenSections', [
                    'igsn_methods',
                    'igsn_drilling',
                    'licenses',
                    ...LandingPageTemplate::DESCRIPTION_COLUMN_SECTIONS,
                    'keywords',
                    'sample_image',
                    'general',
                    'sample_family',
                    'repositories',
                    'map',
                    'metadata_download',
                    'dates',
                    'citation',
                ])
            );
    });

    test('normalizes legacy Physical Object landing pages and falls back from mismatched resource templates', function () {
        $physicalObjectType = ResourceType::firstOrCreate(
            ['slug' => 'physical-object'],
            ['name' => 'Physical Object', 'slug' => 'physical-object', 'is_active' => true]
        );

        $resource = Resource::factory()->create([
            'doi' => '10.5880/test.public.igsn.002',
            'resource_type_id' => $physicalObjectType->id,
        ]);

        $template = LandingPageTemplate::factory()->create([
            'created_by' => User::factory()->admin()->create()->id,
            'right_column_order' => ['location', 'abstract', 'methods', 'technical_info', 'series_information', 'table_of_contents', 'other', 'creators', 'contributors', 'funders', 'keywords', 'metadata_download'],
            'left_column_order' => ['contact', 'files', 'model_description', 'related_work'],
            'logo_path' => 'landing-page-logos/test/resource-logo.png',
        ]);

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $resource->id,
                'doi_prefix' => '10.5880/test.public.igsn.002',
                'slug' => 'legacy-igsn-mismatch-test',
                'template' => 'default_gfz',
                'landing_page_template_id' => $template->id,
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz_igsn')
                ->where('landingPage.template', 'default_gfz_igsn')
                ->where('landingPage.landing_page_template_id', null)
                ->has('sectionOrder.rightColumn')
                ->has('sectionOrder.leftColumn')
                ->where('customLogoUrl', null)
            );
    });

    test('accepts built-in default template ids as explicit overrides in the public payload', function () {
        $defaultTemplate = LandingPageTemplate::ensureDefaultTemplateExists();

        $landingPage = LandingPage::factory()
            ->published()
            ->create([
                'resource_id' => $this->resource->id,
                'doi_prefix' => '10.5880/test.public.003',
                'slug' => 'default-template-id-test',
                'template' => 'default_gfz',
                'landing_page_template_id' => $defaultTemplate->id,
            ]);

        $response = $this->get(landingPageUrl($landingPage));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('LandingPages/default_gfz')
                ->where('landingPage.landing_page_template_id', $defaultTemplate->id)
                ->has('sectionOrder.rightColumn')
                ->has('sectionOrder.leftColumn')
                ->where('customLogoUrl', null)
            );
    });
});

<?php

declare(strict_types=1);

use App\Enums\PortalScope;
use App\Models\Community;
use App\Models\DescriptionType;
use App\Models\GeoLocation;
use App\Models\LandingPage;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Models\ResourceType;
use App\Models\Subject;
use App\Models\Title;
use App\Models\TitleType;
use App\Services\BotProtection\PortalPageCacheService;
use App\Services\PortalFilterService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Inertia\Inertia;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\withoutVite;

uses(RefreshDatabase::class);

beforeEach(function () {
    withoutVite();

    // Create required lookup data
    $this->datasetType = ResourceType::factory()->create([
        'name' => 'Dataset',
        'slug' => 'dataset',
    ]);

    $this->physicalObjectType = ResourceType::factory()->create([
        'name' => 'PhysicalObject',
        'slug' => 'physical-object',
    ]);

    $this->mainTitleType = TitleType::firstOrCreate(
        ['slug' => 'MainTitle'],
        ['name' => 'Main Title']
    );
});

it('keeps worldwide, regional, and disabled map searches consistent with their counts', function (string $portal) {
    $type = $portal === 'doi' ? $this->datasetType : $this->physicalObjectType;
    $berlin = createPublishedResource($type, 'Berlin');
    $fiji = createPublishedResource($type, 'Fiji');
    createPublishedResource($type, 'No coordinates');
    GeoLocation::factory()->withPoint(13.4, 52.5)->create(['resource_id' => $berlin->id]);
    GeoLocation::factory()->withPoint(178.4, -18.1)->create(['resource_id' => $fiji->id]);

    $worldFingerprint = $this->getJson(route("portal.{$portal}.count"))->assertOk()->json('filter_fingerprint');
    $region = ['north' => 53, 'south' => 52, 'east' => 14, 'west' => 13];
    foreach ([
        [[], true, null],
        [['north' => 90, 'south' => -90, 'east' => 180, 'west' => -180], true, null],
        [['north' => 53], true, null],
        [['map_filter' => '0'], false, null],
        [['map_filter' => '0', ...$region], false, null],
        [$region, true, $berlin->id],
        [['map_filter' => '1', ...$region], true, $berlin->id],
        [['map_filter' => 'false', ...$region], true, $berlin->id],
        [['north' => 0, 'south' => -30, 'east' => -170, 'west' => 170], true, $fiji->id],
    ] as [$params, $enabled, $regionalId]) {
        $page = $this->get(route("portal.{$portal}", $params))->assertOk();
        $props = $page->viewData('page')['props'];
        $fingerprint = $props['pagination']['filter_fingerprint'];
        expect($props['filters']['mapFilterEnabled'])->toBe($enabled);
        if ($regionalId === null) {
            expect($props['filters']['bounds'])->toBeNull()
                ->and($props['resources'])->toHaveCount(3)
                ->and($fingerprint)->toBe($worldFingerprint);
        } else {
            expect(array_column($props['resources'], 'id'))->toBe([$regionalId])
                ->and($fingerprint)->not->toBe($worldFingerprint);
        }

        $this->getJson(route("portal.{$portal}.count", $params))->assertOk()
            ->assertJsonPath('total', count($props['resources']))
            ->assertJsonPath('filter_fingerprint', $fingerprint);
    }

    $this->get(route("portal.{$portal}", ['map_filter' => '0', ...$region]), [
        'X-Inertia' => 'true',
        'X-Inertia-Version' => Inertia::getVersion(),
    ])->assertOk()->assertHeader('X-Inertia', 'true')
        ->assertJsonPath('component', 'portal')
        ->assertJsonPath('props.filters.mapFilterEnabled', false)
        ->assertJsonPath('props.filters.bounds', null);
})->with(['doi', 'igsn']);

it('publishes separate DOI and IGSN portal endpoint families', function () {
    expect(route('portal.doi', absolute: false))->toBe('/doi-search')
        ->and(route('portal.doi.count', absolute: false))->toBe('/doi-search/count')
        ->and(route('portal.doi.free-keyword-suggestions', absolute: false))->toBe('/doi-search/free-keyword-suggestions')
        ->and(route('portal.doi.map', absolute: false))->toBe('/doi-search/map')
        ->and(route('portal.doi.search-analytics', absolute: false))->toBe('/doi-search/search-analytics')
        ->and(route('portal.igsn', absolute: false))->toBe('/igsn-search')
        ->and(route('portal.igsn.count', absolute: false))->toBe('/igsn-search/count')
        ->and(route('portal.igsn.free-keyword-suggestions', absolute: false))->toBe('/igsn-search/free-keyword-suggestions')
        ->and(route('portal.igsn.map', absolute: false))->toBe('/igsn-search/map')
        ->and(route('portal.igsn.search-analytics', absolute: false))->toBe('/igsn-search/search-analytics');

    foreach (['/portal', '/search', '/search/count', '/search/free-keyword-suggestions', '/search/map', '/search/search-analytics'] as $oldPath) {
        $this->get($oldPath)->assertNotFound();
    }
});

describe('Portal Page Display', function () {
    it('displays the portal page', function () {
        $response = $this->get(route('portal.doi'))->assertOk();

        $response->assertInertia(fn (Assert $page) => $page
            ->component('portal')
            ->has('resources')
            ->missing('mapData')
            ->has('pagination')
            ->has('filters')
        );
    });

    it('is accessible without authentication', function () {
        // Portal should be a public page
        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page->component('portal'));
    });

    it('exposes the configured English OpenFreeMap basemap to both portals', function () {
        config([
            'portal_map.max_zoom' => 7,
            'portal_map.basemap_style_url' => 'https://maps.example.test/styles/test-liberty',
        ]);

        foreach ([route('portal.doi'), route('portal.igsn')] as $route) {
            $this->get($route)
                ->assertOk()
                ->assertInertia(fn (Assert $page) => $page
                    ->where('mapConfig.maxZoom', 7)
                    ->where('mapConfig.basemap.provider', 'openfreemap')
                    ->where('mapConfig.basemap.styleUrl', 'https://maps.example.test/styles/test-liberty')
                    ->where('mapConfig.basemap.language', 'en')
                );
        }
    });

    it('exposes a blank basemap style URL as a deterministic frontend error state', function () {
        config(['portal_map.basemap_style_url' => '']);

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('mapConfig.basemap.styleUrl', '')
            );
    });

    it('normalizes a legacy zero map zoom limit for the MapLibre Leaflet adapter', function () {
        config(['portal_map.max_zoom' => 0]);

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('mapConfig.maxZoom', 1)
            );
    });

    it('shares each public quota across portals and isolates browsing from counts, previews and analytics', function () {
        config([
            'bot_protection.enabled' => true,
            'bot_protection.limits.public_portal_per_minute' => 2,
            'bot_protection.limits.public_portal_aux_per_minute' => 1,
        ]);
        $this->freezeTime();
        $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.114', 'HTTP_USER_AGENT' => 'Mozilla/5.0']);

        $this->get('/doi-search')->assertOk()->assertHeader('X-RateLimit-Remaining', '1');
        $this->getJson('/igsn-search/count')->assertOk()->assertHeader('X-RateLimit-Remaining', '0');
        $this->getJson('/doi-search/count?q=core')->assertTooManyRequests()->assertHeader('Retry-After', '60');

        $this->post('/igsn-search/search-analytics', ['search_term' => 'core'])->assertNoContent();
        $this->getJson('/doi-search/resources/1/preview')->assertTooManyRequests();

        $this->get('/igsn-search?page=2')->assertOk()->assertHeader('X-RateLimit-Remaining', '0');
        $this->get('/doi-search?q=core')->assertTooManyRequests()->assertHeader('Retry-After', '60');

        $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.115'])->get('/doi-search')->assertOk();
        $this->travel(61)->seconds();
        $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.114'])->get('/igsn-search?page=2')->assertOk();
        $this->getJson('/doi-search/count')->assertOk();
        $this->post('/doi-search/search-analytics', ['search_term' => 'core'])->assertNoContent();
    });

    it('shares one quota for known ai bots across portal activities without throttling normal visitors on the same ip', function () {
        config([
            'bot_protection.enabled' => true,
            'bot_protection.ai_user_agents' => ['GPTBot'],
            'bot_protection.limits.ai_bot_public_per_minute' => 3,
            'bot_protection.limits.public_portal_per_minute' => 10,
        ]);

        $this->withServerVariables([
            'REMOTE_ADDR' => '203.0.113.10',
            'HTTP_USER_AGENT' => 'GPTBot',
        ])->get('/doi-search')->assertOk()->assertHeader('X-RateLimit-Remaining', '2');
        $this->getJson('/igsn-search/count')->assertOk()->assertHeader('X-RateLimit-Remaining', '1');
        $this->post('/doi-search/search-analytics', ['search_term' => 'core'])->assertNoContent()->assertHeader('X-RateLimit-Remaining', '0');
        $this->getJson('/igsn-search/resources/1/preview')->assertTooManyRequests();
        $this->get('/igsn-search')->assertTooManyRequests();

        $this->withServerVariables([
            'REMOTE_ADDR' => '203.0.113.10',
            'HTTP_USER_AGENT' => 'Mozilla/5.0',
        ])->get(route('portal.doi'))->assertOk();
    });

    it('bypasses public discovery limits for marked Playwright requests outside production', function () {
        config([
            'app.env' => 'testing',
            'bot_protection.enabled' => true,
            'bot_protection.limits.public_portal_per_minute' => 1,
        ]);

        RateLimiter::clear('portal:public:203.0.113.11');

        $playwrightRequest = fn () => $this
            ->withHeader('X-ERNIE-Playwright-Test', '1')
            ->withServerVariables([
                'REMOTE_ADDR' => '203.0.113.11',
                'HTTP_USER_AGENT' => 'Mozilla/5.0',
            ])
            ->get(route('portal.doi'));

        $playwrightRequest()->assertOk();
        $playwrightRequest()->assertOk();

        config(['app.env' => 'production']);
        RateLimiter::clear('portal:public:203.0.113.12');

        $productionRequest = fn () => $this
            ->withHeader('X-ERNIE-Playwright-Test', '1')
            ->withServerVariables([
                'REMOTE_ADDR' => '203.0.113.12',
                'HTTP_USER_AGENT' => 'Mozilla/5.0',
            ])
            ->get(route('portal.doi'));

        $productionRequest()->assertOk();
        $productionRequest()->assertTooManyRequests();
    });
});

describe('Portal Search', function () {
    it('can search by title', function () {
        $resource = createPublishedResource($this->datasetType, 'Earthquake Data Analysis');
        createPublishedResource($this->datasetType, 'Climate Change Study');

        $this->get(route('portal.doi', ['q' => 'Earthquake']))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.query', 'Earthquake')
                ->has('resources', 1)
                ->where('pagination.count_status', 'pending')
            );

        $this->getJson(route('portal.doi.count', ['q' => 'Earthquake']))
            ->assertOk()
            ->assertJsonPath('total', 1)
            ->assertJsonPath('last_page', 1);
    });

    it('can search by DOI', function () {
        $resource = createPublishedResource($this->datasetType, 'Test Dataset');
        $resource->update(['doi' => '10.5880/test.2024.001']);

        $this->get(route('portal.doi', ['q' => '10.5880/test']))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 1)
            );

        $this->getJson(route('portal.doi.count', ['q' => '10.5880/test']))
            ->assertOk()
            ->assertJsonPath('total', 1);
    });

    it('finds a DOI that is entered as a link or with a label', function (string $query) {
        $resource = createPublishedResource($this->datasetType, 'Test Dataset');
        $resource->update(['doi' => '10.83279/Test.2026.001']);
        createPublishedResource($this->datasetType, 'Other Dataset');

        $this->get(route('portal.doi', ['q' => $query]))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.query', $query)
                ->has('resources', 1)
                ->where('resources.0.id', $resource->id)
            );

        $this->getJson(route('portal.doi.count', ['q' => $query]))
            ->assertOk()
            ->assertJsonPath('total', 1);
    })->with([
        'https://doi.org/10.83279/test.2026.001',
        'http://dx.doi.org/10.83279/test.2026.001',
        'https://doi.org/10.83279%2Ftest.2026.001',
        'doi:10.83279/test.2026.001',
        'DOI: 10.83279/test.2026.001',
    ]);

    it('returns empty results for non-matching search', function () {
        createPublishedResource($this->datasetType, 'Real Dataset');

        $this->get(route('portal.doi', ['q' => 'NonExistentTerm12345']))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 0)
            );

        $this->getJson(route('portal.doi.count', ['q' => 'NonExistentTerm12345']))
            ->assertOk()
            ->assertJsonPath('total', 0);
    });
});

describe('Portal Type Filter', function () {
    it('shows only non-physical resources in the DOI portal by default', function () {
        createPublishedResource($this->datasetType, 'Dataset 1');
        createPublishedResource($this->physicalObjectType, 'IGSN Sample 1');

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.type', [])
                ->where('filters.exclude_type', null)
                ->where('portal.kind', 'doi')
                ->where('portal.title', 'Data Portal')
                ->where('portal.showResourceTypeFilter', true)
                ->has('resources', 1)
                ->where('resources.0.isIgsn', false)
                ->where('resourceTypeFacets', fn ($facets) => collect($facets)->doesntContain('slug', 'physical-object'))
            );

        $this->getJson(route('portal.doi.count'))
            ->assertOk()
            ->assertJsonPath('total', 1);
    });

    it('can filter by dataset type only', function () {
        createPublishedResource($this->datasetType, 'Dataset 1');
        createPublishedResource($this->physicalObjectType, 'IGSN Sample 1');

        $this->get(route('portal.doi', ['type' => 'dataset']))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.type', ['dataset'])
                ->has('resources', 1)
            );

        $this->getJson(route('portal.doi.count', ['type' => 'dataset']))
            ->assertOk()
            ->assertJsonPath('total', 1);
    });

    it('does not allow a physical-object query parameter to escape the DOI scope', function () {
        createPublishedResource($this->datasetType, 'Dataset 1');
        createPublishedResource($this->physicalObjectType, 'IGSN Sample 1');

        $this->get(route('portal.doi', ['type' => 'physical-object']))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.type', [])
                ->has('resources', 1)
                ->where('resources.0.isIgsn', false)
            );

        $this->getJson(route('portal.doi.count', ['type' => 'physical-object']))
            ->assertOk()
            ->assertJsonPath('total', 1);
    });

    it('shows only physical samples in the IGSN portal and ignores type filters', function () {
        createPublishedResource($this->datasetType, 'Dataset 1');
        createPublishedResource($this->physicalObjectType, 'IGSN Sample 1');

        $this->get(route('portal.igsn', ['type' => ['dataset']]))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('filters.type', [])
                ->where('filters.exclude_type', null)
                ->where('portal.kind', 'igsn')
                ->where('portal.title', 'IGSN Portal')
                ->where('portal.showResourceTypeFilter', false)
                ->where('resourceTypeFacets', [])
                ->has('resources', 1)
                ->where('resources.0.isIgsn', true)
            );

        $doiCount = $this->getJson(route('portal.doi.count', ['type' => ['dataset']]))
            ->assertOk()
            ->assertJsonPath('total', 1);
        $igsnCount = $this->getJson(route('portal.igsn.count', ['type' => ['dataset']]))
            ->assertOk()
            ->assertJsonPath('total', 1);

        expect($doiCount->json('filter_fingerprint'))->not->toBe($igsnCount->json('filter_fingerprint'));
    });

    it('scopes community facets and counts to each portal', function () {
        $doiCommunity = Community::create(['name' => 'DOI Community']);
        $igsnCommunity = Community::create(['name' => 'IGSN Community']);
        createPublishedResource($this->datasetType, 'Dataset')->update(['community_id' => $doiCommunity->id]);
        createPublishedResource($this->physicalObjectType, 'Sample')->update(['community_id' => $igsnCommunity->id]);

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('communityFacets', 1)
                ->where('communityFacets.0.name', 'DOI Community')
                ->where('communityFacets.0.count', 1)
            );

        $this->get(route('portal.igsn'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('communityFacets', 1)
                ->where('communityFacets.0.name', 'IGSN Community')
                ->where('communityFacets.0.count', 1)
            );
    });
});

describe('Portal Pagination', function () {
    it('paginates results', function () {
        // Create 25 resources (more than default 20 per page)
        for ($i = 1; $i <= 25; $i++) {
            createPublishedResource($this->datasetType, "Dataset {$i}");
        }

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 20)
                ->where('pagination.per_page', 20)
                ->where('pagination.current_page', 1)
                ->where('pagination.last_page', null)
                ->where('pagination.total', null)
                ->where('pagination.has_more', true)
            );

        $this->getJson(route('portal.doi.count'))
            ->assertOk()
            ->assertJsonPath('total', 25)
            ->assertJsonPath('last_page', 2);
    });

    it('can navigate to second page', function () {
        for ($i = 1; $i <= 25; $i++) {
            createPublishedResource($this->datasetType, "Dataset {$i}");
        }

        $this->get(route('portal.doi', ['page' => 2]))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 5)
                ->where('pagination.current_page', 2)
            );
    });

    it('opens the last page of the search for a page number that is too high', function (string $portal) {
        $type = $portal === 'doi' ? $this->datasetType : $this->physicalObjectType;
        foreach (range(1, 40) as $index) {
            createPublishedResource($type, "Basalt {$index}");
        }
        foreach (range(1, 5) as $index) {
            createPublishedResource($type, "Granite {$index}");
        }

        foreach ([['', 20, 45, 3], ['Basalt', 20, 40, 2], ['', 50, 45, 1]] as [$query, $size, $total, $lastPage]) {
            $offset = ($lastPage - 1) * $size;
            // The last two values do not fit into an integer.
            foreach ([(string) ($lastPage + 1), '999', '99999999999999999999', '1e30'] as $requested) {
                $this->get(route("portal.{$portal}", ['q' => $query, 'per_page' => $size, 'page' => $requested]))
                    ->assertOk()
                    ->assertInertia(fn (Assert $page) => $page
                        ->has('resources', $total - $offset)
                        ->where('pagination.current_page', $lastPage)
                        ->where('pagination.from', $offset + 1)
                        ->where('pagination.to', $total)
                        ->where('pagination.has_more', false));
            }
        }
    })->with(['doi', 'igsn']);

    it('opens the first page for a page number that is too high if nothing was found', function () {
        createPublishedResource($this->datasetType, 'Basalt');

        $this->get(route('portal.doi', ['q' => 'Granite', 'page' => 999]))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 0)
                ->where('pagination.current_page', 1)
                ->where('pagination.from', 0)
                ->where('pagination.to', 0)
                ->where('pagination.has_more', false));
    });

    it('serves every supported page size with matching page counts and result ranges', function (string $portal) {
        $type = $portal === 'doi' ? $this->datasetType : $this->physicalObjectType;
        foreach (range(1, 121) as $index) {
            createPublishedResource($type, "Pagination resource {$index}");
        }

        $countRoute = "portal.{$portal}.count";
        $fingerprint = $this->getJson(route($countRoute))->assertOk()->json('filter_fingerprint');

        foreach ([20 => 7, 50 => 3, 100 => 2] as $size => $lastPage) {
            $this->get(route("portal.{$portal}", ['per_page' => $size]))
                ->assertOk()
                ->assertInertia(fn (Assert $page) => $page
                    ->has('resources', $size)
                    ->where('pagination.per_page', $size)
                    ->where('pagination.current_page', 1)
                    ->where('pagination.from', 1)
                    ->where('pagination.to', $size)
                    ->where('pagination.has_more', true)
                    ->where('pagination.filter_fingerprint', $fingerprint));

            $this->getJson(route($countRoute, ['per_page' => $size]))
                ->assertOk()
                ->assertJsonPath('total', 121)
                ->assertJsonPath('last_page', $lastPage)
                ->assertJsonPath('filter_fingerprint', $fingerprint);

            $offset = ($lastPage - 1) * $size;
            $this->get(route("portal.{$portal}", ['per_page' => $size, 'page' => $lastPage]))
                ->assertOk()
                ->assertInertia(fn (Assert $page) => $page
                    ->has('resources', 121 - $offset)
                    ->where('pagination.per_page', $size)
                    ->where('pagination.current_page', $lastPage)
                    ->where('pagination.from', $offset + 1)
                    ->where('pagination.to', 121)
                    ->where('pagination.has_more', false));
        }

        $this->withCredentials()->withUnencryptedCookie(PortalFilterService::PAGE_SIZE_COOKIE, '100')
            ->getJson(route($countRoute))->assertOk()->assertJsonPath('last_page', 2);
    })->with(['doi', 'igsn']);

    it('resolves a valid link before the browser preference and safely falls back to the default', function () {
        $url = route('portal.doi');
        $this->withUnencryptedCookie(PortalFilterService::PAGE_SIZE_COOKIE, '50');

        foreach ([
            '' => 50,
            '?per_page=20' => 20,
            '?per_page=100' => 100,
            '?per_page[]=100' => 50,
            '?per_page=0' => 50,
            '?per_page=500' => 50,
            '?per_page=50.0' => 50,
            '?per_page=050' => 50,
        ] as $query => $expected) {
            $this->get($url.$query)->assertOk()->assertInertia(fn (Assert $page) => $page->where('pagination.per_page', $expected));
        }

        $this->withUnencryptedCookie(PortalFilterService::PAGE_SIZE_COOKIE, '49')->get($url)
            ->assertOk()->assertInertia(fn (Assert $page) => $page->where('pagination.per_page', 20));
    });

    it('varies cached portal pages by effective page size and keeps responses private', function () {
        config(['bot_protection.enabled' => true]);
        $url = route('portal.igsn');
        $cache = app(PortalPageCacheService::class);
        $cookieRequest = Request::create($url, 'GET', cookies: [PortalFilterService::PAGE_SIZE_COOKIE => '50']);

        expect($cache->keyForRequest($cookieRequest, PortalScope::IGSN))
            ->toBe($cache->keyForRequest(Request::create($url.'?per_page=50'), PortalScope::IGSN))
            ->not->toBe($cache->keyForRequest(Request::create($url), PortalScope::IGSN));

        foreach (['50' => 50, '100' => 100, 'invalid' => 20] as $cookie => $size) {
            $response = $this->withUnencryptedCookie(PortalFilterService::PAGE_SIZE_COOKIE, (string) $cookie)->get($url)
                ->assertOk()->assertInertia(fn (Assert $page) => $page->where('pagination.per_page', $size));
            expect($response->headers->hasCacheControlDirective('private'))->toBeTrue();
        }

        $response = $this->withCredentials()->getJson(route('portal.igsn.count'))->assertOk();
        expect($response->headers->hasCacheControlDirective('private'))->toBeTrue();
    });
});

describe('Portal Map Bootstrap', function () {
    it('does not embed unbounded map data in the initial page response', function () {
        $resource = createPublishedResource($this->datasetType, 'Geo Dataset');
        GeoLocation::factory()->withPoint(13.4, 52.5)->create(['resource_id' => $resource->id]);

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 1)
                ->missing('mapData')
            );
    });
});

describe('Portal Only Shows Published Resources', function () {
    it('only shows resources with published landing pages', function () {
        // Published resource
        $publishedResource = createPublishedResource($this->datasetType, 'Published Dataset');

        // Unpublished resource (no landing page)
        $unpublishedResource = Resource::factory()->create([
            'resource_type_id' => $this->datasetType->id,
            'publication_year' => 2024,
        ]);
        Title::factory()->create([
            'resource_id' => $unpublishedResource->id,
            'title_type_id' => $this->mainTitleType->id,
            'value' => 'Unpublished Dataset',
        ]);

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 1)
            );
    });

    it('excludes resources with unpublished landing pages', function () {
        // Published
        createPublishedResource($this->datasetType, 'Published');

        // Has landing page but not published
        $draftResource = Resource::factory()->create([
            'resource_type_id' => $this->datasetType->id,
            'publication_year' => 2024,
        ]);
        Title::factory()->create([
            'resource_id' => $draftResource->id,
            'title_type_id' => $this->mainTitleType->id,
            'value' => 'Draft Resource',
        ]);
        LandingPage::factory()->create([
            'resource_id' => $draftResource->id,
            'is_published' => false,
        ]);

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 1)
            );
    });
});

describe('Portal Resource Transformation', function () {
    it('includes correct resource data', function () {
        $resource = createPublishedResource($this->datasetType, 'Test Dataset');
        $resource->update(['doi' => '10.5880/test.2024.001', 'publication_year' => 2024]);

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 1)
                ->where('resources.0.title', 'Test Dataset')
                ->where('resources.0.doi', '10.5880/test.2024.001')
                ->missing('resources.0.abstract')
                ->where('resources.0.year', 2024)
                ->where('resources.0.resourceType', 'Dataset')
                ->where('resources.0.isIgsn', false)
            );
    });

    it('keeps abstracts out of the initial result payload', function () {
        $resource = createPublishedResource($this->datasetType, 'Test Dataset');
        $abstractType = DescriptionType::firstOrCreate(
            ['slug' => 'Abstract'],
            ['name' => 'Abstract']
        );

        $resource->descriptions()->create([
            'description_type_id' => $abstractType->id,
            'value' => 'A concise abstract for portal preview testing.',
        ]);

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->missing('resources.0.abstract')
            );
    });

    it('marks a PhysicalObject as an IGSN in the portal results', function () {
        createPublishedResource($this->physicalObjectType, 'Sample');

        $this->get(route('portal.igsn'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->where('resources.0.isIgsn', true)
                ->where('resources.0.resourceType', 'PhysicalObject')
            );
    });

    it('includes creator information', function () {
        $resource = createPublishedResource($this->datasetType, 'Test Dataset');

        $person = Person::factory()->create([
            'family_name' => 'Smith',
            'given_name' => 'John',
        ]);

        ResourceCreator::factory()->create([
            'resource_id' => $resource->id,
            'creatorable_type' => Person::class,
            'creatorable_id' => $person->id,
            'position' => 1,
        ]);

        $this->get(route('portal.doi'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources.0.creators', 1)
                ->where('resources.0.creators.0.name', 'Smith')
                ->where('resources.0.creators.0.givenName', 'John')
            );
    });

    it('finds a legacy MSL subject only in its exact source category', function () {
        $matching = createPublishedResource($this->datasetType, 'Legacy MSL match');
        Subject::factory()->create([
            'resource_id' => $matching->id,
            'value' => 'lava flow',
            'subject_scheme' => 'EPOS WP16 Analogue Geologic Structure',
            'value_uri' => null,
        ]);
        $differentCategory = createPublishedResource($this->datasetType, 'Different category');
        Subject::factory()->create([
            'resource_id' => $differentCategory->id,
            'value' => 'lava flow',
            'subject_scheme' => 'EPOS WP16 Rock Physics Geologic Structure',
            'value_uri' => null,
        ]);

        $selection = 'EPOS WP16 Analogue Geologic Structure::lava flow';
        $this->get(route('portal.doi', ['thesaurus_keywords' => [$selection]]))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->has('resources', 1)
                ->where('resources.0.id', $matching->id)
                ->where('filters.thesaurusKeywords', [$selection])
            );
    });
});

/**
 * Helper function to create a published resource with a landing page.
 */
function createPublishedResource(ResourceType $type, string $title): Resource
{
    $mainTitleType = TitleType::firstOrCreate(
        ['slug' => 'MainTitle'],
        ['name' => 'Main Title']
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

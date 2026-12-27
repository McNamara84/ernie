<?php

declare(strict_types=1);

use App\Enums\PortalScope;
use App\Enums\SitemapCategory;
use App\Models\LandingPage;
use App\Models\LandingPageDomain;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Services\FlexibleCacheService;
use App\Services\Sitemap\SitemapService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Testing\TestResponse;

/**
 * Creates a Resource with a landing page and fixes both timestamps, because
 * observers touch resources.updated_at while the landing page is created.
 *
 * @param  array<string, mixed>  $page
 */
function sitemapLandingPage(
    string $doi,
    bool $igsn = false,
    array $page = [],
    ?string $updatedAt = '2026-01-10 08:00:00',
    ?string $publishedAt = '2026-01-05 08:00:00',
): LandingPage {
    $resourceAttributes = ['doi' => $doi];
    if ($igsn) {
        $resourceAttributes['resource_type_id'] = ResourceType::query()->firstOrCreate(
            ['slug' => PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE],
            ['name' => 'Physical Object'],
        )->id;
    }

    $resource = Resource::factory()->create($resourceAttributes);
    $landingPage = LandingPage::factory()->published()->create([
        'resource_id' => $resource->id,
        'doi_prefix' => $doi,
        'slug' => 'dataset-'.$resource->id,
        ...$page,
    ]);

    DB::table('resources')->where('id', $resource->id)->update(['updated_at' => $updatedAt]);
    DB::table('landing_pages')->where('id', $landingPage->id)->update(['published_at' => $publishedAt]);

    return $landingPage->refresh();
}

/**
 * @return list<array{loc: string, lastmod: string|null}>
 */
function sitemapEntries(TestResponse $response): array
{
    $document = new DOMDocument;
    expect($document->loadXML((string) $response->getContent()))->toBeTrue();

    $xpath = new DOMXPath($document);
    $xpath->registerNamespace('s', SitemapService::XML_NAMESPACE);

    $entries = [];
    foreach ($xpath->query('/s:urlset/s:url | /s:sitemapindex/s:sitemap') ?: [] as $node) {
        $loc = $xpath->query('s:loc', $node)?->item(0)?->textContent;
        $lastmod = $xpath->query('s:lastmod', $node)?->item(0)?->textContent;
        $entries[] = ['loc' => (string) $loc, 'lastmod' => $lastmod];
    }

    return $entries;
}

/**
 * @return list<string>
 */
function sitemapLocs(TestResponse $response): array
{
    return array_column(sitemapEntries($response), 'loc');
}

beforeEach(function (): void {
    Cache::flush();
    config([
        'app.url' => 'https://dataservices.example.org',
        'sitemap.enabled' => true,
        'sitemap.cache_ttl' => 3600,
        'sitemap.urls_per_file' => 50000,
        'public_pages.home_enabled' => true,
        'public_pages.find_enabled' => true,
        'public_pages.communities_enabled' => true,
        'public_pages.community_description_enabled' => true,
    ]);
});

describe('sitemap index', function (): void {
    it('references one file per category with absolute URLs from APP_URL', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001');
        sitemapLandingPage('10.60510/ICDP5054EHW1001', igsn: true);

        $response = $this->get('/sitemap.xml');

        $response->assertOk()
            ->assertHeader('Content-Type', 'application/xml; charset=UTF-8')
            ->assertHeader('X-Robots-Tag', 'noindex')
            ->assertHeader('X-Content-Type-Options', 'nosniff');

        expect($response->getContent())->toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
            ->and(sitemapLocs($response))->toBe([
                'https://dataservices.example.org/sitemaps/static-1.xml',
                'https://dataservices.example.org/sitemaps/doi-1.xml',
                'https://dataservices.example.org/sitemaps/igsn-1.xml',
            ]);
    });

    it('is public, cacheable for the configured period and sets no cookies', function (): void {
        config(['sitemap.cache_ttl' => 1800]);

        $response = $this->get('/sitemap.xml');

        $cacheControl = (string) $response->headers->get('Cache-Control');
        expect($cacheControl)->toContain('public')
            ->toContain('max-age=1800')
            ->and($response->headers->getCookies())->toBe([])
            ->and($response->headers->get('ETag'))->not->toBeNull();
    });

    it('answers a conditional request with 304 Not Modified', function (): void {
        $etag = (string) $this->get('/sitemap.xml')->headers->get('ETag');

        $this->get('/sitemap.xml', ['If-None-Match' => $etag])->assertStatus(304);
    });

    it('supports HEAD requests', function (): void {
        $this->call('HEAD', '/sitemap.xml')->assertOk()
            ->assertHeader('Content-Type', 'application/xml; charset=UTF-8');
    });

    it('lists the files without lastmod, because removing a URL does not change the newest date', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001', updatedAt: '2026-02-01 10:00:00');
        sitemapLandingPage('10.60510/ICDP5054EHW1001', igsn: true, updatedAt: '2026-04-01 00:00:00');

        $response = $this->get('/sitemap.xml');

        expect(array_column(sitemapEntries($response), 'lastmod'))->toBe([null, null, null])
            ->and($response->getContent())->not->toContain('<lastmod>');
    });

    it('still lists one file per category when nothing is published', function (): void {
        $response = $this->get('/sitemap.xml');

        expect(sitemapLocs($response))->toHaveCount(3);
        $this->get('/sitemaps/doi-1.xml')->assertOk();
        $this->get('/sitemaps/igsn-1.xml')->assertOk();
        expect(sitemapEntries($this->get('/sitemaps/igsn-1.xml')))->toBe([]);
    });
});

describe('landing page sitemap files', function (): void {
    it('lists published DOI landing pages with their canonical URL', function (): void {
        $page = sitemapLandingPage('10.5880/gfz.2026.001');

        $response = $this->get('/sitemaps/doi-1.xml');

        $response->assertOk()->assertHeader('Content-Type', 'application/xml; charset=UTF-8');
        expect($response->getContent())->toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
            ->and(sitemapEntries($response))->toBe([[
                'loc' => "https://dataservices.example.org/10.5880/gfz.2026.001/{$page->slug}",
                'lastmod' => '2026-01-10T08:00:00Z',
            ]]);
    });

    it('lists a DOI with special characters under the address that ERNIE serves', function (): void {
        $page = sitemapLandingPage('10.5880/a[1]&(s);2:3');
        $locs = sitemapLocs($this->get('/sitemaps/doi-1.xml')->assertOk());

        expect($locs)->toBe([rtrim((string) config('app.url'), '/').$page->getPublicPath()])
            ->and($locs[0])->toContain('/10.5880/a%5B1%5D&(s);2:3/');
        $this->get($page->getPublicPath())->assertOk();
    });

    it('separates IGSN landing pages from DOI landing pages', function (): void {
        $dataset = sitemapLandingPage('10.5880/gfz.2026.001');
        $sample = sitemapLandingPage('10.60510/ICDP5054EHW1001', igsn: true);

        $doiLocs = sitemapLocs($this->get('/sitemaps/doi-1.xml'));
        $igsnLocs = sitemapLocs($this->get('/sitemaps/igsn-1.xml'));

        expect($doiLocs)->toBe(["https://dataservices.example.org/10.5880/gfz.2026.001/{$dataset->slug}"])
            ->and($igsnLocs)->toBe(["https://dataservices.example.org/10.60510/ICDP5054EHW1001/{$sample->slug}"]);
    });

    it('lists a Resource without resource type as a DOI landing page', function (): void {
        $page = sitemapLandingPage('10.5880/gfz.2026.001');
        DB::table('resources')->where('id', $page->resource_id)->update(['resource_type_id' => null]);

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(1)
            ->and(sitemapLocs($this->get('/sitemaps/igsn-1.xml')))->toBe([]);
    });

    it('excludes drafts, tombstones, external pages and pages without DOI', function (): void {
        $listed = sitemapLandingPage('10.5880/gfz.2026.001');
        $draft = sitemapLandingPage('10.5880/gfz.2026.002', page: ['is_published' => false]);
        $tombstone = sitemapLandingPage('10.5880/gfz.2026.003', page: ['is_tombstone' => true]);
        $external = sitemapLandingPage('10.5880/gfz.2026.004', page: [
            'template' => 'external',
            'external_domain_id' => LandingPageDomain::factory()->create()->id,
            'external_path' => 'datasets/42',
        ]);
        $withoutDoiPrefix = sitemapLandingPage('10.5880/gfz.2026.005', page: ['doi_prefix' => null]);
        $withoutResourceDoi = sitemapLandingPage('10.5880/gfz.2026.006');
        DB::table('resources')->where('id', $withoutResourceDoi->resource_id)->update(['doi' => null]);
        Resource::factory()->create(['doi' => '10.5880/gfz.2026.007']);

        $content = (string) $this->get('/sitemaps/doi-1.xml')->getContent();

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toBe([
            "https://dataservices.example.org/10.5880/gfz.2026.001/{$listed->slug}",
        ])
            ->and($content)->not->toContain('preview=')
            ->not->toContain('/draft-')
            ->not->toContain($draft->slug)
            ->not->toContain($tombstone->slug)
            ->not->toContain($external->slug)
            ->not->toContain($withoutDoiPrefix->slug)
            ->not->toContain($withoutResourceDoi->slug)
            ->not->toContain('gfz.2026.007');
    });

    it('skips landing pages whose stored address cannot be reached through the public route', function (): void {
        $valid = sitemapLandingPage('10.5880/gfz.2026.001');
        $invalidDoi = sitemapLandingPage('10.5880/gfz.2026.002');
        $invalidSlug = sitemapLandingPage('10.5880/gfz.2026.003');
        DB::table('landing_pages')->where('id', $invalidDoi->id)->update(['doi_prefix' => '10.5880/with space&more']);
        DB::table('landing_pages')->where('id', $invalidSlug->id)->update(['slug' => 'Upper_Case']);

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toBe([
            "https://dataservices.example.org/10.5880/gfz.2026.001/{$valid->slug}",
        ]);
    });

    it('skips DOI addresses that the landing page controller rejects', function (string $doi): void {
        $valid = sitemapLandingPage('10.5880/gfz.2026.001');
        $rejected = sitemapLandingPage('10.5880/gfz.2026.002');
        DB::table('landing_pages')->where('id', $rejected->id)->update(['doi_prefix' => $doi]);

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toBe([
            "https://dataservices.example.org/10.5880/gfz.2026.001/{$valid->slug}",
        ]);
        // The controller answers 404 for the skipped address as well.
        $this->get("/{$doi}/{$rejected->slug}")->assertNotFound();
    })->with([
        'consecutive slashes' => '10.5880/foo//bar',
        'segment starting with a dot' => '10.5880/.foo',
        'trailing slash' => '10.5880/foo/',
        'dot before a slash' => '10.5880/foo./bar',
    ]);

    it('orders the entries by Resource so that the files stay stable', function (): void {
        $pages = collect(range(1, 4))->map(fn (int $number): LandingPage => sitemapLandingPage("10.5880/gfz.2026.00{$number}"));

        $expected = $pages->sortBy('resource_id')
            ->map(fn (LandingPage $page): string => "https://dataservices.example.org/{$page->doi_prefix}/{$page->slug}")
            ->values()
            ->all();

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toBe($expected);
    });
});

describe('lastmod', function (): void {
    it('uses the publication date when it is newer than the last metadata change', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001', updatedAt: '2026-01-10 08:00:00', publishedAt: '2026-02-20 17:45:30');

        expect(sitemapEntries($this->get('/sitemaps/doi-1.xml'))[0]['lastmod'])->toBe('2026-02-20T17:45:30Z');
    });

    it('uses the last metadata change when it is newer than the publication', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001', updatedAt: '2026-03-01 09:15:00', publishedAt: '2026-02-20 17:45:30');

        expect(sitemapEntries($this->get('/sitemaps/doi-1.xml'))[0]['lastmod'])->toBe('2026-03-01T09:15:00Z');
    });

    it('falls back to the last metadata change when the publication date is missing', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001', updatedAt: '2026-03-01 09:15:00', publishedAt: null);

        expect(sitemapEntries($this->get('/sitemaps/doi-1.xml'))[0]['lastmod'])->toBe('2026-03-01T09:15:00Z');
    });

    it('falls back to the publication date when the metadata change is missing', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001', updatedAt: null, publishedAt: '2026-02-20 17:45:30');

        expect(sitemapEntries($this->get('/sitemaps/doi-1.xml'))[0]['lastmod'])->toBe('2026-02-20T17:45:30Z');
    });

    it('omits lastmod instead of failing when a stored date cannot be read', function (): void {
        $page = sitemapLandingPage('10.5880/gfz.2026.001', publishedAt: null);
        DB::table('resources')->where('id', $page->resource_id)->update(['updated_at' => 'not a date']);

        $response = $this->get('/sitemaps/doi-1.xml')->assertOk();

        expect(sitemapEntries($response))->toBe([[
            'loc' => "https://dataservices.example.org/10.5880/gfz.2026.001/{$page->slug}",
            'lastmod' => null,
        ]]);
    })->skip(fn (): bool => DB::getDriverName() !== 'sqlite', 'MySQL rejects invalid datetimes in strict mode.');

    it('omits lastmod when neither date is known', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001', updatedAt: null, publishedAt: null);

        $response = $this->get('/sitemaps/doi-1.xml');

        expect(sitemapEntries($response)[0]['lastmod'])->toBeNull()
            ->and($response->getContent())->not->toContain('<lastmod>');
    });
});

describe('splitting', function (): void {
    beforeEach(function (): void {
        config(['sitemap.urls_per_file' => 2]);
    });

    it('splits a category into files of the configured size', function (): void {
        $pages = collect(range(1, 5))->map(fn (int $number): LandingPage => sitemapLandingPage(
            "10.5880/gfz.2026.00{$number}",
            updatedAt: "2026-01-0{$number} 00:00:00",
            publishedAt: null,
        ));

        $index = collect(sitemapEntries($this->get('/sitemap.xml')))->keyBy('loc');

        expect($index->keys()->all())->toBe([
            'https://dataservices.example.org/sitemaps/static-1.xml',
            'https://dataservices.example.org/sitemaps/doi-1.xml',
            'https://dataservices.example.org/sitemaps/doi-2.xml',
            'https://dataservices.example.org/sitemaps/doi-3.xml',
            'https://dataservices.example.org/sitemaps/igsn-1.xml',
        ]);

        $locs = [
            ...sitemapLocs($this->get('/sitemaps/doi-1.xml')),
            ...sitemapLocs($this->get('/sitemaps/doi-2.xml')),
            ...sitemapLocs($this->get('/sitemaps/doi-3.xml')),
        ];

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(2)
            ->and(sitemapLocs($this->get('/sitemaps/doi-3.xml')))->toHaveCount(1)
            ->and($locs)->toBe($pages->map(fn (LandingPage $page): string => "https://dataservices.example.org/{$page->doi_prefix}/{$page->slug}")->all());

        $this->get('/sitemaps/doi-4.xml')->assertNotFound();
    });

    it('applies a changed file size at once instead of mixing cached pages', function (): void {
        foreach (range(1, 3) as $number) {
            sitemapLandingPage("10.5880/gfz.2026.00{$number}");
        }
        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(2);

        config(['sitemap.urls_per_file' => 3]);

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(3);
        $this->get('/sitemaps/doi-2.xml')->assertNotFound();
    });

    it('keeps every remaining landing page listed when one is withdrawn during the cache period', function (): void {
        $pages = collect(range(1, 4))->map(fn (int $number): LandingPage => sitemapLandingPage("10.5880/gfz.2026.00{$number}"));
        $url = fn (LandingPage $page): string => "https://dataservices.example.org/{$page->doi_prefix}/{$page->slug}";

        // The index and the first file are cached before a page of the first file is withdrawn.
        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toBe([$url($pages[0]), $url($pages[1])]);
        DB::table('landing_pages')->where('id', $pages[1]->id)->update(['is_published' => false]);

        // Without fixed file contents, the third page would move into the cached first file and disappear.
        expect(sitemapLocs($this->get('/sitemaps/doi-2.xml')))->toBe([$url($pages[2]), $url($pages[3])]);
        $this->get('/sitemaps/doi-3.xml')->assertNotFound();
    });

    it('splits a category before a file would exceed the size limit', function (): void {
        config(['sitemap.urls_per_file' => 50000]);
        // Equal lengths, so every entry has the same size.
        $pages = collect(range(1, 5))->map(fn (int $number): LandingPage => sitemapLandingPage(
            "10.5880/gfz.2026.00{$number}",
            page: ['slug' => "dataset-00{$number}"],
        ));
        $service = app(SitemapService::class);
        $allFive = strlen((string) $service->document(SitemapCategory::DOI, 1));
        config(['sitemap.urls_per_file' => 1]);
        $one = strlen((string) $service->document(SitemapCategory::DOI, 1));
        $entryBytes = intdiv($allFive - $one, 4);
        $overheadBytes = $one - $entryBytes;
        Cache::flush();

        // Room for exactly two entries per file.
        config(['sitemap.urls_per_file' => 50000, 'sitemap.max_bytes' => $overheadBytes + 2 * $entryBytes]);
        Log::spy();

        // The index and the static file are not split; only the DOI files are read here.
        $files = $service->pageCount(SitemapCategory::DOI);
        $locs = [];
        foreach (range(1, $files) as $file) {
            $response = $this->get("/sitemaps/doi-{$file}.xml")->assertOk();
            expect(strlen((string) $response->getContent()))->toBeLessThanOrEqual(config('sitemap.max_bytes'));
            $locs = [...$locs, ...sitemapLocs($response)];
        }

        expect($files)->toBe(3)
            ->and($locs)->toBe($pages->map(fn (LandingPage $page): string => "https://dataservices.example.org/{$page->doi_prefix}/{$page->slug}")->all());
        Log::shouldNotHaveReceived('error');
    });

    it('never allows more than 50 MB per file', function (): void {
        config(['sitemap.max_bytes' => PHP_INT_MAX]);

        expect(app(SitemapService::class)->maxBytesPerFile())->toBe(SitemapService::PROTOCOL_MAX_BYTES);

        config(['sitemap.max_bytes' => 0]);

        expect(app(SitemapService::class)->maxBytesPerFile())->toBe(1);
    });

    it('never uses more than 50,000 URLs per file', function (): void {
        config(['sitemap.urls_per_file' => 1_000_000]);

        expect(app(SitemapService::class)->urlsPerFile())->toBe(SitemapService::PROTOCOL_MAX_URLS);

        config(['sitemap.urls_per_file' => 0]);

        expect(app(SitemapService::class)->urlsPerFile())->toBe(1);
    });
});

describe('static pages', function (): void {
    it('lists the public static pages and the Data Portal entry pages', function (): void {
        expect(sitemapLocs($this->get('/sitemaps/static-1.xml')))->toBe([
            'https://dataservices.example.org/',
            'https://dataservices.example.org/about',
            'https://dataservices.example.org/find',
            'https://dataservices.example.org/communities',
            'https://dataservices.example.org/communities/description',
            'https://dataservices.example.org/doi-search',
            'https://dataservices.example.org/igsn-search',
            'https://dataservices.example.org/oai-pmh/docs',
        ]);
    });

    it('leaves out public pages that are switched off', function (): void {
        config([
            'public_pages.home_enabled' => false,
            'public_pages.find_enabled' => false,
            'public_pages.communities_enabled' => false,
            'public_pages.community_description_enabled' => false,
        ]);

        expect(sitemapLocs($this->get('/sitemaps/static-1.xml')))->toBe([
            'https://dataservices.example.org/about',
            'https://dataservices.example.org/doi-search',
            'https://dataservices.example.org/igsn-search',
            'https://dataservices.example.org/oai-pmh/docs',
        ]);
    });

    it('dates the Data Portal pages by their newest Resource and the other pages by the newest release', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001', updatedAt: '2026-05-01 10:00:00');
        sitemapLandingPage('10.60510/ICDP5054EHW1001', igsn: true, updatedAt: '2026-06-01 11:00:00');

        $changelog = json_decode((string) file_get_contents(resource_path('data/changelog.json')), true, 512, JSON_THROW_ON_ERROR);
        $release = $changelog[0]['date'].'T00:00:00Z';

        $entries = collect(sitemapEntries($this->get('/sitemaps/static-1.xml')))->keyBy('loc');

        expect($entries['https://dataservices.example.org/doi-search']['lastmod'])->toBe('2026-05-01T10:00:00Z')
            ->and($entries['https://dataservices.example.org/igsn-search']['lastmod'])->toBe('2026-06-01T11:00:00Z')
            ->and($entries['https://dataservices.example.org/about']['lastmod'])->toBe($release)
            ->and($entries['https://dataservices.example.org/oai-pmh/docs']['lastmod'])->toBe($release);
    });

    it('lists the Data Portal pages without lastmod while nothing is published', function (): void {
        $entries = collect(sitemapEntries($this->get('/sitemaps/static-1.xml')))->keyBy('loc');

        expect($entries['https://dataservices.example.org/doi-search']['lastmod'])->toBeNull()
            ->and($entries['https://dataservices.example.org/igsn-search']['lastmod'])->toBeNull();
    });

    it('lists static pages without lastmod and warns when the changelog cannot be read', function (string $contents): void {
        $path = tempnam(sys_get_temp_dir(), 'sitemap-changelog-');
        file_put_contents($path, $contents);
        app()->instance(SitemapService::class, new SitemapService(app(FlexibleCacheService::class), $path));
        Log::spy();

        $entries = collect(sitemapEntries($this->get('/sitemaps/static-1.xml')))->keyBy('loc');

        expect($entries['https://dataservices.example.org/about']['lastmod'])->toBeNull();
        Log::shouldHaveReceived('warning')->withArgs(fn (string $message): bool => str_contains($message, 'changelog'))->atLeast()->once();

        unlink($path);
    })->with([
        'invalid JSON' => ['{not json'],
        'empty list' => ['[]'],
        'missing date' => ['[{"version": "9.9.9"}]'],
        'malformed date' => ['[{"version": "9.9.9", "date": "next week"}]'],
    ]);

    it('lists static pages without lastmod when the changelog file is missing', function (): void {
        app()->instance(SitemapService::class, new SitemapService(app(FlexibleCacheService::class), sys_get_temp_dir().'/missing-sitemap-changelog.json'));

        $entries = collect(sitemapEntries($this->get('/sitemaps/static-1.xml')))->keyBy('loc');

        expect($entries['https://dataservices.example.org/about']['lastmod'])->toBeNull();
    });
});

describe('not found', function (): void {
    it('answers 404 for files that do not exist', function (string $path): void {
        $this->get($path)->assertNotFound();
    })->with([
        'unknown category' => '/sitemaps/datasets-1.xml',
        'page zero' => '/sitemaps/doi-0.xml',
        'second static page' => '/sitemaps/static-2.xml',
        'page beyond an empty category' => '/sitemaps/igsn-2.xml',
        'missing page number' => '/sitemaps/doi.xml',
        'non-numeric page' => '/sitemaps/doi-one.xml',
    ]);

    it('returns null for a category page outside the range', function (): void {
        $service = app(SitemapService::class);

        expect($service->document(SitemapCategory::DOI, 0))->toBeNull()
            ->and($service->document(SitemapCategory::DOI, 2))->toBeNull()
            ->and($service->document(SitemapCategory::STATIC, 2))->toBeNull()
            ->and($service->pageCount(SitemapCategory::STATIC))->toBe(1);
    });

    it('answers 404 for the index and every file when the sitemap is disabled', function (): void {
        config(['sitemap.enabled' => false]);

        $this->get('/sitemap.xml')->assertNotFound();
        $this->get('/sitemaps/static-1.xml')->assertNotFound();
        $this->get('/sitemaps/doi-1.xml')->assertNotFound();
    });
});

describe('caching', function (): void {
    it('shows a newly published landing page after the cache period', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001');
        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(1);

        sitemapLandingPage('10.5880/gfz.2026.002');
        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(1);

        $this->travel(3601)->seconds();

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(2);
    });

    it('removes a depublished landing page after the cache period', function (): void {
        $page = sitemapLandingPage('10.5880/gfz.2026.001');
        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(1);

        DB::table('landing_pages')->where('id', $page->id)->update(['is_published' => false]);
        $this->travel(3601)->seconds();

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toBe([]);
    });

    it('lets HTTP caches keep a document only for the rest of the cache period', function (): void {
        $this->freezeTime();
        $this->get('/sitemaps/doi-1.xml')->assertHeader('Cache-Control', 'max-age=3600, public');

        $this->travel(1000)->seconds();

        $this->get('/sitemaps/doi-1.xml')->assertHeader('Cache-Control', 'max-age=2600, public');
        $this->get('/sitemap.xml')->assertHeader('Cache-Control', 'max-age=2600, public');
    });

    it('expires the index together with the files it references', function (): void {
        $this->freezeTime();
        config(['sitemap.urls_per_file' => 1]);
        sitemapLandingPage('10.5880/gfz.2026.001');

        // A file request builds the generation; the index is first requested shortly before it expires.
        $this->get('/sitemaps/doi-1.xml')->assertOk();
        sitemapLandingPage('10.5880/gfz.2026.002');
        $this->travel(3500)->seconds();

        $index = $this->get('/sitemap.xml')->assertHeader('Cache-Control', 'max-age=100, public');
        expect(array_filter(sitemapLocs($index), static fn (string $loc): bool => str_contains($loc, '/sitemaps/doi-')))->toHaveCount(1);
        $this->get('/sitemaps/doi-2.xml')->assertNotFound();

        $this->travel(101)->seconds();

        expect(array_filter(sitemapLocs($this->get('/sitemap.xml')), static fn (string $loc): bool => str_contains($loc, '/sitemaps/doi-')))->toHaveCount(2);
        $this->get('/sitemaps/doi-2.xml')->assertOk();
    });

    it('builds every request anew when caching is turned off', function (): void {
        config(['sitemap.cache_ttl' => 0]);
        sitemapLandingPage('10.5880/gfz.2026.001');
        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(1);

        sitemapLandingPage('10.5880/gfz.2026.002');

        expect(sitemapLocs($this->get('/sitemaps/doi-1.xml')))->toHaveCount(2)
            ->and((string) $this->get('/sitemaps/doi-1.xml')->headers->get('Cache-Control'))->toContain('max-age=0');
    });

    it('builds the cached documents with APP_URL regardless of the request host', function (): void {
        sitemapLandingPage('10.5880/gfz.2026.001');

        // The request goes to localhost; only APP_URL names dataservices.example.org.
        $response = $this->get('/sitemaps/doi-1.xml')->assertOk();

        expect(sitemapLocs($response)[0])->toStartWith('https://dataservices.example.org/10.5880/gfz.2026.001/')
            ->and($response->getContent())->not->toContain('localhost');
    });
});

describe('performance and limits', function (): void {
    it('generates a file with a constant number of queries', function (int $pages): void {
        foreach (range(1, $pages) as $number) {
            sitemapLandingPage(sprintf('10.5880/gfz.2026.%03d', $number));
        }

        DB::flushQueryLog();
        DB::enableQueryLog();
        app(SitemapService::class)->document(SitemapCategory::DOI, 1);
        $queries = count(DB::getQueryLog());
        DB::disableQueryLog();

        // One query per landing page category for the summary, one for the entries of the file.
        expect($queries)->toBe(3);
    })->with([3, 15]);

    it('logs an error when a file exceeds the size limit of the protocol', function (): void {
        config(['sitemap.max_bytes' => 100]);
        sitemapLandingPage('10.5880/gfz.2026.001');
        Log::spy();

        $this->get('/sitemaps/doi-1.xml')->assertOk();

        Log::shouldHaveReceived('error')->withArgs(fn (string $message, array $context): bool => str_contains($message, 'size limit')
            && $context['max_bytes'] === 100
            && $context['urls'] === 1)->once();
    });

    it('rate limits the sitemap routes', function (): void {
        config(['bot_protection.enabled' => true, 'bot_protection.limits.public_sitemap_per_minute' => 2]);

        $this->get('/sitemap.xml')->assertOk();
        $this->get('/sitemaps/static-1.xml')->assertOk();
        $this->get('/sitemaps/doi-1.xml')->assertTooManyRequests();
    });
});

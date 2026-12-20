<?php

declare(strict_types=1);

namespace App\Services\Sitemap;

use App\Enums\CacheKey;
use App\Enums\PortalScope;
use App\Enums\SitemapCategory;
use App\Services\FlexibleCacheService;
use App\Support\LandingPageDoiPrefix;
use Carbon\CarbonImmutable;
use Closure;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;
use XMLWriter;

/**
 * Builds the sitemap index and the sitemap files of the public landing pages
 * according to the sitemaps protocol (https://www.sitemaps.org/protocol.html).
 *
 * A landing page is listed when OAI-PMH would also list it (published, with
 * DOI), it is still available (no tombstone), it is served by ERNIE itself
 * (no external landing page) and the public route accepts its address. Its
 * lastmod is the OAI-PMH datestamp: the later of the last metadata change and
 * the publication of the landing page.
 *
 * All documents belong to one generation: the page boundaries are computed
 * once per cache period, and the index and every file expire together with
 * them, so the index never references files of another generation.
 *
 * @phpstan-type SitemapPage array{offset: int, limit: int, lastmod: string|null}
 * @phpstan-type SitemapGeneration array{generated_at: int, doi: non-empty-list<SitemapPage>, igsn: non-empty-list<SitemapPage>}
 * @phpstan-type SitemapEntry array{loc: string, lastmod: string|null}
 */
final class SitemapService
{
    public const string XML_NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9';

    /** Hard limits of the sitemaps protocol. */
    public const int PROTOCOL_MAX_URLS = 50000;

    public const int PROTOCOL_MAX_BYTES = 50 * 1024 * 1024;

    /** Same definition as the OAI-PMH datestamp (OaiPmhService::effectiveDatestamp()). */
    private const string LASTMOD_SQL = 'CASE WHEN landing_pages.published_at IS NOT NULL'
        .' AND (resources.updated_at IS NULL OR landing_pages.published_at > resources.updated_at)'
        .' THEN landing_pages.published_at ELSE resources.updated_at END';

    /** Same slug pattern as the public landing page route (routes/web.php). */
    private const string SLUG_PATTERN = '~^[a-z0-9-]+$~';

    /** Database datetimes in UTC, the format of the MySQL and SQLite drivers. */
    private const string DATABASE_DATETIME_PATTERN = '/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/';

    private const int LOCK_SECONDS = 120;

    private const int LOCK_WAIT_SECONDS = 30;

    /**
     * Public static pages: route name => config switch that must be true, or null if always public.
     *
     * @var array<string, string|null>
     */
    private const array STATIC_ROUTES = [
        'home' => 'public_pages.home_enabled',
        'about' => null,
        'find' => 'public_pages.find_enabled',
        'communities.index' => 'public_pages.communities_enabled',
        'communities.description' => 'public_pages.community_description_enabled',
        'portal.doi' => null,
        'portal.igsn' => null,
        'oaipmh.docs' => null,
    ];

    public function __construct(
        private readonly FlexibleCacheService $cache,
        private readonly ?string $changelogPath = null,
    ) {}

    public function isEnabled(): bool
    {
        return config()->boolean('sitemap.enabled', true);
    }

    /** Seconds until a change of the published landing pages shows up in the sitemap. */
    public function cacheTtl(): int
    {
        return CacheKey::SITEMAP->ttl();
    }

    /**
     * Seconds that HTTP caches may keep a document: the remaining lifetime of
     * the current generation, so clients never keep it beyond the cache period.
     */
    public function freshnessSeconds(): int
    {
        $ttl = $this->cacheTtl();

        return $ttl <= 0 ? 0 : max(0, min($ttl, $this->generation()['generated_at'] + $ttl - now()->getTimestamp()));
    }

    public function urlsPerFile(): int
    {
        return max(1, min(self::PROTOCOL_MAX_URLS, (int) config('sitemap.urls_per_file', self::PROTOCOL_MAX_URLS)));
    }

    public function maxBytesPerFile(): int
    {
        return max(1, min(self::PROTOCOL_MAX_BYTES, (int) config('sitemap.max_bytes', self::PROTOCOL_MAX_BYTES)));
    }

    /** Absolute URL of the sitemap index, based on APP_URL. */
    public function indexUrl(): string
    {
        return $this->absoluteUrl(route('sitemap.index', [], false));
    }

    /**
     * The sitemap index that references every sitemap file.
     */
    public function index(): string
    {
        $generation = $this->generation();

        return $this->rememberDocument($generation, 'index', function () use ($generation): string {
            $files = [[
                'loc' => $this->fileUrl(SitemapCategory::STATIC, 1),
                'lastmod' => $this->latest(array_column($this->staticEntries($generation), 'lastmod')),
            ]];

            foreach ([SitemapCategory::DOI, SitemapCategory::IGSN] as $category) {
                foreach ($this->pages($generation, $category) as $index => $page) {
                    $files[] = ['loc' => $this->fileUrl($category, $index + 1), 'lastmod' => $page['lastmod']];
                }
            }

            return $this->render('sitemapindex', 'sitemap', $files);
        });
    }

    /**
     * One sitemap file, or null if the category has no such page.
     */
    public function document(SitemapCategory $category, int $page): ?string
    {
        $generation = $this->generation();

        if ($category === SitemapCategory::STATIC) {
            return $page === 1
                ? $this->rememberDocument($generation, 'static-1', fn (): string => $this->render('urlset', 'url', $this->staticEntries($generation)))
                : null;
        }

        $boundaries = $this->pages($generation, $category)[$page - 1] ?? null;
        if ($page < 1 || $boundaries === null) {
            return null;
        }

        return $this->rememberDocument(
            $generation,
            "{$category->value}-{$page}",
            fn (): string => $this->render('urlset', 'url', $this->landingPageEntries($category, $boundaries)),
        );
    }

    public function pageCount(SitemapCategory $category): int
    {
        return $category === SitemapCategory::STATIC ? 1 : count($this->pages($this->generation(), $category));
    }

    /**
     * @param  SitemapGeneration  $generation
     * @return non-empty-list<SitemapPage>
     */
    private function pages(array $generation, SitemapCategory $category): array
    {
        return match ($category) {
            SitemapCategory::IGSN => $generation['igsn'],
            default => $generation['doi'],
        };
    }

    /**
     * The page boundaries of both landing page categories, computed once per cache period.
     *
     * @return SitemapGeneration
     */
    private function generation(): array
    {
        $ttl = $this->cacheTtl();
        $build = fn (): array => [
            SitemapCategory::DOI->value => $this->pageBoundaries(SitemapCategory::DOI),
            SitemapCategory::IGSN->value => $this->pageBoundaries(SitemapCategory::IGSN),
            // Taken after the queries, so the generation never outlives its documents.
            'generated_at' => now()->getTimestamp(),
        ];

        /** @var SitemapGeneration */
        return $this->cache->remember(
            CacheKey::SITEMAP->repository(),
            CacheKey::SITEMAP->key($this->settingsKey().':generation'),
            $ttl,
            $ttl,
            $build,
            self::LOCK_SECONDS,
            self::LOCK_WAIT_SECONDS,
        );
    }

    /**
     * Splits a category into files that stay within both protocol limits: the
     * number of URLs and the size in bytes. A page covers a range of rows of
     * the ordered query; rows that cannot be listed are skipped inside it.
     *
     * @return non-empty-list<SitemapPage>
     */
    private function pageBoundaries(SitemapCategory $category): array
    {
        $perPage = $this->urlsPerFile();
        $maxBytes = $this->maxBytesPerFile();
        $emptyBytes = $this->documentOverheadBytes();

        $pages = [];
        $current = null;
        $position = -1;

        foreach ($this->landingPageQuery($category)->cursor() as $row) {
            $position++;
            $entry = $this->entry($row);
            if ($entry === null) {
                continue;
            }

            $bytes = $this->entryBytes($entry);
            if ($current !== null && ($current['count'] >= $perPage || $maxBytes < $current['bytes'] + $bytes)) {
                $pages[] = $current;
                $current = null;
            }

            $current ??= ['offset' => $position, 'limit' => 0, 'count' => 0, 'bytes' => $emptyBytes, 'lastmod' => null];
            $current['limit'] = $position - $current['offset'] + 1;
            $current['count']++;
            $current['bytes'] += $bytes;
            $current['lastmod'] = $this->latest([$current['lastmod'], $entry['lastmod']]);
        }

        if ($current !== null) {
            $pages[] = $current;
        }

        if ($pages === []) {
            return [['offset' => 0, 'limit' => 0, 'lastmod' => null]];
        }

        return array_map(
            static fn (array $page): array => ['offset' => $page['offset'], 'limit' => $page['limit'], 'lastmod' => $page['lastmod']],
            $pages,
        );
    }

    /**
     * @param  SitemapPage  $page
     * @return list<SitemapEntry>
     */
    private function landingPageEntries(SitemapCategory $category, array $page): array
    {
        if ($page['limit'] === 0) {
            return [];
        }

        $entries = [];
        $rows = $this->landingPageQuery($category)->offset($page['offset'])->limit($page['limit'])->cursor();

        foreach ($rows as $row) {
            $entry = $this->entry($row);
            if ($entry !== null) {
                $entries[] = $entry;
            }
        }

        return $entries;
    }

    /**
     * @return SitemapEntry|null null if the public route would not serve this address
     */
    private function entry(object $row): ?array
    {
        $doi = is_string($row->doi_prefix ?? null) ? $row->doi_prefix : '';
        $slug = is_string($row->slug ?? null) ? $row->slug : '';

        if (! LandingPageDoiPrefix::isValid($doi) || preg_match(self::SLUG_PATTERN, $slug) !== 1) {
            return null;
        }

        return [
            'loc' => $this->absoluteUrl("/{$doi}/{$slug}"),
            'lastmod' => $this->formatLastmod(is_string($row->lastmod ?? null) ? $row->lastmod : null),
        ];
    }

    /**
     * Size of the entry as XMLWriter writes it. The validated address contains
     * no characters that XML escapes, so the size is exact.
     *
     * @param  SitemapEntry  $entry
     */
    private function entryBytes(array $entry): int
    {
        return strlen('<url><loc>'.htmlspecialchars($entry['loc'], ENT_XML1).'</loc>'
            .($entry['lastmod'] === null ? '' : '<lastmod>'.$entry['lastmod'].'</lastmod>')
            .'</url>');
    }

    /**
     * Landing pages that are public, indexable and served by ERNIE, in a stable order.
     */
    private function landingPageQuery(SitemapCategory $category): Builder
    {
        $physicalObject = PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE;

        return DB::table('landing_pages')
            ->join('resources', 'resources.id', '=', 'landing_pages.resource_id')
            ->leftJoin('resource_types', 'resource_types.id', '=', 'resources.resource_type_id')
            ->select(['resources.id', 'landing_pages.doi_prefix', 'landing_pages.slug'])
            ->selectRaw(self::LASTMOD_SQL.' AS lastmod')
            ->where('landing_pages.is_published', true)
            ->where('landing_pages.is_tombstone', false)
            ->where('landing_pages.template', '!=', 'external')
            ->whereNotNull('landing_pages.doi_prefix')
            ->whereNotNull('resources.doi')
            ->when(
                $category === SitemapCategory::IGSN,
                static fn (Builder $query): Builder => $query->where('resource_types.slug', $physicalObject),
                static fn (Builder $query): Builder => $query->where(static fn (Builder $types): Builder => $types
                    ->whereNull('resource_types.slug')
                    ->orWhere('resource_types.slug', '!=', $physicalObject)),
            )
            ->orderBy('resources.id')
            ->orderBy('landing_pages.id');
    }

    /**
     * @param  SitemapGeneration  $generation
     * @return list<SitemapEntry>
     */
    private function staticEntries(array $generation): array
    {
        $release = $this->releaseLastmod();
        $entries = [];

        foreach (self::STATIC_ROUTES as $route => $switch) {
            if ($switch !== null && ! config()->boolean($switch)) {
                continue;
            }

            $lastmod = match ($route) {
                'portal.doi' => $this->latest(array_column($generation['doi'], 'lastmod')),
                'portal.igsn' => $this->latest(array_column($generation['igsn'], 'lastmod')),
                default => $release,
            };

            $entries[] = ['loc' => $this->absoluteUrl(route($route, [], false)), 'lastmod' => $lastmod];
        }

        return $entries;
    }

    /**
     * The pages defined in code change with a release, so their lastmod is the
     * date of the newest changelog entry.
     */
    private function releaseLastmod(): ?string
    {
        $path = $this->changelogPath ?? resource_path('data/changelog.json');

        try {
            $contents = is_readable($path) ? file_get_contents($path) : false;
            $releases = is_string($contents) ? json_decode($contents, true, 512, JSON_THROW_ON_ERROR) : null;
            $date = is_array($releases) && is_array($releases[0] ?? null) ? ($releases[0]['date'] ?? null) : null;

            if (is_string($date) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) === 1) {
                return CarbonImmutable::createFromFormat('!Y-m-d', $date, 'UTC')?->format('Y-m-d\TH:i:s\Z');
            }
        } catch (Throwable) {
            // Logged below; lastmod is optional in the sitemaps protocol.
        }

        Log::warning('Sitemap: the release date of the newest changelog entry could not be read; static pages are listed without lastmod.');

        return null;
    }

    /**
     * Bytes of a non-empty urlset without its entries (declaration, root element).
     */
    private function documentOverheadBytes(): int
    {
        $probe = ['loc' => 'x', 'lastmod' => null];

        return strlen($this->xml('urlset', 'url', [$probe])) - $this->entryBytes($probe);
    }

    /**
     * @param  list<SitemapEntry>  $entries
     */
    private function render(string $root, string $element, array $entries): string
    {
        $xml = $this->xml($root, $element, $entries);

        // Only possible if a single URL is larger than the configured limit.
        $maxBytes = $this->maxBytesPerFile();
        if (strlen($xml) > $maxBytes) {
            Log::error('Sitemap: a sitemap file exceeds the configured size limit.', [
                'bytes' => strlen($xml),
                'max_bytes' => $maxBytes,
                'urls' => count($entries),
            ]);
        }

        return $xml;
    }

    /**
     * @param  list<SitemapEntry>  $entries
     */
    private function xml(string $root, string $element, array $entries): string
    {
        $writer = new XMLWriter;
        $writer->openMemory();
        $writer->startDocument('1.0', 'UTF-8');
        $writer->startElement($root);
        $writer->writeAttribute('xmlns', self::XML_NAMESPACE);

        foreach ($entries as $entry) {
            $writer->startElement($element);
            $writer->writeElement('loc', $entry['loc']);
            if ($entry['lastmod'] !== null) {
                $writer->writeElement('lastmod', $entry['lastmod']);
            }
            $writer->endElement();
        }

        $writer->endElement();
        $writer->endDocument();

        return $writer->outputMemory();
    }

    /**
     * Caches a document of a generation until the generation expires.
     *
     * @param  SitemapGeneration  $generation
     * @param  Closure(): string  $resolver
     */
    private function rememberDocument(array $generation, string $name, Closure $resolver): string
    {
        $ttl = $this->cacheTtl();
        $remaining = $ttl <= 0 ? 0 : max(1, $generation['generated_at'] + $ttl - now()->getTimestamp());

        return $this->cache->remember(
            CacheKey::SITEMAP->repository(),
            CacheKey::SITEMAP->key("{$this->settingsKey()}:{$generation['generated_at']}:{$name}"),
            $remaining,
            $remaining,
            $resolver,
            self::LOCK_SECONDS,
            self::LOCK_WAIT_SECONDS,
        );
    }

    /** Changed limits take effect at once instead of mixing old and new page boundaries. */
    private function settingsKey(): string
    {
        return "{$this->urlsPerFile()}:{$this->maxBytesPerFile()}";
    }

    private function fileUrl(SitemapCategory $category, int $page): string
    {
        return $this->absoluteUrl(route('sitemap.show', ['category' => $category->value, 'page' => $page], false));
    }

    /**
     * URLs are built from APP_URL, never from the request host, because the
     * rendered documents are cached and shared between hosts.
     */
    private function absoluteUrl(string $path): string
    {
        return rtrim((string) config('app.url'), '/').'/'.ltrim($path, '/');
    }

    /**
     * Formatted W3C datetimes compare correctly as strings.
     *
     * @param  list<string|null>  $values
     */
    private function latest(array $values): ?string
    {
        $values = array_filter($values, static fn (?string $value): bool => $value !== null);

        return $values === [] ? null : max($values);
    }

    private function formatLastmod(?string $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }

        // Fast path for the stored UTC format; this runs for every listed landing page.
        if (preg_match(self::DATABASE_DATETIME_PATTERN, $value, $parts) === 1) {
            return "{$parts[1]}T{$parts[2]}Z";
        }

        try {
            return CarbonImmutable::parse($value, 'UTC')->utc()->format('Y-m-d\TH:i:s\Z');
        } catch (Throwable) {
            return null;
        }
    }
}

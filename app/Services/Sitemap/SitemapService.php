<?php

declare(strict_types=1);

namespace App\Services\Sitemap;

use App\Enums\CacheKey;
use App\Enums\PortalScope;
use App\Enums\SitemapCategory;
use App\Services\FlexibleCacheService;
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
 * DOI), it is still available (no tombstone) and it is served by ERNIE itself
 * (no external landing page). Its lastmod is the OAI-PMH datestamp: the later
 * of the last metadata change and the publication of the landing page.
 */
final class SitemapService
{
    public const string XML_NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9';

    /** Hard limit of the sitemaps protocol. */
    public const int PROTOCOL_MAX_URLS = 50000;

    /** Same definition as the OAI-PMH datestamp (OaiPmhService::effectiveDatestamp()). */
    private const string LASTMOD_SQL = 'CASE WHEN landing_pages.published_at IS NOT NULL'
        .' AND (resources.updated_at IS NULL OR landing_pages.published_at > resources.updated_at)'
        .' THEN landing_pages.published_at ELSE resources.updated_at END';

    /** Same patterns as the public landing page route (routes/web.php). */
    private const string DOI_PATTERN = '~^10\.[0-9]+/[a-zA-Z0-9._/-]+$~';

    private const string SLUG_PATTERN = '~^[a-z0-9-]+$~';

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

    public function urlsPerFile(): int
    {
        return max(1, min(self::PROTOCOL_MAX_URLS, (int) config('sitemap.urls_per_file', self::PROTOCOL_MAX_URLS)));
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
        return $this->remember('index', function (): string {
            $summary = $this->summary();
            $files = [[
                'loc' => $this->fileUrl(SitemapCategory::STATIC, 1),
                'lastmod' => $this->latestRaw(array_column($this->staticEntries($summary), 'lastmod')),
            ]];

            foreach ([SitemapCategory::DOI, SitemapCategory::IGSN] as $category) {
                foreach ($summary[$category->value] as $index => $lastmod) {
                    $files[] = [
                        'loc' => $this->fileUrl($category, $index + 1),
                        'lastmod' => $this->formatLastmod($lastmod),
                    ];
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
        if ($page < 1 || $page > $this->pageCount($category)) {
            return null;
        }

        return $this->remember("{$category->value}-{$page}", fn (): string => $category === SitemapCategory::STATIC
            ? $this->render('urlset', 'url', $this->staticEntries($this->summary()))
            : $this->render('urlset', 'url', $this->landingPageEntries($category, $page)));
    }

    public function pageCount(SitemapCategory $category): int
    {
        return match ($category) {
            SitemapCategory::STATIC => 1,
            SitemapCategory::DOI => count($this->summary()['doi']),
            SitemapCategory::IGSN => count($this->summary()['igsn']),
        };
    }

    /**
     * Newest raw lastmod value per sitemap file of each landing page category.
     * An empty category still has one (empty) file, so the index stays stable.
     *
     * @return array{doi: non-empty-list<string|null>, igsn: non-empty-list<string|null>}
     */
    private function summary(): array
    {
        /** @var array{doi: non-empty-list<string|null>, igsn: non-empty-list<string|null>} */
        return $this->remember('summary', fn (): array => [
            SitemapCategory::DOI->value => $this->pageLastmods(SitemapCategory::DOI),
            SitemapCategory::IGSN->value => $this->pageLastmods(SitemapCategory::IGSN),
        ]);
    }

    /**
     * @return non-empty-list<string|null>
     */
    private function pageLastmods(SitemapCategory $category): array
    {
        $perPage = $this->urlsPerFile();
        $pages = [];
        $position = 0;

        $rows = $this->landingPageQuery($category)
            ->select('resources.id')
            ->selectRaw(self::LASTMOD_SQL.' AS lastmod')
            ->cursor();

        foreach ($rows as $row) {
            $page = intdiv($position++, $perPage);
            $lastmod = $this->rawValue($row->lastmod ?? null);
            $current = $pages[$page] ?? null;
            $pages[$page] = $current === null || ($lastmod !== null && $lastmod > $current) ? $lastmod : $current;
        }

        return $pages === [] ? [null] : array_values($pages);
    }

    /**
     * @return list<array{loc: string, lastmod: string|null}>
     */
    private function landingPageEntries(SitemapCategory $category, int $page): array
    {
        $perPage = $this->urlsPerFile();
        $entries = [];

        $rows = $this->landingPageQuery($category)
            ->select(['resources.id', 'landing_pages.doi_prefix', 'landing_pages.slug'])
            ->selectRaw(self::LASTMOD_SQL.' AS lastmod')
            ->offset(($page - 1) * $perPage)
            ->limit($perPage)
            ->cursor();

        foreach ($rows as $row) {
            $doi = (string) $row->doi_prefix;
            $slug = (string) $row->slug;

            // Such a landing page cannot be reached through the public route.
            if (preg_match(self::DOI_PATTERN, $doi) !== 1 || preg_match(self::SLUG_PATTERN, $slug) !== 1) {
                continue;
            }

            $entries[] = [
                'loc' => $this->absoluteUrl("/{$doi}/{$slug}"),
                'lastmod' => $this->formatLastmod($this->rawValue($row->lastmod ?? null)),
            ];
        }

        return $entries;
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
     * @param  array{doi: non-empty-list<string|null>, igsn: non-empty-list<string|null>}  $summary
     * @return list<array{loc: string, lastmod: string|null}>
     */
    private function staticEntries(array $summary): array
    {
        $release = $this->releaseLastmod();
        $entries = [];

        foreach (self::STATIC_ROUTES as $route => $switch) {
            if ($switch !== null && ! config()->boolean($switch)) {
                continue;
            }

            $lastmod = match ($route) {
                'portal.doi' => $this->formatLastmod($this->latestRaw($summary[SitemapCategory::DOI->value])),
                'portal.igsn' => $this->formatLastmod($this->latestRaw($summary[SitemapCategory::IGSN->value])),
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
     * @param  list<array{loc: string, lastmod: string|null}>  $entries
     */
    private function render(string $root, string $element, array $entries): string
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
        $xml = $writer->outputMemory();

        $maxBytes = (int) config('sitemap.max_bytes', 50 * 1024 * 1024);
        if (strlen($xml) > $maxBytes) {
            Log::error('Sitemap: a sitemap file exceeds the size limit of the sitemaps protocol; lower SITEMAP_URLS_PER_FILE.', [
                'bytes' => strlen($xml),
                'max_bytes' => $maxBytes,
                'urls' => count($entries),
            ]);
        }

        return $xml;
    }

    /**
     * @template TValue
     *
     * @param  Closure(): TValue  $resolver
     * @return TValue
     */
    private function remember(string $name, Closure $resolver): mixed
    {
        $ttl = $this->cacheTtl();

        // The file size is part of the key, so a changed SITEMAP_URLS_PER_FILE never mixes old and new pages.
        return $this->cache->remember(
            CacheKey::SITEMAP->repository(),
            CacheKey::SITEMAP->key("{$this->urlsPerFile()}:{$name}"),
            $ttl,
            $ttl,
            $resolver,
            self::LOCK_SECONDS,
            self::LOCK_WAIT_SECONDS,
        );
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
     * Raw database datetimes and formatted W3C datetimes both compare correctly as strings.
     *
     * @param  list<string|null>  $values
     */
    private function latestRaw(array $values): ?string
    {
        $values = array_filter($values, static fn (?string $value): bool => $value !== null);

        return $values === [] ? null : max($values);
    }

    private function rawValue(mixed $value): ?string
    {
        return is_string($value) && $value !== '' ? $value : null;
    }

    private function formatLastmod(?string $value): ?string
    {
        if ($value === null) {
            return null;
        }

        try {
            return CarbonImmutable::parse($value, 'UTC')->utc()->format('Y-m-d\TH:i:s\Z');
        } catch (Throwable) {
            return null;
        }
    }
}

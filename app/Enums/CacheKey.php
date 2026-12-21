<?php

declare(strict_types=1);

namespace App\Enums;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Facades\Cache;

/**
 * Centralized cache key management for the application.
 *
 * This enum provides standardized cache key patterns and TTL values
 * to ensure consistency across the application and prevent cache key conflicts.
 */
enum CacheKey: string
{
    // Resource-related cache keys
    case RESOURCE_LIST = 'resources:list:v2';
    case RESOURCE_DETAIL = 'resources:detail:v2';
    case RESOURCE_COUNT = 'resources:count';
    case RESOURCE_LISTING_COUNT = 'resources:listing_count';
    case RESOURCE_FILTER_OPTIONS = 'resources:filter_options:v2';
    case IGSN_LISTING_COUNT = 'igsns:listing_count';
    case IGSN_LANDING_PAGE_SETUP_PREVIEW = 'igsn:lp-setup';
    case DASHBOARD_METRICS = 'dashboard:metrics';

    // Vocabulary cache keys
    case GCMD_SCIENCE_KEYWORDS = 'vocabularies:gcmd:science_keywords';
    case GCMD_INSTRUMENTS = 'vocabularies:gcmd:instruments';
    case GCMD_PLATFORMS = 'vocabularies:gcmd:platforms';
    case GCMD_PROVIDERS = 'vocabularies:gcmd:providers';
    case MSL_KEYWORDS = 'vocabularies:msl:keywords';
    case MSL_LABORATORIES = 'vocabularies:msl:laboratories';
    case PID4INST_INSTRUMENTS = 'vocabularies:pid4inst:instruments';
    case B2INST_HANDLE = 'b2inst:handle';
    case RAID_PROJECTS = 'vocabularies:raid:projects';
    case CHRONOSTRAT_TIMESCALE = 'vocabularies:chronostrat:timescale';
    case GEMET_THESAURUS = 'vocabularies:gemet:thesaurus';
    case ANALYTICAL_METHODS = 'vocabularies:analytical_methods';
    case EUROSCIVOC = 'vocabularies:euroscivoc';
    case CGI_SIMPLE_LITHOLOGY = 'vocabularies:cgi:simple_lithology';
    case PUBLIC_VOCABULARY_SNAPSHOT = 'vocabularies:public:1.2';

    // ROR affiliation cache keys
    case ROR_AFFILIATION = 'ror:affiliation';

    // ORCID cache keys
    case ORCID_PERSON = 'orcid:person';

    // Editor settings cache key
    case DOCS_EDITOR_SETTINGS = 'docs:editor_settings';

    // Repository-wide editor option usage, independent of resource invalidation
    case EDITOR_DATE_TYPE_USAGE = 'editor:date_type_usage:v1';
    case EDITOR_FORMAT_USAGE = 'editor:resource-format-usage:v1';

    // Portal cache keys
    case PORTAL_FREE_KEYWORD_SUGGESTIONS = 'portal:free_keyword_suggestions';
    case PORTAL_KEYWORD_SUGGESTIONS = 'portal:keyword_suggestions';
    case PORTAL_THESAURUS_FACETS = 'portal:thesaurus_facets:v2';
    case PORTAL_THESAURUS_SUBJECT_INDEX = 'portal:thesaurus_subject_index:v2';
    case PORTAL_TEMPORAL_RANGE = 'portal:temporal_range';
    case PORTAL_RESOURCE_TYPE_FACETS = 'portal:resource_type_facets';
    case PORTAL_COMMUNITY_FACETS = 'portal:community_facets';
    case PORTAL_IGSN_FACETS = 'portal:igsn_facets:v2';
    case PORTAL_PAGE_PAYLOAD = 'portal:page_payload:v2';
    case PORTAL_LISTING_COUNT = 'portal:listing_count';
    case PORTAL_MAP_PAYLOAD = 'portal:map_payload';
    case PORTAL_MAP_EXTENT = 'portal:map_extent';

    // DOI citation cache keys
    case DOI_CITATION = 'doi:citation';
    case CITATION_REVIEW_SNAPSHOT = 'citations:review';
    case CITATION_NATIVE_PAPER = 'citations:native-paper';
    case CITATION_APA_PARTS = 'citations:related-work:apa-7';

    // DataCite REST API metadata cache keys
    case DOI_DATACITE_METADATA = 'doi:datacite_metadata';

    // Citation lookup (Crossref → DataCite fallback)
    case CITATION_LOOKUP = 'citations:lookup';

    // Cache statistics
    case CACHE_STATS = 'system:cache_stats';

    // System metrics collection warning throttle
    case SYSTEM_METRICS_COLLECTION_WARNING = 'system:metrics_collection_warning';

    // Anonymous public traffic deduplication and operational checks
    case PUBLIC_TRAFFIC_VISITOR = 'public-traffic:visitor';
    case PUBLIC_TRAFFIC_HEALTH_PROBE = 'public-traffic:health';
    case PUBLIC_TRAFFIC_WARNING = 'public-traffic:warning';

    // Assistance suggestion counts and filter options
    case ASSISTANCE_TOTAL_PENDING_COUNT = 'assistance:total_pending_count';
    case ASSISTANCE_COMMUNITY_OPTIONS = 'assistance:community_options';

    // Reduced award source payloads; provider locks and cooldowns remain independent.
    case FUNDING_AWARD_URI_SOURCE = 'award-uri:source:v1';

    // Relation correction source metadata (provider and hashed DOI suffixes)
    case RELATION_CORRECTION_RAW = 'relation-correction:raw:v1';
    case RELATION_CORRECTION_SUPPORT = 'relation-correction:support:v1';

    // Assessment summary metrics
    case ASSESSMENT_AVERAGE_SUMMARY = 'assessment:average_summary';

    // F-UJI health check result (short-lived)
    case FUJI_HEALTH_STATUS = 'assessment:fuji_health_status';

    // Persistent assessment run coordination and shared F-UJI request limiting
    case ASSESSMENT_RUN_START_LOCK = 'assessment:run:start';
    case FUJI_ASSESSMENT_LIMITER_HISTORY = 'fuji:assessment:request-history-ms';
    case FUJI_ASSESSMENT_LIMITER_COOLDOWN = 'fuji:assessment:cooldown-until-ms';
    case FUJI_ASSESSMENT_LIMITER_LOCK = 'fuji:assessment:request-limiter-lock';

    // Published landing page render payloads
    case LANDING_PAGE_RENDER_DATA = 'landing_pages:render_data:v26';
    case LANDING_PAGE_SUBJECT_VOCABULARY_REVISION = 'landing_pages:subject_vocabulary_revision';

    // Landing page setup modal download URL suggestions
    case LANDING_PAGE_DOWNLOAD_URL_SUGGESTIONS = 'landing-page.download-url-suggestions:v2';

    // Rendered sitemap documents for search engines
    case SITEMAP = 'sitemap:v1';

    // Import activity deduplication (independent of resource caches)

    /**
     * Get the full cache key with optional suffix.
     *
     * @param  string|int|null  $suffix  Additional identifier (e.g., resource ID, user ID)
     * @return string The complete cache key
     */
    public function key(string|int|null $suffix = null): string
    {
        $baseKey = $this->value;

        if ($suffix !== null) {
            return "{$baseKey}:{$suffix}";
        }

        return $baseKey;
    }

    /**
     * Get the TTL (time-to-live) for this cache key in seconds.
     *
     * @return int The TTL in seconds
     */
    public function ttl(): int
    {
        return match ($this) {
            // Resource listings change frequently - 5 minutes
            self::RESOURCE_LIST, self::RESOURCE_COUNT => 300,
            self::RESOURCE_LISTING_COUNT,
            self::IGSN_LISTING_COUNT => (int) config('listing_performance.internal_count_ttl', 300),
            self::RESOURCE_FILTER_OPTIONS => 300,
            self::DASHBOARD_METRICS => 300,

            // Resource details and IGSN landing page setup previews - 15 minutes
            self::RESOURCE_DETAIL,
            self::IGSN_LANDING_PAGE_SETUP_PREVIEW => 900,

            // Vocabularies rarely change - 24 hours
            self::GCMD_SCIENCE_KEYWORDS,
            self::GCMD_INSTRUMENTS,
            self::GCMD_PLATFORMS,
            self::GCMD_PROVIDERS,
            self::MSL_KEYWORDS,
            self::MSL_LABORATORIES,
            self::PID4INST_INSTRUMENTS,
            self::RAID_PROJECTS,
            self::CHRONOSTRAT_TIMESCALE,
            self::GEMET_THESAURUS,
            self::ANALYTICAL_METHODS,
            self::EUROSCIVOC => 86400,
            self::CGI_SIMPLE_LITHOLOGY => 86400,

            // Handle registration evidence is short-lived; negative results use 60 seconds.
            self::B2INST_HANDLE => max(1, min(3600, (int) config('b2inst.resolver_cache_ttl', 900))),

            // ROR affiliations are relatively stable - 7 days
            self::ROR_AFFILIATION => 604800,

            // ORCID person data - 24 hours
            self::ORCID_PERSON => 86400,

            // Editor settings for docs - 1 hour (settings rarely change)
            self::DOCS_EDITOR_SETTINGS => 3600,

            // Global date type ordering changes slowly - 7 days
            self::EDITOR_DATE_TYPE_USAGE => 604800,

            // Resource format popularity - 1 minute
            self::EDITOR_FORMAT_USAGE => 60,

            // Portal keyword facets - 1 hour
            self::PORTAL_FREE_KEYWORD_SUGGESTIONS,
            self::PORTAL_KEYWORD_SUGGESTIONS,
            self::PORTAL_THESAURUS_FACETS,
            self::PORTAL_THESAURUS_SUBJECT_INDEX => 3600,

            // Portal temporal range - 1 hour (year boundaries change infrequently)
            self::PORTAL_TEMPORAL_RANGE => 3600,

            // Portal resource type facets - 10 minutes
            self::PORTAL_RESOURCE_TYPE_FACETS,
            self::PORTAL_COMMUNITY_FACETS,
            self::PORTAL_IGSN_FACETS => 600,

            // Portal Inertia payloads - very short-lived to absorb crawler bursts
            self::PORTAL_PAGE_PAYLOAD => max(0, (int) config('bot_protection.portal_cache_ttl', 120)),
            self::PORTAL_LISTING_COUNT => (int) config('listing_performance.portal_count_ttl', 120),
            self::PORTAL_MAP_PAYLOAD => max(0, (int) config('portal_map.cache_ttl', 30)),
            self::PORTAL_MAP_EXTENT => max(0, (int) config('portal_map.extent_cache_ttl', 300)),

            // DOI citations and DataCite metadata are relatively stable - 24 hours
            self::DOI_CITATION,
            self::DOI_DATACITE_METADATA,
            self::CITATION_LOOKUP,
            self::CITATION_NATIVE_PAPER,
            self::CITATION_APA_PARTS => 86400,
            self::CITATION_REVIEW_SNAPSHOT => 1800,

            // Cache statistics - 5 minutes
            self::CACHE_STATS => 300,

            // System metrics collection warnings - 1 hour
            self::SYSTEM_METRICS_COLLECTION_WARNING => 3600,

            // Visitor keys use the absolute end of the current UTC hour at their call site.
            // This value is the maximum lifetime and a safe default for other callers.
            self::PUBLIC_TRAFFIC_VISITOR => 3600 + max(
                0,
                (int) config('public_traffic.deduplication_grace_seconds', 300),
            ),

            // Health probes are ephemeral; warning logs are throttled for 1 hour.
            self::PUBLIC_TRAFFIC_HEALTH_PROBE => 10,
            self::PUBLIC_TRAFFIC_WARNING => 3600,

            // Assistance summaries - 2 minutes (invalidated after discovery/review actions)
            self::ASSISTANCE_TOTAL_PENDING_COUNT,
            self::ASSISTANCE_COMMUNITY_OPTIONS => 120,

            self::FUNDING_AWARD_URI_SOURCE => (int) config('funding_award_uri.positive_cache_seconds', 86400),

            // Successful source reads - 24 hours; failed reads use a short retry TTL.
            self::RELATION_CORRECTION_RAW,
            self::RELATION_CORRECTION_SUPPORT => 86400,

            // Assessment average summary - 2 minutes (invalidated on assessment save/delete)
            self::ASSESSMENT_AVERAGE_SUMMARY => 120,

            // F-UJI health check result - 30 seconds (short-lived to reflect quick recovery)
            self::FUJI_HEALTH_STATUS => 30,

            // Coordination keys use explicit lifetimes at their call sites.
            self::ASSESSMENT_RUN_START_LOCK,
            self::FUJI_ASSESSMENT_LIMITER_HISTORY,
            self::FUJI_ASSESSMENT_LIMITER_COOLDOWN,
            self::FUJI_ASSESSMENT_LIMITER_LOCK => 120,

            // Published landing page render data - short-lived and configurable
            self::LANDING_PAGE_RENDER_DATA => max(0, (int) config('bot_protection.landing_cache_ttl', 600)),

            // Snapshot entries, subject vocabulary revisions and download URL suggestions use forever storage.
            // This TTL acts only as a safe default if the enum is reused elsewhere.
            self::PUBLIC_VOCABULARY_SNAPSHOT,
            self::LANDING_PAGE_SUBJECT_VOCABULARY_REVISION,
            self::LANDING_PAGE_DOWNLOAD_URL_SUGGESTIONS => 86400,

            // Sitemaps reflect publications after at most this many seconds - 1 hour by default
            self::SITEMAP => max(0, (int) config('sitemap.cache_ttl', 3600)),

        };
    }

    /**
     * Get cache tags for this key to enable tag-based invalidation.
     *
     * @return array<string> Array of cache tags
     */
    public function tags(string|int|null $suffix = null): array
    {
        return match ($this) {
            self::RESOURCE_LIST,
            self::RESOURCE_DETAIL,
            self::RESOURCE_COUNT => ['resources'],

            self::RESOURCE_LISTING_COUNT,
            self::IGSN_LISTING_COUNT => ['resources', 'internal_listing_counts'],
            self::RESOURCE_FILTER_OPTIONS => ['resources', 'resource_filter_options'],
            self::DASHBOARD_METRICS => ['resources', 'dashboard_metrics'],
            self::IGSN_LANDING_PAGE_SETUP_PREVIEW => [],

            self::GCMD_SCIENCE_KEYWORDS,
            self::GCMD_INSTRUMENTS,
            self::GCMD_PLATFORMS,
            self::GCMD_PROVIDERS,
            self::MSL_KEYWORDS,
            self::MSL_LABORATORIES,
            self::PID4INST_INSTRUMENTS,
            self::B2INST_HANDLE,
            self::RAID_PROJECTS,
            self::CHRONOSTRAT_TIMESCALE,
            self::GEMET_THESAURUS,
            self::ANALYTICAL_METHODS,
            self::EUROSCIVOC => ['vocabularies'],
            self::CGI_SIMPLE_LITHOLOGY => ['vocabularies'],
            self::PUBLIC_VOCABULARY_SNAPSHOT => str_starts_with((string) $suffix, 'ror-affiliations')
                ? ['vocabularies', 'ror']
                : ['vocabularies'],

            self::ROR_AFFILIATION => ['ror', 'affiliations'],

            self::ORCID_PERSON => ['orcid'],

            self::DOCS_EDITOR_SETTINGS => ['settings', 'docs'],

            self::EDITOR_DATE_TYPE_USAGE => ['vocabularies', 'editor_date_type_usage'],
            self::EDITOR_FORMAT_USAGE => ['editor_format_usage'],

            self::PORTAL_FREE_KEYWORD_SUGGESTIONS,
            self::PORTAL_KEYWORD_SUGGESTIONS => ['portal', 'keywords'],

            self::PORTAL_THESAURUS_FACETS,
            self::PORTAL_THESAURUS_SUBJECT_INDEX => ['portal', 'thesauri', 'vocabularies'],

            self::PORTAL_TEMPORAL_RANGE => ['portal', 'temporal'],

            self::PORTAL_RESOURCE_TYPE_FACETS => ['portal', 'resource_types'],

            self::PORTAL_COMMUNITY_FACETS => ['portal', 'communities'],

            self::PORTAL_IGSN_FACETS => ['portal', 'igsn_facets'],

            self::PORTAL_LISTING_COUNT => ['portal_listing_counts'],

            self::PORTAL_PAGE_PAYLOAD => ['portal_page_payloads'],
            self::PORTAL_MAP_PAYLOAD => ['portal_map_payloads'],
            self::PORTAL_MAP_EXTENT => ['portal_map_extents'],

            self::DOI_CITATION,
            self::CITATION_LOOKUP,
            self::CITATION_REVIEW_SNAPSHOT,
            self::CITATION_NATIVE_PAPER,
            self::CITATION_APA_PARTS => ['doi', 'citations'],

            self::DOI_DATACITE_METADATA => ['doi', 'datacite_metadata'],

            self::CACHE_STATS => ['system'],

            self::SYSTEM_METRICS_COLLECTION_WARNING => ['system', 'system_metrics'],

            self::PUBLIC_TRAFFIC_VISITOR,
            self::PUBLIC_TRAFFIC_HEALTH_PROBE,
            self::PUBLIC_TRAFFIC_WARNING => [],

            self::ASSISTANCE_TOTAL_PENDING_COUNT,
            self::ASSISTANCE_COMMUNITY_OPTIONS => ['assistance'],

            self::FUNDING_AWARD_URI_SOURCE => ['assistance', 'funding_award_uri'],

            self::RELATION_CORRECTION_RAW,
            self::RELATION_CORRECTION_SUPPORT => ['assistance', 'relation_correction'],

            self::ASSESSMENT_AVERAGE_SUMMARY => ['assessments'],

            self::FUJI_HEALTH_STATUS => ['assessments'],

            self::ASSESSMENT_RUN_START_LOCK,
            self::FUJI_ASSESSMENT_LIMITER_HISTORY,
            self::FUJI_ASSESSMENT_LIMITER_COOLDOWN,
            self::FUJI_ASSESSMENT_LIMITER_LOCK => [],

            self::LANDING_PAGE_RENDER_DATA => ['resources', 'landing_pages'],

            self::LANDING_PAGE_SUBJECT_VOCABULARY_REVISION,
            self::LANDING_PAGE_DOWNLOAD_URL_SUGGESTIONS => [],

            self::SITEMAP => ['sitemaps'],

        };
    }

    public function repository(string|int|null $suffix = null): Repository
    {
        // Large public projections use the file store even when the default store limits item size.
        if ($this === self::PUBLIC_VOCABULARY_SNAPSHOT && in_array($suffix, ['msl-laboratories', 'pid4inst-instruments'], true)) {
            return Cache::store('file');
        }

        $tags = $this->tags($suffix);
        if ($tags !== [] && Cache::supportsTags()) {
            return Cache::tags($tags);
        }

        // An isolated worker can bind its repository directly in place of the cache manager.
        $root = Cache::getFacadeRoot();

        return $root instanceof Repository ? $root : Cache::store();
    }

    /**
     * Forget this cache key, using tag-aware invalidation when the store supports tagging.
     *
     * This ensures that entries written via a tagged cache repository
     * (e.g. Cache::tags([...])->remember(...)) are properly cleared on
     * Redis/Memcached where Cache::forget() alone would not work.
     *
     * @param  string|int|null  $suffix  Optional key suffix (same as key())
     */
    public function forget(string|int|null $suffix = null): bool
    {
        return $this->repository($suffix)->forget($this->key($suffix));
    }

    /**
     * Forget the unscoped and both public-portal variants of this key.
     */
    public function forgetPortalVariants(): void
    {
        $this->forget();

        foreach (PortalScope::cases() as $scope) {
            $this->forget($scope->value);
        }
    }

    /**
     * Get the fixed vocabulary payload keys whose TTLs can be refreshed.
     *
     * @return array<int, self>
     */
    public static function vocabularyKeys(): array
    {
        return [
            self::GCMD_SCIENCE_KEYWORDS,
            self::GCMD_INSTRUMENTS,
            self::GCMD_PLATFORMS,
            self::GCMD_PROVIDERS,
            self::MSL_KEYWORDS,
            self::MSL_LABORATORIES,
            self::PID4INST_INSTRUMENTS,
            self::RAID_PROJECTS,
            self::CHRONOSTRAT_TIMESCALE,
            self::GEMET_THESAURUS,
            self::ANALYTICAL_METHODS,
            self::EUROSCIVOC,
            self::CGI_SIMPLE_LITHOLOGY,
        ];
    }
}

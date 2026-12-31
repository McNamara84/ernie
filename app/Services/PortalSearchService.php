<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\CacheKey;
use App\Enums\PortalScope;
use App\Enums\ScienceTopic;
use App\Models\Community;
use App\Models\DateType;
use App\Models\GeoLocation;
use App\Models\Institution;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Models\ResourceType;
use App\Models\Subject;
use App\Models\Title;
use App\Services\Creators\ResourceCreatorNameResolverService;
use App\Services\Igsn\IgsnMaterialHierarchyService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use App\Services\Resources\ResourcePartySearchNormalizerService;
use App\Support\CommunityNames;
use App\Support\IdentifierSearchQuery;
use App\Support\LegacyMslScheme;
use App\Support\PortalCacheNamespace;
use App\Support\PortalIgsnSearchPattern;
use App\Support\PortalSubjectNormalizer;
use App\Support\SearchQueryTerms;
use App\Support\Traits\ChecksCacheTagging;
use Closure;
use Illuminate\Contracts\Pagination\Paginator;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Service for searching and filtering resources in the public portal.
 *
 * Provides full-text search, type filtering, and pagination for the
 * publicly accessible DOI and IGSN portal pages.
 */
class PortalSearchService
{
    use ChecksCacheTagging;

    private readonly ResourceCreatorNameResolverService $creatorNameResolver;

    private readonly PortalSortService $sortService;

    private ?bool $hasPartyNameSearchColumn = null;

    private ?bool $hasPartyNameTermsTable = null;

    public function __construct(
        private readonly KeywordSuggestionService $keywordService,
        private readonly IgsnMaterialHierarchyService $materialHierarchyService,
        private readonly ResourcePartySearchNormalizerService $partySearchNormalizer,
        private readonly ResourceListingProjectionRefreshService $projectionRefreshScheduler,
        ?ResourceCreatorNameResolverService $creatorNameResolver = null,
        ?PortalSortService $sortService = null,
    ) {
        $this->creatorNameResolver = $creatorNameResolver ?? new ResourceCreatorNameResolverService;
        $this->sortService = $sortService ?? new PortalSortService($partySearchNormalizer, $projectionRefreshScheduler);
    }

    public const DEFAULT_PER_PAGE = 20;

    private const MAX_PER_PAGE = 50;

    private const MAX_PORTAL_PER_PAGE = 100;

    private const COVERAGE_DATE_TYPE = 'Coverage';

    /** Last date of a coverage period. An instant ends when it starts, an open interval has no end. */
    private const COVERAGE_PERIOD_END = "COALESCE(geo_locations.end_date, CASE WHEN geo_locations.temporal_mode = 'instant' THEN geo_locations.start_date END)";

    /**
     * Map legacy type filter values to resource type slugs.
     *
     * Before the portals were split, the shared portal used 'doi' and 'igsn'
     * as type values. Direct service callers retain this compatibility; the
     * public routes now enforce their scope independently.
     *
     * 'doi'  → DB fallback for direct callers.  The primary path in
     *          PortalController derives visible slugs from cached facets
     *          and uses an exclude_type constraint (no DB query).
     * 'igsn' → ['physical-object']
     * 'all'  → null (show everything)
     *
     * @return string[]|null Null means "show all" (legacy 'all').
     */
    public static function mapLegacyTypeValue(string $legacyValue): ?array
    {
        return match ($legacyValue) {
            '', 'all' => null,
            'igsn' => ['physical-object'],
            'doi' => ResourceType::query()
                ->where('slug', '!=', 'physical-object')
                ->pluck('slug')
                ->all(),
            default => [$legacyValue],
        };
    }

    /**
     * Search resources with optional filters.
     *
     * @param  array{
     *     portal_scope?: string|null,
     *     topic?: string|null,
     *     query?: string|null,
     *     type?: string|string[]|null,
     *     exclude_type?: string|null,
     *     keywords?: string[]|null,
     *     free_keywords?: string[]|null,
     *     thesaurus_keywords?: string[]|null,
     *     sample_types?: string[]|null,
     *     materials?: string[]|null,
     *     classifications?: string[]|null,
     *     geological_ages?: string[]|null,
     *     geological_units?: string[]|null,
     *     community?: string[]|null,
     *     bounds?: array{north: float, south: float, east: float, west: float}|null,
     *     temporal?: array{dateType: string, yearFrom: int, yearTo: int}|null,
     *     publication_years?: array{from: int|null, to: int|null}|null,
     *     sort?: string|null,
     *     page?: int,
     *     per_page?: int,
     * }  $filters
     * @return LengthAwarePaginator<int, Resource>
     */
    public function search(array $filters = []): LengthAwarePaginator
    {
        $query = $this->buildQuery($filters);

        $perPage = min(
            $filters['per_page'] ?? self::DEFAULT_PER_PAGE,
            self::MAX_PER_PAGE
        );

        /** @var LengthAwarePaginator<int, Resource> */
        return $query->paginate(
            $perPage,
            ['*'],
            'page',
            max(1, (int) ($filters['page'] ?? 1)),
        );
    }

    /**
     * Load a portal result page without waiting for an exact count.
     *
     * @param  array<string, mixed>  $filters
     * @return Paginator<int, Resource>
     */
    public function simpleSearch(array $filters = []): Paginator
    {
        $query = $this->buildQuery($filters);
        $perPage = min(
            $filters['per_page'] ?? self::DEFAULT_PER_PAGE,
            self::MAX_PORTAL_PER_PAGE,
        );

        /** @var Paginator<int, Resource> */
        return $query->simplePaginate(
            $perPage,
            ['*'],
            'page',
            max(1, (int) ($filters['page'] ?? 1)),
        );
    }

    /**
     * Count matching published resources without eager loading or sorting.
     *
     * @param  array<string, mixed>  $filters
     */
    public function count(array $filters = []): int
    {
        return $this->buildFilteredResourceQuery($filters)->count();
    }

    /**
     * Build the base query with filters applied.
     *
     * @param  array{
     *     portal_scope?: string|null,
     *     topic?: string|null,
     *     query?: string|null,
     *     type?: string|string[]|null,
     *     exclude_type?: string|null,
     *     keywords?: string[]|null,
     *     free_keywords?: string[]|null,
     *     thesaurus_keywords?: string[]|null,
     *     sample_types?: string[]|null,
     *     materials?: string[]|null,
     *     classifications?: string[]|null,
     *     geological_ages?: string[]|null,
     *     geological_units?: string[]|null,
     *     community?: string[]|null,
     *     bounds?: array{north: float, south: float, east: float, west: float}|null,
     *     temporal?: array{dateType: string, yearFrom: int, yearTo: int}|null,
     *     publication_years?: array{from: int|null, to: int|null}|null,
     *     sort?: string|null,
     * }  $filters
     * @return Builder<Resource>
     */
    private function buildQuery(array $filters, bool $applyBounds = true): Builder
    {
        $query = $this->buildFilteredResourceQuery($filters, $applyBounds)
            ->with([
                'titles.titleType',
                'creators.creatorable',
                'resourceType',
                'language:id,code',
                'geoLocations',
                'landingPage',
            ]);
        $this->sortService->apply($query, $filters);

        return $query;
    }

    /**
     * Build the lightweight published-resource query shared by list and map.
     *
     * This method intentionally adds neither eager loads nor ordering. Map
     * consumers can therefore use it as a subquery without hydrating Resource
     * models or carrying list-only relations into the map request.
     *
     * @param  array{
     *     portal_scope?: string|null,
     *     topic?: string|null,
     *     query?: string|null,
     *     type?: string|string[]|null,
     *     exclude_type?: string|null,
     *     keywords?: string[]|null,
     *     free_keywords?: string[]|null,
     *     thesaurus_keywords?: string[]|null,
     *     sample_types?: string[]|null,
     *     materials?: string[]|null,
     *     classifications?: string[]|null,
     *     geological_ages?: string[]|null,
     *     geological_units?: string[]|null,
     *     community?: string[]|null,
     *     bounds?: array{north: float, south: float, east: float, west: float}|null,
     *     temporal?: array{dateType: string, yearFrom: int, yearTo: int}|null,
     *     publication_years?: array{from: int|null, to: int|null}|null,
     * }  $filters
     * @return Builder<Resource>
     */
    public function buildFilteredResourceQuery(array $filters, bool $applyBounds = true): Builder
    {
        $query = Resource::query()
            ->whereHas('landingPage', function (Builder $q): void {
                $q->where('is_published', true)->where('is_tombstone', false);
            });

        $scope = isset($filters['portal_scope'])
            ? PortalScope::tryFrom($filters['portal_scope'])
            : null;
        $this->applyPortalScope($query, $scope);

        // Apply type filter
        $type = $filters['type'] ?? null;
        $excludeType = $filters['exclude_type'] ?? null;

        // Legacy 'doi' string from direct callers → convert to exclusion
        if (is_string($type) && $type === 'doi') {
            $excludeType ??= 'physical-object';
            $type = null;
        } elseif (is_string($type)) {
            $type = self::mapLegacyTypeValue($type);
        }

        if ($excludeType !== null) {
            // Exclusion filter: legacy 'doi' means "NOT physical-object".
            // Uses whereDoesntHave so resources with NULL resource_type_id
            // are included (whereHas would exclude them entirely).
            $query->whereDoesntHave('resourceType', function (Builder $q) use ($excludeType): void {
                $q->where('slug', $excludeType);
            });
        } else {
            $this->applyTypeFilter($query, $type);
        }

        // Apply search query. DOI people search uses the read-optimized name-only
        // projection; pending in-process projection writes must be visible first.
        // Cross-process dependency jobs retain the current cache generation and
        // invalidate it only after their projection refresh has completed.
        $searchQuery = $filters['query'] ?? null;
        $includePartyNameSearch = $scope === PortalScope::DOI
            && is_string($searchQuery)
            && trim($searchQuery) !== ''
            && $this->partyNameSearchProjectionAvailable();
        if ($includePartyNameSearch) {
            $this->projectionRefreshScheduler->flushPending();
        }
        if ($scope === PortalScope::IGSN
            && is_string($searchQuery)
            && trim($searchQuery) !== ''
            && $this->partyNameTermsTableAvailable()) {
            $this->projectionRefreshScheduler->flushPending();
        }
        $this->applySearchQuery($query, $searchQuery, $includePartyNameSearch, $scope === PortalScope::IGSN);
        if ($scope !== PortalScope::IGSN) {
            $this->applyScienceTopicFilter($query, $filters['topic'] ?? null);
        }

        // Apply legacy exact keyword filter
        $this->applyKeywordFilter($query, $filters['keywords'] ?? null);

        // Apply free keyword filter
        $this->applyFreeKeywordFilter($query, $filters['free_keywords'] ?? null);

        // Apply thesaurus keyword filter
        $this->applyThesaurusKeywordFilter($query, $filters['thesaurus_keywords'] ?? null, $scope);

        if ($scope === PortalScope::IGSN) {
            $this->applyIgsnSampleTypeFilter($query, $filters['sample_types'] ?? null);
            $this->applyIgsnMaterialFilter($query, $filters['materials'] ?? null);
            $this->applyIgsnClassificationFilter($query, $filters['classifications'] ?? null);
            $this->applyIgsnGeologicalAgeFilter($query, $filters['geological_ages'] ?? null);
            $this->applyIgsnGeologicalUnitFilter($query, $filters['geological_units'] ?? null);
        }

        // Apply community filter
        $this->applyCommunityFilter($query, $filters['community'] ?? null);

        // Apply temporal date filter
        $this->applyTemporalFilter($query, $filters['temporal'] ?? null);

        // Apply publication year filter
        $this->applyPublicationYearFilter($query, $filters['publication_years'] ?? null);

        // Apply spatial bounds filter (skipped for map data to keep all markers visible)
        if ($applyBounds) {
            $this->applyBoundsFilter($query, $filters['bounds'] ?? null);
        }

        return $query;
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  array<string>|null  $sampleTypes
     */
    private function applyIgsnSampleTypeFilter(Builder $query, ?array $sampleTypes): void
    {
        if ($sampleTypes === null || $sampleTypes === []) {
            return;
        }

        $query->whereHas('igsnMetadata', fn (Builder $metadata): Builder => $metadata->whereIn('sample_type', $sampleTypes));
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  array<string>|null  $materials
     */
    private function applyIgsnMaterialFilter(Builder $query, ?array $materials): void
    {
        if ($materials === null || $materials === []) {
            return;
        }

        $resolvedMaterials = $this->materialHierarchyService->resolve(array_values($materials));
        if ($resolvedMaterials === null) {
            $query->whereRaw('1 = 0');

            return;
        }

        $query->whereHas('igsnMetadata', fn (Builder $metadata): Builder => $metadata->whereIn('material', $resolvedMaterials));
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  array<string>|null  $classifications
     */
    private function applyIgsnClassificationFilter(Builder $query, ?array $classifications): void
    {
        $this->applyIgsnRelationValueFilter($query, 'igsnClassifications', $classifications);
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  array<string>|null  $geologicalAges
     */
    private function applyIgsnGeologicalAgeFilter(Builder $query, ?array $geologicalAges): void
    {
        $this->applyIgsnRelationValueFilter($query, 'igsnGeologicalAges', $geologicalAges);
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  array<string>|null  $geologicalUnits
     */
    private function applyIgsnGeologicalUnitFilter(Builder $query, ?array $geologicalUnits): void
    {
        $this->applyIgsnRelationValueFilter($query, 'igsnGeologicalUnits', $geologicalUnits);
    }

    /**
     * Apply AND semantics to a multi-valued IGSN relation.
     *
     * @param  Builder<Resource>  $query
     * @param  'igsnClassifications'|'igsnGeologicalAges'|'igsnGeologicalUnits'  $relation
     * @param  array<string>|null  $values
     */
    private function applyIgsnRelationValueFilter(Builder $query, string $relation, ?array $values): void
    {
        foreach ($values ?? [] as $value) {
            $query->whereHas($relation, fn (Builder $related): Builder => $related->where('value', $value));
        }
    }

    /**
     * Apply the non-user-overridable resource boundary for a public portal.
     *
     * @param  Builder<Resource>  $query
     */
    private function applyPortalScope(Builder $query, ?PortalScope $scope): void
    {
        if ($scope === PortalScope::DOI) {
            $query->whereDoesntHave(
                'resourceType',
                fn (Builder $typeQuery): Builder => $typeQuery->where('slug', PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE),
            );
        } elseif ($scope === PortalScope::IGSN) {
            $query->whereHas(
                'resourceType',
                fn (Builder $typeQuery): Builder => $typeQuery->where('slug', PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE),
            );
        }
    }

    /**
     * Apply resource type filter by slugs.
     *
     * An empty array or null means "no filter" (show all types).
     * For legacy 'doi' semantics, buildQuery() uses an exclusion
     * constraint instead, bypassing this method.
     *
     * @param  Builder<Resource>  $query
     * @param  string[]|null  $typeSlugs
     */
    private function applyTypeFilter(Builder $query, ?array $typeSlugs): void
    {
        if ($typeSlugs === null || $typeSlugs === []) {
            return;
        }

        $query->whereHas('resourceType', function (Builder $q) use ($typeSlugs): void {
            $q->whereIn('slug', $typeSlugs);
        });
    }

    /**
     * Apply community filter by name.
     *
     * An empty array or null means "no filter" (show all communities).
     * Uses OR logic: a resource matching ANY of the selected communities is included.
     *
     * @param  Builder<Resource>  $query
     * @param  string[]|null  $communityNames
     */
    private function applyCommunityFilter(Builder $query, ?array $communityNames): void
    {
        if ($communityNames === null || $communityNames === []) {
            return;
        }

        $communityNames = array_values(array_unique(array_filter(
            array_map(trim(...), $communityNames),
            static fn (string $v): bool => $v !== '',
        )));

        if ($communityNames === []) {
            return;
        }

        $ids = app(CommunityNameService::class)->idsForNames($communityNames);

        $query->whereIn('resources.community_id', array_values(array_unique($ids)));
    }

    /**
     * Get resource type facets with counts for published resources.
     *
     * Returns only resource types that have at least one published resource,
     * sorted by count descending. The "Physical Object" type is labelled
     * "IGSN Samples" for display consistency.
     *
     * @return array<int, array{slug: string, name: string, count: int}>
     */
    public function getResourceTypeFacets(?PortalScope $scope = null): array
    {
        $cacheKey = CacheKey::PORTAL_RESOURCE_TYPE_FACETS;

        /** @var array<int, array{slug: string, name: string, count: int}> */
        return $this->rememberFacet($cacheKey, $scope, function () use ($scope): array {
            $results = ResourceType::query()
                ->select('resource_types.slug', 'resource_types.name')
                ->selectRaw('COUNT(resources.id) as resources_count')
                ->join('resources', 'resources.resource_type_id', '=', 'resource_types.id')
                ->join('landing_pages', 'landing_pages.resource_id', '=', 'resources.id')
                ->where('landing_pages.is_published', true)
                ->where('landing_pages.is_tombstone', false)
                ->when(
                    $scope === PortalScope::DOI,
                    fn (Builder $query): Builder => $query->where('resource_types.slug', '!=', PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE),
                )
                ->when(
                    $scope === PortalScope::IGSN,
                    fn (Builder $query): Builder => $query->where('resource_types.slug', PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE),
                )
                ->groupBy('resource_types.id', 'resource_types.slug', 'resource_types.name')
                ->orderByDesc('resources_count')
                ->get();

            return $results->map(fn ($row): array => [
                'slug' => $row->slug,
                'name' => $row->slug === PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE ? 'IGSN Samples' : $row->name,
                'count' => (int) $row->resources_count,
            ])->all();
        });
    }

    /**
     * Get community facets with counts for published resources.
     *
     * Returns only communities that have at least one published resource,
     * sorted naturally and case-insensitively by name.
     *
     * @return array<int, array{name: string, count: int}>
     */
    public function getCommunityFacets(?PortalScope $scope = null): array
    {
        $cacheKey = CacheKey::PORTAL_COMMUNITY_FACETS;

        /** @var array<int, array{name: string, count: int}> $facets */
        $facets = $this->rememberFacet($cacheKey, $scope, function () use ($scope): array {
            $results = Community::query()
                ->select('communities.name')
                ->selectRaw('COUNT(DISTINCT resources.id) as resources_count')
                ->join('resources', 'resources.community_id', '=', 'communities.id')
                ->join('landing_pages', 'landing_pages.resource_id', '=', 'resources.id')
                ->leftJoin('resource_types', 'resource_types.id', '=', 'resources.resource_type_id')
                ->where('landing_pages.is_published', true)
                ->where('landing_pages.is_tombstone', false)
                ->when($scope === PortalScope::DOI, function (Builder $query): void {
                    $query->where(function (Builder $typeQuery): void {
                        $typeQuery
                            ->whereNull('resource_types.slug')
                            ->orWhere('resource_types.slug', '!=', PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE);
                    });
                })
                ->when(
                    $scope === PortalScope::IGSN,
                    fn (Builder $query): Builder => $query->where('resource_types.slug', PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE),
                )
                ->groupBy('communities.id', 'communities.name')
                ->get();

            return $results->map(fn ($row): array => [
                'name' => $row->name,
                'count' => (int) $row->resources_count,
            ])->all();
        });

        usort($facets, static function (array $left, array $right): int {
            $nameComparison = strnatcasecmp($left['name'], $right['name']);

            return $nameComparison !== 0 ? $nameComparison : strcmp($left['name'], $right['name']);
        });

        return $facets;
    }

    /**
     * Apply full-text search across multiple fields.
     *
     * All words and quoted phrases have to occur, but each of them can occur in
     * a different field.
     *
     * @param  Builder<Resource>  $query
     */
    private function applySearchQuery(
        Builder $query,
        ?string $searchQuery,
        bool $includePartyNameSearch = false,
        bool $isIgsn = false,
    ): void {
        if ($searchQuery === null || trim($searchQuery) === '') {
            return;
        }

        $terms = SearchQueryTerms::parse($searchQuery);
        if ($isIgsn) {
            foreach ($terms as $term) {
                $this->applyIgsnSearchTerm($query, $term);
            }

            return;
        }

        $identifier = IdentifierSearchQuery::withoutPrefix($searchQuery);

        $query->where(function (Builder $q) use ($identifier, $includePartyNameSearch, $terms): void {
            $q->where(function (Builder $termsQuery) use ($includePartyNameSearch, $terms): void {
                foreach ($terms as $term) {
                    $this->applySearchTerm($termsQuery, $term, $includePartyNameSearch);
                }
            });

            // Identifiers are compared as a whole, and a local sample name can contain spaces.
            if ($terms !== [$identifier]) {
                $this->orWhereIdentifier($q, $identifier);
            }
        });
    }

    /** @param Builder<Resource> $query */
    private function applySearchTerm(Builder $query, string $term, bool $includePartyNameSearch): void
    {
        $pattern = $this->partySearchNormalizer->likePattern($term);
        $partyQueryTerms = $includePartyNameSearch
            ? $this->partySearchNormalizer->queryTerms($term)
            : [];

        $query->where(function (Builder $q) use ($partyQueryTerms, $pattern, $term): void {
            // Search in DOI
            $q->whereRaw("resources.doi LIKE ? ESCAPE '!'", [$pattern])
                // Search in titles
                ->orWhereHas('titles', function (Builder $titleQuery) use ($pattern): void {
                    $titleQuery->whereRaw("value LIKE ? ESCAPE '!'", [$pattern]);
                })
                // Search in descriptions
                ->orWhereHas('descriptions', function (Builder $descQuery) use ($pattern): void {
                    $descQuery->whereRaw("value LIKE ? ESCAPE '!'", [$pattern]);
                })
                // Search in creator names (persons)
                ->orWhereHas('creators', function (Builder $creatorQuery) use ($pattern): void {
                    $creatorQuery->where(function (Builder $nameQuery) use ($pattern): void {
                        $nameQuery
                            ->where(function (Builder $snapshotQuery) use ($pattern): void {
                                $snapshotQuery->whereRaw("name_snapshot LIKE ? ESCAPE '!'", [$pattern])
                                    ->orWhereRaw("given_name_snapshot LIKE ? ESCAPE '!'", [$pattern])
                                    ->orWhereRaw("family_name_snapshot LIKE ? ESCAPE '!'", [$pattern]);
                            })
                            ->whereHasMorph('creatorable', [Person::class])
                            ->orWhere(function (Builder $personFallbackQuery) use ($pattern): void {
                                $personFallbackQuery
                                    ->whereNull('name_snapshot')
                                    ->whereNull('given_name_snapshot')
                                    ->whereNull('family_name_snapshot')
                                    ->whereHasMorph(
                                        'creatorable',
                                        [Person::class],
                                        function (Builder $personQuery) use ($pattern): void {
                                            $personQuery->whereRaw("family_name LIKE ? ESCAPE '!'", [$pattern])
                                                ->orWhereRaw("given_name LIKE ? ESCAPE '!'", [$pattern]);
                                        },
                                    );
                            });
                    });
                })
                // Search in creator names (institutions)
                ->orWhereHas('creators', function (Builder $creatorQuery) use ($pattern): void {
                    $creatorQuery->whereHasMorph(
                        'creatorable',
                        [Institution::class],
                        function (Builder $instQuery) use ($pattern): void {
                            $instQuery->whereRaw("name LIKE ? ESCAPE '!'", [$pattern]);
                        }
                    );
                })
                // Search in subjects/keywords
                ->orWhereHas('subjects', function (Builder $subjectQuery) use ($pattern): void {
                    $subjectQuery->whereRaw("value LIKE ? ESCAPE '!'", [$pattern]);
                });

            if ($partyQueryTerms !== []) {
                $q->orWhereExists(function (QueryBuilder $projectionQuery) use ($partyQueryTerms): void {
                    $projectionQuery
                        ->selectRaw('1')
                        ->from('resource_listing_projections as portal_listing')
                        ->whereColumn('portal_listing.resource_id', 'resources.id')
                        ->where(function (QueryBuilder $nameQuery) use ($partyQueryTerms): void {
                            $firstTerm = array_shift($partyQueryTerms);
                            $nameQuery->whereRaw(
                                "portal_listing.party_name_search_text LIKE ? ESCAPE '!'",
                                [$this->partySearchNormalizer->likePattern($firstTerm)],
                            );

                            foreach ($partyQueryTerms as $term) {
                                $nameQuery->orWhereRaw(
                                    "portal_listing.party_name_search_text LIKE ? ESCAPE '!'",
                                    [$this->partySearchNormalizer->likePattern($term)],
                                );
                            }
                        });
                });
            }

            $this->orWhereIdentifier($q, $term);
        });
    }

    /** @param Builder<Resource> $query */
    private function orWhereIdentifier(Builder $query, string $identifier): void
    {
        $identifierVariants = IdentifierSearchQuery::identityVariants($identifier);

        // Alternate identifiers are aliases of the resource itself.
        $query->orWhereHas('alternateIdentifiers', function (Builder $alternateQuery) use ($identifierVariants): void {
            $alternateQuery->whereIn(DB::raw('LOWER(value)'), $identifierVariants);
        })
            // Related identifiers participate in identity lookup only when
            // DataCite explicitly marks them as IsIdenticalTo. Citations and
            // other related works must not make a resource discoverable as
            // though the foreign identifier belonged to it.
            ->orWhereHas('relatedIdentifiers', function (Builder $relatedQuery) use ($identifierVariants): void {
                $relatedQuery
                    ->whereIn(DB::raw('LOWER(identifier)'), $identifierVariants)
                    ->whereHas('relationType', fn (Builder $relationQuery) => $relationQuery->where('slug', 'IsIdenticalTo'));
            });
    }

    /** @param Builder<Resource> $query */
    private function applyIgsnSearchTerm(Builder $query, string $term): void
    {
        $searchPattern = new PortalIgsnSearchPattern($term);
        if ($searchPattern->isMatchAll()) {
            return;
        }

        $pattern = $searchPattern->likePattern();
        $namePatterns = array_values(array_unique(array_map(
            static fn (string $nameTerm): string => (new PortalIgsnSearchPattern($nameTerm))->likePattern(),
            $this->partySearchNormalizer->queryTerms($term),
        )));
        $identifierVariants = IdentifierSearchQuery::identityVariants($term, allowWildcard: true);
        $identifierPatterns = array_map(
            static fn (string $variant): string => (new PortalIgsnSearchPattern($variant))->likePattern(),
            $identifierVariants,
        );

        $query->where(function (Builder $resourceQuery) use ($pattern, $namePatterns, $identifierVariants, $identifierPatterns): void {
            $resourceQuery->whereRaw("LOWER(resources.doi) LIKE ? ESCAPE '!'", [$pattern])
                ->orWhereHas('titles', static fn (Builder $titleQuery): Builder => $titleQuery
                    ->whereRaw("LOWER(value) LIKE ? ESCAPE '!'", [$pattern]))
                ->orWhereHas('descriptions', static fn (Builder $descriptionQuery): Builder => $descriptionQuery
                    ->whereRaw("LOWER(value) LIKE ? ESCAPE '!'", [$pattern]))
                ->orWhereHas('subjects', static fn (Builder $subjectQuery): Builder => $subjectQuery
                    ->whereRaw("LOWER(value) LIKE ? ESCAPE '!'", [$pattern]));

            if ($namePatterns !== [] && $this->partyNameTermsTableAvailable()) {
                $resourceQuery->orWhereExists(static function (QueryBuilder $termsQuery) use ($namePatterns): void {
                    $termsQuery->selectRaw('1')
                        ->from('resource_party_name_terms as party_terms')
                        ->whereColumn('party_terms.resource_id', 'resources.id')
                        ->where(static function (QueryBuilder $nameQuery) use ($namePatterns): void {
                            foreach ($namePatterns as $namePattern) {
                                $nameQuery->orWhereRaw("party_terms.term LIKE ? ESCAPE '!'", [$namePattern]);
                            }
                        });
                });
            }

            foreach ($identifierVariants as $index => $variant) {
                $identifierPattern = $identifierPatterns[$index];
                if (str_contains($variant, '/')) {
                    $resourceQuery->orWhereRaw("LOWER(resources.doi) LIKE ? ESCAPE '!'", [$identifierPattern]);

                    continue;
                }

                // Until a sample is registered, it can be stored under its bare IGSN.
                // Compare from the start, as a complete DOI does after its slash.
                $resourceQuery->orWhere(static fn (Builder $bareIgsnQuery): Builder => $bareIgsnQuery
                    ->where('resources.doi', 'not like', '%/%')
                    ->whereRaw("LOWER(resources.doi) LIKE ? ESCAPE '!'", [substr($identifierPattern, 1)]));
            }

            if ($identifierPatterns !== []) {
                $resourceQuery->orWhereHas('alternateIdentifiers', static function (Builder $alternateQuery) use ($identifierPatterns): void {
                    $alternateQuery->where(static function (Builder $identifierQuery) use ($identifierPatterns): void {
                        foreach ($identifierPatterns as $identifierPattern) {
                            $identifierQuery->orWhereRaw("LOWER(value) LIKE ? ESCAPE '!'", [$identifierPattern]);
                        }
                    });
                })->orWhereHas('relatedIdentifiers', static function (Builder $relatedQuery) use ($identifierPatterns): void {
                    $relatedQuery
                        ->whereHas('relationType', static fn (Builder $relationQuery): Builder => $relationQuery
                            ->where('slug', 'IsIdenticalTo'))
                        ->where(static function (Builder $identifierQuery) use ($identifierPatterns): void {
                            foreach ($identifierPatterns as $identifierPattern) {
                                $identifierQuery->orWhereRaw("LOWER(identifier) LIKE ? ESCAPE '!'", [$identifierPattern]);
                            }
                        });
                });
            }
        });
    }

    private function partyNameTermsTableAvailable(): bool
    {
        return $this->hasPartyNameTermsTable ??= Schema::hasTable('resource_party_name_terms');
    }

    private function partyNameSearchProjectionAvailable(): bool
    {
        return $this->hasPartyNameSearchColumn ??= Schema::hasColumn(
            'resource_listing_projections',
            'party_name_search_text',
        );
    }

    /**
     * Apply keyword filter with AND logic.
     *
     * Each keyword adds a whereHas constraint, so the resource
     * must have ALL specified keywords to match.
     *
     * @param  Builder<Resource>  $query
     * @param  string[]|null  $keywords
     */
    private function applyKeywordFilter(Builder $query, ?array $keywords): void
    {
        if ($keywords === null || $keywords === []) {
            return;
        }

        foreach ($keywords as $keyword) {
            $keyword = trim($keyword);
            if ($keyword === '') {
                continue;
            }

            $query->whereHas('subjects', function (Builder $q) use ($keyword): void {
                $q->where('value', $keyword);
            });
        }
    }

    /**
     * Apply free keyword filter with AND logic.
     *
     * @param  Builder<Resource>  $query
     * @param  string[]|null  $keywords
     */
    private function applyFreeKeywordFilter(Builder $query, ?array $keywords): void
    {
        if ($keywords === null || $keywords === []) {
            return;
        }

        foreach ($keywords as $keyword) {
            $keyword = trim($keyword);
            if ($keyword === '') {
                continue;
            }

            $query->whereHas('subjects', function (Builder $q) use ($keyword): void {
                /** @var Builder<Subject> $q */
                $q->freeText()->where('value', $keyword);
            });
        }
    }

    /**
     * Apply selected thesaurus node filters with AND logic.
     *
     * @param  Builder<Resource>  $query
     * @param  string[]|null  $selectedNodeIds
     */
    private function applyThesaurusKeywordFilter(Builder $query, ?array $selectedNodeIds, ?PortalScope $scope = null, bool $unionScienceBranches = false): void
    {
        if ($selectedNodeIds === null || $selectedNodeIds === []) {
            return;
        }

        $normalizedIds = array_values(array_unique(array_filter(
            array_map(trim(...), $selectedNodeIds),
            static fn (string $value): bool => $value !== '',
        )));

        if ($normalizedIds === []) {
            return;
        }

        [$legacySelections, $currentNodeIds] = $this->partitionLegacyMslSelections($normalizedIds);

        foreach ($legacySelections as $selection) {
            /** @var literal-string $normalizedPathSql */
            $normalizedPathSql = PortalSubjectNormalizer::normalizedControlledSubjectValueSql(
                "COALESCE(NULLIF(TRIM(breadcrumb_path), ''), value)",
            );
            $query->whereHas('subjects', function (Builder $subjectQuery) use ($selection, $normalizedPathSql): void {
                $subjectQuery
                    ->whereRaw('LOWER(TRIM(subject_scheme)) = ?', [$selection['scheme']])
                    ->whereRaw("{$normalizedPathSql} = ?", [$selection['path']]);
            });
        }

        if ($currentNodeIds === []) {
            return;
        }

        $resolvedNodes = $this->keywordService->resolveSelectedThesaurusNodes($currentNodeIds, $scope);
        if (count($resolvedNodes) !== count($currentNodeIds)) {
            $query->whereRaw('1 = 0');

            return;
        }

        if ($unionScienceBranches) {
            // Homepage branches all belong to Science Keywords. Their union
            // is one subject predicate, while manual node selections remain AND.
            $union = $resolvedNodes[0];
            foreach (['subject_schemes', 'descendant_ids', 'descendant_values'] as $key) {
                $union[$key] = array_values(array_unique(array_merge(...array_column($resolvedNodes, $key))));
            }
            $resolvedNodes = [$union];
        }

        foreach ($resolvedNodes as $resolvedNode) {
            $subjectSchemes = $this->normalizeResolvedSubjectSchemes($resolvedNode['subject_schemes']);
            $descendantIds = $resolvedNode['descendant_ids'];
            $descendantValues = $this->normalizeResolvedDescendantValues($resolvedNode['descendant_values']);
            $legacyMslUriAliases = PortalSubjectNormalizer::legacyMslUriAliasesForCurrentNodeUris(
                $descendantIds,
            );

            if ($subjectSchemes === [] || ($descendantIds === [] && $descendantValues === [])) {
                $query->whereRaw('1 = 0');

                return;
            }

            /** @var literal-string $normalizedSchemeSql */
            $normalizedSchemeSql = PortalSubjectNormalizer::normalizedSchemeSql('subject_scheme');
            /** @var literal-string $normalizedValueSql */
            $normalizedValueSql = PortalSubjectNormalizer::normalizedControlledSubjectValueSql('value');

            $query->whereHas('subjects', function (Builder $q) use ($subjectSchemes, $descendantIds, $descendantValues, $legacyMslUriAliases, $normalizedSchemeSql, $normalizedValueSql): void {
                $q->whereRaw(...$this->buildInRawCondition($normalizedSchemeSql, $subjectSchemes))
                    ->where(function (Builder $subjectQuery) use ($descendantIds, $descendantValues, $legacyMslUriAliases, $normalizedValueSql): void {
                        if ($descendantIds !== []) {
                            $subjectQuery->whereIn('value_uri', $descendantIds);
                        }

                        if ($legacyMslUriAliases !== []) {
                            $subjectQuery->orWhere(function (Builder $legacyAliasQuery) use ($legacyMslUriAliases): void {
                                foreach ($legacyMslUriAliases as $alias) {
                                    $legacyAliasQuery->orWhere(function (Builder $sourceIdentityQuery) use ($alias): void {
                                        $sourceIdentityQuery
                                            ->whereRaw('LOWER(TRIM(subject_scheme)) = ?', [$alias['scheme']])
                                            ->whereRaw('TRIM(value_uri) = ?', [$alias['value_uri']]);
                                    });
                                }
                            });
                        }

                        if ($descendantValues === []) {
                            return;
                        }

                        if ($descendantIds !== []) {
                            $subjectQuery->orWhere(function (Builder $fallbackQuery) use ($normalizedValueSql, $descendantValues): void {
                                $fallbackQuery->whereRaw("TRIM(COALESCE(value_uri, '')) = ''")
                                    ->whereRaw(...$this->buildInRawCondition(
                                        $normalizedValueSql,
                                        $descendantValues,
                                    ));
                            });

                            return;
                        }

                        $subjectQuery->whereRaw(...$this->buildInRawCondition(
                            $normalizedValueSql,
                            $descendantValues,
                        ));
                    });
            });
        }
    }

    /** @param Builder<Resource> $query */
    private function applyScienceTopicFilter(Builder $query, ?string $slug): void
    {
        if ($slug === null || $slug === '') {
            return;
        }

        $topic = ScienceTopic::tryFrom($slug);
        if ($topic === null) {
            $query->whereRaw('1 = 0');

            return;
        }

        switch ($topic) {
            case ScienceTopic::Archaeobotany:
                $query->whereHas('subjects', fn (Builder $subject): Builder => $subject->whereRaw('LOWER(TRIM(value)) = ?', ['archaeobotany']));

                return;
            case ScienceTopic::ScientificDrilling:
                $this->applyCommunityFilter($query, [CommunityNames::SDDB_COMMUNITY]);

                return;
            case ScienceTopic::Modeling:
                $this->applySearchQuery($query, 'modeling');

                return;
            case ScienceTopic::RemoteSensing:
                $this->applySearchQuery($query, 'remote sensing');

                return;
            case ScienceTopic::Seismology:
                $this->applySearchQuery($query, 'seismic');

                return;
            default:
                $nodeIds = $this->keywordService->scienceTopicNodeIds($topic);
                if ($nodeIds === []) {
                    $query->whereRaw('1 = 0');

                    return;
                }
                $this->applyThesaurusKeywordFilter($query, $nodeIds, PortalScope::DOI, unionScienceBranches: true);
        }
    }

    /**
     * @param  list<string>  $selectedNodeIds
     * @return array{0: list<array{scheme: string, path: string}>, 1: list<string>}
     */
    private function partitionLegacyMslSelections(array $selectedNodeIds): array
    {
        $legacySelections = [];
        $currentNodeIds = [];

        foreach ($selectedNodeIds as $selectedNodeId) {
            if (! str_contains($selectedNodeId, '::')) {
                $currentNodeIds[] = $selectedNodeId;

                continue;
            }

            [$scheme, $path] = explode('::', $selectedNodeId, 2);
            $normalizedPath = PortalSubjectNormalizer::normalizeControlledSubjectValue($path);
            if (! LegacyMslScheme::isSupported($scheme) || $normalizedPath === null) {
                $currentNodeIds[] = $selectedNodeId;

                continue;
            }

            $legacySelections[] = [
                'scheme' => mb_strtolower(trim($scheme)),
                'path' => mb_strtolower($normalizedPath),
            ];
        }

        return [$legacySelections, $currentNodeIds];
    }

    /**
     * @param  array<int, string>  $subjectSchemes
     * @return array<int, string>
     */
    private function normalizeResolvedSubjectSchemes(array $subjectSchemes): array
    {
        return array_values(array_unique(array_filter(array_map(
            static function (string $subjectScheme): ?string {
                $normalized = PortalSubjectNormalizer::normalizeScheme($subjectScheme);

                return $normalized !== null ? mb_strtolower($normalized) : null;
            },
            $subjectSchemes,
        ))));
    }

    /**
     * @param  array<int, string>  $descendantValues
     * @return array<int, string>
     */
    private function normalizeResolvedDescendantValues(array $descendantValues): array
    {
        return array_values(array_unique(array_filter(array_map(
            static function (string $descendantValue): ?string {
                $normalized = PortalSubjectNormalizer::normalizeControlledSubjectValue($descendantValue);

                return $normalized !== null ? mb_strtolower($normalized) : null;
            },
            $descendantValues,
        ))));
    }

    /**
     * @param  literal-string  $expression
     * @param  array<int, scalar>  $values
     * @return array{0: literal-string, 1: array<int, scalar>}
     */
    private function buildInRawCondition(string $expression, array $values): array
    {
        $placeholders = implode(', ', array_fill(0, count($values), '?'));

        /** @var literal-string $sql */
        $sql = "{$expression} IN ({$placeholders})";

        return [$sql, $values];
    }

    /**
     * Records without a publication year do not match a limited range.
     *
     * @param  Builder<Resource>  $query
     * @param  array{from: int|null, to: int|null}|null  $years
     */
    private function applyPublicationYearFilter(Builder $query, ?array $years): void
    {
        if (isset($years['from'])) {
            $query->where('resources.publication_year', '>=', $years['from']);
        }

        if (isset($years['to'])) {
            $query->where('resources.publication_year', '<=', $years['to']);
        }
    }

    /**
     * Apply temporal date filter.
     *
     * Matches resources that have a date of the specified type whose year
     * overlaps the requested [yearFrom, yearTo] range. Handles single dates,
     * closed ranges, and open-ended ranges. Coverage also matches the periods
     * from "Spatial and Temporal Coverage", which are stored with the geo
     * locations instead of the dates.
     *
     * @param  Builder<Resource>  $query
     * @param  array{dateType: string, yearFrom: int, yearTo: int}|null  $temporal
     */
    private function applyTemporalFilter(Builder $query, ?array $temporal): void
    {
        if ($temporal === null) {
            return;
        }

        $slug = $temporal['dateType'];
        $yearFrom = $temporal['yearFrom'];
        $yearTo = $temporal['yearTo'];

        $dvYear = $this->yearExpression('date_value');
        $sdYear = $this->yearExpression('start_date');
        $edYear = $this->yearExpression('end_date');

        $query->where(function (Builder $match) use ($slug, $yearFrom, $yearTo, $dvYear, $sdYear, $edYear): void {
            $match->whereHas('dates', function (Builder $q) use ($slug, $yearFrom, $yearTo, $dvYear, $sdYear, $edYear): void {
                $q->whereHas('dateType', fn (Builder $dt): Builder => $dt->where('slug', $slug));

                $q->where(function (Builder $dateQ) use ($yearFrom, $yearTo, $dvYear, $sdYear, $edYear): void {
                    // Case 1: Single date (date_value) – year within range
                    $dateQ->where(function (Builder $single) use ($yearFrom, $yearTo, $dvYear): void {
                        $single->whereNotNull('date_value')
                            ->whereRaw("{$dvYear} >= ?", [$yearFrom])
                            ->whereRaw("{$dvYear} <= ?", [$yearTo]);
                    })
                    // Case 2: Date range (start_date/end_date) – overlap check
                        ->orWhere(function (Builder $range) use ($yearFrom, $yearTo, $sdYear, $edYear): void {
                            $range->whereNotNull('start_date')
                                ->whereRaw("{$sdYear} <= ?", [$yearTo])
                                ->where(function (Builder $endCheck) use ($yearFrom, $edYear): void {
                                    $endCheck->whereRaw("{$edYear} >= ?", [$yearFrom])
                                        ->orWhereNull('end_date');
                                });
                        });
                });
            });

            if ($slug === self::COVERAGE_DATE_TYPE) {
                $this->orWhereCoveragePeriodOverlaps($match, $yearFrom, $yearTo);
            }
        });
    }

    /**
     * Also match resources with a period from "Spatial and Temporal Coverage"
     * that overlaps [yearFrom, yearTo].
     *
     * @param  Builder<Resource>  $query
     */
    private function orWhereCoveragePeriodOverlaps(Builder $query, int $yearFrom, int $yearTo): void
    {
        $startYear = $this->yearExpression('geo_locations.start_date');
        $endYear = $this->yearExpression(self::COVERAGE_PERIOD_END);

        $query->orWhereHas('geoLocations', function (Builder $location) use ($yearFrom, $yearTo, $startYear, $endYear): void {
            $location
                ->where(function (Builder $period): void {
                    $period->whereNotNull('geo_locations.start_date')
                        ->orWhereNotNull('geo_locations.end_date');
                })
                ->where(function (Builder $start) use ($startYear, $yearTo): void {
                    $start->whereNull('geo_locations.start_date')
                        ->orWhereRaw("{$startYear} <= ?", [$yearTo]);
                })
                ->where(function (Builder $end) use ($endYear, $yearFrom): void {
                    $end->whereRaw(self::COVERAGE_PERIOD_END.' IS NULL')
                        ->orWhereRaw("{$endYear} >= ?", [$yearFrom]);
                });
        });
    }

    /**
     * Get the available year ranges for temporal filtering.
     *
     * Returns min/max years for each active date type that has data
     * in published resources. Results are cached for 1 hour. Coverage is also
     * available when only "Spatial and Temporal Coverage" has periods. The
     * Coverage date type setting does not apply to that section.
     *
     * @return array<string, array{min: int, max: int}>
     */
    public function getTemporalRange(?PortalScope $scope = null): array
    {
        $cacheKey = CacheKey::PORTAL_TEMPORAL_RANGE;

        /** @var array<string, array{min: int, max: int}> */
        return $this->rememberFacet($cacheKey, $scope, function () use ($scope): array {
            $ranges = $this->dateTypeYearRanges($scope);
            $periodRange = $this->coveragePeriodYearRange($scope);

            if ($periodRange !== null) {
                $dateRange = $ranges[self::COVERAGE_DATE_TYPE] ?? $periodRange;
                $ranges[self::COVERAGE_DATE_TYPE] = [
                    'min' => min($dateRange['min'], $periodRange['min']),
                    'max' => max($dateRange['max'], $periodRange['max']),
                ];
            }

            return $ranges;
        });
    }

    /**
     * Min/max years of the published dates for each active date type.
     *
     * @return array<string, array{min: int, max: int}>
     */
    private function dateTypeYearRanges(?PortalScope $scope): array
    {
        $activeSlugs = DateType::query()
            ->where('is_active', true)
            ->whereIn('slug', ['Created', 'Collected', self::COVERAGE_DATE_TYPE])
            ->pluck('slug')
            ->all();

        if ($activeSlugs === []) {
            return [];
        }

        // Query min/max years across date_value, start_date, and end_date
        // Only for resources with published landing pages
        $isSqlite = DB::getDriverName() === 'sqlite';

        // SQLite: MIN/MAX with multiple args act as scalar LEAST/GREATEST
        // MySQL: requires dedicated LEAST/GREATEST functions
        $dvYear = $this->yearExpression('dates.date_value');
        $sdYear = $this->yearExpression('dates.start_date');
        $edYear = $this->yearExpression('dates.end_date');

        // Fallback for open-ended ranges (NULL end_date) – treat as current year
        // so the slider range aligns with applyTemporalFilter() semantics.
        // Only applies when start_date is set (true date range), not for single dates.
        /** @var literal-string $currentYearFallback */
        $currentYearFallback = (string) date('Y');
        /** @var literal-string $openEndedMax */
        $openEndedMax = "CASE WHEN dates.start_date IS NOT NULL AND dates.end_date IS NULL THEN {$currentYearFallback} ELSE COALESCE({$edYear}, 0) END";

        if ($isSqlite) {
            $minYearExpr = "MIN(MIN(COALESCE({$dvYear}, 9999), COALESCE({$sdYear}, 9999), COALESCE({$edYear}, 9999))) as min_year";
            $maxYearExpr = "MAX(MAX(COALESCE({$dvYear}, 0), COALESCE({$sdYear}, 0), {$openEndedMax})) as max_year";
        } else {
            $minYearExpr = "MIN(LEAST(COALESCE({$dvYear}, 9999), COALESCE({$sdYear}, 9999), COALESCE({$edYear}, 9999))) as min_year";
            $maxYearExpr = "MAX(GREATEST(COALESCE({$dvYear}, 0), COALESCE({$sdYear}, 0), {$openEndedMax})) as max_year";
        }

        $results = $this->publishedRows('dates', $scope)
            ->join('date_types', 'dates.date_type_id', '=', 'date_types.id')
            ->whereIn('date_types.slug', $activeSlugs)
            ->select(
                'date_types.slug',
                DB::raw($minYearExpr),
                DB::raw($maxYearExpr),
            )
            ->groupBy('date_types.slug')
            ->orderBy('date_types.slug')
            ->get();

        $ranges = [];
        foreach ($results as $row) {
            $minYear = (int) $row->min_year;
            $maxYear = (int) $row->max_year;

            if ($minYear > 0 && $maxYear > 0 && $minYear <= $maxYear) {
                $ranges[$row->slug] = [
                    'min' => $minYear,
                    'max' => $maxYear,
                ];
            }
        }

        return $ranges;
    }

    /**
     * Min/max years of the published periods from "Spatial and Temporal Coverage".
     *
     * @return array{min: int, max: int}|null
     */
    private function coveragePeriodYearRange(?PortalScope $scope): ?array
    {
        $startYear = $this->yearExpression('geo_locations.start_date');
        $endYear = $this->yearExpression(self::COVERAGE_PERIOD_END);
        $periodEnd = self::COVERAGE_PERIOD_END;

        $row = $this->publishedRows('geo_locations', $scope)
            ->where(function (QueryBuilder $period): void {
                $period->whereNotNull('geo_locations.start_date')
                    ->orWhereNotNull('geo_locations.end_date');
            })
            ->selectRaw("MIN(COALESCE({$startYear}, {$endYear})) as min_year")
            ->selectRaw("MAX({$startYear}) as max_start_year")
            ->selectRaw("MAX({$endYear}) as max_end_year")
            ->selectRaw("MAX(CASE WHEN {$periodEnd} IS NULL THEN 1 ELSE 0 END) as has_open_end")
            ->first();

        $minYear = (int) ($row->min_year ?? 0);
        if ($row === null || $minYear <= 0) {
            return null;
        }

        // An open end reaches the current year, as for dates.
        $openEndYear = (int) $row->has_open_end === 1 ? (int) date('Y') : 0;

        return [
            'min' => $minYear,
            'max' => max($minYear, (int) $row->max_start_year, (int) $row->max_end_year, $openEndYear),
        ];
    }

    /** Rows of a resource-owned table that belong to published records in the portal scope. */
    private function publishedRows(string $table, ?PortalScope $scope): QueryBuilder
    {
        return DB::table($table)
            ->join('resources', "{$table}.resource_id", '=', 'resources.id')
            ->join('landing_pages', 'landing_pages.resource_id', '=', 'resources.id')
            ->leftJoin('resource_types', 'resource_types.id', '=', 'resources.resource_type_id')
            ->where('landing_pages.is_published', true)
            ->where('landing_pages.is_tombstone', false)
            ->when($scope === PortalScope::DOI, function ($query): void {
                $query->where(function ($typeQuery): void {
                    $typeQuery
                        ->whereNull('resource_types.slug')
                        ->orWhere('resource_types.slug', '!=', PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE);
                });
            })
            ->when(
                $scope === PortalScope::IGSN,
                fn ($query) => $query->where('resource_types.slug', PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE),
            );
    }

    /**
     * @template TValue
     *
     * @param  Closure(): TValue  $resolver
     * @return TValue
     */
    private function rememberFacet(CacheKey $cacheKey, ?PortalScope $scope, Closure $resolver): mixed
    {
        $versionService = app(PortalCacheVersionService::class);

        return app(FlexibleCacheService::class)->remember(
            $this->getCacheInstance(PortalCacheNamespace::tags($cacheKey, $scope)),
            PortalCacheNamespace::versionedKey(
                $cacheKey,
                $scope,
                $versionService->current($cacheKey, $scope),
            ),
            intdiv($cacheKey->ttl(), 2),
            $cacheKey->ttl(),
            $resolver,
            (int) config('bot_protection.portal_cache_lock_seconds', 15),
            (int) config('bot_protection.portal_cache_lock_wait_seconds', 10),
        );
    }

    /**
     * Build a cross-database SQL expression that extracts the year from a date column.
     *
     * Handles variable-granularity date strings (YYYY, YYYY-MM, YYYY-MM-DD).
     * SQLite uses SUBSTR, MySQL/MariaDB use LEFT with UNSIGNED, PostgreSQL uses
     * LEFT with INTEGER.
     *
     * @param  literal-string  $column
     * @return literal-string
     */
    private function yearExpression(string $column): string
    {
        return match (DB::getDriverName()) {
            'sqlite' => "CAST(SUBSTR({$column}, 1, 4) AS INTEGER)",
            'pgsql' => "CAST(LEFT({$column}, 4) AS INTEGER)",
            'mysql', 'mariadb' => "CAST(LEFT({$column}, 4) AS UNSIGNED)",
            default => throw new \RuntimeException('Unsupported database driver: '.DB::getDriverName()),
        };
    }

    /**
     * Apply spatial bounding box filter with intersects logic.
     *
     * A resource matches if ANY of its geo locations intersects the
     * search bounding box. Handles points (within bbox), bounding boxes
     * (rectangle overlap), and anti-meridian crossing.
     *
     * @param  Builder<Resource>  $query
     * @param  array{north: float, south: float, east: float, west: float}|null  $bounds
     */
    private function applyBoundsFilter(Builder $query, ?array $bounds): void
    {
        if ($bounds === null) {
            return;
        }

        $searchCrossesAM = $bounds['west'] > $bounds['east'];

        // Use a wrapping OR: a resource matches if ANY geo location passes
        // the standard checks (point/bbox/in_polygon_point) OR the resource
        // appears in the polygon-bbox-overlap subquery.
        //
        // The polygon bbox overlap uses a non-correlated IN subquery instead
        // of a correlated EXISTS because MySQL 8.0 cannot resolve correlated
        // JSON_TABLE column references when placed inside OR expressions.
        $query->where(function (Builder $boundsOr) use ($bounds, $searchCrossesAM): void {
            // Branch A: point, bounding-box, or in_polygon_point match
            $boundsOr->whereHas('geoLocations', function (Builder $q) use ($bounds, $searchCrossesAM): void {
                $q->where(function (Builder $inner) use ($bounds, $searchCrossesAM): void {
                    // Point within bounding box
                    $inner->where(function (Builder $point) use ($bounds, $searchCrossesAM): void {
                        $point->whereNotNull('point_latitude')
                            ->whereNotNull('point_longitude')
                            ->where('point_latitude', '>=', $bounds['south'])
                            ->where('point_latitude', '<=', $bounds['north']);

                        if ($searchCrossesAM) {
                            $point->where(function (Builder $lng) use ($bounds): void {
                                $lng->where('point_longitude', '>=', $bounds['west'])
                                    ->orWhere('point_longitude', '<=', $bounds['east']);
                            });
                        } else {
                            $point->where('point_longitude', '>=', $bounds['west'])
                                ->where('point_longitude', '<=', $bounds['east']);
                        }
                    })
                    // Bounding box overlaps (rectangle intersection)
                        ->orWhere(function (Builder $box) use ($bounds, $searchCrossesAM): void {
                            $box->whereNotNull('west_bound_longitude')
                                ->where('north_bound_latitude', '>=', $bounds['south'])
                                ->where('south_bound_latitude', '<=', $bounds['north']);

                            $box->where(function (Builder $lng) use ($bounds, $searchCrossesAM): void {
                                if ($searchCrossesAM) {
                                    $lng->where(function (Builder $storedNormal) use ($bounds): void {
                                        $storedNormal->whereColumn('west_bound_longitude', '<=', 'east_bound_longitude')
                                            ->where(function (Builder $overlap) use ($bounds): void {
                                                $overlap->where('east_bound_longitude', '>=', $bounds['west'])
                                                    ->orWhere('west_bound_longitude', '<=', $bounds['east']);
                                            });
                                    })->orWhere(function (Builder $storedCrossing): void {
                                        $storedCrossing->whereColumn('west_bound_longitude', '>', 'east_bound_longitude');
                                    });
                                } else {
                                    $lng->where(function (Builder $storedNormal) use ($bounds): void {
                                        $storedNormal->whereColumn('west_bound_longitude', '<=', 'east_bound_longitude')
                                            ->where('east_bound_longitude', '>=', $bounds['west'])
                                            ->where('west_bound_longitude', '<=', $bounds['east']);
                                    })->orWhere(function (Builder $storedCrossing) use ($bounds): void {
                                        $storedCrossing->whereColumn('west_bound_longitude', '>', 'east_bound_longitude')
                                            ->where(function (Builder $overlap) use ($bounds): void {
                                                $overlap->where('west_bound_longitude', '<=', $bounds['east'])
                                                    ->orWhere('east_bound_longitude', '>=', $bounds['west']);
                                            });
                                    });
                                }
                            });
                        })
                    // Polygon/line via representative in_polygon_point within bounds
                        ->orWhere(function (Builder $inPoint) use ($bounds, $searchCrossesAM): void {
                            $inPoint->whereNotNull('polygon_points')
                                ->whereNotNull('in_polygon_point_latitude')
                                ->whereNotNull('in_polygon_point_longitude')
                                ->where('in_polygon_point_latitude', '>=', $bounds['south'])
                                ->where('in_polygon_point_latitude', '<=', $bounds['north']);

                            if ($searchCrossesAM) {
                                $inPoint->where(function (Builder $lng) use ($bounds): void {
                                    $lng->where('in_polygon_point_longitude', '>=', $bounds['west'])
                                        ->orWhere('in_polygon_point_longitude', '<=', $bounds['east']);
                                });
                            } else {
                                $inPoint->where('in_polygon_point_longitude', '>=', $bounds['west'])
                                    ->where('in_polygon_point_longitude', '<=', $bounds['east']);
                            }
                        });
                });
            })
            // Branch B: polygon vertex bounding box overlaps search bounds.
            // Uses a non-correlated IN subquery instead of correlated EXISTS
            // because MySQL 8.0 cannot resolve correlated JSON_TABLE column
            // references when placed inside OR expressions at any level.
                ->orWhereRaw(...$this->buildPolygonBboxSubquery($bounds, $searchCrossesAM));
        });
    }

    /**
     * Build a raw SQL IN-clause for polygon bounding box overlap.
     *
     * Returns a [sql, bindings] tuple for use with whereRaw(). Extracts
     * min/max lat/lng from the polygon_points JSON array and checks whether
     * the polygon's vertex bounding box overlaps the search bounds. Uses
     * JSON_TABLE on MySQL/MariaDB, jsonb_array_elements on PostgreSQL,
     * and scalar json_each() subqueries on SQLite.
     *
     * MySQL uses a non-correlated IN subquery with JSON_TABLE in the FROM
     * clause instead of a correlated EXISTS, because MySQL 8.0 cannot resolve
     * correlated JSON_TABLE column references inside OR expressions.
     *
     * SQLite uses scalar subqueries (SELECT MAX/MIN FROM json_each()) in the
     * WHERE clause to avoid cross-join compatibility issues with json_each()
     * as a table-valued function inside IN subqueries.
     *
     * NOTE: For polygons that cross the anti-meridian (vertices spanning e.g.
     * 170° to -170°), MIN/MAX longitude produces a near-worldwide span and
     * may cause false-positive matches. A future improvement could detect
     * wrapped polygons (MAX(lng) - MIN(lng) > 180) and apply anti-meridian-aware
     * overlap logic similar to the stored bounding box handling.
     *
     * @param  array{north: float, south: float, east: float, west: float}  $bounds
     * @return array{literal-string, list<float>}
     */
    private function buildPolygonBboxSubquery(array $bounds, bool $searchCrossesAM): array
    {
        $driver = DB::getDriverName();
        $params = [$bounds['south'], $bounds['north'], $bounds['west'], $bounds['east']];

        if ($driver === 'mysql' || $driver === 'mariadb') {
            $lngHaving = $searchCrossesAM
                ? '(MAX(pt.lng) >= ? OR MIN(pt.lng) <= ?)'
                : '(MAX(pt.lng) >= ? AND MIN(pt.lng) <= ?)';

            $sql = 'resources.id IN ('
                .'SELECT DISTINCT gl.resource_id FROM geo_locations gl, '
                ."JSON_TABLE(gl.polygon_points, '\$[*]' COLUMNS("
                ."lat DOUBLE PATH '\$.latitude', "
                ."lng DOUBLE PATH '\$.longitude')) AS pt "
                .'WHERE gl.polygon_points IS NOT NULL '
                .'GROUP BY gl.id, gl.resource_id '
                .'HAVING MAX(pt.lat) >= ? AND MIN(pt.lat) <= ? AND '.$lngHaving
                .')';
        } elseif ($driver === 'pgsql') {
            $lngHaving = $searchCrossesAM
                ? "(MAX((elem->>'longitude')::float) >= ? OR MIN((elem->>'longitude')::float) <= ?)"
                : "(MAX((elem->>'longitude')::float) >= ? AND MIN((elem->>'longitude')::float) <= ?)";

            $sql = 'resources.id IN ('
                .'SELECT DISTINCT gl.resource_id FROM geo_locations gl, '
                .'jsonb_array_elements(gl.polygon_points::jsonb) AS elem '
                .'WHERE gl.polygon_points IS NOT NULL '
                .'GROUP BY gl.id, gl.resource_id '
                ."HAVING MAX((elem->>'latitude')::float) >= ? AND MIN((elem->>'latitude')::float) <= ? AND ".$lngHaving
                .')';
        } elseif ($driver === 'sqlite') {
            // CAST(? AS REAL) required because PDO binds float parameters as TEXT,
            // which can cause unexpected comparison semantics under SQLite's type
            // affinity rules (e.g. json_extract returns INTEGER but the bound
            // value is TEXT, leading to a textual instead of numeric comparison).
            $lngHaving = $searchCrossesAM
                ? "((SELECT MAX(json_extract(value, '$.longitude')) FROM json_each(polygon_points)) >= CAST(? AS REAL) "
                ."OR (SELECT MIN(json_extract(value, '$.longitude')) FROM json_each(polygon_points)) <= CAST(? AS REAL))"
                : "(SELECT MAX(json_extract(value, '$.longitude')) FROM json_each(polygon_points)) >= CAST(? AS REAL) "
                ."AND (SELECT MIN(json_extract(value, '$.longitude')) FROM json_each(polygon_points)) <= CAST(? AS REAL)";

            $sql = 'resources.id IN ('
                .'SELECT resource_id FROM geo_locations '
                .'WHERE polygon_points IS NOT NULL '
                ."AND (SELECT MAX(json_extract(value, '$.latitude')) FROM json_each(polygon_points)) >= CAST(? AS REAL) "
                ."AND (SELECT MIN(json_extract(value, '$.latitude')) FROM json_each(polygon_points)) <= CAST(? AS REAL) "
                .'AND '.$lngHaving
                .')';
        } else {
            throw new \RuntimeException('Unsupported database driver for polygon search: '.$driver);
        }

        return [$sql, $params];
    }

    /**
     * Transform a resource for portal display.
     *
     * @return array<string, mixed>
     */
    public function transformForPortal(Resource $resource): array
    {
        $mainTitle = $this->getMainTitle($resource);
        $creators = $this->formatCreators($resource);
        $geoLocations = $this->formatGeoLocations($resource);

        $resourceType = $resource->resourceType;

        return [
            'id' => $resource->id,
            'doi' => $resource->doi,
            'title' => $mainTitle,
            'creators' => $creators,
            'year' => $resource->publication_year,
            'resourceType' => $resourceType !== null ? $resourceType->name : 'Unknown',
            'resourceTypeSlug' => $resourceType?->slug,
            'isIgsn' => $resourceType?->slug === 'physical-object',
            'geoLocations' => $geoLocations,
            'landingPageUrl' => $resource->landingPage?->public_url,
        ];
    }

    /**
     * Get the main title from a resource.
     */
    private function getMainTitle(Resource $resource): string
    {
        $mainTitle = $resource->titles
            ->first(fn (Title $t): bool => $t->isMainTitle());

        if ($mainTitle !== null) {
            return $mainTitle->value;
        }

        $firstTitle = $resource->titles->first();

        if ($firstTitle !== null) {
            return $firstTitle->value;
        }

        return 'Untitled';
    }

    /**
     * Format creators for portal display.
     *
     * @return array<int, array{name: string, givenName: string|null}>
     */
    private function formatCreators(Resource $resource): array
    {
        return $resource->creators
            ->sortBy('position')
            ->map(function (ResourceCreator $creator): array {
                $creatorable = $creator->creatorable;

                if ($creatorable instanceof Person) {
                    $resolvedName = $this->creatorNameResolver->resolve($creator, $creatorable);

                    return [
                        'name' => $resolvedName['family_name'] ?? $resolvedName['name'],
                        'givenName' => $resolvedName['given_name'],
                    ];
                }

                // creatorable is Institution
                /** @var Institution $creatorable */
                return [
                    'name' => $creatorable->name,
                    'givenName' => null,
                ];
            })
            ->values()
            ->all();
    }

    /**
     * Format geo locations for portal display.
     *
     * @return array<int, array<string, mixed>>
     */
    private function formatGeoLocations(Resource $resource): array
    {
        return $resource->geoLocations
            ->reject(static fn (GeoLocation $geo): bool => $geo->isGlobalCoverage())
            ->map(function (GeoLocation $geo): array {
                return [
                    'id' => $geo->id,
                    'type' => $this->determineGeoType($geo),
                    'point' => $geo->point_latitude !== null && $geo->point_longitude !== null
                        ? ['lat' => (float) $geo->point_latitude, 'lng' => (float) $geo->point_longitude]
                        : null,
                    'bounds' => $geo->hasBox()
                        ? [
                            'north' => (float) $geo->north_bound_latitude,
                            'south' => (float) $geo->south_bound_latitude,
                            'east' => (float) $geo->east_bound_longitude,
                            'west' => (float) $geo->west_bound_longitude,
                        ]
                        : null,
                    'polygon' => $geo->polygon_points !== null
                        ? array_map(fn (array $p): array => ['lat' => $p['latitude'], 'lng' => $p['longitude']], $geo->polygon_points)
                        : null,
                ];
            })
            ->values()
            ->all();
    }

    /**
     * Determine the geo location type.
     */
    private function determineGeoType(GeoLocation $geo): string
    {
        // Prefer explicit geo_type column
        if ($geo->geo_type !== null) {
            return $geo->geo_type;
        }

        // Fall back to implicit detection for legacy rows
        if ($geo->polygon_points !== null && count($geo->polygon_points) >= 3) {
            return 'polygon';
        }

        if ($geo->hasBox()) {
            return 'box';
        }

        if ($geo->point_latitude !== null && $geo->point_longitude !== null) {
            return 'point';
        }

        return 'unknown';
    }
}

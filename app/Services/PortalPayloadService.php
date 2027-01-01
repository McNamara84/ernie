<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\PortalScope;
use App\Enums\PortalSort;
use App\Models\AlternateIdentifier;
use App\Models\Title;
use App\Services\Resources\ResourcePartySearchMatchService;
use App\Support\PortalIgsnSearchPattern;
use App\Support\SearchQueryTerms;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Http\Request;

/** Builds the initial public portal payload for HTTP and cache warm-up callers. */
final class PortalPayloadService
{
    public function __construct(
        private readonly PortalSearchService $searchService,
        private readonly KeywordSuggestionService $keywordService,
        private readonly PortalFilterService $filterService,
        private readonly ListingCountService $listingCountService,
        private readonly IgsnPortalFacetService $igsnFacetService,
        private readonly ResourcePartySearchMatchService $partySearchMatchService,
        private readonly PortalSortService $sortService,
    ) {}

    /** @return array<string, mixed> */
    public function build(Request $request, PortalScope $scope): array
    {
        $temporalRange = $this->searchService->getTemporalRange($scope);
        $filters = $this->filterService->fromRequest($request, $temporalRange, $scope);
        $paginator = $this->searchService->simpleSearch($filters);
        if ($paginator->isEmpty() && $filters['page'] > 1) {
            // The number of results changes over time, so an old page number is valid input. Only then is a count needed.
            $lastPage = max(1, (int) ceil($this->searchService->count($filters) / $filters['per_page']));
            $paginator = $this->searchService->simpleSearch([...$filters, 'page' => $lastPage]);
        }
        $filterFingerprint = $this->listingCountService->fingerprint($filters);
        $igsnFacets = $scope === PortalScope::IGSN
            ? $this->igsnFacetService->getFacets($filters)
            : null;

        $resourceModels = new Collection($paginator->items());
        $query = is_string($filters['query']) ? $filters['query'] : '';
        if ($scope === PortalScope::IGSN && (new PortalIgsnSearchPattern($query))->isMatchAll()) {
            $query = '';
        }
        $matchesByResource = $this->partySearchMatchService->resolveNames(
            $resourceModels,
            $query,
            allowWildcard: $scope === PortalScope::IGSN,
        );
        $sampleNameMatches = $scope === PortalScope::IGSN
            ? $this->sampleNameMatches($resourceModels, SearchQueryTerms::parse($query))
            : [];

        $resources = $resourceModels
            ->map(fn ($resource): array => [
                ...$this->searchService->transformForPortal($resource),
                'searchMatches' => $matchesByResource[$resource->id] ?? [],
                'sampleNameMatches' => $sampleNameMatches[$resource->id] ?? [],
            ])
            ->all();

        return [
            'portal' => $scope->frontendDescriptor(),
            'resources' => $resources,
            'pagination' => [
                'current_page' => $paginator->currentPage(),
                'last_page' => null,
                'per_page' => $paginator->perPage(),
                'total' => null,
                'from' => $paginator->firstItem() ?? 0,
                'to' => $paginator->lastItem() ?? 0,
                'has_more' => $paginator->hasMorePages(),
                'count_status' => 'pending',
                'filter_fingerprint' => $filterFingerprint,
            ],
            'filters' => $this->filterService->forFrontend($filters, $this->filterService->mapFilterEnabled($request)),
            'sorting' => [
                'active' => $this->sortService->active($filters)->value,
                'options' => array_map(
                    static fn (PortalSort $sort): string => $sort->value,
                    $this->sortService->options($filters),
                ),
            ],
            'thesaurusFacets' => $scope === PortalScope::DOI
                ? $this->keywordService->getThesaurusFacets($scope)
                : [],
            'igsnFacets' => $igsnFacets === null ? null : [
                'sampleTypes' => $igsnFacets['sampleTypes'],
                'materials' => $igsnFacets['materials'],
                'classifications' => $igsnFacets['classifications'],
                'geologicalAges' => $igsnFacets['geologicalAges'],
                'geologicalUnits' => $igsnFacets['geologicalUnits'],
            ],
            'temporalRange' => $temporalRange,
            'resourceTypeFacets' => $scope->showsResourceTypeFilter()
                ? $this->searchService->getResourceTypeFacets($scope)
                : [],
            'communityFacets' => $igsnFacets['communities']
                ?? $this->searchService->getCommunityFacets($scope),
        ];
    }

    /**
     * Follows the rule for parties: names with all terms, or else names with a term
     * that is missing in the DOI and titles.
     *
     * @param  Collection<int, \App\Models\Resource>  $resources
     * @param  list<string>  $terms
     * @return array<int, list<array{label: string, display_value: string}>>
     */
    private function sampleNameMatches(Collection $resources, array $terms): array
    {
        if ($resources->isEmpty() || $terms === []) {
            return [];
        }

        $matches = [];
        $identifiersByResource = AlternateIdentifier::query()
            ->whereIn('resource_id', $resources->modelKeys())
            ->whereIn('type', ['Local accession number', 'Local sample name'])
            ->orderBy('resource_id')
            ->orderBy('position')
            ->orderBy('id')
            ->get()
            ->unique(static fn (AlternateIdentifier $identifier): string => implode("\0", [
                $identifier->resource_id,
                $identifier->type,
                mb_strtolower($identifier->value),
            ]))
            ->groupBy('resource_id');

        foreach ($resources as $resource) {
            $identifiers = $identifiersByResource->get($resource->id);
            if ($identifiers === null) {
                continue;
            }

            $matching = $identifiers->filter(static fn (AlternateIdentifier $identifier): bool => SearchQueryTerms::missingIn(
                $terms,
                [$identifier->value],
                allowWildcard: true,
            ) === []);
            if ($matching->isEmpty()) {
                $otherTerms = SearchQueryTerms::missingIn(
                    $terms,
                    [(string) $resource->doi, ...$resource->titles->map(static fn (Title $title): string => $title->value)->all()],
                    allowWildcard: true,
                );
                $matching = $identifiers->filter(static fn (AlternateIdentifier $identifier): bool => SearchQueryTerms::missingIn(
                    $otherTerms,
                    [$identifier->value],
                    allowWildcard: true,
                ) !== $otherTerms);
            }

            foreach ($matching as $identifier) {
                $matches[$resource->id][] = [
                    'label' => $identifier->type,
                    'display_value' => $identifier->value,
                ];
            }
        }

        return $matches;
    }
}

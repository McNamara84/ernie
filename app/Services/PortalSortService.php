<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\PortalScope;
use App\Enums\PortalSort;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use App\Services\Resources\ResourcePartySearchNormalizerService;
use App\Support\IdentifierSearchQuery;
use App\Support\PortalIgsnSearchPattern;
use App\Support\SearchQueryTerms;
use Illuminate\Database\Eloquent\Builder;

/** Orders the results of the public portals. */
final class PortalSortService
{
    public function __construct(
        private readonly ResourcePartySearchNormalizerService $partySearchNormalizer,
        private readonly ResourceListingProjectionRefreshService $projectionRefreshScheduler,
    ) {}

    /** @param array<string, mixed> $filters */
    public function active(array $filters): PortalSort
    {
        $requested = $filters['sort'] ?? null;

        return PortalSort::resolve(is_string($requested) ? $requested : null, $this->searchText($filters) !== null);
    }

    /**
     * @param  array<string, mixed>  $filters
     * @return list<PortalSort>
     */
    public function options(array $filters): array
    {
        return PortalSort::options($this->searchText($filters) !== null);
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  array<string, mixed>  $filters
     */
    public function apply(Builder $query, array $filters): void
    {
        match ($this->active($filters)) {
            PortalSort::RELEVANCE => $this->orderByRelevance($query, (string) $this->searchText($filters), $this->isIgsn($filters)),
            PortalSort::RECENT => null,
            PortalSort::YEAR_DESC => $this->orderByYear($query, 'desc'),
            PortalSort::YEAR_ASC => $this->orderByYear($query, 'asc'),
            PortalSort::TITLE_ASC => $this->orderByTitle($query, 'asc'),
            PortalSort::TITLE_DESC => $this->orderByTitle($query, 'desc'),
        };

        // Records with equal values keep one order, so that no page repeats or skips a record.
        $query
            ->orderByDesc(
                LandingPage::select('published_at')
                    ->whereColumn('landing_pages.resource_id', 'resources.id')
                    ->limit(1),
            )
            ->orderByDesc('resources.created_at')
            ->orderByDesc('resources.id');
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  'asc'|'desc'  $direction
     */
    private function orderByYear(Builder $query, string $direction): void
    {
        $query
            ->orderByRaw('CASE WHEN resources.publication_year IS NULL THEN 1 ELSE 0 END')
            ->orderBy('resources.publication_year', $direction);
    }

    /**
     * @param  Builder<Resource>  $query
     * @param  'asc'|'desc'  $direction
     */
    private function orderByTitle(Builder $query, string $direction): void
    {
        $this->projectionRefreshScheduler->flushPending();

        $query
            ->select('resources.*')
            ->leftJoin('resource_listing_projections as portal_title', 'portal_title.resource_id', '=', 'resources.id')
            ->orderByRaw("CASE WHEN COALESCE(portal_title.main_title_sort, '') = '' THEN 1 ELSE 0 END")
            ->orderBy('portal_title.main_title_sort', $direction);
    }

    /**
     * Order by where the search text was found: as an identifier of the record,
     * as a whole in a title, with all words in a title, with some words in a
     * title, or only in other fields. Newer records come first at each level.
     *
     * @param  Builder<Resource>  $query
     */
    private function orderByRelevance(Builder $query, string $searchText, bool $isIgsn): void
    {
        $phrase = SearchQueryTerms::phrase($searchText);
        $identifiers = IdentifierSearchQuery::identityVariants($phrase, allowWildcard: $isIgsn);
        $termPatterns = array_map(
            fn (string $term): string => $this->titlePattern($term, $isIgsn),
            SearchQueryTerms::parse($searchText),
        );

        $isIdentifier = 'IN ('.implode(', ', array_fill(0, count($identifiers), '?')).')';
        $inTitle = "LOWER(titles.value) LIKE ? ESCAPE '!'";
        $allTerms = implode(' AND ', array_fill(0, count($termPatterns), $inTitle));
        $anyTerm = implode(' OR ', array_fill(0, count($termPatterns), $inTitle));

        /** @var literal-string $sql */
        $sql = <<<SQL
            CASE
                WHEN LOWER(resources.doi) {$isIdentifier} THEN 4
                WHEN EXISTS (
                    SELECT 1 FROM alternate_identifiers
                    WHERE alternate_identifiers.resource_id = resources.id
                        AND LOWER(alternate_identifiers.value) {$isIdentifier}
                ) THEN 4
                ELSE COALESCE((
                    SELECT MAX(CASE WHEN {$inTitle} THEN 3 WHEN {$allTerms} THEN 2 WHEN {$anyTerm} THEN 1 ELSE 0 END)
                    FROM titles
                    WHERE titles.resource_id = resources.id
                ), 0)
            END DESC
            SQL;

        $query->orderByRaw($sql, [
            ...$identifiers,
            ...$identifiers,
            $this->titlePattern($phrase, $isIgsn),
            ...$termPatterns,
            ...$termPatterns,
        ]);
        $this->orderByYear($query, 'desc');
    }

    /** Only the search of the IGSN Portal reads * as a wildcard. */
    private function titlePattern(string $text, bool $isIgsn): string
    {
        return $isIgsn
            ? (new PortalIgsnSearchPattern($text))->likePattern()
            : $this->partySearchNormalizer->likePattern(mb_strtolower($text));
    }

    /**
     * The entered text, or null if it does not limit the results.
     *
     * @param  array<string, mixed>  $filters
     */
    private function searchText(array $filters): ?string
    {
        $text = $filters['query'] ?? null;
        if (! is_string($text) || trim($text) === '') {
            return null;
        }

        return $this->isIgsn($filters) && (new PortalIgsnSearchPattern($text))->isMatchAll() ? null : $text;
    }

    /** @param array<string, mixed> $filters */
    private function isIgsn(array $filters): bool
    {
        return ($filters['portal_scope'] ?? null) === PortalScope::IGSN->value;
    }
}

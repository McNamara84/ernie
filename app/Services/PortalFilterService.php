<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\PortalScope;
use App\Enums\PortalSort;
use App\Enums\ScienceTopic;
use Illuminate\Http\Request;

/**
 * Normalizes the public portal's query-string filters for every consumer.
 *
 * Keeping this in one service prevents the paginated result list and the
 * asynchronously loaded map from drifting apart as filters evolve.
 */
final class PortalFilterService
{
    public const PAGE_SIZE_COOKIE = 'portal_page_size';

    /** Coverage periods can lie before 1900 or in the future, so every year up to four digits is allowed. */
    public const int MIN_TEMPORAL_YEAR = 1;

    public const int MAX_TEMPORAL_YEAR = 9999;

    private const PAGE_SIZES = ['20', '50', '100'];

    /** Far above every real page. Without a limit, the offset of a huge number does not fit into an integer. */
    private const int MAX_PAGE = 1_000_000;

    private const WORLD_BOUNDS = ['north' => 90.0, 'south' => -90.0, 'east' => 180.0, 'west' => -180.0];

    /**
     * @param  array<string, array{min: int, max: int}>  $temporalRange
     * @return array{
     *     portal_scope: string|null,
     *     query: string|null,
     *     topic: string|null,
     *     type: list<string>,
     *     exclude_type: string|null,
     *     keywords: list<string>,
     *     free_keywords: list<string>,
     *     thesaurus_keywords: list<string>,
     *     sample_types: list<string>,
     *     materials: list<string>,
     *     classifications: list<string>,
     *     geological_ages: list<string>,
     *     geological_units: list<string>,
     *     community: list<string>,
     *     bounds: array{north: float, south: float, east: float, west: float}|null,
     *     temporal: array{dateType: string, yearFrom: int, yearTo: int}|null,
     *     publication_years: array{from: int|null, to: int|null}|null,
     *     sort: string|null,
     *     page: int,
     *     per_page: int
     * }
     */
    public function fromRequest(Request $request, array $temporalRange, ?PortalScope $scope = null): array
    {
        $rawType = $request->query('type', []);
        $isLegacyDoi = is_string($rawType) && trim($rawType) === 'doi';

        // The legacy DOI filter means "everything except physical objects".
        // Keep the frontend type list empty so URL generation preserves
        // ?type=doi through the dedicated exclude_type flag.
        $typeSlugs = $isLegacyDoi ? [] : $this->normalizeTypeSlugs($rawType);

        if ($scope === PortalScope::DOI) {
            $typeSlugs = array_values(array_filter(
                $typeSlugs,
                static fn (string $slug): bool => $slug !== PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE,
            ));
        } elseif ($scope === PortalScope::IGSN) {
            $typeSlugs = [];
        }

        $legacyKeywords = $this->normalizeStringFilters($request->query('keywords', []));
        $freeKeywords = $this->normalizeStringFilters($request->query('free_keywords', []));
        $thesaurusKeywords = $scope === PortalScope::IGSN
            ? []
            : $this->normalizeStringFilters($request->query('thesaurus_keywords', []));

        if ($freeKeywords !== [] || $thesaurusKeywords !== []) {
            $legacyKeywords = [];
        }

        $query = $request->query('q');
        $sort = $request->query('sort');

        return [
            'portal_scope' => $scope?->value,
            'query' => is_string($query) ? $query : null,
            'topic' => $scope === PortalScope::IGSN ? null : $this->topicFromRequest($request),
            'type' => $typeSlugs,
            'exclude_type' => $scope === null && $isLegacyDoi ? PortalScope::PHYSICAL_SAMPLE_RESOURCE_TYPE : null,
            'keywords' => $legacyKeywords,
            'free_keywords' => $freeKeywords,
            'thesaurus_keywords' => $thesaurusKeywords,
            'sample_types' => $scope === PortalScope::IGSN
                ? $this->normalizeStringFilters($request->query('sample_types', []))
                : [],
            'materials' => $scope === PortalScope::IGSN
                ? $this->normalizeStringFilters($request->query('materials', []))
                : [],
            'classifications' => $scope === PortalScope::IGSN
                ? $this->normalizeStringFilters($request->query('classifications', []))
                : [],
            'geological_ages' => $scope === PortalScope::IGSN
                ? $this->normalizeStringFilters($request->query('geological_ages', []))
                : [],
            'geological_units' => $scope === PortalScope::IGSN
                ? $this->normalizeStringFilters($request->query('geological_units', []))
                : [],
            'community' => $this->normalizeStringFilters($request->query('community', [])),
            'bounds' => $this->mapFilterEnabled($request) ? $this->parseBounds($request) : null,
            'temporal' => $this->parseTemporal($request, $temporalRange),
            'publication_years' => $this->parsePublicationYears($request),
            'sort' => is_string($sort) ? PortalSort::tryFrom($sort)?->value : null,
            'page' => min(self::MAX_PAGE, max(1, (int) $request->query('page', 1))),
            'per_page' => self::perPage($request),
        ];
    }

    public static function perPage(Request $request): int
    {
        foreach ([$request->query('per_page'), $request->cookie(self::PAGE_SIZE_COOKIE)] as $size) {
            if (in_array($size, self::PAGE_SIZES, true)) {
                return (int) $size;
            }
        }

        return PortalSearchService::DEFAULT_PER_PAGE;
    }

    /**
     * Convert normalized backend filters to the public Inertia contract.
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function forFrontend(array $filters, bool $mapFilterEnabled = true): array
    {
        return [
            'query' => $filters['query'],
            'topic' => isset($filters['topic']) ? ScienceTopic::from($filters['topic'])->selection() : null,
            'type' => array_values($filters['type']),
            'exclude_type' => $filters['exclude_type'],
            'keywords' => array_values($filters['keywords']),
            'freeKeywords' => array_values($filters['free_keywords']),
            'thesaurusKeywords' => array_values($filters['thesaurus_keywords']),
            'sampleTypes' => array_values($filters['sample_types']),
            'materials' => array_values($filters['materials']),
            'classifications' => array_values($filters['classifications']),
            'geologicalAges' => array_values($filters['geological_ages']),
            'geologicalUnits' => array_values($filters['geological_units']),
            'community' => array_values($filters['community']),
            'mapFilterEnabled' => $mapFilterEnabled,
            'bounds' => $filters['bounds'],
            'temporal' => $filters['temporal'],
            'publicationYears' => $filters['publication_years'],
            'sort' => $filters['sort'],
        ];
    }

    public function mapFilterEnabled(Request $request): bool
    {
        return $request->query('map_filter') !== '0';
    }

    private function topicFromRequest(Request $request): ?string
    {
        $topic = $request->query('topic');
        if ($topic === null || $topic === '') {
            return null;
        }

        // All portal consumers use this normalizer, including map and count.
        abort_unless(is_string($topic) && ScienceTopic::tryFrom($topic) !== null, 422, 'Unknown science topic.');

        return $topic;
    }

    /**
     * @return array{north: float, south: float, east: float, west: float}|null
     */
    private function parseBounds(Request $request): ?array
    {
        $north = $request->query('north');
        $south = $request->query('south');
        $east = $request->query('east');
        $west = $request->query('west');

        if ($north === null || $south === null || $east === null || $west === null) {
            return null;
        }

        if (! is_numeric($north) || ! is_numeric($south) || ! is_numeric($east) || ! is_numeric($west)) {
            return null;
        }

        $bounds = [
            'north' => (float) $north,
            'south' => (float) $south,
            'east' => (float) $east,
            'west' => (float) $west,
        ];

        if ($bounds['north'] < -90.0 || $bounds['north'] > 90.0
            || $bounds['south'] < -90.0 || $bounds['south'] > 90.0
            || $bounds['east'] < -180.0 || $bounds['east'] > 180.0
            || $bounds['west'] < -180.0 || $bounds['west'] > 180.0
            || $bounds['north'] < $bounds['south']) {
            return null;
        }

        // Worldwide searches also include resources without coordinates.
        return $bounds === self::WORLD_BOUNDS ? null : $bounds;
    }

    /**
     * @param  array<string, array{min: int, max: int}>  $temporalRange
     * @return array{dateType: string, yearFrom: int, yearTo: int}|null
     */
    private function parseTemporal(Request $request, array $temporalRange): ?array
    {
        $dateType = $request->query('date_type');
        $yearFrom = $request->query('year_from');
        $yearTo = $request->query('year_to');

        if (! is_string($dateType)
            || ! in_array($dateType, ['Created', 'Collected', 'Coverage'], true)
            || ! isset($temporalRange[$dateType])
            || ! is_numeric($yearFrom)
            || ! is_numeric($yearTo)) {
            return null;
        }

        $yearFrom = (int) $yearFrom;
        $yearTo = (int) $yearTo;

        if ($yearFrom < self::MIN_TEMPORAL_YEAR || $yearTo > self::MAX_TEMPORAL_YEAR || $yearFrom > $yearTo) {
            return null;
        }

        $yearFrom = max($yearFrom, $temporalRange[$dateType]['min']);
        $yearTo = min($yearTo, $temporalRange[$dateType]['max']);

        if ($yearFrom > $yearTo) {
            return null;
        }

        return [
            'dateType' => $dateType,
            'yearFrom' => $yearFrom,
            'yearTo' => $yearTo,
        ];
    }

    /**
     * The publication year has its own parameters, because year_from and year_to
     * belong to the time filter. One of the two years is enough.
     *
     * @return array{from: int|null, to: int|null}|null
     */
    private function parsePublicationYears(Request $request): ?array
    {
        $from = $this->parseYear($request->query('publication_year_from'));
        $to = $this->parseYear($request->query('publication_year_to'));

        if (($from === null && $to === null) || ($from !== null && $to !== null && $from > $to)) {
            return null;
        }

        return ['from' => $from, 'to' => $to];
    }

    private function parseYear(mixed $value): ?int
    {
        $year = filter_var($value, FILTER_VALIDATE_INT, [
            'options' => ['min_range' => self::MIN_TEMPORAL_YEAR, 'max_range' => self::MAX_TEMPORAL_YEAR],
        ]);

        return $year === false ? null : $year;
    }

    /**
     * @return list<string>
     */
    private function normalizeTypeSlugs(mixed $raw): array
    {
        if (is_array($raw)) {
            return $this->normalizeStringFilters($raw);
        }

        if (is_string($raw) && trim($raw) !== '') {
            return array_values(PortalSearchService::mapLegacyTypeValue(trim($raw)) ?? []);
        }

        return [];
    }

    /**
     * @return list<string>
     */
    private function normalizeStringFilters(mixed $raw, int $limit = 20): array
    {
        $normalized = array_map(
            static fn (mixed $value): string => is_string($value) ? trim($value) : '',
            (array) $raw,
        );

        return array_values(array_slice(array_unique(array_filter(
            $normalized,
            static fn (string $value): bool => $value !== '',
        )), 0, $limit));
    }
}

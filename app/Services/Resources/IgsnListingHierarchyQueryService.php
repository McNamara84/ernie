<?php

declare(strict_types=1);

namespace App\Services\Resources;

use App\Models\Resource;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

final class IgsnListingHierarchyQueryService
{
    public const CHILDREN_PER_PAGE = 50;

    /**
     * @param  Builder<Resource>  $query
     * @return Builder<Resource>
     */
    public function roots(Builder $query): Builder
    {
        return $query->whereNotExists($this->entries()->selectRaw('1')
            ->whereColumn('resource_id', 'resources.id')->whereNotNull('parent_id'));
    }

    /**
     * @param  Builder<Resource>  $query
     * @return Builder<Resource>
     */
    public function children(Builder $query, int $parentId): Builder
    {
        return $query->whereIn('resources.id', $this->entries()->select('resource_id')->where('parent_id', $parentId));
    }

    /**
     * @param  list<int>  $ids
     * @return array<int, array{parent_id: ?int, child_count: int, parent_unavailable: bool, context: bool}>
     */
    public function rowDetails(array $ids): array
    {
        if ($ids === []) {
            return [];
        }

        $entries = $this->entries()->whereIntegerInRaw('resource_id', $ids)
            ->get(['resource_id', 'parent_id', 'parent_unavailable'])->keyBy('resource_id');
        $counts = $this->entries()->whereIntegerInRaw('parent_id', $ids)
            ->select('parent_id')->selectRaw('COUNT(*) AS child_count')->groupBy('parent_id')
            ->pluck('child_count', 'parent_id');
        $details = [];

        foreach ($ids as $id) {
            $entry = $entries->get($id);
            $details[$id] = [
                'parent_id' => $entry?->parent_id === null ? null : (int) $entry->parent_id,
                'child_count' => (int) $counts->get($id, 0),
                'parent_unavailable' => (bool) ($entry->parent_unavailable ?? false),
                'context' => false,
            ];
        }

        return $details;
    }

    /**
     * @param  list<int>  $matches
     * @return array<int, array{parent_id: ?int, parent_unavailable: bool}>
     */
    public function ancestorPaths(array $matches): array
    {
        $frontier = $matches;
        $paths = [];
        while ($frontier !== []) {
            $entries = $this->entries()->whereIntegerInRaw('resource_id', $frontier)
                ->get(['resource_id', 'parent_id', 'parent_unavailable'])->keyBy('resource_id');
            $next = [];
            foreach ($frontier as $id) {
                $entry = $entries->get($id);
                $parent = $entry?->parent_id === null ? null : (int) $entry->parent_id;
                $paths[$id] = [
                    'parent_id' => $parent,
                    'parent_unavailable' => (bool) ($entry->parent_unavailable ?? false),
                ];
                if ($parent !== null) {
                    $next[$parent] = true;
                }
            }
            $frontier = array_keys(array_diff_key($next, $paths));
        }

        return $paths;
    }

    /**
     * Read only the ancestor chain in one database snapshot. In particular,
     * a concurrent move cannot pair an old path with a new root generation.
     */
    public function familyGeneration(int $resourceId): ?string
    {
        if (! app(IgsnListingHierarchyIndexService::class)->tableIsAvailable()) {
            return null;
        }

        $generation = DB::scalar(<<<'SQL'
            WITH RECURSIVE ancestors AS (
                SELECT h.resource_id, h.parent_id, h.family_generation
                FROM igsn_listing_hierarchy h
                WHERE h.resource_id = ? AND h.indexed = 1
                UNION
                SELECT h.resource_id, h.parent_id, h.family_generation
                FROM igsn_listing_hierarchy h
                JOIN ancestors a ON a.parent_id = h.resource_id
                WHERE h.indexed = 1
            )
            SELECT family_generation FROM ancestors WHERE parent_id IS NULL
            SQL, [$resourceId]);

        return is_string($generation) ? $generation : null;
    }

    /**
     * Read the generations of all families that contain one of the samples.
     * Only ancestors are read, so the cost does not depend on the family size.
     *
     * @param  list<int>  $resourceIds
     * @return list<string>
     */
    public function familyGenerations(array $resourceIds): array
    {
        if ($resourceIds === [] || ! app(IgsnListingHierarchyIndexService::class)->tableIsAvailable()) {
            return [];
        }

        $roots = [];
        foreach (array_chunk($resourceIds, 500) as $batch) {
            foreach ($this->ancestorPaths($batch) as $id => $path) {
                if ($path['parent_id'] === null) {
                    $roots[$id] = true;
                }
            }
        }

        $generations = [];
        foreach (array_chunk(array_keys($roots), 500) as $batch) {
            foreach ($this->entries()->whereIntegerInRaw('resource_id', $batch)->whereNull('parent_id')
                ->whereNotNull('family_generation')->pluck('family_generation') as $generation) {
                $generations[(string) $generation] = true;
            }
        }

        return array_map(strval(...), array_keys($generations));
    }

    /**
     * Load whole families independently of list filters and pagination. The
     * roots come first so a single seed has a stable tree for serialization.
     *
     * @param  list<int>  $seeds
     * @return array<int, ?int> Resource ID => displayed parent ID.
     */
    public function familyParents(array $seeds, bool $logCycles = false): array
    {
        if ($seeds === [] || ! app(IgsnListingHierarchyIndexService::class)->tableIsAvailable()) {
            return [];
        }

        $paths = $this->ancestorPaths($seeds);
        $roots = array_keys(array_filter($paths, static fn (array $path): bool => $path['parent_id'] === null));
        $parents = [];
        foreach (array_chunk($roots, 500) as $batch) {
            foreach ($this->entries()->whereIntegerInRaw('resource_id', $batch)->whereNull('parent_id')
                ->get(['resource_id', 'candidate_parent_id']) as $row) {
                $parents[(int) $row->resource_id] = null;
                if ($logCycles && $row->candidate_parent_id !== null) {
                    Log::warning('Cycle detected while resolving IGSN sample family', [
                        'seed_resource_id' => $seeds[0],
                        'repeated_resource_id' => (int) $row->resource_id,
                    ]);
                }
            }
        }

        $frontier = array_keys($parents);
        while ($frontier !== []) {
            $next = [];
            foreach (array_chunk($frontier, 500) as $batch) {
                foreach ($this->entries()->whereIntegerInRaw('parent_id', $batch)->get(['resource_id', 'parent_id']) as $row) {
                    $id = (int) $row->resource_id;
                    if (! array_key_exists($id, $parents)) {
                        $parents[$id] = (int) $row->parent_id;
                        $next[] = $id;
                    }
                }
            }
            $frontier = $next;
        }

        return $parents;
    }

    /**
     * Order each family and sibling branch by its first match on this page.
     * Sibling positions, if given, replace that order below a parent.
     * A path stops at the first unavailable record.
     *
     * @param  list<int>  $matches
     * @param  array<int, array{parent_id: ?int, parent_unavailable: bool}>  $paths
     * @param  array<int, Resource>  $visible
     * @param  array<int, int>  $siblingPositions  Resource ID => position.
     * @return array<int, array{parent_id: ?int, child_count: int, parent_unavailable: bool, context: bool}>
     */
    public function orderedMatches(array $matches, array $paths, array $visible, array $siblingPositions = []): array
    {
        $matchSet = array_fill_keys($matches, true);
        $parents = [];
        $children = [];
        foreach ($matches as $id) {
            $branch = [];
            for ($cursor = $id; $cursor !== null && isset($visible[$cursor]) && ! array_key_exists($cursor, $parents); $cursor = $paths[$cursor]['parent_id']) {
                if (isset($branch[$cursor])) {
                    break;
                }
                $branch[$cursor] = true;
            }
            $parent = $cursor !== null && array_key_exists($cursor, $parents) ? $cursor : null;
            foreach (array_reverse(array_keys($branch)) as $member) {
                $parents[$member] = $parent;
                $children[$parent ?? 0][] = $member;
                $parent = $member;
            }
        }

        $rows = [];
        $stack = array_reverse($children[0] ?? []);
        while ($stack !== []) {
            $id = array_pop($stack);
            $direct = $children[$id] ?? [];
            if ($siblingPositions !== []) {
                usort($direct, static fn (int $left, int $right): int => ($siblingPositions[$left] ?? PHP_INT_MAX) <=> ($siblingPositions[$right] ?? PHP_INT_MAX));
            }
            $rows[$id] = [
                'parent_id' => $parents[$id],
                'child_count' => count($direct),
                'parent_unavailable' => $paths[$id]['parent_unavailable'] || ($parents[$id] === null && $paths[$id]['parent_id'] !== null),
                'context' => ! isset($matchSet[$id]),
            ];
            array_push($stack, ...array_reverse($direct));
        }

        return $rows;
    }

    private function entries(): QueryBuilder
    {
        return DB::table(IgsnListingHierarchyIndexService::TABLE)->where('indexed', true);
    }
}

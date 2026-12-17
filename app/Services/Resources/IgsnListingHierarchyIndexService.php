<?php

declare(strict_types=1);

namespace App\Services\Resources;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Shared index for the IGSN list and landing pages. Dirty markers participate
 * in the source transaction, including rollbacks of individual CSV rows.
 */
final class IgsnListingHierarchyIndexService
{
    public const TABLE = 'igsn_listing_hierarchy';

    private const BATCH_SIZE = 500;

    private ?bool $tableAvailable = null;

    private bool $scheduled = false;

    public function __construct(
        private readonly IgsnListingQueryService $listing,
        private readonly IgsnHierarchyReferenceService $references,
    ) {}

    public function markDirty(int ...$resourceIds): void
    {
        if ($resourceIds !== [] && $this->tableIsAvailable()) {
            $this->markRows($resourceIds);
            $this->scheduleRefresh();
        }
    }

    public function markResourceDeleted(int $resourceId): void
    {
        if (! $this->tableIsAvailable()) {
            return;
        }

        // A resource outside the IGSN inventory can still be an explicit parent.
        if ($this->rows()->where('resource_id', $resourceId)->orWhere('declared_parent_id', $resourceId)->exists()) {
            $this->markDirty($resourceId);
        }
    }

    private function scheduleRefresh(): void
    {
        if ($this->scheduled) {
            return;
        }

        // CSV rows use savepoints. Wait for all identifiers in the batch, including
        // bulk inserts that bypass Eloquent events, before resolving any links.
        $this->scheduled = true;
        DB::afterRollBack(function (): void {
            $this->scheduled = false;
        });
        DB::afterCommit(function (): void {
            $this->scheduled = false;
            // The source is already committed. A failed refresh rolls back its
            // own transaction and leaves the markers for the next reader.
            rescue($this->refreshPending(...));
        });
    }

    public function clear(): void
    {
        if ($this->tableIsAvailable()) {
            DB::table(IgsnHierarchyReferenceService::TABLE)->delete();
            $this->rows()->delete();
        }
    }

    public function resetTableAvailability(): void
    {
        $this->tableAvailable = null;
    }

    public function rebuild(): void
    {
        // Earlier migrations run before the full derived schema is installed.
        if (! $this->tableIsAvailable()) {
            return;
        }

        DB::transaction(function (): void {
            $this->rows()->update(['dirty' => true]);
            $this->listing->baseQuery()->select('resources.id')->chunkById(self::BATCH_SIZE, function ($resources): void {
                $this->markRows($resources->modelKeys());
            }, 'resources.id', 'id');
            $this->refreshPending();
        }, attempts: 3);
    }

    /** Return whether any pending relationships were refreshed. */
    public function refreshPending(): bool
    {
        if (! $this->tableIsAvailable() || ! $this->rows()->where('dirty', true)->exists()) {
            return false;
        }

        return DB::transaction(function (): bool {
            // A locking read serializes refreshes. Markers committed after this
            // read remain pending for the next request.
            $dirty = $this->rows()->where('dirty', true)->orderBy('resource_id')->lockForUpdate()
                ->pluck('resource_id')->map(static fn (mixed $id): int => (int) $id)->all();
            if ($dirty === []) {
                return false;
            }

            // Deleting a resource can clear its children's foreign keys in
            // the database without firing their Eloquent observers.
            $sourceIds = $dirty;
            foreach (array_chunk($dirty, self::BATCH_SIZE) as $ids) {
                foreach ($this->rows()->whereIn('declared_parent_id', $ids)->pluck('resource_id') as $id) {
                    $sourceIds[] = (int) $id;
                }
            }
            $sourceIds = array_values(array_unique($sourceIds));
            [$sources, $references] = $this->references->read($sourceIds);
            $affected = $this->references->affectedIds($sourceIds, $sources, $references);
            $oldPaths = $this->candidatePaths($affected);
            $oldRoots = array_keys($this->cycleRoots($oldPaths));
            $this->references->replace($sourceIds, $sources, $references);

            $candidates = $this->references->resolve($affected);
            $newPaths = $this->candidatePaths([...$affected, ...$oldRoots], $candidates);
            $newRoots = $this->cycleRoots($newPaths);
            $this->writeParents($newPaths, [...$affected, ...$oldRoots, ...array_keys($newRoots)], $newRoots);

            foreach (array_chunk($dirty, self::BATCH_SIZE) as $ids) {
                $this->rows()->whereIn('resource_id', $ids)->update(['dirty' => false]);
            }

            // Both paths include the roots left behind by a move or a split.
            // Stamp only current roots, atomically with the edges and markers.
            // A new UUID also prevents key reuse after deletion or a rebuild.
            $generation = (string) Str::uuid();
            foreach (array_chunk(array_keys($oldPaths + $newPaths), self::BATCH_SIZE) as $ids) {
                $this->rows()->whereIntegerInRaw('resource_id', $ids)->whereNull('parent_id')
                    ->update(['family_generation' => $generation]);
            }

            return true;
        }, attempts: 3);
    }

    /** @param array<array-key, int|string> $ids */
    private function markRows(array $ids): void
    {
        foreach (array_chunk(array_values(array_unique($ids)), self::BATCH_SIZE) as $batch) {
            $this->rows()->upsert(array_map(static fn (int|string $id): array => [
                'resource_id' => $id,
                'dirty' => true,
            ], $batch), ['resource_id'], ['dirty']);
        }
    }

    /**
     * Read previous or proposed ancestor paths together. Newly split cycles
     * still need their former root's edge restored.
     *
     * @param  list<int>  $ids
     * @param  array<int, array{parent: ?int, declared: bool}>  $overrides
     * @return array<int, array{parent: ?int, declared: bool}>
     */
    private function candidatePaths(array $ids, array $overrides = []): array
    {
        $paths = [];
        $visited = [];
        $frontier = array_values(array_unique($ids));
        while ($frontier !== []) {
            $visited += array_fill_keys($frontier, true);
            $next = [];
            foreach (array_chunk($frontier, self::BATCH_SIZE) as $batch) {
                foreach ($this->rows()->where('indexed', true)->whereIn('resource_id', $batch)
                    ->get(['resource_id', 'candidate_parent_id', 'parent_unavailable']) as $entry) {
                    $id = (int) $entry->resource_id;
                    $paths[$id] = $overrides[$id] ?? [
                        'parent' => $entry->candidate_parent_id === null ? null : (int) $entry->candidate_parent_id,
                        'declared' => $entry->candidate_parent_id !== null || (bool) $entry->parent_unavailable,
                    ];
                    $parent = $paths[$id]['parent'];
                    if ($parent !== null && ! isset($visited[$parent])) {
                        $next[$parent] = true;
                    }
                }
            }
            $frontier = array_keys($next);
        }

        return $paths;
    }

    /**
     * @param  array<int, array{parent: ?int, declared: bool}>  $paths
     * @return array<int, true>
     */
    private function cycleRoots(array $paths): array
    {
        $roots = [];
        $done = [];
        foreach (array_keys($paths) as $id) {
            $positions = [];
            for ($cursor = $id; $cursor !== null && isset($paths[$cursor]) && ! isset($done[$cursor]); $cursor = $paths[$cursor]['parent']) {
                if (isset($positions[$cursor])) {
                    $roots[min([$cursor, ...array_slice(array_keys($positions), $positions[$cursor] + 1)])] = true;

                    break;
                }
                $positions[$cursor] = count($positions);
            }
            $done += $positions;
        }

        return $roots;
    }

    /**
     * @param  array<int, array{parent: ?int, declared: bool}>  $paths
     * @param  list<int>  $ids
     * @param  array<int, true>  $cycleRoots
     */
    private function writeParents(array $paths, array $ids, array $cycleRoots): void
    {
        foreach (array_chunk(array_unique($ids), self::BATCH_SIZE) as $batch) {
            $rows = [];
            foreach ($batch as $id) {
                if (! isset($paths[$id])) {
                    continue;
                }
                $candidate = $paths[$id]['parent'];
                $parent = isset($cycleRoots[$id]) ? null : $candidate;
                $rows[] = [
                    'resource_id' => $id,
                    'candidate_parent_id' => $candidate,
                    'parent_id' => $parent,
                    'parent_unavailable' => $parent === null && $paths[$id]['declared'],
                ];
            }
            $this->rows()->upsert($rows, ['resource_id'], ['candidate_parent_id', 'parent_id', 'parent_unavailable']);
        }
    }

    public function tableIsAvailable(): bool
    {
        return $this->tableAvailable ??= Schema::hasTable(self::TABLE)
            && Schema::hasTable(IgsnHierarchyReferenceService::TABLE)
            && Schema::hasColumn(self::TABLE, 'family_generation');
    }

    private function rows(): Builder
    {
        return DB::table(self::TABLE);
    }
}

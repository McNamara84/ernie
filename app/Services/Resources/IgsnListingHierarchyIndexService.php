<?php

declare(strict_types=1);

namespace App\Services\Resources;

use App\Support\IgsnIdentifier;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Derived relationships for the internal IGSN list. Dirty markers participate
 * in the source transaction, including rollbacks of individual CSV rows.
 */
final class IgsnListingHierarchyIndexService
{
    public const TABLE = 'igsn_listing_hierarchy';

    private const BATCH_SIZE = 500;

    private ?bool $tableAvailable = null;

    public function __construct(private readonly IgsnListingQueryService $listing) {}

    public function markDirty(int ...$resourceIds): void
    {
        if ($resourceIds !== [] && $this->tableIsAvailable()) {
            $this->markRows($resourceIds);
        }
    }

    public function markResourceDeleted(int $resourceId): void
    {
        if (! $this->tableIsAvailable()) {
            return;
        }

        // A resource outside the IGSN inventory can still be an explicit parent.
        if ($this->rows()->where('resource_id', $resourceId)->orWhere('declared_parent_id', $resourceId)->exists()) {
            $this->markRows([$resourceId]);
        }
    }

    public function clear(): void
    {
        if ($this->tableIsAvailable()) {
            $this->rows()->delete();
        }
    }

    public function resetTableAvailability(): void
    {
        $this->tableAvailable = null;
    }

    public function rebuild(): void
    {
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
        if (! $this->rows()->where('dirty', true)->exists()) {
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
            $sources = $this->readSources($sourceIds);
            $affected = $this->affectedIds($sourceIds, $sources);
            $oldRoots = array_keys($this->cycleRoots($this->candidatePaths($affected)));
            $this->replaceSources($sourceIds, $sources);

            $candidates = $this->resolveCandidates($affected);
            $newPaths = $this->candidatePaths([...$affected, ...$oldRoots], $candidates);
            $newRoots = $this->cycleRoots($newPaths);
            $this->writeParents($newPaths, [...$affected, ...$oldRoots, ...array_keys($newRoots)], $newRoots);

            foreach (array_chunk($dirty, self::BATCH_SIZE) as $ids) {
                $this->rows()->whereIn('resource_id', $ids)->update(['dirty' => false]);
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
     * @param  list<int>  $ids
     * @return array<int, array{resource_id: int, identifier_key: ?string, declared_parent_id: ?int, declared_parent_key: ?string, has_parent_declaration: bool, indexed: bool}>
     */
    private function readSources(array $ids): array
    {
        $sources = [];
        foreach (array_chunk($ids, self::BATCH_SIZE) as $batch) {
            $rows = $this->listing->baseQuery()
                ->join('igsn_metadata', 'igsn_metadata.resource_id', '=', 'resources.id')
                ->whereIntegerInRaw('resources.id', $batch)
                ->toBase()
                ->get(['resources.id', 'resources.doi', 'igsn_metadata.parent_resource_id']);

            /** @var array<int, array<string, ?string>> $declarations */
            $declarations = [];
            $withoutParent = $rows->whereNull('parent_resource_id')->pluck('id')->all();
            if ($withoutParent !== []) {
                foreach (DB::table('related_identifiers')
                    ->join('identifier_types', 'identifier_types.id', '=', 'related_identifiers.identifier_type_id')
                    ->join('relation_types', 'relation_types.id', '=', 'related_identifiers.relation_type_id')
                    ->where('identifier_types.slug', 'IGSN')
                    ->where('relation_types.slug', 'IsPartOf')
                    ->whereIn('related_identifiers.resource_id', $withoutParent)
                    ->get(['related_identifiers.resource_id', 'related_identifiers.identifier']) as $relation) {
                    $identifier = trim((string) $relation->identifier);
                    $key = $this->identifierKey($identifier);
                    // Track malformed declarations too, so another distinct
                    // declaration does not silently win over an ambiguous one.
                    $declarations[(int) $relation->resource_id][$key ?? 'invalid:'.$identifier] = $key;
                }
            }

            foreach ($rows as $row) {
                $id = (int) $row->id;
                $keys = $declarations[$id] ?? [];
                $sources[$id] = [
                    'resource_id' => $id,
                    'identifier_key' => $this->identifierKey((string) $row->doi),
                    'declared_parent_id' => $row->parent_resource_id === null ? null : (int) $row->parent_resource_id,
                    'declared_parent_key' => count($keys) === 1 ? reset($keys) : null,
                    'has_parent_declaration' => $row->parent_resource_id !== null || $keys !== [],
                    'indexed' => true,
                ];
            }
        }

        return $sources;
    }

    private function identifierKey(string $identifier): ?string
    {
        $identifier = trim($identifier);
        if (preg_match('~^https?://(?:dx\.)?doi\.org/(.+)$~iD', $identifier, $match) === 1) {
            $identifier = $match[1];
        }

        $normalized = preg_match('~^10\.\d{4,9}/\S+$~D', $identifier) === 1
            ? strtolower($identifier)
            : IgsnIdentifier::normalizeInputToDoi($identifier);

        return $normalized !== null && mb_strlen($normalized) <= 255 ? $normalized : null;
    }

    /**
     * @param  list<int>  $dirty
     * @param  array<int, array{identifier_key: ?string}>  $sources
     * @return list<int>
     */
    private function affectedIds(array $dirty, array $sources): array
    {
        $affected = $dirty;
        $keys = array_column($sources, 'identifier_key');
        foreach (array_chunk($dirty, self::BATCH_SIZE) as $batch) {
            array_push($keys, ...$this->rows()->whereIn('resource_id', $batch)->pluck('identifier_key')->all());
        }

        $keys = array_values(array_unique(array_filter($keys)));
        foreach (array_chunk($keys, self::BATCH_SIZE) as $batch) {
            foreach ($this->rows()->whereIn('declared_parent_key', $batch)->pluck('resource_id') as $id) {
                $affected[] = (int) $id;
            }
        }

        return array_values(array_unique($affected));
    }

    /**
     * @param  list<int>  $dirty
     * @param  array<int, array{resource_id: int, identifier_key: ?string, declared_parent_id: ?int, declared_parent_key: ?string, has_parent_declaration: bool, indexed: bool}>  $sources
     */
    private function replaceSources(array $dirty, array $sources): void
    {
        foreach (array_chunk(array_diff($dirty, array_keys($sources)), self::BATCH_SIZE) as $batch) {
            $this->rows()->whereIn('resource_id', $batch)->delete();
        }
        foreach (array_chunk($sources, self::BATCH_SIZE) as $batch) {
            $this->rows()->upsert($batch, ['resource_id'], [
                'identifier_key', 'declared_parent_id', 'declared_parent_key', 'has_parent_declaration', 'indexed',
            ]);
        }
    }

    /**
     * @param  list<int>  $ids
     * @return array<int, ?int>
     */
    private function resolveCandidates(array $ids): array
    {
        $candidates = [];
        foreach (array_chunk($ids, self::BATCH_SIZE) as $batch) {
            $entries = $this->rows()->where('indexed', true)->whereIn('resource_id', $batch)->get();
            $explicitIds = $entries->whereNotNull('declared_parent_id')->pluck('declared_parent_id')->unique()->all();
            $parentKeys = $entries->whereNotNull('declared_parent_key')->pluck('declared_parent_key')->unique()->all();
            $explicitParents = $explicitIds === [] ? [] : $this->rows()->where('indexed', true)
                ->whereIn('resource_id', $explicitIds)->pluck('resource_id')->flip()->all();
            $parentsByKey = $parentKeys === [] ? collect() : $this->rows()->where('indexed', true)
                ->whereIn('identifier_key', $parentKeys)->get(['resource_id', 'identifier_key'])->groupBy('identifier_key');

            foreach ($entries as $entry) {
                if ($entry->declared_parent_id !== null) {
                    $parent = isset($explicitParents[(int) $entry->declared_parent_id]) ? (int) $entry->declared_parent_id : null;
                } else {
                    $matches = $parentsByKey->get((string) $entry->declared_parent_key, collect());
                    $parent = $matches->count() === 1 ? (int) $matches->first()->resource_id : null;
                }
                $candidates[(int) $entry->resource_id] = $parent;
            }
        }

        return $candidates;
    }

    /**
     * Read previous or proposed ancestor paths together. Newly split cycles
     * still need their former root's edge restored.
     *
     * @param  list<int>  $ids
     * @param  array<int, ?int>  $overrides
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
                    ->get(['resource_id', 'candidate_parent_id', 'has_parent_declaration']) as $entry) {
                    $id = (int) $entry->resource_id;
                    $parent = array_key_exists($id, $overrides)
                        ? $overrides[$id]
                        : ($entry->candidate_parent_id === null ? null : (int) $entry->candidate_parent_id);
                    $paths[$id] = ['parent' => $parent, 'declared' => (bool) $entry->has_parent_declaration];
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

    private function tableIsAvailable(): bool
    {
        return $this->tableAvailable ??= Schema::hasTable(self::TABLE);
    }

    private function rows(): Builder
    {
        return DB::table(self::TABLE);
    }
}

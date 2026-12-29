<?php

declare(strict_types=1);

namespace App\Services\Resources;

use App\Models\RelatedIdentifier;
use App\Support\IgsnIdentifier;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use stdClass;

/**
 * Normalized local references for the shared IGSN hierarchy. Only the derived
 * tables change. Registrations and exports continue to use original assertions.
 *
 * @phpstan-type Source array{resource_id: int, identifier_key: ?string, declared_parent_id: ?int, declared_parent_key: ?string, has_parent_declaration: bool, indexed: bool}
 * @phpstan-type Reference array{source_resource_id: int, kind: string, target_key: string}
 */
final class IgsnHierarchyReferenceService
{
    public const TABLE = 'igsn_hierarchy_references';

    private const BATCH_SIZE = 500;

    public function __construct(private readonly IgsnListingQueryService $listing) {}

    /**
     * @param  list<int>  $ids
     * @return array{array<int, Source>, list<Reference>}
     */
    public function read(array $ids): array
    {
        $sources = [];
        $references = [];
        $inverse = RelatedIdentifier::getOppositeRelationType('IsPartOf');

        foreach (array_chunk($ids, self::BATCH_SIZE) as $batch) {
            $rows = $this->listing->baseQuery()
                ->join('igsn_metadata', 'igsn_metadata.resource_id', '=', 'resources.id')
                ->whereIntegerInRaw('resources.id', $batch)
                ->toBase()
                ->get([
                    'resources.id',
                    'resources.doi',
                    'igsn_metadata.parent_resource_id',
                    'igsn_metadata.description_json->parent_igsn_handle as legacy_parent',
                ]);
            if ($rows->isEmpty()) {
                continue;
            }

            // A sample with an explicit parent may itself declare several children.
            $relations = DB::table('related_identifiers as ri')
                ->join('identifier_types as types', 'types.id', '=', 'ri.identifier_type_id')
                ->join('relation_types as relations', 'relations.id', '=', 'ri.relation_type_id')
                ->whereIn('types.slug', ['IGSN', 'DOI'])
                ->whereIn('relations.slug', ['IsPartOf', $inverse])
                ->whereIntegerInRaw('ri.resource_id', $rows->pluck('id')->all())
                ->get(['ri.resource_id', 'ri.identifier', 'types.slug as type', 'relations.slug as kind'])
                ->groupBy('resource_id');

            foreach ($rows as $row) {
                $id = (int) $row->id;
                $parents = [];
                $targets = [];
                foreach ($relations->get($id, []) as $relation) {
                    $value = IgsnIdentifier::parentDeclaration($relation->identifier);
                    if ($value === null) {
                        continue;
                    }
                    $key = self::identifierKey($value, $relation->type === 'DOI');
                    if ($relation->kind === 'IsPartOf' && $relation->type === 'IGSN') {
                        // An invalid or conflicting parent must not silently select a fallback.
                        $parents[$key ?? 'invalid:'.$value] = $key;
                    } elseif ($key !== null) {
                        $targets[$relation->kind][$key] = true;
                    }
                }

                $legacy = is_string($row->legacy_parent) ? IgsnIdentifier::parentDeclaration($row->legacy_parent) : null;
                if ($legacy !== null && ($key = self::identifierKey($legacy)) !== null) {
                    $targets['legacy'][$key] = true;
                }
                foreach ($targets as $kind => $keys) {
                    foreach (array_keys($keys) as $key) {
                        $references[] = ['source_resource_id' => $id, 'kind' => $kind, 'target_key' => $key];
                    }
                }
                $sources[$id] = [
                    'resource_id' => $id,
                    'identifier_key' => self::identifierKey((string) $row->doi),
                    'declared_parent_id' => $row->parent_resource_id === null ? null : (int) $row->parent_resource_id,
                    'declared_parent_key' => count($parents) === 1 ? reset($parents) : null,
                    'has_parent_declaration' => $row->parent_resource_id !== null || $parents !== [],
                    'indexed' => true,
                ];
            }
        }

        return [$sources, $references];
    }

    /** Two identifiers with the same key name the same sample. */
    public static function identifierKey(string $identifier, bool $doiOnly = false): ?string
    {
        $value = IgsnIdentifier::completeDoi($identifier);
        if (! $doiOnly) {
            $value ??= IgsnIdentifier::legacyHandle($identifier) ?? IgsnIdentifier::normalizeInputToDoi($identifier);
        }

        return $value !== null && mb_strlen($value) <= 255 ? strtolower($value) : null;
    }

    /**
     * Retain both sets of target keys across renames, deletions and changes in
     * uniqueness. Even an unresolved HasPart can become resolvable later.
     *
     * @param  list<int>  $dirty
     * @param  array<int, Source>  $sources
     * @param  list<Reference>  $references
     * @return list<int>
     */
    public function affectedIds(array $dirty, array $sources, array $references): array
    {
        $affected = $dirty;
        $keys = array_column($sources, 'identifier_key');
        $children = [];
        foreach ($references as $reference) {
            if ($reference['kind'] === 'HasPart') {
                $children[] = $reference['target_key'];
            }
        }
        foreach (array_chunk($dirty, self::BATCH_SIZE) as $batch) {
            array_push($keys, ...$this->rows()->whereIn('resource_id', $batch)->pluck('identifier_key')->all());
            array_push($children, ...DB::table(self::TABLE)->whereIn('source_resource_id', $batch)
                ->where('kind', 'HasPart')->pluck('target_key')->all());
        }

        $keys = array_values(array_unique(array_filter($keys)));
        foreach (array_chunk($keys, self::BATCH_SIZE) as $batch) {
            array_push($affected, ...$this->rows()->whereIn('declared_parent_key', $batch)->pluck('resource_id')->all());
            array_push($affected, ...DB::table(self::TABLE)->whereIn('kind', ['legacy', 'IsPartOf'])
                ->whereIn('target_key', $batch)->pluck('source_resource_id')->all());
        }
        foreach (array_chunk(array_unique([...$children, ...$keys]), self::BATCH_SIZE) as $batch) {
            array_push($affected, ...$this->rows()->whereIn('identifier_key', $batch)->pluck('resource_id')->all());
        }

        return array_values(array_unique(array_map('intval', $affected)));
    }

    /**
     * @param  list<int>  $dirty
     * @param  array<int, Source>  $sources
     * @param  list<Reference>  $references
     */
    public function replace(array $dirty, array $sources, array $references): void
    {
        foreach (array_chunk($dirty, self::BATCH_SIZE) as $batch) {
            DB::table(self::TABLE)->whereIn('source_resource_id', $batch)->delete();
        }
        foreach (array_chunk($references, self::BATCH_SIZE) as $batch) {
            DB::table(self::TABLE)->insert($batch);
        }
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
     * @return array<int, array{parent: ?int, declared: bool}>
     */
    public function resolve(array $ids): array
    {
        $resolved = [];
        foreach (array_chunk($ids, self::BATCH_SIZE) as $batch) {
            $entries = $this->rows()->where('indexed', true)->whereIn('resource_id', $batch)->get();
            $explicitIds = $entries->whereNotNull('declared_parent_id')->pluck('declared_parent_id')->unique()->all();
            $explicit = $explicitIds === [] ? [] : $this->rows()->where('indexed', true)
                ->whereIn('resource_id', $explicitIds)->pluck('resource_id')->flip()->all();

            $incoming = DB::table(self::TABLE)->where('kind', 'HasPart')
                ->whereIn('target_key', $entries->pluck('identifier_key')->filter()->unique()->all())
                ->get(['source_resource_id', 'target_key'])->groupBy('target_key');
            $outgoing = DB::table(self::TABLE)->whereIn('kind', ['legacy', 'IsPartOf'])
                ->whereIn('source_resource_id', $batch)->get()->groupBy('source_resource_id');

            $keys = [...$entries->pluck('declared_parent_key')->all(), ...$incoming->keys()->all()];
            foreach ($outgoing as $targets) {
                array_push($keys, ...$targets->pluck('target_key')->all());
            }
            $matches = [];
            foreach (array_chunk(array_unique(array_filter($keys)), self::BATCH_SIZE) as $keyBatch) {
                foreach ($this->rows()->where('indexed', true)->whereIn('identifier_key', $keyBatch)
                    ->get(['resource_id', 'identifier_key']) as $row) {
                    $matches[$row->identifier_key][] = (int) $row->resource_id;
                }
            }

            foreach ($entries as $entry) {
                $id = (int) $entry->resource_id;
                if ($entry->declared_parent_id !== null) {
                    $parent = (int) $entry->declared_parent_id;
                    $resolved[$id] = ['parent' => isset($explicit[$parent]) ? $parent : null, 'declared' => true];

                    continue;
                }

                $resolved[$id] = $this->resolveReferences(
                    $entry,
                    $incoming->get($entry->identifier_key, []),
                    $outgoing->get($id, []),
                    $matches,
                );
            }
        }

        return $resolved;
    }

    /**
     * Normalize child IsPartOf parent and parent HasPart child to a single
     * parent ID. A conflicting declaration must never activate the fallback.
     *
     * @param  iterable<stdClass>  $incoming
     * @param  iterable<stdClass>  $outgoing
     * @param  array<string, list<int>>  $matches
     * @return array{parent: ?int, declared: bool}
     */
    private function resolveReferences(stdClass $entry, iterable $incoming, iterable $outgoing, array $matches): array
    {
        $unresolved = ['parent' => null, 'declared' => true];
        $parents = [];
        if ($entry->has_parent_declaration) {
            $targets = $matches[$entry->declared_parent_key] ?? [];
            if (count($targets) !== 1) {
                return $unresolved;
            }
            $parents[$targets[0]] = true;
        }

        foreach ($incoming as $reference) {
            if (count($matches[$entry->identifier_key] ?? []) !== 1) {
                return $unresolved;
            }
            $parents[(int) $reference->source_resource_id] = true;
        }

        $legacy = null;
        foreach ($outgoing as $reference) {
            $targets = $matches[$reference->target_key] ?? [];
            if ($reference->kind === 'legacy') {
                $legacy = $targets;
            } elseif (count($targets) === 1) {
                $parents[$targets[0]] = true;
            } elseif ($targets !== []) {
                return $unresolved;
            }
            // A DOI without a local sample target may refer to a publication.
        }
        if ($parents === [] && $legacy !== null) {
            return count($legacy) === 1 ? ['parent' => $legacy[0], 'declared' => true] : $unresolved;
        }

        return [
            'parent' => count($parents) === 1 ? array_key_first($parents) : null,
            'declared' => $parents !== [],
        ];
    }

    private function rows(): Builder
    {
        return DB::table(IgsnListingHierarchyIndexService::TABLE);
    }
}

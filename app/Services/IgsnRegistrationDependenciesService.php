<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\IgsnRegistrationItemStatus;
use App\Exceptions\DataCiteVerificationException;
use App\Models\IgsnRegistrationRun;
use App\Models\Resource;
use App\Services\Igsn\IgsnPublicationCheckService;
use App\Support\IgsnBulkOperation;
use App\Support\IgsnIdentifier;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;

/**
 * @phpstan-import-type RegistrationCheck from IgsnPublicationCheckService
 *
 * @phpstan-type ParentReference array{resource_id: ?int, identifier: string}
 * @phpstan-type ParentLinks array<int, ParentReference>
 */
final class IgsnRegistrationDependenciesService
{
    private const RELATIONS = [
        'igsnMetadata', 'relatedIdentifiers.identifierType', 'relatedIdentifiers.relationType', 'landingPage',
        'successfulDoiPublications:id,resource_id,doi', 'latestDoiPublication:id,resource_id,operation,status',
    ];

    public function __construct(
        private readonly IgsnHistoricalRegistrationService $historical,
        private readonly IgsnExternalParentRegistrationService $external,
    ) {}

    /**
     * Read the stored relationships before visibility filtering or cycle removal.
     *
     * @param  list<int>  $ids
     * @return array{parents: ParentLinks, resources: Collection<int, Resource>, already_registered: list<int>, registration_checks: array<int, RegistrationCheck>}
     */
    public function graph(array $ids, bool $firstRegistrationsOnly = false, bool $simulation = false): array
    {
        $resources = $this->load($ids);
        $frontier = $ids;
        $alreadyRegistered = [];
        $historicalRegistrations = [];
        if ($firstRegistrationsOnly) {
            if (! $simulation) {
                $historical = $resources->filter(fn (Resource $sample): bool => $sample->needsHistoricalIgsnVerification());
                $historicalRegistrations = $this->registeredForPlanning($historical, simulation: false, includeExternalParents: false);
            }
            foreach ($resources as $sample) {
                if ($sample->hasConfirmedIgsnRegistration() || isset($historicalRegistrations[$sample->id])) {
                    $alreadyRegistered[] = $sample->id;
                }
            }
            $frontier = array_values(array_diff($ids, $alreadyRegistered));
        }
        $visited = [];
        $parents = [];

        while ($frontier !== []) {
            $idsToLoad = [];
            $declared = [];
            foreach ($frontier as $id) {
                $visited[$id] = true;
                $sample = $resources->get($id);
                $metadata = $sample?->igsnMetadata;
                if ($sample === null || $metadata === null) {
                    continue;
                }
                if ($metadata->parent_resource_id !== null) {
                    $parentId = $metadata->parent_resource_id;
                    if (! $resources->has($parentId)) {
                        $idsToLoad[] = $parentId;
                    }

                    continue;
                }
                $declaration = $this->declaredIdentifier($sample);
                if ($declaration !== null) {
                    $declared[$id] = $declaration;
                }
            }

            $resources = $resources->union($this->load(array_values(array_unique($idsToLoad))));
            $candidates = $this->candidates($declared);
            $byIdentifier = [];
            foreach ($candidates as $candidate) {
                $byIdentifier[$this->identifier($candidate)][] = $candidate;
            }
            $next = [];
            foreach ($frontier as $id) {
                $sample = $resources->get($id);
                if ($sample === null || $sample->igsnMetadata === null) {
                    continue;
                }
                $reference = $this->resolveParent($sample, $resources, $byIdentifier, $declared[$id] ?? null);
                if ($reference === null) {
                    continue;
                }
                $parents[$id] = $reference;
                $parentId = $reference['resource_id'];
                if ($parentId !== null && ! array_key_exists($parentId, $visited)) {
                    $next[$parentId] = $parentId;
                }
            }
            $resources = $resources->union($candidates->keyBy('id'));
            $frontier = array_values($next);
        }

        ksort($parents);

        return ['parents' => $parents, 'resources' => $resources, 'already_registered' => $alreadyRegistered,
            'registration_checks' => array_filter($historicalRegistrations, 'is_array')];
    }

    /**
     * @param  list<int>  $ids
     * @param  ParentLinks  $parents
     * @return list<int>
     */
    public function parentFirst(array $ids, array $parents): array
    {
        $ordered = [];
        foreach ($ids as $id) {
            $path = [];
            for ($current = $id; $current !== null && ! isset($ordered[$current]); $current = $parents[$current]['resource_id'] ?? null) {
                if (isset($path[$current])) {
                    throw new DataCiteVerificationException('igsn_parent_cycle', 'The parent chain contains a cycle involving IGSN '.$parents[$current]['identifier'].'. Correct the parent links before registering.');
                }
                $path[$current] = $current;
            }
            $ordered += array_reverse($path, preserve_keys: true);
        }

        return array_values($ordered);
    }

    /**
     * @param  Collection<int, Resource>  $samples
     * @return array<int, RegistrationCheck|true>
     */
    public function registeredForPlanning(Collection $samples, bool $simulation, bool $includeExternalParents = true): array
    {
        $registered = [];
        $historical = [];
        foreach ($samples as $sample) {
            if ($this->locallyRegistered($sample, $simulation, $includeExternalParents)) {
                $registered[$sample->id] = true;
            } elseif (! $simulation && $sample->needsHistoricalIgsnVerification()) {
                $historical[$sample->id] = $this->identifier($sample);
            }
        }

        $verified = $this->historical->registeredForPlanning(array_values(array_unique($historical)), $includeExternalParents);
        foreach ($historical as $id => $doi) {
            if (isset($verified[$doi])) {
                $registered[$id] = $verified[$doi];
            }
        }

        return $registered;
    }

    /** @param ParentLinks $parents */
    public function assertExternalRegistrations(array $parents): void
    {
        $identifiers = [];
        foreach ($parents as $reference) {
            if ($reference['resource_id'] === null) {
                $identifiers[$reference['identifier']] = $reference['identifier'];
            }
        }
        $missing = array_diff_key($identifiers, $this->external->verified(array_values($identifiers)));
        if ($missing !== []) {
            throw new DataCiteVerificationException('external_igsn_parent_unverified', 'Registration could not be verified for external parent IGSN(s) '.implode(', ', $missing).'. Check the identifier and try again.');
        }
    }

    public function assertReady(Resource $sample, bool $simulation, ?IgsnRegistrationRun $run = null, bool $preparingPreview = false): ?string
    {
        $graph = $this->graph([$sample->id]);
        $parents = $graph['parents'];
        $ordered = $this->parentFirst([$sample->id], $parents);
        if ($run?->parent_dependencies !== null) {
            $expected = array_intersect_key($run->parent_dependencies, array_fill_keys($ordered, true));
            ksort($expected);
            // JSON columns need not preserve object field order.
            if ($expected != $parents) {
                throw new DataCiteVerificationException('igsn_parent_changed', 'The approved parent chain changed. Start a newly confirmed registration.');
            }
        }
        $this->assertExternalRegistrations($parents);
        foreach ($ordered as $id) {
            if ($id === $sample->id) {
                continue;
            }
            $parent = $graph['resources']->get($id);
            if ($parent !== null && ($this->localRegistrationExists($parent, $simulation)
                || ($preparingPreview && $run?->items()->where('resource_id', $id)->where('status', IgsnRegistrationItemStatus::PREVIEW_READY)->exists()))) {
                continue;
            }
            $doi = $parent === null ? (string) $id : $this->identifier($parent);
            throw new DataCiteVerificationException('igsn_parent_registration_required', "Parent IGSN {$doi} must be successfully registered first.");
        }

        $reference = $parents[$sample->id] ?? null;
        $parent = $graph['resources']->get($reference['resource_id'] ?? 0);

        return IgsnIdentifier::completeDoi($parent?->doi) ?? $reference['identifier'] ?? null;
    }

    public function identifier(Resource $sample): string
    {
        $doi = (string) $sample->doi;

        return $this->key($doi) ?? trim($doi);
    }

    private function locallyRegistered(Resource $parent, bool $simulation, bool $includeExternalParents): bool
    {
        $metadata = $parent->igsnMetadata;

        return $metadata !== null && ($parent->hasConfirmedIgsnRegistration()
            || ($simulation && $metadata->simulated_registered_at !== null)
            || ($includeExternalParents && $metadata->hasRegistrationCheckFor($this->identifier($parent), owned: false)
                && ! $parent->needsIgsnReconciliation()));
    }

    private function localRegistrationExists(Resource $parent, bool $simulation): bool
    {
        return $this->locallyRegistered($parent, $simulation, includeExternalParents: true)
            || (! $simulation && $parent->needsHistoricalIgsnVerification()
                && $this->historical->isRegistered($this->identifier($parent)));
    }

    /** @return list<string> */
    private function declarations(Resource $sample): array
    {
        $declared = [];
        foreach ($sample->relatedIdentifiers as $relation) {
            if ($relation->identifierType?->slug === 'IGSN' && $relation->relationType->slug === 'IsPartOf') {
                $identifier = IgsnIdentifier::parentDeclaration($relation->identifier);
                if ($identifier !== null) {
                    $declared[] = $identifier;
                }
            }
        }
        $legacy = $sample->igsnMetadata?->description_json['parent_igsn_handle'] ?? null;
        if ($declared === [] && is_string($legacy) && ($identifier = IgsnIdentifier::parentDeclaration($legacy)) !== null) {
            $declared[] = $identifier;
        }

        return $declared;
    }

    private function declaredIdentifier(Resource $sample): ?string
    {
        $keys = [];
        foreach ($this->declarations($sample) as $declaration) {
            $key = $this->key($declaration);
            if ($key === null) {
                throw new DataCiteVerificationException('igsn_parent_invalid', "IGSN {$sample->doi} has an invalid parent identifier ({$declaration}).");
            }
            $keys[$key] = $declaration;
        }
        if (count($keys) > 1) {
            throw new DataCiteVerificationException('igsn_parent_ambiguous', "IGSN {$sample->doi} has conflicting parent identifiers.");
        }

        return $keys === [] ? null : reset($keys);
    }

    /**
     * @param  Collection<int, Resource>  $resources
     * @param  array<string, list<Resource>>  $candidates
     * @return ParentReference|null
     */
    private function resolveParent(Resource $sample, Collection $resources, array $candidates, ?string $declaration): ?array
    {
        $parentId = $sample->igsnMetadata?->parent_resource_id;
        if ($parentId !== null) {
            $parent = $resources->get($parentId);
            if ($parent?->igsnMetadata === null || $this->key((string) $parent->doi) === null) {
                throw new DataCiteVerificationException('igsn_parent_missing', "IGSN {$sample->doi} has an unavailable local parent (resource {$parentId}).");
            }

            return ['resource_id' => $parentId, 'identifier' => $this->identifier($parent)];
        }
        if ($declaration === null) {
            return null;
        }
        $key = $this->key($declaration);
        assert($key !== null);
        $matches = $candidates[$key] ?? [];
        if (count($matches) > 1) {
            throw new DataCiteVerificationException('igsn_parent_ambiguous', "Parent IGSN {$declaration} for {$sample->doi} matches multiple local samples.");
        }
        $parent = $matches[0] ?? null;
        if ($parent !== null) {
            return ['resource_id' => $parent->id, 'identifier' => $this->identifier($parent)];
        }

        $external = IgsnIdentifier::completeDoi($declaration) ?? IgsnIdentifier::legacyHandle($declaration);
        if ($external === null) {
            throw new DataCiteVerificationException('igsn_parent_missing', "Parent IGSN {$declaration} for {$sample->doi} could not be found. Provide a complete registered identifier or add the parent in ERNIE.");
        }

        return ['resource_id' => null, 'identifier' => $this->identifierForRegistry($external)];
    }

    /**
     * @param  array<int, string>  $declarations
     * @return Collection<int, Resource>
     */
    private function candidates(array $declarations): Collection
    {
        $forms = [];
        foreach ($declarations as $declaration) {
            $key = $this->key($declaration);
            assert($key !== null);
            $forms[] = strtolower($key);
            $handle = IgsnIdentifier::handleFromDoi($key);
            if ($handle !== null) {
                $forms[] = strtolower($handle);
            }
        }

        $candidates = new Collection;
        foreach (array_chunk(array_values(array_unique($forms)), IgsnBulkOperation::DATABASE_CHUNK_SIZE) as $chunk) {
            $candidates->push(...Resource::query()->whereHas('igsnMetadata')
                ->whereIn(DB::raw('LOWER(doi)'), $chunk)->with(self::RELATIONS)->get());
        }

        return $candidates;
    }

    /**
     * @param  list<int>  $ids
     * @return Collection<int, Resource>
     */
    private function load(array $ids): Collection
    {
        $resources = new Collection;
        foreach (array_chunk($ids, IgsnBulkOperation::DATABASE_CHUNK_SIZE) as $chunk) {
            $resources->push(...Resource::query()->whereKey($chunk)->with(self::RELATIONS)->get());
        }

        return $resources->keyBy('id');
    }

    private function key(string $identifier): ?string
    {
        $key = IgsnIdentifier::completeDoi($identifier) ?? IgsnIdentifier::legacyHandle($identifier)
            ?? IgsnIdentifier::normalizeInputToDoi($identifier);

        return $key === null ? null : $this->identifierForRegistry($key);
    }

    private function identifierForRegistry(string $identifier): string
    {
        return IgsnIdentifier::legacyHandle($identifier) === null ? strtolower($identifier) : strtoupper($identifier);
    }
}

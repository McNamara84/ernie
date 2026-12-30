<?php

declare(strict_types=1);

namespace App\Services\Igsn\Export;

use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\RelatedIdentifier;
use App\Models\Resource;
use App\Support\IgsnIdentifier;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Query\Expression;
use Illuminate\Support\Collection as BaseCollection;

/** @phpstan-type Relationships array{parent: ?array{identifier: string, type: 'DOI'|'IGSN', core: string}, landingPage: ?LandingPage, related: Collection<int, RelatedIdentifier>, needsReview: bool} */
final class IgsnParentExportService
{
    /**
     * The hierarchy keeps the original declaration while the exports use established identifiers.
     * Entries without a type are left out, because DataCite has no valid form for them.
     *
     * @param  Collection<int, Resource>|null  $candidates  Local matches already read in the batch transaction.
     * @return Relationships
     */
    public function relationships(Resource $sample, ?string $registrationParent = null, bool $registrationPreview = false, bool $resolveIgsnParent = true, ?Collection $candidates = null): array
    {
        $related = $sample->relatedIdentifiers->reject(fn (RelatedIdentifier $relation): bool => $relation->isIncomplete());
        if (! $resolveIgsnParent || $sample->igsnMetadata === null) {
            return ['parent' => null, 'landingPage' => null, 'related' => $related, 'needsReview' => false];
        }

        $identifiers = $this->declarations($sample);
        $identifier = $identifiers->count() === 1 ? $identifiers->first() : null;
        $parent = $sample->igsnMetadata->parentResource;
        $matches = $parent === null && $identifier !== null ? ($candidates ?? $this->localCandidates($sample, $identifier)) : new Collection;
        $parent ??= $matches->count() === 1 ? $matches->first() : null;
        $page = $parent?->landingPage;
        $draftPreview = $registrationPreview && $registrationParent !== null && $page !== null
            && ! $page->is_tombstone && ! $parent->igsnMetadata?->isRegistered();
        $hidden = $parent !== null && ! $draftPreview && ! $page?->isPublished();
        $key = $identifier === null ? null : $this->key($identifier, 'IGSN');
        $self = ($parent !== null && $parent->id === $sample->id) || ($key !== null && $key === $this->key((string) $sample->doi, 'IGSN'));
        $reference = null;
        if (! $hidden && ! $self && $matches->count() <= 1) {
            $reference = $registrationParent === null
                ? $this->reference($parent, $identifier)
                : $this->reference(null, $registrationParent);
        }
        $keys = $identifiers->map(fn (string $value): ?string => $this->key($value, 'IGSN'));
        if ($parent?->doi !== null) {
            $keys->push($this->key($parent->doi, 'IGSN'));
        }

        return [
            'parent' => $reference,
            // Also set if the parent is only declared, as in every CSV import.
            'landingPage' => $reference === null ? null : $page,
            'related' => $related->reject(function (RelatedIdentifier $relation) use ($keys, $reference): bool {
                if ($this->isParentDeclaration($relation)) {
                    return true;
                }
                $key = $this->key($relation->identifier, (string) $relation->identifierType?->name);

                return $key !== null && $keys->containsStrict($key)
                    && ($reference === null || $relation->relationType->slug === 'IsPartOf');
            }),
            'needsReview' => ! $hidden && $reference === null && ($identifiers->isNotEmpty() || $parent !== null),
        ];
    }

    /**
     * @param  Collection<int, Resource>  $samples
     * @return array<int, Relationships>
     */
    public function batchRelationships(Collection $samples): array
    {
        $keys = [];
        $forms = [];
        foreach ($samples as $sample) {
            if ($sample->igsnMetadata?->parentResource !== null) {
                continue;
            }
            $declarations = $this->declarations($sample);
            $key = $declarations->count() === 1 ? $this->key($declarations->sole(), 'IGSN') : null;
            if ($key !== null) {
                $keys[$sample->id] = $key;
                $forms[] = $key;
                $handle = IgsnIdentifier::handleFromDoi($key);
                if ($handle !== null) {
                    $forms[] = strtolower($handle);
                }
            }
        }
        $candidates = $forms === [] ? new Collection : Resource::query()->whereHas('igsnMetadata')
            ->whereIn(new Expression('LOWER(doi)'), array_unique($forms))
            ->with(['igsnMetadata', 'landingPage', 'successfulDoiPublications:id,resource_id,doi'])->get();
        $byIdentifier = $candidates->groupBy(fn (Resource $parent): string => (string) $this->key((string) $parent->doi, 'IGSN'));
        $relationships = [];
        foreach ($samples as $sample) {
            $matches = $byIdentifier->get($keys[$sample->id] ?? '');
            $relationships[$sample->id] = $this->relationships($sample, candidates: $matches?->except([$sample->id]) ?? new Collection);
        }

        return $relationships;
    }

    /** @return BaseCollection<int, string> */
    private function declarations(Resource $sample): BaseCollection
    {
        $identifiers = $sample->relatedIdentifiers->filter(fn (RelatedIdentifier $relation): bool => $this->isParentDeclaration($relation)
            && IgsnIdentifier::parentDeclaration($relation->identifier) !== null)->pluck('identifier')
            ->unique(fn (string $identifier): string => $this->key($identifier, 'IGSN') ?? $identifier);
        $legacy = $sample->igsnMetadata?->description_json['parent_igsn_handle'] ?? null;
        $legacy = is_string($legacy) ? IgsnIdentifier::parentDeclaration($legacy) : null;
        if ($identifiers->isEmpty() && $legacy !== null) {
            $identifiers->push($legacy);
        }

        return $identifiers;
    }

    /** @return Builder<IgsnMetadata> */
    public function declaredChildren(?string ...$parentIdentifiers): Builder
    {
        $declarations = [];
        foreach ($parentIdentifiers as $identifier) {
            $parentKey = $this->key((string) $identifier, 'IGSN');
            if ($parentKey !== null) {
                array_push($declarations, ...$this->declarationForms($parentKey));
            }
        }
        $declarations = array_values(array_unique($declarations));

        $children = IgsnMetadata::query()->whereNull('parent_resource_id');
        // The grammar only wraps the fixed JSON selector. Declaration values are bound separately.
        /** @var literal-string $legacy */
        $legacy = $children->getQuery()->getGrammar()->wrap('igsn_metadata.description_json->parent_igsn_handle');

        return $children->where(function (Builder $query) use ($declarations, $legacy): void {
            $query->whereIn(new Expression("LOWER(TRIM({$legacy}))"), $declarations)
                ->orWhereHas('resource.relatedIdentifiers', function (Builder $relations) use ($declarations): void {
                    $relations->whereHas('identifierType', fn (Builder $type) => $type->where('slug', 'IGSN'))
                        ->whereHas('relationType', fn (Builder $type) => $type->where('slug', 'IsPartOf'))
                        ->whereIn(new Expression('LOWER(TRIM(related_identifiers.identifier))'), $declarations);
                });
        });
    }

    /** @return list<string> */
    private function declarationForms(string $parentKey): array
    {
        if (IgsnIdentifier::legacyHandle($parentKey) !== null) {
            return [$parentKey, 'https://hdl.handle.net/'.$parentKey, 'http://hdl.handle.net/'.$parentKey];
        }

        $identifiers = [$parentKey];
        $handle = IgsnIdentifier::handleFromDoi($parentKey);
        if ($handle !== null) {
            $identifiers[] = strtolower($handle);
        }

        $forms = [];
        foreach ($identifiers as $identifier) {
            array_push($forms, $identifier, 'https://doi.org/'.$identifier, 'http://doi.org/'.$identifier,
                'https://dx.doi.org/'.$identifier, 'http://dx.doi.org/'.$identifier);
        }

        return $forms;
    }

    private function isParentDeclaration(RelatedIdentifier $relation): bool
    {
        return $relation->identifierType?->slug === 'IGSN' && $relation->relationType->slug === 'IsPartOf';
    }

    /**
     * Identify the links governed by the hierarchy, including their DOI and handle aliases.
     * A retained document can still contain the original spelling of a hidden declaration.
     *
     * @return Closure(string, string, string): bool
     */
    public function parentLinkMatcher(Resource $sample, ?string $registrationParent): Closure
    {
        $identifiers = $this->declarations($sample)->merge([$sample->igsnMetadata?->parentResource?->doi, $registrationParent]);
        $keys = $identifiers->filter(fn ($id): bool => is_string($id))->map(fn (string $id): ?string => $this->key($id, 'IGSN'))->filter();

        return function (string $identifier, string $type, string $relation) use ($keys): bool {
            $key = $this->key($identifier, $type);

            return ($type === 'IGSN' && $relation === 'IsPartOf') || ($key !== null && $keys->containsStrict($key));
        };
    }

    /** @return Collection<int, Resource> */
    private function localCandidates(Resource $sample, string $identifier): Collection
    {
        $key = $this->key($identifier, 'IGSN');
        if ($key === null) {
            return new Collection;
        }

        return Resource::query()->whereHas('igsnMetadata')->whereKeyNot($sample->id)
            ->forDataCiteDoi($key, (string) config('datacite.production.igsn_prefix'))
            ->with(['igsnMetadata', 'landingPage'])->limit(2)->get();
    }

    /** @return ?array{identifier: string, type: 'DOI'|'IGSN', core: string} */
    private function reference(?Resource $parent, ?string $declaration): ?array
    {
        $doi = $parent !== null ? $parent->assignedIgsnDoi() : IgsnIdentifier::completeDoi($declaration);
        if ($doi !== null) {
            return ['identifier' => $doi, 'type' => 'DOI', 'core' => IgsnIdentifier::handleFromDoi($doi) ?? $doi];
        }

        $identifier = $parent !== null ? $parent->doi : $declaration;
        $legacy = $identifier === null ? null : IgsnIdentifier::legacyHandle($identifier);

        return $legacy === null ? null : ['identifier' => $legacy, 'type' => 'IGSN', 'core' => $legacy];
    }

    private function key(string $identifier, string $type): ?string
    {
        $doi = IgsnIdentifier::completeDoi($identifier);
        $value = match ($type) {
            'IGSN' => $doi ?? IgsnIdentifier::legacyHandle($identifier) ?? IgsnIdentifier::normalizeInputToDoi($identifier),
            'DOI' => $doi,
            'URL' => preg_match('~^https?://~i', $identifier) ? ($doi ?? IgsnIdentifier::legacyHandle($identifier)) : null,
            'Handle' => IgsnIdentifier::legacyHandle($identifier),
            default => null,
        };

        return $value === null ? null : strtolower($value);
    }
}

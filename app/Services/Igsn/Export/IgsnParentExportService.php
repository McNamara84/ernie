<?php

declare(strict_types=1);

namespace App\Services\Igsn\Export;

use App\Models\IgsnMetadata;
use App\Models\RelatedIdentifier;
use App\Models\Resource;
use App\Support\IgsnIdentifier;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Query\Expression;

final class IgsnParentExportService
{
    /**
     * The hierarchy keeps the original declaration while the exports use established identifiers.
     *
     * @return array{parent: ?array{identifier: string, type: 'DOI'|'IGSN', core: string}, related: Collection<int, RelatedIdentifier>, needsReview: bool}
     */
    public function relationships(Resource $sample, ?string $registrationParent = null, bool $registrationPreview = false): array
    {
        $related = $sample->relatedIdentifiers;
        if ($sample->igsnMetadata === null) {
            return ['parent' => null, 'related' => $related, 'needsReview' => false];
        }

        $declarations = $related->filter(fn (RelatedIdentifier $relation): bool => $this->isParentDeclaration($relation)
            && IgsnIdentifier::parentDeclaration($relation->identifier) !== null);
        $identifiers = $declarations->pluck('identifier')->unique(fn (string $identifier): string => $this->key($identifier, 'IGSN') ?? $identifier);
        $legacy = $sample->igsnMetadata->description_json['parent_igsn_handle'] ?? null;
        $legacy = is_string($legacy) ? IgsnIdentifier::parentDeclaration($legacy) : null;
        if ($identifiers->isEmpty() && $legacy !== null) {
            $identifiers->push($legacy);
        }
        $identifier = $identifiers->count() === 1 ? $identifiers->first() : null;
        $parent = $sample->igsnMetadata->parentResource;
        $matches = $parent === null && $identifier !== null ? $this->localCandidates($sample, $identifier) : new Collection;
        $parent ??= $matches->count() === 1 ? $matches->first() : null;
        $page = $parent?->landingPage;
        $draftPreview = $registrationPreview && $registrationParent !== null && $page !== null
            && ! $page->is_tombstone && ! $parent->igsnMetadata?->isRegistered();
        $hidden = $parent !== null && ($parent->igsnMetadata?->is_private || (! $draftPreview && ! $page?->isPublished()));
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
            'related' => $related->reject(function (RelatedIdentifier $relation) use ($keys, $reference): bool {
                if ($this->isParentDeclaration($relation)) {
                    return true;
                }
                $key = $this->key($relation->identifier, $relation->identifierType->name);

                return $key !== null && $keys->containsStrict($key)
                    && ($reference === null || $relation->relationType->slug === 'IsPartOf');
            }),
            'needsReview' => ! $hidden && $reference === null && ($identifiers->isNotEmpty() || $parent !== null),
        ];
    }

    /** @return Builder<IgsnMetadata> */
    public function declaredChildren(?string $parentIdentifier, ?string $previousIdentifier = null): Builder
    {
        $declarations = [];
        foreach ([$parentIdentifier, $previousIdentifier] as $identifier) {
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
        return $relation->identifierType->slug === 'IGSN' && $relation->relationType->slug === 'IsPartOf';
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

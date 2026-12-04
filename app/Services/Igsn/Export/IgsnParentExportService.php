<?php

declare(strict_types=1);

namespace App\Services\Igsn\Export;

use App\Models\RelatedIdentifier;
use App\Models\Resource;
use App\Support\IgsnIdentifier;
use Illuminate\Database\Eloquent\Collection;

final class IgsnParentExportService
{
    /**
     * The hierarchy keeps the original declaration while the exports use established identifiers.
     *
     * @return array{parent: ?array{identifier: string, type: 'DOI'|'IGSN', core: string}, related: Collection<int, RelatedIdentifier>, needsReview: bool}
     */
    public function relationships(Resource $sample): array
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
        $hidden = $parent !== null && ($parent->igsnMetadata?->is_private || ! $parent->landingPage?->isPublished());
        $key = $identifier === null ? null : $this->key($identifier, 'IGSN');
        $self = ($parent !== null && $parent->id === $sample->id) || ($key !== null && $key === $this->key((string) $sample->doi, 'IGSN'));
        $reference = $hidden || $self || $matches->count() > 1 ? null : $this->reference($parent, $identifier);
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
        if ($parent !== null && $declaration !== null
            && $this->key((string) $parent->doi, 'IGSN') !== $this->key($declaration, 'IGSN')) {
            $declaration = null;
        }

        $doi = $parent?->assignedIgsnDoi() ?? IgsnIdentifier::completeDoi($declaration);
        if ($doi !== null) {
            return ['identifier' => $doi, 'type' => 'DOI', 'core' => IgsnIdentifier::handleFromDoi($doi) ?? $doi];
        }

        $legacy = IgsnIdentifier::legacyHandle($parent->doi ?? (string) $declaration);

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

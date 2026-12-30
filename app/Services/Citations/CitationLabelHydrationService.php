<?php

declare(strict_types=1);

namespace App\Services\Citations;

use App\Models\RelatedIdentifier;
use App\Models\Resource;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\OaiPmh\OaiPmhDatestampService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;

/** Adds citation labels to stored related work that has none yet. */
final readonly class CitationLabelHydrationService
{
    public function __construct(private RelatedIdentifierCitationLabelService $labels) {}

    /** @return Builder<RelatedIdentifier> */
    public function missing(): Builder
    {
        return RelatedIdentifier::query()
            ->with('identifierType')
            ->whereHas('identifierType', fn (Builder $query) => $query->whereIn('slug', ['DOI', 'URL']))
            ->where(fn (Builder $query) => $query->whereNull('citation_label')->orWhere('citation_label', ''))
            ->whereNotNull('identifier')
            ->where('identifier', '!=', '');
    }

    /**
     * Related work of one resource without a label. Links that do not lead to a DOI never get one.
     *
     * @return Collection<int, RelatedIdentifier>
     */
    public function pending(int $resourceId): Collection
    {
        return $this->missing()->where('resource_id', $resourceId)->orderBy('id')->get()
            ->filter(fn (RelatedIdentifier $row): bool => $this->labels->normalizeResolvableDoi($row->identifier, (string) $row->identifierType?->slug) !== null)
            ->values();
    }

    /**
     * @param  Collection<int, RelatedIdentifier>  $relatedIdentifiers
     * @return array{updated: int, unresolved: int}
     */
    public function hydrate(Collection $relatedIdentifiers): array
    {
        $updated = 0;
        $unresolved = 0;
        $resolved = $this->labels->resolveExhaustiveForStorage($relatedIdentifiers->map(fn (RelatedIdentifier $row): array => [
            'identifier' => $row->identifier,
            'identifierType' => $row->identifierType?->slug,
        ])->all());

        foreach ($relatedIdentifiers as $index => $relatedIdentifier) {
            $citationLabel = trim((string) ($resolved[$index]['citationLabel'] ?? ''));
            if ($citationLabel === '') {
                $unresolved++;

                continue;
            }

            $updated += $this->store($relatedIdentifier, $citationLabel, $resolved[$index]['citationLabelParts'] ?? null);
        }

        return ['updated' => $updated, 'unresolved' => $unresolved];
    }

    /** @param  list<array{text: string, italic: bool}>|null  $parts */
    private function store(RelatedIdentifier $relatedIdentifier, string $citationLabel, ?array $parts): int
    {
        return DB::transaction(function () use ($relatedIdentifier, $citationLabel, $parts): int {
            $resource = Resource::query()->lockForUpdate()->find($relatedIdentifier->resource_id);
            $current = RelatedIdentifier::query()->lockForUpdate()->find($relatedIdentifier->id);
            // The entry may have been edited while the request was running.
            if ($resource === null || $current === null || $current->resource_id !== $resource->id || $current->identifier !== $relatedIdentifier->identifier
                || $current->identifier_type_id !== $relatedIdentifier->identifier_type_id || trim((string) $current->citation_label) !== '') {
                return 0;
            }

            $current->update(['citation_label' => $citationLabel, 'citation_label_parts' => $parts]);

            app(OaiPmhDatestampService::class)->touchResource($resource->id);
            app(ResourceListingProjectionRefreshService::class)->schedule($resource->id);
            if (($page = $resource->landingPage) !== null) {
                DB::afterCommit(fn () => app(LandingPageRenderDataCacheService::class)->forgetById($page->id));
            }

            return 1;
        });
    }
}

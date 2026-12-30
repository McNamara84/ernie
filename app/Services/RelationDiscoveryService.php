<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\CacheKey;
use App\Jobs\HydrateCitationLabelsJob;
use App\Models\DismissedRelation;
use App\Models\IdentifierType;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\SuggestedRelation;
use App\Models\User;
use App\Services\Citations\CitationLookupService;
use App\Services\Citations\RelatedIdentifierCitationLabelService;
use App\Services\Citations\RelatedWorkCitation;
use App\Services\Citations\RelatedWorkCitationFormatter;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Orchestrator service for discovering new related works.
 *
 * Queries ScholExplorer (primary) and DataCite Event Data (supplementary)
 * to find scholarly links for registered DOIs. Deduplicates results,
 * filters out known/dismissed relations, and stores new suggestions.
 */
class RelationDiscoveryService
{
    public function __construct(
        private readonly ScholExplorerService $scholExplorerService,
        private readonly DataCiteEventDataService $dataCiteEventDataService,
        private readonly CitationLookupService $citationLookupService,
        private readonly DataCiteSyncService $dataCiteSyncService,
        private readonly RelatedIdentifierCitationLabelService $relatedIdentifierCitationLabelService,
    ) {}

    /**
     * Discover new relations for all resources with registered DOIs.
     *
     * @param  callable(int $processed, int $total, int $created, int $updated): void|null  $progressCallback
     * @return array{created: int, updated: int}
     */
    public function discoverAll(?callable $progressCallback = null): array
    {
        $total = Resource::whereNotNull('doi')
            ->where('doi', '!=', '')
            ->count();

        $processed = 0;
        $newCount = 0;
        $updatedCount = 0;

        // Pre-fetch lookups
        $identifierTypeLookup = IdentifierType::pluck('id', 'slug')->all();
        $relationTypeLookup = RelationType::pluck('id', 'slug')->all();

        Resource::whereNotNull('doi')
            ->where('doi', '!=', '')
            ->select(['id', 'doi'])
            ->chunkById(100, function ($resources) use (
                $identifierTypeLookup,
                $relationTypeLookup,
                $total,
                &$processed,
                &$newCount,
                &$updatedCount,
                $progressCallback,
            ) {
                $resourceIds = $resources->pluck('id')->all();

                // Bulk-preload existing relations for this chunk
                $existingKeys = RelatedIdentifier::whereIn('resource_id', $resourceIds)
                    ->get(['resource_id', 'identifier', 'relation_type_id'])
                    ->groupBy('resource_id')
                    ->map(fn ($items) => $items->map(fn (RelatedIdentifier $ri) => mb_strtolower($ri->identifier).'|'.$ri->relation_type_id)->all())
                    ->all();

                $dismissedKeys = DismissedRelation::whereIn('resource_id', $resourceIds)
                    ->get(['resource_id', 'identifier', 'relation_type_id'])
                    ->groupBy('resource_id')
                    ->map(fn ($items) => $items->map(fn (DismissedRelation $dr) => mb_strtolower($dr->identifier).'|'.$dr->relation_type_id)->all())
                    ->all();

                $pendingSuggestions = SuggestedRelation::whereIn('resource_id', $resourceIds)
                    ->get(['id', 'resource_id', 'identifier', 'relation_type_id', 'source_type'])
                    ->groupBy('resource_id')
                    ->map(fn ($items) => $items->mapWithKeys(fn (SuggestedRelation $sr) => [
                        mb_strtolower($sr->identifier).'|'.$sr->relation_type_id => $sr,
                    ])->all())
                    ->all();

                foreach ($resources as $resource) {
                    /** @var string $doi */
                    $doi = $resource->doi;
                    $resourceId = $resource->id;

                    $knownSet = array_flip(array_merge(
                        $existingKeys[$resourceId] ?? [],
                        $dismissedKeys[$resourceId] ?? [],
                        array_keys($pendingSuggestions[$resourceId] ?? []),
                    ));

                    $relations = $this->discoverForDoi($doi);
                    $counts = $this->storeNewSuggestions(
                        $resourceId,
                        $relations,
                        $identifierTypeLookup,
                        $relationTypeLookup,
                        $knownSet,
                        $pendingSuggestions[$resourceId] ?? [],
                    );
                    $newCount += $counts['created'];
                    $updatedCount += $counts['updated'];

                    $processed++;
                    if ($progressCallback !== null) {
                        $progressCallback($processed, $total, $newCount, $updatedCount);
                    }
                }
            });

        Log::info('Relation discovery completed', [
            'total_dois' => $total,
            'new_suggestions' => $newCount,
            'updated_suggestions' => $updatedCount,
        ]);

        if ($newCount > 0 || $updatedCount > 0) {
            $this->invalidateAssistanceCache();
        }

        return ['created' => $newCount, 'updated' => $updatedCount];
    }

    /**
     * Discover relations for a single DOI from both sources.
     *
     * @return array<int, array{identifier: string, identifier_type: string, relation_type: string, source: string, source_title: string|null, source_type: string|null, source_publisher: string|null, source_publication_date: string|null}>
     */
    private function discoverForDoi(string $doi): array
    {
        $allRelations = [];
        $seen = [];

        // Primary source: ScholExplorer
        $scholexResults = $this->scholExplorerService->findRelationsForDoi($doi);
        foreach ($scholexResults as $relation) {
            $key = mb_strtolower($relation['identifier']).'|'.$relation['relation_type'];
            if (! isset($seen[$key])) {
                $seen[$key] = true;
                $allRelations[] = [
                    ...$relation,
                    'source' => 'scholexplorer',
                ];
            }
        }

        // Supplementary source: DataCite Event Data
        $dataciteResults = $this->dataCiteEventDataService->findRelationsForDoi($doi);
        foreach ($dataciteResults as $relation) {
            $key = mb_strtolower($relation['identifier']).'|'.$relation['relation_type'];
            if (! isset($seen[$key])) {
                $seen[$key] = true;
                $allRelations[] = [
                    ...$relation,
                    'source' => 'datacite_event_data',
                ];
            }
        }

        return $allRelations;
    }

    /**
     * Store new suggestions, filtering out known relations using pre-loaded set.
     *
     * @param  array<int, array{identifier: string, identifier_type: string, relation_type: string, source: string, source_title: string|null, source_type: mixed, source_publisher: string|null, source_publication_date: string|null}>  $relations
     * @param  array<string, int>  $identifierTypeLookup
     * @param  array<string, int>  $relationTypeLookup
     * @param  array<string, true|int>  $knownSet  Pre-loaded set of known relation keys
     * @param  array<string, SuggestedRelation>  $pendingSuggestions
     * @return array{created: int, updated: int}
     */
    private function storeNewSuggestions(
        int $resourceId,
        array $relations,
        array $identifierTypeLookup,
        array $relationTypeLookup,
        array $knownSet,
        array $pendingSuggestions,
    ): array {
        if (empty($relations)) {
            return ['created' => 0, 'updated' => 0];
        }

        $newCount = 0;
        $updatedCount = 0;

        foreach ($relations as $relation) {
            $relationTypeId = $relationTypeLookup[$relation['relation_type']] ?? null;
            $identifierTypeId = $identifierTypeLookup[$relation['identifier_type']] ?? null;

            if ($relationTypeId === null || $identifierTypeId === null) {
                Log::debug('Skipping relation with unknown type', [
                    'resource_id' => $resourceId,
                    'relation_type' => $relation['relation_type'],
                    'identifier_type' => $relation['identifier_type'],
                ]);

                continue;
            }

            $key = mb_strtolower((string) $relation['identifier']).'|'.$relationTypeId;
            $existingPendingSuggestion = $pendingSuggestions[$key] ?? null;
            $pendingHasSourceType = $this->normalizeSourceType($existingPendingSuggestion?->source_type) !== null;

            if ($existingPendingSuggestion === null && isset($knownSet[$key])) {
                continue;
            }

            if ($existingPendingSuggestion !== null && $pendingHasSourceType) {
                continue;
            }

            $sourceType = $this->resolveRelationSourceType($relation);

            if ($existingPendingSuggestion !== null) {
                if ($sourceType !== null) {
                    $existingPendingSuggestion->source_type = $sourceType;
                    $existingPendingSuggestion->save();
                    $updatedCount++;
                }

                continue;
            }

            $suggestion = SuggestedRelation::firstOrCreate(
                [
                    'resource_id' => $resourceId,
                    'identifier' => $relation['identifier'],
                    'relation_type_id' => $relationTypeId,
                ],
                [
                    'identifier_type_id' => $identifierTypeId,
                    'source' => $relation['source'],
                    'source_title' => $relation['source_title'] ?? null,
                    'source_type' => $sourceType,
                    'source_publisher' => $relation['source_publisher'] ?? null,
                    'source_publication_date' => $relation['source_publication_date'] ?? null,
                    'discovered_at' => now(),
                ],
            );

            // Add to known set to prevent duplicates within this batch
            $knownSet[$key] = true;

            // Only count if actually created (not pre-existing)
            if ($suggestion->wasRecentlyCreated) {
                $newCount++;
            }
        }

        return ['created' => $newCount, 'updated' => $updatedCount];
    }

    /**
     * @param  array{identifier: string, identifier_type: string, source_type: mixed}  $relation
     */
    private function resolveRelationSourceType(array $relation): ?string
    {
        $sourceType = $this->normalizeSourceType($relation['source_type'] ?? null);

        if ($sourceType !== null || $relation['identifier_type'] !== 'DOI') {
            return $sourceType;
        }

        $result = $this->citationLookupService->lookup($relation['identifier']);

        if (! $result->found || ! is_array($result->data)) {
            return null;
        }

        return $this->normalizeSourceType($result->data['relatedItemType'] ?? null);
    }

    private function normalizeSourceType(mixed $sourceType): ?string
    {
        if (! is_string($sourceType)) {
            return null;
        }

        $sourceType = trim($sourceType);

        return $sourceType !== '' ? $sourceType : null;
    }

    /**
     * Accept a suggested relation: creates a RelatedIdentifier and syncs to DataCite.
     *
     * Uses a DB transaction for atomicity and re-checks duplicates under a
     * resource-level lock before assigning the next position.
     *
     * @return array<string, mixed>
     */
    public function acceptRelation(
        SuggestedRelation $suggestion,
        ?int $relationTypeId = null,
        bool $syncDataCite = true,
    ): array {
        if ($relationTypeId !== null && ! RelationType::query()->active()->whereKey($relationTypeId)->exists()) {
            return [
                'success' => false,
                'datacite_synced' => false,
                'message' => 'The selected relation type is not available.',
            ];
        }

        $effectiveRelationTypeId = $relationTypeId ?? $suggestion->relation_type_id;
        $resource = $suggestion->resource;
        $alreadyExists = RelatedIdentifier::where('resource_id', $resource->id)
            ->where('identifier', $suggestion->identifier)
            ->where('relation_type_id', $effectiveRelationTypeId)
            ->exists();

        $citationLabel = $alreadyExists
            ? null
            : $this->resolveAcceptedSuggestionCitationLabel($suggestion);

        DB::transaction(function () use ($suggestion, $resource, $citationLabel, $effectiveRelationTypeId) {
            Resource::query()
                ->whereKey($resource->getKey())
                ->lockForUpdate()
                ->first();

            $existingRelation = RelatedIdentifier::where('resource_id', $resource->id)
                ->where('identifier', $suggestion->identifier)
                ->where('relation_type_id', $effectiveRelationTypeId)
                ->lockForUpdate()
                ->first();

            if ($existingRelation !== null) {
                $suggestion->delete();

                return;
            }

            $maxPosition = RelatedIdentifier::where('resource_id', $resource->id)
                ->lockForUpdate()
                ->max('position') ?? -1;

            RelatedIdentifier::create([
                'resource_id' => $resource->id,
                'identifier' => $suggestion->identifier,
                'identifier_type_id' => $suggestion->identifier_type_id,
                'relation_type_id' => $effectiveRelationTypeId,
                'citation_label' => $citationLabel?->text,
                'citation_label_parts' => $citationLabel?->parts,
                'source' => RelatedIdentifier::SOURCE_RELATION_SUGGESTION_ASSISTANT,
                'position' => $maxPosition + 1,
            ]);

            // Delete the suggestion
            $suggestion->delete();
            HydrateCitationLabelsJob::schedule($resource->id);
        });

        // Invalidate sidebar badge cache
        $this->invalidateAssistanceCache();

        if (! $syncDataCite) {
            return [
                'success' => true,
                'datacite_synced' => false,
                'datacite_sync_deferred' => true,
                'datacite_sync_resource_ids' => [$resource->id],
                'message' => 'Relation accepted. DataCite synchronization deferred.',
            ];
        }

        // Sync to DataCite
        $syncResult = $this->dataCiteSyncService->syncIfRegistered($resource);

        if ($syncResult->success) {
            if ($syncResult->attempted) {
                return [
                    'success' => true,
                    'datacite_synced' => true,
                    'message' => 'Relation accepted and synced to DataCite.',
                ];
            }

            return [
                'success' => true,
                'datacite_synced' => false,
                'message' => 'Relation accepted. DataCite sync not required (no DOI registered).',
            ];
        }

        return [
            'success' => true,
            'datacite_synced' => false,
            'message' => 'Relation accepted but DataCite sync failed: '.($syncResult->errorMessage ?? 'Unknown error'),
        ];
    }

    private function resolveAcceptedSuggestionCitationLabel(SuggestedRelation $suggestion): ?RelatedWorkCitation
    {
        $resolvedCitationLabel = $this->relatedIdentifierCitationLabelService->lookupBestEffort(
            $suggestion->identifier,
            (string) ($suggestion->identifierType->slug ?? ''),
            microtime(true) + RelatedIdentifierCitationLabelService::DEFAULT_AGGREGATE_TIMEOUT_SECONDS,
        );

        if ($resolvedCitationLabel !== null || RelatedWorkCitationFormatter::paperType((string) $suggestion->source_type) !== null) {
            return $resolvedCitationLabel;
        }

        $text = $this->buildCitationLabelFromSuggestionMetadata($suggestion);

        return $text === null ? null : new RelatedWorkCitation($text);
    }

    private function buildCitationLabelFromSuggestionMetadata(SuggestedRelation $suggestion): ?string
    {
        $title = is_string($suggestion->source_title) ? trim($suggestion->source_title) : '';

        if ($title === '') {
            return null;
        }

        $label = $title;
        $year = $this->extractPublicationYear($suggestion->source_publication_date);

        if ($year !== null) {
            $label .= " ({$year})";
        }

        $publisher = is_string($suggestion->source_publisher) ? trim($suggestion->source_publisher) : '';

        if ($publisher !== '') {
            $label .= ". {$publisher}";
        }

        return rtrim($label, '. ').'.';
    }

    private function extractPublicationYear(?string $publicationDate): ?string
    {
        if ($publicationDate === null) {
            return null;
        }

        if (preg_match('/\b(\d{4})\b/', $publicationDate, $matches) !== 1) {
            return null;
        }

        return $matches[1];
    }

    /**
     * Decline a suggested relation: stores in dismissed_relations to prevent re-suggestion.
     *
     * Uses a DB transaction for atomicity and firstOrCreate for idempotency.
     */
    public function declineRelation(SuggestedRelation $suggestion, User $user, ?string $reason = null): void
    {
        DB::transaction(function () use ($suggestion, $user, $reason) {
            DismissedRelation::firstOrCreate(
                [
                    'resource_id' => $suggestion->resource_id,
                    'identifier' => $suggestion->identifier,
                    'relation_type_id' => $suggestion->relation_type_id,
                ],
                [
                    'dismissed_by' => $user->id,
                    'reason' => $reason,
                ],
            );

            $suggestion->delete();
        });

        $this->invalidateAssistanceCache();
    }

    /**
     * Invalidate the total pending count so the sidebar badge updates.
     */
    private function invalidateAssistanceCache(): void
    {
        CacheKey::ASSISTANCE_TOTAL_PENDING_COUNT->forget();
        CacheKey::ASSISTANCE_COMMUNITY_OPTIONS->forget();
    }
}

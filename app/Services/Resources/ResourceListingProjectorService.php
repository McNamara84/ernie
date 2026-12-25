<?php

declare(strict_types=1);

namespace App\Services\Resources;

use App\Enums\ResourceWorkflowStatus;
use App\Models\Institution;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceListingProjection;
use App\Models\Right;
use App\Models\Title;
use App\Services\ContactPersons\ResourceContactProjectorService;
use App\Services\Creators\ResourceCreatorNameResolverService;
use App\Services\Curation\CurationProjectionService;
use App\Services\Curation\CurationService;
use App\Services\DashboardMetricsCacheInvalidationService;
use App\Services\Rights\CustomRightCatalogService;
use Illuminate\Database\DatabaseManager;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Throwable;

final class ResourceListingProjectorService
{
    private ?bool $tableExists = null;

    private readonly ResourceCreatorNameResolverService $creatorNameResolver;

    public function __construct(
        private readonly DashboardMetricsCacheInvalidationService $metricsCacheInvalidationService,
        private readonly ResourcePartySearchNormalizerService $partySearchNormalizer,
        ?ResourceCreatorNameResolverService $creatorNameResolver = null,
    ) {
        $this->creatorNameResolver = $creatorNameResolver ?? new ResourceCreatorNameResolverService;
    }

    public function refresh(int $resourceId): void
    {
        if (! $this->tableExists()) {
            return;
        }

        $resource = $this->query()->find($resourceId);

        if ($resource === null) {
            ResourceListingProjection::query()->whereKey($resourceId)->delete();

            return;
        }

        ResourceListingProjection::query()->updateOrCreate(
            ['resource_id' => $resourceId],
            $this->valuesForCurrentSchema($resource),
        );
        $this->syncPartyNameTerms(new Collection([$resource]));
        app(ResourceContactProjectorService::class)->refreshMany([$resourceId]);
        $this->metricsCacheInvalidationService->scheduleAfterCommit();
    }

    /** @param iterable<int> $resourceIds */
    public function refreshMany(iterable $resourceIds, bool $invalidateCaches = true): void
    {
        if (! $this->tableExists()) {
            return;
        }

        $ids = collect($resourceIds)
            ->map(static fn (mixed $id): int => (int) $id)
            ->filter(static fn (int $id): bool => $id > 0)
            ->unique()
            ->values();

        $ids->chunk(500)->each(function ($chunk) use ($invalidateCaches): void {
            /** @var Collection<int, Resource> $resources */
            $resources = $this->query()->whereKey($chunk->all())->get();
            $this->upsert($resources, $invalidateCaches);

            $foundIds = array_fill_keys(array_map(
                static fn (int|string $id): int => (int) $id,
                $resources->modelKeys(),
            ), true);
            $missingIds = $chunk
                ->filter(static fn (int $id): bool => ! isset($foundIds[$id]))
                ->all();
            if ($missingIds !== []) {
                ResourceListingProjection::query()->whereKey($missingIds)->delete();
                if (Schema::hasTable('resource_party_name_terms')) {
                    DB::table('resource_party_name_terms')->whereIn('resource_id', $missingIds)->delete();
                }
            }
        });
    }

    public function forget(int $resourceId): void
    {
        if ($this->tableExists()) {
            ResourceListingProjection::query()->whereKey($resourceId)->delete();
            if (Schema::hasTable('resource_party_name_terms')) {
                DB::table('resource_party_name_terms')->where('resource_id', $resourceId)->delete();
            }
        }
    }

    public function rebuildAll(): void
    {
        if (! $this->tableExists()) {
            return;
        }

        $this->query()->chunkById(500, function (Collection $resources): void {
            $this->upsert($resources);
        });
    }

    /** @return Builder<Resource> */
    private function query(): Builder
    {
        // Earlier projection backfills can run before these columns exist.
        $pageColumns = Schema::getColumnListing('landing_pages');
        $tombstoneColumn = in_array('is_tombstone', $pageColumns, true) ? 'is_tombstone' : DB::raw('0 as is_tombstone');
        $reviewColumn = in_array('manual_review', $pageColumns, true) ? 'manual_review' : DB::raw('0 as manual_review');

        return Resource::query()->with([
            ...(app(CurationService::class)->available() ? ['curationState', 'checklistItems', 'curators', 'registrationEvidence', 'reviewDispatches', 'igsnMetadata', 'contributors.contributorTypes'] : []),
            'resourceType:id,name,slug',
            'publisher',
            'language:id,code',
            'createdBy:id,name',
            'updatedBy:id,name',
            'landingPage' => fn ($query) => $query
                ->select(['id', 'resource_id', 'is_published', 'published_at', 'preview_token', 'template', 'doi_prefix', 'slug', 'external_domain_id', 'external_path', $tombstoneColumn, $reviewColumn]),
            'landingPage.externalDomain',
            'titles' => fn ($query) => $query
                ->select(['id', 'resource_id', 'value', 'title_type_id', 'language'])
                ->with('titleType:id,slug')
                ->orderBy('id'),
            'rights:id,scheme_uri',
            'incompleteRelatedIdentifiers:id,resource_id',
            'descriptions' => fn ($query) => $query
                ->select(['id', 'resource_id', 'value', 'description_type_id'])
                ->with('descriptionType:id,slug'),
            'dates' => fn ($query) => $query
                ->select(['id', 'resource_id', 'date_type_id', 'date_value', 'start_date', 'end_date'])
                ->with('dateType:id,slug'),
            'creators' => fn ($query) => $query->with(['creatorable', 'affiliations'])->orderBy('position')->orderBy('id'),
            'contributors' => fn ($query) => $query
                ->with(['contributorable', 'affiliations'])
                ->orderBy('position')
                ->orderBy('id'),
        ]);
    }

    /** @param Collection<int, Resource> $resources */
    private function upsert(Collection $resources, bool $invalidateCaches = true): void
    {
        if ($resources->isEmpty()) {
            return;
        }

        /** @var Resource $firstResource */
        $firstResource = $resources->first();
        $hasPartySearchColumn = Schema::hasColumn('resource_listing_projections', 'party_search_text');
        $hasPartyNameSearchColumn = Schema::hasColumn('resource_listing_projections', 'party_name_search_text');
        $hasCurationColumns = $firstResource->relationLoaded('curationState');

        $now = now();
        $rows = $resources->map(fn (Resource $resource): array => [
            'resource_id' => $resource->id,
            ...$this->valuesForSchema($resource, $hasPartySearchColumn, $hasPartyNameSearchColumn, $hasCurationColumns),
            'created_at' => $now,
            'updated_at' => $now,
        ])->all();

        ResourceListingProjection::query()->upsert(
            $rows,
            ['resource_id'],
            array_keys($this->valuesForSchema($firstResource, $hasPartySearchColumn, $hasPartyNameSearchColumn, $hasCurationColumns)),
        );
        $this->syncPartyNameTerms($resources);
        app(ResourceContactProjectorService::class)->refreshMany($resources->modelKeys(), $invalidateCaches);
        $this->metricsCacheInvalidationService->scheduleAfterCommit();
    }

    /**
     * Keep each normalized name in its own row so * cannot cross party boundaries.
     *
     * @param  Collection<int, Resource>  $resources
     */
    private function syncPartyNameTerms(Collection $resources): void
    {
        if (! Schema::hasTable('resource_party_name_terms') || $resources->isEmpty()) {
            return;
        }

        $resourceIds = array_map(static fn (Resource $resource): int => $resource->id, $resources->all());
        $rows = [];
        foreach ($resources as $resource) {
            foreach ($this->partySearchTerms($resource)['names'] as $term) {
                $rows[] = ['resource_id' => $resource->id, 'term' => $term];
            }
        }

        DB::transaction(static function () use ($resourceIds, $rows): void {
            DB::table('resource_party_name_terms')->whereIn('resource_id', $resourceIds)->delete();
            foreach (array_chunk($rows, 200) as $chunk) {
                DB::table('resource_party_name_terms')->insert($chunk);
            }
        });
    }

    /** @return array<string, mixed> */
    private function values(Resource $resource): array
    {
        $mainTitle = ($resource->titles->first(fn (Title $title): bool => $title->isMainTitle())
            ?? $resource->titles->first())->value ?? '';
        $firstCreatorRow = $resource->creators->first();
        $firstCreator = $firstCreatorRow?->creatorable;
        $firstCreatorName = $firstCreatorRow !== null && $firstCreator instanceof Person
            ? $this->creatorNameResolver->resolve($firstCreatorRow, $firstCreator)
            : null;
        $firstCreatorSort = match (true) {
            $firstCreatorName !== null => $firstCreatorName['family_name']
                ?? $firstCreatorName['given_name']
                ?? $firstCreatorName['name'],
            $firstCreator instanceof Institution => $firstCreator->name,
            default => '',
        };
        $createdDate = $resource->dates
            ->filter(fn ($date): bool => $date->dateType->slug === 'Created')
            ->map(fn ($date): string => (string) ($date->date_value ?? $date->start_date ?? ''))
            ->filter()
            ->sort()
            ->first();
        $updatedDate = $resource->dates
            ->filter(fn ($date): bool => $date->dateType->slug === 'Updated')
            ->map(fn ($date): string => (string) ($date->date_value ?? $date->start_date ?? ''))
            ->filter()
            ->sortDesc()
            ->first();
        $status = $resource->publicStatus();
        $curator = $resource->updatedBy ?? $resource->createdBy;
        if ($resource->relationLoaded('curationState') && ! $resource->isIgsn() && $resource->igsnMetadata === null) {
            $curator = $resource->curators->firstWhere('id', $resource->curationState?->lead_curator_id) ?? $curator;
        }
        // Historical backfills run before the resources and projection columns are renamed together.
        $communityColumn = array_key_exists('datacenter_id', $resource->getAttributes()) ? 'datacenter_id' : 'community_id';
        $resourceType = $resource->resourceType;
        $partyTerms = $this->partySearchTerms($resource);

        return [
            'is_igsn' => $resourceType?->slug === 'physical-object',
            'has_spdx_license' => $resource->rights->contains(
                static fn (Right $right): bool => CustomRightCatalogService::isSpdxRight($right),
            ),
            'workflow_status' => $status,
            'workflow_status_rank' => match ($status) {
                ResourceWorkflowStatus::DRAFT->value => 0,
                'curation' => 1,
                ResourceWorkflowStatus::REVIEW->value => 2,
                'embargo' => 3,
                'published' => 4,
                'dead' => 5,
                default => 0,
            },
            'is_dashboard_draft' => $status === ResourceWorkflowStatus::DRAFT->value,
            'resource_type_id' => $resource->resource_type_id,
            'resource_type_slug' => $resourceType?->slug,
            'resource_type_sort' => $resourceType === null ? '' : $resourceType->name,
            $communityColumn => $resource->getAttribute($communityColumn),
            'curator_user_id' => $curator?->id,
            'curator_name' => $curator === null ? '' : $curator->name,
            'publication_year' => $resource->publication_year,
            'sort_year' => $resource->publication_year ?? 0,
            'sort_doi' => $resource->doi ?? '',
            'main_title' => $mainTitle,
            'main_title_sort' => mb_substr($mainTitle, 0, 512),
            'first_creator_sort' => $firstCreatorSort,
            'created_sort' => $createdDate ?: $resource->created_at?->toIso8601String() ?? '',
            'updated_sort' => $updatedDate ?: $resource->updated_at?->toIso8601String() ?? '',
            'search_text' => mb_strtolower(implode("\n", array_filter([
                $resource->doi,
                ...$resource->titles->pluck('value')->all(),
            ]))),
            'party_search_text' => implode("\n", array_values(array_unique([
                ...$partyTerms['names'],
                ...$partyTerms['emails'],
            ]))),
            'party_name_search_text' => implode("\n", $partyTerms['names']),
        ];
    }

    /** @return array<string, mixed> */
    private function valuesForCurrentSchema(Resource $resource): array
    {
        return $this->valuesForSchema(
            $resource,
            Schema::hasColumn('resource_listing_projections', 'party_search_text'),
            Schema::hasColumn('resource_listing_projections', 'party_name_search_text'),
            $resource->relationLoaded('curationState'),
        );
    }

    /** @return array<string, mixed> */
    private function valuesForSchema(
        Resource $resource,
        bool $hasPartySearchColumn,
        bool $hasPartyNameSearchColumn,
        bool $hasCurationColumns,
    ): array {
        $values = $this->values($resource);
        if ($hasCurationColumns) {
            $values = [...$values, ...app(CurationProjectionService::class)->values($resource)];
        }
        if (! $hasPartySearchColumn) {
            unset($values['party_search_text']);
        }
        if (! $hasPartyNameSearchColumn) {
            unset($values['party_name_search_text']);
        }

        return $values;
    }

    /** @return array{names:list<string>, emails:list<string>} */
    private function partySearchTerms(Resource $resource): array
    {
        $nameTerms = [];
        $emailTerms = [];

        foreach ($resource->creators as $creator) {
            $party = $this->searchableParty($creator->creatorable);
            if ($party instanceof Person) {
                $resolvedName = $this->creatorNameResolver->resolve($creator, $party);
                array_push($nameTerms, ...$this->partySearchNormalizer->personNameTerms(
                    $resolvedName['given_name'],
                    $resolvedName['family_name'],
                    $resolvedName['name'],
                ));
            } elseif ($party !== null) {
                array_push($nameTerms, ...$this->partySearchNormalizer->entityTerms($party));
            }
            array_push($emailTerms, ...$this->partySearchNormalizer->emailTerms($creator->email));
        }

        foreach ($resource->contributors as $contributor) {
            $party = $this->searchableParty($contributor->contributorable);
            if ($party !== null) {
                array_push($nameTerms, ...$this->partySearchNormalizer->entityTerms($party));
            }
            array_push($emailTerms, ...$this->partySearchNormalizer->emailTerms($contributor->email));
        }

        return [
            'names' => array_values(array_unique($nameTerms)),
            'emails' => array_values(array_unique($emailTerms)),
        ];
    }

    private function searchableParty(mixed $party): Person|Institution|null
    {
        return $party instanceof Person || $party instanceof Institution ? $party : null;
    }

    private function tableExists(): bool
    {
        if ($this->tableExists === true) {
            return true;
        }

        $databaseManager = DB::getFacadeRoot();
        if (! $databaseManager instanceof DatabaseManager || str_starts_with($databaseManager::class, 'Mockery_')) {
            return false;
        }

        try {
            return $this->tableExists = Schema::hasTable('resource_listing_projections');
        } catch (Throwable) {
            // Some isolated service tests replace the database manager and some
            // commands run while the schema is unavailable. Source writes must
            // still succeed; a later rebuild can restore the derived projection.
            return false;
        }
    }
}

<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Enums\CacheKey;
use App\Enums\PortalCacheArea;
use App\Models\Community;
use App\Models\DateType;
use App\Models\Description;
use App\Models\DescriptionType;
use App\Models\Institution;
use App\Models\LandingPage;
use App\Models\LandingPageDomain;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceDate;
use App\Models\ResourceListingProjection;
use App\Models\ResourceRight;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\Title;
use App\Models\TitleType;
use App\Models\User;
use App\Services\ListingCountService;
use App\Services\PortalCacheInvalidationService;
use App\Services\ResourceCacheService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Schema;
use InvalidArgumentException;

final class RefreshResourceListingProjectionsForDependencyJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;
    use SerializesModels {
        __unserialize as private restoreQueuedProperties;
    }

    public const EVENT_UPDATED = 'updated';

    public const EVENT_DELETED = 'deleted';

    public const BATCH_SIZE = 500;

    /** @var list<class-string> */
    private const SUPPORTED_DEPENDENCIES = [
        ResourceType::class,
        Community::class,
        Right::class,
        User::class,
        Person::class,
        Institution::class,
        LandingPageDomain::class,
        TitleType::class,
        DescriptionType::class,
        DateType::class,
    ];

    public int $tries = 3;

    public int $timeout = 120;

    /**
     * @param  class-string  $dependencyType
     * @param  list<int>|null  $affectedResourceIds
     */
    public function __construct(
        public readonly string $dependencyType,
        public readonly int $dependencyId,
        public readonly string $event,
        public readonly int $afterResourceId = 0,
        public readonly ?array $affectedResourceIds = null,
    ) {
        if (! in_array($dependencyType, self::SUPPORTED_DEPENDENCIES, true)) {
            throw new InvalidArgumentException('Unsupported resource listing projection dependency.');
        }

        if (! in_array($event, [self::EVENT_UPDATED, self::EVENT_DELETED], true)) {
            throw new InvalidArgumentException('Unsupported resource listing projection dependency event.');
        }
    }

    /** @param array<string, mixed> $values */
    public function __unserialize(array $values): void
    {
        if (($values['dependencyType'] ?? null) === 'App\\Models\\Datacenter') {
            $values['dependencyType'] = Community::class;
        }
        $this->restoreQueuedProperties($values);
    }

    public function handle(
        ResourceListingProjectionRefreshService $scheduler,
        ResourceCacheService $resourceCacheService,
        ListingCountService $listingCountService,
        PortalCacheInvalidationService $portalCacheInvalidationService,
    ): void {
        if (! Schema::hasTable('resource_listing_projections')) {
            return;
        }

        if ($this->event === self::EVENT_UPDATED && $this->updateProjectedLookupValues(
            $resourceCacheService,
            $listingCountService,
        )) {
            return;
        }

        $resourceIds = $this->affectedResourceIds === null
            ? $this->nextResourceIds()
            : collect($this->affectedResourceIds);
        if ($resourceIds->isEmpty()) {
            return;
        }

        $scheduler->scheduleMany($resourceIds);
        if ($this->dependencyType === LandingPageDomain::class) {
            foreach ($resourceIds as $resourceId) {
                VerifyIgsnPublicationJob::schedule($resourceId);
            }
        }

        if ($this->dependencyType === Person::class || $this->dependencyType === Institution::class) {
            $portalCacheInvalidationService->scheduleForResourceIds($resourceIds, [
                PortalCacheArea::PAGE,
                PortalCacheArea::COUNT,
                PortalCacheArea::IGSN_FACETS,
                PortalCacheArea::MAP_PAYLOAD,
                PortalCacheArea::MAP_EXTENT,
            ]);
        }

        if ($this->affectedResourceIds !== null || $resourceIds->count() < self::BATCH_SIZE) {
            return;
        }

        self::dispatch(
            $this->dependencyType,
            $this->dependencyId,
            $this->event,
            (int) $resourceIds->last(),
        )->afterCommit();
    }

    private function updateProjectedLookupValues(
        ResourceCacheService $resourceCacheService,
        ListingCountService $listingCountService,
    ): bool {
        $updatedRows = match ($this->dependencyType) {
            ResourceType::class => $this->updateResourceTypeProjectionValues(),
            User::class => $this->updateCuratorProjectionValues(),
            default => null,
        };

        if ($updatedRows === null) {
            return false;
        }

        if ($updatedRows > 0) {
            CacheKey::DASHBOARD_METRICS->forget();
            $resourceCacheService->invalidateAllResourceCaches();
            $listingCountService->scheduleInternalInvalidationAfterCommit();
        }

        return true;
    }

    private function updateResourceTypeProjectionValues(): int
    {
        $resourceType = ResourceType::query()->find($this->dependencyId);
        if ($resourceType === null) {
            return 0;
        }

        return ResourceListingProjection::query()
            ->where('resource_type_id', $resourceType->id)
            ->update([
                'is_igsn' => $resourceType->slug === 'physical-object',
                'resource_type_slug' => $resourceType->slug,
                'resource_type_sort' => $resourceType->name,
                'updated_at' => now(),
            ]);
    }

    private function updateCuratorProjectionValues(): int
    {
        $user = User::query()->find($this->dependencyId);
        if ($user === null) {
            return 0;
        }

        return ResourceListingProjection::query()
            ->where('curator_user_id', $user->id)
            ->update([
                'curator_name' => $user->name,
                'updated_at' => now(),
            ]);
    }

    /** @return Collection<int, int> */
    private function nextResourceIds(): Collection
    {
        $ids = match ($this->dependencyType) {
            LandingPageDomain::class => LandingPage::query()->where('external_domain_id', $this->dependencyId)
                ->where('is_published', true)->whereHas('resource.igsnMetadata')
                ->where('resource_id', '>', $this->afterResourceId)->orderBy('resource_id')
                ->limit(self::BATCH_SIZE)->pluck('resource_id'),
            ResourceType::class => ResourceListingProjection::query()
                ->where('resource_type_id', $this->dependencyId)
                ->where('resource_id', '>', $this->afterResourceId)
                ->orderBy('resource_id')
                ->limit(self::BATCH_SIZE)
                ->pluck('resource_id'),
            Community::class => ResourceListingProjection::query()
                ->where('community_id', $this->dependencyId)
                ->where('resource_id', '>', $this->afterResourceId)
                ->orderBy('resource_id')
                ->limit(self::BATCH_SIZE)
                ->pluck('resource_id'),
            User::class => ResourceListingProjection::query()
                ->where('curator_user_id', $this->dependencyId)
                ->where('resource_id', '>', $this->afterResourceId)
                ->orderBy('resource_id')
                ->limit(self::BATCH_SIZE)
                ->pluck('resource_id'),
            Person::class, Institution::class => Resource::query()
                ->where('resources.id', '>', $this->afterResourceId)
                ->where(function ($query): void {
                    $query
                        ->whereHas('creators', fn ($creatorQuery) => $creatorQuery
                            ->where('creatorable_type', $this->dependencyType)
                            ->where('creatorable_id', $this->dependencyId))
                        ->orWhereHas('contributors', fn ($contributorQuery) => $contributorQuery
                            ->where('contributorable_type', $this->dependencyType)
                            ->where('contributorable_id', $this->dependencyId));
                })
                ->orderBy('resources.id')
                ->limit(self::BATCH_SIZE)
                ->pluck('resources.id'),
            TitleType::class => Title::query()
                ->where('title_type_id', $this->dependencyId)
                ->where('resource_id', '>', $this->afterResourceId)
                ->orderBy('resource_id')
                ->distinct()
                ->limit(self::BATCH_SIZE)
                ->pluck('resource_id'),
            DescriptionType::class => Description::query()
                ->where('description_type_id', $this->dependencyId)
                ->where('resource_id', '>', $this->afterResourceId)
                ->orderBy('resource_id')
                ->distinct()
                ->limit(self::BATCH_SIZE)
                ->pluck('resource_id'),
            DateType::class => ResourceDate::query()
                ->where('date_type_id', $this->dependencyId)
                ->where('resource_id', '>', $this->afterResourceId)
                ->orderBy('resource_id')
                ->distinct()
                ->limit(self::BATCH_SIZE)
                ->pluck('resource_id'),
            Right::class => ResourceRight::query()
                ->where('rights_id', $this->dependencyId)
                ->where('resource_id', '>', $this->afterResourceId)
                ->orderBy('resource_id')
                ->distinct()
                ->limit(self::BATCH_SIZE)
                ->pluck('resource_id'),
            default => collect(),
        };

        return $ids
            ->map(static fn (mixed $resourceId): int => (int) $resourceId)
            ->values();
    }
}

<?php

declare(strict_types=1);

namespace App\Services\BotProtection;

use App\Enums\CacheKey;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Services\Igsn\Export\IgsnParentExportService;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use App\Services\Resources\IgsnListingHierarchyQueryService;
use App\Services\Usage\CounterTrackingStateService;
use App\Support\Traits\ChecksCacheTagging;
use Carbon\CarbonImmutable;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

class LandingPageRenderDataCacheService
{
    use ChecksCacheTagging;

    /** Losing a version early only causes a new render, so this may exceed the page lifetime. */
    private const FAMILY_VERSION_TTL_SECONDS = 86400;

    /** @var array<int, true> */
    private array $pendingFamilyIds = [];

    /** @var array<string, true> */
    private array $pendingParentIdentifiers = [];

    public function __construct(
        private readonly IgsnListingHierarchyQueryService $hierarchy = new IgsnListingHierarchyQueryService,
    ) {}

    /**
     * @param  Closure(): array{template: string, props: array<string, mixed>, viewData?: array<string, mixed>}  $resolver
     * @return array{template: string, props: array<string, mixed>, viewData?: array<string, mixed>}
     */
    public function remember(LandingPage $landingPage, Closure $resolver, bool $bypass = false): array
    {
        $cacheable = ! $bypass && $this->shouldCache($landingPage);
        $generation = null;
        if ($landingPage->resource->isIgsn()) {
            // Repair interrupted writes even on a cache hit. If recovery fails,
            // serve the last committed tree without caching a degraded render.
            $generation = rescue(function () use ($landingPage, $cacheable): ?string {
                app(IgsnListingHierarchyIndexService::class)->refreshPending();

                return $cacheable
                    ? $this->hierarchy->familyGeneration($landingPage->resource_id)
                    : null;
            });
            if ($generation === null) {
                return $resolver();
            }
        }
        if (! $cacheable) {
            return $resolver();
        }

        $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA;
        $cache = $this->getCacheInstance($cacheKey->tags());
        $key = $this->renderKey($landingPage->id);
        if ($generation !== null) {
            // A page edit can invalidate all variants by ID without walking the hierarchy,
            // and a family change invalidates all members at once. Every version is
            // captured before invoking the resolver.
            $newVersion = static fn (): string => Str::random(16);
            $familyVersion = $cache->remember($this->familyVersionKey($generation), self::FAMILY_VERSION_TTL_SECONDS, $newVersion);
            $pageVersion = $cache->remember($cacheKey->key($landingPage->id).':igsn', $cacheKey->ttl(), $newVersion);
            $key .= ':family:'.$generation.':'.$familyVersion.':'.$pageVersion;
        }

        /** @var array{template: string, props: array<string, mixed>, viewData?: array<string, mixed>} */
        return $cache->remember($key, $cacheKey->ttl(), $resolver);
    }

    public function forget(LandingPage $landingPage): bool
    {
        return $this->forgetById($landingPage->id);
    }

    public function forgetById(int $landingPageId): bool
    {
        $cache = $this->getCacheInstance(CacheKey::LANDING_PAGE_RENDER_DATA->tags());
        $forgotten = $cache->forget(CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPageId).':igsn');
        foreach ([false, true] as $eu) {
            foreach ([false, true] as $epos) {
                $forgotten = $cache->forget($this->renderKey($landingPageId, $eu, $epos)) || $forgotten;
            }
        }

        return $forgotten;
    }

    private function familyVersionKey(string $generation): string
    {
        return CacheKey::LANDING_PAGE_RENDER_DATA->key('igsn-family:'.$generation);
    }

    private function renderKey(int $landingPageId, ?bool $dcatEnabled = null, ?bool $eposEnabled = null): string
    {
        $state = app(CounterTrackingStateService::class)->read();
        $base = CacheKey::LANDING_PAGE_RENDER_DATA->key($landingPageId);
        if ($dcatEnabled ?? config('dcatap.enabled', false)) {
            $base .= ':dcat-ap:'.config('dcatap.version').':'.config('dcatap.revision');
        }
        if ($eposEnabled ?? config('dcatap.epos.enabled', false)) {
            $base .= ':epos-dcat-ap:'.config('dcatap.epos.version').':'.config('dcatap.epos.revision');
        }
        $subjectRevision = Cache::get(CacheKey::LANDING_PAGE_SUBJECT_VOCABULARY_REVISION->key());
        if (is_string($subjectRevision)) {
            $base .= ':subjects:'.$subjectRevision;
        }

        return $state->started_at === null ? $base : $base.':usage:'.$state->metrics_revision.':'.CarbonImmutable::now('UTC')->format('Y-m');
    }

    /**
     * Invalidate every landing page whose rendered sample-family tree can contain
     * one of the supplied resources.
     *
     * @param  list<int>  $seedResourceIds
     */
    public function forgetForIgsnFamilies(array $seedResourceIds): void
    {
        if ($this->pendingFamilyIds !== []) {
            $this->pendingFamilyIds += array_fill_keys($seedResourceIds, true);

            return;
        }

        $this->forgetFamilyPages($seedResourceIds);
    }

    public function forgetForIgsnParentAfterCommit(Resource $parent, ?string $previousIdentifier = null): void
    {
        $scheduled = $this->pendingFamilyIds !== [];
        $this->pendingFamilyIds[$parent->id] = true;
        foreach ([$parent->doi, $previousIdentifier] as $identifier) {
            if ($identifier !== null) {
                $this->pendingParentIdentifiers[$identifier] = true;
            }
        }
        if ($scheduled) {
            return;
        }

        $connection = $parent->getConnection();
        $connection->afterRollBack($this->clearPendingFamilies(...));
        $connection->afterCommit(function (): void {
            $ids = array_keys($this->pendingFamilyIds);
            $identifiers = array_map('strval', array_keys($this->pendingParentIdentifiers));
            $this->clearPendingFamilies();
            rescue(function () use ($ids, $identifiers): void {
                $this->forgetFamilyPages($ids, $identifiers);
            });
        });
    }

    /**
     * Registrations change one sample after another, so the cost must not grow
     * with the family: renewing its version invalidates the pages of all members.
     *
     * @param  list<int>  $seeds
     * @param  list<string>  $identifiers
     */
    private function forgetFamilyPages(array $seeds, array $identifiers = []): void
    {
        // Seeds that have just left the inventory no longer belong to a family.
        foreach (array_chunk($seeds, 500) as $batch) {
            $this->forgetMatchingPages(LandingPage::query()->whereIn('resource_id', $batch));
        }

        // General can also show a parent whose declaration is ambiguous in the family tree.
        $members = array_fill_keys($seeds, true);
        foreach (array_chunk($identifiers, 25) as $batch) {
            $children = app(IgsnParentExportService::class)->declaredChildren(...$batch);
            foreach ((clone $children)->pluck('igsn_metadata.resource_id') as $id) {
                $members[(int) $id] = true;
            }
            // Outside the inventory a page shows the parent without having a family version.
            $this->forgetMatchingPages(LandingPage::query()
                ->whereIn('resource_id', $children->select('igsn_metadata.resource_id'))
                ->whereDoesntHave('resource.resourceType', fn (Builder $type) => $type->where('slug', 'physical-object')));
        }

        // Inventory samples without a family generation are never cached.
        $cache = $this->getCacheInstance(CacheKey::LANDING_PAGE_RENDER_DATA->tags());
        foreach ($this->hierarchy->familyGenerations(array_keys($members)) as $generation) {
            $cache->forget($this->familyVersionKey($generation));
        }
    }

    private function clearPendingFamilies(): void
    {
        $this->pendingFamilyIds = [];
        $this->pendingParentIdentifiers = [];
    }

    /** @param Builder<LandingPage> $pages */
    private function forgetMatchingPages(Builder $pages): void
    {
        $pages->select('landing_pages.id')->chunkById(500, function (Collection $landingPages): void {
            foreach ($landingPages as $landingPage) {
                $this->forgetById((int) $landingPage->id);
            }
        }, 'landing_pages.id', 'id');
    }

    public function forgetForTemplate(LandingPageTemplate $template): void
    {
        $query = LandingPage::query()
            ->select('landing_pages.id')
            ->where('is_published', true);

        if ($template->isDefault()) {
            $query->whereDoesntHave('landingPageTemplate', function (Builder $query) use ($template): void {
                $query->where('is_default', false)
                    ->where('template_type', $template->template_type);
            });

            if ($template->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN) {
                $query->whereHas('resource.resourceType', function (Builder $query): void {
                    $query->where('slug', 'physical-object');
                });
            } else {
                $query->whereDoesntHave('resource.resourceType', function (Builder $query): void {
                    $query->where('slug', 'physical-object');
                });
            }
        } else {
            $communityTemplateColumn = $template->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN
                ? 'igsn_landing_page_template_id'
                : 'landing_page_template_id';

            $query->where(function (Builder $query) use ($template, $communityTemplateColumn): void {
                $query->where('landing_page_template_id', $template->id)
                    ->orWhere(function (Builder $query) use ($template, $communityTemplateColumn): void {
                        $query->whereNull('landing_page_template_id')
                            ->whereHas('resource.community', function (Builder $query) use ($template, $communityTemplateColumn): void {
                                $query->where($communityTemplateColumn, $template->id);
                            });
                    });
            });
        }

        $query->chunkById(500, function (Collection $landingPages): void {
            foreach ($landingPages as $landingPage) {
                $this->forgetById((int) $landingPage->id);
            }
        }, 'landing_pages.id', 'id');
    }

    /**
     * Forget published landing pages whose resources belong to the given communities.
     *
     * @param  list<int>  $communityIds
     */
    public function forgetForCommunities(array $communityIds): void
    {
        $communityIds = array_values(array_unique(array_map('intval', $communityIds)));
        if ($communityIds === []) {
            return;
        }

        LandingPage::query()
            ->select('landing_pages.id')
            ->where('is_published', true)
            ->whereHas('resource', fn (Builder $query) => $query->whereIn('community_id', $communityIds))
            ->chunkById(500, function (Collection $landingPages): void {
                foreach ($landingPages as $landingPage) {
                    $this->forgetById((int) $landingPage->id);
                }
            }, 'landing_pages.id', 'id');
    }

    private function shouldCache(LandingPage $landingPage): bool
    {
        return (bool) config('bot_protection.enabled', true)
            && CacheKey::LANDING_PAGE_RENDER_DATA->ttl() > 0
            && $landingPage->isPublished();
    }
}

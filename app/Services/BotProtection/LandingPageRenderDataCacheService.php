<?php

declare(strict_types=1);

namespace App\Services\BotProtection;

use App\Enums\CacheKey;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Services\Igsn\Export\IgsnParentExportService;
use App\Services\IgsnSampleFamilyService;
use App\Services\Usage\CounterTrackingStateService;
use App\Support\Traits\ChecksCacheTagging;
use Carbon\CarbonImmutable;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;

class LandingPageRenderDataCacheService
{
    use ChecksCacheTagging;

    public function __construct(
        private readonly IgsnSampleFamilyService $sampleFamilyService = new IgsnSampleFamilyService,
    ) {}

    /**
     * @param  Closure(): array{template: string, props: array<string, mixed>, viewData?: array<string, mixed>}  $resolver
     * @return array{template: string, props: array<string, mixed>, viewData?: array<string, mixed>}
     */
    public function remember(LandingPage $landingPage, Closure $resolver): array
    {
        if (! $this->shouldCache($landingPage)) {
            return $resolver();
        }

        $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA;

        /** @var array{template: string, props: array<string, mixed>, viewData?: array<string, mixed>} */
        return $this->getCacheInstance($cacheKey->tags())
            ->remember($this->renderKey($landingPage->id), $cacheKey->ttl(), $resolver);
    }

    public function forget(LandingPage $landingPage): bool
    {
        return $this->forgetById($landingPage->id);
    }

    public function forgetById(int $landingPageId): bool
    {
        $cache = $this->getCacheInstance(CacheKey::LANDING_PAGE_RENDER_DATA->tags());
        $forgotten = false;
        foreach ([false, true] as $eu) {
            foreach ([false, true] as $epos) {
                $forgotten = $cache->forget($this->renderKey($landingPageId, $eu, $epos)) || $forgotten;
            }
        }

        return $forgotten;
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
        $familyResourceIds = [];

        foreach (array_values(array_unique(array_map('intval', $seedResourceIds))) as $resourceId) {
            if (isset($familyResourceIds[$resourceId])) {
                continue;
            }

            foreach ($this->sampleFamilyService->resourceIdsForResourceId($resourceId) as $familyResourceId) {
                $familyResourceIds[$familyResourceId] = true;
            }
        }

        if ($familyResourceIds === []) {
            return;
        }

        $this->forgetMatchingPages(LandingPage::query()->whereIn('resource_id', array_keys($familyResourceIds)));
    }

    public function forgetForIgsnParentAfterCommit(Resource $parent, ?string $previousIdentifier = null): void
    {
        $id = $parent->id;
        $identifier = $parent->doi;
        $parent->getConnection()->afterCommit(function () use ($id, $identifier, $previousIdentifier): void {
            $this->forgetForIgsnFamilies([$id]);
            if ($identifier !== null || $previousIdentifier !== null) {
                $children = app(IgsnParentExportService::class)->declaredChildren($identifier, $previousIdentifier)->select('igsn_metadata.resource_id');
                $this->forgetMatchingPages(LandingPage::query()->where('is_published', true)->whereIn('resource_id', $children));
            }
        });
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
            $datacenterTemplateColumn = $template->template_type === LandingPageTemplate::TEMPLATE_TYPE_IGSN
                ? 'igsn_landing_page_template_id'
                : 'landing_page_template_id';

            $query->where(function (Builder $query) use ($template, $datacenterTemplateColumn): void {
                $query->where('landing_page_template_id', $template->id)
                    ->orWhere(function (Builder $query) use ($template, $datacenterTemplateColumn): void {
                        $query->whereNull('landing_page_template_id')
                            ->whereHas('resource.datacenter', function (Builder $query) use ($template, $datacenterTemplateColumn): void {
                                $query->where($datacenterTemplateColumn, $template->id);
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
     * Forget published landing pages whose resources belong to the given datacenters.
     *
     * @param  list<int>  $datacenterIds
     */
    public function forgetForDatacenters(array $datacenterIds): void
    {
        $datacenterIds = array_values(array_unique(array_map('intval', $datacenterIds)));
        if ($datacenterIds === []) {
            return;
        }

        LandingPage::query()
            ->select('landing_pages.id')
            ->where('is_published', true)
            ->whereHas('resource', fn (Builder $query) => $query->whereIn('datacenter_id', $datacenterIds))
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

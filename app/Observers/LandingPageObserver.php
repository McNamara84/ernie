<?php

declare(strict_types=1);

namespace App\Observers;

use App\Enums\PortalCacheArea;
use App\Jobs\VerifyIgsnPublicationJob;
use App\Models\LandingPage;
use App\Models\OaiPmhDeletedRecord;
use App\Services\Assessment\ResourceAssessmentRefreshService;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\LandingPageDownloadUrlSuggestionService;
use App\Services\OaiPmh\OaiPmhSetService;
use App\Services\PortalCacheInvalidationService;
use App\Services\ResourceCacheService;

/**
 * Observer for LandingPage model to track publish/depublish events
 * for OAI-PMH persistent deleted records support.
 */
class LandingPageObserver
{
    public function __construct(
        private readonly OaiPmhSetService $oaiPmhSetService,
        private readonly LandingPageRenderDataCacheService $renderDataCache,
        private readonly ResourceCacheService $resourceCacheService,
        private readonly PortalCacheInvalidationService $portalCacheInvalidationService,
        private readonly ResourceAssessmentRefreshService $assessmentRefresh,
    ) {}

    public function created(LandingPage $landingPage): void
    {
        LandingPageDownloadUrlSuggestionService::forgetAfterCommit();

        $this->invalidateIgsnFamily($landingPage);

        if ($landingPage->is_published) {
            $this->verifyPublishedSample($landingPage);
            $this->resourceCacheService->invalidatePublishedResourceCounts();
            $this->schedulePortalInvalidation($landingPage, PortalCacheArea::all());
            $this->assessmentRefresh->request((int) $landingPage->resource_id);
        }
    }

    private function verifyPublishedSample(LandingPage $page): void
    {
        if ($page->is_published && ! config('datacite.test_mode') && $page->resource->igsnMetadata !== null) {
            VerifyIgsnPublicationJob::schedule($page->resource_id);
        }
    }

    public function deleting(LandingPage $landingPage): void
    {
        $landingPage->loadMissing('resource.resourceType');
    }

    /**
     * Handle the LandingPage "updated" event.
     *
     * Tracks depublishing (is_published: true → false) as a deletion in OAI-PMH.
     * Tracks republishing (is_published: false → true) by removing the deletion record.
     */
    public function updated(LandingPage $landingPage): void
    {
        LandingPageDownloadUrlSuggestionService::forgetAfterCommit();

        $this->renderDataCache->forget($landingPage);
        $this->invalidateIgsnFamily($landingPage);

        if ($landingPage->wasChanged(['is_published', 'is_tombstone', 'doi_prefix', 'slug', 'template', 'external_domain_id', 'external_path'])) {
            $this->verifyPublishedSample($landingPage);
        }

        if ($landingPage->wasChanged('is_tombstone')) {
            $this->resourceCacheService->invalidatePublishedResourceCounts();
            $this->schedulePortalInvalidation($landingPage, PortalCacheArea::all());
        }

        if (! $landingPage->wasChanged('is_published')) {
            if ($landingPage->is_published && $landingPage->wasChanged([
                'doi_prefix',
                'template',
                'landing_page_template_id',
                'external_domain_id',
                'external_path',
                'published_at',
            ])) {
                $this->schedulePortalInvalidation($landingPage, [
                    PortalCacheArea::PAGE,
                    PortalCacheArea::MAP_PAYLOAD,
                ]);
            }

            return;
        }

        $this->resourceCacheService->invalidatePublishedResourceCounts();
        $this->schedulePortalInvalidation($landingPage, PortalCacheArea::all());

        $resource = $landingPage->resource;

        if ($resource->doi === null || $resource->doi === '') {
            return;
        }

        $oaiIdentifier = config('oaipmh.identifier_prefix').':'.$resource->doi;

        if (! $landingPage->is_published) {
            // Depublished → track as deleted in OAI-PMH (concurrency-safe)
            $resource->load(['resourceType', 'subjects']);
            $sets = $this->oaiPmhSetService->getSetsForResource($resource);

            OaiPmhDeletedRecord::updateOrCreate(
                ['oai_identifier' => $oaiIdentifier],
                [
                    'doi' => $resource->doi,
                    'datestamp' => now(),
                    'sets' => $sets,
                ],
            );
        } else {
            // Republished → remove from deleted records
            OaiPmhDeletedRecord::where('oai_identifier', $oaiIdentifier)->delete();
            $this->assessmentRefresh->request((int) $landingPage->resource_id);
        }
    }

    public function deleted(LandingPage $landingPage): void
    {
        LandingPageDownloadUrlSuggestionService::forgetAfterCommit();

        $this->renderDataCache->forget($landingPage);
        $this->invalidateIgsnFamily($landingPage);

        if ((bool) $landingPage->getOriginal('is_published')) {
            $this->resourceCacheService->invalidatePublishedResourceCounts();
            $this->schedulePortalInvalidation($landingPage, PortalCacheArea::all());
        }
    }

    private function invalidateIgsnFamily(LandingPage $landingPage): void
    {
        $resource = $landingPage->resource()->whereHas('igsnMetadata')->first(['id', 'doi']);
        if ($resource !== null) {
            $this->renderDataCache->forgetForIgsnParentAfterCommit($resource);
        }
    }

    /** @param iterable<PortalCacheArea> $areas */
    private function schedulePortalInvalidation(LandingPage $landingPage, iterable $areas): void
    {
        $landingPage->loadMissing('resource.resourceType');

        $this->portalCacheInvalidationService->schedule(
            [$this->portalCacheInvalidationService->scopeForResource($landingPage->resource)],
            $areas,
        );
    }
}

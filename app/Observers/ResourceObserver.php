<?php

declare(strict_types=1);

namespace App\Observers;

use App\Enums\PortalCacheArea;
use App\Enums\PortalScope;
use App\Jobs\VerifyIgsnPublicationJob;
use App\Models\LandingPage;
use App\Models\OaiPmhDeletedRecord;
use App\Models\Resource;
use App\Services\Assessment\AssessmentAverageSummaryVersionService;
use App\Services\Assistance\AssistanceDatacenterOptionsCacheInvalidationService;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\OaiPmh\OaiPmhHarvestService;
use App\Services\OaiPmh\OaiPmhSetService;
use App\Services\PortalCacheInvalidationService;
use App\Services\ResourceCacheService;
use App\Support\IgsnIdentifier;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;

/**
 * Observer for Resource model to handle cache invalidation.
 *
 * This observer automatically invalidates cached resource data
 * whenever a resource is created, updated, or deleted.
 */
class ResourceObserver
{
    /**
     * Create a new observer instance.
     */
    public function __construct(
        private readonly ResourceCacheService $cacheService,
        private readonly OaiPmhSetService $oaiPmhSetService,
        private readonly LandingPageRenderDataCacheService $landingPageRenderDataCache,
        private readonly PortalCacheInvalidationService $portalCacheInvalidationService,
        private readonly AssistanceDatacenterOptionsCacheInvalidationService $assistanceCacheInvalidationService,
    ) {}

    /**
     * Handle the Resource "created" event.
     *
     * Invalidates all resource caches since the new resource
     * will appear in list views.
     */
    public function created(Resource $resource): void
    {
        $this->cacheService->invalidateAllResourceCaches();
    }

    /**
     * Handle the Resource "updated" event.
     *
     * Only invalidates the specific resource cache and list caches.
     * This is handled by invalidateResourceCache which calls
     * invalidateAllResourceCaches internally.
     *
     * DOI Syncing Scope: This observer syncs DOI changes to existing landing pages
     * when a resource's DOI is modified AFTER a landing page already exists.
     * It does NOT handle initial DOI population when a landing page is first created -
     * that is handled by the LandingPage model's boot() method which reads the
     * resource's DOI during the 'creating' event.
     *
     * DOI Change Warning: Changing a DOI for a resource with a published landing page
     * will change the landing page's public URL. This can break existing citations,
     * bookmarks, and external links. The old URL will return 404 without redirect.
     *
     * Prevention: The ResourcePolicy::changeDoi() method should be used by controllers
     * to prevent unauthorized DOI changes on published resources. Only Admins are
     * allowed to make this breaking change. See ResourcePolicy for implementation.
     */
    public function updated(Resource $resource): void
    {
        $doiChanged = $resource->wasChanged('doi');
        if ($doiChanged) {
            $this->trackOaiPmhIdentityChange($resource);
            if ($resource->isIgsn() && $resource->igsnMetadata !== null) {
                $previousDoi = IgsnIdentifier::forRegistration((string) $resource->getOriginal('doi'));
                $currentDoi = IgsnIdentifier::forRegistration((string) $resource->doi);
                $metadata = $resource->igsnMetadata;
                if (strcasecmp($previousDoi, $currentDoi) !== 0 && ($metadata->isRegistered() || $metadata->publication_check !== null)) {
                    $metadata->update(['registration_needs_verification' => true]);
                }
                VerifyIgsnPublicationJob::schedule($resource->id);
            }
        }

        $this->cacheService->invalidateResourceCache($resource->id);
        $this->schedulePortalUpdateInvalidation($resource);
        $this->invalidateLandingPageRenderCache($resource, $doiChanged);

        if ($resource->wasChanged('datacenter_id')) {
            $this->assistanceCacheInvalidationService->scheduleAfterCommit();
        }

        if ($resource->wasChanged('resource_type_id') && $resource->resourceAssessment()->exists()) {
            app(AssessmentAverageSummaryVersionService::class)->bump();
        }

        // Sync DOI to landing page if DOI was changed during this save.
        // Use wasChanged() instead of isDirty() because observers run AFTER the model
        // is saved, at which point the model is no longer dirty.
        // Use exists() query to avoid loading the entire model and prevent N+1 issues.
        // Note: If DOI is removed (set to null), the landing page's doi_prefix will be
        // set to null, effectively transitioning from DOI-based URL to draft URL format.
        if ($doiChanged && $resource->landingPage()->exists()) {
            // Get the old DOI to invalidate any caches keyed by old DOI+slug
            $oldDoi = $resource->getOriginal('doi');

            // Use a database transaction with row-level locking to prevent race conditions.
            // If two processes update the resource DOI simultaneously, both could pass the
            // wasChanged() check and attempt to update the landing page. The lockForUpdate()
            // ensures only one process can read and update the landing page at a time,
            // preventing inconsistent state.
            //
            // DEADLOCK PREVENTION: The current schema enforces one landing page per resource
            // (resource_id unique constraint), so deadlocks cannot occur from this observer.
            // If the schema evolves to allow multiple landing pages per resource, the lock
            // acquisition order should be documented here. MySQL/MariaDB will auto-detect
            // deadlocks and abort one transaction after innodb_lock_wait_timeout (default 50s).
            //
            // If deadlocks become an issue, consider:
            // 1. Adding explicit lock ordering (e.g., always lock by ascending landing_page.id)
            // 2. Using DB::statement('SET innodb_lock_wait_timeout = 5') before the transaction
            // 3. Implementing retry logic for deadlock exceptions (SQLSTATE 40001)
            [$landingPage, $oldPageDoi] = DB::transaction(function () use ($resource, $oldDoi) {
                // Fetch with row-level lock to prevent concurrent updates.
                // This SELECT ... FOR UPDATE blocks other transactions trying to read
                // the same row until this transaction commits or rolls back.
                //
                // Note: We lock the entire row (no select()) to ensure all columns are
                // available during the locked operation. This prevents issues if the model
                // accesses other attributes during save() (e.g., timestamps, observers).
                $landingPage = $resource->landingPage()
                    ->lockForUpdate()
                    ->first();
                $oldPageDoi = $landingPage?->doi_prefix;

                if ($landingPage !== null) {
                    // Skip update if doi_prefix already matches the new DOI.
                    // This avoids unnecessary writes and log entries when concurrent
                    // requests update the same resource's DOI - the second request
                    // will see the already-updated value and skip the redundant update.
                    $pageDoi = $resource->doiForLandingPage();
                    if ($landingPage->doi_prefix === $pageDoi) {
                        return [$landingPage, $oldPageDoi];
                    }

                    if ($landingPage->is_published) {
                        // Log warning for DOI changes on published landing pages.
                        // This helps operators identify potential broken link issues.
                        //
                        // NOTE: Prevention of unauthorized DOI changes is enforced by
                        // ResourcePolicy::changeDoi() which only allows Admins to change
                        // DOIs on resources with published landing pages. This observer
                        // is purely for logging/monitoring - it does NOT prevent the change.
                        // The policy check happens before the request reaches this point.
                        // See: app/Policies/ResourcePolicy.php::changeDoi()
                        Log::warning(
                            'ResourceObserver: DOI changed for resource with published landing page',
                            [
                                'resource_id' => $resource->id,
                                'old_doi' => $oldDoi,
                                'new_doi' => $resource->doi,
                                'landing_page_id' => $landingPage->id,
                                'old_url_will_break' => true,
                            ]
                        );
                    }

                    // Update doi_prefix on the locked instance directly.
                    // Using the relationship's update() method would execute a new query
                    // that might bypass the lock. By updating the locked model directly,
                    // we ensure the lock is maintained throughout the update operation.
                    $landingPage->doi_prefix = $pageDoi;
                    $landingPage->save();
                }

                return [$landingPage, $oldPageDoi];
            });

            // Invalidate landing page caches for both old and new DOI-based URLs.
            // This ensures stale content under the old DOI key is cleared, and
            // any cached 404s for the new DOI are also cleared.
            // Also clear using cache tags if available for more thorough cleanup.
            // Note: We use the slug from the originally selected model since it's immutable.
            if ($landingPage !== null) {
                // CSV handles and the full DOIs used in public routes can have distinct cache keys.
                foreach (array_unique([$oldDoi, $oldPageDoi, $resource->doi, $landingPage->doi_prefix]) as $doi) {
                    if ($doi !== null) {
                        Cache::forget("landing-page.{$doi}.{$landingPage->slug}");
                    }
                }
                // Also clear by resource ID (covers draft-style URLs)
                Cache::forget("landing-page.{$resource->id}");
                // Clear by landing page ID for any ID-based cache keys
                Cache::forget("landing-page.{$landingPage->id}");
            }
        }
    }

    /**
     * Handle the Resource "deleting" event.
     *
     * Eagerly loads relationships needed for OAI-PMH deletion tracking
     * before database cascades remove related records.
     */
    public function deleting(Resource $resource): void
    {
        // Refresh before the cascade; the deleted event must use this snapshot.
        $resource->load(['subjects', 'resourceType']);
        $resource->loadMissing(['igsnMetadata', 'landingPage', 'resourceAssessment']);

        if ($resource->igsnMetadata !== null) {
            $this->landingPageRenderDataCache->forgetForIgsnFamilies([(int) $resource->id]);

            $imagePath = $resource->igsnMetadata->sample_image_storage_path;
            if (is_string($imagePath) && $imagePath !== '') {
                // The database cascade removes igsn_metadata rows without dispatching
                // Eloquent model events, so IgsnMetadataObserver cannot clean up this file.
                $imageDisk = (string) config('igsn_images.disk', 'public');
                DB::afterCommit(static function () use ($imageDisk, $imagePath): void {
                    Storage::disk($imageDisk)->delete($imagePath);
                });
            }
        }

        if ($resource->doi !== null && $resource->doi !== '') {
            $resource->loadMissing('resourceType');
        }
    }

    /**
     * Handle the Resource "deleted" event.
     *
     * Invalidates all resource caches since the resource
     * will be removed from list views. Also tracks the deletion
     * for OAI-PMH persistent deleted records support.
     */
    public function deleted(Resource $resource): void
    {
        $this->cacheService->invalidateAllResourceCaches();
        $this->assistanceCacheInvalidationService->scheduleAfterCommit();
        $this->schedulePortalRemovalInvalidation($resource);
        $this->invalidateLandingPageRenderCache($resource);

        if ($resource->relationLoaded('resourceAssessment') && $resource->resourceAssessment !== null) {
            app(AssessmentAverageSummaryVersionService::class)->bump();
        }

        $this->trackOaiPmhDeletion($resource);
    }

    /**
     * Handle the Resource "forceDeleted" event.
     *
     * Invalidates all resource caches since the resource
     * will be removed from list views.
     */
    public function forceDeleted(Resource $resource): void
    {
        $this->cacheService->invalidateAllResourceCaches();
        $this->assistanceCacheInvalidationService->scheduleAfterCommit();
        $this->schedulePortalRemovalInvalidation($resource);
        $this->invalidateLandingPageRenderCache($resource);
    }

    /**
     * Retire the previous published identity and invalidate its harvests.
     * Keep these writes in the resource save transaction so a rollback also
     * restores tokens and deletion records.
     */
    private function trackOaiPmhIdentityChange(Resource $resource): void
    {
        DB::transaction(function () use ($resource): void {
            app(OaiPmhHarvestService::class)->invalidateResource($resource->id);

            // Use the previous type and year, and refresh subjects rather than
            // relying on relations cached before the DOI edit.
            $previous = clone $resource;
            $previous->setRawAttributes($resource->getRawOriginal());
            $previous->load(['landingPage', 'resourceType', 'subjects']);
            $this->trackOaiPmhDeletion($previous);

            if ($previous->landingPage?->is_published && $resource->doi !== null && $resource->doi !== '') {
                // Reusing a previously retired DOI makes that identity live again.
                OaiPmhDeletedRecord::where('oai_identifier', config('oaipmh.identifier_prefix').':'.$resource->doi)->delete();
            }
        });
    }

    /**
     * Track a resource deletion in OAI-PMH deleted records.
     *
     * Only tracks resources that had a DOI (harvestable resources).
     * The resource type relationship is eagerly loaded in the `deleting`
     * observer to ensure it is available after cascade deletes.
     */
    private function trackOaiPmhDeletion(Resource $resource): void
    {
        if ($resource->doi === null || $resource->doi === '') {
            return;
        }

        // Only track deletion for resources that were previously published
        // to avoid leaking draft DOIs via OAI-PMH deleted headers
        if ($resource->landingPage === null || ! $resource->landingPage->is_published) {
            return;
        }

        $oaiIdentifier = config('oaipmh.identifier_prefix').':'.$resource->doi;
        $sets = $this->oaiPmhSetService->getSetsForResource($resource);

        OaiPmhDeletedRecord::updateOrCreate(
            ['oai_identifier' => $oaiIdentifier],
            [
                'doi' => $resource->doi,
                'datestamp' => now(),
                'sets' => $sets,
            ],
        );
    }

    private function schedulePortalUpdateInvalidation(Resource $resource): void
    {
        if (! $this->portalCacheInvalidationService->isPublished($resource)) {
            return;
        }

        $visibleFields = ['doi', 'publication_year', 'resource_type_id', 'language_id', 'datacenter_id'];
        if (! $resource->wasChanged($visibleFields)) {
            return;
        }

        $currentScope = $this->portalCacheInvalidationService->scopeForResource($resource);
        $scopes = [$currentScope];
        $areas = [PortalCacheArea::PAGE];

        if ($resource->wasChanged(['doi', 'publication_year', 'resource_type_id', 'datacenter_id'])) {
            $areas = [
                ...$areas,
                PortalCacheArea::COUNT,
                PortalCacheArea::MAP_PAYLOAD,
                PortalCacheArea::MAP_EXTENT,
            ];
        }

        if ($resource->wasChanged('publication_year')) {
            $areas[] = PortalCacheArea::TEMPORAL_RANGE;
        }

        if ($resource->wasChanged('datacenter_id')) {
            $areas[] = PortalCacheArea::DATACENTER_FACETS;
        }

        if ($currentScope === PortalScope::IGSN && $resource->wasChanged(['doi', 'datacenter_id'])) {
            $areas[] = PortalCacheArea::IGSN_FACETS;
        }

        if ($resource->wasChanged('resource_type_id')) {
            $originalScope = $this->portalCacheInvalidationService->scopeForResourceTypeId(
                $resource->getOriginal('resource_type_id'),
            );
            $scopes[] = $originalScope;
            $areas = PortalCacheArea::all();
        }

        $this->portalCacheInvalidationService->schedule(
            $this->uniqueScopes($scopes),
            array_values(array_unique($areas, SORT_REGULAR)),
        );
    }

    private function schedulePortalRemovalInvalidation(Resource $resource): void
    {
        if (! $this->portalCacheInvalidationService->isPublished($resource)) {
            return;
        }

        $this->portalCacheInvalidationService->schedule(
            [$this->portalCacheInvalidationService->scopeForResource($resource)],
            PortalCacheArea::all(),
        );
    }

    /**
     * @param  list<PortalScope>  $scopes
     * @return list<PortalScope>
     */
    private function uniqueScopes(array $scopes): array
    {
        $unique = [];
        foreach ($scopes as $scope) {
            $unique[$scope->value] = $scope;
        }

        return array_values($unique);
    }

    private function invalidateLandingPageRenderCache(Resource $resource, bool $doiChanged = false): void
    {
        $resource->loadMissing('igsnMetadata');

        if ($resource->igsnMetadata !== null) {
            if ($doiChanged) {
                $this->landingPageRenderDataCache->forgetForIgsnParentAfterCommit($resource, $resource->getOriginal('doi'));
            } else {
                $this->landingPageRenderDataCache->forgetForIgsnFamilies([(int) $resource->id]);
            }

            return;
        }

        $landingPage = $resource->relationLoaded('landingPage')
            ? $resource->getRelation('landingPage')
            : $resource->landingPage()->first();

        if ($landingPage instanceof LandingPage) {
            $this->landingPageRenderDataCache->forget($landingPage);
        }
    }
}

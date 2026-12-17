<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\CacheKey;
use App\Exceptions\ResourceAlreadyExistsException;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class LandingPageCreationService
{
    /** @param array<string, mixed> $attributes
     * @param  array<int, array<string, mixed>>  $links
     */
    public function create(int $resourceId, array $attributes, ?User $actor, array $links = [], bool $igsnSetup = false): LandingPage
    {
        return DB::transaction(function () use ($resourceId, $attributes, $actor, $links, $igsnSetup): LandingPage {
            // Lock the parent. A lock on a missing child can block unrelated inserts on MySQL.
            $resource = Resource::query()->lockForUpdate()->findOrFail($resourceId);
            if ($igsnSetup && (! $resource->isIgsn() || ! $resource->igsnMetadata()->exists())) {
                throw ValidationException::withMessages(['resource' => 'The resource is no longer an IGSN.']);
            }
            if ($resource->landingPage()->exists()) {
                throw new ResourceAlreadyExistsException('landing page', $resourceId);
            }
            if ($attributes['template'] === 'external' && app(EmbargoService::class)->isEmbargoed($resource)) {
                throw ValidationException::withMessages(['status' => 'Data embargoes require an internal landing page. Metadata may be published.']);
            }
            if ($igsnSetup && isset($attributes['landing_page_template_id'])) {
                $template = LandingPageTemplate::query()->where('template_type', LandingPageTemplate::TEMPLATE_TYPE_IGSN)
                    ->where('is_default', false)->sharedLock()->find($attributes['landing_page_template_id']);
                if ($template === null) {
                    throw ValidationException::withMessages(['landing_page_template_id' => 'The chosen IGSN template is no longer available.']);
                }
            }

            $published = (bool) $attributes['is_published'];
            $page = $resource->landingPage()->create([...$attributes, 'published_at' => $published ? now() : null]);
            if ($links !== []) {
                $page->links()->createMany($links);
            }
            app(UserActivityService::class)->landingChange($actor, $resource, [], 'landing-page.store');
            DB::afterCommit(fn () => $this->invalidateCaches($resourceId, $published));

            return $page;
        });
    }

    public function invalidateCaches(int $resourceId, bool $becamePublished): void
    {
        Cache::forget("landing-page.{$resourceId}");
        LandingPageDownloadUrlSuggestionService::forgetAfterCommit();
        if ($becamePublished) {
            app(KeywordSuggestionService::class)->invalidateCache();
            foreach ([CacheKey::PORTAL_COMMUNITY_FACETS, CacheKey::PORTAL_RESOURCE_TYPE_FACETS, CacheKey::PORTAL_TEMPORAL_RANGE] as $key) {
                $key->forgetPortalVariants();
            }
        }
    }
}

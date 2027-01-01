<?php

declare(strict_types=1);

namespace App\Services\Resources;

use App\Models\LandingPage;
use App\Models\Resource;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class ResourceReviewStatusService
{
    /** @return array{manual: bool, public_status: string, disabled_reason: ?string} */
    public function state(Resource $resource, LandingPage $page): array
    {
        $resource->setRelation('landingPage', $page);
        $resource->loadMissing(['titles.titleType', 'creators', 'rights', 'descriptions.descriptionType', 'dates.dateType']);
        $status = $resource->publicStatus();
        $reason = match (true) {
            $page->manual_review => null,
            $status === 'review' => $resource->isIgsn() ? 'The resource is already in Review under its existing workflow rules.' : null,
            $status === 'draft' && ! $resource->workflowMetadataComplete() => 'Complete and save the required resource fields to start review.',
            default => null,
        };

        return ['manual' => (bool) $page->manual_review, 'public_status' => $status, 'disabled_reason' => $reason];
    }

    /** @return array{manual: bool, public_status: string, disabled_reason: ?string} */
    public function update(int $resourceId, int $pageId, bool $enabled): array
    {
        return DB::transaction(function () use ($resourceId, $pageId, $enabled): array {
            $resource = Resource::query()->lockForUpdate()->findOrFail($resourceId);
            $page = LandingPage::query()->where('resource_id', $resource->id)->lockForUpdate()->firstOrFail();
            abort_if($page->id !== $pageId || ! $page->hasDraftPreview(), 409, 'The saved preview has changed. Reopen landing page setup.');

            $state = $this->state($resource, $page);
            // Samples keep the status derived from their registration. Every other
            // resource stays in Draft or Review as chosen here.
            $isIgsn = $resource->isIgsn();
            if ($enabled === ($state['manual'] || (! $isIgsn && $state['public_status'] === 'review'))) {
                return $state;
            }
            if ($state['disabled_reason'] !== null) {
                throw ValidationException::withMessages(['enabled' => $state['disabled_reason']]);
            }

            $page->manual_review = $enabled;
            $page->manual_draft = ! $enabled && ! $isIgsn;
            $page->save();

            return $this->state($resource, $page);
        });
    }
}

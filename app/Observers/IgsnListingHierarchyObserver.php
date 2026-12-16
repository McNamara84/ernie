<?php

declare(strict_types=1);

namespace App\Observers;

use App\Models\IgsnMetadata;
use App\Models\RelatedIdentifier;
use App\Models\Resource;
use App\Services\Resources\IgsnListingHierarchyIndexService;

final class IgsnListingHierarchyObserver
{
    public function __construct(private readonly IgsnListingHierarchyIndexService $index) {}

    public function created(IgsnMetadata|RelatedIdentifier|Resource $record): void
    {
        if ($record instanceof IgsnMetadata) {
            $this->index->markDirty($record->resource_id);
        } elseif ($record instanceof RelatedIdentifier) {
            $this->markIfSample((int) $record->resource_id);
        }
    }

    public function updated(IgsnMetadata|RelatedIdentifier|Resource $record): void
    {
        if ($record instanceof Resource) {
            if ($record->wasChanged(['doi', 'resource_type_id'])) {
                $this->markIfSample($record->id);
            }

            return;
        }

        if ($record instanceof IgsnMetadata) {
            if ($record->wasChanged(['parent_resource_id', 'resource_id'])
                || ($record->wasChanged('description_json')
                    && ($record->getOriginal('description_json')['parent_igsn_handle'] ?? null) !== ($record->description_json['parent_igsn_handle'] ?? null))) {
                $this->index->markDirty((int) $record->getOriginal('resource_id'), $record->resource_id);
            }

            return;
        }

        if ($record->wasChanged(['identifier', 'identifier_type_id', 'relation_type_id', 'resource_id'])) {
            $oldResourceId = (int) $record->getOriginal('resource_id');
            $this->markIfSample((int) $record->resource_id);
            if ($oldResourceId !== (int) $record->resource_id) {
                $this->markIfSample($oldResourceId);
            }
        }
    }

    public function deleted(IgsnMetadata|RelatedIdentifier|Resource $record): void
    {
        if ($record instanceof Resource) {
            $this->index->markResourceDeleted($record->id);
        } elseif ($record instanceof IgsnMetadata) {
            $this->index->markDirty($record->resource_id);
        } else {
            $this->markIfSample((int) $record->resource_id);
        }
    }

    private function markIfSample(int $resourceId): void
    {
        if (IgsnMetadata::query()->where('resource_id', $resourceId)->exists()) {
            $this->index->markDirty($resourceId);
        }
    }
}

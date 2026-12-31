<?php

declare(strict_types=1);

namespace App\Services\Resources;

use App\Services\Curation\CurationService;
use App\Services\ListingCountService;
use App\Services\ResourceCacheService;
use Illuminate\Database\DatabaseManager;
use Illuminate\Support\Facades\DB;
use Throwable;

final class ResourceListingProjectionRefreshService
{
    /** @var array<int, true> */
    private array $resourceIds = [];

    private bool $scheduled = false;

    public function __construct(
        private readonly ResourceListingProjectorService $projector,
        private readonly ResourceCacheService $resourceCacheService,
        private readonly ListingCountService $listingCountService,
    ) {}

    public function schedule(int $resourceId): void
    {
        $this->scheduleMany([$resourceId]);
    }

    /** @param iterable<int> $resourceIds */
    public function scheduleMany(iterable $resourceIds): void
    {
        foreach ($resourceIds as $resourceId) {
            if ($resourceId > 0) {
                $this->resourceIds[$resourceId] = true;
            }
        }

        if ($this->resourceIds === [] || $this->scheduled) {
            return;
        }

        if (! $this->deferUntilCommit()) {
            $this->flush();
        }
    }

    /**
     * Wait for the surrounding transaction. False when there is none, or when the
     * connection cannot tell. Errors of the refresh itself always reach the caller.
     */
    private function deferUntilCommit(): bool
    {
        $manager = DB::getFacadeRoot();
        if (! $manager instanceof DatabaseManager) {
            return false;
        }

        $refreshStarted = false;
        try {
            $connection = $manager->connection();
            if ($connection->transactionLevel() === 0) {
                return false;
            }

            $this->scheduled = true;
            // Runs at once when the transaction manager tracks no open transaction.
            $connection->afterCommit(function () use (&$refreshStarted): void {
                $refreshStarted = true;
                $this->flush();
            });
            $connection->afterRollBack(function (): void {
                $this->scheduled = false;
                $this->resourceIds = [];
            });

            return true;
        } catch (Throwable $exception) {
            if ($refreshStarted) {
                throw $exception;
            }
            $this->scheduled = false;

            return false;
        }
    }

    public function forget(int $resourceId): void
    {
        unset($this->resourceIds[$resourceId]);
        $this->projector->forget($resourceId);
    }

    /** Make pending writes visible to an in-transaction read in the same process. */
    public function flushPending(): void
    {
        if ($this->resourceIds !== []) {
            $this->flush();
        }
    }

    private function flush(): void
    {
        $ids = array_keys($this->resourceIds);
        $this->resourceIds = [];
        $this->scheduled = false;
        try {
            app(CurationService::class)->reconcileMany($ids);
            $this->projector->refreshMany($ids, invalidateCaches: false);
        } finally {
            // The resources changed even if their refresh failed. Resource and IGSN
            // metadata creation share this single post-commit invalidation.
            $this->resourceCacheService->invalidateAllResourceCaches();
            $this->listingCountService->scheduleInternalInvalidationAfterCommit();
        }
    }
}

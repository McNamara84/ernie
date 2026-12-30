<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Services\Citations\CitationLabelHydrationService;
use App\Services\DataCiteQueueService;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;

/** Loads the citations that a slow or unavailable service did not deliver while the resource was saved. */
final class HydrateCitationLabelsJob implements ShouldBeUnique, ShouldQueue
{
    use Queueable;

    /** Seconds before the next attempt. The nightly run looks up whatever is still missing after the last one. */
    private const array RETRY_DELAYS = [60, 300, 1800];

    public int $tries = 4;

    public int $timeout = 1200;

    /** Longer than all attempts together, so that repeated saves do not queue further lookups. */
    public int $uniqueFor = 7200;

    public function __construct(public readonly int $resourceId) {}

    public static function schedule(int $resourceId): void
    {
        // Without a queue worker, the lookup would block the request that saves the resource.
        if (app(DataCiteQueueService::class)->isPersistent() && app(CitationLabelHydrationService::class)->pending($resourceId)->isNotEmpty()) {
            DB::afterCommit(static function () use ($resourceId): void {
                self::dispatch($resourceId);
            });
        }
    }

    public function uniqueId(): string
    {
        return (string) $this->resourceId;
    }

    /** @return list<int> */
    public function backoff(): array
    {
        return self::RETRY_DELAYS;
    }

    public function handle(CitationLabelHydrationService $hydration): void
    {
        $pending = $hydration->pending($this->resourceId);
        if ($pending->isEmpty()) {
            return;
        }

        $hydration->hydrate($pending);
        $delay = self::RETRY_DELAYS[$this->attempts() - 1] ?? null;
        if ($delay !== null && $hydration->pending($this->resourceId)->isNotEmpty()) {
            $this->release($delay);
        }
    }
}

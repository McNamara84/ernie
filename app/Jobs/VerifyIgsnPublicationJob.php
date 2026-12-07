<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Models\Resource;
use App\Services\DataCiteQueueService;
use App\Services\Igsn\IgsnPublicationCheckService;
use Illuminate\Contracts\Queue\ShouldBeUniqueUntilProcessing;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

final class VerifyIgsnPublicationJob implements ShouldBeUniqueUntilProcessing, ShouldQueue
{
    use Queueable;

    public int $tries = 12;

    public int $uniqueFor = 300;

    public function uniqueId(): string
    {
        return (string) $this->resourceId;
    }

    public function __construct(public readonly int $resourceId) {}

    public static function schedule(int $resourceId): void
    {
        $queue = app(DataCiteQueueService::class);
        if (! config('datacite.test_mode') && $queue->isPersistent()) {
            self::dispatch($resourceId)->onQueue($queue->queue())->afterCommit();
        }
    }

    public function handle(IgsnPublicationCheckService $checks): void
    {
        $sample = Resource::with(['igsnMetadata', 'landingPage.externalDomain'])->find($this->resourceId);
        if ($sample?->igsnMetadata === null || ! $sample->isIgsn() || config('datacite.test_mode')) {
            return;
        }
        $check = $checks->observe($sample, deferWhenLimited: true);
        if (! $checks->apply($sample->id, $check) || $check['result'] === 'retry') {
            $this->release(max((int) ($check['retry_after'] ?? 0), min(3600, 15 * 2 ** $this->attempts())));
        }
    }
}

<?php

declare(strict_types=1);

namespace App\Services\Assistance;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;
use Throwable;

/**
 * Starts the discovery of an assistant unless it is already running.
 */
final class AssistantDiscoveryDispatchService
{
    private const int LOCK_SECONDS = 7200;

    /** @return string|null The job ID, or null if a discovery of this assistant is already running */
    public function start(AssistantContract $assistant): ?string
    {
        $lock = Cache::lock($assistant->getLockKey(), self::LOCK_SECONDS);
        if (! $lock->get()) {
            return null;
        }

        $jobId = Str::uuid()->toString();

        try {
            Cache::put($assistant->getJobStatusCacheKey($jobId), [
                'status' => 'queued',
                'progress' => 'Waiting to start...',
                'startedAt' => now()->toIso8601String(),
                'lockOwner' => $lock->owner(),
            ], now()->addHours(2));

            $assistant->dispatchDiscovery($jobId, $lock->owner());
        } catch (Throwable $e) {
            $lock->release();
            Cache::forget($assistant->getJobStatusCacheKey($jobId));

            throw $e;
        }

        return $jobId;
    }

    public function alreadyRunningMessage(AssistantContract $assistant): string
    {
        return $assistant->getManifest()->statusLabels['already_running'] ?? 'A discovery job is already running.';
    }
}

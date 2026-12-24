<?php

declare(strict_types=1);

namespace App\Services;

use App\Jobs\UpdatePidJob;
use App\Jobs\UpdateThesaurusJob;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

/**
 * Queues the update of a thesaurus or a PID directory.
 */
final class VocabularyUpdateDispatchService
{
    /** @return string The job ID */
    public function updateThesaurus(string $type): string
    {
        $jobId = Str::uuid()->toString();
        $this->storeInitialStatus(UpdateThesaurusJob::getCacheKey($jobId), ['thesaurusType' => $type]);
        UpdateThesaurusJob::dispatch($type, $jobId);

        return $jobId;
    }

    /** @return string The job ID */
    public function updatePidDirectory(string $type): string
    {
        $jobId = Str::uuid()->toString();
        $this->storeInitialStatus(UpdatePidJob::getCacheKey($jobId), ['pidType' => $type]);
        UpdatePidJob::dispatch($type, $jobId);

        return $jobId;
    }

    /**
     * The page asks for the status before a worker has started the job.
     *
     * @param  array<string, string>  $subject
     */
    private function storeInitialStatus(string $cacheKey, array $subject): void
    {
        Cache::put($cacheKey, [
            'status' => 'running',
            ...$subject,
            'progress' => 'Queued, waiting for worker...',
            'startedAt' => now()->toIso8601String(),
        ], now()->addHours(1));
    }
}

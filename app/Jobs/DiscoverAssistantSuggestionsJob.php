<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Contracts\DescribesBackgroundJob;
use App\Contracts\HandlesCancellation;
use App\Contracts\ReportsDiscoveryDetails;
use App\Enums\CacheKey;
use App\Exceptions\BackgroundJobCancelledException;
use App\Services\Assistance\AssistantRegistrar;
use App\Services\Assistance\GenericTableAssistant;
use App\Support\BackgroundJobs\BackgroundJobContext;
use App\Support\BackgroundJobs\JobStatusCache;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Generic background job for discovering suggestions via student-created assistant modules.
 *
 * This job is dispatched by GenericTableAssistant::dispatchDiscovery() and
 * delegates the actual discovery work to the module's discover() method.
 *
 * Existing assistants (ORCID, ROR, Relations) use their own dedicated job classes.
 * Only new assistant modules that extend GenericTableAssistant use this job.
 */
class DiscoverAssistantSuggestionsJob implements DescribesBackgroundJob, HandlesCancellation, ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    /**
     * The maximum number of seconds the job can run.
     */
    public int $timeout = 3600;

    /**
     * The number of times the job may be attempted.
     */
    public int $tries = 1;

    /**
     * Create a new job instance.
     *
     * @param  string  $assistantId  The assistant module ID (e.g. "spdx-license")
     * @param  string  $jobId  Unique identifier for progress tracking (UUID format)
     * @param  string|null  $lockOwner  Cache lock owner token for releasing the lock on completion
     * @param  string|null  $lockKey  Cache lock key persisted at dispatch time
     *
     * @throws \InvalidArgumentException If jobId is not a valid UUID
     */
    public function __construct(
        private readonly string $assistantId,
        private readonly string $jobId,
        private readonly ?string $lockOwner = null,
        private readonly ?string $lockKey = null,
    ) {
        if (! Str::isUuid($jobId)) {
            throw new \InvalidArgumentException('Job ID must be a valid UUID');
        }
        $this->timeout = max(1, (int) config('queue.connections.assistance.job_timeout', 3600));
        $this->onConnection('assistance')->onQueue((string) config('queue.connections.assistance.queue', 'assistance'));
    }

    /**
     * Get the cache key for tracking job progress.
     *
     * Resolves the assistant from the registrar to use the manifest's cache key prefix,
     * matching the key the controller polls via AssistantContract::getJobStatusCacheKey().
     */
    public function getCacheKey(): string
    {
        $assistant = app(AssistantRegistrar::class)->get($this->assistantId);

        if ($assistant !== null) {
            return $assistant->getJobStatusCacheKey($this->jobId);
        }

        // Fallback for edge cases (assistant removed between dispatch and execution)
        return "{$this->assistantId}:{$this->jobId}";
    }

    /** @return array<string, string> */
    public function backgroundJobContext(): array
    {
        return ['assistant_id' => $this->assistantId];
    }

    /**
     * Execute the job.
     */
    public function handle(AssistantRegistrar $registrar): void
    {
        $cacheKey = $this->getCacheKey();
        $startedAt = now()->toIso8601String();

        Cache::put($cacheKey, [
            'status' => 'running',
            'progress' => 'Starting discovery...',
            'startedAt' => $startedAt,
        ], now()->addHours(2));

        $assistant = $registrar->get($this->assistantId);

        if (! $assistant instanceof GenericTableAssistant) {
            Cache::put($cacheKey, [
                'status' => 'failed',
                'progress' => 'Assistant module not found or not a generic assistant.',
                'error' => "Assistant '{$this->assistantId}' is not registered or is not a GenericTableAssistant.",
                'startedAt' => $startedAt,
                'completedAt' => now()->toIso8601String(),
            ], now()->addHours(2));
            app(BackgroundJobContext::class)->reportFailure('Assistant module not found or not a generic assistant.');

            $this->releaseLock();

            return;
        }

        try {
            $newCount = $assistant->runDiscovery(function (string $progressMessage) use ($cacheKey, $startedAt) {
                Cache::put($cacheKey, [
                    'status' => 'running',
                    'progress' => $progressMessage,
                    'startedAt' => $startedAt,
                ], now()->addHours(2));
                app(BackgroundJobContext::class)->reportProgress(null, null, $progressMessage);
                app(BackgroundJobContext::class)->checkpoint();
            });

            Cache::put($cacheKey, [
                'status' => 'completed',
                'progress' => 'Discovery completed.',
                'newSuggestionsFound' => $newCount,
                'details' => $assistant instanceof ReportsDiscoveryDetails
                    ? $assistant->discoveryDetails()
                    : null,
                'startedAt' => $startedAt,
                'completedAt' => now()->toIso8601String(),
            ], now()->addHours(2));

            Log::info('DiscoverAssistantSuggestionsJob completed', [
                'assistantId' => $this->assistantId,
                'jobId' => $this->jobId,
                'newSuggestionsFound' => $newCount,
            ]);

            if ($newCount > 0) {
                CacheKey::ASSISTANCE_TOTAL_PENDING_COUNT->forget();
                CacheKey::ASSISTANCE_COMMUNITY_OPTIONS->forget();
            }
        } catch (BackgroundJobCancelledException) {
            $this->cancelled();
        } catch (\Exception $e) {
            Log::error('DiscoverAssistantSuggestionsJob failed', [
                'assistantId' => $this->assistantId,
                'jobId' => $this->jobId,
                'error' => $e->getMessage(),
            ]);

            throw $e;
        } finally {
            $this->releaseLock();
        }
    }

    public function cancelled(): void
    {
        JobStatusCache::markDiscoveryCancelled($this->getCacheKey());
        $this->releaseLock();
    }

    /**
     * Handle a job failure.
     */
    public function failed(?\Throwable $exception): void
    {
        $cacheKey = $this->getCacheKey();
        $existing = Cache::get($cacheKey, []);

        Cache::put($cacheKey, [
            ...(is_array($existing) ? $existing : []),
            'status' => 'failed',
            'progress' => 'Discovery failed.',
            'error' => $exception?->getMessage() ?? 'Unknown error',
            'completedAt' => now()->toIso8601String(),
        ], now()->addHours(2));

        $this->releaseLock();

        Log::error('DiscoverAssistantSuggestionsJob failed callback', [
            'assistantId' => $this->assistantId,
            'jobId' => $this->jobId,
            'error' => $exception?->getMessage(),
        ]);
    }

    /**
     * Release the cache lock if this job owns it.
     */
    private function releaseLock(): void
    {
        if ($this->lockOwner !== null && $this->lockKey !== null) {
            Cache::restoreLock($this->lockKey, $this->lockOwner)->release();
        }
    }
}

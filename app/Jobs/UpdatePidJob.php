<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Contracts\DescribesBackgroundJob;
use App\Contracts\HandlesCancellation;
use App\Models\PidSetting;
use App\Services\ElmoCacheRefreshDispatcherService;
use App\Services\Pid4instUpdateDiagnosticsService;
use App\Services\Pidinst\PidinstSnapshotStore;
use App\Support\BackgroundJobs\BackgroundJobContext;
use App\Support\BackgroundJobs\JobStatusCache;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Background job for updating configured PID registry data.
 *
 * Wraps the PID-specific artisan command and provides
 * progress tracking via cache for the frontend to poll.
 */
class UpdatePidJob implements DescribesBackgroundJob, HandlesCancellation, ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    /**
     * The maximum number of seconds the job can run.
     *
     * ROR updates require downloading a large data dump (~500MB)
     * and may take longer than PID4INST updates.
     */
    public int $timeout = 1200; // 20 minutes

    /**
     * The number of times the job may be attempted.
     */
    public int $tries = 1;

    /**
     * Create a new job instance.
     *
     * @param  string  $pidType  The PID type (pid4inst, ror, raid)
     * @param  string  $jobId  Unique identifier for progress tracking (UUID format)
     *
     * @throws \InvalidArgumentException If pidType is invalid or jobId is not a valid UUID
     */
    public function __construct(
        private readonly string $pidType,
        private readonly string $jobId
    ) {
        if (! in_array($pidType, PidSetting::getValidTypes(), true)) {
            throw new \InvalidArgumentException(
                "Invalid PID type: {$pidType}. Valid types: ".implode(', ', PidSetting::getValidTypes())
            );
        }

        if (! Str::isUuid($jobId)) {
            throw new \InvalidArgumentException(
                "Invalid jobId format. Expected UUID, got: {$jobId}"
            );
        }
    }

    /**
     * Get the cache key for this job's status.
     */
    public static function getCacheKey(string $jobId): string
    {
        return "pid_update:{$jobId}";
    }

    /** @return array<string, string> */
    public function backgroundJobContext(): array
    {
        return ['pid_type' => $this->pidType];
    }

    public function cancelled(): void
    {
        JobStatusCache::markCancelled(self::getCacheKey($this->jobId));
    }

    /**
     * Execute the job.
     */
    public function handle(): void
    {
        $cacheKey = self::getCacheKey($this->jobId);

        Log::info('Starting PID update job', [
            'job_id' => $this->jobId,
            'pid_type' => $this->pidType,
        ]);

        $progressMessage = match ($this->pidType) {
            PidSetting::TYPE_PID4INST => 'Fetching instruments from B2INST and DataCite...',
            PidSetting::TYPE_ROR => 'Fetching organizations from ROR data dump...',
            PidSetting::TYPE_RAID => 'Fetching RAiD projects from DataCite...',
            default => 'Fetching data...',
        };

        Cache::put($cacheKey, [
            'status' => 'running',
            'pidType' => $this->pidType,
            'progress' => $progressMessage,
            'startedAt' => now()->toIso8601String(),
        ], now()->addHours(1));
        app(BackgroundJobContext::class)->reportProgress(null, null, $progressMessage);

        try {
            $setting = PidSetting::where('type', $this->pidType)->firstOrFail();
            $command = $setting->getArtisanCommand();

            Log::info('Executing artisan command', [
                'job_id' => $this->jobId,
                'command' => $command,
            ]);

            $exitCode = Artisan::call($command);

            if ($exitCode === 0) {
                $result = [];
                if ($this->pidType === PidSetting::TYPE_PID4INST) {
                    $snapshot = app(PidinstSnapshotStore::class)->read();
                    $result = [
                        'exists' => $snapshot !== null,
                        'itemCount' => $snapshot['total'] ?? 0,
                        'lastUpdated' => $snapshot['lastUpdated'] ?? null,
                        ...Pid4instUpdateDiagnosticsService::fromSnapshot($snapshot ?? []),
                    ];
                } else {
                    app(ElmoCacheRefreshDispatcherService::class)->dispatchForDataUpdate($setting->refresh());
                }

                Log::info('PID update completed successfully', [
                    'job_id' => $this->jobId,
                    'pid_type' => $this->pidType,
                ]);

                Cache::put($cacheKey, [
                    'status' => 'completed',
                    'pidType' => $this->pidType,
                    'progress' => ($result['refreshPending'] ?? false)
                        ? 'Snapshot published; cache refresh pending. Retry with get-pid4inst-instruments --refresh-caches.'
                        : 'Update completed successfully',
                    'completedAt' => now()->toIso8601String(),
                    ...$result,
                ], now()->addHours(1));
            } else {
                $output = Artisan::output();

                Log::error('PID update command failed', [
                    'job_id' => $this->jobId,
                    'pid_type' => $this->pidType,
                    'exit_code' => $exitCode,
                    'output' => $output,
                ]);

                Cache::put($cacheKey, [
                    'status' => 'failed',
                    'pidType' => $this->pidType,
                    'progress' => 'Update failed',
                    'error' => "Command exited with code {$exitCode}".($this->pidType === PidSetting::TYPE_PID4INST ? ': '.trim($output) : ''),
                    'failedAt' => now()->toIso8601String(),
                ], now()->addHours(1));
                app(BackgroundJobContext::class)->reportFailure("Command exited with code {$exitCode}");
            }
        } catch (\Exception $e) {
            Log::error('PID update job failed with exception', [
                'job_id' => $this->jobId,
                'pid_type' => $this->pidType,
                'error' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);

            Cache::put($cacheKey, [
                'status' => 'failed',
                'pidType' => $this->pidType,
                'progress' => 'Update failed',
                'error' => $e->getMessage(),
                'failedAt' => now()->toIso8601String(),
            ], now()->addHours(1));

            throw $e;
        }
    }

    /**
     * Handle a job failure.
     */
    public function failed(?\Throwable $exception): void
    {
        $cacheKey = self::getCacheKey($this->jobId);

        Log::error('PID update job failed', [
            'job_id' => $this->jobId,
            'pid_type' => $this->pidType,
            'error' => $exception?->getMessage(),
        ]);

        Cache::put($cacheKey, [
            'status' => 'failed',
            'pidType' => $this->pidType,
            'progress' => 'Update failed',
            'error' => $exception?->getMessage() ?? 'Unknown error',
            'failedAt' => now()->toIso8601String(),
        ], now()->addHours(1));
    }
}

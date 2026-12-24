<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Contracts\DescribesBackgroundJob;
use App\Contracts\HandlesCancellation;
use App\Models\ThesaurusSetting;
use App\Services\ElmoCacheRefreshDispatcherService;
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
 * Background job for updating a thesaurus from its remote API.
 *
 * This job wraps the existing artisan commands (get-gcmd-science-keywords,
 * get-gcmd-platforms, get-gcmd-instruments, get-chronostrat-timescale) and
 * provides progress tracking via cache for the frontend to poll.
 */
class UpdateThesaurusJob implements DescribesBackgroundJob, HandlesCancellation, ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    /**
     * The maximum number of seconds the job can run.
     *
     * Thesaurus updates typically take 30-90 seconds depending on the
     * vocabulary size and network conditions. GEMET updates may take
     * longer due to the large number of API requests (32+ groups).
     */
    public int $timeout = 600; // 10 minutes

    /**
     * The number of times the job may be attempted.
     */
    public int $tries = 1;

    /**
     * Create a new job instance.
     *
     * @param  string  $thesaurusType  The thesaurus type (science_keywords, platforms, instruments)
     * @param  string  $jobId  Unique identifier for progress tracking (UUID format)
     *
     * @throws \InvalidArgumentException If thesaurusType is invalid or jobId is not a valid UUID
     */
    public function __construct(
        private string $thesaurusType,
        private string $jobId
    ) {
        // Validate thesaurus type
        if (! in_array($thesaurusType, ThesaurusSetting::getValidTypes(), true)) {
            throw new \InvalidArgumentException(
                "Invalid thesaurus type: {$thesaurusType}. Valid types: ".implode(', ', ThesaurusSetting::getValidTypes())
            );
        }

        // Validate UUID format
        if (! Str::isUuid($jobId)) {
            throw new \InvalidArgumentException(
                "Invalid jobId format. Expected UUID, got: {$jobId}"
            );
        }

        // Normalize to lowercase for consistency
        $this->jobId = strtolower($jobId);
    }

    /**
     * Get the cache key for this job's status.
     */
    public static function getCacheKey(string $jobId): string
    {
        return "thesaurus_update:{$jobId}";
    }

    /** @return array<string, string> */
    public function backgroundJobContext(): array
    {
        return ['thesaurus_type' => $this->thesaurusType];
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

        Log::info('Starting thesaurus update job', [
            'job_id' => $this->jobId,
            'thesaurus_type' => $this->thesaurusType,
        ]);

        // Update status to running
        Cache::put($cacheKey, [
            'status' => 'running',
            'thesaurusType' => $this->thesaurusType,
            'progress' => $this->getProgressMessage(),
            'startedAt' => now()->toIso8601String(),
        ], now()->addHours(1));
        app(BackgroundJobContext::class)->reportProgress(null, null, $this->getProgressMessage());

        try {
            $command = $this->getArtisanCommand();

            Log::info('Executing artisan command', [
                'job_id' => $this->jobId,
                'command' => $command,
            ]);

            $exitCode = Artisan::call($command);

            if ($exitCode === 0) {
                $setting = ThesaurusSetting::where('type', $this->thesaurusType)->first();
                if ($setting !== null) {
                    app(ElmoCacheRefreshDispatcherService::class)->dispatchForDataUpdate($setting);
                }

                Log::info('Thesaurus update completed successfully', [
                    'job_id' => $this->jobId,
                    'thesaurus_type' => $this->thesaurusType,
                ]);

                Cache::put($cacheKey, [
                    'status' => 'completed',
                    'thesaurusType' => $this->thesaurusType,
                    'progress' => 'Update completed successfully',
                    'completedAt' => now()->toIso8601String(),
                ], now()->addHours(1));
            } else {
                $output = Artisan::output();

                Log::error('Thesaurus update command failed', [
                    'job_id' => $this->jobId,
                    'thesaurus_type' => $this->thesaurusType,
                    'exit_code' => $exitCode,
                    'output' => $output,
                ]);

                Cache::put($cacheKey, [
                    'status' => 'failed',
                    'thesaurusType' => $this->thesaurusType,
                    'progress' => 'Update failed',
                    'error' => "Command exited with code {$exitCode}",
                    'failedAt' => now()->toIso8601String(),
                ], now()->addHours(1));
                app(BackgroundJobContext::class)->reportFailure("Command exited with code {$exitCode}");
            }
        } catch (\Exception $e) {
            Log::error('Thesaurus update job failed with exception', [
                'job_id' => $this->jobId,
                'thesaurus_type' => $this->thesaurusType,
                'error' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);

            Cache::put($cacheKey, [
                'status' => 'failed',
                'thesaurusType' => $this->thesaurusType,
                'progress' => 'Update failed',
                'error' => $e->getMessage(),
                'failedAt' => now()->toIso8601String(),
            ], now()->addHours(1));

            throw $e;
        }
    }

    /**
     * Get the progress message for the current thesaurus type.
     */
    private function getProgressMessage(): string
    {
        return match ($this->thesaurusType) {
            ThesaurusSetting::TYPE_MSL_KEYWORDS => 'Fetching EPOS MSL keywords from GitHub...',
            ThesaurusSetting::TYPE_CHRONOSTRAT, ThesaurusSetting::TYPE_ANALYTICAL_METHODS => 'Fetching data from ARDC Linked Data API...',
            ThesaurusSetting::TYPE_GEMET => 'Fetching data from GEMET REST API...',
            ThesaurusSetting::TYPE_EUROSCIVOC => 'Fetching data from EU Publications Office SPARQL endpoint...',
            ThesaurusSetting::TYPE_MSL_LABORATORIES => 'Discovering the latest MSL Laboratories release on GitHub...',
            ThesaurusSetting::TYPE_SIMPLE_LITHOLOGY => 'Fetching CGI Simple Lithology from the official CGI vocabulary API...',
            default => 'Fetching data from NASA KMS API...',
        };
    }

    /**
     * Get the artisan command for this thesaurus type.
     *
     * Delegates to {@see ThesaurusSetting::getArtisanCommand()} to maintain
     * a single source of truth for the type→command mapping.
     */
    private function getArtisanCommand(): string
    {
        return (new ThesaurusSetting(['type' => $this->thesaurusType]))->getArtisanCommand();
    }

    /**
     * Handle a job failure.
     */
    public function failed(?\Throwable $exception): void
    {
        $cacheKey = self::getCacheKey($this->jobId);

        Log::error('Thesaurus update job failed', [
            'job_id' => $this->jobId,
            'thesaurus_type' => $this->thesaurusType,
            'error' => $exception?->getMessage(),
        ]);

        Cache::put($cacheKey, [
            'status' => 'failed',
            'thesaurusType' => $this->thesaurusType,
            'progress' => 'Update failed',
            'error' => $exception?->getMessage() ?? 'Unknown error',
            'failedAt' => now()->toIso8601String(),
        ], now()->addHours(1));
    }
}

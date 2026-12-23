<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Models\BackgroundJobRecord;
use Illuminate\Support\Str;

/**
 * Lets the queue job that is currently running add details to its history entry.
 * All methods do nothing outside a recorded queue job.
 */
final class BackgroundJobContext
{
    private ?string $jobUuid = null;

    private ?string $failure = null;

    private ?float $progressStoredAt = null;

    public function __construct(
        private readonly BackgroundJobGuard $guard,
        private readonly BackgroundJobErrorSanitizer $errors,
    ) {}

    public function begin(string $jobUuid): void
    {
        $this->end();
        $this->jobUuid = $jobUuid;
    }

    public function end(): void
    {
        $this->jobUuid = null;
        $this->failure = null;
        $this->progressStoredAt = null;
    }

    /** Mark the job as failed although it returns without an exception. */
    public function reportFailure(string $message): void
    {
        if ($this->jobUuid !== null) {
            $this->failure = $this->errors->message($message) ?? 'The job reported a failure.';
        }
    }

    public function failure(): ?string
    {
        return $this->failure;
    }

    public function reportProgress(?int $processed, ?int $total, ?string $message = null): void
    {
        $jobUuid = $this->jobUuid;
        if ($jobUuid === null || ! $this->progressIsDue($processed, $total)) {
            return;
        }

        $this->guard->run(static function () use ($jobUuid, $processed, $total, $message): void {
            BackgroundJobRecord::query()->where('job_uuid', $jobUuid)->update([
                'processed' => $processed,
                'total' => $total,
                'progress_message' => $message === null ? null : Str::limit($message, 250, '…'),
                'last_seen_at' => now(),
            ]);
        });
    }

    private function progressIsDue(?int $processed, ?int $total): bool
    {
        $now = microtime(true);
        $isLast = $processed !== null && $total !== null && $processed >= $total;
        if (! $isLast && $this->progressStoredAt !== null
            && $now - $this->progressStoredAt < (int) config('background_jobs.progress_interval_seconds', 2)) {
            return false;
        }
        $this->progressStoredAt = $now;

        return true;
    }
}

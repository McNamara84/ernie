<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Enums\BackgroundJobStatus;
use App\Exceptions\BackgroundJobCancelledException;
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

    private ?float $cancellationCheckedAt = null;

    private bool $cancelled = false;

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
        $this->cancellationCheckedAt = null;
        $this->cancelled = false;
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

    /**
     * Stop here if an administrator has cancelled the job. Call this only where
     * the results stored so far are complete.
     *
     * @throws BackgroundJobCancelledException
     */
    public function checkpoint(): void
    {
        $jobUuid = $this->jobUuid;
        if ($jobUuid === null) {
            return;
        }

        if (! $this->cancelled && $this->intervalHasPassed($this->cancellationCheckedAt)) {
            $this->cancellationCheckedAt = microtime(true);
            $this->guard->run(function () use ($jobUuid): void {
                $this->cancelled = BackgroundJobRecord::query()->where('job_uuid', $jobUuid)
                    ->where('status', BackgroundJobStatus::CANCEL_REQUESTED)->exists();
            });
        }

        if ($this->cancelled) {
            throw new BackgroundJobCancelledException;
        }
    }

    public function wasCancelled(): bool
    {
        return $this->cancelled;
    }

    private function progressIsDue(?int $processed, ?int $total): bool
    {
        $isLast = $processed !== null && $total !== null && $processed >= $total;
        if (! $isLast && ! $this->intervalHasPassed($this->progressStoredAt)) {
            return false;
        }
        $this->progressStoredAt = microtime(true);

        return true;
    }

    /** Many jobs report progress for every record, which would mean as many queries. */
    private function intervalHasPassed(?float $since): bool
    {
        return $since === null || microtime(true) - $since >= (int) config('background_jobs.progress_interval_seconds', 2);
    }
}

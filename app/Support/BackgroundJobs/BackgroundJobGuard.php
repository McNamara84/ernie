<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use Closure;
use Illuminate\Database\DeadlockException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Keeps the history from ever breaking the job or request it observes.
 */
final class BackgroundJobGuard
{
    private const int WARNING_INTERVAL_SECONDS = 60;

    private ?int $lastWarningAt = null;

    /** @param Closure(): void $record */
    public function run(Closure $record): void
    {
        if (! config('background_jobs.enabled')) {
            return;
        }

        try {
            $record();
        } catch (Throwable $exception) {
            // A deadlock has already rolled back the surrounding transaction.
            // Hiding it would let the caller commit only the rest of its work.
            if ($this->isDeadlock($exception) && DB::transactionLevel() > 0) {
                throw $exception;
            }

            $this->warn($exception);
        }
    }

    private function isDeadlock(Throwable $exception): bool
    {
        return $exception instanceof DeadlockException || (string) $exception->getCode() === '40001';
    }

    private function warn(Throwable $exception): void
    {
        $now = now()->getTimestamp();
        if ($this->lastWarningAt !== null && $now - $this->lastWarningAt < self::WARNING_INTERVAL_SECONDS) {
            return;
        }
        $this->lastWarningAt = $now;

        // The message may contain bound values, so only its type is logged.
        Log::warning('A background job could not be recorded.', [
            'exception' => $exception::class,
            'code' => $exception->getCode(),
        ]);
    }
}

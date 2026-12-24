<?php

declare(strict_types=1);

namespace App\Services\BackgroundJobs;

use App\Enums\BackgroundJobCancelMode;
use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobRetryMode;
use App\Enums\BackgroundJobStatus;
use App\Models\BackgroundJobRecord;
use App\Support\BackgroundJobs\BackgroundJobActions;
use App\Support\BackgroundJobs\BackgroundJobRegistry;
use App\Support\BackgroundJobs\BackgroundRunSnapshot;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Decides which entries can be cancelled or retried now. The Logs page shows
 * this decision, and the control service enforces it.
 */
final readonly class BackgroundJobActionService
{
    public function __construct(private BackgroundJobRegistry $registry) {}

    /**
     * Uses a fixed number of queries for any number of entries.
     *
     * @param  Collection<int, BackgroundJobRecord>  $records
     * @param  array<int, BackgroundRunSnapshot>  $runs  Current state of the runs by entry ID
     * @return array<int, BackgroundJobActions> Actions by entry ID
     */
    public function forRecords(Collection $records, array $runs): array
    {
        $failed = $records->filter(fn (BackgroundJobRecord $record): bool => $record->status === BackgroundJobStatus::FAILED);
        $storedJobs = $this->storedJobs($failed);
        $newerJobs = $this->newerJobs($failed);

        $actions = [];
        foreach ($records as $record) {
            $run = $runs[$record->id] ?? null;
            $actions[$record->id] = match (true) {
                ! config('background_jobs.enabled') => $record->status->isActive() || $record->status === BackgroundJobStatus::FAILED
                    ? new BackgroundJobActions(hint: 'Jobs cannot be cancelled or retried while recording is switched off.')
                    : new BackgroundJobActions,
                $record->status->isActive() => $this->whileActive($record, $run),
                $record->kind === BackgroundJobKind::RUN => $this->afterRun($record, $run),
                $record->status === BackgroundJobStatus::FAILED => $this->afterFailure(
                    $record,
                    isset($storedJobs[$record->job_uuid ?? '']),
                    $newerJobs->contains(static fn (BackgroundJobRecord $newer): bool => $newer->id > $record->id
                        && $newer->type === $record->type && $newer->context == $record->context),
                ),
                default => new BackgroundJobActions,
            };
        }

        return $actions;
    }

    private function whileActive(BackgroundJobRecord $record, ?BackgroundRunSnapshot $run): BackgroundJobActions
    {
        $controls = $this->registry->controls($record->type);

        return match (true) {
            $record->status === BackgroundJobStatus::CANCEL_REQUESTED => new BackgroundJobActions,
            $record->kind === BackgroundJobKind::TASK => new BackgroundJobActions(hint: 'Scheduled tasks cannot be cancelled here.'),
            // The run was deleted. The entry is corrected within minutes.
            $record->kind === BackgroundJobKind::RUN && $run === null => new BackgroundJobActions,
            $controls->cancel === BackgroundJobCancelMode::NEVER => new BackgroundJobActions(hint: $controls->note),
            $record->kind !== BackgroundJobKind::RUN && $record->status === BackgroundJobStatus::QUEUED => new BackgroundJobActions(
                cancelEffect: 'The job is removed from the queue and does not start.',
            ),
            $controls->cancel === BackgroundJobCancelMode::BEFORE_START => new BackgroundJobActions(
                hint: 'This job can only be cancelled before it starts.',
            ),
            default => new BackgroundJobActions(cancelEffect: $controls->cancelEffect),
        };
    }

    private function afterRun(BackgroundJobRecord $record, ?BackgroundRunSnapshot $run): BackgroundJobActions
    {
        $controls = $this->registry->controls($record->type);
        if ($controls->retry === BackgroundJobRetryMode::RUN_ITEMS && $run !== null && $run->retryableItems > 0) {
            return new BackgroundJobActions(retryEffect: $controls->retryEffect);
        }

        return new BackgroundJobActions(hint: $record->status === BackgroundJobStatus::FAILED ? $controls->note : null);
    }

    private function afterFailure(BackgroundJobRecord $record, bool $isStored, bool $hasNewerJob): BackgroundJobActions
    {
        $controls = $this->registry->controls($record->type);

        return match (true) {
            $record->kind === BackgroundJobKind::TASK => new BackgroundJobActions(
                hint: 'Scheduled tasks cannot be retried here. This task runs again at its next scheduled time.',
            ),
            $controls->retry === BackgroundJobRetryMode::NEVER => new BackgroundJobActions(hint: $controls->note),
            $controls->retry === BackgroundJobRetryMode::STORED_JOB && ! $isStored => new BackgroundJobActions(
                hint: 'The data needed to retry this job no longer exists.',
            ),
            // Otherwise a second click would start the job again.
            $controls->retry === BackgroundJobRetryMode::NEW_JOB && $hasNewerJob => new BackgroundJobActions(
                hint: 'A newer job like this one has already been started.',
            ),
            default => new BackgroundJobActions(retryEffect: $controls->retryEffect),
        };
    }

    /**
     * @param  Collection<int, BackgroundJobRecord>  $failed
     * @return array<string, int> UUIDs, as keys, of the jobs that Laravel can repeat.
     */
    private function storedJobs(Collection $failed): array
    {
        $uuids = $failed->filter(fn (BackgroundJobRecord $record): bool => $this->registry->controls($record->type)->retry === BackgroundJobRetryMode::STORED_JOB)
            ->pluck('job_uuid')->filter();

        return $uuids->isEmpty() ? [] : DB::connection(config('queue.failed.database'))
            ->table((string) config('queue.failed.table', 'failed_jobs'))
            ->whereIn('uuid', $uuids)
            ->pluck('uuid')
            ->flip()
            ->all();
    }

    /**
     * @param  Collection<int, BackgroundJobRecord>  $failed
     * @return Collection<int, BackgroundJobRecord>
     */
    private function newerJobs(Collection $failed): Collection
    {
        $restartable = $failed->filter(fn (BackgroundJobRecord $record): bool => $this->registry->controls($record->type)->retry === BackgroundJobRetryMode::NEW_JOB);

        return $restartable->isEmpty() ? new Collection : BackgroundJobRecord::query()
            ->whereIn('type', $restartable->pluck('type')->unique())
            ->where('id', '>', $restartable->min('id'))
            ->get(['id', 'type', 'context'])
            ->toBase();
    }
}

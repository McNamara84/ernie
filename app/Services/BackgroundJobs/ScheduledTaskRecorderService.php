<?php

declare(strict_types=1);

namespace App\Services\BackgroundJobs;

use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Models\BackgroundJobRecord;
use App\Support\BackgroundJobs\BackgroundJobErrorSanitizer;
use App\Support\BackgroundJobs\BackgroundJobGuard;
use App\Support\BackgroundJobs\BackgroundJobRegistry;
use Illuminate\Console\Events\ScheduledBackgroundTaskFinished;
use Illuminate\Console\Events\ScheduledTaskFailed;
use Illuminate\Console\Events\ScheduledTaskFinished;
use Illuminate\Console\Events\ScheduledTaskStarting;
use Illuminate\Console\Scheduling\Event;
use WeakMap;

/**
 * Mirrors the executions of scheduled tasks into the background job history.
 */
final readonly class ScheduledTaskRecorderService
{
    /** @var WeakMap<Event, int> Entry of each task that this process has started. */
    private WeakMap $entries;

    public function __construct(
        private BackgroundJobRegistry $registry,
        private BackgroundJobGuard $guard,
        private BackgroundJobErrorSanitizer $errors,
    ) {
        $this->entries = new WeakMap;
    }

    public function started(ScheduledTaskStarting $event): void
    {
        $this->guard->run(function () use ($event): void {
            $type = $this->registry->forTask($event->task);
            if ($type === null) {
                return;
            }

            $record = BackgroundJobRecord::query()->create([
                'kind' => $type->kind,
                'type' => $type->key,
                'name' => $this->registry->taskName($event->task),
                'status' => BackgroundJobStatus::RUNNING,
                'queued_at' => now(),
                'started_at' => now(),
                'last_seen_at' => now(),
            ]);
            $this->entries->offsetSet($event->task, $record->id);
        });
    }

    public function finished(ScheduledTaskFinished $event): void
    {
        $task = $event->task;
        $id = $this->takeEntry($task);
        if ($id === null) {
            return;
        }

        $this->guard->run(function () use ($task, $id): void {
            if ($task->skippedBecauseOverlapping) {
                // Another process took the lock after Laravel had already announced the task.
                BackgroundJobRecord::query()->whereKey($id)->delete();
            } elseif (! $task->runInBackground) {
                $this->close($id, $task);
            }
            // A background task has only started here. Its own process reports the result.
        });
    }

    public function backgroundFinished(ScheduledBackgroundTaskFinished $event): void
    {
        $this->guard->run(function () use ($event): void {
            $record = BackgroundJobRecord::query()
                ->where('kind', BackgroundJobKind::TASK)
                ->where('name', $this->registry->taskName($event->task))
                // A task that took longer than expected may already count as interrupted.
                ->whereIn('status', [BackgroundJobStatus::RUNNING, BackgroundJobStatus::INTERRUPTED])
                ->latest('id')
                ->first();
            if ($record !== null) {
                $this->close($record->id, $event->task);
            }
        });
    }

    public function failed(ScheduledTaskFailed $event): void
    {
        $id = $this->takeEntry($event->task);
        // Laravel also raises this event for an exit code that finished() has already recorded.
        if ($id === null) {
            return;
        }

        $this->guard->run(function () use ($event, $id): void {
            BackgroundJobRecord::query()->whereKey($id)->update([
                'status' => BackgroundJobStatus::FAILED,
                'error_class' => $event->exception::class,
                'error_message' => $this->errors->exception($event->exception),
                'finished_at' => now(),
                'last_seen_at' => now(),
            ]);
        });
    }

    private function close(int $id, Event $task): void
    {
        $exitCode = (int) $task->exitCode;
        BackgroundJobRecord::query()->whereKey($id)->update([
            'status' => $exitCode === 0 ? BackgroundJobStatus::COMPLETED : BackgroundJobStatus::FAILED,
            'error_message' => $exitCode === 0 ? null : "The task failed with exit code {$exitCode}.",
            'finished_at' => now(),
            'last_seen_at' => now(),
        ]);

        if ($exitCode === 0 && $this->registry->keepsOnlyLatestSuccess($task)) {
            $this->deleteEarlierSuccesses($id, $task);
        }
    }

    private function deleteEarlierSuccesses(int $id, Event $task): void
    {
        // Reading the IDs first keeps the deletion from locking entries of other jobs.
        $earlier = BackgroundJobRecord::query()
            ->where('kind', BackgroundJobKind::TASK)
            ->where('name', $this->registry->taskName($task))
            ->where('status', BackgroundJobStatus::COMPLETED)
            ->where('id', '<', $id)
            ->pluck('id');
        BackgroundJobRecord::query()->whereKey($earlier)->delete();
    }

    private function takeEntry(Event $task): ?int
    {
        $id = $this->entries[$task] ?? null;
        $this->entries->offsetUnset($task);

        return $id;
    }
}

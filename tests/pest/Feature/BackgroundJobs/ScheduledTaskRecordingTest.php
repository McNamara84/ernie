<?php

declare(strict_types=1);

use App\Console\Kernel;
use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Models\BackgroundJobRecord;
use App\Services\BackgroundJobs\ScheduledTaskRecorderService;
use App\Support\BackgroundJobs\BackgroundJobRegistry;
use Illuminate\Console\Events\ScheduledBackgroundTaskFinished;
use Illuminate\Console\Events\ScheduledTaskFinished;
use Illuminate\Console\Events\ScheduledTaskStarting;
use Illuminate\Console\Scheduling\CallbackEvent;
use Illuminate\Console\Scheduling\Event as Task;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Schema;

/** Runs the scheduler at a full hour with only the given tasks. */
function runSchedule(Closure $define): Schedule
{
    test()->travelTo(now()->startOfDay()->addHours(3));
    $schedule = new Schedule;
    $define($schedule);
    app()->instance(Schedule::class, $schedule);
    test()->artisan('schedule:run')->assertSuccessful();

    return $schedule;
}

/** The complete schedule, which is defined in two files. */
function applicationSchedule(): Schedule
{
    $schedule = app(Schedule::class);
    (new ReflectionMethod(Kernel::class, 'schedule'))->invoke(app(Kernel::class), $schedule);

    return $schedule;
}

function backgroundTask(): Task
{
    return (new Schedule)->command('igsn:sync-plant-list', ['--force'])->runInBackground()->withoutOverlapping(120);
}

it('decides for every scheduled task whether it is recorded', function (): void {
    $registry = app(BackgroundJobRegistry::class);
    $tasks = collect(applicationSchedule()->events())->keyBy(fn (Task $task): string => $registry->taskName($task));
    [$recorded, $ignored] = $tasks->partition(fn (Task $task): bool => $registry->forTask($task) !== null);

    // Add a new task to BackgroundJobRegistry::TASKS, unless it runs more than once an hour.
    expect($recorded->keys()->sort()->values()->all())->toBe([
        'background-jobs:prune',
        'cleanup-feedback-screenshots',
        'counter:aggregate',
        'counter:update-lists',
        'database-dumps:cleanup',
        'igsn:sync-plant-list',
        'oaipmh:purge-tokens',
        'prune-igsn-csv-import-files',
        'public-traffic:prune',
        'related-identifiers:hydrate-citation-labels',
        'rights:update-usage-count',
        'spdx:sync-licenses',
        'system-metrics:prune',
        'touch-vocabulary-caches',
    ])->and($recorded->map(fn (Task $task) => $registry->forTask($task)->key))->not->toContain('other')
        ->and($ignored->keys()->sort()->values()->all())->toBe([
            'background-jobs:reconcile',
            'counter:prune',
            'curation-notifications',
            'discover-relations',
            'embargo:notify-due',
            'public-traffic:observe-availability',
            'recover-assessment-runs',
            'recover-igsn-csv-imports',
            'recover-published-resource-assessments',
            'recover-resource-tombstones',
            'system-metrics:collect',
        ]);
});

it('shows an unregistered task only if it runs at most once an hour', function (string $expression, bool $recorded): void {
    $type = app(BackgroundJobRegistry::class)->forTask((new Schedule)->command('reports:send-summary --to=curator@example.org')->cron($expression));

    expect($type !== null)->toBe($recorded);
    if ($recorded) {
        expect($type)->key->toBe('other')->label->toBe('Reports Send Summary')->kind->toBe(BackgroundJobKind::TASK);
    }
})->with([
    'monthly' => ['0 0 1 * *', true],
    'hourly' => ['17 * * * *', true],
    'every 30 minutes' => ['*/30 * * * *', false],
    'twice an hour' => ['0,30 * * * *', false],
    'every minute' => ['* * * * *', false],
]);

it('records a task from its start to its end', function (): void {
    $during = null;
    runSchedule(function (Schedule $schedule) use (&$during): void {
        $schedule->call(function () use (&$during): void {
            $during = BackgroundJobRecord::query()->sole();
            test()->travel(4)->seconds();
        })->name('cleanup-feedback-screenshots')->hourly()->withoutOverlapping();
    });

    $record = BackgroundJobRecord::query()->sole();
    expect($during->status)->toBe(BackgroundJobStatus::RUNNING)
        ->and($record->kind)->toBe(BackgroundJobKind::TASK)
        ->and($record->type)->toBe('feedback_screenshot_cleanup')
        ->and($record->status)->toBe(BackgroundJobStatus::COMPLETED)
        ->and($record->error_message)->toBeNull()
        ->and((int) $record->started_at->diffInSeconds($record->finished_at))->toBe(4);
});

it('records why a task failed', function (Closure $define, ?string $class, string $message): void {
    runSchedule($define);

    expect(BackgroundJobRecord::query()->sole())
        ->status->toBe(BackgroundJobStatus::FAILED)
        ->error_class->toBe($class)
        ->error_message->toBe($message)
        ->finished_at->not->toBeNull();
})->with([
    'exception' => [
        fn (Schedule $schedule) => $schedule->call(fn () => throw new RuntimeException('Mailbox curator@example.org is unavailable'))->name('nightly')->hourly(),
        RuntimeException::class,
        'Mailbox [redacted-email] is unavailable',
    ],
    'closure that returns false' => [
        fn (Schedule $schedule) => $schedule->call(fn (): bool => false)->name('nightly')->hourly(), null, 'The task failed with exit code 1.',
    ],
    'exit code of a command' => [
        fn (Schedule $schedule) => $schedule->exec('exit 3')->hourly(), null, 'The task failed with exit code 3.',
    ],
]);

it('keeps only the latest success of an hourly task', function (string $expression, int $exitCode, array $expected): void {
    $record = fn (string $name, BackgroundJobStatus $status): BackgroundJobRecord => BackgroundJobRecord::query()->create([
        'kind' => BackgroundJobKind::TASK, 'type' => 'test', 'name' => $name, 'status' => $status,
        'queued_at' => now()->subDay(), 'started_at' => now()->subDay(), 'finished_at' => now()->subDay(), 'last_seen_at' => now()->subDay(),
    ]);
    $record('cleanup', BackgroundJobStatus::COMPLETED);
    $record('cleanup', BackgroundJobStatus::FAILED);
    $record('cleanup', BackgroundJobStatus::INTERRUPTED);
    $record('cleanup', BackgroundJobStatus::COMPLETED);
    $record('other-cleanup', BackgroundJobStatus::COMPLETED);

    runSchedule(fn (Schedule $schedule) => $schedule->call(fn (): bool => $exitCode === 0)->name('cleanup')->cron($expression));

    expect(BackgroundJobRecord::query()->orderBy('id')->get()->map(fn (BackgroundJobRecord $entry): string => "{$entry->name} {$entry->status->value}")->all())
        ->toBe($expected);
})->with([
    'hourly, successful' => ['0 * * * *', 0, [
        'cleanup failed', 'cleanup interrupted', 'other-cleanup completed', 'cleanup completed',
    ]],
    'hourly, failed' => ['0 * * * *', 1, [
        'cleanup completed', 'cleanup failed', 'cleanup interrupted', 'cleanup completed', 'other-cleanup completed', 'cleanup failed',
    ]],
    'daily, successful' => ['0 3 * * *', 0, [
        'cleanup completed', 'cleanup failed', 'cleanup interrupted', 'cleanup completed', 'other-cleanup completed', 'cleanup completed',
    ]],
]);

it('collapses only the history of tasks that run every hour', function (): void {
    $registry = app(BackgroundJobRegistry::class);
    $collapsed = collect(applicationSchedule()->events())
        ->filter(fn (Task $task): bool => $registry->forTask($task) !== null && $registry->keepsOnlyLatestSuccess($task))
        ->map(fn (Task $task): string => $registry->taskName($task));

    expect($collapsed->sort()->values()->all())->toBe(['cleanup-feedback-screenshots', 'database-dumps:cleanup']);
});

it('does not record a frequent task', function (): void {
    $ran = false;
    runSchedule(function (Schedule $schedule) use (&$ran): void {
        $schedule->call(function () use (&$ran): void {
            $ran = true;
        })->name('frequent')->everyMinute();
    });

    expect($ran)->toBeTrue()
        ->and(BackgroundJobRecord::query()->count())->toBe(0);
});

it('does not record a task that did not run', function (Closure $prevent, bool $announced): void {
    $ran = false;
    $schedule = runSchedule(function (Schedule $schedule) use (&$ran, $prevent): void {
        $prevent($schedule->call(function () use (&$ran): void {
            $ran = true;
        })->name('cleanup-feedback-screenshots')->hourly()->withoutOverlapping());
    });

    expect($ran)->toBeFalse()
        ->and($schedule->events()[0]->skippedBecauseOverlapping)->toBe($announced)
        ->and(BackgroundJobRecord::query()->count())->toBe(0);
})->with([
    'condition not met' => [fn (Task $task) => $task->when(false), false],
    'previous execution still running' => [fn (Task $task) => $task->mutex->create($task), false],
    // The last condition runs after Laravel has checked the lock.
    'lock taken by another process at the same time' => [
        fn (Task $task) => $task->skip(fn (): bool => ! $task->mutex->create($task)), true,
    ],
]);

it('records the result of a background task in the process that reports it', function (int $exitCode, BackgroundJobStatus $status): void {
    $task = backgroundTask();
    event(new ScheduledTaskStarting($task));
    // The scheduler continues at once, while the task still runs.
    event(new ScheduledTaskFinished($task, 0.01));
    $record = BackgroundJobRecord::query()->sole();
    expect($record->status)->toBe(BackgroundJobStatus::RUNNING)
        ->and($record->type)->toBe('plant_list_sync')
        ->and($record->name)->toBe('igsn:sync-plant-list');

    app()->forgetInstance(ScheduledTaskRecorderService::class);
    $reported = backgroundTask();
    $reported->exitCode = $exitCode;
    event(new ScheduledBackgroundTaskFinished($reported));

    expect($record->refresh()->status)->toBe($status)
        ->and($record->finished_at)->not->toBeNull();
})->with([
    'success' => [0, BackgroundJobStatus::COMPLETED],
    'failure' => [1, BackgroundJobStatus::FAILED],
]);

it('ignores the result of a background task that was not recorded', function (): void {
    event(new ScheduledBackgroundTaskFinished(backgroundTask()));

    expect(BackgroundJobRecord::query()->count())->toBe(0);
});

it('never prevents a task from running', function (Closure $breakHistory): void {
    $breakHistory();
    $ran = false;
    runSchedule(function (Schedule $schedule) use (&$ran): void {
        $schedule->call(function () use (&$ran): void {
            $ran = true;
        })->name('cleanup-feedback-screenshots')->hourly();
    });

    expect($ran)->toBeTrue();
})->with([
    'recording switched off' => [fn () => config(['background_jobs.enabled' => false])],
    'missing table' => [fn () => Schema::drop('background_job_records')],
]);

it('interrupts a task only when it can no longer be running', function (): void {
    $this->freezeSecond();
    $record = fn (string $name, int $minutes, array $attributes = []): BackgroundJobRecord => BackgroundJobRecord::query()->create([
        'kind' => BackgroundJobKind::TASK, 'type' => 'test', 'name' => $name, 'status' => BackgroundJobStatus::RUNNING,
        'queued_at' => now()->subMinutes($minutes), 'started_at' => now()->subMinutes($minutes), 'last_seen_at' => now()->subMinutes($minutes), ...$attributes,
    ]);
    // Laravel starts igsn:sync-plant-list again after 120 minutes and other tasks after a day.
    $working = $record('igsn:sync-plant-list', 119);
    $expired = $record('igsn:sync-plant-list', 121);
    $unknown = $record('removed-task', 1439);
    $unknownExpired = $record('removed-task', 1441);
    $replaced = $record('database-dumps:cleanup', 90);
    $record('database-dumps:cleanup', 30, ['status' => BackgroundJobStatus::COMPLETED, 'finished_at' => now()->subMinutes(29)]);

    $this->artisan('background-jobs:reconcile')->expectsOutputToContain('Marked 3 background job(s) as interrupted.')->assertSuccessful();

    expect($working->refresh()->status)->toBe(BackgroundJobStatus::RUNNING)
        ->and($expired->refresh()->status)->toBe(BackgroundJobStatus::INTERRUPTED)
        ->and($unknown->refresh()->status)->toBe(BackgroundJobStatus::RUNNING)
        ->and($unknownExpired->refresh()->status)->toBe(BackgroundJobStatus::INTERRUPTED)
        ->and($replaced->refresh()->status)->toBe(BackgroundJobStatus::INTERRUPTED);
});

it('corrects an interrupted task that ends after all', function (): void {
    $task = backgroundTask();
    event(new ScheduledTaskStarting($task));
    $record = BackgroundJobRecord::query()->sole();
    $record->update(['status' => BackgroundJobStatus::INTERRUPTED, 'finished_at' => now()]);

    $task->exitCode = 0;
    event(new ScheduledBackgroundTaskFinished($task));

    expect($record->refresh()->status)->toBe(BackgroundJobStatus::COMPLETED);
});

it('uses a stable name for closures without a description', function (): void {
    $task = (new Schedule)->call(fn () => null);

    expect($task)->toBeInstanceOf(CallbackEvent::class)
        ->and(app(BackgroundJobRegistry::class)->taskName($task))->toBe('Callback');
});

<?php

declare(strict_types=1);

use App\Enums\AssessmentRunStatus;
use App\Enums\BackgroundJobStatus;
use App\Models\AssessmentRun;
use App\Models\BackgroundJobRecord;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** @param array<string, mixed> $attributes */
function backgroundJobEntry(array $attributes = []): BackgroundJobRecord
{
    return BackgroundJobRecord::create([
        'kind' => 'queue', 'type' => 'test', 'name' => 'Test', 'job_uuid' => (string) Str::uuid(),
        'connection_name' => 'database', 'queue' => 'default', 'status' => BackgroundJobStatus::RUNNING,
        'queued_at' => now()->subHour(), 'last_seen_at' => now()->subHour(), ...$attributes,
    ]);
}

function storedQueueJob(string $uuid): int
{
    return DB::table('jobs')->insertGetId([
        'queue' => 'default', 'payload' => json_encode(['uuid' => $uuid, 'displayName' => 'Test']),
        'attempts' => 1, 'available_at' => time(), 'created_at' => time(),
    ]);
}

it('interrupts only jobs that left the queue without a result', function (): void {
    $lost = backgroundJobEntry(['queue_job_id' => 999_999]);
    $recent = backgroundJobEntry(['last_seen_at' => now()->subMinute()]);
    $finished = backgroundJobEntry(['status' => BackgroundJobStatus::COMPLETED, 'finished_at' => now()->subHour()]);
    $otherDriver = backgroundJobEntry(['connection_name' => 'redis']);
    $working = backgroundJobEntry();
    $working->update(['queue_job_id' => storedQueueJob($working->job_uuid)]);
    // A released job is stored under a new ID.
    $released = backgroundJobEntry(['status' => BackgroundJobStatus::QUEUED]);
    storedQueueJob($released->job_uuid);

    $this->artisan('background-jobs:reconcile')->expectsOutputToContain('Marked 1 background job(s) as interrupted.')->assertSuccessful();

    expect($lost->refresh()->status)->toBe(BackgroundJobStatus::INTERRUPTED)
        ->and($lost->finished_at)->not->toBeNull()
        ->and($recent->refresh()->status)->toBe(BackgroundJobStatus::RUNNING)
        ->and($finished->refresh()->status)->toBe(BackgroundJobStatus::COMPLETED)
        ->and($otherDriver->refresh()->status)->toBe(BackgroundJobStatus::RUNNING)
        ->and($working->refresh()->status)->toBe(BackgroundJobStatus::RUNNING)
        ->and($released->refresh()->status)->toBe(BackgroundJobStatus::QUEUED);
});

it('adds active runs that started before the history existed', function (): void {
    $active = AssessmentRun::factory()->create(['status' => AssessmentRunStatus::RUNNING]);
    AssessmentRun::factory()->create(['status' => AssessmentRunStatus::COMPLETED, 'active_scope' => null]);
    BackgroundJobRecord::query()->delete();

    $this->artisan('background-jobs:reconcile')->assertSuccessful();
    $this->artisan('background-jobs:reconcile')->assertSuccessful();

    expect(BackgroundJobRecord::sole())
        ->group_id->toBe($active->id)
        ->status->toBe(BackgroundJobStatus::RUNNING);
});

it('corrects a run entry that missed its last change', function (): void {
    $run = AssessmentRun::factory()->create(['status' => AssessmentRunStatus::RUNNING]);
    AssessmentRun::query()->whereKey($run->id)->update(['status' => 'completed', 'active_scope' => null, 'completed_at' => now()]);
    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::RUNNING);

    $this->artisan('background-jobs:reconcile')->assertSuccessful();

    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::COMPLETED);
});

it('interrupts an active entry whose run was deleted', function (): void {
    $run = AssessmentRun::factory()->create(['status' => AssessmentRunStatus::RUNNING]);
    AssessmentRun::query()->whereKey($run->id)->delete();

    $this->artisan('background-jobs:reconcile')->assertSuccessful();

    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::INTERRUPTED);
});

it('does not reconcile while the history is disabled', function (): void {
    config(['background_jobs.enabled' => false]);
    $entry = backgroundJobEntry();

    $this->artisan('background-jobs:reconcile')->expectsOutputToContain('disabled')->assertSuccessful();

    expect($entry->refresh()->status)->toBe(BackgroundJobStatus::RUNNING);
});

it('prunes only finished entries after the retention period', function (): void {
    config(['background_jobs.retention_days' => 30]);
    $expired = backgroundJobEntry(['status' => BackgroundJobStatus::COMPLETED, 'finished_at' => now()->subDays(31)]);
    $kept = backgroundJobEntry(['status' => BackgroundJobStatus::FAILED, 'finished_at' => now()->subDays(29)]);
    $active = backgroundJobEntry(['queued_at' => now()->subDays(60)]);

    $this->artisan('background-jobs:prune')->expectsOutputToContain('Pruned 1 expired background job(s).')->assertSuccessful();

    expect(BackgroundJobRecord::query()->orderBy('id')->pluck('id')->all())->toBe([$kept->id, $active->id])
        ->and($expired->fresh())->toBeNull();
});

it('schedules the maintenance commands', function (string $command, string $expression): void {
    $event = collect(app(Schedule::class)->events())->sole(fn ($event): bool => str_contains((string) $event->command, $command));

    expect($event->expression)->toBe($expression)
        ->and($event->withoutOverlapping)->toBeTrue();
})->with([
    ['background-jobs:reconcile', '*/5 * * * *'],
    ['background-jobs:prune', '50 3 * * *'],
]);

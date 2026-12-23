<?php

declare(strict_types=1);

use App\Enums\AssessmentRunStatus;
use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Enums\DataCiteUrlUpdateRunStatus;
use App\Enums\IgsnCsvImportStatus;
use App\Enums\IgsnRegistrationRunStatus;
use App\Jobs\ProcessIgsnLandingPageSetupJob;
use App\Models\AssessmentRun;
use App\Models\BackgroundJobRecord;
use App\Models\DataCiteUrlUpdateRun;
use App\Models\IgsnCsvImport;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\IgsnMetadata;
use App\Models\IgsnRegistrationRun;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

beforeEach(function (): void {
    $this->travelTo(now()->startOfSecond());
});

it('keeps one entry per run through all of its states', function (string $model, string $type, BackedEnum $queued, BackedEnum $running, BackedEnum $paused, BackedEnum $completed): void {
    $run = $model::factory()->create(['status' => $queued, 'started_at' => null, 'completed_at' => null]);
    $record = BackgroundJobRecord::sole();
    expect($record->kind)->toBe(BackgroundJobKind::RUN)
        ->and($record->type)->toBe($type)
        ->and($record->group_type)->toBe($type)
        ->and($record->group_id)->toBe($run->id)
        ->and($record->job_uuid)->toBeNull()
        ->and($record->status)->toBe(BackgroundJobStatus::QUEUED)
        ->and($record->initiated_by_user_id)->toBe($run->initiated_by_user_id)
        ->and($record->started_at)->toBeNull();

    $run->update(['status' => $running, 'started_at' => now()]);
    expect($record->refresh()->status)->toBe(BackgroundJobStatus::RUNNING)
        ->and($record->started_at->equalTo(now()))->toBeTrue();

    $controller = User::factory()->create();
    $run->update(['status' => $paused, 'pause_reason' => 'Paused by an administrator', 'last_controlled_by_user_id' => $controller->id]);
    expect($record->refresh()->status)->toBe(BackgroundJobStatus::PAUSED)
        ->and($record->progress_message)->toBe('Paused by an administrator')
        ->and($record->controlledBy?->is($controller))->toBeTrue()
        ->and($record->finished_at)->toBeNull();

    $run->update(['status' => $completed, 'pause_reason' => null, 'processed' => 5, 'total' => 5, 'failed' => 2, 'completed_at' => now()]);
    expect($record->refresh()->status)->toBe(BackgroundJobStatus::COMPLETED)
        ->and($record->processed)->toBe(5)
        ->and($record->total)->toBe(5)
        ->and($record->failed_items)->toBe(2)
        ->and($record->progress_message)->toBeNull()
        ->and($record->finished_at->equalTo(now()))->toBeTrue()
        ->and(BackgroundJobRecord::count())->toBe(1);
})->with([
    'assessment' => [AssessmentRun::class, 'assessment', AssessmentRunStatus::QUEUED, AssessmentRunStatus::RUNNING, AssessmentRunStatus::PAUSED, AssessmentRunStatus::COMPLETED],
    'URL update' => [DataCiteUrlUpdateRun::class, 'datacite_url_update', DataCiteUrlUpdateRunStatus::QUEUED, DataCiteUrlUpdateRunStatus::RUNNING, DataCiteUrlUpdateRunStatus::PAUSED, DataCiteUrlUpdateRunStatus::COMPLETED],
    'registration' => [IgsnRegistrationRun::class, 'igsn_registration', IgsnRegistrationRunStatus::QUEUED, IgsnRegistrationRunStatus::RUNNING, IgsnRegistrationRunStatus::PAUSED, IgsnRegistrationRunStatus::COMPLETED],
]);

it('shows a prepared run only when its preparation is background work', function (): void {
    IgsnRegistrationRun::factory()->create(['status' => IgsnRegistrationRunStatus::PREPARING]);
    DataCiteUrlUpdateRun::factory()->create(['status' => DataCiteUrlUpdateRunStatus::PREPARING]);
    expect(BackgroundJobRecord::count())->toBe(0);

    AssessmentRun::factory()->create(['status' => AssessmentRunStatus::PREPARING]);
    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::RUNNING)
        ->total->toBeNull()
        ->progress_message->toBe('Preparing the Resource list');
});

it('does not write to the history for single processed items', function (): void {
    $run = AssessmentRun::factory()->create(['status' => AssessmentRunStatus::RUNNING, 'total' => 3]);
    DB::enableQueryLog();
    $run->update(['processed' => 1]);

    expect(collect(DB::getQueryLog())->filter(fn (array $query): bool => str_contains($query['query'], 'background_job_records')))->toBeEmpty();
});

it('records a CSV import with its error', function (): void {
    $user = User::factory()->create();
    $run = IgsnCsvImport::create([
        'id' => (string) Str::uuid7(), 'user_id' => $user->id, 'sha256' => hash('sha256', 'csv'),
        'filename' => 'private-name.csv', 'status' => IgsnCsvImportStatus::QUEUED,
    ]);
    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::QUEUED);

    $run->update(['status' => IgsnCsvImportStatus::VALIDATING]);
    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::RUNNING)
        ->started_at->not->toBeNull()
        ->progress_message->toBe('Validating the file');

    $run->update(['status' => IgsnCsvImportStatus::FAILED, 'total' => 4, 'created' => 1, 'failed' => 3, 'error' => [
        'category' => 'data', 'code' => 'invalid', 'message' => 'Contact curator@example.org is invalid.', 'field' => null, 'row' => 2, 'identifier' => null,
    ]]);
    $record = BackgroundJobRecord::sole();
    expect($record->status)->toBe(BackgroundJobStatus::FAILED)
        ->and($record->processed)->toBe(4)
        ->and($record->failed_items)->toBe(3)
        ->and($record->initiated_by_user_id)->toBe($user->id)
        ->and($record->finished_at)->not->toBeNull()
        ->and($record->error_message)->toContain('is invalid')->not->toContain('curator@example.org')
        ->and(json_encode($record->getAttributes()))->not->toContain('private-name.csv');
});

it('follows a landing page setup across several queue jobs', function (): void {
    config(['queue.default' => 'database', 'queue.connections.database.after_commit' => false]);
    $user = User::factory()->admin()->create();
    $type = ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object', 'is_active' => true]);
    $run = IgsnLandingPageSetupRun::create(['id' => (string) Str::uuid7(), 'user_id' => $user->id, 'publish' => false]);
    foreach (range(1, 21) as $number) {
        $sample = Resource::factory()->create(['resource_type_id' => $type->id]);
        IgsnMetadata::create(['resource_id' => $sample->id, 'sample_type' => 'Rock']);
        DB::table('igsn_landing_page_setup_items')->insert([
            'run_id' => $run->id, 'resource_id' => $sample->id, 'identifier' => "TEST{$number}", 'status' => 'pending',
        ]);
    }
    ProcessIgsnLandingPageSetupJob::dispatch($run->id)->onQueue('default');
    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::QUEUED);

    Artisan::call('queue:work', ['connection' => 'database', '--once' => true, '--sleep' => 0]);
    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::RUNNING)
        ->started_at->not->toBeNull()
        ->processed->toBe(20)
        ->total->toBe(21);

    Artisan::call('queue:work', ['connection' => 'database', '--once' => true, '--sleep' => 0]);
    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::COMPLETED)
        ->processed->toBe(21)
        ->failed_items->toBe(0)
        ->finished_at->not->toBeNull();
});

it('corrects a landing page setup that was queued before the history existed', function (): void {
    config(['queue.default' => 'database', 'queue.connections.database.after_commit' => false]);
    $run = IgsnLandingPageSetupRun::create(['id' => (string) Str::uuid7(), 'user_id' => null, 'publish' => false]);
    DB::table('igsn_landing_page_setup_items')->insert([
        'run_id' => $run->id, 'resource_id' => 1, 'identifier' => 'TEST1', 'status' => 'pending',
    ]);
    ProcessIgsnLandingPageSetupJob::dispatch($run->id)->onQueue('default');
    $payload = json_decode(DB::table('jobs')->value('payload'), true);
    unset($payload['backgroundJob']);
    DB::table('jobs')->update(['payload' => json_encode($payload)]);

    // Such a job does not name its run, so only the comparison finds the result.
    Artisan::call('queue:work', ['connection' => 'database', '--once' => true, '--sleep' => 0]);
    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::QUEUED);

    Artisan::call('background-jobs:reconcile');
    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::FAILED);
});

it('reports a landing page setup without any success as failed', function (): void {
    config(['queue.default' => 'database', 'queue.connections.database.after_commit' => false]);
    $run = IgsnLandingPageSetupRun::create(['id' => (string) Str::uuid7(), 'user_id' => null, 'publish' => false]);
    DB::table('igsn_landing_page_setup_items')->insert([
        'run_id' => $run->id, 'resource_id' => 1, 'identifier' => 'TEST1', 'status' => 'pending',
    ]);
    ProcessIgsnLandingPageSetupJob::dispatch($run->id)->onQueue('default');
    Artisan::call('queue:work', ['connection' => 'database', '--once' => true, '--sleep' => 0]);

    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::FAILED)
        ->failed_items->toBe(1);
});

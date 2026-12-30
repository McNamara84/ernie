<?php

declare(strict_types=1);

use App\Enums\AssessmentRunStatus;
use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Enums\DataCiteUrlUpdateItemStatus;
use App\Enums\DataCiteUrlUpdateRunStatus;
use App\Enums\EditorContext;
use App\Enums\IgsnRegistrationItemStatus;
use App\Enums\IgsnRegistrationRunStatus;
use App\Jobs\CreateDatabaseDumpJob;
use App\Jobs\DiscoverAssistantSuggestionsJob;
use App\Jobs\DiscoverOrcidsJob;
use App\Jobs\DiscoverRelationsJob;
use App\Jobs\DiscoverRorsJob;
use App\Jobs\RefreshElmoCacheJob;
use App\Jobs\UpdatePidJob;
use App\Jobs\UpdateThesaurusJob;
use App\Jobs\VerifyIgsnPublicationJob;
use App\Models\AssessmentRun;
use App\Models\AssessmentRunItem;
use App\Models\BackgroundJobRecord;
use App\Models\DatabaseDumpExport;
use App\Models\DataCiteUrlUpdateItem;
use App\Models\DataCiteUrlUpdateRun;
use App\Models\IgsnCsvImport;
use App\Models\IgsnRegistrationItem;
use App\Models\IgsnRegistrationRun;
use App\Models\PidSetting;
use App\Models\ThesaurusSetting;
use App\Models\User;
use App\Services\Assessment\FujiAssessmentService;
use App\Services\Assistance\AssistantDiscoveryDispatchService;
use App\Services\Assistance\AssistantRegistrar;
use App\Services\BackgroundJobs\BackgroundJobControlService;
use App\Services\VocabularyUpdateDispatchService;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Queue\Events\JobProcessing;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

beforeEach(function (): void {
    config(['queue.default' => 'database', 'queue.connections.database.after_commit' => false, 'queue.connections.assistance.after_commit' => false]);
    $this->travelTo(now()->startOfSecond());
    $this->admin = User::factory()->admin()->create();
    $this->actingAs($this->admin);
});

/** @param array<string, mixed> $attributes */
function controllableJob(string $type, BackgroundJobStatus $status, array $attributes = []): BackgroundJobRecord
{
    return BackgroundJobRecord::query()->create([
        'kind' => BackgroundJobKind::QUEUE, 'type' => $type, 'name' => 'Test', 'job_uuid' => (string) Str::uuid(),
        'connection_name' => 'database', 'queue' => 'default', 'status' => $status, 'attempts' => 1,
        'queued_at' => now(), 'last_seen_at' => now(), ...$attributes,
    ]);
}

function controlJob(BackgroundJobRecord $record, string $action): TestResponse
{
    return test()->postJson("/logs/background-jobs/{$record->id}/{$action}");
}

/** @return array{cancel_effect: string|null, retry_effect: string|null, action_hint: string|null} */
function offeredActions(BackgroundJobRecord $record): array
{
    $response = test()->getJson('/logs/background-jobs')->assertOk();
    $entry = collect([...$response->json('active.jobs'), ...$response->json('finished.data')])->firstWhere('id', $record->id);

    return array_intersect_key($entry, ['cancel_effect' => 1, 'retry_effect' => 1, 'action_hint' => 1]);
}

/** Only a worker stores failed jobs, so the job fails within one. */
function failNextJob(string $connection, string $queue): void
{
    $failed = false;
    Queue::before(function (JobProcessing $event) use (&$failed): void {
        if (! $failed) {
            $failed = true;
            $event->job->fail(new RuntimeException('Service unavailable'));
        }
    });
    Artisan::call('queue:work', ['connection' => $connection, '--queue' => $queue, '--once' => true, '--sleep' => 0]);
}

it('lets only administrators cancel or retry jobs', function (string $action): void {
    $record = controllableJob('elmo_cache_refresh', BackgroundJobStatus::QUEUED);
    foreach (['beginner', 'curator', 'groupLeader'] as $role) {
        $this->actingAs(User::factory()->{$role}()->create());
        controlJob($record, $action)->assertForbidden();
    }

    auth()->logout();
    $this->post("/logs/background-jobs/{$record->id}/{$action}")->assertRedirect(route('login'));
    expect($record->refresh()->status)->toBe(BackgroundJobStatus::QUEUED);
})->with(['cancel', 'retry']);

it('answers with 404 for an entry that no longer exists', function (): void {
    $this->postJson('/logs/background-jobs/4711/cancel')->assertNotFound();
    $this->getJson('/logs/background-jobs/4711/cancel')->assertMethodNotAllowed();
});

describe('Cancelling a waiting job', function (): void {
    it('removes a discovery and allows a new one', function (string $assistantId, string $job): void {
        $assistant = app(AssistantRegistrar::class)->get($assistantId);
        $discoveries = app(AssistantDiscoveryDispatchService::class);
        $jobId = $discoveries->start($assistant);
        $record = BackgroundJobRecord::sole();
        expect($record->name)->toBe($job)
            ->and($discoveries->start($assistant))->toBeNull()
            ->and(offeredActions($record)['cancel_effect'])->toContain('does not start');

        controlJob($record, 'cancel')->assertOk()->assertJson(['message' => 'The job was cancelled before it started.']);

        expect(DB::table('jobs')->count())->toBe(0)
            ->and($record->refresh()->status)->toBe(BackgroundJobStatus::CANCELLED)
            ->and($record->controlledBy?->is($this->admin))->toBeTrue()
            ->and($record->finished_at->equalTo(now()))->toBeTrue()
            ->and(Cache::get($assistant->getJobStatusCacheKey($jobId)))->toMatchArray(['status' => 'failed', 'error' => 'Cancelled by an administrator.'])
            ->and($discoveries->start($assistant))->not->toBeNull();
        controlJob($record, 'cancel')->assertConflict();
    })->with([
        'relations' => ['relation-suggestion', DiscoverRelationsJob::class],
        'ORCID' => ['orcid-suggestion', DiscoverOrcidsJob::class],
        'ROR' => ['ror-suggestion', DiscoverRorsJob::class],
        'module' => ['title-language-suggestion', DiscoverAssistantSuggestionsJob::class],
    ]);

    it('informs the page that started an update', function (Closure $start, string $prefix): void {
        $jobId = $start(app(VocabularyUpdateDispatchService::class));

        controlJob(BackgroundJobRecord::sole(), 'cancel')->assertOk();

        expect(DB::table('jobs')->count())->toBe(0)
            ->and(Cache::get("{$prefix}:{$jobId}"))->toMatchArray(['status' => 'failed', 'error' => 'Cancelled by an administrator.']);
    })->with([
        'thesaurus' => [fn (VocabularyUpdateDispatchService $updates): string => $updates->updateThesaurus(ThesaurusSetting::TYPE_GEMET), 'thesaurus_update'],
        'PID directory' => [fn (VocabularyUpdateDispatchService $updates): string => $updates->updatePidDirectory(PidSetting::TYPE_ROR), 'pid_update'],
    ]);

    it('marks the export of a database dump as failed', function (): void {
        $export = DatabaseDumpExport::factory()->create();
        CreateDatabaseDumpJob::dispatch($export->id);

        controlJob(BackgroundJobRecord::sole(), 'cancel')->assertOk();

        expect($export->refresh()->status)->toBe(DatabaseDumpExport::STATUS_FAILED)
            ->and($export->error_message)->toContain('before it started')
            ->and($export->finished_at)->not->toBeNull();
    });

    it('finds a job that returned to the queue under a new ID', function (): void {
        RefreshElmoCacheJob::dispatch(EditorContext::ELMO, 'test', (string) Str::uuid());
        $job = Queue::connection('elmo')->pop('elmo-cache-refresh');
        $job->release();
        $record = BackgroundJobRecord::sole();
        $record->update(['status' => BackgroundJobStatus::QUEUED, 'queue_job_id' => null]);

        controlJob($record, 'cancel')->assertOk();

        expect(DB::table('jobs')->count())->toBe(0);
    });

    it('leaves a job alone that a worker has already taken', function (): void {
        RefreshElmoCacheJob::dispatch(EditorContext::ELMO, 'test', (string) Str::uuid());
        $record = BackgroundJobRecord::sole();
        DB::table('jobs')->update(['reserved_at' => now()->getTimestamp()]);

        controlJob($record, 'cancel')->assertConflict()->assertJsonPath('message', 'The job has just started or ended. Try again if it is still active.');

        expect(DB::table('jobs')->count())->toBe(1)
            ->and($record->refresh()->status)->toBe(BackgroundJobStatus::QUEUED);
    });

    it('keeps the job if cleaning up fails', function (): void {
        CreateDatabaseDumpJob::dispatch(DatabaseDumpExport::factory()->create()->id);
        DatabaseDumpExport::resolveConnection()->beforeExecuting(function (string $query): void {
            if (str_starts_with($query, 'update') && str_contains($query, 'database_dump_exports')) {
                throw new RuntimeException('Connection lost');
            }
        });

        controlJob(BackgroundJobRecord::sole(), 'cancel')->assertServerError();

        expect(DB::table('jobs')->count())->toBe(1)
            ->and(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::QUEUED);
    });

    it('cannot remove jobs from a queue without a table', function (): void {
        controlJob(controllableJob('elmo_cache_refresh', BackgroundJobStatus::QUEUED, ['connection_name' => 'redis']), 'cancel')->assertConflict();
    });
});

describe('Cancelling a running job', function (): void {
    it('asks a discovery to stop at its next safe point', function (): void {
        $record = controllableJob('discover_orcids', BackgroundJobStatus::RUNNING);
        expect(offeredActions($record)['cancel_effect'])->toContain('Suggestions stored so far are kept');

        controlJob($record, 'cancel')->assertOk()->assertJson(['message' => 'The job stops at the next safe point.']);

        expect($record->refresh()->status)->toBe(BackgroundJobStatus::CANCEL_REQUESTED)
            ->and($record->controlledBy?->is($this->admin))->toBeTrue()
            ->and($record->finished_at)->toBeNull()
            ->and(offeredActions($record))->toBe(['cancel_effect' => null, 'retry_effect' => null, 'action_hint' => null]);
        controlJob($record, 'cancel')->assertConflict();
    });

    it('does not interrupt jobs without safe points', function (string $type): void {
        $record = controllableJob($type, BackgroundJobStatus::RUNNING);

        expect(offeredActions($record))->toBe(['cancel_effect' => null, 'retry_effect' => null, 'action_hint' => 'This job can only be cancelled before it starts.']);
        controlJob($record, 'cancel')->assertConflict()->assertJsonPath('message', 'This job can only be cancelled before it starts.');
        expect($record->refresh()->status)->toBe(BackgroundJobStatus::RUNNING);
    })->with(['thesaurus_update', 'pid_update', 'database_dump', 'elmo_cache_refresh']);
});

describe('Retrying a failed job', function (): void {
    it('repeats the stored job once', function (Closure $dispatch, string $connection, string $queue): void {
        $dispatch();
        failNextJob($connection, $queue);
        $record = BackgroundJobRecord::query()->where('status', BackgroundJobStatus::FAILED)->sole();
        expect(offeredActions($record)['retry_effect'])->not->toBeNull()
            ->and(DB::table('failed_jobs')->count())->toBe(1);

        controlJob($record, 'retry')->assertOk();

        expect(DB::table('failed_jobs')->count())->toBe(0)
            ->and(DB::table('jobs')->where('queue', $queue)->where('payload', 'like', "%{$record->job_uuid}%")->count())->toBe(1)
            ->and($record->refresh()->status)->toBe(BackgroundJobStatus::QUEUED)
            ->and($record->error_message)->toBeNull()
            ->and($record->controlledBy?->is($this->admin))->toBeTrue();
        controlJob($record, 'retry')->assertConflict();
        expect(DB::table('jobs')->count())->toBe(1);
    })->with([
        'ELMO cache' => [fn () => RefreshElmoCacheJob::dispatch(EditorContext::ELMO, 'test', (string) Str::uuid()), 'elmo', 'elmo-cache-refresh'],
        'IGSN check' => [fn () => VerifyIgsnPublicationJob::dispatch(1), 'database', 'default'],
    ]);

    it('explains that a stored job no longer exists', function (): void {
        $record = controllableJob('elmo_cache_refresh', BackgroundJobStatus::FAILED);

        expect(offeredActions($record)['action_hint'])->toBe('The data needed to retry this job no longer exists.');
        controlJob($record, 'retry')->assertConflict()->assertJsonPath('message', 'The data needed to retry this job no longer exists.');
    });

    it('starts a failed update as a new job', function (string $type, string $job, array $context): void {
        $record = controllableJob($type, BackgroundJobStatus::FAILED, ['context' => $context, 'finished_at' => now()]);
        expect(offeredActions($record)['retry_effect'])->toBe('A new update is started.');

        controlJob($record, 'retry')->assertOk();

        $new = BackgroundJobRecord::query()->where('id', '>', $record->id)->sole();
        expect($new->name)->toBe($job)
            ->and($new->context)->toBe($context)
            ->and($new->initiatedBy?->is($this->admin))->toBeTrue()
            ->and($record->refresh()->status)->toBe(BackgroundJobStatus::FAILED)
            ->and($record->controlledBy?->is($this->admin))->toBeTrue()
            ->and(offeredActions($record))->toBe(['cancel_effect' => null, 'retry_effect' => null, 'action_hint' => 'A newer job like this one has already been started.']);
        controlJob($record, 'retry')->assertConflict();
        expect(DB::table('jobs')->count())->toBe(1);
    })->with([
        'thesaurus' => ['thesaurus_update', UpdateThesaurusJob::class, ['thesaurus_type' => ThesaurusSetting::TYPE_GEMET]],
        'PID directory' => ['pid_update', UpdatePidJob::class, ['pid_type' => PidSetting::TYPE_ROR]],
    ]);

    it('ignores newer jobs with another subject', function (): void {
        $record = controllableJob('thesaurus_update', BackgroundJobStatus::FAILED, ['context' => ['thesaurus_type' => ThesaurusSetting::TYPE_GEMET]]);
        controllableJob('thesaurus_update', BackgroundJobStatus::COMPLETED, ['context' => ['thesaurus_type' => ThesaurusSetting::TYPE_CHRONOSTRAT]]);

        expect(offeredActions($record)['retry_effect'])->not->toBeNull();
    });

    it('starts a failed discovery with a lock of its own', function (string $type, string $job, ?array $context): void {
        $record = controllableJob($type, BackgroundJobStatus::FAILED, ['context' => $context]);

        controlJob($record, 'retry')->assertOk();

        expect(BackgroundJobRecord::query()->where('id', '>', $record->id)->sole()->name)->toBe($job);
    })->with([
        'relations' => ['discover_relations', DiscoverRelationsJob::class, null],
        'ORCID' => ['discover_orcids', DiscoverOrcidsJob::class, null],
        'ROR' => ['discover_rors', DiscoverRorsJob::class, null],
        'module' => ['discover_suggestions', DiscoverAssistantSuggestionsJob::class, ['assistant_id' => 'title-language-suggestion']],
    ]);

    it('does not start a discovery that is already running', function (): void {
        $record = controllableJob('discover_orcids', BackgroundJobStatus::FAILED);
        Cache::lock('orcid_discovery_running', 60)->get();

        controlJob($record, 'retry')->assertConflict();

        expect(DB::table('jobs')->count())->toBe(0);
    });

    it('allows another attempt if a discovery cannot be started', function (): void {
        $record = controllableJob('discover_orcids', BackgroundJobStatus::FAILED);
        config(['queue.connections.assistance.table' => 'missing_table']);

        $jobId = Str::freezeUuids(fn () => controlJob($record, 'retry')->assertServerError());

        expect(Cache::lock('orcid_discovery_running', 60)->get())->toBeTrue()
            ->and(Cache::has(app(AssistantRegistrar::class)->get('orcid-suggestion')->getJobStatusCacheKey((string) $jobId)))->toBeFalse()
            ->and($record->refresh()->controlled_by_user_id)->toBeNull();
    });

    it('cannot repeat work whose subject was removed from ERNIE', function (string $type, array $context): void {
        controlJob(controllableJob($type, BackgroundJobStatus::FAILED, ['context' => $context]), 'retry')
            ->assertConflict()->assertJsonPath('message', 'ERNIE no longer has what this job worked on.');
    })->with([
        ['discover_suggestions', ['assistant_id' => 'removed-assistant']],
        ['thesaurus_update', ['thesaurus_type' => 'removed-thesaurus']],
        ['pid_update', ['pid_type' => 'removed-directory']],
    ]);

    it('ignores a second request while the first one is still being handled', function (): void {
        $record = controllableJob('thesaurus_update', BackgroundJobStatus::FAILED, ['context' => ['thesaurus_type' => ThesaurusSetting::TYPE_GEMET]]);
        Cache::lock("background_job_retry:{$record->id}", 60)->get();

        controlJob($record, 'retry')->assertConflict()->assertJsonPath('message', 'This job is already being retried.');

        expect(DB::table('jobs')->count())->toBe(0);
    });

    it('does not retry jobs that did not fail', function (BackgroundJobStatus $status): void {
        $record = controllableJob('thesaurus_update', $status, ['context' => ['thesaurus_type' => ThesaurusSetting::TYPE_GEMET]]);

        expect(offeredActions($record)['retry_effect'])->toBeNull();
        controlJob($record, 'retry')->assertConflict();
    })->with([BackgroundJobStatus::COMPLETED, BackgroundJobStatus::CANCELLED, BackgroundJobStatus::INTERRUPTED, BackgroundJobStatus::RUNNING]);
});

describe('Jobs that cannot be controlled', function (): void {
    it('gives a reason instead of an action', function (string $type, string $reason): void {
        foreach (['cancel' => BackgroundJobStatus::RUNNING, 'retry' => BackgroundJobStatus::FAILED] as $action => $status) {
            $record = controllableJob($type, $status);
            $actions = offeredActions($record);
            expect($actions['cancel_effect'])->toBeNull()
                ->and($actions['retry_effect'])->toBeNull()
                ->and($actions['action_hint'])->toContain($reason);
            controlJob($record, $action)->assertConflict()->assertJsonPath('message', $actions['action_hint']);
        }
    })->with([
        ['mail', 'already have been delivered'],
        ['notification', 'already have been delivered'],
        ['embargo_notification', 'already have been delivered'],
        ['user_feedback', 'already have been delivered'],
        ['embargo_access_sync', 'changes records at DataCite'],
        ['tombstone_sync', 'changes records at DataCite'],
        ['published_assessment_refresh', 'repeats this assessment by itself'],
        ['citation_label_lookup', 'repeats this lookup by itself'],
        ['resource_assessments', 'Assessment page'],
        ['other', 'cannot be cancelled or retried here'],
    ]);

    it('offers a new dump on the page for database dumps', function (): void {
        $record = controllableJob('database_dump', BackgroundJobStatus::FAILED);

        expect(offeredActions($record)['action_hint'])->toBe('Request a new dump on the Database page.');
        controlJob($record, 'retry')->assertConflict();
    });

    it('never cancels checks that ERNIE relies on', function (string $type): void {
        $record = controllableJob($type, BackgroundJobStatus::QUEUED);

        expect(offeredActions($record)['action_hint'])->toContain('needs its result');
        controlJob($record, 'cancel')->assertConflict();
    })->with(['curation_registration_check', 'igsn_publication_check', 'resource_listing_refresh']);

    it('leaves scheduled tasks to the scheduler', function (): void {
        $running = controllableJob('license_usage_count', BackgroundJobStatus::RUNNING, ['kind' => BackgroundJobKind::TASK]);
        $failed = controllableJob('license_usage_count', BackgroundJobStatus::FAILED, ['kind' => BackgroundJobKind::TASK]);

        expect(offeredActions($running)['action_hint'])->toBe('Scheduled tasks cannot be cancelled here.')
            ->and(offeredActions($failed)['action_hint'])->toContain('next scheduled time');
        controlJob($running, 'cancel')->assertConflict();
        controlJob($failed, 'retry')->assertConflict();
    });

    it('needs the recording of jobs', function (): void {
        config(['background_jobs.enabled' => false]);
        $running = controllableJob('discover_orcids', BackgroundJobStatus::RUNNING);
        $finished = controllableJob('discover_orcids', BackgroundJobStatus::COMPLETED);

        expect(offeredActions($running)['action_hint'])->toContain('recording is switched off')
            ->and(offeredActions($finished)['action_hint'])->toBeNull();
        controlJob($running, 'cancel')->assertConflict();
    });
});

describe('Runs', function (): void {
    it('cancels an active run through its own service', function (string $model, BackedEnum $status, BackedEnum $expected, BackgroundJobStatus $recorded): void {
        Queue::fake();
        $run = $model::factory()->create(['status' => $status, 'started_at' => now()]);
        $record = BackgroundJobRecord::sole();
        expect(offeredActions($record)['cancel_effect'])->not->toBeNull();

        controlJob($record, 'cancel')->assertOk();

        expect($run->refresh()->status)->toBe($expected)
            ->and($run->last_controlled_by_user_id)->toBe($this->admin->id)
            ->and($record->refresh()->status)->toBe($recorded)
            ->and($record->controlledBy?->is($this->admin))->toBeTrue();
        controlJob($record, 'cancel')->assertConflict();
    })->with([
        'assessment' => [AssessmentRun::class, AssessmentRunStatus::RUNNING, AssessmentRunStatus::CANCELLED, BackgroundJobStatus::CANCELLED],
        'paused assessment' => [AssessmentRun::class, AssessmentRunStatus::PAUSED, AssessmentRunStatus::CANCELLED, BackgroundJobStatus::CANCELLED],
        'URL update' => [DataCiteUrlUpdateRun::class, DataCiteUrlUpdateRunStatus::RUNNING, DataCiteUrlUpdateRunStatus::CANCEL_REQUESTED, BackgroundJobStatus::CANCEL_REQUESTED],
        'registration' => [IgsnRegistrationRun::class, IgsnRegistrationRunStatus::RUNNING, IgsnRegistrationRunStatus::CANCEL_REQUESTED, BackgroundJobStatus::CANCEL_REQUESTED],
    ]);

    it('retries the failed items of a run', function (string $model, string $itemModel, BackedEnum $completed, BackedEnum $queued, array $item): void {
        Queue::fake();
        config(['fuji.base_url' => 'https://fuji.test']);
        $this->mock(FujiAssessmentService::class)->shouldReceive('healthStatus')->andReturn(['healthy' => true, 'message' => null, 'statusCode' => 200]);
        $run = $model::factory()->create([
            'status' => $completed, 'total' => 1, 'processed' => 1, 'completed_at' => now(),
            ...($model === AssessmentRun::class ? ['active_scope' => null, 'pending' => 0, 'service_errors' => 1] : ['failed' => 1]),
        ]);
        $itemModel::factory()->for($run, 'run')->create($item);
        $record = BackgroundJobRecord::sole();
        expect(offeredActions($record)['retry_effect'])->not->toBeNull();

        controlJob($record, 'retry')->assertOk();

        expect($run->refresh()->status)->toBe($queued)
            ->and($record->refresh()->status)->toBe(BackgroundJobStatus::QUEUED);
        controlJob($record, 'retry')->assertConflict();
    })->with([
        'assessment' => [AssessmentRun::class, AssessmentRunItem::class, AssessmentRunStatus::COMPLETED, AssessmentRunStatus::QUEUED, ['status' => 'failed', 'failure_type' => 'service']],
        'URL update' => [DataCiteUrlUpdateRun::class, DataCiteUrlUpdateItem::class, DataCiteUrlUpdateRunStatus::COMPLETED, DataCiteUrlUpdateRunStatus::QUEUED, ['status' => DataCiteUrlUpdateItemStatus::FAILED]],
        'registration' => [IgsnRegistrationRun::class, IgsnRegistrationItem::class, IgsnRegistrationRunStatus::COMPLETED, IgsnRegistrationRunStatus::QUEUED, ['status' => IgsnRegistrationItemStatus::FAILED]],
    ]);

    it('offers no retry for a run without failed items', function (): void {
        IgsnRegistrationRun::factory()->create(['status' => IgsnRegistrationRunStatus::FAILED, 'failed' => 0]);
        $record = BackgroundJobRecord::sole();

        expect(offeredActions($record)['action_hint'])->toBe('This run has no failed items that can be retried.');
        controlJob($record, 'retry')->assertConflict();
    });

    it('passes on why a run cannot be retried', function (bool $healthy, int $status, string $message): void {
        Queue::fake();
        $this->mock(FujiAssessmentService::class)->shouldReceive('healthStatus')->andReturn(['healthy' => $healthy, 'message' => $healthy ? null : 'F-UJI is offline.', 'statusCode' => 200]);
        AssessmentRun::factory()->create(['status' => AssessmentRunStatus::COMPLETED, 'active_scope' => null, 'service_errors' => 1]);
        $record = BackgroundJobRecord::sole();
        AssessmentRun::factory()->create(['status' => AssessmentRunStatus::RUNNING]);

        controlJob($record, 'retry')->assertStatus($status)->assertJsonPath('message', $message);
    })->with([
        'another run is active' => [true, 422, 'Another Resource assessment is already active.'],
        'F-UJI is not available' => [false, 503, 'F-UJI is offline.'],
    ]);

    it('also requires the permission of the page that controls the run', function (string $model): void {
        $model::factory()->create(['status' => 'running']);

        expect(fn () => app(BackgroundJobControlService::class)->cancel(BackgroundJobRecord::sole(), User::factory()->beginner()->create()))
            ->toThrow(AuthorizationException::class);
    })->with([AssessmentRun::class, DataCiteUrlUpdateRun::class, IgsnRegistrationRun::class]);

    it('reports a run that is deleted at the same moment', function (string $action, IgsnRegistrationRunStatus $status): void {
        IgsnRegistrationRun::factory()->create(['status' => $status, 'failed' => 1]);
        IgsnRegistrationRun::retrieved(fn (IgsnRegistrationRun $run) => DB::table($run->getTable())->delete());

        controlJob(BackgroundJobRecord::sole(), $action)->assertConflict()->assertJsonPath('message', 'This run no longer exists.');
    })->with([['cancel', IgsnRegistrationRunStatus::RUNNING], ['retry', IgsnRegistrationRunStatus::COMPLETED]]);

    it('neither cancels nor retries imports and deleted runs', function (): void {
        $import = controllableJob('igsn_csv_import', BackgroundJobStatus::RUNNING, [
            'kind' => BackgroundJobKind::RUN, 'job_uuid' => null, 'group_type' => 'igsn_csv_import',
            'group_id' => IgsnCsvImport::withoutEvents(fn () => IgsnCsvImport::query()->forceCreate([
                'id' => (string) Str::uuid(), 'user_id' => $this->admin->id, 'status' => 'importing', 'filename' => 'test.csv', 'sha256' => str_repeat('a', 64),
            ]))->id,
        ]);
        $deleted = controllableJob('assessment', BackgroundJobStatus::RUNNING, [
            'kind' => BackgroundJobKind::RUN, 'job_uuid' => null, 'group_type' => 'assessment', 'group_id' => (string) Str::uuid(),
        ]);

        expect(offeredActions($import)['action_hint'])->toContain('Open the IGSN page')
            ->and(offeredActions($deleted))->toBe(['cancel_effect' => null, 'retry_effect' => null, 'action_hint' => null]);
        controlJob($import, 'cancel')->assertConflict();
        controlJob($deleted, 'cancel')->assertConflict();
    });
});

it('writes who cancelled or retried a job into the log', function (): void {
    $cancelled = controllableJob('discover_orcids', BackgroundJobStatus::RUNNING);
    $retried = controllableJob('discover_rors', BackgroundJobStatus::FAILED);
    Log::spy();

    controlJob($cancelled, 'cancel')->assertOk();
    controlJob($retried, 'retry')->assertOk();

    Log::shouldHaveReceived('info')->with('Background job cancelled', ['background_job_id' => $cancelled->id, 'type' => 'discover_orcids', 'user_id' => $this->admin->id])->once();
    Log::shouldHaveReceived('info')->with('Background job retried', ['background_job_id' => $retried->id, 'type' => 'discover_rors', 'user_id' => $this->admin->id])->once();
});

it('decides about any number of entries with the same number of queries', function (): void {
    $countQueries = function (): int {
        DB::flushQueryLog();
        DB::enableQueryLog();
        $this->getJson('/logs/background-jobs')->assertOk();
        DB::disableQueryLog();

        return count(DB::getQueryLog());
    };
    $addEntries = function (): void {
        controllableJob('elmo_cache_refresh', BackgroundJobStatus::FAILED);
        controllableJob('discover_orcids', BackgroundJobStatus::FAILED);
        controllableJob('thesaurus_update', BackgroundJobStatus::FAILED, ['context' => ['thesaurus_type' => ThesaurusSetting::TYPE_GEMET]]);
        controllableJob('discover_rors', BackgroundJobStatus::RUNNING);
        IgsnRegistrationRun::factory()->create(['status' => IgsnRegistrationRunStatus::COMPLETED, 'failed' => 1]);
    };
    $addEntries();
    // The first request also fills caches.
    $countQueries();
    $withFew = $countQueries();
    foreach (range(1, 4) as $ignored) {
        $addEntries();
    }

    expect($countQueries())->toBe($withFew);
});

it('follows a repeated job to its new result', function (): void {
    RefreshElmoCacheJob::dispatch(EditorContext::ELMO, 'test', (string) Str::uuid());
    failNextJob('elmo', 'elmo-cache-refresh');
    controlJob(BackgroundJobRecord::sole(), 'retry')->assertOk();

    config(['elmo.enabled' => false]);
    Artisan::call('queue:work', ['connection' => 'elmo', '--queue' => 'elmo-cache-refresh', '--once' => true, '--sleep' => 0]);

    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::COMPLETED)
        ->and(DB::table('failed_jobs')->count())->toBe(0);
});

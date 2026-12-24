<?php

declare(strict_types=1);

use App\Enums\AssessmentRunStatus;
use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Enums\IgsnRegistrationRunStatus;
use App\Mail\WelcomeNewUser;
use App\Models\AssessmentRun;
use App\Models\BackgroundJobRecord;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\IgsnRegistrationRun;
use App\Models\Resource;
use App\Models\ThesaurusSetting;
use App\Models\User;
use App\Services\Assistance\AssistantRegistrar;
use App\Services\LogService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

use function Pest\Laravel\withoutVite;

/** @param array<string, mixed> $attributes */
function overviewJobEntry(array $attributes = []): BackgroundJobRecord
{
    $status = $attributes['status'] ?? BackgroundJobStatus::COMPLETED;

    return BackgroundJobRecord::query()->create([
        'kind' => BackgroundJobKind::QUEUE,
        'type' => 'database_dump',
        'name' => 'App\Jobs\CreateDatabaseDumpJob',
        'job_uuid' => (string) Str::uuid(),
        'status' => $status,
        'attempts' => 1,
        'queued_at' => now()->subMinutes(5),
        'started_at' => $status === BackgroundJobStatus::QUEUED ? null : now()->subMinutes(4),
        'finished_at' => $status->isTerminal() ? now()->subMinute() : null,
        'last_seen_at' => now(),
        ...$attributes,
    ]);
}

beforeEach(function (): void {
    $this->travelTo(now()->startOfSecond());
    $this->actingAs(User::factory()->admin()->create());
});

it('is only available to administrators', function (): void {
    foreach (['beginner', 'curator', 'groupLeader'] as $role) {
        $this->actingAs(User::factory()->{$role}()->create())->getJson('/logs/background-jobs')->assertForbidden();
    }

    auth()->logout();
    $this->get('/logs/background-jobs')->assertRedirect(route('login'));
});

it('lists running jobs before paused and waiting ones', function (): void {
    $queued = overviewJobEntry(['status' => BackgroundJobStatus::QUEUED, 'queued_at' => now()->subHour()]);
    $paused = overviewJobEntry(['status' => BackgroundJobStatus::PAUSED]);
    $running = overviewJobEntry(['status' => BackgroundJobStatus::RUNNING, 'attempts' => 2, 'max_tries' => 3]);
    $cancelling = overviewJobEntry(['status' => BackgroundJobStatus::CANCEL_REQUESTED, 'queued_at' => now()->subMinutes(10)]);
    $finished = overviewJobEntry();

    $response = $this->getJson('/logs/background-jobs')->assertOk()
        ->assertJsonPath('active.total', 4)
        ->assertJsonPath('finished.total', 1)
        ->assertJsonPath('finished.data.0.id', $finished->id);

    expect($response->json('active.jobs.*.id'))->toBe([$cancelling->id, $running->id, $paused->id, $queued->id])
        ->and($response->json('active.jobs.1'))->toMatchArray([
            'label' => 'Database dump', 'status' => 'running', 'attempts' => 2, 'max_tries' => 3, 'duration_seconds' => 240, 'url' => '/database',
        ])
        ->and($response->json('active.jobs.3.duration_seconds'))->toBeNull();
});

it('limits the active jobs but reports their total', function (): void {
    foreach (range(1, 52) as $ignored) {
        overviewJobEntry(['status' => BackgroundJobStatus::QUEUED]);
    }

    $this->getJson('/logs/background-jobs')->assertOk()
        ->assertJsonCount(50, 'active.jobs')
        ->assertJsonPath('active.total', 52);
});

it('shows the current progress of a run instead of the last recorded one', function (): void {
    $run = IgsnRegistrationRun::factory()->create(['status' => IgsnRegistrationRunStatus::RUNNING, 'total' => 2000, 'processed' => 0, 'failed' => 0]);
    $run->update(['processed' => 840, 'failed' => 3]);
    expect(BackgroundJobRecord::sole()->processed)->toBe(0);

    $this->getJson('/logs/background-jobs')->assertOk()
        ->assertJsonPath('active.jobs.0.label', 'IGSN registration')
        ->assertJsonPath('active.jobs.0.processed', 840)
        ->assertJsonPath('active.jobs.0.total', 2000)
        ->assertJsonPath('active.jobs.0.failed_items', 3)
        ->assertJsonPath('active.jobs.0.url', '/igsns')
        ->assertJsonPath('active.jobs.0.initiated_by', $run->initiatedBy?->name);
});

it('reads any number of runs with the same number of queries', function (): void {
    $createRuns = function (): void {
        AssessmentRun::factory()->create(['status' => AssessmentRunStatus::RUNNING, 'active_scope' => null]);
        $run = IgsnLandingPageSetupRun::query()->create(['id' => (string) Str::uuid(), 'user_id' => auth()->id(), 'publish' => false]);
        foreach (['pending', 'created', 'failed'] as $status) {
            DB::table('igsn_landing_page_setup_items')->insert([
                'run_id' => $run->id, 'resource_id' => Resource::factory()->create()->id, 'identifier' => (string) Str::uuid(), 'status' => $status,
            ]);
        }
    };
    $countQueries = function (): int {
        DB::flushQueryLog();
        DB::enableQueryLog();
        $this->getJson('/logs/background-jobs')->assertOk();
        DB::disableQueryLog();

        return count(DB::getQueryLog());
    };

    $createRuns();
    $this->getJson('/logs/background-jobs');
    $first = $countQueries();
    $createRuns();
    $createRuns();

    expect($countQueries())->toBe($first);

    $setup = collect($this->getJson('/logs/background-jobs')->json('active.jobs'))->where('label', 'IGSN landing page setup');
    expect($setup)->toHaveCount(3);
    expect($setup->first())->toMatchArray(['status' => 'running', 'processed' => 2, 'total' => 3, 'failed_items' => 1]);
});

it('keeps the recorded state of a run that cannot be read', function (string $type): void {
    overviewJobEntry([
        'kind' => BackgroundJobKind::RUN, 'type' => $type, 'job_uuid' => null, 'group_type' => $type,
        'group_id' => (string) Str::uuid(), 'status' => BackgroundJobStatus::RUNNING, 'processed' => 4, 'total' => 9,
    ]);

    $this->getJson('/logs/background-jobs')->assertOk()
        ->assertJsonPath('active.jobs.0.processed', 4)
        ->assertJsonPath('active.jobs.0.total', 9);
})->with(['deleted run' => 'assessment', 'run type of an older version' => 'removed_run_type']);

it('counts the jobs that wait in each queue', function (): void {
    $add = static fn (string $queue, int $waitingSeconds, ?int $reservedAt = null) => DB::table('jobs')->insert([
        'queue' => $queue, 'payload' => '{}', 'attempts' => 0, 'reserved_at' => $reservedAt,
        'available_at' => now()->getTimestamp() - $waitingSeconds, 'created_at' => now()->getTimestamp() - $waitingSeconds,
    ]);
    $add('default', 12);
    $add('assessments', 90);
    $add('assessments', 30);
    $add('assessments', 500, now()->getTimestamp());
    $add('curation', -60);

    $this->getJson('/logs/background-jobs')->assertOk()->assertJsonPath('waiting', [
        ['queue' => 'assessments', 'count' => 2, 'oldest_seconds' => 90],
        ['queue' => 'default', 'count' => 1, 'oldest_seconds' => 12],
    ]);
});

it('pages and filters the finished jobs', function (): void {
    foreach (range(1, 26) as $minutes) {
        overviewJobEntry(['finished_at' => now()->subMinutes($minutes)]);
    }
    $failed = overviewJobEntry(['type' => 'elmo_cache_refresh', 'status' => BackgroundJobStatus::FAILED, 'finished_at' => now()->subDay(), 'error_message' => 'ELMO did not answer.']);

    $first = $this->getJson('/logs/background-jobs')->assertOk()
        ->assertJsonCount(25, 'finished.data')
        ->assertJsonPath('finished.current_page', 1)
        ->assertJsonPath('finished.last_page', 2)
        ->assertJsonPath('finished.total', 27)
        ->assertJsonPath('types', [
            ['value' => 'database_dump', 'label' => 'Database dump'],
            ['value' => 'elmo_cache_refresh', 'label' => 'ELMO cache refresh'],
        ]);
    expect($first->json('finished.data.0.finished_at'))->toBe(now()->subMinute()->toIso8601String());

    $this->getJson('/logs/background-jobs?page=2')->assertJsonCount(2, 'finished.data')->assertJsonPath('finished.data.1.id', $failed->id);
    // The page may have been pruned since the list was opened.
    $this->getJson('/logs/background-jobs?page=9')->assertJsonPath('finished.current_page', 2);

    foreach (['status=failed', 'type=elmo_cache_refresh', 'status=failed&type=elmo_cache_refresh'] as $filter) {
        $this->getJson("/logs/background-jobs?{$filter}")->assertOk()
            ->assertJsonPath('finished.total', 1)
            ->assertJsonPath('finished.data.0.error', 'ELMO did not answer.')
            ->assertJsonCount(2, 'types');
    }
    $this->getJson('/logs/background-jobs?status=failed&type=database_dump')->assertJsonPath('finished.total', 0)->assertJsonPath('finished.last_page', 1);
});

it('rejects invalid filters', function (string $query, string $field): void {
    $this->getJson("/logs/background-jobs?{$query}")->assertUnprocessable()->assertJsonValidationErrors($field);
})->with([
    'an active status' => ['status=running', 'status'],
    'an unknown status' => ['status=lost', 'status'],
    'an array as type' => ['type[]=mail', 'type'],
    'page zero' => ['page=0', 'page'],
]);

it('names the subject, the initiator and the reason of a failure', function (): void {
    $thesaurus = ThesaurusSetting::query()->firstOrCreate(['type' => ThesaurusSetting::TYPE_GEMET], ['display_name' => 'GEMET', 'is_active' => true]);
    $assistant = collect(app(AssistantRegistrar::class)->getAll())->first();
    $user = User::factory()->create();
    overviewJobEntry(['type' => 'thesaurus_update', 'context' => ['thesaurus_type' => $thesaurus->type], 'initiated_by_user_id' => $user->id, 'finished_at' => now()->subMinutes(1)]);
    overviewJobEntry(['type' => 'pid_update', 'context' => ['pid_type' => 'removed_directory'], 'finished_at' => now()->subMinutes(2)]);
    overviewJobEntry(['type' => 'discover_suggestions', 'context' => ['assistant_id' => $assistant->getId()], 'finished_at' => now()->subMinutes(3)]);
    overviewJobEntry(['type' => 'mail', 'name' => WelcomeNewUser::class, 'status' => BackgroundJobStatus::FAILED, 'error_class' => 'Symfony\Mailer\TransportException', 'finished_at' => now()->subMinutes(4)]);
    overviewJobEntry(['type' => 'other', 'name' => 'App\Jobs\RebuildSearchIndexJob', 'finished_at' => now()->subMinutes(5)]);

    $jobs = $this->getJson('/logs/background-jobs')->assertOk()->json('finished.data');

    expect($jobs[0])->toMatchArray(['label' => 'Thesaurus update', 'subject' => $thesaurus->display_name, 'initiated_by' => $user->name, 'url' => '/data-editor-settings'])
        ->and($jobs[1])->toMatchArray(['label' => 'PID directory update', 'subject' => 'removed_directory', 'initiated_by' => null])
        ->and($jobs[2])->toMatchArray(['label' => 'Assistant discovery', 'subject' => $assistant->getManifest()->name, 'url' => '/assistance'])
        ->and($jobs[3])->toMatchArray(['label' => 'E-mail', 'subject' => 'Welcome New User', 'error' => 'TransportException', 'url' => null])
        ->and($jobs[4])->toMatchArray(['label' => 'Rebuild Search Index Job', 'subject' => null]);
});

it('lists scheduled tasks together with the jobs', function (): void {
    overviewJobEntry(['kind' => BackgroundJobKind::TASK, 'type' => 'counter_aggregation', 'name' => 'counter:aggregate', 'job_uuid' => null]);
    overviewJobEntry(['kind' => BackgroundJobKind::TASK, 'type' => 'other', 'name' => 'reports:send-summary', 'job_uuid' => null]);
    overviewJobEntry();

    $this->getJson('/logs/background-jobs?type=counter_aggregation')->assertOk()
        ->assertJsonPath('finished.total', 1)
        ->assertJsonPath('finished.data.0.kind', 'task')
        ->assertJsonPath('finished.data.0.label', 'COUNTER usage aggregation')
        ->assertJsonPath('finished.data.0.duration_seconds', 180)
        ->assertJsonPath('types.*.label', ['COUNTER usage aggregation', 'Database dump', 'Other']);
    $this->getJson('/logs/background-jobs?type=other')->assertOk()
        ->assertJsonPath('finished.data.0.label', 'Reports Send Summary');
});

it('gives combined entries a number of jobs but no duration', function (): void {
    overviewJobEntry([
        'kind' => BackgroundJobKind::AGGREGATE, 'type' => 'igsn_publication_check', 'job_uuid' => null,
        'group_type' => 'igsn_publication_check', 'group_id' => '2026-12-24T09', 'processed' => 134,
    ]);

    $this->getJson('/logs/background-jobs')->assertOk()
        ->assertJsonPath('finished.data.0.kind', 'aggregate')
        ->assertJsonPath('finished.data.0.processed', 134)
        ->assertJsonPath('finished.data.0.duration_seconds', null);
});

it('reports whether jobs are recorded and for how long', function (): void {
    config(['background_jobs.enabled' => false, 'background_jobs.retention_days' => 14]);

    $this->getJson('/logs/background-jobs')->assertOk()
        ->assertJsonPath('enabled', false)
        ->assertJsonPath('retention_days', 14);
});

it('reads the log files only for the tab that shows them', function (string $tab): void {
    withoutVite();
    overviewJobEntry(['status' => BackgroundJobStatus::RUNNING]);
    $this->partialMock(LogService::class)->shouldNotReceive('getLogs');

    $this->get("/logs?tab={$tab}&level=error&search=timeout")->assertOk()->assertInertia(fn ($page) => $page
        ->component('Logs/Index')
        ->where('tab', $tab)
        ->where('logs', null)
        ->where('pagination', null)
        ->where('active_background_jobs', 1)
        ->where('filters.level', 'error')
        ->where('filters.search', 'timeout'));
})->with(['jobs', 'system']);

it('opens the log entries for links without a known tab', function (string $query): void {
    withoutVite();

    $this->get("/logs{$query}")->assertOk()->assertInertia(fn ($page) => $page
        ->where('tab', 'logs')
        ->has('logs')
        ->has('pagination.total')
        ->where('active_background_jobs', 0));
})->with(['', '?level=info', '?tab=unknown', '?tab[]=jobs']);

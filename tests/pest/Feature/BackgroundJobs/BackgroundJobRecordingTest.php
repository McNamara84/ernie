<?php

declare(strict_types=1);

use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Jobs\VerifyIgsnPublicationJob;
use App\Models\BackgroundJobRecord;
use App\Models\User;
use App\Support\BackgroundJobs\BackgroundJobContext;
use App\Support\BackgroundJobs\BackgroundJobGuard;
use Illuminate\Database\DeadlockException;
use Illuminate\Database\QueryException;
use Illuminate\Queue\Events\JobFailed;
use Illuminate\Queue\Events\JobProcessing;
use Illuminate\Queue\Events\JobReleased;
use Illuminate\Queue\Events\JobRetryRequested;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Schema;
use Tests\Fixtures\BackgroundJobs\EncryptedProbeJob;
use Tests\Fixtures\BackgroundJobs\ProbeJob;
use Tests\Fixtures\BackgroundJobs\ProbeMail;

beforeEach(function (): void {
    config(['queue.default' => 'database', 'queue.connections.database.after_commit' => false, 'mail.default' => 'array']);
    ProbeJob::$handler = null;
    $this->travelTo(now()->startOfSecond());
});

afterEach(function (): void {
    ProbeJob::$handler = null;
});

function workNextJob(): void
{
    Artisan::call('queue:work', ['connection' => 'database', '--once' => true, '--sleep' => 0, '--tries' => 1]);
}

it('follows a job from the queue to its completion', function (): void {
    $user = User::factory()->create();
    $this->actingAs($user);

    ProbeJob::dispatch();

    $record = BackgroundJobRecord::sole();
    expect($record->status)->toBe(BackgroundJobStatus::QUEUED)
        ->and($record->kind)->toBe(BackgroundJobKind::QUEUE)
        ->and($record->type)->toBe('other')
        ->and($record->name)->toBe(ProbeJob::class)
        ->and($record->connection_name)->toBe('database')
        ->and($record->queue)->toBe('default')
        ->and($record->queue_job_id)->toBe((int) DB::table('jobs')->value('id'))
        ->and($record->max_tries)->toBe(2)
        ->and($record->context)->toBe(['probe' => 'visible'])
        ->and($record->initiatedBy?->is($user))->toBeTrue()
        ->and($record->queued_at->equalTo(now()))->toBeTrue()
        ->and($record->started_at)->toBeNull();

    $this->travel(30)->seconds();
    $during = null;
    ProbeJob::$handler = function () use (&$during): void {
        $during = BackgroundJobRecord::sole();
        $this->travel(5)->seconds();
    };
    workNextJob();

    expect($during->status)->toBe(BackgroundJobStatus::RUNNING)
        ->and($during->attempts)->toBe(1);
    $record->refresh();
    expect($record->status)->toBe(BackgroundJobStatus::COMPLETED)
        ->and((int) $record->queued_at->diffInSeconds($record->started_at))->toBe(30)
        ->and((int) $record->started_at->diffInSeconds($record->finished_at))->toBe(5)
        ->and($record->error_message)->toBeNull();
});

it('creates the entry in the worker when the queued event was missed', function (): void {
    ProbeJob::dispatch();
    BackgroundJobRecord::query()->delete();

    workNextJob();

    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::COMPLETED)
        ->context->toBe(['probe' => 'visible'])
        ->queued_at->not->toBeNull();
});

it('returns a released job to the queue and keeps one entry', function (): void {
    ProbeJob::$handler = static fn (ProbeJob $job) => $job->attempts() === 1 ? $job->release() : null;
    ProbeJob::dispatch();

    workNextJob();
    $record = BackgroundJobRecord::sole();
    expect($record->status)->toBe(BackgroundJobStatus::QUEUED)
        ->and($record->queue_job_id)->toBeNull()
        ->and($record->finished_at)->toBeNull();

    workNextJob();
    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::COMPLETED)
        ->attempts->toBe(2);
});

it('shows the reason between two attempts and after the final failure', function (): void {
    ProbeJob::$handler = static fn () => throw new RuntimeException('Service unavailable');
    ProbeJob::dispatch();

    workNextJob();
    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::QUEUED)
        ->error_message->toBe('Service unavailable');

    workNextJob();
    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::FAILED)
        ->attempts->toBe(2)
        ->error_class->toBe(RuntimeException::class)
        ->error_message->toBe('Service unavailable')
        ->finished_at->not->toBeNull();
});

it('does not report a manually failed job as completed', function (): void {
    ProbeJob::$handler = static fn (ProbeJob $job) => $job->fail(new RuntimeException('Rejected'));
    ProbeJob::dispatch();

    workNextJob();

    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::FAILED)
        ->error_message->toBe('Rejected');
});

it('records a reported failure of a job that returns normally', function (): void {
    ProbeJob::$handler = static fn () => app(BackgroundJobContext::class)->reportFailure('Command exited with code 1');
    ProbeJob::dispatch();
    workNextJob();
    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::FAILED)
        ->error_message->toBe('Command exited with code 1');

    // The report must not leak into the next job of the same worker.
    ProbeJob::$handler = null;
    ProbeJob::dispatch();
    workNextJob();
    expect(BackgroundJobRecord::query()->latest('id')->first()->status)->toBe(BackgroundJobStatus::COMPLETED);
});

it('reuses the entry when a failed job is retried', function (): void {
    ProbeJob::$handler = static fn (ProbeJob $job) => $job->fail(new RuntimeException('Rejected'));
    ProbeJob::dispatch();
    workNextJob();
    $uuid = BackgroundJobRecord::sole()->job_uuid;

    Artisan::call('queue:retry', ['id' => [$uuid]]);
    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::QUEUED)
        ->error_message->toBeNull()
        ->started_at->toBeNull()
        ->finished_at->toBeNull();

    ProbeJob::$handler = null;
    workNextJob();
    expect(BackgroundJobRecord::sole())
        ->job_uuid->toBe($uuid)
        ->status->toBe(BackgroundJobStatus::COMPLETED);
});

it('stores progress at intervals and always the last step', function (): void {
    $stored = [];
    ProbeJob::$handler = static function () use (&$stored): void {
        foreach ([1, 2, 3] as $step) {
            app(BackgroundJobContext::class)->reportProgress($step, 3, "Step {$step}");
            $stored[] = BackgroundJobRecord::sole()->processed;
        }
    };
    ProbeJob::dispatch();
    workNextJob();

    expect($stored)->toBe([1, 1, 3])
        ->and(BackgroundJobRecord::sole())
        ->total->toBe(3)
        ->progress_message->toBe('Step 3');
});

it('keeps the outer job active while it runs a synchronous job', function (): void {
    ProbeJob::$handler = static function (): void {
        ProbeJob::$handler = null;
        ProbeJob::dispatchSync();
        app(BackgroundJobContext::class)->reportFailure('Outer failure');
    };
    ProbeJob::dispatch();
    workNextJob();

    expect(BackgroundJobRecord::sole()->error_message)->toBe('Outer failure');
});

it('ignores synchronous jobs', function (): void {
    config(['queue.default' => 'sync']);
    ProbeJob::dispatch();
    ProbeJob::dispatchSync();

    expect(BackgroundJobRecord::count())->toBe(0);
});

it('counts frequent jobs per hour but keeps every failure', function (): void {
    config(['datacite.test_mode' => true]);
    $this->travelTo(now()->startOfHour());
    foreach ([1, 2, 3] as $id) {
        VerifyIgsnPublicationJob::dispatch($id)->onQueue('default');
        workNextJob();
    }
    expect(BackgroundJobRecord::sole())
        ->kind->toBe(BackgroundJobKind::AGGREGATE)
        ->type->toBe('igsn_publication_check')
        ->status->toBe(BackgroundJobStatus::COMPLETED)
        ->processed->toBe(3);

    $this->travel(1)->hours();
    VerifyIgsnPublicationJob::dispatch(4)->onQueue('default');
    workNextJob();
    expect(BackgroundJobRecord::query()->orderBy('id')->pluck('processed')->all())->toBe([3, 1]);

    VerifyIgsnPublicationJob::dispatch(5)->onQueue('default');
    DB::table('jobs')->update(['attempts' => 12]);
    workNextJob();
    $failure = BackgroundJobRecord::query()->whereNotNull('job_uuid')->sole();
    expect($failure->status)->toBe(BackgroundJobStatus::FAILED)
        ->and($failure->group_id)->toBeNull();

    Artisan::call('queue:retry', ['id' => [$failure->job_uuid]]);
    workNextJob();
    expect($failure->refresh()->status)->toBe(BackgroundJobStatus::COMPLETED)
        ->and(BackgroundJobRecord::query()->whereNotNull('group_id')->sum('processed'))->toEqual(4);
});

it('stores neither recipients nor contents of queued mail', function (): void {
    Mail::to('recipient@example.org')->queue(new ProbeMail);
    workNextJob();

    $record = BackgroundJobRecord::sole();
    expect($record->type)->toBe('mail')
        ->and($record->name)->toBe(ProbeMail::class)
        ->and($record->status)->toBe(BackgroundJobStatus::COMPLETED)
        ->and(json_encode($record->getAttributes()))->not->toContain('recipient@example.org')
        ->not->toContain('Confidential');
});

it('stores no arguments and redacts personal data in errors', function (): void {
    ProbeJob::$handler = static fn (ProbeJob $job) => $job->fail(new RuntimeException(sprintf('No mailbox for %s, password=%s', $job->secret, 'example-value')));
    ProbeJob::dispatch();
    workNextJob();

    $stored = json_encode(BackgroundJobRecord::sole()->getAttributes());
    expect($stored)->not->toContain('curator@example.org')
        ->not->toContain('example-value')
        ->toContain('No mailbox for');
});

it('stores only the error class of an encrypted job', function (): void {
    ProbeJob::$handler = static fn (ProbeJob $job) => $job->fail(new RuntimeException('Protected detail'));
    EncryptedProbeJob::dispatch();
    workNextJob();

    expect(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::FAILED)
        ->error_class->toBe(RuntimeException::class)
        ->error_message->toBeNull();
});

it('rolls back together with the business transaction', function (): void {
    DB::beginTransaction();
    ProbeJob::dispatch();
    expect(BackgroundJobRecord::count())->toBe(1);
    DB::rollBack();

    expect(DB::table('jobs')->count())->toBe(0)
        ->and(BackgroundJobRecord::count())->toBe(0);
});

it('never affects a job when the history is unavailable', function (): void {
    Schema::drop('background_job_records');
    Log::spy();
    $handled = 0;
    ProbeJob::$handler = static function () use (&$handled): void {
        app(BackgroundJobContext::class)->reportProgress(1, 2);
        $handled++;
    };

    ProbeJob::dispatch();
    workNextJob();

    expect($handled)->toBe(1)
        ->and(DB::table('jobs')->count())->toBe(0)
        ->and(DB::table('failed_jobs')->count())->toBe(0);
    Log::shouldHaveReceived('warning')->with('A background job could not be recorded.', Mockery::on(
        static fn (array $context): bool => $context['exception'] === QueryException::class,
    ))->once();
});

it('does not hide a deadlock from the surrounding transaction', function (Throwable $deadlock): void {
    expect(DB::transactionLevel())->toBeGreaterThan(0)
        ->and(fn () => app(BackgroundJobGuard::class)->run(static fn () => throw $deadlock))->toThrow($deadlock::class);
})->with([
    'nested transaction' => fn () => new DeadlockException('Deadlock found'),
    'query' => fn () => new QueryException('mysql', 'update', [], new class('Deadlock found') extends PDOException
    {
        protected $code = '40001';
    }),
]);

it('ignores queue jobs without an ID', function (): void {
    $payload = json_encode(['displayName' => 'Raw', 'job' => 'Raw', 'data' => []]);
    Queue::connection('database')->pushRaw($payload);
    $job = Queue::connection('database')->pop();
    expect($job->uuid())->toBeNull();

    event(new JobProcessing('database', $job));
    event(new JobReleased('database', $job));
    event(new JobFailed('database', $job, new RuntimeException('Failed')));
    event(new JobRetryRequested((object) ['payload' => $payload]));

    expect(BackgroundJobRecord::count())->toBe(0);
});

it('records nothing while the history is disabled', function (): void {
    config(['background_jobs.enabled' => false]);
    $handled = false;
    ProbeJob::$handler = static function () use (&$handled): void {
        $handled = true;
    };
    ProbeJob::dispatch();
    workNextJob();

    expect($handled)->toBeTrue()
        ->and(BackgroundJobRecord::count())->toBe(0);
});

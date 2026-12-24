<?php

declare(strict_types=1);

namespace App\Services\BackgroundJobs;

use App\Contracts\DescribesBackgroundJob;
use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Models\BackgroundJobRecord;
use App\Support\BackgroundJobs\BackgroundJobContext;
use App\Support\BackgroundJobs\BackgroundJobErrorSanitizer;
use App\Support\BackgroundJobs\BackgroundJobGuard;
use App\Support\BackgroundJobs\BackgroundJobRegistry;
use App\Support\BackgroundJobs\BackgroundJobType;
use App\Support\BackgroundJobs\BackgroundRunSnapshot;
use Illuminate\Contracts\Queue\Job;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Queue\Events\JobAttempted;
use Illuminate\Queue\Events\JobFailed;
use Illuminate\Queue\Events\JobProcessed;
use Illuminate\Queue\Events\JobProcessing;
use Illuminate\Queue\Events\JobQueued;
use Illuminate\Queue\Events\JobReleased;
use Illuminate\Queue\Events\JobReleasedAfterException;
use Illuminate\Queue\Events\JobRetryRequested;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Mirrors queue events and run states into the background job history.
 */
final readonly class BackgroundJobRecorderService
{
    private const string PAYLOAD_KEY = 'backgroundJob';

    public function __construct(
        private BackgroundJobRegistry $registry,
        private BackgroundJobContext $context,
        private BackgroundJobGuard $guard,
        private BackgroundJobErrorSanitizer $errors,
    ) {}

    /**
     * Add the subject and the initiator to a queue payload while the job object
     * is still available. The worker then needs neither to unserialize nor to
     * decrypt the job.
     *
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>
     */
    public function describe(array $payload): array
    {
        $data = $payload['data'] ?? null;
        $job = is_array($data) ? ($data['command'] ?? null) : null;
        $details = array_filter([
            'context' => $job instanceof DescribesBackgroundJob ? $job->backgroundJobContext() : null,
            'initiatedBy' => Auth::hasUser() ? Auth::id() : null,
        ]);

        return $details === [] ? [] : [self::PAYLOAD_KEY => $details];
    }

    public function queued(JobQueued $event): void
    {
        $this->guard->run(function () use ($event): void {
            $payload = $event->payload();
            $type = $this->registry->forPayload($payload);
            $uuid = $payload['uuid'] ?? null;
            if ($type->kind !== BackgroundJobKind::QUEUE || ! is_string($uuid)) {
                return;
            }

            $record = new BackgroundJobRecord([
                'job_uuid' => $uuid,
                ...$this->identity($type, $payload, $event->connectionName, $event->queue),
                'queue_job_id' => is_numeric($event->id) ? (int) $event->id : null,
                'status' => BackgroundJobStatus::QUEUED,
            ]);
            $record->updateTimestamps();
            // A fast worker may already have created the entry.
            BackgroundJobRecord::query()->insertOrIgnore([$record->getAttributes()]);
        });
    }

    public function started(JobProcessing $event): void
    {
        if ($this->isSynchronous($event->connectionName)) {
            return;
        }

        $job = $event->job;
        $payload = $job->payload();
        $type = $this->registry->forPayload($payload);
        $uuid = $job->uuid();

        if ($type->kind === BackgroundJobKind::RUN) {
            $this->markRunStarted($type, $payload);
        }
        if ($type->kind !== BackgroundJobKind::QUEUE || $uuid === null) {
            return;
        }

        $this->context->begin($uuid);
        $this->guard->run(function () use ($event, $job, $payload, $type, $uuid): void {
            $record = $this->recordFor($uuid, $type, $payload, $event->connectionName, $job->getQueue());
            $record->fill([
                'status' => BackgroundJobStatus::RUNNING,
                'attempts' => $job->attempts(),
                'queue_job_id' => $this->queueJobId($job),
                'started_at' => $record->started_at ?? now(),
                'finished_at' => null,
                'error_class' => null,
                'error_message' => null,
                'last_seen_at' => now(),
            ])->save();
        });
    }

    public function processed(JobProcessed $event): void
    {
        // Laravel raises this event for released and manually failed jobs as well.
        if ($this->isSynchronous($event->connectionName) || $event->job->isReleased() || $event->job->hasFailed()) {
            return;
        }

        $payload = $event->job->payload();
        $type = $this->registry->forPayload($payload);
        $uuid = $event->job->uuid();

        if ($type->kind === BackgroundJobKind::RUN) {
            $this->syncDescribedRun($type, $payload);

            return;
        }

        $failure = $this->context->failure();
        $status = match (true) {
            $this->context->wasCancelled() => BackgroundJobStatus::CANCELLED,
            $failure !== null => BackgroundJobStatus::FAILED,
            default => BackgroundJobStatus::COMPLETED,
        };
        $this->guard->run(function () use ($type, $uuid, $status, $failure): void {
            $updated = $uuid === null ? 0 : BackgroundJobRecord::query()->where('job_uuid', $uuid)->update([
                'status' => $status,
                'error_class' => null,
                'error_message' => $failure,
                'finished_at' => now(),
                'last_seen_at' => now(),
            ]);

            // Aggregated jobs only have their own entry after a failure.
            if ($updated === 0 && $type->kind === BackgroundJobKind::AGGREGATE) {
                $this->countAggregate($type);
            }
        });
    }

    public function released(JobReleased|JobReleasedAfterException $event): void
    {
        $uuid = $event->job->uuid();
        if ($uuid === null) {
            return;
        }

        $exception = $event instanceof JobReleasedAfterException ? $event->exception : null;
        $this->guard->run(function () use ($event, $uuid, $exception): void {
            BackgroundJobRecord::query()->where('job_uuid', $uuid)->update([
                'status' => BackgroundJobStatus::QUEUED,
                // The database driver inserts the released job under a new ID.
                'queue_job_id' => null,
                'error_class' => $exception === null ? null : $exception::class,
                'error_message' => $this->errorMessage($exception, $event->job->payload()),
                'last_seen_at' => now(),
            ]);
        });
    }

    public function failed(JobFailed $event): void
    {
        if ($this->isSynchronous($event->connectionName)) {
            return;
        }

        $job = $event->job;
        $payload = $job->payload();
        $type = $this->registry->forPayload($payload);
        $uuid = $job->uuid();

        if ($type->kind === BackgroundJobKind::RUN) {
            $this->syncDescribedRun($type, $payload);

            return;
        }
        if ($uuid === null) {
            return;
        }

        $this->guard->run(function () use ($event, $job, $payload, $type, $uuid): void {
            $this->recordFor($uuid, $type, $payload, $event->connectionName, $job->getQueue())->fill([
                'status' => BackgroundJobStatus::FAILED,
                'attempts' => $job->attempts(),
                'error_class' => $event->exception::class,
                'error_message' => $this->errorMessage($event->exception, $payload),
                'finished_at' => now(),
                'last_seen_at' => now(),
            ])->save();
        });
    }

    public function attempted(JobAttempted $event): void
    {
        // A synchronous job inside a worker job must not end the outer context.
        if (! $this->isSynchronous($event->connectionName)) {
            $this->context->end();
        }
    }

    public function retryRequested(JobRetryRequested $event): void
    {
        $this->guard->run(static function () use ($event): void {
            $uuid = $event->payload()['uuid'] ?? null;
            if (! is_string($uuid)) {
                return;
            }

            BackgroundJobRecord::query()->where('job_uuid', $uuid)->update([
                'status' => BackgroundJobStatus::QUEUED,
                'attempts' => 0,
                'queue_job_id' => null,
                'processed' => null,
                'total' => null,
                'progress_message' => null,
                'error_class' => null,
                'error_message' => null,
                'queued_at' => now(),
                'started_at' => null,
                'finished_at' => null,
                'last_seen_at' => now(),
            ]);
        });
    }

    public function syncRun(Model $run): void
    {
        $this->guard->run(function () use ($run): void {
            $snapshot = BackgroundRunSnapshot::from($run);
            if ($snapshot === null) {
                return;
            }

            $record = BackgroundJobRecord::query()->firstOrCreate(
                ['group_type' => $snapshot->type, 'group_id' => $snapshot->id],
                [
                    'kind' => BackgroundJobKind::RUN,
                    'type' => $snapshot->type,
                    'name' => $run::class,
                    'status' => $snapshot->status,
                    'initiated_by_user_id' => $snapshot->initiatedBy,
                    'queued_at' => $snapshot->queuedAt ?? now(),
                    'last_seen_at' => now(),
                ],
            );
            $record->fill([
                'status' => $snapshot->status,
                'processed' => $snapshot->processed,
                'total' => $snapshot->total,
                'failed_items' => $snapshot->failedItems,
                'progress_message' => $snapshot->shortMessage(),
                'error_message' => $this->errors->message($snapshot->error),
                'controlled_by_user_id' => $snapshot->controlledBy,
                'started_at' => $snapshot->startedAt ?? $record->started_at
                    ?? ($snapshot->status === BackgroundJobStatus::RUNNING ? now() : null),
                'finished_at' => $snapshot->status->isTerminal()
                    ? ($snapshot->finishedAt ?? $record->finished_at ?? now())
                    : null,
            ]);

            if ($record->isDirty()) {
                $record->last_seen_at = now();
                $record->save();
            }
        });
    }

    /** @param array<array-key, mixed> $payload */
    private function markRunStarted(BackgroundJobType $type, array $payload): void
    {
        $runId = $this->runId($payload);
        if ($runId === null) {
            return;
        }

        $this->guard->run(static function () use ($type, $runId): void {
            BackgroundJobRecord::query()->where('group_type', $type->key)->where('group_id', $runId)
                ->where('status', BackgroundJobStatus::QUEUED)
                ->update(['status' => BackgroundJobStatus::RUNNING, 'started_at' => now(), 'last_seen_at' => now()]);
        });
    }

    /**
     * Runs without a status column are described by their job, because no model
     * event announces their progress.
     *
     * @param  array<array-key, mixed>  $payload
     */
    private function syncDescribedRun(BackgroundJobType $type, array $payload): void
    {
        $runId = $this->runId($payload);
        $model = BackgroundRunSnapshot::MODELS[$type->key] ?? null;
        if ($runId === null || $model === null) {
            return;
        }

        $this->guard->run(function () use ($model, $runId): void {
            $run = $model::query()->find($runId);
            if ($run instanceof Model) {
                $this->syncRun($run);
            }
        });
    }

    private function countAggregate(BackgroundJobType $type): void
    {
        $now = now();
        $record = new BackgroundJobRecord([
            'kind' => BackgroundJobKind::AGGREGATE,
            'type' => $type->key,
            'name' => $type->label,
            'group_type' => $type->key,
            'group_id' => $now->copy()->utc()->format('Y-m-d\TH'),
            'status' => BackgroundJobStatus::COMPLETED,
            'processed' => 1,
            'queued_at' => $now,
            'started_at' => $now,
            'finished_at' => $now,
            'last_seen_at' => $now,
        ]);
        $record->updateTimestamps();

        BackgroundJobRecord::query()->upsert([$record->getAttributes()], ['group_type', 'group_id'], [
            'processed' => DB::raw('background_job_records.processed + 1'),
            'finished_at',
            'last_seen_at',
            'updated_at',
        ]);
    }

    /** @param array<array-key, mixed> $payload */
    private function recordFor(string $uuid, BackgroundJobType $type, array $payload, string $connection, ?string $queue): BackgroundJobRecord
    {
        return BackgroundJobRecord::query()->firstOrCreate(
            ['job_uuid' => $uuid],
            [...$this->identity($type, $payload, $connection, $queue), 'status' => BackgroundJobStatus::QUEUED],
        );
    }

    /**
     * @param  array<array-key, mixed>  $payload
     * @return array<string, mixed>
     */
    private function identity(BackgroundJobType $type, array $payload, string $connection, ?string $queue): array
    {
        $details = $payload[self::PAYLOAD_KEY] ?? null;
        $details = is_array($details) ? $details : [];
        $queuedAt = $payload['createdAt'] ?? null;
        $maxTries = $payload['maxTries'] ?? null;

        return [
            'kind' => $type->kind,
            'type' => $type->key,
            'name' => Str::limit((string) ($payload['displayName'] ?? $type->label), 250, '…'),
            'connection_name' => $connection,
            'queue' => $queue ?? config("queue.connections.{$connection}.queue"),
            'max_tries' => is_numeric($maxTries) ? (int) $maxTries : null,
            'context' => is_array($details['context'] ?? null) ? $details['context'] : null,
            'initiated_by_user_id' => is_numeric($details['initiatedBy'] ?? null) ? (int) $details['initiatedBy'] : null,
            'queued_at' => is_numeric($queuedAt) ? Carbon::createFromTimestamp((int) $queuedAt, 'UTC') : now(),
            'last_seen_at' => now(),
        ];
    }

    /** @param array<array-key, mixed> $payload */
    private function runId(array $payload): ?string
    {
        $details = $payload[self::PAYLOAD_KEY] ?? null;
        $context = is_array($details) ? ($details['context'] ?? null) : null;
        $runId = is_array($context) ? ($context['run_id'] ?? null) : null;

        return is_string($runId) ? $runId : null;
    }

    /** @param array<array-key, mixed> $payload */
    private function errorMessage(?\Throwable $exception, array $payload): ?string
    {
        $data = $payload['data'] ?? null;
        $command = is_array($data) ? ($data['command'] ?? null) : null;
        // The message of an encrypted job may repeat what the encryption protects.
        $encrypted = is_string($command) && ! str_starts_with($command, 'O:');

        return $exception === null || $encrypted ? null : $this->errors->exception($exception);
    }

    private function queueJobId(Job $job): ?int
    {
        $id = $job->getJobId();

        return is_numeric($id) ? (int) $id : null;
    }

    private function isSynchronous(string $connection): bool
    {
        return config("queue.connections.{$connection}.driver", 'sync') === 'sync';
    }
}

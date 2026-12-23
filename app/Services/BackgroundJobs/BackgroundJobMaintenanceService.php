<?php

declare(strict_types=1);

namespace App\Services\BackgroundJobs;

use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Models\AssessmentRun;
use App\Models\BackgroundJobRecord;
use App\Models\DataCiteUrlUpdateRun;
use App\Models\IgsnCsvImport;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\IgsnRegistrationRun;
use App\Support\BackgroundJobs\BackgroundRunSnapshot;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

/**
 * Corrects entries that missed an event and removes expired history.
 */
final readonly class BackgroundJobMaintenanceService
{
    private const int CHUNK_SIZE = 100;

    public function __construct(private BackgroundJobRecorderService $recorder) {}

    /** @return int Number of entries that were marked as interrupted. */
    public function reconcile(): int
    {
        return $this->interruptLostJobs() + $this->synchronizeRuns();
    }

    public function prune(): int
    {
        $cutoff = now()->subDays(max(1, (int) config('background_jobs.retention_days', 30)));

        return BackgroundJobRecord::query()
            ->where('finished_at', '<', $cutoff)
            ->whereNotIn('status', BackgroundJobStatus::activeCases())
            ->delete();
    }

    private function interruptLostJobs(): int
    {
        $interrupted = 0;
        BackgroundJobRecord::query()
            ->active()
            ->where('kind', '!=', BackgroundJobKind::RUN)
            ->where('last_seen_at', '<', now()->subSeconds((int) config('background_jobs.interrupted_after_seconds', 300)))
            ->chunkById(self::CHUNK_SIZE, function ($records) use (&$interrupted): void {
                foreach ($records as $record) {
                    if (! $this->queueJobExists($record)) {
                        $interrupted += $this->interrupt($record);
                    }
                }
            });

        return $interrupted;
    }

    private function synchronizeRuns(): int
    {
        // Includes runs that were already active when the history was introduced.
        foreach ($this->activeRuns() as $query) {
            $query->chunkById(self::CHUNK_SIZE, function ($runs): void {
                foreach ($runs as $run) {
                    $this->recorder->syncRun($run);
                }
            });
        }

        $interrupted = 0;
        BackgroundJobRecord::query()
            ->active()
            ->where('kind', BackgroundJobKind::RUN)
            ->chunkById(self::CHUNK_SIZE, function ($records) use (&$interrupted): void {
                foreach ($records as $record) {
                    $model = BackgroundRunSnapshot::MODELS[$record->group_type ?? ''] ?? null;
                    $run = $model === null ? null : $model::query()->find($record->group_id);
                    if ($run instanceof Model) {
                        $this->recorder->syncRun($run);
                    } else {
                        // The run was deleted while it was still active.
                        $interrupted += $this->interrupt($record);
                    }
                }
            });

        return $interrupted;
    }

    /** @return list<Builder<covariant Model>> */
    private function activeRuns(): array
    {
        return [
            AssessmentRun::query()->active(),
            DataCiteUrlUpdateRun::query()->active(),
            IgsnRegistrationRun::query()->active(),
            IgsnCsvImport::query()->whereNotIn('status', ['completed', 'failed']),
            IgsnLandingPageSetupRun::query()->whereHas('items', static fn (Builder $items) => $items->where('status', 'pending')),
        ];
    }

    private function interrupt(BackgroundJobRecord $record): int
    {
        // The job may have finished since it was read.
        return BackgroundJobRecord::query()->whereKey($record->id)->active()->update([
            'status' => BackgroundJobStatus::INTERRUPTED,
            'finished_at' => now(),
        ]);
    }

    private function queueJobExists(BackgroundJobRecord $record): bool
    {
        $connection = config("queue.connections.{$record->connection_name}");
        if (! is_array($connection) || ($connection['driver'] ?? null) !== 'database') {
            // Without the queue table there is no evidence that the job is gone.
            return true;
        }

        $jobs = DB::connection($connection['connection'] ?? null)->table($connection['table'] ?? 'jobs');
        if ($record->queue_job_id !== null && $jobs->clone()->where('id', $record->queue_job_id)->exists()) {
            return true;
        }

        // A released job has a new ID, but keeps its UUID.
        return $jobs->where('queue', $record->queue)
            ->where('payload', 'like', '%"uuid":"'.$record->job_uuid.'"%')
            ->exists();
    }
}

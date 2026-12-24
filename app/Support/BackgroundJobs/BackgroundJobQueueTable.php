<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Models\BackgroundJobRecord;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/** Finds the queue row that belongs to a history entry. */
final class BackgroundJobQueueTable
{
    /** Returns null if the queue does not use a database table. */
    public function query(BackgroundJobRecord $record): ?Builder
    {
        $connection = config("queue.connections.{$record->connection_name}");

        return is_array($connection) && ($connection['driver'] ?? null) === 'database'
            ? DB::connection($connection['connection'] ?? null)->table($connection['table'] ?? 'jobs')
            : null;
    }

    public function rowId(BackgroundJobRecord $record): ?int
    {
        $jobs = $this->query($record);
        if ($jobs === null || $record->job_uuid === null) {
            return null;
        }
        $jobs->where('payload', 'like', '%"uuid":"'.$record->job_uuid.'"%');

        $id = $record->queue_job_id === null ? null : $jobs->clone()->where('id', $record->queue_job_id)->value('id');
        // A released job has a new ID, but keeps its UUID.
        $id ??= $jobs->where('queue', $record->queue)->value('id');

        return $id === null ? null : (int) $id;
    }
}

<?php

declare(strict_types=1);

namespace App\Models;

use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * History of background work. Never stores job payloads, recipients or stack traces.
 *
 * @property int $id
 * @property BackgroundJobKind $kind
 * @property string $type
 * @property string $name
 * @property string|null $job_uuid
 * @property string|null $group_type
 * @property string|null $group_id
 * @property string|null $connection_name
 * @property string|null $queue
 * @property int|null $queue_job_id
 * @property BackgroundJobStatus $status
 * @property int $attempts
 * @property int|null $max_tries
 * @property int|null $processed
 * @property int|null $total
 * @property int|null $failed_items
 * @property string|null $progress_message
 * @property array<string, scalar>|null $context
 * @property string|null $error_class
 * @property string|null $error_message
 * @property int|null $initiated_by_user_id
 * @property int|null $controlled_by_user_id
 * @property Carbon|null $queued_at
 * @property Carbon|null $started_at
 * @property Carbon|null $finished_at
 * @property Carbon|null $last_seen_at
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 * @property-read User|null $initiatedBy
 * @property-read User|null $controlledBy
 */
#[Fillable([
    'kind',
    'type',
    'name',
    'job_uuid',
    'group_type',
    'group_id',
    'connection_name',
    'queue',
    'queue_job_id',
    'status',
    'attempts',
    'max_tries',
    'processed',
    'total',
    'failed_items',
    'progress_message',
    'context',
    'error_class',
    'error_message',
    'initiated_by_user_id',
    'controlled_by_user_id',
    'queued_at',
    'started_at',
    'finished_at',
    'last_seen_at',
])]
class BackgroundJobRecord extends Model
{
    /** @return array<string, string> */
    protected function casts(): array
    {
        return [
            'kind' => BackgroundJobKind::class,
            'status' => BackgroundJobStatus::class,
            'queue_job_id' => 'integer',
            'attempts' => 'integer',
            'max_tries' => 'integer',
            'processed' => 'integer',
            'total' => 'integer',
            'failed_items' => 'integer',
            'context' => 'array',
            'queued_at' => 'datetime',
            'started_at' => 'datetime',
            'finished_at' => 'datetime',
            'last_seen_at' => 'datetime',
        ];
    }

    /** @return BelongsTo<User, $this> */
    public function initiatedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'initiated_by_user_id');
    }

    /** @return BelongsTo<User, $this> */
    public function controlledBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'controlled_by_user_id');
    }

    /**
     * @param  Builder<static>  $query
     * @return Builder<static>
     */
    public function scopeActive(Builder $query): Builder
    {
        return $query->whereIn('status', BackgroundJobStatus::activeCases());
    }
}

<?php

declare(strict_types=1);

namespace App\Services\BackgroundJobs;

use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Models\BackgroundJobRecord;
use App\Models\PidSetting;
use App\Models\ThesaurusSetting;
use App\Services\Assistance\AssistantRegistrar;
use App\Support\BackgroundJobs\BackgroundJobRegistry;
use App\Support\BackgroundJobs\BackgroundRunSnapshot;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Presents the background job history on the Logs page.
 *
 * @phpstan-type Entry array{
 *     id: int,
 *     kind: string,
 *     label: string,
 *     subject: string|null,
 *     status: string,
 *     attempts: int,
 *     max_tries: int|null,
 *     processed: int|null,
 *     total: int|null,
 *     failed_items: int|null,
 *     message: string|null,
 *     error: string|null,
 *     queued_at: string|null,
 *     started_at: string|null,
 *     finished_at: string|null,
 *     duration_seconds: int|null,
 *     initiated_by: string|null,
 *     url: string|null
 * }
 */
final readonly class BackgroundJobOverviewService
{
    private const int ACTIVE_LIMIT = 50;

    private const int PER_PAGE = 25;

    /** Route name of the page that shows the result of a job type. */
    private const array ROUTES = [
        'assessment' => 'assessment',
        'datacite_url_update' => 'resources',
        'igsn_registration' => 'igsns.index',
        'igsn_csv_import' => 'igsns.index',
        'igsn_landing_page_setup' => 'igsns.index',
        'discover_relations' => 'assistance',
        'discover_orcids' => 'assistance',
        'discover_rors' => 'assistance',
        'discover_suggestions' => 'assistance',
        'thesaurus_update' => 'data-editor-settings',
        'pid_update' => 'data-editor-settings',
        'database_dump' => 'database.index',
    ];

    public function __construct(
        private BackgroundJobRegistry $registry,
        private AssistantRegistrar $assistants,
    ) {}

    public function activeCount(): int
    {
        return BackgroundJobRecord::query()->active()->count();
    }

    /**
     * @return array{
     *     enabled: bool,
     *     retention_days: int,
     *     active: array{total: int, jobs: list<Entry>},
     *     waiting: list<array{queue: string, count: int, oldest_seconds: int}>,
     *     finished: array{data: list<Entry>, current_page: int, last_page: int, total: int},
     *     types: list<array{value: string, label: string}>
     * }
     */
    public function overview(?BackgroundJobStatus $status, ?string $type, int $page): array
    {
        $active = BackgroundJobRecord::query()
            ->active()
            ->with('initiatedBy:id,name')
            ->orderByRaw("case status when 'queued' then 2 when 'paused' then 1 else 0 end")
            ->orderBy('queued_at')
            ->orderBy('id')
            ->limit(self::ACTIVE_LIMIT)
            ->get();
        $this->applyLiveProgress($active);

        $history = BackgroundJobRecord::query()
            ->whereIn('status', $status === null ? BackgroundJobStatus::terminalCases() : [$status])
            ->when($type !== null, static fn ($query) => $query->where('type', $type));
        $total = $history->count();
        $lastPage = max(1, (int) ceil($total / self::PER_PAGE));
        // The history shrinks while a page is open, so an old page number is valid input.
        $page = min($page, $lastPage);
        $finished = $history
            ->with('initiatedBy:id,name')
            ->orderByDesc('finished_at')
            ->orderByDesc('id')
            ->forPage($page, self::PER_PAGE)
            ->get();

        $subjects = $this->subjectNames($active->concat($finished));
        $present = fn (BackgroundJobRecord $record): array => $this->present($record, $subjects);

        return [
            'enabled' => (bool) config('background_jobs.enabled'),
            'retention_days' => max(1, (int) config('background_jobs.retention_days', 30)),
            'active' => [
                'total' => $active->count() < self::ACTIVE_LIMIT ? $active->count() : $this->activeCount(),
                'jobs' => array_values($active->map($present)->all()),
            ],
            'waiting' => $this->waitingByQueue(),
            'finished' => [
                'data' => array_values($finished->map($present)->all()),
                'current_page' => $page,
                'last_page' => $lastPage,
                'total' => $total,
            ],
            'types' => $this->recordedTypes(),
        ];
    }

    /**
     * Runs store every processed item in their own table only, so the history
     * entry of an active run is completed with the current values.
     *
     * @param  Collection<int, BackgroundJobRecord>  $records
     */
    private function applyLiveProgress(Collection $records): void
    {
        foreach ($records->where('kind', BackgroundJobKind::RUN)->groupBy('group_type') as $type => $entries) {
            $snapshots = BackgroundRunSnapshot::forRuns((string) $type, array_values($entries->pluck('group_id')->all()));
            foreach ($entries as $entry) {
                $snapshot = $snapshots[$entry->group_id ?? ''] ?? null;
                if ($snapshot !== null) {
                    $entry->fill([
                        // A started job is reported before its run stores the new status.
                        'status' => $snapshot->status === BackgroundJobStatus::QUEUED ? $entry->status : $snapshot->status,
                        'processed' => $snapshot->processed,
                        'total' => $snapshot->total,
                        'failed_items' => $snapshot->failedItems,
                        'progress_message' => $snapshot->shortMessage(),
                    ]);
                }
            }
        }
    }

    /**
     * Counts the queue table itself, because it also contains the single steps
     * of runs and the small jobs that have no entry of their own while they wait.
     *
     * @return list<array{queue: string, count: int, oldest_seconds: int}>
     */
    private function waitingByQueue(): array
    {
        $now = now()->getTimestamp();
        $waiting = [];
        foreach ($this->queueTables() as [$connection, $table]) {
            $queues = DB::connection($connection)->table($table)
                ->selectRaw('queue, count(*) as amount, min(available_at) as oldest')
                ->whereNull('reserved_at')
                ->where('available_at', '<=', $now)
                ->groupBy('queue')
                ->orderBy('queue')
                ->get();
            foreach ($queues as $queue) {
                $waiting[] = [
                    'queue' => (string) $queue->queue,
                    'count' => (int) $queue->amount,
                    'oldest_seconds' => max(0, $now - (int) $queue->oldest),
                ];
            }
        }

        return $waiting;
    }

    /** @return array<string, array{string|null, string}> */
    private function queueTables(): array
    {
        $tables = [];
        foreach ((array) config('queue.connections') as $queue) {
            if (is_array($queue) && ($queue['driver'] ?? null) === 'database') {
                $connection = $queue['connection'] ?? null;
                $table = $queue['table'] ?? 'jobs';
                $tables[($connection ?? config('database.default')).".{$table}"] = [$connection, $table];
            }
        }

        return $tables;
    }

    /** @return list<array{value: string, label: string}> */
    private function recordedTypes(): array
    {
        $types = [];
        foreach (BackgroundJobRecord::query()->distinct()->pluck('type') as $type) {
            $types[] = ['value' => $type, 'label' => $this->registry->label($type)];
        }
        usort($types, static fn (array $a, array $b): int => strcasecmp($a['label'], $b['label']));

        return $types;
    }

    /**
     * @param  \Illuminate\Support\Collection<int, BackgroundJobRecord>  $records
     * @return array<string, array<string, string>> Display names by context key and value.
     */
    private function subjectNames(\Illuminate\Support\Collection $records): array
    {
        $keys = $records->flatMap(static fn (BackgroundJobRecord $record): array => array_keys($record->context ?? []))->flip();
        $names = [];
        if ($keys->has('thesaurus_type')) {
            $names['thesaurus_type'] = ThesaurusSetting::query()->pluck('display_name', 'type')->all();
        }
        if ($keys->has('pid_type')) {
            $names['pid_type'] = PidSetting::query()->pluck('display_name', 'type')->all();
        }
        foreach ($keys->has('assistant_id') ? $this->assistants->getAll() : [] as $id => $assistant) {
            $names['assistant_id'][$id] = $assistant->getManifest()->name;
        }

        return $names;
    }

    /**
     * @param  array<string, array<string, string>>  $subjects
     * @return Entry
     */
    private function present(BackgroundJobRecord $record, array $subjects): array
    {
        $route = self::ROUTES[$record->type] ?? null;

        return [
            'id' => $record->id,
            'kind' => $record->kind->value,
            'label' => $this->registry->label($record->type, $record->name),
            'subject' => $this->subject($record, $subjects),
            'status' => $record->status->value,
            'attempts' => $record->attempts,
            'max_tries' => $record->max_tries,
            'processed' => $record->processed,
            'total' => $record->total,
            'failed_items' => $record->failed_items,
            'message' => $record->progress_message,
            'error' => $record->error_message ?? ($record->error_class === null ? null : class_basename($record->error_class)),
            'queued_at' => $record->queued_at?->toIso8601String(),
            'started_at' => $record->started_at?->toIso8601String(),
            'finished_at' => $record->finished_at?->toIso8601String(),
            'duration_seconds' => $this->duration($record),
            'initiated_by' => $record->initiatedBy?->name,
            'url' => $route === null ? null : route($route, absolute: false),
        ];
    }

    /** @param array<string, array<string, string>> $subjects */
    private function subject(BackgroundJobRecord $record, array $subjects): ?string
    {
        foreach ($record->context ?? [] as $key => $value) {
            if (isset($subjects[$key])) {
                return $subjects[$key][(string) $value] ?? (string) $value;
            }
        }

        // The class names the kind of message without revealing its recipient.
        return in_array($record->type, ['mail', 'notification'], true) ? Str::headline(class_basename($record->name)) : null;
    }

    private function duration(BackgroundJobRecord $record): ?int
    {
        if ($record->started_at === null || $record->status === BackgroundJobStatus::QUEUED || $record->kind === BackgroundJobKind::AGGREGATE) {
            return null;
        }

        return max(0, (int) $record->started_at->diffInSeconds($record->finished_at ?? now()));
    }
}

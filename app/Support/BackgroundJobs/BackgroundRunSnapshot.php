<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Enums\AssessmentRunStatus;
use App\Enums\AssessmentScope;
use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobStatus;
use App\Enums\DataCiteUrlUpdateRunStatus;
use App\Enums\IgsnCsvImportStatus;
use App\Enums\IgsnRegistrationRunStatus;
use App\Models\AssessmentRun;
use App\Models\BackgroundJobRecord;
use App\Models\DataCiteUrlUpdateRun;
use App\Models\IgsnCsvImport;
use App\Models\IgsnLandingPageSetupItem;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\IgsnRegistrationRun;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;

/**
 * The current state of a run, read from the run table that owns it.
 */
final readonly class BackgroundRunSnapshot
{
    /** @var array<string, class-string<Model>> */
    public const array MODELS = [
        'assessment' => AssessmentRun::class,
        'datacite_url_update' => DataCiteUrlUpdateRun::class,
        'igsn_registration' => IgsnRegistrationRun::class,
        'igsn_csv_import' => IgsnCsvImport::class,
        'igsn_landing_page_setup' => IgsnLandingPageSetupRun::class,
    ];

    private function __construct(
        public string $type,
        public string $id,
        public BackgroundJobStatus $status,
        public ?int $processed = null,
        public ?int $total = null,
        public ?int $failedItems = null,
        public ?string $message = null,
        public ?string $error = null,
        public ?int $initiatedBy = null,
        public ?int $controlledBy = null,
        public ?Carbon $queuedAt = null,
        public ?Carbon $startedAt = null,
        public ?Carbon $finishedAt = null,
        public int $retryableItems = 0,
    ) {}

    /**
     * Returns null while the run is not background work yet.
     *
     * @param  array<string, array<string, int>>|null  $itemCounts  Known item counts of landing page setups
     */
    public static function from(Model $run, ?array $itemCounts = null): ?self
    {
        return match (true) {
            $run instanceof AssessmentRun => self::fromAssessment($run),
            $run instanceof DataCiteUrlUpdateRun => self::fromUrlUpdate($run),
            $run instanceof IgsnRegistrationRun => self::fromRegistration($run),
            $run instanceof IgsnCsvImport => self::fromCsvImport($run),
            $run instanceof IgsnLandingPageSetupRun => self::fromLandingPageSetup($run, ($itemCounts ?? self::itemCounts([$run->id]))[$run->id] ?? []),
            default => null,
        };
    }

    /**
     * Read several runs of one type with a fixed number of queries.
     *
     * @param  list<string|null>  $ids
     * @return array<string, self>
     */
    public static function forRuns(string $type, array $ids): array
    {
        $model = self::MODELS[$type] ?? null;
        if ($model === null) {
            return [];
        }

        $itemCounts = $type === 'igsn_landing_page_setup' ? self::itemCounts($ids) : [];
        $snapshots = [];
        foreach ($model::query()->whereKey($ids)->get() as $run) {
            $snapshot = self::from($run, $itemCounts);
            if ($snapshot !== null) {
                $snapshots[$snapshot->id] = $snapshot;
            }
        }

        return $snapshots;
    }

    /**
     * Read the runs behind several history entries with a fixed number of queries.
     *
     * @param  Collection<int, BackgroundJobRecord>  $records
     * @return array<int, self> Snapshots by entry ID
     */
    public static function forRecords(Collection $records): array
    {
        $snapshots = [];
        foreach ($records->where('kind', BackgroundJobKind::RUN)->groupBy('group_type') as $type => $entries) {
            $runs = self::forRuns((string) $type, array_values($entries->pluck('group_id')->all()));
            foreach ($entries as $entry) {
                if (isset($runs[$entry->group_id ?? ''])) {
                    $snapshots[$entry->id] = $runs[$entry->group_id ?? ''];
                }
            }
        }

        return $snapshots;
    }

    /**
     * Runs store every processed item in their own table only, so the history
     * entry of an active run is completed with the current values. Not saved.
     */
    public function applyTo(BackgroundJobRecord $record): void
    {
        $record->fill([
            // A started job is reported before its run stores the new status.
            'status' => $this->status === BackgroundJobStatus::QUEUED ? $record->status : $this->status,
            'processed' => $this->processed,
            'total' => $this->total,
            'failed_items' => $this->failedItems,
            'progress_message' => $this->shortMessage(),
        ]);
    }

    private static function fromAssessment(AssessmentRun $run): self
    {
        // A queue job builds the item list, so preparing is background work here.
        $preparing = $run->status === AssessmentRunStatus::PREPARING;

        return new self(
            type: 'assessment',
            id: $run->id,
            status: $preparing ? BackgroundJobStatus::RUNNING : BackgroundJobStatus::from($run->status->value),
            processed: $preparing ? null : $run->processed,
            total: $preparing ? null : $run->total,
            failedItems: $run->failed + $run->service_errors,
            message: $preparing ? "Preparing the {$run->scope->singularLabel()} list" : $run->pause_reason,
            error: $run->last_error,
            initiatedBy: $run->initiated_by_user_id,
            controlledBy: $run->last_controlled_by_user_id,
            queuedAt: $run->created_at,
            startedAt: $run->started_at,
            finishedAt: $run->completed_at ?? $run->cancelled_at,
            // IGSN assessments are disabled until an IGSN-specific metric is available. A new run has no counts yet.
            retryableItems: $run->status === AssessmentRunStatus::COMPLETED && $run->scope !== AssessmentScope::IGSN ? (int) $run->service_errors : 0,
        );
    }

    private static function fromUrlUpdate(DataCiteUrlUpdateRun $run): ?self
    {
        if ($run->status === DataCiteUrlUpdateRunStatus::PREPARING) {
            return null;
        }

        return new self(
            type: 'datacite_url_update',
            id: $run->id,
            status: BackgroundJobStatus::from($run->status->value),
            processed: $run->processed,
            total: $run->total,
            failedItems: $run->failed,
            message: $run->pause_reason,
            error: $run->last_error,
            initiatedBy: $run->initiated_by_user_id,
            controlledBy: $run->last_controlled_by_user_id,
            queuedAt: $run->created_at,
            startedAt: $run->started_at,
            finishedAt: $run->completed_at ?? $run->cancelled_at,
            retryableItems: BackgroundJobStatus::from($run->status->value)->isTerminal() ? (int) $run->failed : 0,
        );
    }

    private static function fromRegistration(IgsnRegistrationRun $run): ?self
    {
        if ($run->status === IgsnRegistrationRunStatus::PREPARING) {
            return null;
        }

        return new self(
            type: 'igsn_registration',
            id: $run->id,
            status: BackgroundJobStatus::from($run->status->value),
            processed: $run->processed,
            total: $run->total,
            failedItems: $run->failed,
            message: $run->pause_reason ?? ($run->is_simulation ? 'Simulation' : null),
            error: $run->last_error,
            initiatedBy: $run->initiated_by_user_id,
            controlledBy: $run->last_controlled_by_user_id,
            queuedAt: $run->created_at,
            startedAt: $run->started_at,
            finishedAt: $run->completed_at ?? $run->cancelled_at,
            retryableItems: BackgroundJobStatus::from($run->status->value)->isTerminal() ? (int) $run->failed : 0,
        );
    }

    private static function fromCsvImport(IgsnCsvImport $run): self
    {
        return new self(
            type: 'igsn_csv_import',
            id: $run->id,
            status: match ($run->status) {
                IgsnCsvImportStatus::QUEUED => BackgroundJobStatus::QUEUED,
                IgsnCsvImportStatus::VALIDATING, IgsnCsvImportStatus::IMPORTING => BackgroundJobStatus::RUNNING,
                IgsnCsvImportStatus::PAUSED => BackgroundJobStatus::PAUSED,
                IgsnCsvImportStatus::COMPLETED => BackgroundJobStatus::COMPLETED,
                IgsnCsvImportStatus::FAILED => BackgroundJobStatus::FAILED,
            },
            processed: $run->total === null ? null : $run->created + $run->failed,
            total: $run->total,
            failedItems: $run->failed,
            message: $run->status === IgsnCsvImportStatus::VALIDATING ? 'Validating the file' : null,
            error: $run->error['message'] ?? null,
            initiatedBy: $run->user_id,
            queuedAt: $run->created_at,
        );
    }

    /**
     * @param  list<string|null>  $runIds
     * @return array<string, array<string, int>> Number of items by run and item status.
     */
    private static function itemCounts(array $runIds): array
    {
        $counts = [];
        $rows = IgsnLandingPageSetupItem::query()->toBase()->whereIn('run_id', $runIds)
            ->selectRaw('run_id, status, count(*) as amount')->groupBy('run_id', 'status')->get();
        foreach ($rows as $row) {
            $counts[(string) $row->run_id][(string) $row->status] = (int) $row->amount;
        }

        return $counts;
    }

    /** @param array<string, int> $counts */
    private static function fromLandingPageSetup(IgsnLandingPageSetupRun $run, array $counts): self
    {
        $total = array_sum($counts);
        $pending = $counts['pending'] ?? 0;
        $failed = $counts['failed'] ?? 0;

        return new self(
            type: 'igsn_landing_page_setup',
            id: $run->id,
            status: match (true) {
                // The items are inserted after the run itself.
                $total === 0, $pending === $total => BackgroundJobStatus::QUEUED,
                $pending > 0 => BackgroundJobStatus::RUNNING,
                $failed === $total => BackgroundJobStatus::FAILED,
                default => BackgroundJobStatus::COMPLETED,
            },
            processed: $total === 0 ? null : $total - $pending,
            total: $total === 0 ? null : $total,
            failedItems: $failed,
            initiatedBy: $run->user_id,
            queuedAt: $run->created_at,
        );
    }

    public function shortMessage(): ?string
    {
        return $this->message === null ? null : Str::limit($this->message, 250, '…');
    }
}

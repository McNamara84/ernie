<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Enums\AssessmentRunStatus;
use App\Enums\BackgroundJobStatus;
use App\Enums\DataCiteUrlUpdateRunStatus;
use App\Enums\IgsnCsvImportStatus;
use App\Enums\IgsnRegistrationRunStatus;
use App\Models\AssessmentRun;
use App\Models\DataCiteUrlUpdateRun;
use App\Models\IgsnCsvImport;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\IgsnRegistrationRun;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Model;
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
    ) {}

    /** Returns null while the run is not background work yet. */
    public static function from(Model $run): ?self
    {
        return match (true) {
            $run instanceof AssessmentRun => self::fromAssessment($run),
            $run instanceof DataCiteUrlUpdateRun => self::fromUrlUpdate($run),
            $run instanceof IgsnRegistrationRun => self::fromRegistration($run),
            $run instanceof IgsnCsvImport => self::fromCsvImport($run),
            $run instanceof IgsnLandingPageSetupRun => self::fromLandingPageSetup($run),
            default => null,
        };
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

    private static function fromLandingPageSetup(IgsnLandingPageSetupRun $run): self
    {
        $counts = $run->items()->toBase()->selectRaw('status, count(*) as amount')->groupBy('status')->pluck('amount', 'status');
        $total = (int) $counts->sum();
        $pending = (int) $counts->get('pending', 0);
        $failed = (int) $counts->get('failed', 0);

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

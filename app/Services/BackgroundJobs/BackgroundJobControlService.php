<?php

declare(strict_types=1);

namespace App\Services\BackgroundJobs;

use App\Contracts\HandlesCancellation;
use App\Enums\BackgroundJobCancelMode;
use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobRetryMode;
use App\Enums\BackgroundJobStatus;
use App\Models\AssessmentRun;
use App\Models\BackgroundJobRecord;
use App\Models\DataCiteUrlUpdateRun;
use App\Models\IgsnRegistrationRun;
use App\Models\PidSetting;
use App\Models\ThesaurusSetting;
use App\Models\User;
use App\Services\Assessment\AssessmentAvailabilityService;
use App\Services\Assessment\AssessmentRunService;
use App\Services\Assistance\AssistantDiscoveryDispatchService;
use App\Services\Assistance\AssistantRegistrar;
use App\Services\DataCiteUrlUpdateRunService;
use App\Services\IgsnRegistrationRunService;
use App\Services\VocabularyUpdateDispatchService;
use App\Support\BackgroundJobs\BackgroundJobActions;
use App\Support\BackgroundJobs\BackgroundJobQueueTable;
use App\Support\BackgroundJobs\BackgroundJobRegistry;
use App\Support\BackgroundJobs\BackgroundRunSnapshot;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Cancels and retries background jobs for an administrator.
 */
final readonly class BackgroundJobControlService
{
    /** Assistants whose discovery has a job class of its own. */
    private const array ASSISTANTS = [
        'discover_relations' => 'relation-suggestion',
        'discover_orcids' => 'orcid-suggestion',
        'discover_rors' => 'ror-suggestion',
    ];

    public function __construct(
        private BackgroundJobRegistry $registry,
        private BackgroundJobActionService $actions,
        private BackgroundJobQueueTable $queueTable,
        private AssessmentRunService $assessments,
        private AssessmentAvailabilityService $assessmentAvailability,
        private DataCiteUrlUpdateRunService $urlUpdates,
        private IgsnRegistrationRunService $registrations,
        private AssistantRegistrar $assistants,
        private AssistantDiscoveryDispatchService $discoveries,
        private VocabularyUpdateDispatchService $vocabularyUpdates,
    ) {}

    /** @return string What happens now, for the user. */
    public function cancel(BackgroundJobRecord $record, User $user): string
    {
        $actions = $this->currentActions($record);
        if ($actions->cancelEffect === null) {
            throw new ConflictHttpException($actions->hint ?? 'This job has already ended or is being cancelled.');
        }

        $message = $record->kind === BackgroundJobKind::RUN ? $this->cancelRun($record, $user) : $this->cancelQueueJob($record, $user);
        $this->log('Background job cancelled', $record, $user);

        return $message;
    }

    /** @return string What happens now, for the user. */
    public function retry(BackgroundJobRecord $record, User $user): string
    {
        // Two clicks must not start the job twice. A transaction would delay new jobs until its end.
        $lock = Cache::lock("background_job_retry:{$record->id}", 60);
        if (! $lock->get()) {
            throw new ConflictHttpException('This job is already being retried.');
        }

        try {
            $actions = $this->currentActions($record->refresh());
            if ($actions->retryEffect === null) {
                throw new ConflictHttpException($actions->hint ?? 'This job cannot be retried in its current state.');
            }

            if ($record->kind === BackgroundJobKind::RUN) {
                $this->retryRun($record, $user);
            } else {
                $this->retryQueueJob($record);
                BackgroundJobRecord::query()->whereKey($record->id)->update(['controlled_by_user_id' => $user->id]);
            }
        } finally {
            $lock->release();
        }
        $this->log('Background job retried', $record, $user);

        return "{$this->registry->label($record->type, $record->name)} was started again.";
    }

    private function currentActions(BackgroundJobRecord $record): BackgroundJobActions
    {
        $records = collect([$record]);
        $runs = BackgroundRunSnapshot::forRecords($records);
        if ($record->status->isActive()) {
            ($runs[$record->id] ?? null)?->applyTo($record);
        }

        return $this->actions->forRecords($records, $runs)[$record->id];
    }

    private function cancelRun(BackgroundJobRecord $record, User $user): string
    {
        $run = $this->authorizedRun($record, $user);
        match (true) {
            $run instanceof AssessmentRun => $this->assessments->cancel($run, $user),
            $run instanceof DataCiteUrlUpdateRun => $this->urlUpdates->cancel($run, $user),
            $run instanceof IgsnRegistrationRun => $this->registrations->cancel($run, $user),
            default => throw new ConflictHttpException('This run cannot be cancelled here.'),
        };

        return $run instanceof AssessmentRun ? 'The run was cancelled.' : 'The run stops after the current step.';
    }

    private function retryRun(BackgroundJobRecord $record, User $user): void
    {
        $run = $this->authorizedRun($record, $user);
        if ($run instanceof AssessmentRun) {
            $problem = $this->assessmentAvailability->problem($run->scope);
            if ($problem !== null) {
                abort($problem['status'], $problem['message']);
            }
        }

        match (true) {
            $run instanceof AssessmentRun => $this->assessments->retryServiceFailures($run, $user),
            $run instanceof DataCiteUrlUpdateRun => $this->urlUpdates->retryFailed($run, $user),
            $run instanceof IgsnRegistrationRun => $this->registrations->retryFailed($run, $user),
            default => throw new ConflictHttpException('This run cannot be retried here.'),
        };
    }

    /** The permissions of the page that normally controls the run also apply here. */
    private function authorizedRun(BackgroundJobRecord $record, User $user): ?Model
    {
        $model = BackgroundRunSnapshot::MODELS[$record->group_type ?? ''] ?? null;
        $run = $model === null ? null : $model::query()->find($record->group_id);
        match (true) {
            $run instanceof AssessmentRun => Gate::forUser($user)->authorize('run-assessment'),
            $run instanceof DataCiteUrlUpdateRun => Gate::forUser($user)->authorize('update-datacite-landing-page-urls'),
            $run instanceof IgsnRegistrationRun => Gate::forUser($user)->authorize('manage-igsn-registration-run', $run),
            default => null,
        };

        return $run;
    }

    private function cancelQueueJob(BackgroundJobRecord $record, User $user): string
    {
        if ($this->removeWaitingJob($record, $user)) {
            return 'The job was cancelled before it started.';
        }

        if ($this->registry->controls($record->type)->cancel === BackgroundJobCancelMode::ANY_TIME) {
            $requested = BackgroundJobRecord::query()->whereKey($record->id)->where('status', BackgroundJobStatus::RUNNING)
                ->update(['status' => BackgroundJobStatus::CANCEL_REQUESTED, 'controlled_by_user_id' => $user->id]);
            if ($requested === 1) {
                return 'The job stops at the next safe point.';
            }
        }

        throw new ConflictHttpException('The job has just started or ended. Try again if it is still active.');
    }

    /** Returns false if a worker was faster. */
    private function removeWaitingJob(BackgroundJobRecord $record, User $user): bool
    {
        $jobs = $this->queueTable->query($record);
        $id = $this->queueTable->rowId($record);
        if ($jobs === null || $id === null) {
            return false;
        }

        return $jobs->getConnection()->transaction(function () use ($jobs, $id, $record, $user): bool {
            $payload = $jobs->clone()->where('id', $id)->whereNull('reserved_at')->lockForUpdate()->value('payload');
            if (! is_string($payload)) {
                return false;
            }

            $jobs->clone()->where('id', $id)->delete();
            $record->update([
                'status' => BackgroundJobStatus::CANCELLED,
                'controlled_by_user_id' => $user->id,
                'finished_at' => now(),
                'last_seen_at' => now(),
            ]);
            $this->cleanUp($payload);

            return true;
        });
    }

    private function cleanUp(string $payload): void
    {
        $data = json_decode($payload, true)['data'] ?? null;
        $class = is_array($data) ? ($data['commandName'] ?? null) : null;
        if (! is_string($class) || ! is_a($class, HandlesCancellation::class, true)) {
            return;
        }

        $job = unserialize((string) $data['command'], ['allowed_classes' => [$class]]);
        if ($job instanceof HandlesCancellation) {
            $job->cancelled();
        }
    }

    private function retryQueueJob(BackgroundJobRecord $record): void
    {
        if ($this->registry->controls($record->type)->retry === BackgroundJobRetryMode::STORED_JOB) {
            Artisan::call('queue:retry', ['id' => [$record->job_uuid]]);

            return;
        }

        $context = $record->context ?? [];
        $thesaurus = (string) ($context['thesaurus_type'] ?? '');
        $directory = (string) ($context['pid_type'] ?? '');

        match (true) {
            in_array($thesaurus, ThesaurusSetting::getValidTypes(), true) => $this->vocabularyUpdates->updateThesaurus($thesaurus),
            in_array($directory, PidSetting::getValidTypes(), true) => $this->vocabularyUpdates->updatePidDirectory($directory),
            default => $this->discoverAgain(self::ASSISTANTS[$record->type] ?? (string) ($context['assistant_id'] ?? '')),
        };
    }

    private function discoverAgain(string $assistantId): void
    {
        $assistant = $this->assistants->get($assistantId);
        if ($assistant === null) {
            throw new ConflictHttpException('ERNIE no longer has what this job worked on.');
        }
        if ($this->discoveries->start($assistant) === null) {
            throw new ConflictHttpException($this->discoveries->alreadyRunningMessage($assistant));
        }
    }

    private function log(string $message, BackgroundJobRecord $record, User $user): void
    {
        Log::info($message, ['background_job_id' => $record->id, 'type' => $record->type, 'user_id' => $user->id]);
    }
}

<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Enums\BackgroundJobCancelMode;
use App\Enums\BackgroundJobKind;
use App\Enums\BackgroundJobRetryMode;
use App\Jobs\AssessResourceRunItemJob;
use App\Jobs\CreateDatabaseDumpJob;
use App\Jobs\DiscoverAssistantSuggestionsJob;
use App\Jobs\DiscoverOrcidsJob;
use App\Jobs\DiscoverRelationsJob;
use App\Jobs\DiscoverRorsJob;
use App\Jobs\DispatchAssessmentRunItemsJob;
use App\Jobs\DispatchUserFeedbackEmails;
use App\Jobs\HydrateCitationLabelsJob;
use App\Jobs\PrepareAssessmentRunSnapshotJob;
use App\Jobs\ProcessDataCiteUrlUpdateRunJob;
use App\Jobs\ProcessIgsnCsvImport;
use App\Jobs\ProcessIgsnLandingPageSetupJob;
use App\Jobs\ProcessIgsnRegistrationRunJob;
use App\Jobs\RefreshElmoCacheJob;
use App\Jobs\RefreshPublishedResourceAssessmentJob;
use App\Jobs\RefreshResourceListingProjectionsForDependencyJob;
use App\Jobs\RunResourceAssessmentsJob;
use App\Jobs\SendDataEmbargoNotificationJob;
use App\Jobs\SendUserFeedbackEmail;
use App\Jobs\SyncDataEmbargoAccessJob;
use App\Jobs\SyncResourceTombstoneWithDataCiteJob;
use App\Jobs\UpdatePidJob;
use App\Jobs\UpdateThesaurusJob;
use App\Jobs\VerifyCurationRegistrationJob;
use App\Jobs\VerifyIgsnPublicationJob;
use Illuminate\Console\Scheduling\CallbackEvent;
use Illuminate\Console\Scheduling\Event;
use Illuminate\Mail\SendQueuedMailable;
use Illuminate\Notifications\SendQueuedNotifications;
use Illuminate\Support\Str;

/**
 * Decides how each queue job and scheduled task appears in the background job history.
 */
final class BackgroundJobRegistry
{
    /** @var array<class-string, array{string, string, BackgroundJobKind}> */
    private const array TYPES = [
        PrepareAssessmentRunSnapshotJob::class => ['assessment', 'Assessment', BackgroundJobKind::RUN],
        DispatchAssessmentRunItemsJob::class => ['assessment', 'Assessment', BackgroundJobKind::RUN],
        AssessResourceRunItemJob::class => ['assessment', 'Assessment', BackgroundJobKind::RUN],
        ProcessDataCiteUrlUpdateRunJob::class => ['datacite_url_update', 'DataCite URL update', BackgroundJobKind::RUN],
        ProcessIgsnRegistrationRunJob::class => ['igsn_registration', 'IGSN registration', BackgroundJobKind::RUN],
        ProcessIgsnCsvImport::class => ['igsn_csv_import', 'IGSN CSV import', BackgroundJobKind::RUN],
        ProcessIgsnLandingPageSetupJob::class => ['igsn_landing_page_setup', 'IGSN landing page setup', BackgroundJobKind::RUN],

        DiscoverRelationsJob::class => ['discover_relations', 'Related work discovery', BackgroundJobKind::QUEUE],
        DiscoverOrcidsJob::class => ['discover_orcids', 'ORCID discovery', BackgroundJobKind::QUEUE],
        DiscoverRorsJob::class => ['discover_rors', 'ROR discovery', BackgroundJobKind::QUEUE],
        DiscoverAssistantSuggestionsJob::class => ['discover_suggestions', 'Assistant discovery', BackgroundJobKind::QUEUE],
        UpdateThesaurusJob::class => ['thesaurus_update', 'Thesaurus update', BackgroundJobKind::QUEUE],
        UpdatePidJob::class => ['pid_update', 'PID directory update', BackgroundJobKind::QUEUE],
        CreateDatabaseDumpJob::class => ['database_dump', 'Database dump', BackgroundJobKind::QUEUE],
        RefreshElmoCacheJob::class => ['elmo_cache_refresh', 'ELMO cache refresh', BackgroundJobKind::QUEUE],
        VerifyCurationRegistrationJob::class => ['curation_registration_check', 'DOI registration check', BackgroundJobKind::QUEUE],
        SyncDataEmbargoAccessJob::class => ['embargo_access_sync', 'Data embargo update at DataCite', BackgroundJobKind::QUEUE],
        SyncResourceTombstoneWithDataCiteJob::class => ['tombstone_sync', 'Tombstone update at DataCite', BackgroundJobKind::QUEUE],
        SendDataEmbargoNotificationJob::class => ['embargo_notification', 'Data embargo notification', BackgroundJobKind::QUEUE],
        DispatchUserFeedbackEmails::class => ['user_feedback', 'User feedback', BackgroundJobKind::QUEUE],
        SendUserFeedbackEmail::class => ['user_feedback', 'User feedback', BackgroundJobKind::QUEUE],
        RunResourceAssessmentsJob::class => ['resource_assessments', 'Resource assessments', BackgroundJobKind::QUEUE],
        SendQueuedMailable::class => ['mail', 'E-mail', BackgroundJobKind::QUEUE],
        SendQueuedNotifications::class => ['notification', 'Notification', BackgroundJobKind::QUEUE],

        // These run once per resource and would otherwise fill the history.
        VerifyIgsnPublicationJob::class => ['igsn_publication_check', 'IGSN publication check', BackgroundJobKind::AGGREGATE],
        RefreshResourceListingProjectionsForDependencyJob::class => ['resource_listing_refresh', 'Resource list refresh', BackgroundJobKind::AGGREGATE],
        RefreshPublishedResourceAssessmentJob::class => ['published_assessment_refresh', 'Published resource assessment', BackgroundJobKind::AGGREGATE],
        HydrateCitationLabelsJob::class => ['citation_label_lookup', 'Citation lookup', BackgroundJobKind::AGGREGATE],
    ];

    /**
     * Scheduled tasks by command or name. Listed tasks are recorded however often they are due.
     *
     * @var array<string, array{string, string}>
     */
    private const array TASKS = [
        'spdx:sync-licenses' => ['spdx_license_sync', 'SPDX license update'],
        'rights:update-usage-count' => ['license_usage_count', 'License usage count'],
        // Due every 15 minutes, but its condition normally lets it run once a day.
        'igsn:sync-plant-list' => ['plant_list_sync', 'WFO plant list update'],
        'touch-vocabulary-caches' => ['vocabulary_cache_extension', 'Vocabulary cache extension'],
        'counter:aggregate' => ['counter_aggregation', 'COUNTER usage aggregation'],
        'counter:update-lists' => ['counter_list_update', 'COUNTER list update'],
        'oaipmh:purge-tokens' => ['oai_pmh_token_cleanup', 'OAI-PMH token cleanup'],
        'database-dumps:cleanup' => ['database_dump_cleanup', 'Database dump cleanup'],
        'cleanup-feedback-screenshots' => ['feedback_screenshot_cleanup', 'Feedback screenshot cleanup'],
        'prune-igsn-csv-import-files' => ['igsn_csv_file_cleanup', 'IGSN CSV file cleanup'],
        'system-metrics:prune' => ['system_metrics_cleanup', 'Server metrics cleanup'],
        'related-identifiers:hydrate-citation-labels' => ['missing_citation_lookup', 'Lookup of missing citations'],
        'public-traffic:prune' => ['public_traffic_cleanup', 'Public traffic cleanup'],
        'background-jobs:prune' => ['background_job_cleanup', 'Background job history cleanup'],
    ];

    /** The queue job of this task has an entry of its own. */
    private const array UNRECORDED_TASKS = ['discover-relations'];

    public function has(string $class): bool
    {
        return isset(self::TYPES[$class]);
    }

    public function forClass(string $class): BackgroundJobType
    {
        $type = self::TYPES[$class] ?? null;

        // A new job class appears in the history without being registered.
        return $type === null
            ? new BackgroundJobType('other', Str::headline(class_basename($class)), BackgroundJobKind::QUEUE)
            : new BackgroundJobType(...$type);
    }

    /** Returns null for tasks that would fill the history or that already appear as a queue job. */
    public function forTask(Event $task): ?BackgroundJobType
    {
        $name = $this->taskName($task);
        if (in_array($name, self::UNRECORDED_TASKS, true)) {
            return null;
        }

        [$key, $label] = self::TASKS[$name] ?? ['other', $this->label('other', $name)];
        // With a fixed minute, a new task runs at most once an hour.
        $isRare = preg_match('/^\d+\s/', $task->expression) === 1;

        return $isRare || isset(self::TASKS[$name]) ? new BackgroundJobType($key, $label, BackgroundJobKind::TASK) : null;
    }

    /** The successful executions of an hourly task all look the same and would fill the history. */
    public function keepsOnlyLatestSuccess(Event $task): bool
    {
        return preg_match('/^\d+\s+\*\s/', $task->expression) === 1;
    }

    /** The command without its arguments, or the name of a scheduled closure. */
    public function taskName(Event $task): string
    {
        return $task instanceof CallbackEvent
            ? $task->getSummaryForDisplay()
            : Str::before(Str::after(Event::normalizeCommand($task->command ?? ''), 'php artisan '), ' ');
    }

    /** Unregistered jobs and tasks share the type "other" and are named after their class or command. */
    public function label(string $type, ?string $name = null): string
    {
        foreach ([...self::TYPES, ...self::TASKS] as [$key, $label]) {
            if ($key === $type) {
                return $label;
            }
        }

        return $name === null ? Str::headline($type) : Str::headline(str_replace(':', ' ', class_basename($name)));
    }

    /** Unknown types can be neither cancelled nor retried, so a new job needs a deliberate decision. */
    public function controls(string $type): BackgroundJobControls
    {
        return match ($type) {
            'assessment' => new BackgroundJobControls(
                BackgroundJobCancelMode::ANY_TIME,
                BackgroundJobRetryMode::RUN_ITEMS,
                cancelEffect: 'Open items are skipped. Results stored so far are kept.',
                retryEffect: 'Items that failed because of a service error are assessed again.',
                note: 'Only the service errors of a completed assessment can be retried here.',
            ),
            'datacite_url_update' => new BackgroundJobControls(
                BackgroundJobCancelMode::ANY_TIME,
                BackgroundJobRetryMode::RUN_ITEMS,
                cancelEffect: 'The run stops after the current step. URLs that were already updated at DataCite stay updated.',
                retryEffect: 'The failed items are checked and updated at DataCite again.',
                note: 'This run has no failed items that can be retried.',
            ),
            'igsn_registration' => new BackgroundJobControls(
                BackgroundJobCancelMode::ANY_TIME,
                BackgroundJobRetryMode::RUN_ITEMS,
                cancelEffect: 'The run stops after the current step. IGSNs that were already registered at DataCite stay registered.',
                retryEffect: 'The failed IGSNs are sent to DataCite again.',
                note: 'This run has no failed items that can be retried.',
            ),
            'discover_relations', 'discover_orcids', 'discover_rors', 'discover_suggestions' => new BackgroundJobControls(
                BackgroundJobCancelMode::ANY_TIME,
                BackgroundJobRetryMode::NEW_JOB,
                cancelEffect: 'The discovery stops at the next safe point. Suggestions stored so far are kept.',
                retryEffect: 'A new discovery is started.',
            ),
            'thesaurus_update', 'pid_update' => new BackgroundJobControls(
                BackgroundJobCancelMode::BEFORE_START,
                BackgroundJobRetryMode::NEW_JOB,
                retryEffect: 'A new update is started.',
            ),
            'database_dump' => new BackgroundJobControls(
                BackgroundJobCancelMode::BEFORE_START,
                note: 'Request a new dump on the Database page.',
            ),
            'elmo_cache_refresh' => new BackgroundJobControls(BackgroundJobCancelMode::BEFORE_START, BackgroundJobRetryMode::STORED_JOB),
            'curation_registration_check', 'igsn_publication_check', 'resource_listing_refresh' => new BackgroundJobControls(
                retry: BackgroundJobRetryMode::STORED_JOB,
                note: 'This job cannot be cancelled, because ERNIE needs its result.',
            ),
            'embargo_access_sync', 'tombstone_sync' => new BackgroundJobControls(
                note: 'This job changes records at DataCite, so it cannot be cancelled or retried here.',
            ),
            'mail', 'notification', 'embargo_notification', 'user_feedback' => new BackgroundJobControls(
                note: 'The message may already have been delivered, so this job cannot be cancelled or retried here.',
            ),
            'resource_assessments' => new BackgroundJobControls(note: 'Use the Assessment page to assess the resources again.'),
            'published_assessment_refresh' => new BackgroundJobControls(note: 'ERNIE repeats this assessment by itself.'),
            'citation_label_lookup' => new BackgroundJobControls(note: 'ERNIE repeats this lookup by itself.'),
            'igsn_csv_import' => new BackgroundJobControls(note: 'An import cannot be cancelled or retried here. Open the IGSN page for its result.'),
            'igsn_landing_page_setup' => new BackgroundJobControls(
                note: 'A setup cannot be cancelled or retried here. Use the IGSN page to set up missing landing pages again.',
            ),
            default => new BackgroundJobControls,
        };
    }

    /** @param array<array-key, mixed> $payload */
    public function forPayload(array $payload): BackgroundJobType
    {
        return $this->forClass($this->className($payload));
    }

    /** @param array<array-key, mixed> $payload */
    private function className(array $payload): string
    {
        $data = $payload['data'] ?? null;
        $class = is_array($data) ? ($data['commandName'] ?? null) : null;

        return is_string($class) ? $class : (is_string($payload['displayName'] ?? null) ? $payload['displayName'] : 'Unknown');
    }
}

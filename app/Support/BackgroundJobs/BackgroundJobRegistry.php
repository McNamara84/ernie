<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Enums\BackgroundJobKind;
use App\Jobs\AssessResourceRunItemJob;
use App\Jobs\CreateDatabaseDumpJob;
use App\Jobs\DiscoverAssistantSuggestionsJob;
use App\Jobs\DiscoverOrcidsJob;
use App\Jobs\DiscoverRelationsJob;
use App\Jobs\DiscoverRorsJob;
use App\Jobs\DispatchAssessmentRunItemsJob;
use App\Jobs\DispatchUserFeedbackEmails;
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
use Illuminate\Mail\SendQueuedMailable;
use Illuminate\Notifications\SendQueuedNotifications;
use Illuminate\Support\Str;

/**
 * Decides how each queue job appears in the background job history.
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
    ];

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

    /** Unregistered jobs share the type "other" and are named after their class. */
    public function label(string $type, ?string $name = null): string
    {
        foreach (self::TYPES as [$key, $label]) {
            if ($key === $type) {
                return $label;
            }
        }

        return $name === null ? Str::headline($type) : Str::headline(class_basename($name));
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

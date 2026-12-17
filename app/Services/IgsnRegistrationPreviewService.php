<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\IgsnRegistrationItemStatus;
use App\Enums\IgsnRegistrationRunStatus;
use App\Exceptions\DataCiteVerificationException;
use App\Models\IgsnRegistrationItem;
use App\Models\IgsnRegistrationRun;
use App\Models\Resource;
use App\Models\User;
use App\Services\DataCite\DataCiteDateFormatService;
use App\Support\IgsnApprovalFingerprints;
use App\Support\IgsnIdentifier;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;

/** @phpstan-import-type ParentLinks from IgsnRegistrationDependenciesService */
final class IgsnRegistrationPreviewService
{
    public function __construct(
        private readonly DataCitePayloadService $payloads,
        private readonly DataCiteModeResolverService $modes,
        private readonly IgsnRegistrationDependenciesService $dependencies,
    ) {}

    public function fingerprint(Resource $resource, bool $planned = false): string
    {
        return $this->fingerprints($resource, $planned)->current;
    }

    public function fingerprints(Resource $resource, bool $planned = false): IgsnApprovalFingerprints
    {
        $resource->loadMissing('igsnMetadataValues');

        $registered = $resource->hasConfirmedIgsnRegistration();
        $approval = ResourceDoiPublicationService::approvalFingerprints($resource, plannedIgsn: $planned);
        $inputs = [
            $resource->access_level, $resource->landingPage?->is_published, $resource->landingPage?->tombstone_revision,
            $registered, $this->prefix(), now(config('app.timezone'))->year,
            $resource->igsnMetadata?->only([
                'collector', 'description_json', 'collection_method_description', 'platform_description',
                'collection_date_precision', 'coordinate_system', 'sample_type', 'material',
            ]),
            $resource->igsnMetadataValues->sortBy('id')->map(fn ($value): array => $value->only(['type', 'value']))->values()->all(),
        ];
        $doi = IgsnIdentifier::forRegistration((string) $resource->doi, $this->prefix());
        if ($registered && $resource->needsVerifiedIgsnPublicationYear($doi)) {
            $inputs[] = $resource->igsnMetadata?->verifiedPublicationYearFor($doi);
        }

        return $approval->forPreview($inputs);
    }

    public function assertCurrent(IgsnRegistrationItem $item, Resource $resource): void
    {
        abort_unless($this->fingerprints($resource, planned: $item->run->parent_dependencies !== null)->matches($item->approval_fingerprint),
            409, 'The sample metadata has changed. Start a new registration preview.');
    }

    public function coreResource(IgsnRegistrationItem $item): Resource
    {
        $resource = Resource::query()->with(Resource::DATACITE_EXPORT_RELATIONS)->findOrFail($item->resource_id);
        $this->assertCurrent($item, $resource);

        $doi = data_get($item->preview_payload, 'data.attributes.doi');
        $year = data_get($item->preview_payload, 'data.attributes.publicationYear');
        abort_unless(is_string($doi) && IgsnIdentifier::completeDoi($doi) === $doi
            && (is_string($year) || is_int($year)) && DataCiteDateFormatService::isPublicationYear((string) $year), 409, 'Start a new registration preview to prepare the DOI and publication year.');

        $resource->doi = $doi;
        $resource->publication_year = (int) $year;

        return $resource;
    }

    public function previewedParent(IgsnRegistrationItem $item): ?string
    {
        if ($item->resource_id === null) {
            return null;
        }
        $planned = $item->run->parent_dependencies[$item->resource_id]['identifier'] ?? null;
        $relationship = data_get($item->preview_payload, 'data.attributes.relatedIdentifiers.0');
        $identifier = data_get($relationship, 'relatedIdentifier');

        return is_string($planned) && is_string($identifier) && strcasecmp($planned, $identifier) === 0
            && data_get($relationship, 'relationType') === 'IsPartOf' ? $identifier : null;
    }

    /** @return array<string, mixed> */
    public function payload(Resource $resource, ?string $registrationParent = null, bool $update = false): array
    {
        $resource->loadMissing(Resource::DATACITE_EXPORT_RELATIONS);
        if ($update) {
            $payload = $this->payloads->metadataUpdate($resource, $this->prefix());

            // Metadata-only updates have no publish event and need no remote lifecycle read.
            return DataCiteMemberApiClient::protectTombstonePayload($payload['data']['id'], $payload, false) ?? $payload;
        }

        return $this->payloads->publication($resource, explode('/', (string) $resource->doi, 2)[0], [$this->prefix()], true,
            registrationParent: $registrationParent, registrationPreview: true);
    }

    /** @param ParentLinks $parents */
    public function single(Resource $resource, User $user, array $parents, bool $update = false): IgsnRegistrationRun
    {
        $parent = $update ? null : $this->dependencies->assertReady($resource, simulation: true);
        $payload = $this->payload($resource, $parent, $update);
        $fingerprint = $this->fingerprint($resource, planned: true);

        return DB::transaction(function () use ($resource, $user, $payload, $fingerprint, $parents, $update): IgsnRegistrationRun {
            $run = IgsnRegistrationRun::create([
                'initiated_by_user_id' => $user->id, 'activity_actor' => app(UserActivityService::class)->actor($user),
                'status' => IgsnRegistrationRunStatus::COMPLETED, 'is_simulation' => true, 'test_mode' => true,
                'datacite_endpoint' => '', 'parent_dependencies' => $parents,
                'total' => 1, 'processed' => 1, 'started_at' => now(), 'completed_at' => now(),
            ]);
            $run->items()->create([
                'resource_id' => $resource->id, 'identifier' => $resource->doi,
                'operation' => $update ? 'update' : 'register',
                'status' => IgsnRegistrationItemStatus::PREVIEW_READY,
                'approval_fingerprint' => $fingerprint, 'preview_payload' => $payload, 'processed_at' => now(),
            ]);

            return $run->refresh();
        });
    }

    public function confirm(IgsnRegistrationRun $run, User $user): IgsnRegistrationRun
    {
        return DB::transaction(function () use ($run, $user): IgsnRegistrationRun {
            $run = IgsnRegistrationRun::query()->lockForUpdate()->findOrFail($run->id);
            abort_unless($run->is_simulation && $run->status->isTerminal(), 409, 'Only a finished simulation can be confirmed.');
            if ($run->preview_confirmed_at !== null) {
                return $run;
            }
            abort_unless($this->modes->shouldUseTestMode($user) && $this->modes->shouldUseTestMode($run->initiatedBy),
                409, 'The DataCite mode changed. Reopen the IGSN list to see its current status.');

            $run->items()->where('status', IgsnRegistrationItemStatus::PREVIEW_READY)
                ->whereNull('preview_confirmed_at')->chunkById(50, function (Collection $items) use ($run): void {
                    $resources = Resource::query()->with(Resource::DATACITE_EXPORT_RELATIONS)
                        ->whereKey($items->pluck('resource_id')->all())->orderBy('id')->lockForUpdate()->get()->keyBy('id');
                    foreach ($items as $item) {
                        $resource = $resources->get($item->resource_id);
                        $metadata = $resource?->igsnMetadata;
                        if ($resource === null || $metadata === null
                            || ! $this->fingerprints($resource, planned: $run->parent_dependencies !== null)->matches($item->approval_fingerprint)) {
                            $item->update(['status' => IgsnRegistrationItemStatus::FAILED, 'error_message' => 'The sample or its landing page changed. Start a new preview.']);
                            $run->increment('failed');

                            continue;
                        }
                        try {
                            if ($item->operation !== 'update') {
                                $this->dependencies->assertReady($resource, simulation: true, run: $run);
                            }
                        } catch (DataCiteVerificationException $exception) {
                            $item->update(['status' => IgsnRegistrationItemStatus::FAILED, 'error_message' => $exception->getMessage()]);
                            $run->increment('failed');

                            continue;
                        }
                        if ($metadata->simulated_registered_at === null) {
                            $metadata->update(['simulated_registered_at' => now()]);
                        }
                        $item->update(['preview_confirmed_at' => now()]);
                    }
                });
            $run->update(['preview_confirmed_at' => now()]);
            DB::afterCommit(function () use ($run, $user): void {
                $activities = app(UserActivityService::class);
                $activities->summary($activities->actor($user), 'IGSN registration simulation', $run->id,
                    ['simulated' => $run->items()->whereNotNull('preview_confirmed_at')->count(), 'failed' => $run->failed], true);
            });

            return $run;
        }, 3);
    }

    private function prefix(): string
    {
        return strtolower(trim((string) config('datacite.production.igsn_prefix')));
    }
}

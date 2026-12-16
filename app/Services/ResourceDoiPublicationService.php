<?php

declare(strict_types=1);

namespace App\Services;

use App\Exceptions\DataCiteVerificationException;
use App\Jobs\VerifyIgsnPublicationJob;
use App\Models\IgsnRegistrationItem;
use App\Models\IgsnRegistrationRun;
use App\Models\Resource;
use App\Models\ResourceDoiPublication;
use App\Services\DataCite\DataCiteProfileResourceService;
use App\Services\Igsn\IgsnPublicationCheckService;
use App\Support\DataCiteRegistrationEvidence;
use App\Support\IgsnApprovalFingerprints;
use App\Support\IgsnIdentifier;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Throwable;

/** Coordinates an explicitly approved publication; never called by metadata sync. */
class ResourceDoiPublicationService
{
    public function __construct(
        private readonly DataCiteMemberApiClient $client,
        private readonly DataCiteRegistrationVerifierService $verifier,
        private readonly ResourceDoiPublicationTargetService $targets,
    ) {}

    /** Clear the CSV default only when its first production registration is actually attempted. */
    public static function clearImportedIgsnYear(Resource $resource, ?IgsnRegistrationItem $item = null): void
    {
        if ($resource->publication_year === null || $resource->igsnMetadata?->csv_filename === null) {
            return;
        }
        DB::transaction(function () use ($resource, $item): void {
            $current = Resource::whereKey($resource->id)->lockForUpdate()->firstOrFail();
            if ($current->doi !== $resource->doi || $current->publication_year === null || $current->igsnMetadata?->csv_filename === null
                || $current->hasConfirmedIgsnRegistration()) {
                return;
            }
            $pending = $current->latestDoiPublication;
            $approvedPublication = $pending?->operation === 'igsn_publication' && $pending->active_resource_id !== null
                && $pending->metadata_hash === self::metadataHash($current);
            $planned = $item?->run->parent_dependencies !== null;
            $approvedItem = $item !== null && self::approvalFingerprints($current, $planned)->matches($item->approval_fingerprint);
            $current->update(['publication_year' => null]);
            // Only the local approval changes. The journal keeps the year sent in the original request.
            if ($approvedPublication) {
                $pending->update(['metadata_hash' => self::metadataHash($current)]);
            }
            if ($approvedItem) {
                $item->update(['approval_fingerprint' => self::approvalFingerprint($current, $planned)]);
            }
        });
        $resource->refresh();
    }

    private function rejectRegisteredIgsn(Resource $resource, DataCiteRegistrationEvidence $evidence): void
    {
        if (! $evidence->isRegistered()) {
            return;
        }
        app(IgsnPublicationCheckService::class)->confirmRegistrations([$resource->id => IgsnPublicationCheckService::registrationCheck($evidence)]);
        throw DataCiteVerificationException::igsnAlreadyRegistered();
    }

    public function verifyHistoricalIgsn(Resource $resource): void
    {
        $doi = IgsnIdentifier::forRegistration((string) $resource->doi, $this->client->igsnPrefix());
        $this->rejectRegisteredIgsn($resource, $this->verifier->verify($this->client, $doi));
    }

    /** @return array<string, mixed> */
    public function publish(Resource $resource, ?string $prefix = null, bool $igsn = false, ?int $actorId = null, ?IgsnRegistrationRun $run = null): array
    {
        return Cache::lock('datacite:publication:'.$resource->id, 300)->block(5, function () use ($resource, $prefix, $igsn, $actorId, $run): array {
            $current = Resource::query()->with(Resource::DATACITE_EXPORT_RELATIONS)->findOrFail($resource->id);
            if ($current->igsnMetadata !== null && ! $igsn) {
                throw new DataCiteVerificationException('igsn_registration_required', 'Use the IGSN list to register this sample.');
            }
            if ($igsn) {
                if ($current->hasConfirmedIgsnRegistration()) {
                    throw DataCiteVerificationException::igsnAlreadyRegistered();
                }
                self::clearImportedIgsnYear($current);
            }
            $pending = ResourceDoiPublication::where('resource_id', $current->id)
                ->whereNotIn('status', ['succeeded', 'failed', 'superseded'])->latest('id')->first();
            if ($pending !== null) {
                $pending->assertContext($this->client);
                if (in_array($pending->status, ['remote_write_started', 'pending_reconciliation'], true)) {
                    return $this->reconcile($current, $pending);
                }
                try {
                    $this->assertCurrent($current, $pending);
                } catch (DataCiteVerificationException $exception) {
                    $pending->update(['status' => 'superseded', 'last_error' => $exception->getMessage()]);
                    throw $exception;
                }

                return $this->execute($current, $pending, $run);
            }
            app(EmbargoService::class)->normalizeResource($current);
            $doi = trim((string) $current->doi);
            $prefix = $doi !== '' ? explode('/', $doi, 2)[0] : trim((string) $prefix);
            $allowed = $igsn && ! $this->client->isTestMode() ? [$this->client->igsnPrefix()] : $this->client->prefixes();
            $parent = $igsn ? app(IgsnRegistrationDependenciesService::class)->assertReady($current, simulation: false, run: $run) : null;
            $payload = app(DataCitePayloadService::class)->publication($current, $prefix, $allowed, $igsn, registrationParent: $parent);
            if ($igsn) {
                $doi = (string) $payload['data']['attributes']['doi'];
                $prefix = explode('/', $doi, 2)[0];
            }
            $target = (string) $payload['data']['attributes']['url'];
            $repository = $this->client->repositoryClientId($doi !== '' ? $doi : $prefix);
            $evidence = $doi !== '' ? $this->verifier->verify($this->client, $doi) : null;
            if ($igsn && $evidence !== null) {
                $this->rejectRegisteredIgsn($current, $evidence);
            }
            $pending = DB::transaction(function () use ($current, $prefix, $doi, $repository, $target, $payload, $evidence, $actorId, $igsn): ResourceDoiPublication {
                Resource::whereKey($current->id)->lockForUpdate()->firstOrFail();

                return ResourceDoiPublication::create([
                    'operation' => $igsn ? 'igsn_publication' : 'doi_publication',
                    'uuid' => (string) Str::uuid(), 'resource_id' => $current->id, 'user_id' => $actorId ?? auth()->id(),
                    'test_mode' => $this->client->isTestMode(), 'endpoint' => $this->client->endpoint(),
                    'repository' => $repository, 'prefix' => $prefix, 'doi' => $doi !== '' ? $doi : null,
                    'target_url' => $target, 'metadata_hash' => self::metadataHash($current),
                    'payload' => $payload, 'previous_state' => $evidence?->state, 'status' => 'prepared', 'attempts' => 0,
                ]);
            });
            // An earlier embargo POST may already have succeeded. Preserve that
            // ambiguity rather than creating another DOI through the new workflow.
            if ($current->embargo_registration_started_at !== null) {
                $pending->update(['status' => 'pending_reconciliation']);

                return $this->reconcile($current, $pending);
            }

            return $this->execute($current, $pending, $run);
        });
    }

    /** @return array<string, mixed> */
    private function execute(Resource $resource, ResourceDoiPublication $publication, ?IgsnRegistrationRun $run): array
    {
        try {
            $this->assertCurrent($resource, $publication, $run, checkIgsnParents: true);
            DB::transaction(function () use ($resource, $publication): void {
                $current = Resource::whereKey($resource->id)->lockForUpdate()->firstOrFail();
                $this->assertCurrent($current, $publication);
                $page = $current->landingPage()->lockForUpdate()->firstOrFail();
                if ($publication->operation === 'igsn_publication' && $publication->doi !== null) {
                    $page->useRegistrationDoi((string) $current->doi, $publication->doi);
                }
                if (! $page->is_published) {
                    $page->publish();
                } elseif ($page->isDirty('doi_prefix')) {
                    $page->save();
                }
                $publication->update(['status' => 'landing_page_published', 'last_error' => null]);
            });
            $resource = $resource->fresh(Resource::DATACITE_EXPORT_RELATIONS) ?? throw new \RuntimeException('Resource disappeared.');
            $this->targets->assertReachable($resource, $publication->target_url);
            $this->assertCurrent($resource, $publication);
            $payload = $publication->payload;
            $beforeWrite = function (array &$outgoing, ?DataCiteRegistrationEvidence $evidence = null) use ($resource, $publication, $run): void {
                $this->assertCurrent($resource, $publication, $run, checkIgsnParents: true);
                $savedPayload = $publication->payload;
                if ($publication->operation === 'igsn_publication') {
                    if ($evidence?->isRegistered()) {
                        if ($publication->attempts > 0) {
                            throw new DataCiteVerificationException('doi_publication_unconfirmed', 'Check the outcome of the earlier IGSN publication.', true);
                        }
                        $this->rejectRegisteredIgsn($resource, $evidence);
                    }
                    if ($publication->attempts === 0) {
                        $year = (string) now(config('app.timezone'))->year;
                        $outgoing['data']['attributes']['publicationYear'] = $year;
                        $savedPayload['data']['attributes']['publicationYear'] = $year;
                    } else {
                        $outgoing['data']['attributes']['publicationYear'] = $savedPayload['data']['attributes']['publicationYear'];
                    }
                }
                $publication->update(['payload' => $savedPayload, 'status' => 'remote_write_started', 'attempts' => $publication->attempts + 1]);
            };
            if ($publication->doi === null || $publication->previous_state === 'missing') {
                $response = $this->client->createDoi($payload, allowRetry: false, beforeWrite: $beforeWrite);
            } else {
                $payload['data']['id'] = $publication->doi;
                if ($publication->previous_state === 'findable') {
                    unset($payload['data']['attributes']['event']);
                }
                $response = $this->client->updateDoi($publication->doi, $payload, beforeWrite: $beforeWrite, publicationId: $publication->id);
            }
            $response->throw();
            $doi = $response->json('data.id');
            if (! is_string($doi) || ($publication->doi !== null && strcasecmp($doi, $publication->doi) !== 0)
                || ! str_starts_with(strtolower($doi), strtolower($publication->prefix).'/')) {
                throw new DataCiteVerificationException('doi_publication_unconfirmed', 'DataCite did not confirm the expected DOI.', true);
            }
            $evidence = $this->verifier->fromResponse($this->client, $doi, $response);
            if ($evidence->state !== 'findable' || $evidence->url !== $publication->target_url) {
                throw new DataCiteVerificationException('doi_publication_unconfirmed', 'DataCite did not confirm publication and the approved landing-page URL.', true);
            }
            if (! $this->matchesIgsnPublicationYear($publication, $evidence)) {
                throw new DataCiteVerificationException('doi_publication_unconfirmed', 'DataCite did not confirm the submitted IGSN publication year.', true);
            }
            // Persist the remotely accepted identifier before finalizing local state.
            $publication->update(['doi' => $doi]);

            return $this->complete($resource, $publication);
        } catch (Throwable $exception) {
            $uncertain = $publication->fresh()?->status === 'remote_write_started';
            if ($exception instanceof RequestException && in_array($exception->response->status(), [400, 401, 403, 422, 429], true)) {
                $uncertain = false;
            }
            $publication->update([
                'status' => $uncertain ? 'pending_reconciliation' : 'failed',
                'last_error' => $exception->getMessage(),
                'last_error_code' => $exception instanceof DataCiteVerificationException ? $exception->reason : 'datacite_publication_failed',
            ]);
            if (! $uncertain) {
                throw $exception;
            }

            return $this->pendingResponse($publication);
        }
    }

    /** @return array<string, mixed> */
    private function reconcile(Resource $resource, ResourceDoiPublication $publication): array
    {
        try {
            $publication->assertContext($this->client);
            if ($publication->doi !== null) {
                $response = $this->client->getDoi($publication->doi);
                $response->throw();
                $records = [$response->json('data')];
            } else {
                $response = $this->client->findDoisByUrl($publication->target_url, $publication->prefix);
                $response->throw();
                $records = $response->json('data');
            }
            $sentAttributes = $publication->payload['data']['attributes'];
            $matches = [];
            foreach (is_array($records) ? $records : [] as $record) {
                if (! is_array($record) || ! is_string($record['id'] ?? null)
                    || ! str_starts_with(strtolower($record['id']), strtolower($publication->prefix).'/')) {
                    continue;
                }
                // Search results can be stale: verify each candidate individually.
                $candidate = $this->client->getDoi($record['id']);
                $candidate->throw();
                $evidence = $this->verifier->fromResponse($this->client, $record['id'], $candidate);
                if ($evidence->state === 'findable' && $evidence->url === $publication->target_url
                    && $this->matchesIgsnPublicationYear($publication, $evidence)
                    && $this->matchesMetadata($sentAttributes, $candidate->json('data.attributes'))) {
                    $matches[] = $record['id'];
                }
            }
            if (count($matches) !== 1) {
                throw new \RuntimeException('The earlier publication is not uniquely confirmed. No second create request was sent.');
            }
            $publication->update(['doi' => $matches[0]]);
            $this->targets->assertReachable($resource, $publication->target_url);

            return $this->complete($resource, $publication);
        } catch (Throwable $exception) {
            $publication->update(['status' => 'pending_reconciliation', 'last_error' => $exception->getMessage()]);

            return $this->pendingResponse($publication);
        }
    }

    /** @return array<string, mixed> */
    private function complete(Resource $resource, ResourceDoiPublication $publication): array
    {
        DB::transaction(function () use ($resource, $publication): void {
            $current = Resource::whereKey($resource->id)->lockForUpdate()->firstOrFail();
            $localDoi = $publication->operation === 'igsn_publication'
                ? IgsnIdentifier::forRegistration((string) $current->doi, $publication->prefix)
                : $current->doi;
            if ($localDoi && strcasecmp($localDoi, (string) $publication->doi) !== 0) {
                throw new \RuntimeException('The resource DOI changed. Publication needs manual reconciliation.');
            }
            if ($current->landingPage?->is_published !== true || $current->landingPage->is_tombstone) {
                throw new \RuntimeException('The landing page changed. Publication needs manual reconciliation.');
            }
            $this->assertCurrent($current, $publication);
            $current->doi = $publication->doi;
            $current->publication_year = (int) $publication->payload['data']['attributes']['publicationYear'];
            $current->embargo_registration_started_at = null;
            $current->embargo_registration_prefix = null;
            $current->embargo_registration_access_level = null;
            $current->save();
            app(ResourceStorageService::class)->ensureSystemDate($current, 'Issued');
            if ($publication->operation === 'igsn_publication' && ! $publication->test_mode) {
                VerifyIgsnPublicationJob::schedule($current->id);
            }
            $publication->update(['status' => 'succeeded', 'completed_at' => now(), 'last_error' => null, 'last_error_code' => null]);
        });

        // Completion is reached only after authenticated findable-state verification.
        // Preserve that evidence for curation consumers of the registration response.
        return [
            'data' => [
                'id' => $publication->doi,
                'type' => 'dois',
                'attributes' => ['doi' => $publication->doi, 'state' => 'findable', 'url' => $publication->target_url],
            ],
            'publication' => $publication->summary(),
            'complete' => true,
        ];
    }

    private function assertCurrent(Resource $resource, ResourceDoiPublication $publication, ?IgsnRegistrationRun $run = null, bool $checkIgsnParents = false): void
    {
        $publication->assertContext($this->client);
        $current = $resource->fresh(Resource::DATACITE_EXPORT_RELATIONS);
        if ($current === null || $current->landingPage?->is_tombstone
            || self::metadataHash($current) !== $publication->metadata_hash
            || $this->targets->target($current) !== $publication->target_url) {
            throw new DataCiteVerificationException('doi_publication_superseded', 'The approved metadata or landing page changed. Review the record and confirm publication again.');
        }
        if ($checkIgsnParents && $publication->operation === 'igsn_publication') {
            $parent = app(IgsnRegistrationDependenciesService::class)->assertReady($current, simulation: false, run: $run);
            $relationships = $this->attributes($current, $parent)['relatedIdentifiers'] ?? [];
            if ($relationships != ($publication->payload['data']['attributes']['relatedIdentifiers'] ?? [])) {
                throw new DataCiteVerificationException('igsn_parent_changed', 'The approved parent relationship changed. Start a newly confirmed registration.');
            }
        }
    }

    /** @return array<string, mixed> */
    private function attributes(Resource $resource, ?string $registrationParent = null): array
    {
        return app(DataCiteProfileResourceService::class)->registrationAttributes($resource, registrationParent: $registrationParent);
    }

    private static function metadataHash(Resource $resource): string
    {
        $attributes = app(DataCiteProfileResourceService::class)->registrationAttributes($resource);

        return hash('sha256', json_encode($attributes, JSON_THROW_ON_ERROR));
    }

    public static function approvalFingerprint(Resource $resource, bool $plannedIgsn = false): string
    {
        return self::approvalFingerprints($resource, $plannedIgsn)->current;
    }

    public static function approvalFingerprints(Resource $resource, bool $plannedIgsn = false): IgsnApprovalFingerprints
    {
        $resource->loadMissing(Resource::DATACITE_EXPORT_RELATIONS);
        $page = $resource->landingPage;

        $attributes = app(DataCiteProfileResourceService::class)->registrationAttributes($resource, resolveIgsnParent: ! $plannedIgsn);
        $approval = [
            ['data' => ['type' => 'dois', 'attributes' => $attributes]],
            $page?->template, $page?->external_url,
            $page?->is_tombstone, url('/datasets/'.$resource->id),
        ];
        if ($plannedIgsn) {
            // The run checks resolved ancestors separately. Hash the stored links
            // without making the approval depend on an expected parent publication.
            $approval[] = $resource->igsnMetadata?->parent_resource_id;
            $approval[] = $resource->igsnMetadata?->description_json['parent_igsn_handle'] ?? null;
        }

        return IgsnApprovalFingerprints::forPublication($approval, $plannedIgsn);
    }

    private function matchesIgsnPublicationYear(ResourceDoiPublication $publication, DataCiteRegistrationEvidence $evidence): bool
    {
        if ($publication->operation !== 'igsn_publication') {
            return true;
        }
        $sentYear = $publication->payload['data']['attributes']['publicationYear'] ?? null;

        return $evidence->publicationYear !== null && ($sentYear === $evidence->publicationYear || $sentYear === (string) $evidence->publicationYear);
    }

    /** @param array<string, mixed> $expected */
    private function matchesMetadata(array $expected, mixed $actual): bool
    {
        if (! is_array($actual)) {
            return false;
        }
        unset($expected['event'], $expected['prefix']);
        foreach ($expected as $key => $value) {
            if (! array_key_exists($key, $actual) || $value != $actual[$key]) {
                return false;
            }
        }

        return true;
    }

    /** @return array<string, mixed> */
    private function pendingResponse(ResourceDoiPublication $publication): array
    {
        return ['data' => ['id' => $publication->doi], 'publication' => $publication->summary(), 'complete' => false];
    }
}

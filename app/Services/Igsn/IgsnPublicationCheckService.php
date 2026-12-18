<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use App\Exceptions\DataCiteRequestDeferredException;
use App\Exceptions\DataCiteVerificationException;
use App\Models\Resource;
use App\Services\DataCiteMemberApiClient;
use App\Services\DataCiteRegistrationFactoryService;
use App\Services\DataCiteRegistrationVerifierService;
use App\Services\DataCiteRequestLimiter;
use App\Support\DataCiteRegistrationEvidence;
use App\Support\IgsnIdentifier;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

/** @phpstan-type RegistrationCheck array{doi: string, state: string, repository: string, publication_year: ?int, datacite_url: ?string, checked_at: string} */
final class IgsnPublicationCheckService
{
    public function __construct(
        private readonly DataCiteRegistrationFactoryService $clients,
        private readonly DataCiteRegistrationVerifierService $verifier,
        private readonly IgsnDoiResolutionService $resolver,
    ) {}

    /**
     * Capture an authenticated member lookup without claiming the DOI resolves to a public page.
     *
     * @return RegistrationCheck
     */
    public static function registrationCheck(DataCiteRegistrationEvidence $evidence): array
    {
        if ($evidence->testMode || ! $evidence->isRegistered()) {
            throw new DataCiteVerificationException('doi_registration_required', 'A production registration must be verified before recording its DOI.');
        }

        return [
            'doi' => $evidence->doi, 'state' => $evidence->state, 'repository' => $evidence->repository,
            'publication_year' => $evidence->publicationYear, 'datacite_url' => IgsnDoiResolutionService::reportUrl($evidence->url),
            'checked_at' => now()->utc()->format('Y-m-d H:i:s.u'),
        ];
    }

    /** @param array<int, RegistrationCheck> $checks */
    public function confirmRegistrations(array $checks): void
    {
        if ($checks === []) {
            return;
        }

        DB::transaction(function () use ($checks): void {
            $samples = Resource::query()->whereKey(array_keys($checks))->orderBy('id')->lockForUpdate()
                ->with(['igsnMetadata' => fn ($query) => $query->lockForUpdate(), 'landingPage' => fn ($query) => $query->lockForUpdate(), 'latestDoiPublication'])
                ->get()->keyBy('id');
            foreach ($checks as $id => $check) {
                $sample = $samples->get($id);
                $metadata = $sample?->igsnMetadata;
                if ($sample === null || $metadata === null || strcasecmp(IgsnIdentifier::forRegistration((string) $sample->doi), $check['doi']) !== 0
                    || $sample->needsIgsnReconciliation()) {
                    throw new DataCiteVerificationException('igsn_identifier_changed', 'The IGSN changed during verification. Review the sample before retrying.');
                }
                $prior = $metadata->publication_check;
                if (($metadata->publication_last_attempt['checked_at'] ?? '') > $check['checked_at']) {
                    if ($sample->hasConfirmedIgsnRegistration() && ($prior['owned'] ?? false) && strcasecmp((string) ($prior['doi'] ?? ''), $check['doi']) === 0) {
                        continue;
                    }
                    throw new DataCiteVerificationException('igsn_registration_changed', 'A newer publication check changed the registration status. Review the sample before retrying.');
                }

                $metadata->recordPublicationCheck($check + ['environment' => 'production', 'owned' => true, 'result' => 'registration_verified']);
                if (($prior['environment'] ?? null) === 'production' && ($prior['owned'] ?? false)
                    && strcasecmp((string) ($prior['doi'] ?? ''), $check['doi']) === 0 && ($prior['state'] ?? null) === $check['state']
                    && ($prior['repository'] ?? null) === $check['repository'] && ($prior['datacite_url'] ?? null) === $check['datacite_url']
                    && isset($prior['fingerprint'])) {
                    // Keep the result and timestamp of the last independent landing-page check.
                    $metadata->publication_check = array_replace($prior, ['publication_year' => $check['publication_year']]);
                }
                $metadata->upload_error_message = null;
                $metadata->setRelation('resource', $sample);
                $metadata->save();
                $page = $sample->landingPage;
                if ($page !== null && IgsnIdentifier::isValidHandle((string) $sample->doi)
                    && ($page->doi_prefix === null || strcasecmp($page->doi_prefix, (string) $sample->doi) === 0)) {
                    $page->useRegistrationDoi((string) $sample->doi, $check['doi']);
                    $page->save();
                }
                if ($sample->publication_year !== $check['publication_year'] && ($check['publication_year'] !== null || $metadata->csv_filename !== null)) {
                    $sample->update(['publication_year' => $check['publication_year']]);
                }
            }
        });
    }

    /**
     * @param  array<string, mixed>|null  $priorAttempt
     * @return array<string, mixed>
     */
    public function observe(Resource $sample, bool $deferWhenLimited = false, ?array $priorAttempt = null): array
    {
        $started = hrtime(true);
        $check = $this->check($sample, $deferWhenLimited, $priorAttempt);
        $check['duration_ms'] = (int) ((hrtime(true) - $started) / 1_000_000);

        return $check;
    }

    /**
     * @param  array<string, mixed>|null  $priorAttempt
     * @return array<string, mixed>
     */
    private function check(Resource $sample, bool $deferWhenLimited, ?array $priorAttempt): array
    {
        $raw = (string) $sample->doi;
        $doi = IgsnIdentifier::completeDoi($raw) ?? IgsnIdentifier::completeDoi(IgsnIdentifier::forRegistration($raw));
        $target = $sample->igsnPublicationTarget();
        $check = [
            'doi' => $doi, 'environment' => 'production', 'expected' => IgsnDoiResolutionService::reportUrl($target),
            'fingerprint' => $sample->igsnPublicationFingerprint(), 'checked_at' => now()->utc()->format('Y-m-d H:i:s.u'),
            'previous_upload_status' => $sample->igsnMetadata?->upload_status,
            'previous_status' => $sample->publicStatus(),
        ];
        if ($doi === null) {
            return [...$check, 'result' => 'invalid_identifier'];
        }
        try {
            $client = $this->clients->clientForMode(false);
            if ((bool) config('datacite.test_mode') || $client->endpoint() === rtrim((string) config('datacite.test.endpoint'), '/')) {
                return [...$check, 'result' => 'retry', 'reason' => 'production_required'];
            }
            if (Resource::forDataCiteDoi($doi, $client->igsnPrefix())->whereKeyNot($sample->id)->exists()) {
                return [...$check, 'result' => 'ambiguous_identifier'];
            }
            $ownPrefix = str_starts_with(strtolower($doi), $client->igsnPrefix().'/');
            if ($ownPrefix) {
                $client->repositoryClientId($doi);
                $response = $client->getDoi($doi, $deferWhenLimited);
            } else {
                app(DataCiteRequestLimiter::class)->waitForSlot($deferWhenLimited);
                $response = Http::acceptJson()->connectTimeout(3)->timeout(10)->withoutRedirecting()
                    ->withUserAgent('ERNIE IGSN publication verifier/1.0 ('.config('app.url').')')
                    ->get($client->doiUrl($doi));
            }
            if (! $ownPrefix && $response->status() === 429) {
                app(DataCiteRequestLimiter::class)->imposeCooldown(DataCiteMemberApiClient::retryAfterSeconds($response));
            }
            $previous = $priorAttempt ?? $sample->igsnMetadata?->publication_last_attempt;
            $previousReason = ($previous['fingerprint'] ?? null) === $check['fingerprint'] ? ($previous['reason'] ?? null) : null;
            if ($response->status() === 404) {
                if ($ownPrefix && $sample->igsnMetadata?->isRegistered() && $previousReason !== 'datacite_404') {
                    return [...$check, 'result' => 'retry', 'reason' => 'datacite_404', 'retry_after' => 60];
                }

                return [...$check, 'result' => 'not_findable', 'state' => $ownPrefix ? 'missing' : 'not_findable', 'owned' => $ownPrefix];
            }
            $response->throw();
            $evidence = $this->verifier->fromRecord($client, $doi, $response->json('data'), requireOwnership: false);
            $check += ['state' => $evidence->state, 'repository' => $evidence->repository,
                'publication_year' => $evidence->publicationYear,
                'owned' => $ownPrefix && $evidence->repository === $client->repositoryClientId($doi),
                'datacite_url' => IgsnDoiResolutionService::reportUrl($evidence->url)];
            if ($evidence->state !== 'findable' || $target === null) {
                return [...$check, 'result' => $evidence->state !== 'findable' ? 'not_findable' : 'no_public_page'];
            }
            $resolution = $this->resolver->resolve($doi, $target, $sample->landingPage?->isExternal() ? null : $sample->id);
            if ($resolution['result'] === 'http_404' && $previousReason !== 'resolver_404') {
                return [...$check, ...$resolution, 'result' => 'retry', 'reason' => 'resolver_404', 'retry_after' => 60];
            }

            return [...$check, ...$resolution];
        } catch (DataCiteRequestDeferredException $error) {
            return [...$check, 'result' => 'retry', 'reason' => 'rate_limit', 'retry_after' => max(1, (int) ceil($error->retryAfterMilliseconds / 1000))];
        } catch (RequestException $error) {
            return [...$check, 'result' => 'retry', 'reason' => 'datacite_http_'.$error->response->status(),
                'retry_after' => DataCiteMemberApiClient::retryAfterSeconds($error->response)];
        } catch (ConnectionException|\RuntimeException|\InvalidArgumentException $error) {
            if ($error instanceof DataCiteVerificationException) {
                return [...$check, 'result' => 'retry', 'reason' => $error->reason];
            }

            // Keep the cause in the run so a systematic failure is diagnosable from the report.
            return [...$check, 'result' => 'retry', 'reason' => 'verification_unavailable',
                'error' => Str::limit(class_basename($error).': '.$error->getMessage(), 300)];
        }
    }

    /** @param array<string, mixed> $check */
    public function apply(int $id, array $check): bool
    {
        return DB::transaction(function () use ($id, $check): bool {
            $sample = Resource::query()->lockForUpdate()->find($id);
            if ($sample === null || ! $sample->isIgsn()) {
                return false;
            }
            $metadata = $sample->igsnMetadata()->lockForUpdate()->first();
            if ($metadata === null) {
                return false;
            }
            $sample->setRelation('igsnMetadata', $metadata);
            if ($sample->igsnPublicationFingerprint() !== $check['fingerprint']) {
                return false;
            }
            if (($metadata->publication_last_attempt['checked_at'] ?? '') > $check['checked_at']) {
                return false;
            }
            $last = $metadata->publication_last_attempt;
            // MySQL can reorder JSON object keys. A repeated observation is idempotent.
            if ($last == $check) {
                return true;
            }
            if ($metadata->upload_status !== $check['previous_upload_status']) {
                return false;
            }
            $metadata->recordPublicationCheck($check);
            if ($check['result'] === 'retry') {
                $metadata->saveQuietly();
            } else {
                $metadata->save();
            }

            return true;
        });
    }
}

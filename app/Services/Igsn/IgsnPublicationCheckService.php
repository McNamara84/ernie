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
use App\Support\IgsnIdentifier;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

final class IgsnPublicationCheckService
{
    public function __construct(
        private readonly DataCiteRegistrationFactoryService $clients,
        private readonly DataCiteRegistrationVerifierService $verifier,
        private readonly IgsnDoiResolutionService $resolver,
    ) {}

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
                    ->get($client->endpoint().'/dois/'.implode('/', array_map('rawurlencode', explode('/', $doi))));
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
            return [...$check, 'result' => 'retry', 'reason' => $error instanceof DataCiteVerificationException ? $error->reason : 'verification_unavailable'];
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

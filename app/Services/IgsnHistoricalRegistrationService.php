<?php

declare(strict_types=1);

namespace App\Services;

use App\Exceptions\DataCiteVerificationException;
use App\Services\Igsn\IgsnPublicationCheckService;
use Illuminate\Http\Client\HttpClientException;
use Illuminate\Support\Facades\Cache;

/** @phpstan-import-type RegistrationCheck from IgsnPublicationCheckService */
final class IgsnHistoricalRegistrationService
{
    private const LOOKUP_BATCH_SIZE = 25;

    public function __construct(
        private readonly DataCiteRegistrationFactoryService $registrations,
        private readonly DataCiteRegistrationVerifierService $verifier,
        private readonly IgsnExternalParentRegistrationService $external,
    ) {}

    /**
     * @param  list<string>  $identifiers
     * @return array<string, RegistrationCheck|true> Authenticated registrations carry evidence. External parents carry only a presence flag.
     */
    public function registeredForPlanning(array $identifiers, bool $includeExternalParents = true): array
    {
        if ($identifiers === []) {
            return [];
        }

        $client = $this->registrations->clientForMode(false);
        $keys = [];
        $external = [];
        foreach ($identifiers as $identifier) {
            if (str_starts_with($identifier, $client->igsnPrefix().'/')) {
                $keys[$identifier] = $this->cacheKey($client, 'plan-evidence', $identifier);
            } elseif ($includeExternalParents) {
                $external[] = $identifier;
            }
        }

        $registered = $this->external->verified($external);
        /** @var array<string, RegistrationCheck|false|null> $cached */
        $cached = Cache::many(array_values($keys));
        $remaining = [];
        foreach ($keys as $doi => $key) {
            $known = $cached[$key] ?? null;
            if (is_array($known)) {
                $registered[$doi] = $known;
            } elseif ($known !== false) {
                $remaining[$doi] = $key;
            }
        }

        foreach (array_chunk($remaining, self::LOOKUP_BATCH_SIZE, preserve_keys: true) as $batch) {
            $matches = $this->lookup($client, array_keys($batch));
            $results = [];
            foreach ($batch as $doi => $key) {
                $results[$key] = $matches[$doi] ?? false;
            }
            // Search results can lag. Writes use individual DOI evidence.
            Cache::putMany($results, now()->addMinutes(2));
            $registered += $matches;
        }

        return $registered;
    }

    public function isRegistered(string $identifier): bool
    {
        $client = $this->registrations->clientForMode(false);
        if (! str_starts_with($identifier, $client->igsnPrefix().'/')) {
            return isset($this->external->verified([$identifier])[$identifier]);
        }

        $key = $this->cacheKey($client, 'verified', $identifier);
        if (Cache::get($key) === true) {
            return true;
        }

        try {
            $registered = $this->verifier->verify($client, $identifier, deferWhenLimited: true)->isRegistered();
        } catch (\RuntimeException|HttpClientException) {
            throw $this->verificationFailed($identifier);
        }

        if ($registered) {
            // Reuse the exact evidence when checking the same dependency before
            // the member API write, where a new GET would compete with its slot.
            Cache::put($key, true, now()->addMinutes(2));
        }

        return $registered;
    }

    /**
     * @param  non-empty-list<string>  $dois
     * @return array<string, RegistrationCheck>
     */
    private function lookup(DataCiteMemberApiClient $client, array $dois): array
    {
        try {
            $response = $client->findRepositoryDois($dois, $client->igsnPrefix())->throw();
            $records = $response->json('data');
            if (! is_array($records) || (int) $response->json('meta.totalPages', 1) > 1) {
                throw new DataCiteVerificationException('igsn_historical_lookup_invalid', 'DataCite returned an incomplete DOI search result.');
            }

            $matched = [];
            foreach ($records as $record) {
                $id = data_get($record, 'id');
                $doi = is_string($id) ? strtolower(trim($id)) : '';
                if (! in_array($doi, $dois, true) || array_key_exists($doi, $matched)) {
                    throw new DataCiteVerificationException('igsn_historical_lookup_invalid', 'DataCite returned unexpected DOI identities.');
                }
                $evidence = $this->verifier->fromRecord($client, $doi, $record);
                $matched[$doi] = $evidence->isRegistered() ? IgsnPublicationCheckService::registrationCheck($evidence) : null;
            }

            return array_filter($matched);
        } catch (\RuntimeException|HttpClientException) {
            throw $this->verificationFailed(implode(', ', $dois));
        }
    }

    private function cacheKey(DataCiteMemberApiClient $client, string $kind, string $doi): string
    {
        return 'igsn:registration:historical:'.$kind.':'.hash('sha256', $client->contextFingerprint().'|'.$doi);
    }

    private function verificationFailed(string $identifiers): DataCiteVerificationException
    {
        return new DataCiteVerificationException('igsn_parent_unverified', "Registration of IGSN(s) {$identifiers} could not be verified. Try again after checking their registration.", true);
    }
}

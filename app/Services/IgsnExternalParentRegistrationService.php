<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\IgsnIdentifier;
use Illuminate\Http\Client\Pool;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

final class IgsnExternalParentRegistrationService
{
    /**
     * @param  list<string>  $identifiers  Canonical, distinct identifiers.
     * @return array<string, true>
     */
    public function verified(array $identifiers): array
    {
        $verified = [];
        $dois = [];
        $handles = [];
        foreach ($identifiers as $identifier) {
            if (Cache::get($this->cacheKey($identifier)) === true) {
                $verified[$identifier] = true;
            } elseif (IgsnIdentifier::legacyHandle($identifier) !== null) {
                $handles[] = $identifier;
            } elseif (IgsnIdentifier::completeDoi($identifier) === $identifier) {
                $dois[] = $identifier;
            }
        }
        if ($handles === [] && $dois === []) {
            return $verified;
        }

        $doiGroups = array_chunk($dois, 10);
        $responses = Http::pool(function (Pool $pool) use ($doiGroups, $handles): array {
            $requests = [];
            foreach ($doiGroups as $index => $group) {
                $query = implode(' OR ', array_map(fn (string $doi): string => '"'.addcslashes($doi, '\\"').'"', $group));
                $requests[] = $pool->as("dois-{$index}")->acceptJson()->withoutRedirecting()->connectTimeout(2)->timeout(5)
                    ->get('https://api.datacite.org/dois', [
                        'client-type' => 'igsnCatalog',
                        'disable-facets' => 'true',
                        'page[size]' => count($group),
                        'query' => 'doi:('.$query.')',
                    ]);
            }
            foreach ($handles as $identifier) {
                $requests[] = $pool->as($identifier)->acceptJson()->withoutRedirecting()->connectTimeout(2)->timeout(5)
                    ->get('https://hdl.handle.net/api/handles/'.$identifier);
            }

            return $requests;
        }, concurrency: 8);

        $newlyVerified = [];
        foreach ($doiGroups as $index => $group) {
            $response = $responses["dois-{$index}"] ?? null;
            if ($response instanceof Response && $response->successful()) {
                $newlyVerified += $this->verifiedDois($response, $group);
            }
        }
        foreach ($handles as $identifier) {
            $response = $responses[$identifier] ?? null;
            $handle = $response instanceof Response ? $response->json('handle') : null;
            if ($response instanceof Response && $response->successful() && $response->json('responseCode') === 1
                && is_string($handle) && strtoupper($handle) === $identifier) {
                $newlyVerified[$identifier] = true;
            }
        }
        foreach ($newlyVerified as $identifier => $confirmed) {
            Cache::put($this->cacheKey($identifier), $confirmed, now()->addMinute());
        }

        return $verified + $newlyVerified;
    }

    /**
     * @param  list<string>  $expected
     * @return array<string, true>
     */
    private function verifiedDois(Response $response, array $expected): array
    {
        $verified = [];
        $records = $response->json('data');
        if (! is_array($records)) {
            return [];
        }
        foreach ($records as $record) {
            $id = data_get($record, 'id');
            $doi = data_get($record, 'attributes.doi');
            if (is_string($id) && is_string($doi) && strcasecmp($id, $doi) === 0
                && in_array(strtolower($doi), $expected, true)
                && data_get($record, 'attributes.state') === 'findable'
                && data_get($record, 'attributes.types.resourceTypeGeneral') === 'PhysicalObject') {
                $verified[strtolower($doi)] = true;
            }
        }

        return $verified;
    }

    private function cacheKey(string $identifier): string
    {
        return 'igsn:registration:external-parent:'.hash('sha256', $identifier);
    }
}

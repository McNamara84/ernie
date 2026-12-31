<?php

declare(strict_types=1);

namespace App\Services;

use App\Enums\DoiRegistrationStatus;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Asks doi.org whether a DOI is registered.
 *
 * doi.org knows the DOIs of DataCite and of all other registration agencies. It
 * also knows DOIs that DataCite does not list publicly, and it answers much
 * faster than the DataCite REST API, which matters while a curator is waiting.
 */
final readonly class DoiRegistrationLookupService
{
    /** Response codes of the Handle API: the DOI exists, with or without a URL. */
    private const array REGISTERED_CODES = [1, 200];

    private const int NOT_FOUND_CODE = 100;

    public function __construct(private DoiSuggestionService $dois) {}

    public function status(string $doi): DoiRegistrationStatus
    {
        $doi = $this->dois->normalizeDoi($doi);

        try {
            $response = Http::acceptJson()
                ->withoutRedirecting()
                ->connectTimeout(2)
                ->timeout(5)
                ->get('https://doi.org/api/handles/'.rawurlencode($doi).'?type=URL');
        } catch (ConnectionException $exception) {
            Log::warning('doi.org could not be reached to check a DOI', ['doi' => $doi, 'error' => $exception->getMessage()]);

            return DoiRegistrationStatus::UNKNOWN;
        }

        $code = $response->json('responseCode');

        if ($response->successful() && in_array($code, self::REGISTERED_CODES, true)) {
            return DoiRegistrationStatus::REGISTERED;
        }

        if ($code === self::NOT_FOUND_CODE) {
            return DoiRegistrationStatus::NOT_REGISTERED;
        }

        Log::warning('doi.org gave no usable answer about a DOI', ['doi' => $doi, 'status' => $response->status()]);

        return DoiRegistrationStatus::UNKNOWN;
    }
}

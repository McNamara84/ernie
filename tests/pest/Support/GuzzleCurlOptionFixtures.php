<?php

declare(strict_types=1);

use GuzzleHttp\Handler\CurlFactory;

/**
 * Run Guzzle's own raw-curl-option validation, which Http::fake() never reaches.
 * Guzzle 8 rejects options outside its allow-list only when a real cURL request starts.
 *
 * @param  array<string, mixed>  $options
 */
function assertGuzzleAcceptsCurlOptions(array $options): void
{
    foreach (['rejectUnsupportedCurlOptions', 'rejectConflictingCurlOptions'] as $method) {
        (new ReflectionMethod(CurlFactory::class, $method))->invoke(null, $options);
    }
}

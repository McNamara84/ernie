<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Refuses addresses with characters that are not valid UTF-8, for example q=M%FCller.
 *
 * This has to happen before the filters are read and before the cache lookup: such a
 * value cannot be written as JSON, so count fingerprints fail and cache keys collide.
 */
final class RejectMalformedQueryEncoding
{
    /** @param Closure(Request): Response $next */
    public function handle(Request $request, Closure $next): Response
    {
        // Checks the names and values of all parameters, also in nested lists.
        abort_unless(
            mb_check_encoding($request->query->all(), 'UTF-8'),
            400,
            'The address contains characters that are not valid UTF-8. Encode all query parameters as UTF-8.',
        );

        return $next($request);
    }
}

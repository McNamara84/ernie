<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Resolve bookmarked filter names before validation, pagination and cache lookup. */
final class NormalizeCommunityFilters
{
    /** @param Closure(Request): Response $next */
    public function handle(Request $request, Closure $next): Response
    {
        $query = $request->query;
        foreach (['datacenter' => 'community', 'datacenter_id' => 'community_id', 'without_datacenter' => 'without_community'] as $old => $new) {
            if ($query->has($old)) {
                if (! $query->has($new)) {
                    $query->set($new, $query->all()[$old]);
                }
                $query->remove($old);
            }
        }

        return $next($request);
    }
}

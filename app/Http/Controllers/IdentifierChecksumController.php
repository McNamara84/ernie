<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\IdentifierChecksumRequest;
use App\Support\Identifiers\IdentifierChecksum;
use Illuminate\Http\JsonResponse;

/**
 * Live check-digit feedback for the editor. Results keep the request order.
 *
 * The check is offline (no external service), so the response only depends
 * on the submitted values and is never cached.
 */
class IdentifierChecksumController extends Controller
{
    public function __invoke(IdentifierChecksumRequest $request): JsonResponse
    {
        $results = array_map(
            static fn (array $item): array => IdentifierChecksum::check($item['type'], $item['value'])->toArray(),
            $request->items(),
        );

        return response()->json(['results' => $results])->header('Cache-Control', 'no-store');
    }
}

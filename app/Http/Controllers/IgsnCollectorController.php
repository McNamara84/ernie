<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\UpdateIgsnCollectorRequest;
use App\Models\Resource;
use App\Services\Igsn\IgsnCollectorService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

final class IgsnCollectorController extends Controller
{
    public function __invoke(UpdateIgsnCollectorRequest $request, Resource $resource, IgsnCollectorService $collectors): JsonResponse
    {
        $data = $request->collector();
        DB::transaction(function () use ($resource, $data, $collectors): void {
            $current = Resource::query()->lockForUpdate()->findOrFail($resource->id);
            abort_unless($current->isIgsn(), 404);
            abort_if($current->landingPage?->is_tombstone === true, 409, 'Withdrawn records cannot be curated.');
            $metadata = $current->igsnMetadata()->lockForUpdate()->firstOrFail();
            $collectors->resolve($current, $metadata, $data);
        });

        return response()->json(['message' => 'Collector reviewed.']);
    }
}

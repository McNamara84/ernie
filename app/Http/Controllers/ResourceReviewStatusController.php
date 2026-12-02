<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\LandingPage\UpdateReviewStatusRequest;
use App\Models\Resource;
use App\Services\Resources\ResourceReviewStatusService;
use Illuminate\Http\JsonResponse;

final class ResourceReviewStatusController extends Controller
{
    public function __invoke(UpdateReviewStatusRequest $request, Resource $resource, ResourceReviewStatusService $service): JsonResponse
    {
        return response()->json([
            'review_status' => $service->update($resource->id, $request->integer('landing_page_id'), $request->boolean('enabled')),
        ]);
    }
}

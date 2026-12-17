<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\Community\StoreCommunityRequest;
use App\Http\Requests\Community\UpdateCommunityRequest;
use App\Models\Community;
use App\Services\CommunityNameService;
use Illuminate\Http\JsonResponse;

class CommunityController extends Controller
{
    /**
     * List all communities (for editor dropdown).
     */
    public function index(): JsonResponse
    {
        $communities = Community::query()
            ->orderBy('name')
            ->get(['id', 'name']);

        return response()->json($communities);
    }

    /**
     * Store a new community (Settings management).
     */
    public function store(StoreCommunityRequest $request, CommunityNameService $names): JsonResponse
    {
        $community = $names->create($request->validated('name'));

        return response()->json([
            ($request->routeIs('datacenters.*') ? 'datacenter' : 'community') => [
                'id' => $community->id,
                'name' => $community->name,
                'resources_count' => 0,
            ],
            'message' => 'Community created successfully.',
        ], 201);
    }

    public function update(UpdateCommunityRequest $request, Community $community, CommunityNameService $names): JsonResponse
    {
        $community = $names->rename($community, $request->validated('name'));

        return response()->json([
            ($request->routeIs('datacenters.*') ? 'datacenter' : 'community') => [
                'id' => $community->id,
                'name' => $community->name,
                'resources_count' => $community->resources()->count(),
            ],
            'message' => 'Community renamed successfully.',
        ]);
    }

    /**
     * Delete a community (blocked if resources are assigned).
     */
    public function destroy(Community $community): JsonResponse
    {
        if ($community->resources()->exists()) {
            return response()->json([
                'message' => 'Cannot delete community with assigned resources.',
            ], 422);
        }

        $community->delete();

        return response()->json([
            'message' => 'Community deleted successfully.',
        ]);
    }
}

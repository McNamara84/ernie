<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\Batch\AssignIgsnCommunityRequest;
use App\Http\Requests\Batch\DestroyIgsnsRequest;
use App\Models\Community;
use App\Models\Resource;
use App\Services\UserActivityService;
use App\Support\IgsnBulkOperation;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Controller for batch operations on IGSN resources.
 *
 * Every operation applies to the complete selection or leaves it unchanged.
 */
class BatchIgsnController extends Controller
{
    /**
     * Delete multiple IGSN resources.
     *
     * Only admins can delete IGSN resources.
     *
     * @throws ValidationException
     */
    public function destroy(DestroyIgsnsRequest $request): RedirectResponse
    {
        /** @var array{ids: array<int, int>} $validated */
        $validated = $request->validated();

        /** @var list<int> $ids */
        $ids = array_values($validated['ids']);

        // Use transaction with row locking for atomic validation + delete
        // This ensures no race condition between checking igsnMetadata and deleting
        DB::transaction(function () use ($ids): void {
            // Delete each resource individually to trigger Eloquent events/observers
            // This ensures ResourceObserver::deleted() fires and caches are invalidated
            foreach ($this->lockIgsns($ids) as $resource) {
                $resource->delete();
            }
        });

        $count = count($ids);
        $message = $count === 1
            ? 'IGSN deleted successfully.'
            : "{$count} IGSNs deleted successfully.";
        $listing = $request->query('view') === 'hierarchy'
            ? $request->only(['view', 'search', 'prefix', 'status', 'community_id', 'without_community', 'contact', 'sort', 'direction', 'per_page'])
            : [];

        return redirect()
            ->route('igsns.index', $listing)
            ->with('success', $message);
    }

    /**
     * Assign the selected IGSNs to one community, replacing any previous assignment.
     *
     * @throws ValidationException
     */
    public function assignCommunity(AssignIgsnCommunityRequest $request, UserActivityService $activities): JsonResponse
    {
        $ids = $request->resourceIds();
        $community = Community::query()->findOrFail($request->integer('community_id'));
        $user = $request->user();
        $actor = $activities->actor($user);
        $action = (string) $request->route()?->getName();
        $operationId = (string) Str::uuid();

        DB::transaction(function () use ($ids, $community, $user, $activities, $actor, $action, $operationId): void {
            $changed = 0;

            // Save each resource individually so that observers refresh the listing, portal and landing page caches
            foreach ($this->lockIgsns($ids, ['titles.titleType', 'igsnMetadata', 'resourceType', 'landingPage']) as $resource) {
                Gate::authorize('update', $resource);

                if ($resource->community_id === $community->id) {
                    continue;
                }

                $resource->update(['community_id' => $community->id, 'updated_by_user_id' => $user?->id]);
                $activities->record($actor, $action, 'changed the community of', $activities->subject($resource), ['community_id'], $operationId);
                $changed++;
            }

            if ($changed > 0) {
                $activities->summary($actor, 'IGSN community assignment', $operationId, ['successful' => $changed, 'failed' => 0]);
            }
        });

        $count = count($ids);

        return response()->json([
            'message' => ($count === 1 ? '1 IGSN' : "{$count} IGSNs")." assigned to {$community->name}.",
        ]);
    }

    /**
     * Lock the selected IGSNs in ID order. Requires an open transaction.
     *
     * @param  list<int>  $ids
     * @param  list<string>  $relations
     * @return Collection<int, Resource>
     *
     * @throws ValidationException
     */
    private function lockIgsns(array $ids, array $relations = []): Collection
    {
        $lockIds = $ids;
        sort($lockIds, SORT_NUMERIC);

        /** @var Collection<int, Resource> $resources */
        $resources = collect();

        foreach (array_chunk($lockIds, IgsnBulkOperation::DATABASE_CHUNK_SIZE) as $chunk) {
            $resources->push(...Resource::query()
                ->with($relations)
                ->whereIn('id', $chunk)
                ->whereHas('igsnMetadata')
                ->orderBy('id')
                ->lockForUpdate()
                ->get());
        }

        // Verify all resources are valid IGSNs
        if ($resources->count() !== count($ids)) {
            $lockedIds = $resources->pluck('id')->map(static fn (mixed $id): int => (int) $id)->all();
            $invalidId = array_values(array_diff($ids, $lockedIds))[0] ?? null;
            $invalidIndex = $invalidId === null ? false : array_search($invalidId, $ids, true);
            $messages = [
                'ids' => ['Some selected resources are not valid IGSNs.'],
            ];
            if ($invalidIndex !== false) {
                $messages["ids.{$invalidIndex}"] = ['The selected resource does not exist or is not an IGSN.'];
            }

            throw ValidationException::withMessages($messages);
        }

        return $resources;
    }
}

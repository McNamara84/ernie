<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\IgsnRegistrationItemStatus;
use App\Http\Requests\Batch\RegisterIgsnsRequest;
use App\Http\Requests\IgsnRegistrationItemsRequest;
use App\Models\IgsnRegistrationItem;
use App\Models\IgsnRegistrationRun;
use App\Models\User;
use App\Services\Igsn\Export\IgsnCoreDownloadService;
use App\Services\Igsn\Export\IgsnParentExportService;
use App\Services\IgsnRegistrationPlanService;
use App\Services\IgsnRegistrationPreviewService;
use App\Services\IgsnRegistrationRunPresenterService;
use App\Services\IgsnRegistrationRunService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Symfony\Component\HttpFoundation\Response;

final class BatchIgsnRegistrationController extends Controller
{
    public function __construct(
        private readonly IgsnRegistrationRunService $runs,
        private readonly IgsnRegistrationRunPresenterService $presenter,
    ) {}

    public function register(RegisterIgsnsRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $run = $this->runs->start($request->resourceIds(), $user, $request->parentApproval());

        return response()->json(['run' => $this->presenter->run($run)], 202);
    }

    public function plan(RegisterIgsnsRequest $request, IgsnRegistrationPlanService $plans): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $plan = $plans->prepare($request->resourceIds(), $user);

        return response()->json(['plan' => $plans->preview($plan, $user)])->header('Cache-Control', 'private, no-store');
    }

    public function show(IgsnRegistrationRun $registrationRun): JsonResponse
    {
        Gate::authorize('manage-igsn-registration-run', $registrationRun);

        return response()->json([
            'run' => $this->presenter->run($registrationRun->refresh()),
        ]);
    }

    public function items(
        IgsnRegistrationItemsRequest $request,
        IgsnRegistrationRun $registrationRun,
    ): JsonResponse {
        $query = IgsnRegistrationItem::query()
            ->where('run_id', $registrationRun->id)
            ->orderBy('id');

        $status = $request->status();
        if ($status !== null) {
            $query->where('status', $status);
        } elseif ($request->issuesOnly()) {
            $query->whereIn('status', [
                IgsnRegistrationItemStatus::FAILED,
                IgsnRegistrationItemStatus::CANCELLED,
            ]);
        }

        $items = $query->select(['id', 'run_id', 'resource_id', 'identifier', 'status', 'operation', 'attempts', 'last_http_status', 'error_message', 'processed_at'])->paginate(50);

        return response()->json([
            'items' => $items->getCollection()
                ->map(fn (IgsnRegistrationItem $item): array => $this->presenter->item($item))
                ->all(),
            'pagination' => [
                'current_page' => $items->currentPage(),
                'last_page' => $items->lastPage(),
                'total' => $items->total(),
            ],
        ]);
    }

    public function preview(IgsnRegistrationRun $registrationRun, int $item, IgsnRegistrationPreviewService $previews): JsonResponse
    {
        $preview = $this->previewItem($registrationRun, $item);
        $resource = $preview->resource;
        if ($preview->operation === 'update' && $resource?->igsnMetadata?->csv_filename !== null) {
            $previews->assertCurrent($preview, $resource);
        }
        $parent = $previews->previewedParent($preview);

        return response()->json([
            'payload' => $preview->preview_payload,
            'parent_needs_review' => $resource !== null && app(IgsnParentExportService::class)
                ->relationships($resource, $parent, registrationPreview: true)['needsReview'],
        ]);
    }

    public function previewCore(IgsnRegistrationRun $registrationRun, int $item, IgsnRegistrationPreviewService $previews, IgsnCoreDownloadService $downloads): Response
    {
        $preview = $this->previewItem($registrationRun, $item);
        $resource = $previews->coreResource($preview);
        $response = $downloads->download($resource, 'igsn-core-preview.xml', $previews->previewedParent($preview));
        $response->headers->set('Cache-Control', 'private, no-store');

        return $response;
    }

    private function previewItem(IgsnRegistrationRun $registrationRun, int $item): IgsnRegistrationItem
    {
        Gate::authorize('manage-igsn-registration-run', $registrationRun);
        abort_unless($registrationRun->is_simulation, 404);

        return $registrationRun->items()->where('status', IgsnRegistrationItemStatus::PREVIEW_READY)->findOrFail($item);
    }

    public function confirm(Request $request, IgsnRegistrationRun $registrationRun, IgsnRegistrationPreviewService $previews): JsonResponse
    {
        Gate::authorize('manage-igsn-registration-run', $registrationRun);
        /** @var User $user */
        $user = $request->user();

        return response()->json(['run' => $this->presenter->run($previews->confirm($registrationRun, $user))]);
    }

    public function cancel(Request $request, IgsnRegistrationRun $registrationRun): JsonResponse
    {
        Gate::authorize('manage-igsn-registration-run', $registrationRun);
        /** @var User $user */
        $user = $request->user();

        return response()->json([
            'run' => $this->presenter->run($this->runs->cancel($registrationRun, $user)),
        ]);
    }

    public function resume(Request $request, IgsnRegistrationRun $registrationRun): JsonResponse
    {
        Gate::authorize('manage-igsn-registration-run', $registrationRun);
        /** @var User $user */
        $user = $request->user();

        return response()->json([
            'run' => $this->presenter->run($this->runs->resume($registrationRun, $user)),
        ]);
    }

    public function retryFailed(Request $request, IgsnRegistrationRun $registrationRun): JsonResponse
    {
        Gate::authorize('manage-igsn-registration-run', $registrationRun);
        /** @var User $user */
        $user = $request->user();

        return response()->json([
            'run' => $this->presenter->run($this->runs->retryFailed($registrationRun, $user)),
        ]);
    }
}

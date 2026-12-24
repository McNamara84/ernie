<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\BackgroundJobOverviewRequest;
use App\Models\BackgroundJobRecord;
use App\Models\User;
use App\Services\BackgroundJobs\BackgroundJobControlService;
use App\Services\BackgroundJobs\BackgroundJobOverviewService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class BackgroundJobController extends Controller
{
    public function index(BackgroundJobOverviewRequest $request, BackgroundJobOverviewService $overview): JsonResponse
    {
        return response()->json($overview->overview($request->status(), $request->type(), $request->page()));
    }

    public function cancel(Request $request, BackgroundJobRecord $record, BackgroundJobControlService $control): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        return response()->json(['message' => $control->cancel($record, $user)]);
    }

    public function retry(Request $request, BackgroundJobRecord $record, BackgroundJobControlService $control): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        return response()->json(['message' => $control->retry($record, $user)]);
    }
}

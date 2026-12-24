<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\BackgroundJobOverviewRequest;
use App\Services\BackgroundJobs\BackgroundJobOverviewService;
use Illuminate\Http\JsonResponse;

final class BackgroundJobController extends Controller
{
    public function index(BackgroundJobOverviewRequest $request, BackgroundJobOverviewService $overview): JsonResponse
    {
        return response()->json($overview->overview($request->status(), $request->type(), $request->page()));
    }
}

<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\UserRole;
use App\Http\Requests\Batch\PreviewIgsnLandingPageSetupRequest;
use App\Http\Requests\Batch\StartIgsnLandingPageSetupRequest;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\User;
use App\Services\IgsnLandingPageSetupService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class IgsnLandingPageSetupController extends Controller
{
    public function __construct(private readonly IgsnLandingPageSetupService $setup) {}

    public function preview(PreviewIgsnLandingPageSetupRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        /** @var list<int|string> $ids */
        $ids = $request->validated('ids');

        return response()->json($this->setup->preview(
            $user, array_map(intval(...), $ids), $request->input('status') === 'published',
            $request->filled('landing_page_template_id') ? $request->integer('landing_page_template_id') : null,
        ))->header('Cache-Control', 'private, no-store');
    }

    public function start(StartIgsnLandingPageSetupRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $run = $this->setup->start($user, $request->string('preview_id')->toString(), $request->boolean('confirm_publish'));

        return response()->json(['run' => $this->setup->progress($run)], 202);
    }

    public function show(Request $request, IgsnLandingPageSetupRun $run): JsonResponse
    {
        $user = $request->user();
        abort_unless($user !== null && ($user->id === $run->user_id || $user->role === UserRole::ADMIN), 403);
        $progress = $this->setup->progress($run);
        $errors = $run->items()->where('status', 'failed')->orderBy('id')->paginate(50, ['resource_id', 'identifier', 'error']);

        return response()->json([
            'run' => $progress, 'errors' => $errors->items(),
            'current_page' => $errors->currentPage(), 'last_page' => $errors->lastPage(),
        ])->header('Cache-Control', 'private, no-store');
    }
}

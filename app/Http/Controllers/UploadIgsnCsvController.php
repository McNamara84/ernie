<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\IgsnCsvImportStatus;
use App\Enums\UploadErrorCode;
use App\Http\Requests\UpdateIgsnCsvImportRequest;
use App\Http\Requests\UploadIgsnCsvRequest;
use App\Models\IgsnCsvImport;
use App\Models\User;
use App\Services\Igsn\IgsnCsvImportService;
use App\Support\UploadError;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use Throwable;

final class UploadIgsnCsvController extends Controller
{
    public function __invoke(UploadIgsnCsvRequest $request, IgsnCsvImportService $imports): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $file = $request->validated('file');
        $filename = $file->getClientOriginalName();
        $contents = $file->get();
        if ($contents === false) {
            return $this->error($filename, UploadError::fromCode(UploadErrorCode::FILE_UNREADABLE), 422);
        }

        try {
            $run = $imports->accept($user, $filename, $contents, $request->validated('request_id'));
        } catch (Throwable $exception) {
            report($exception);

            return $this->error($filename, UploadError::withMessage(UploadErrorCode::STORAGE_ERROR, 'The IGSN import could not be queued. Please try again.'), 503);
        }

        if ($run === null) {
            return $this->error($filename, UploadError::fromCode(UploadErrorCode::REQUEST_CONFLICT), 409);
        }

        if ($run->wasRecentlyCreated) {
            Log::channel('igsn_imports')->info('IGSN CSV upload queued', ['import_id' => $run->id, 'filename' => $run->filename, 'size' => strlen($contents), 'user_id' => $user->id]);
        }

        return response()->json([
            'id' => $run->id,
            'filename' => $run->filename,
            'status_url' => route('dashboard.igsn-csv-imports.show', $run, false),
        ], 202)->header('Cache-Control', 'private, no-store');
    }

    public function update(UpdateIgsnCsvImportRequest $request, IgsnCsvImport $igsnCsvImport, IgsnCsvImportService $imports): Response
    {
        $imports->setPaused($igsnCsvImport->id, $request->boolean('paused'));

        return response()->noContent();
    }

    public function show(Request $request, IgsnCsvImport $igsnCsvImport): JsonResponse
    {
        $run = $igsnCsvImport;
        abort_unless($request->user()?->id === $run->user_id, 404);

        // Reflect the deadline between daily cleanups without mutating state on a status request.
        $expired = $run->pauseHasExpired();
        $status = $expired ? IgsnCsvImportStatus::FAILED : $run->status;
        $error = $expired ? UploadError::fromCode(UploadErrorCode::CSV_IMPORT_EXPIRED)->toArray() : $run->error;
        $errors = [];
        $warnings = [];
        $lastPage = 1;
        $page = 1;
        if ($status->isTerminal()) {
            $diagnostics = $run->rows()->where(fn ($query) => $query->whereNotNull('errors')->orWhereNotNull('warnings'))
                ->orderBy('row_number')->paginate(50, ['row_number', 'errors', 'warnings']);
            $lastPage = $diagnostics->lastPage();
            $page = $diagnostics->currentPage();
            foreach ($diagnostics as $row) {
                array_push($errors, ...($row->errors ?? []));
                array_push($warnings, ...($row->warnings ?? []));
            }
        }

        return response()->json([
            'id' => $run->id,
            'filename' => $run->filename,
            'status' => $status->value,
            'pause_expires_at' => $expired ? null : $run->pauseExpiresAt()?->toISOString(),
            'total' => $run->total,
            'processed' => $run->created + $run->failed,
            'created' => $run->created,
            'failed' => $run->failed,
            'success' => $status->isTerminal() ? $status === IgsnCsvImportStatus::COMPLETED : null,
            'message' => $error['message'] ?? ($status === IgsnCsvImportStatus::COMPLETED ? $run->created.' IGSN(s) successfully imported.' : null),
            'error' => $error,
            'errors' => $errors,
            'warnings' => $warnings,
            'page' => $page,
            'last_page' => $lastPage,
        ])->header('Cache-Control', 'private, no-store');
    }

    private function error(string $filename, UploadError $error, int $status): JsonResponse
    {
        return response()->json([
            'success' => false,
            'filename' => $filename,
            'message' => $error->message(),
            'error' => $error->toArray(),
        ], $status);
    }
}

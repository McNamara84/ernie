<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use App\Enums\IgsnCsvImportStatus as Status;
use App\Enums\UploadErrorCode;
use App\Exceptions\WfoPlantListUnavailable;
use App\Jobs\ProcessIgsnCsvImport;
use App\Models\IgsnCsvImport;
use App\Models\IgsnCsvImportRow;
use App\Models\Resource;
use App\Models\User;
use App\Services\IgsnCsvParserService;
use App\Services\IgsnStorageService;
use App\Services\Resources\IgsnHierarchyReferenceService;
use App\Services\UserActivityService;
use App\Support\IgsnCsvDataCiteMapping;
use App\Support\IgsnIdentifier;
use App\Support\UploadError;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use JsonException;
use RuntimeException;
use SplFileObject;
use Throwable;

final class IgsnCsvImportService
{
    private const int VALIDATION_BATCH_SIZE = 200;

    private const int WRITE_BATCH_SIZE = 20;

    public function __construct(
        private readonly IgsnCsvParserService $parser,
        private readonly IgsnStorageService $storage,
        private readonly UserActivityService $activities,
        private readonly WfoPlantListService $plantList,
    ) {}

    /** Returns null when the user has already used the request ID for different content. */
    public function accept(User $user, string $filename, string $contents, ?string $requestId): ?IgsnCsvImport
    {
        $sha256 = hash('sha256', $contents);

        return DB::transaction(function () use ($user, $filename, $contents, $requestId, $sha256): ?IgsnCsvImport {
            if ($requestId !== null) {
                User::query()->lockForUpdate()->findOrFail($user->id);
                $existing = IgsnCsvImport::query()->where('user_id', $user->id)->where('request_id', $requestId)->first();
                if ($existing !== null) {
                    return $existing->sha256 === $sha256 ? $existing : null;
                }
            }

            $run = IgsnCsvImport::create([
                'id' => (string) Str::uuid7(),
                'user_id' => $user->id,
                'request_id' => $requestId,
                'sha256' => $sha256,
                'filename' => Str::substr($filename, 0, 255),
                'status' => Status::QUEUED,
                'datacite_mapping_version' => IgsnCsvDataCiteMapping::VERSION,
            ]);

            try {
                if (! Storage::disk('local')->put($run->filePath(), $contents)) {
                    throw new RuntimeException('Could not store the IGSN import file.');
                }
                $this->enqueue($run);
            } catch (Throwable $exception) {
                $this->deleteFile($run->filePath());

                throw $exception;
            }

            return $run;
        });
    }

    public function setPaused(string $id, bool $paused): void
    {
        DB::transaction(function () use ($id, $paused): void {
            $run = IgsnCsvImport::query()->lockForUpdate()->findOrFail($id);
            $this->expirePausedRun($run);
            if ($run->status->isTerminal() || ($run->status === Status::PAUSED) === $paused) {
                return;
            }

            if ($paused) {
                // Invalidate queued or reserved deliveries without deleting unrelated work.
                $run->update(['status' => Status::PAUSED, 'sequence' => $run->sequence + 1]);

                return;
            }

            // Only a fully validated file has a total. Preserve both byte and write cursors.
            $run->status = $run->total === null ? Status::VALIDATING : Status::IMPORTING;
            $this->continue($run);
        }, attempts: 3);
    }

    public function process(string $id, int $sequence): ?IgsnCsvImport
    {
        $this->startValidation($id, $sequence);

        return DB::transaction(function () use ($id, $sequence): ?IgsnCsvImport {
            $run = $this->lockCurrentRun($id, $sequence);
            if ($run === null) {
                return null;
            }

            if (! User::query()->whereKey($run->user_id)->where('is_active', true)->exists()) {
                $this->finish($run, UploadError::withMessage(UploadErrorCode::SESSION_ERROR, 'The account that started this import is no longer active.'));

                return $run;
            }

            if ($run->status === Status::VALIDATING) {
                $this->validateBatch($run);
            } else {
                $this->storeBatch($run);
            }

            return $run;
        }, attempts: 3);
    }

    public function fail(string $id, int $sequence, ?Throwable $exception): void
    {
        DB::transaction(function () use ($id, $sequence, $exception): void {
            $run = $this->lockCurrentRun($id, $sequence);
            if ($run !== null) {
                $code = $exception instanceof WfoPlantListUnavailable
                    ? UploadErrorCode::TAXON_REFERENCE_UNAVAILABLE
                    : UploadErrorCode::UNEXPECTED_ERROR;
                $this->finish($run, UploadError::fromCode($code));
            }
        });
    }

    public function pruneFiles(): void
    {
        // Expire staged data even when the private file is already gone.
        IgsnCsvImport::query()->where('status', Status::PAUSED)
            ->where('updated_at', '<=', now()->subDays(IgsnCsvImport::PAUSE_RETENTION_DAYS))
            ->select('id')->eachById(function (IgsnCsvImport $candidate): void {
                DB::transaction(function () use ($candidate): void {
                    // A resume or a new pause may have won the lock since the scan.
                    $run = IgsnCsvImport::query()->lockForUpdate()->find($candidate->id);
                    if ($run !== null) {
                        $this->expirePausedRun($run);
                    }
                }, attempts: 3);
            });

        $disk = Storage::disk('local');
        $cutoff = now()->subDay()->timestamp;
        foreach ($disk->files(IgsnCsvImport::STORAGE_DIRECTORY) as $path) {
            $id = pathinfo($path, PATHINFO_FILENAME);
            if (Str::isUuid($id) && $disk->lastModified($path) < $cutoff) {
                $run = IgsnCsvImport::find($id);
                if ($run === null || $run->status->isTerminal()) {
                    $this->deleteFile($path);
                }
            }
        }
    }

    public function releaseInterruptedJobs(): void
    {
        // The shared connection keeps long reservations for database dumps.
        // Only release reservations for import jobs well past their own timeout.
        DB::connection(config('queue.connections.database.connection'))
            ->table(config()->string('queue.connections.database.table'))
            ->where('queue', ProcessIgsnCsvImport::queueName())
            ->where('reserved_at', '<=', now()->subSeconds(3 * ProcessIgsnCsvImport::MAX_TIMEOUT)->timestamp)
            ->update(['reserved_at' => null]);
    }

    private function expirePausedRun(IgsnCsvImport $run): void
    {
        if ($run->pauseHasExpired()) {
            $this->finish($run, UploadError::fromCode(UploadErrorCode::CSV_IMPORT_EXPIRED));
        }
    }

    private function startValidation(string $id, int $sequence): void
    {
        // Commit the snapshot before parsing so a retry of the first batch uses it too.
        DB::transaction(function () use ($id, $sequence): void {
            $run = IgsnCsvImport::query()->whereKey($id)->where('sequence', $sequence)
                ->whereIn('status', [Status::QUEUED, Status::VALIDATING])->lockForUpdate()->first();
            if ($run === null || isset($run->wfo_release_snapshot['release'])) {
                return;
            }

            // Staged rows from before snapshot support can be revalidated from the private CSV.
            if ($run->wfo_release_snapshot === null && $run->next_offset !== null) {
                $run->rows()->delete();
                $run->fill(['next_offset' => null, 'next_row' => 2]);
            }

            $run->update([
                'status' => Status::VALIDATING,
                'wfo_release_snapshot' => ['release' => $this->plantList->activeRelease()],
            ]);
        }, attempts: 3);
    }

    private function lockCurrentRun(string $id, int $sequence): ?IgsnCsvImport
    {
        return IgsnCsvImport::query()->whereKey($id)->where('sequence', $sequence)
            ->whereIn('status', [Status::QUEUED, Status::VALIDATING, Status::IMPORTING])->lockForUpdate()->first();
    }

    private function validateBatch(IgsnCsvImport $run): void
    {
        try {
            $file = new SplFileObject(Storage::disk('local')->path($run->filePath()), 'rb');
        } catch (RuntimeException) {
            $this->finish($run, UploadError::fromCode(UploadErrorCode::FILE_UNREADABLE));

            return;
        }

        $entries = [];
        $offset = null;
        $lastRow = $run->next_row - 1;
        $taxa = new WfoTaxonLookupService($this->plantList, $run->wfo_release_snapshot);
        foreach ($this->parser->parseRows($file, $run->next_offset, $run->next_row, $taxa, $run->datacite_mapping_version) as $rowNumber => $row) {
            $lastRow = $rowNumber;
            $offset = $row['next_offset'];
            $errors = array_map(fn (array $error) => UploadError::fromLegacyError($error, UploadErrorCode::CSV_PARSE_ERROR), $row['errors']);
            $data = $row['data'];
            $igsn = (string) ($data['igsn'] ?? '');
            $payload = null;
            if ($errors === []) {
                foreach (['igsn', 'title', 'name'] as $required) {
                    if (empty($data[$required])) {
                        $errors[] = UploadError::forRow(UploadErrorCode::MISSING_REQUIRED_FIELD, $rowNumber, $igsn, "Missing required field: {$required}");
                    }
                }
                if (Str::length($igsn) > 255) {
                    $errors[] = UploadError::forRow(UploadErrorCode::CSV_PARSE_ERROR, $rowNumber, Str::substr($igsn, 0, 255), 'The IGSN exceeds 255 characters.');
                }
            }
            if ($errors === []) {
                try {
                    $payload = json_encode($data, JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION);
                } catch (JsonException) {
                    $errors[] = UploadError::forRow(UploadErrorCode::CSV_PARSE_ERROR, $rowNumber, $igsn, 'The row contains values that could not be decoded as CSV metadata.');
                }
            }

            $warnings = array_values(array_filter($row['warnings'], fn (array $warning): bool => in_array($warning['field'], ['classification', 'collection_date', 'description'], true)));
            $entries[] = [
                'import_id' => $run->id,
                'row_number' => $rowNumber,
                'igsn' => $payload === null ? null : $igsn,
                'payload' => $payload,
                'errors' => $errors === [] ? null : json_encode(array_map(fn (UploadError $error): array => $error->toArray(), $errors), JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE),
                'warnings' => $payload === null || $warnings === [] ? null : json_encode($warnings, JSON_THROW_ON_ERROR),
            ];
            if (count($entries) >= self::VALIDATION_BATCH_SIZE) {
                break;
            }
        }

        if ($entries !== []) {
            $run->rows()->insert($entries);
            $this->markExistingIgsns($run, $lastRow);
        }
        if ($offset !== null && $offset < $file->getSize()) {
            $run->fill(['next_offset' => $offset, 'next_row' => $lastRow + 1]);
            $this->continue($run);

            return;
        }

        $failures = $run->rows()->whereNotNull('errors');
        if ($failures->exists()) {
            $duplicate = $failures->getQuery()->whereNotNull('igsn')->exists();
            $code = $duplicate ? UploadErrorCode::DUPLICATE_IGSN : UploadErrorCode::CSV_PARSE_ERROR;
            $message = $duplicate ? 'Duplicate IGSN(s) found. IGSNs must be globally unique.' : 'CSV parsing failed.';
            $this->finish($run, UploadError::withMessage($code, $message));

            return;
        }

        $total = $run->rows()->count();
        if ($total === 0) {
            $this->finish($run, UploadError::fromCode(UploadErrorCode::NO_VALID_ROWS));

            return;
        }

        $run->fill(['status' => Status::IMPORTING, 'total' => $total, 'next_offset' => null]);
        $this->continue($run);
    }

    private function markExistingIgsns(IgsnCsvImport $run, int $lastRow): void
    {
        $existing = $run->rows()->whereBetween('row_number', [$run->next_row, $lastRow])->whereNotNull('payload')
            ->whereExists(Resource::query()->selectRaw('1')->whereColumn('resources.doi', 'igsn_csv_import_rows.igsn'))
            ->get();

        foreach ($existing as $row) {
            $row->update([
                'errors' => [UploadError::forRow(UploadErrorCode::DUPLICATE_IGSN, $row->row_number, (string) $row->igsn, "IGSN '{$row->igsn}' already exists in the database.")->toArray()],
                'payload' => null,
                'warnings' => null,
            ]);
        }
    }

    private function storeBatch(IgsnCsvImport $run): void
    {
        $sqlStart = DB::connection()->totalQueryDuration();
        $rows = $run->rows()->where('row_number', '>', $run->last_written_row)->whereNotNull('payload')
            ->orderBy('row_number')->limit(self::WRITE_BATCH_SIZE)->get();
        $lastRow = $rows->last()->row_number ?? throw new RuntimeException('No prepared IGSN rows remain after the write cursor.');
        $payloads = $rows->map(static fn (IgsnCsvImportRow $row): array => $row->payload ?? throw new RuntimeException('The prepared IGSN row is missing.'));
        $parentWarnings = $this->missingParentWarnings($run, $rows);
        $result = $this->storage->storeFromCsv(array_values($payloads->all()), $run->filename, $run->user_id, $run->id);
        $errors = array_column($result['errors'], null, 'row');
        $warningsByRow = [];
        foreach ($result['warnings'] as $warning) {
            $warningsByRow[$warning['row']][] = $warning;
        }

        $completed = [];
        foreach ($rows as $row) {
            $number = $row->row_number;
            if (isset($errors[$number])) {
                $row->update([
                    'payload' => null,
                    'warnings' => null,
                    'errors' => [UploadError::fromLegacyError($errors[$number], UploadErrorCode::STORAGE_ERROR)->toArray()],
                ]);
            } else {
                $warnings = [...($row->warnings ?? []), ...($parentWarnings[$number] ?? []), ...($warningsByRow[$number] ?? [])];
                if ($warnings === []) {
                    $completed[] = $row->id;
                } else {
                    $row->update(['warnings' => $warnings, 'payload' => null]);
                }
            }
        }

        if ($completed !== []) {
            $run->rows()->whereKey($completed)->delete();
        }

        $run->created += $result['created'];
        $run->failed += count($errors);
        $run->last_written_row = $lastRow;
        if ($run->created + $run->failed < $run->total) {
            // Let the database breathe after slow writes without sleeping under a lock.
            $budget = (int) config('queue.igsn_import_sql_budget_ms');
            $sqlMs = DB::connection()->totalQueryDuration() - $sqlStart;
            $delay = $budget > 0 && $sqlMs > $budget ? min(5, (int) ($sqlMs / $budget)) : 0;
            $this->continue($run, $delay);
        } else {
            $error = $run->created === 0
                ? UploadError::withMessage(UploadErrorCode::STORAGE_ERROR, 'No IGSNs were created due to storage errors.')
                : null;
            $this->finish($run, $error);
        }
    }

    /**
     * Parents may follow in a later file, so a missing one never rejects a sample.
     * Samples of earlier batches are already stored, all others are still staged.
     *
     * @param  Collection<int, IgsnCsvImportRow>  $rows
     * @return array<int, list<array{row: int, field: string, message: string}>>
     */
    private function missingParentWarnings(IgsnCsvImport $run, Collection $rows): array
    {
        $parents = [];
        $candidates = [];
        foreach ($rows as $row) {
            $value = $row->payload['parent_igsn'] ?? null;
            $parent = is_string($value) ? IgsnIdentifier::parentDeclaration($value) : null;
            if ($parent === null) {
                continue;
            }
            $key = IgsnHierarchyReferenceService::identifierKey($parent);
            $parents[$row->row_number] = [$parent, $key];
            if ($key !== null) {
                // A sample is stored under its DOI or its bare handle. The database ignores the case.
                array_push($candidates, $key, IgsnIdentifier::handleFromDoi($key) ?? $key);
            }
        }
        if ($parents === []) {
            return [];
        }

        $candidates = array_values(array_unique($candidates));
        $known = [];
        foreach ([
            ...Resource::query()->whereIn('doi', $candidates)->whereHas('igsnMetadata')->pluck('doi'),
            ...$run->rows()->whereIn('igsn', $candidates)->whereNull('errors')->pluck('igsn'),
        ] as $identifier) {
            $known[IgsnHierarchyReferenceService::identifierKey((string) $identifier) ?? ''] = true;
        }

        $warnings = [];
        foreach ($parents as $number => [$parent, $key]) {
            if ($key === null || ! isset($known[$key])) {
                $warnings[$number] = [[
                    'row' => $number,
                    'field' => 'parent_igsn',
                    'message' => "Parent IGSN '{$parent}' is neither in ERNIE nor in this file. Check it, or import the parent later.",
                ]];
            }
        }

        return $warnings;
    }

    private function continue(IgsnCsvImport $run, int $delay = 0): void
    {
        $run->sequence++;
        $run->save();
        $this->enqueue($run, $delay);
    }

    private function enqueue(IgsnCsvImport $run, int $delay = 0): void
    {
        $database = config('queue.connections.database.connection') ?? DB::getDefaultConnection();
        if ($database !== DB::getDefaultConnection()) {
            throw new RuntimeException('The import and its queue must share the same database connection.');
        }

        // The database worker can only reserve this job once the run's transaction commits.
        $job = (new ProcessIgsnCsvImport($run->id, $run->sequence))
            ->onConnection('database')->onQueue(ProcessIgsnCsvImport::queueName())->beforeCommit();
        if ($delay > 0) {
            $job->delay($delay);
        }
        Bus::dispatch($job);
    }

    private function finish(IgsnCsvImport $run, ?UploadError $error = null): void
    {
        $run->update(['status' => $error === null ? Status::COMPLETED : Status::FAILED, 'error' => $error?->toArray(), 'next_offset' => null]);
        $run->rows()->whereNotNull('payload')->delete();

        if ($run->created > 0) {
            $this->activities->summary($this->activities->actor($run->user_id), "IGSN CSV import of \"{$run->filename}\"", $run->id, [
                'created' => $run->created,
                'failed' => $run->failed,
                'unprocessed' => ($run->total ?? 0) - $run->created - $run->failed,
            ]);
        }

        DB::afterCommit(function () use ($run): void {
            $this->deleteFile($run->filePath());
            // The logs page already shows the summary of a completed import. Only a failure adds its reason there.
            Log::channel($run->error === null ? 'igsn_imports' : null)->info('IGSN CSV import finished', [
                'import_id' => $run->id,
                'filename' => $run->filename,
                'user_id' => $run->user_id,
                'status' => $run->status->value,
                'created' => $run->created,
                'failed' => $run->failed,
                'error_code' => $run->error['code'] ?? null,
            ]);
        });
    }

    private function deleteFile(string $path): void
    {
        try {
            Storage::disk('local')->delete($path);
        } catch (Throwable $exception) {
            report($exception);
        }
    }
}

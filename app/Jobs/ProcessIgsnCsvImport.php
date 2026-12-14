<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Services\Igsn\IgsnCsvBatchMetricsService;
use App\Services\Igsn\IgsnCsvImportService;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Throwable;

final class ProcessIgsnCsvImport implements ShouldQueue
{
    use Queueable;

    public const string QUEUE = 'igsn-imports';

    public const int MAX_TIMEOUT = 60;

    public int $tries = 3;

    public int $timeout;

    public function __construct(public readonly string $importId, public readonly int $sequence)
    {
        $this->timeout = min(self::MAX_TIMEOUT, max(1, (int) config('queue.connections.database.retry_after') - 10));
    }

    public static function queueName(): string
    {
        return config()->string('queue.igsn_import_queue', self::QUEUE);
    }

    /** @return list<int> */
    public function backoff(): array
    {
        return [5, 15];
    }

    public function handle(IgsnCsvImportService $imports): void
    {
        app(IgsnCsvBatchMetricsService::class)->measure($imports, $this->importId, $this->sequence);
    }

    public function failed(?Throwable $exception): void
    {
        app(IgsnCsvImportService::class)->fail($this->importId, $this->sequence, $exception);
    }
}

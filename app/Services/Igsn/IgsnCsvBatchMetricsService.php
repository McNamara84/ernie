<?php

declare(strict_types=1);

namespace App\Services\Igsn;

use Illuminate\Container\Attributes\Singleton;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/** Register one counter per worker, without retaining SQL text or bindings. */
#[Singleton]
final class IgsnCsvBatchMetricsService
{
    private int $queries = 0;

    public function __construct()
    {
        DB::listen(function (QueryExecuted $event): void {
            $this->queries++;
        });
    }

    public function measure(IgsnCsvImportService $imports, string $id, int $sequence): void
    {
        $start = hrtime(true);
        $before = $this->queries;
        $sqlStart = DB::connection()->totalQueryDuration();
        $run = $imports->process($id, $sequence);
        if ($run === null) {
            return;
        }

        // Include synchronous post-commit work such as listing projections.
        Log::channel('igsn_imports')->info('IGSN CSV batch processed', [
            'import_id' => $id,
            'sequence' => $sequence,
            'phase' => $run->last_written_row > 0 ? 'importing' : 'validating',
            'processed' => $run->created + $run->failed,
            'total' => $run->total,
            'duration_ms' => round((hrtime(true) - $start) / 1_000_000),
            'query_count' => $this->queries - $before,
            'sql_ms' => round(DB::connection()->totalQueryDuration() - $sqlStart, 1),
            'memory_bytes' => memory_get_usage(true),
        ]);
    }
}

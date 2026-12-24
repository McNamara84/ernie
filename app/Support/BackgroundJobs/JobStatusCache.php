<?php

declare(strict_types=1);

namespace App\Support\BackgroundJobs;

use App\Enums\CacheKey;
use Illuminate\Support\Facades\Cache;

/** The status that the page which started a job reads until the job has ended. */
final class JobStatusCache
{
    /** These pages only know running, completed and failed jobs. */
    public static function markCancelled(string $cacheKey): void
    {
        $status = Cache::get($cacheKey);

        Cache::put($cacheKey, [
            ...(is_array($status) ? $status : []),
            'status' => 'failed',
            'progress' => 'Cancelled',
            'error' => 'Cancelled by an administrator.',
            'completedAt' => now()->toIso8601String(),
        ], now()->addHours(2));
    }

    /** A cancelled discovery keeps its suggestions, so their cached numbers are outdated. */
    public static function markDiscoveryCancelled(string $cacheKey): void
    {
        self::markCancelled($cacheKey);
        CacheKey::ASSISTANCE_TOTAL_PENDING_COUNT->forget();
        CacheKey::ASSISTANCE_COMMUNITY_OPTIONS->forget();
    }
}

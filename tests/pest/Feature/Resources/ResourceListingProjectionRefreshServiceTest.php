<?php

declare(strict_types=1);

use App\Jobs\RefreshResourceListingProjectionsForDependencyJob;
use App\Models\Resource;
use App\Models\ResourceListingProjection;
use App\Models\Right;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;

/** Fail the first write to the listing table, whichever way the driver quotes its name. */
function failNextListingProjectionWrite(): void
{
    $fired = false;
    DB::beforeExecuting(function (string $sql) use (&$fired): void {
        if (! $fired && preg_match('/^(insert into|update|delete from) ["`]resource_listing_projections["`]/', $sql) === 1) {
            $fired = true;
            throw new RuntimeException('Simulated projection failure');
        }
    });
}

/**
 * Run without the transaction that wraps every test, as a queue worker does.
 * The callback must not leave rows behind, because nothing rolls them back.
 */
function outsideTestTransaction(Closure $callback): void
{
    DB::rollBack();
    try {
        expect(DB::transactionLevel())->toBe(0);
        $callback();
    } finally {
        DB::beginTransaction();
    }
}

it('passes a failed refresh on to a caller without a transaction', function (): void {
    $service = app(ResourceListingProjectionRefreshService::class);

    outsideTestTransaction(function () use ($service): void {
        failNextListingProjectionWrite();

        // A resource that no longer exists still deletes its projection.
        expect(fn () => $service->scheduleMany([999999]))->toThrow(RuntimeException::class, 'Simulated projection failure');
    });
});

it('passes a failed refresh on when the commit callback runs at once', function (): void {
    $resource = Resource::factory()->create();
    failNextListingProjectionWrite();

    expect(DB::transactionLevel())->toBe(1)
        ->and(fn () => app(ResourceListingProjectionRefreshService::class)->schedule($resource->id))
        ->toThrow(RuntimeException::class, 'Simulated projection failure');
});

it('lets the dependency job fail and refreshes the resource on the next attempt', function (): void {
    $resource = Resource::factory()->create();
    ResourceListingProjection::query()->delete();
    $job = new RefreshResourceListingProjectionsForDependencyJob(
        Right::class,
        1,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_DELETED,
        affectedResourceIds: [$resource->id],
    );
    failNextListingProjectionWrite();

    expect(fn () => app()->call([$job, 'handle']))->toThrow(RuntimeException::class, 'Simulated projection failure')
        ->and(ResourceListingProjection::find($resource->id))->toBeNull();

    app()->call([$job, 'handle']);

    expect(ResourceListingProjection::find($resource->id))->not->toBeNull();
});

it('invalidates the resource caches although the refresh failed', function (): void {
    $resource = Resource::factory()->create();
    Cache::tags(['resources'])->put('stale-listing', true);
    failNextListingProjectionWrite();

    expect(fn () => app(ResourceListingProjectionRefreshService::class)->schedule($resource->id))->toThrow(RuntimeException::class)
        ->and(Cache::tags(['resources'])->has('stale-listing'))->toBeFalse();
});

it('keeps a saved resource and reports the failed refresh', function (): void {
    $resource = Resource::factory()->create(['version' => '1.0']);
    Exceptions::fake();
    failNextListingProjectionWrite();

    $resource->update(['version' => '2.0']);

    expect($resource->fresh()->version)->toBe('2.0');
    Exceptions::assertReportedCount(1);
    Exceptions::assertReported(fn (RuntimeException $exception): bool => $exception->getMessage() === 'Simulated projection failure');
});

it('refreshes at once when the connection cannot schedule a commit callback', function (): void {
    $resource = Resource::factory()->create();
    ResourceListingProjection::query()->delete();
    DB::connection()->unsetTransactionManager();

    app(ResourceListingProjectionRefreshService::class)->schedule($resource->id);

    expect(ResourceListingProjection::find($resource->id))->not->toBeNull();
});

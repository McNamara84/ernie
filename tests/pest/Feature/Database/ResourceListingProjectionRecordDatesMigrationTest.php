<?php

declare(strict_types=1);

use App\Models\Resource;
use App\Models\ResourceListingProjection;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use Illuminate\Database\Migrations\Migration;

uses()->group('database', 'mysql-sensitive');

it('replaces metadata dates in the stored sort values with the record dates', function (): void {
    [$imported, $current] = Resource::factory()->count(2)->create([
        'created_at' => '2026-03-10 08:00:00',
        'updated_at' => '2026-03-11 09:30:00',
    ])->all();
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    ResourceListingProjection::query()->whereKey($imported->id)->update([
        'created_sort' => '2025-12-01',
        'updated_sort' => '2026-03-11',
        'main_title' => 'Stays as it is',
    ]);

    /** @var Migration $migration */
    $migration = require database_path('migrations/2026_12_31_000001_use_record_dates_in_resource_listing_projections.php');
    $migration->up();
    $migration->up();

    foreach ([$imported, $current] as $resource) {
        $projection = ResourceListingProjection::query()->findOrFail($resource->id);
        expect($projection->created_sort)->toBe('2026-03-10T08:00:00+00:00')
            ->and($projection->updated_sort)->toBe('2026-03-11T09:30:00+00:00');
    }
    expect(ResourceListingProjection::query()->findOrFail($imported->id)->main_title)->toBe('Stays as it is');
});

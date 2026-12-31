<?php

declare(strict_types=1);

use Carbon\CarbonImmutable;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Store the record timestamps as sort values of the Resources list.
 *
 * Until now, Created and Updated from the metadata took precedence, so the two
 * date columns mixed different kinds of dates.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('resource_listing_projections as listing')
            ->join('resources', 'resources.id', '=', 'listing.resource_id')
            ->select(['listing.resource_id', 'listing.created_sort', 'listing.updated_sort', 'resources.created_at', 'resources.updated_at'])
            ->chunkById(500, function (Collection $rows): void {
                foreach ($rows as $row) {
                    $values = [
                        'created_sort' => $this->sortValue($row->created_at),
                        'updated_sort' => $this->sortValue($row->updated_at),
                    ];

                    if ($values['created_sort'] !== $row->created_sort || $values['updated_sort'] !== $row->updated_sort) {
                        DB::table('resource_listing_projections')->where('resource_id', $row->resource_id)->update($values);
                    }
                }
            }, 'listing.resource_id', 'resource_id');
    }

    public function down(): void
    {
        // The previous values are not restored: they depend on the metadata, and
        // each refresh of a projection writes them again.
    }

    private function sortValue(?string $timestamp): string
    {
        return $timestamp === null ? '' : CarbonImmutable::parse($timestamp)->toIso8601String();
    }
};

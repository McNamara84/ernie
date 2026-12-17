<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\ListingCountService;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use Illuminate\Console\Command;

final class RebuildIgsnListingHierarchy extends Command
{
    protected $signature = 'igsns:rebuild-listing-hierarchy';

    protected $description = 'Rebuild the internal IGSN hierarchy index from sample metadata and relationships';

    public function handle(IgsnListingHierarchyIndexService $index, ListingCountService $counts): int
    {
        $index->rebuild();
        $counts->scheduleInternalInvalidationAfterCommit();
        $this->info('IGSN listing hierarchy rebuilt.');

        return self::SUCCESS;
    }
}

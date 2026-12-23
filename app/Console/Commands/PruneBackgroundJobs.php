<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\BackgroundJobs\BackgroundJobMaintenanceService;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;

#[Description('Delete expired entries of the background job history')]
#[Signature('background-jobs:prune')]
final class PruneBackgroundJobs extends Command
{
    public function handle(BackgroundJobMaintenanceService $maintenance): int
    {
        $deleted = $maintenance->prune();
        $this->components->info("Pruned {$deleted} expired background job(s).");

        return self::SUCCESS;
    }
}

<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\BackgroundJobs\BackgroundJobMaintenanceService;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;

#[Description('Compare the background job history with the queue and the run tables')]
#[Signature('background-jobs:reconcile')]
final class ReconcileBackgroundJobs extends Command
{
    public function handle(BackgroundJobMaintenanceService $maintenance): int
    {
        if (! config('background_jobs.enabled')) {
            $this->components->info('The background job history is disabled.');

            return self::SUCCESS;
        }

        $interrupted = $maintenance->reconcile();
        $this->components->info("Marked {$interrupted} background job(s) as interrupted.");

        return self::SUCCESS;
    }
}

<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\Igsn\WfoPlantListSyncService;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Throwable;

#[Signature('igsn:sync-plant-list')]
#[Description('Download and activate the latest World Flora Online Plant List')]
final class SyncWfoPlantList extends Command
{
    public function handle(WfoPlantListSyncService $sync): int
    {
        try {
            $this->info($sync->sync());

            return self::SUCCESS;
        } catch (Throwable $exception) {
            report($exception);
            $this->error($exception->getMessage());

            return self::FAILURE;
        }
    }
}

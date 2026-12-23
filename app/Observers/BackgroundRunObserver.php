<?php

declare(strict_types=1);

namespace App\Observers;

use App\Services\BackgroundJobs\BackgroundJobRecorderService;
use Illuminate\Database\Eloquent\Model;

/**
 * Mirrors the state of a run into the background job history. Progress is read
 * from the run itself, so single processed items cause no additional write.
 */
class BackgroundRunObserver
{
    public function __construct(private readonly BackgroundJobRecorderService $recorder) {}

    public function created(Model $run): void
    {
        $this->recorder->syncRun($run);
    }

    public function updated(Model $run): void
    {
        if ($run->wasChanged('status')) {
            $this->recorder->syncRun($run);
        }
    }
}

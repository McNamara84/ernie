<?php

declare(strict_types=1);

namespace App\Providers;

use App\Observers\BackgroundRunObserver;
use App\Services\BackgroundJobs\BackgroundJobRecorderService;
use App\Support\BackgroundJobs\BackgroundJobContext;
use App\Support\BackgroundJobs\BackgroundJobGuard;
use App\Support\BackgroundJobs\BackgroundRunSnapshot;
use Illuminate\Queue\Events\JobAttempted;
use Illuminate\Queue\Events\JobFailed;
use Illuminate\Queue\Events\JobProcessed;
use Illuminate\Queue\Events\JobProcessing;
use Illuminate\Queue\Events\JobQueued;
use Illuminate\Queue\Events\JobReleased;
use Illuminate\Queue\Events\JobReleasedAfterException;
use Illuminate\Queue\Events\JobRetryRequested;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\ServiceProvider;

/**
 * Connects the background job history to the queue and to the run models.
 */
class BackgroundJobServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(BackgroundJobGuard::class);
        // One worker process runs one job at a time.
        $this->app->singleton(BackgroundJobContext::class);
    }

    public function boot(): void
    {
        Queue::createPayloadUsing(
            static fn (?string $connection, ?string $queue, array $payload): array => app(BackgroundJobRecorderService::class)->describe($payload),
        );

        Event::listen(static fn (JobQueued $event) => app(BackgroundJobRecorderService::class)->queued($event));
        Event::listen(static fn (JobProcessing $event) => app(BackgroundJobRecorderService::class)->started($event));
        Event::listen(static fn (JobProcessed $event) => app(BackgroundJobRecorderService::class)->processed($event));
        Event::listen(static fn (JobReleased $event) => app(BackgroundJobRecorderService::class)->released($event));
        Event::listen(static fn (JobReleasedAfterException $event) => app(BackgroundJobRecorderService::class)->released($event));
        Event::listen(static fn (JobFailed $event) => app(BackgroundJobRecorderService::class)->failed($event));
        Event::listen(static fn (JobAttempted $event) => app(BackgroundJobRecorderService::class)->attempted($event));
        Event::listen(static fn (JobRetryRequested $event) => app(BackgroundJobRecorderService::class)->retryRequested($event));

        foreach (BackgroundRunSnapshot::MODELS as $model) {
            $model::observe(BackgroundRunObserver::class);
        }
    }
}

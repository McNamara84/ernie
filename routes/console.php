<?php

use App\Console\Commands\SyncWfoPlantList;
use App\Enums\AssessmentRunStatus;
use App\Enums\UserRole;
use App\Jobs\DiscoverRelationsJob;
use App\Models\AssessmentRun;
use App\Models\User;
use App\Services\Assessment\AssessmentRunService;
use App\Services\Assessment\ResourceAssessmentRefreshService;
use App\Services\Curation\CurationNotificationService;
use App\Services\Igsn\IgsnCsvImportService;
use App\Services\Igsn\WfoPlantListService;
use App\Services\ResourceTombstoneSyncService;
use App\Services\Usage\CounterTrackingStateService;
use App\Services\UserFeedbackScreenshotService;
use App\Services\VocabularyCacheService;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schedule;
use Illuminate\Support\Str;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Artisan::command('counter:activate', function () {
    $this->info('COUNTER started at '.app(CounterTrackingStateService::class)->activate()->toIso8601String());
})->purpose('Activate COUNTER once and permanently freeze the legacy usage counters');

Artisan::command('add-user {name} {email} {password}', function (string $name, string $email, string $password) {
    // Check if this is the first user
    $isFirstUser = User::count() === 0;

    $user = User::create([
        'name' => $name,
        'email' => $email,
        'password' => Hash::make($password),
        // First user automatically becomes admin
        'role' => $isFirstUser ? UserRole::ADMIN : UserRole::BEGINNER,
    ]);

    if ($isFirstUser) {
        $this->info("User {$user->email} created as ADMIN (first user).");
    } else {
        $this->info("User {$user->email} created as BEGINNER.");
    }
})->purpose('Add a new user to the database');

// A killed scheduler leaves its overlap lock behind, and Laravel keeps it for a day by default.
// The lock of a task that runs daily or more often therefore needs its own, shorter limit in minutes.

Schedule::call(fn () => app(ResourceTombstoneSyncService::class)->recover())
    ->everyMinute()->name('recover-resource-tombstones')->withoutOverlapping(2);

Schedule::command('embargo:notify-due')->everyMinute()->withoutOverlapping(10);

Schedule::command(SyncWfoPlantList::class)
    ->everyFifteenMinutes()
    ->when(fn (): bool => now('UTC')->format('H:i') === '03:15' || app(WfoPlantListService::class)->activeRelease() === null)
    ->runInBackground()
    ->withoutOverlapping(120);

// Extend vocabulary cache TTLs every 12 hours without re-fetching data
Schedule::call(function () {
    app(VocabularyCacheService::class)->touchAllVocabularyCaches();
})->twiceDaily(1, 13)
    ->name('touch-vocabulary-caches')
    ->withoutOverlapping(10);

// Discover new related works every Sunday at 02:00 UTC
Schedule::call(function () {
    $lock = Cache::lock('relation_discovery_running', 7200);

    if ($lock->get()) {
        try {
            DiscoverRelationsJob::dispatch(Str::uuid()->toString(), $lock->owner());
        } catch (Throwable) {
            $lock->release();
        }
    }
})->weeklyOn(0, '02:00')
    ->name('discover-relations')
    ->withoutOverlapping();

// Look up citations that the metadata services have not delivered so far
Schedule::command('related-identifiers:hydrate-citation-labels')
    ->dailyAt('04:30')
    ->runInBackground()
    ->withoutOverlapping(360);

// Purge expired OAI-PMH resumption tokens daily at 03:00 UTC
Schedule::command('oaipmh:purge-tokens')
    ->dailyAt('03:00')
    ->name('purge-oaipmh-tokens')
    ->withoutOverlapping(10);

// Purge expired private database dump files hourly.
Schedule::command('database-dumps:cleanup')
    ->hourly()
    ->name('cleanup-database-dumps')
    ->withoutOverlapping(10);

Schedule::call(fn () => app(UserFeedbackScreenshotService::class)->pruneExpired())
    ->hourly()
    ->name('cleanup-feedback-screenshots')
    ->withoutOverlapping(10);

// Collect host VM CPU and memory metrics every minute and retain raw samples for 30 days by default.
Schedule::command('system-metrics:collect')
    ->everyMinute()
    ->name('collect-system-metrics')
    ->withoutOverlapping(2);

Schedule::command('system-metrics:prune')
    ->dailyAt('03:30')
    ->name('prune-system-metrics')
    ->withoutOverlapping(10);

Schedule::command('public-traffic:observe-availability')
    ->everyMinute()
    ->name('observe-public-traffic-availability')
    ->withoutOverlapping(2);

Schedule::command('public-traffic:prune')
    ->dailyAt('03:40')
    ->name('prune-public-traffic')
    ->withoutOverlapping(10);

Schedule::command('background-jobs:reconcile')
    ->everyFiveMinutes()
    ->name('reconcile-background-jobs')
    ->withoutOverlapping(10);

Schedule::command('background-jobs:prune')
    ->dailyAt('03:50')
    ->name('prune-background-jobs')
    ->withoutOverlapping(10);

Schedule::call(function (): void {
    AssessmentRun::query()
        ->whereNotNull('active_scope')
        ->whereIn('status', [
            AssessmentRunStatus::PREPARING,
            AssessmentRunStatus::QUEUED,
            AssessmentRunStatus::RUNNING,
            AssessmentRunStatus::CANCEL_REQUESTED,
        ])
        ->eachById(static function (AssessmentRun $run): void {
            app(AssessmentRunService::class)->dispatch($run);
        });
})
    ->everyMinute()
    ->name('recover-assessment-runs')
    ->withoutOverlapping(2);

Schedule::call(fn () => app(ResourceAssessmentRefreshService::class)->recover())
    ->everyMinute()
    ->name('recover-published-resource-assessments')
    ->withoutOverlapping(2);

Schedule::call(fn () => app(IgsnCsvImportService::class)->releaseInterruptedJobs())
    ->everyMinute()->name('recover-igsn-csv-imports')->withoutOverlapping(2);

Schedule::call(fn () => app(IgsnCsvImportService::class)->pruneFiles())
    ->daily()->name('prune-igsn-csv-import-files')->withoutOverlapping(10);

Schedule::command('counter:aggregate')->dailyAt('00:15')->timezone('UTC')->withoutOverlapping(60);
Schedule::call(fn () => app(CurationNotificationService::class)->dispatch())
    ->everyMinute()->name('curation-notifications')->withoutOverlapping(10);
Schedule::command('counter:prune')->everyThirtyMinutes()->timezone('UTC')->withoutOverlapping(10);
Schedule::command('counter:update-lists')->weeklyOn(1, '04:00')->timezone('UTC')->withoutOverlapping();

<?php

use App\Console\Kernel;
use App\Services\VocabularyCacheService;
use Cron\CronExpression;
use Illuminate\Console\Scheduling\CallbackEvent;
use Illuminate\Console\Scheduling\Event;
use Illuminate\Console\Scheduling\Schedule;

it('schedules SPDX license sync monthly', function () {
    $schedule = app(Schedule::class);
    $kernel = app(Kernel::class);

    $method = new ReflectionMethod($kernel, 'schedule');
    $method->invoke($kernel, $schedule);

    $event = collect($schedule->events())
        ->first(fn ($event) => str_contains($event->command, 'spdx:sync-licenses'));

    expect($event)->not->toBeNull()
        ->and($event->expression)->toBe('0 0 1 * *');
});

it('schedules license usage count update weekly', function () {
    $schedule = app(Schedule::class);
    $kernel = app(Kernel::class);

    $method = new ReflectionMethod($kernel, 'schedule');
    $method->invoke($kernel, $schedule);

    $event = collect($schedule->events())
        ->first(fn ($event) => str_contains($event->command, 'rights:update-usage-count'));

    expect($event)->not->toBeNull()
        ->and($event->expression)->toBe('0 0 * * 0')
        ->and($event->description)->toBe('update-rights-usage-count')
        ->and($event->withoutOverlapping)->toBeTrue()
        ->and($event->expiresAt)->toBe(2);
});

it('schedules vocabulary cache touch twice daily', function () {
    $schedule = app(Schedule::class);

    $event = collect($schedule->events())
        ->first(fn ($event) => $event instanceof CallbackEvent
            && $event->description === 'touch-vocabulary-caches');

    expect($event)->not->toBeNull()
        ->and($event->expression)->toBe('0 1,13 * * *')
        ->and($event->withoutOverlapping)->toBeTrue();
});

it('vocabulary cache touch callback invokes touchAllVocabularyCaches', function () {
    $mock = Mockery::mock(VocabularyCacheService::class);
    $mock->shouldReceive('touchAllVocabularyCaches')->once();
    $this->app->instance(VocabularyCacheService::class, $mock);

    $schedule = app(Schedule::class);

    $event = collect($schedule->events())
        ->first(fn ($event) => $event instanceof CallbackEvent
            && $event->description === 'touch-vocabulary-caches');

    expect($event)->not->toBeNull();

    // Execute the callback to cover the console.php closure body
    $event->run($this->app);
});

it('schedules relation discovery weekly on Sundays at 02:00', function () {
    $schedule = app(Schedule::class);

    $event = collect($schedule->events())
        ->first(fn ($event) => $event instanceof CallbackEvent
            && $event->description === 'discover-relations');

    expect($event)->not->toBeNull()
        ->and($event->expression)->toBe('0 2 * * 0')
        ->and($event->withoutOverlapping)->toBeTrue();
});

it('does not let the lock of a killed scheduler block the next executions of a task', function (): void {
    $blocked = collect(app(Schedule::class)->events())
        ->filter(fn (Event $event): bool => $event->withoutOverlapping)
        // Due every 15 minutes, but its condition normally lets it run once a day.
        ->reject(fn (Event $event): bool => str_contains($event->command ?? '', 'igsn:sync-plant-list'))
        ->filter(function (Event $event): bool {
            [$first, $second] = (new CronExpression($event->expression))->getMultipleRunDates(2);
            $interval = intdiv($second->getTimestamp() - $first->getTimestamp(), 60);

            // A task that is due every few minutes may pause for up to ten.
            return $event->expiresAt > max(10, $interval - 1);
        })
        ->map(fn (Event $event): string => $event->getSummaryForDisplay());

    // Give the task a limit in minutes: withoutOverlapping(10).
    expect($blocked->values()->all())->toBe([]);
});

it('collects system metrics every minute without overlapping', function (): void {
    $event = collect(app(Schedule::class)->events())
        ->first(fn ($event) => str_contains($event->command, 'system-metrics:collect'));

    expect($event)->not->toBeNull()
        ->and($event->expression)->toBe('* * * * *')
        ->and($event->description)->toBe('collect-system-metrics')
        ->and($event->withoutOverlapping)->toBeTrue()
        ->and($event->expiresAt)->toBe(2);
});

it('prunes system metrics daily without overlapping', function (): void {
    $event = collect(app(Schedule::class)->events())
        ->first(fn ($event) => str_contains($event->command, 'system-metrics:prune'));

    expect($event)->not->toBeNull()
        ->and($event->expression)->toBe('30 3 * * *')
        ->and($event->description)->toBe('prune-system-metrics')
        ->and($event->withoutOverlapping)->toBeTrue()
        ->and($event->expiresAt)->toBe(10);
});

it('observes public traffic availability every minute without overlapping', function (): void {
    $event = collect(app(Schedule::class)->events())
        ->first(fn ($event) => str_contains($event->command, 'public-traffic:observe-availability'));

    expect($event)->not->toBeNull()
        ->and($event->expression)->toBe('* * * * *')
        ->and($event->description)->toBe('observe-public-traffic-availability')
        ->and($event->withoutOverlapping)->toBeTrue()
        ->and($event->expiresAt)->toBe(2);
});

it('prunes public traffic daily without overlapping', function (): void {
    $event = collect(app(Schedule::class)->events())
        ->first(fn ($event) => str_contains($event->command, 'public-traffic:prune'));

    expect($event)->not->toBeNull()
        ->and($event->expression)->toBe('40 3 * * *')
        ->and($event->description)->toBe('prune-public-traffic')
        ->and($event->withoutOverlapping)->toBeTrue()
        ->and($event->expiresAt)->toBe(10);
});

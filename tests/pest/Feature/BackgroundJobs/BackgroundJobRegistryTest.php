<?php

declare(strict_types=1);

use App\Enums\BackgroundJobCancelMode;
use App\Enums\BackgroundJobKind;
use App\Support\BackgroundJobs\BackgroundJobControls;
use App\Support\BackgroundJobs\BackgroundJobErrorSanitizer;
use App\Support\BackgroundJobs\BackgroundJobRegistry;
use App\Support\BackgroundJobs\BackgroundRunSnapshot;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\File;
use Symfony\Component\Yaml\Yaml;

it('describes every application job', function (): void {
    $registry = app(BackgroundJobRegistry::class);
    $missing = collect(File::allFiles(app_path('Jobs')))
        ->map(fn (SplFileInfo $file): string => 'App\\Jobs\\'.str_replace(['/', '\\', '.php'], ['\\', '\\', ''], $file->getRelativePathname()))
        ->reject(fn (string $class): bool => (new ReflectionClass($class))->isAbstract() || $registry->has($class));

    expect($missing->all())->toBe([]);
});

it('has a deliberate decision about cancelling and retrying every application job', function (): void {
    $registry = app(BackgroundJobRegistry::class);
    $undecided = collect(File::allFiles(app_path('Jobs')))
        ->map(fn (SplFileInfo $file): string => $registry->forClass('App\\Jobs\\'.$file->getBasename('.php'))->key)
        ->unique()
        ->filter(fn (string $type): bool => $registry->controls($type) == new BackgroundJobControls);

    expect($undecided->all())->toBe([]);
});

it('explains the effect of every action before it happens', function (): void {
    $registry = app(BackgroundJobRegistry::class);
    foreach (File::allFiles(app_path('Jobs')) as $file) {
        $controls = $registry->controls($registry->forClass('App\\Jobs\\'.$file->getBasename('.php'))->key);
        if ($controls->cancel === BackgroundJobCancelMode::ANY_TIME) {
            expect($controls->cancelEffect)->not->toBeEmpty();
        }
        expect($controls->retryEffect)->not->toBeEmpty()
            ->and($controls->note)->not->toBeEmpty();
    }
});

it('can read the run behind every job that belongs to one', function (): void {
    $registry = app(BackgroundJobRegistry::class);
    $types = collect(File::allFiles(app_path('Jobs')))
        ->map(fn (SplFileInfo $file) => $registry->forClass('App\\Jobs\\'.$file->getBasename('.php')))
        ->filter(fn ($type): bool => $type->kind === BackgroundJobKind::RUN)
        ->pluck('key')->unique()->sort()->values();

    expect($types->all())->toBe(collect(BackgroundRunSnapshot::MODELS)->keys()->sort()->values()->all());
});

it('shows an unregistered job under its class name', function (): void {
    expect(app(BackgroundJobRegistry::class)->forPayload(['data' => ['commandName' => 'App\\Jobs\\SomethingNewJob']]))
        ->key->toBe('other')
        ->label->toBe('Something New Job')
        ->kind->toBe(BackgroundJobKind::QUEUE);
});

it('removes credentials and personal data from errors', function (string $message, string $value): void {
    expect(app(BackgroundJobErrorSanitizer::class)->message(sprintf($message, $value)))->not->toContain($value)->not->toBeNull();
})->with([
    // The value is inserted later, so that secret scanners do not report these lines.
    'URL' => ['Cannot reach https://ernie:%s@example.org/api', 'example-value'],
    'assignment' => ['Login failed: password=%s', 'example-value'],
    'command option' => ['mysqldump --password=%s failed', 'example-value'],
    'JSON' => ['{"token": "%s"} was rejected', 'example-value'],
    'e-mail address' => ['No mailbox for %s', 'curator@example.org'],
]);

it('replaces database errors that contain bound values', function (): void {
    $previous = new PDOException('Duplicate entry secret-value');
    $exception = new QueryException('mysql', 'insert into users values (?)', ['secret-value'], $previous);

    expect(app(BackgroundJobErrorSanitizer::class)->exception($exception))
        ->toContain('Database error')
        ->not->toContain('secret-value');
});

it('returns nothing for an empty message and shortens long ones', function (): void {
    $sanitizer = app(BackgroundJobErrorSanitizer::class);
    expect($sanitizer->message(null))->toBeNull()
        ->and($sanitizer->message('  '))->toBeNull()
        ->and(mb_strlen((string) $sanitizer->message(str_repeat('long ', 1000))))->toBeLessThanOrEqual(1000);
});

it('passes the settings to every service that writes the history', function (string $file): void {
    $services = Yaml::parseFile(base_path($file))['services'];
    foreach (['app', 'queue', 'assistance-queue', 'assessment-queue', 'scheduler'] as $service) {
        expect($services[$service]['environment'])->toContain('BACKGROUND_JOBS_ENABLED=${BACKGROUND_JOBS_ENABLED:-true}');
    }
    expect($services['scheduler']['environment'])->toContain('BACKGROUND_JOBS_RETENTION_DAYS=${BACKGROUND_JOBS_RETENTION_DAYS:-30}');
})->with(['docker-compose.dev.yml', 'docker-compose.stage.yml', 'docker-compose.prod.yml']);

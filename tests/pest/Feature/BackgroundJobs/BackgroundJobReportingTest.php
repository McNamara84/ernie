<?php

declare(strict_types=1);

use App\Enums\BackgroundJobStatus;
use App\Jobs\DiscoverAssistantSuggestionsJob;
use App\Jobs\DiscoverOrcidsJob;
use App\Jobs\DiscoverRelationsJob;
use App\Jobs\DiscoverRorsJob;
use App\Jobs\UpdatePidJob;
use App\Jobs\UpdateThesaurusJob;
use App\Models\BackgroundJobRecord;
use App\Models\PidSetting;
use App\Models\ThesaurusSetting;
use App\Services\Assistance\AssistantRegistrar;
use App\Services\OrcidDiscoveryService;
use App\Services\RelationDiscoveryService;
use App\Services\RorDiscoveryService;
use App\Support\BackgroundJobs\BackgroundJobContext;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Str;

function activeBackgroundJob(): BackgroundJobRecord
{
    $record = BackgroundJobRecord::create([
        'kind' => 'queue', 'type' => 'test', 'name' => 'Test', 'job_uuid' => (string) Str::uuid(),
        'status' => BackgroundJobStatus::RUNNING, 'queued_at' => now(), 'last_seen_at' => now(),
    ]);
    app(BackgroundJobContext::class)->begin($record->job_uuid);

    return $record;
}

it('reports a failed update command although the job itself succeeds', function (string $job, string $type, string $context): void {
    Artisan::shouldReceive('call')->once()->andReturn(1);
    Artisan::shouldReceive('output')->andReturn('internal output');
    PidSetting::firstOrCreate(['type' => PidSetting::TYPE_PID4INST], ['display_name' => 'PID4INST', 'is_active' => true, 'is_elmo_active' => true]);
    $record = activeBackgroundJob();
    $instance = new $job($type, (string) Str::uuid());

    app()->call([$instance, 'handle']);

    expect(app(BackgroundJobContext::class)->failure())->toBe('Command exited with code 1')
        ->and($record->refresh()->progress_message)->not->toBeEmpty()
        ->and($instance->backgroundJobContext())->toBe([$context => $type]);
})->with([
    'thesaurus' => [UpdateThesaurusJob::class, ThesaurusSetting::TYPE_SCIENCE_KEYWORDS, 'thesaurus_type'],
    'PID directory' => [UpdatePidJob::class, PidSetting::TYPE_PID4INST, 'pid_type'],
]);

it('reports a missing assistant module', function (): void {
    activeBackgroundJob();
    $job = new DiscoverAssistantSuggestionsJob('missing-assistant', (string) Str::uuid());
    $job->handle(app(AssistantRegistrar::class));

    expect(app(BackgroundJobContext::class)->failure())->toContain('not found')
        ->and($job->backgroundJobContext())->toBe(['assistant_id' => 'missing-assistant']);
});

it('mirrors the progress of a discovery', function (string $job, string $service, string $message, int|array $result): void {
    $record = activeBackgroundJob();
    $discovery = Mockery::mock($service);
    $discovery->shouldReceive('discoverAll')->once()->andReturnUsing(function (callable $progress) use ($record, $message, $result): int|array {
        $progress(3, 12, 0, 0);
        expect($record->refresh()->processed)->toBe(3)
            ->and($record->total)->toBe(12)
            ->and($record->progress_message)->toBe($message);

        return $result;
    });

    (new $job((string) Str::uuid()))->handle($discovery);
})->with([
    'ORCID' => [DiscoverOrcidsJob::class, OrcidDiscoveryService::class, 'Checking person 3 of 12', 0],
    'ROR' => [DiscoverRorsJob::class, RorDiscoveryService::class, 'Checking entity 3 of 12', 0],
    'relations' => [DiscoverRelationsJob::class, RelationDiscoveryService::class, 'Checking DOI 3 of 12', ['created' => 0, 'updated' => 0]],
]);

it('ignores reports outside a recorded queue job', function (): void {
    $context = app(BackgroundJobContext::class);
    $context->reportFailure('Nobody listens');
    $context->reportProgress(1, 2, 'Nobody listens');

    expect($context->failure())->toBeNull()
        ->and(BackgroundJobRecord::count())->toBe(0);
});

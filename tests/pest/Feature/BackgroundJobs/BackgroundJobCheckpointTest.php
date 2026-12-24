<?php

declare(strict_types=1);

use App\Enums\BackgroundJobStatus;
use App\Enums\CacheKey;
use App\Exceptions\BackgroundJobCancelledException;
use App\Models\BackgroundJobRecord;
use App\Models\Description;
use App\Models\FundingReference;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\Subject;
use App\Models\Title;
use App\Services\Assistance\AssistantDiscoveryDispatchService;
use App\Services\Assistance\AssistantRegistrar;
use App\Services\Assistance\GenericTableAssistant;
use App\Services\OrcidDiscoveryService;
use App\Services\RelationDiscoveryService;
use App\Services\RorDiscoveryService;
use App\Services\Spdx\SpdxRightsDiscoveryService;
use App\Services\Spdx\SpdxRightsMatchInput;
use App\Services\Spdx\SpdxRightsMatchInputProvider;
use App\Support\BackgroundJobs\BackgroundJobContext;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\Support\RelationCorrectionFixtures;

beforeEach(function (): void {
    config(['queue.connections.assistance.after_commit' => false, 'background_jobs.progress_interval_seconds' => 0]);
});

function requestCancellation(): void
{
    BackgroundJobRecord::query()->update(['status' => BackgroundJobStatus::CANCEL_REQUESTED]);
}

function workAssistanceQueue(): void
{
    Artisan::call('queue:work', ['connection' => 'assistance', '--queue' => 'assistance', '--once' => true, '--sleep' => 0]);
}

/** One record for every assistant to look at. */
function resourceForEveryAssistant(): Resource
{
    $resource = RelationCorrectionFixtures::target()->resource;
    Title::factory()->for($resource)->create(['value' => 'A title without a language', 'language' => null]);
    Description::factory()->for($resource)->create(['value' => 'A description without a language', 'language' => null]);
    LandingPage::factory()->for($resource)->published()->create(['template' => 'default_gfz', 'ftp_url' => 'https://example.org/data.zip', 'downloads_unavailable' => false]);
    Subject::factory()->for($resource)->gcmd()->create();
    FundingReference::create(['resource_id' => $resource->id, 'funder_name' => 'Funder', 'award_number' => '123']);

    return $resource;
}

it('stops a cancelled discovery and keeps what it has found', function (string $assistantId, string $service, array $progress, int|array $result): void {
    $assistant = app(AssistantRegistrar::class)->get($assistantId);
    $discoveries = app(AssistantDiscoveryDispatchService::class);
    $steps = 0;
    $discovery = $this->mock($service);
    $discovery->shouldReceive('discoverAll')->once()->andReturnUsing(function (callable $callback) use ($progress, $result, &$steps): int|array {
        $callback(1, ...$progress);
        $steps++;
        requestCancellation();
        $callback(2, ...$progress);
        $steps++;

        return $result;
    });
    Cache::tags(CacheKey::ASSISTANCE_TOTAL_PENDING_COUNT->tags())->put(CacheKey::ASSISTANCE_TOTAL_PENDING_COUNT->key(), 5, 60);
    $jobId = $discoveries->start($assistant);

    workAssistanceQueue();

    $status = Cache::get($assistant->getJobStatusCacheKey($jobId));
    expect($steps)->toBe(1)
        ->and(BackgroundJobRecord::sole())
        ->status->toBe(BackgroundJobStatus::CANCELLED)
        ->processed->toBe(2)
        ->error_message->toBeNull()
        ->finished_at->not->toBeNull()
        ->and($status)->toMatchArray(['status' => 'failed', 'error' => 'Cancelled by an administrator.'])
        ->and($status['startedAt'])->not->toBeEmpty()
        ->and(DB::table('failed_jobs')->count())->toBe(0)
        ->and(Cache::tags(CacheKey::ASSISTANCE_TOTAL_PENDING_COUNT->tags())->get(CacheKey::ASSISTANCE_TOTAL_PENDING_COUNT->key()))->toBeNull()
        ->and($discoveries->start($assistant))->not->toBeNull();
})->with([
    'relations' => ['relation-suggestion', RelationDiscoveryService::class, [3, 1, 0], ['created' => 1, 'updated' => 0]],
    'ORCID' => ['orcid-suggestion', OrcidDiscoveryService::class, [3], 1],
    'ROR' => ['ror-suggestion', RorDiscoveryService::class, [3], 1],
]);

it('stops the discovery of a module', function (): void {
    Title::factory()->count(3)->create(['language' => null]);
    $assistant = app(AssistantRegistrar::class)->get('title-language-suggestion');
    $discoveries = app(AssistantDiscoveryDispatchService::class);
    $jobId = $discoveries->start($assistant);
    $reports = 0;
    BackgroundJobRecord::resolveConnection()->listen(function ($query) use (&$reports): void {
        if (str_contains($query->sql, 'progress_message') && ++$reports === 2) {
            requestCancellation();
        }
    });

    workAssistanceQueue();

    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::CANCELLED)
        ->and($reports)->toBe(2)
        ->and(Cache::get($assistant->getJobStatusCacheKey($jobId)))->toMatchArray(['status' => 'failed', 'error' => 'Cancelled by an administrator.'])
        ->and($discoveries->start($assistant))->not->toBeNull();
});

it('completes a discovery that finishes before its next safe point', function (): void {
    $this->mock(OrcidDiscoveryService::class)->shouldReceive('discoverAll')->once()->andReturnUsing(function (): int {
        requestCancellation();

        return 4;
    });
    app(AssistantDiscoveryDispatchService::class)->start(app(AssistantRegistrar::class)->get('orcid-suggestion'));

    workAssistanceQueue();

    expect(BackgroundJobRecord::sole()->status)->toBe(BackgroundJobStatus::COMPLETED);
});

it('can stop every assistant while it works', function (): void {
    Http::preventStrayRequests();
    Http::fake(['*' => Http::response([], 404)]);
    config(['funding_award_uri.enabled' => true]);
    resourceForEveryAssistant();
    $assistants = array_filter(app(AssistantRegistrar::class)->getAll(), fn ($assistant): bool => $assistant instanceof GenericTableAssistant);

    $withoutSafePoint = [];
    foreach ($assistants as $id => $assistant) {
        try {
            $assistant->runDiscovery(fn () => throw new BackgroundJobCancelledException);
            $withoutSafePoint[] = $id;
        } catch (BackgroundJobCancelledException) {
        }
    }

    expect($assistants)->not->toBeEmpty()
        ->and($withoutSafePoint)->toBe([]);
});

it('checks for a cancellation before each rights statement', function (): void {
    $input = fn (int $id): SpdxRightsMatchInput => new SpdxRightsMatchInput(resourceId: 1, targetType: 'resource_right', targetId: $id, rightsText: 'Unknown terms', source: 'legacy');
    $this->mock(SpdxRightsMatchInputProvider::class)->shouldReceive('pendingInputs')->andReturn(collect([5 => $input(1), 9 => $input(2)]));
    $messages = [];

    app(SpdxRightsDiscoveryService::class)->discover(fn (): bool => true, function (string $message) use (&$messages): void {
        $messages[] = $message;
    });

    expect($messages)->toContain('Checking rights statement 1 of 2.', 'Checking rights statement 2 of 2.');
});

it('checks for a cancellation before each related identifier', function (): void {
    RelationCorrectionFixtures::fake();
    RelationCorrectionFixtures::target();
    $messages = [];

    app(AssistantRegistrar::class)->get('relation-type-correction')->runDiscovery(function (string $message) use (&$messages): void {
        $messages[] = $message;
    });

    expect($messages)->toBe(['Checking related identifier 1.', 'Checked 1 related identifiers.']);
});

it('reads the request to cancel at most once per interval', function (): void {
    config(['background_jobs.progress_interval_seconds' => 60]);
    $record = BackgroundJobRecord::create([
        'kind' => 'queue', 'type' => 'test', 'name' => 'Test', 'job_uuid' => (string) Str::uuid(),
        'status' => BackgroundJobStatus::RUNNING, 'queued_at' => now(), 'last_seen_at' => now(),
    ]);
    $context = app(BackgroundJobContext::class);
    $context->begin($record->job_uuid);
    DB::enableQueryLog();
    foreach (range(1, 5) as $ignored) {
        $context->checkpoint();
    }

    expect(DB::getQueryLog())->toHaveCount(1)
        ->and($context->wasCancelled())->toBeFalse();
});

it('stops at every further safe point once the job is cancelled', function (): void {
    $record = BackgroundJobRecord::create([
        'kind' => 'queue', 'type' => 'test', 'name' => 'Test', 'job_uuid' => (string) Str::uuid(),
        'status' => BackgroundJobStatus::CANCEL_REQUESTED, 'queued_at' => now(), 'last_seen_at' => now(),
    ]);
    $context = app(BackgroundJobContext::class);
    $context->begin($record->job_uuid);

    expect(fn () => $context->checkpoint())->toThrow(BackgroundJobCancelledException::class)
        ->and(fn () => $context->checkpoint())->toThrow(BackgroundJobCancelledException::class)
        ->and($context->wasCancelled())->toBeTrue();

    $context->end();
    $context->checkpoint();
    expect($context->wasCancelled())->toBeFalse();
});

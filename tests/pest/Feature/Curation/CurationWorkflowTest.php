<?php

declare(strict_types=1);

use App\Enums\UserRole;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceCurationEvent;
use App\Models\ResourceCurationState;
use App\Models\User;
use App\Services\Curation\CurationService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use App\Support\Curation\CurationChecklist;
use Illuminate\Support\Facades\Mail;

beforeEach(function (): void {
    Mail::fake();
    $this->user = User::factory()->curator()->create();
    $this->resource = Resource::factory()->create(['doi' => null]);
    app(CurationService::class)->start($this->resource, $this->user);
    $this->url = '/resources/'.$this->resource->id.'/curation';
    $this->actingAs($this->user);
});

test('starts an unassigned DOI draft once and gives its curator responsibility', function (): void {
    app(CurationService::class)->start($this->resource, $this->user);
    expect(ResourceCurationState::count())->toBe(1)
        ->and($this->resource->fresh()->curationState->lead_curator_id)->toBe($this->user->id)
        ->and(ResourceCurationEvent::where('type', 'curation.started')->count())->toBe(1);
    $this->getJson($this->url)->assertOk()->assertJsonCount(13, 'items')->assertJsonPath('summary.manual_open', 8);
});

test('beginner may read but never change curation', function (string $method, string $path, array $data): void {
    $this->actingAs(User::factory()->create(['role' => UserRole::BEGINNER]));
    $this->getJson($this->url)->assertOk()->assertJsonPath('can_write', false);
    $this->json($method, $this->url.$path, $data)->assertForbidden();
})->with([
    ['PATCH', '/checklist/data_received', ['state' => 'done', 'revision' => 0]],
    ['POST', '/checklist/complete-all', []],
    ['POST', '/start', []], ['PUT', '/curators', []], ['POST', '/handover', []],
    ['PATCH', '/state', []], ['POST', '/notes', []], ['PATCH', '/notes/1', []],
    ['DELETE', '/notes/1', []], ['POST', '/locations', []], ['PATCH', '/locations/1', []], ['DELETE', '/locations/1', []],
]);

test('manual changes retain their history and reject stale revisions', function (): void {
    $this->patchJson($this->url.'/checklist/data_received', ['state' => 'done', 'revision' => 0])->assertOk();
    $this->patchJson($this->url.'/checklist/data_received', ['state' => 'open', 'revision' => 0])->assertConflict();
    $this->patchJson($this->url.'/checklist/data_received', ['state' => 'open', 'revision' => 1])->assertOk();
    expect(ResourceCurationEvent::where('type', 'checklist.changed')->count())->toBe(2);
});

test('not applicable requires a reason and respects the catalog', function (): void {
    $this->patchJson($this->url.'/checklist/data_received', ['state' => 'not_applicable', 'revision' => 0])->assertUnprocessable();
    $this->patchJson($this->url.'/checklist/authors_approved', ['state' => 'not_applicable', 'reason' => 'No', 'revision' => 0])->assertUnprocessable();
    $this->patchJson($this->url.'/checklist/doi_assigned', ['state' => 'done', 'revision' => 0])->assertUnprocessable();
    $this->patchJson($this->url.'/checklist/data_received', ['state' => 'not_applicable', 'reason' => 'Software on GitHub', 'revision' => 0])
        ->assertOk()->assertJsonPath('items.0.state', 'not_applicable')->assertJsonPath('items.0.reason', 'Software on GitHub');
});

test('old published resources do not enter curation implicitly', function (): void {
    $resource = Resource::factory()->create(['doi' => '10.1234/old']);
    LandingPage::factory()->published()->create(['resource_id' => $resource->id]);
    app(CurationService::class)->start($resource, $this->user, 'import');
    expect($resource->fresh()->curationState)->toBeNull();
    $this->postJson('/resources/'.$resource->id.'/curation/checklist/complete-all', ['revisions' => array_fill_keys(CurationChecklist::manualKeys(), 0)])->assertNotFound();
    $this->postJson('/resources/'.$resource->id.'/curation/start')->assertOk()->assertJsonPath('started', true);
});

test('check all completes only open manual steps and records each change once', function (): void {
    $this->resource->update(['doi' => '10.1234/curation']);
    LandingPage::factory()->draft()->create(['resource_id' => $this->resource->id]);
    $service = app(CurationService::class);
    $previousCurator = User::factory()->curator()->create();
    foreach (['metadata_curated', 'data_description_finalised', 'data_checked_and_stored', 'authors_approved'] as $key) {
        $service->checklist($this->resource, $previousCurator, $key, 'done', null, 0);
    }
    $service->checklist($this->resource, $previousCurator, 'data_description_received', 'not_applicable', 'Software only', 0);
    $service->checklist($this->resource, $previousCurator, 'data_received', 'done', null, 0);
    $service->checklist($this->resource, $previousCurator, 'data_received', 'open', null, 1);
    $before = $this->getJson($this->url)->assertOk()->assertJsonPath('summary.progress', 7)->collect('items')->keyBy('key');
    $lastEvent = ResourceCurationEvent::max('id');
    $this->travelTo(now()->addHour()->startOfSecond());

    $url = $this->url.'/checklist/complete-all';
    $after = $this->postJson($url, ['revisions' => $before->where('automatic', false)->pluck('revision', 'key')->all()])
        ->assertOk()->assertJsonPath('summary.progress', 10)->assertJsonPath('summary.manual_open', 0)->assertJsonPath('summary.open', true)
        ->collect('items')->keyBy('key');

    $changedKeys = ['data_received', 'related_article_doi_available', 'authors_informed'];
    foreach ($before as $key => $original) {
        if (in_array($key, $changedKeys, true)) {
            expect($after[$key])->toMatchArray(['state' => 'done', 'reason' => null, 'revision' => $original['revision'] + 1,
                'changed_by' => $this->user->id, 'changed_by_name' => $this->user->name, 'changed_at' => now()->toISOString()]);
        } else {
            expect($after[$key])->toBe($original);
        }
    }
    $events = ResourceCurationEvent::where('resource_id', $this->resource->id)->where('id', '>', $lastEvent)->orderBy('id')->get();
    expect($events->pluck('payload.key')->all())->toBe($changedKeys);
    foreach ($events as $event) {
        expect($event->type)->toBe('checklist.changed')->and($event->user_id)->toBe($this->user->id)
            ->and($event->actor_name)->toBe($this->user->name)->and($event->created_at->equalTo(now()))->toBeTrue()
            ->and($event->payload)->toMatchArray(['state' => 'done', 'reason' => null])
            ->and($event->payload['before'])->toMatchArray(['state' => 'open', 'reason' => null]);
    }
    app(ResourceListingProjectionRefreshService::class)->flushPending();
    $this->assertDatabaseHas('resource_listing_projections', ['resource_id' => $this->resource->id, 'curation_progress' => 10, 'curation_manual_open' => 0]);

    $activity = $this->resource->fresh()->curationState->last_activity_at;
    $this->travel(1)->hour();
    $this->postJson($url, ['revisions' => $after->where('automatic', false)->pluck('revision', 'key')->all()])
        ->assertOk()->assertJsonPath('items', $after->values()->all());
    expect(ResourceCurationEvent::max('id'))->toBe($events->last()->id)
        ->and($this->resource->fresh()->curationState->last_activity_at->equalTo($activity))->toBeTrue();
});

test('check all rejects a stale snapshot even when the edited step was previously done', function (): void {
    $itemUrl = $this->url.'/checklist/authors_informed';
    $snapshot = $this->patchJson($itemUrl, ['state' => 'done', 'revision' => 0])->assertOk()->collect('items');
    $current = $this->patchJson($itemUrl, ['state' => 'open', 'revision' => 1])->assertOk()->json('items');
    $lastEvent = ResourceCurationEvent::max('id');

    $this->postJson($this->url.'/checklist/complete-all', ['revisions' => $snapshot->where('automatic', false)->pluck('revision', 'key')->all()])
        ->assertConflict();
    $this->getJson($this->url)->assertJsonPath('items', $current)->assertJsonPath('summary.manual_open', 8);
    expect(ResourceCurationEvent::max('id'))->toBe($lastEvent);
});

test('check all only edits the requested resource', function (): void {
    $other = Resource::factory()->create();
    $service = app(CurationService::class);
    $service->start($other, $this->user);
    $service->checklist($other, $this->user, 'data_received', 'not_applicable', 'Software only', 0);
    $otherUrl = '/resources/'.$other->id.'/curation';
    $otherItems = $this->getJson($otherUrl)->assertOk()->json('items');

    $this->postJson($this->url.'/checklist/complete-all', ['revisions' => array_fill_keys(CurationChecklist::manualKeys(), 0)])
        ->assertOk()->assertJsonPath('summary.manual_open', 0);
    $this->getJson($otherUrl)->assertOk()->assertJsonPath('items', $otherItems)->assertJsonPath('summary.manual_open', 7);
});

test('check all rolls back earlier steps and history if a later entry cannot be recorded', function (): void {
    $before = $this->getJson($this->url)->assertOk()->json('items');
    $activity = $this->resource->fresh()->curationState->last_activity_at;
    $this->travel(1)->hour();
    ResourceCurationEvent::creating(static function (ResourceCurationEvent $event): void {
        if ($event->type === 'checklist.changed' && $event->payload['key'] === 'authors_informed') {
            throw new RuntimeException('Last checklist event could not be saved.');
        }
    });

    $revisions = array_fill_keys(CurationChecklist::manualKeys(), 0);
    expect(fn () => app(CurationService::class)->completeChecklist($this->resource, $this->user, $revisions))
        ->toThrow(RuntimeException::class, 'Last checklist event could not be saved.');
    $this->getJson($this->url)->assertOk()->assertJsonPath('items', $before);
    expect(ResourceCurationEvent::where('type', 'checklist.changed')->count())->toBe(0)
        ->and($this->resource->fresh()->curationState->last_activity_at->equalTo($activity))->toBeTrue();
});

test('check all requires revisions for every manual step', function (): void {
    $url = $this->url.'/checklist/complete-all';
    $this->postJson($url)->assertUnprocessable()->assertJsonValidationErrors('revisions');
    $this->postJson($url, ['revisions' => ['data_received' => 0]])->assertUnprocessable()->assertJsonValidationErrors('revisions');
});

test('check all validates revision keys and values', function (string $key, mixed $value, string $field): void {
    $revisions = array_fill_keys(CurationChecklist::manualKeys(), 0);
    $revisions[$key] = $value;
    $this->postJson($this->url.'/checklist/complete-all', ['revisions' => $revisions])
        ->assertUnprocessable()->assertJsonValidationErrors($field);
    expect(ResourceCurationEvent::where('type', 'checklist.changed')->count())->toBe(0);
})->with([
    'automatic step' => ['doi_assigned', 0, 'revisions'],
    'unknown step' => ['other', 0, 'revisions'],
    'negative revision' => ['data_received', -1, 'revisions.data_received'],
    'string revision' => ['data_received', '0', 'revisions.data_received'],
    'fractional revision' => ['data_received', 0.5, 'revisions.data_received'],
    'null revision' => ['data_received', null, 'revisions.data_received'],
]);

test('notes enforce author and the exact 24 hour boundary', function (): void {
    $this->postJson($this->url.'/notes', ['body' => 'Please check https://example.org'])->assertOk();
    $note = ResourceCurationEvent::where('type', 'note')->firstOrFail();
    $this->actingAs(User::factory()->curator()->create())->patchJson($this->url.'/notes/'.$note->id, ['body' => 'Changed', 'revision' => 0])->assertForbidden();
    $this->actingAs($this->user);
    $this->travelTo($note->created_at->copy()->addDay());
    $this->deleteJson($this->url.'/notes/'.$note->id, ['revision' => 0])->assertForbidden();
});

test('waiting becomes overdue only on day fifteen and text edits preserve its start', function (): void {
    $this->travelTo(now()->startOfDay());
    $this->patchJson($this->url.'/state', ['waiting_for' => 'submitters', 'revision' => 0])->assertOk();
    $since = $this->resource->fresh()->curationState->waiting_since;
    $this->travelTo($since->copy()->addDays(14)->subSecond());
    $this->getJson($this->url)->assertJsonPath('summary.waiting_days', 13)->assertJsonPath('summary.waiting_overdue', false);
    $this->patchJson($this->url.'/state', ['waiting_text' => 'Still waiting', 'revision' => 1])->assertOk();
    expect($this->resource->fresh()->curationState->waiting_since->equalTo($since))->toBeTrue();
    $this->travel(1)->seconds();
    $this->getJson($this->url)->assertJsonPath('summary.waiting_days', 14)->assertJsonPath('summary.waiting_overdue', true);
});

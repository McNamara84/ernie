<?php

declare(strict_types=1);

use App\Jobs\ProcessIgsnLandingPageSetupJob;
use App\Jobs\VerifyIgsnPublicationJob;
use App\Models\Community;
use App\Models\IgsnLandingPageSetupRun;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\LandingPageTemplate;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\LandingPageCreationService;
use App\Services\LandingPageTemplateResolverService;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Inertia\Testing\AssertableInertia;

beforeEach(function (): void {
    config(['queue.default' => 'database', 'datacite.test_mode' => true]);
    Queue::fake();
    Http::fake();
    $this->actor = User::factory()->beginner()->create();
    $this->actingAs($this->actor);
});

function landingSetupSample(?Community $community = null): Resource
{
    $type = ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object', 'is_active' => true]);
    $sample = Resource::factory()->create(['resource_type_id' => $type->id, 'community_id' => $community?->id]);
    IgsnMetadata::create(['resource_id' => $sample->id, 'sample_type' => 'Rock']);

    return $sample;
}

/** @param list<int> $ids */
function landingSetupPreview(array $ids, string $status = 'draft', ?int $template = null): string
{
    return test()->postJson('/igsns/landing-page-setup/preview', [
        'ids' => $ids, 'status' => $status, 'landing_page_template_id' => $template,
    ])->assertOk()->json('preview_id');
}

function processLandingSetup(string $id): void
{
    (new ProcessIgsnLandingPageSetupJob($id))->handle(app(LandingPageCreationService::class));
}

it('creates only missing pages and never changes an existing page on replay', function (bool $publish): void {
    $missing = landingSetupSample();
    $existing = landingSetupSample();
    $external = LandingPage::factory()->external()->draft()->create(['resource_id' => $existing->id]);
    $tombstone = landingSetupSample();
    $removed = LandingPage::factory()->published()->create(['resource_id' => $tombstone->id, 'is_tombstone' => true]);
    $snapshot = $external->fresh()->getAttributes();
    $archived = $removed->fresh()->getAttributes();
    $ids = [$missing->id, $existing->id, $tombstone->id];
    $template = LandingPageTemplate::factory()->igsn()->create();
    $id = $this->postJson('/igsns/landing-page-setup/preview', [
        'ids' => $ids, 'status' => $publish ? 'published' : 'draft', 'landing_page_template_id' => $template->id,
    ])->assertOk()->assertJson(['total' => 3, 'missing' => 1, 'skipped' => 2])->json('preview_id');
    Queue::assertNotPushed(ProcessIgsnLandingPageSetupJob::class);

    if ($publish) {
        $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $id])->assertUnprocessable()->assertJsonValidationErrors('confirm_publish');
        expect(IgsnLandingPageSetupRun::count())->toBe(0);
    }
    $start = ['preview_id' => $id, 'confirm_publish' => $publish];
    $this->postJson('/igsns/landing-page-setup/runs', $start)->assertAccepted()->assertJsonPath('run.id', $id);
    $this->postJson('/igsns/landing-page-setup/runs', $start)->assertAccepted()->assertJsonPath('run.id', $id);
    Queue::assertPushed(ProcessIgsnLandingPageSetupJob::class, 1);
    Queue::assertPushedOn('default', ProcessIgsnLandingPageSetupJob::class);
    config(['datacite.test_mode' => false]);
    processLandingSetup($id);
    processLandingSetup($id);
    $page = $missing->landingPage()->firstOrFail();
    expect($page->is_published)->toBe($publish)->and($page->landing_page_template_id)->toBe($template->id)
        ->and($page->published_at !== null)->toBe($publish)->and($page->preview_token)->not->toBeEmpty()
        ->and($external->fresh()->getAttributes())->toEqual($snapshot)->and($removed->fresh()->getAttributes())->toEqual($archived);
    if ($publish) {
        Queue::assertPushed(VerifyIgsnPublicationJob::class, fn ($job) => $job->resourceId === $missing->id);
    }
    Http::assertNothingSent();
    $this->getJson("/igsns/landing-page-setup/runs/{$id}")->assertOk()
        ->assertJsonPath('run', ['id' => $id, 'total' => 3, 'pending' => 0, 'created' => 1, 'skipped' => 2, 'failed' => 0])
        ->assertJsonPath('errors', [])->assertDontSee($page->preview_token);
    $this->postJson('/igsns/landing-page-setup/preview', ['ids' => $ids])->assertOk()
        ->assertExactJson(['total' => 3, 'missing' => 0, 'skipped' => 3, 'preview_id' => null]);
})->with([false, true]);

it('resolves automatic layouts per community and keeps the inheritance dynamic', function (): void {
    $first = LandingPageTemplate::factory()->igsn()->create();
    $second = LandingPageTemplate::factory()->igsn()->create();
    $a = landingSetupSample(Community::factory()->create(['igsn_landing_page_template_id' => $first->id]));
    $b = landingSetupSample(Community::factory()->create(['igsn_landing_page_template_id' => $second->id]));
    $c = landingSetupSample();
    $id = landingSetupPreview([$a->id, $b->id, $c->id]);
    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $id])->assertAccepted();
    processLandingSetup($id);
    foreach ([[$a, $first], [$b, $second], [$c, LandingPageTemplate::defaultForType('igsn')]] as [$sample, $expected]) {
        $page = $sample->landingPage()->firstOrFail();
        expect($page->landing_page_template_id)->toBeNull()->and($page->template)->toBe('default_gfz_igsn')
            ->and(app(LandingPageTemplateResolverService::class)->forLandingPage($sample, $page)['template']->id)->toBe($expected->id);
    }
});

it('binds previews to their owner and settings and restricts run access', function (): void {
    $sample = landingSetupSample();
    $id = landingSetupPreview([$sample->id]);
    $start = ['preview_id' => $id];
    $other = User::factory()->curator()->create();
    $this->actingAs($other)->postJson('/igsns/landing-page-setup/runs', $start)->assertUnprocessable();
    $this->actingAs($this->actor)->postJson('/igsns/landing-page-setup/runs', [...$start, 'status' => 'published'])->assertUnprocessable();
    $this->postJson('/igsns/landing-page-setup/runs', $start)->assertAccepted();
    $this->get('/igsns')->assertInertia(fn (AssertableInertia $page) => $page->where('landingPageSetupRunId', $id));
    $this->actingAs($other)->getJson("/igsns/landing-page-setup/runs/{$id}")->assertForbidden();
    $this->get('/igsns')->assertInertia(fn (AssertableInertia $page) => $page->where('landingPageSetupRunId', null));
    $this->actingAs(User::factory()->admin()->create())->getJson("/igsns/landing-page-setup/runs/{$id}")->assertOk();
    $expired = landingSetupPreview([$sample->id]);
    $this->travel(16)->minutes();
    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $expired])->assertUnprocessable()->assertJsonValidationErrors('preview_id');
});

it('rejects invalid selections and templates before queuing work', function (): void {
    $sample = landingSetupSample();
    $path = '/igsns/landing-page-setup/preview';
    foreach ([[[], 'ids'], [[$sample->id, (string) $sample->id], 'ids.1'], [range(1, 1001), 'ids'],
        [[$sample->id, Resource::factory()->create()->id], 'ids.1'], [[9999999], 'ids.0']] as [$ids, $field]) {
        $this->postJson($path, ['ids' => $ids])->assertUnprocessable()->assertJsonValidationErrors($field);
    }
    foreach ([LandingPageTemplate::factory()->create()->id, LandingPageTemplate::defaultForType('igsn')->id, 999999] as $invalid) {
        $this->postJson($path, ['ids' => [$sample->id], 'landing_page_template_id' => $invalid])->assertUnprocessable()->assertJsonValidationErrors('landing_page_template_id');
    }
    $this->postJson($path, ['ids' => [$sample->id], 'template' => 'external'])->assertUnprocessable();
    $this->postJson($path, ['ids' => [$sample->id], 'status' => 'review'])->assertUnprocessable();
    config(['queue.default' => 'sync']);
    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => landingSetupPreview([$sample->id])])
        ->assertUnprocessable()->assertJsonValidationErrors('queue');
    expect(IgsnLandingPageSetupRun::count())->toBe(0);
});

it('keeps the approved scope and isolates changes between preview and execution', function (): void {
    $created = landingSetupSample();
    $race = landingSetupSample();
    $deleted = landingSetupSample();
    $retyped = landingSetupSample();
    $existing = landingSetupSample();
    $oldPage = LandingPage::factory()->draft()->create(['resource_id' => $existing->id]);
    $id = landingSetupPreview([$created->id, $race->id, $deleted->id, $retyped->id, $existing->id], 'published');
    $oldPage->delete();
    $this->postJson("/resources/{$race->id}/landing-page", ['template' => 'default_gfz_igsn', 'status' => 'draft'])->assertCreated();
    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $id, 'confirm_publish' => true])->assertAccepted();
    $deleted->delete();
    $retyped->igsnMetadata()->delete();
    processLandingSetup($id);
    $this->getJson("/igsns/landing-page-setup/runs/{$id}")->assertOk()->assertJsonPath('run.created', 1)->assertJsonPath('run.skipped', 2)
        ->assertJsonPath('run.failed', 2)->assertJsonPath('errors.0.identifier', $deleted->doi)
        ->assertJsonPath('errors.1.resource_id', $retyped->id);
    expect($race->landingPage()->first()->is_published)->toBeFalse()->and($existing->landingPage()->exists())->toBeFalse();
});

it('reports a removed explicit layout and an exhausted job without changing finished items', function (): void {
    $sample = landingSetupSample();
    $template = LandingPageTemplate::factory()->igsn()->create();
    $id = landingSetupPreview([$sample->id], template: $template->id);
    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $id])->assertAccepted();
    $template->delete();
    processLandingSetup($id);
    $this->getJson("/igsns/landing-page-setup/runs/{$id}")->assertJsonPath('errors.0.error', 'The chosen IGSN template is no longer available.');
    $other = landingSetupPreview([$sample->id]);
    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $other])->assertAccepted();
    (new ProcessIgsnLandingPageSetupJob($other))->failed(new RuntimeException('worker stopped'));
    processLandingSetup($other);
    $this->getJson("/igsns/landing-page-setup/runs/{$other}")->assertJsonPath('run.failed', 1)->assertJsonPath('run.pending', 0);
    expect($sample->landingPage()->exists())->toBeFalse();
});

it('distinguishes URL conflicts from existing pages and allows unrelated samples to complete', function (): void {
    $conflict = landingSetupSample();
    $other = landingSetupSample();
    LandingPage::factory()->draft()->create(['doi_prefix' => $conflict->doiForLandingPage(), 'slug' => 'dataset-'.$conflict->id]);
    $this->postJson("/resources/{$conflict->id}/landing-page", ['template' => 'default_gfz_igsn'])
        ->assertConflict()->assertJsonPath('error', 'slug_conflict');
    $id = landingSetupPreview([$conflict->id, $other->id]);
    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $id])->assertAccepted();
    processLandingSetup($id);
    $this->getJson("/igsns/landing-page-setup/runs/{$id}")->assertJsonPath('run.failed', 1)->assertJsonPath('run.created', 1)
        ->assertJsonPath('run.skipped', 0)->assertJsonPath('errors.0.error', 'The landing page URL is already in use.');
});

it('retains per-sample results when the initial queue dispatch fails', function (): void {
    $missing = landingSetupSample();
    $existing = landingSetupSample();
    LandingPage::factory()->draft()->create(['resource_id' => $existing->id]);
    $id = landingSetupPreview([$missing->id, $existing->id]);
    Bus::partialMock()->shouldReceive('dispatch')->once()->andThrow(new RuntimeException('Queue unavailable'));

    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $id])->assertAccepted();
    $this->getJson("/igsns/landing-page-setup/runs/{$id}")->assertOk()
        ->assertJsonPath('run.failed', 1)->assertJsonPath('run.skipped', 1)->assertJsonPath('run.pending', 0)
        ->assertJsonPath('errors.0.identifier', $missing->doi)->assertJsonPath('errors.0.error', 'Could not queue setup. Review the selection and try again.');
});

it('keeps the first page when confirmed runs overlap and rechecks the initiating account', function (): void {
    $sample = landingSetupSample();
    $ids = [$sample->id];
    $draft = landingSetupPreview($ids);
    $publish = landingSetupPreview($ids, 'published');
    foreach ([$draft, $publish] as $id) {
        $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $id, 'confirm_publish' => true])->assertAccepted();
    }
    processLandingSetup($draft);
    processLandingSetup($publish);
    $this->getJson("/igsns/landing-page-setup/runs/{$publish}")->assertJsonPath('run.skipped', 1);
    expect($sample->landingPage()->sole()->is_published)->toBeFalse();
    $new = landingSetupSample();
    $id = landingSetupPreview([$new->id]);
    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $id])->assertAccepted();
    $this->actor->update(['is_active' => false]);
    processLandingSetup($id);
    expect(IgsnLandingPageSetupRun::findOrFail($id)->items()->sole()->error)->toContain('initiating user')
        ->and($new->landingPage()->exists())->toBeFalse();
});

it('accepts a thousand selected samples and resumes the remaining work in short jobs', function (): void {
    $type = ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object']);
    foreach (array_chunk(range(1, 1000), 200) as $chunk) {
        Resource::query()->insert(array_map(fn ($n) => ['resource_type_id' => $type->id, 'doi' => "10.60510/LPLAYOUT-{$n}", 'identifier_type' => 'DOI'], $chunk));
    }
    $ids = Resource::where('doi', 'like', '10.60510/LPLAYOUT-%')->orderBy('id')->pluck('id')->all();
    foreach (array_chunk($ids, 200) as $chunk) {
        IgsnMetadata::query()->insert(array_map(fn ($id) => ['resource_id' => $id, 'sample_type' => 'Rock'], $chunk));
    }
    $id = landingSetupPreview($ids);
    $this->postJson('/igsns/landing-page-setup/runs', ['preview_id' => $id])->assertAccepted()->assertJsonPath('run.pending', 1000);
    processLandingSetup($id);
    $this->getJson("/igsns/landing-page-setup/runs/{$id}")->assertJsonPath('run.created', 20)->assertJsonPath('run.pending', 980);
    Queue::assertPushed(ProcessIgsnLandingPageSetupJob::class, 2);
    (new ProcessIgsnLandingPageSetupJob($id))->failed(new RuntimeException('worker stopped'));
    $this->getJson("/igsns/landing-page-setup/runs/{$id}?page=2")->assertJsonPath('current_page', 2)->assertJsonPath('last_page', 20)
        ->assertJsonCount(50, 'errors')->assertJsonPath('errors.0.resource_id', $ids[70]);
});

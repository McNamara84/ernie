<?php

declare(strict_types=1);

use App\Enums\AccessLevel;
use App\Enums\ResourceWorkflowStatus;
use App\Enums\UserRole;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceCurationEvent;
use App\Models\ResourceListingProjection;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\Curation\CurationService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;

require_once __DIR__.'/../../Support/DataCitePublicationFixtures.php';

beforeEach(function (): void {
    Mail::fake();
    Http::fake();
    $this->resource = Resource::factory()->create(['doi' => null]);
    completeDataCiteFixture($this->resource);
    $this->page = LandingPage::factory()->for($this->resource)->draft()->create();
    $this->actor = User::factory()->curator()->create();
    $this->actingAs($this->actor);
    $this->url = route('landing-page.review-status', $this->resource);
    $this->payload = ['landing_page_id' => $this->page->id, 'enabled' => true];
});

it('sets and clears review without a DOI, contact or dispatch and projects only real status changes', function (): void {
    $curation = app(CurationService::class);
    $curation->start($this->resource, $this->actor);
    $this->getJson(route('landing-page.get', $this->resource))
        ->assertJsonPath('landing_page.review_status', ['manual' => false, 'public_status' => 'curation', 'disabled_reason' => null]);

    foreach ([true, true, false] as $enabled) {
        $expected = $enabled ? 'review' : 'draft';
        $this->putJson($this->url, [...$this->payload, 'enabled' => $enabled])->assertOk()
            ->assertJsonPath('review_status.manual', $enabled)->assertJsonPath('review_status.public_status', $expected);
        app(ResourceListingProjectionRefreshService::class)->flushPending();
        expect(ResourceListingProjection::findOrFail($this->resource->id)->workflow_status)->toBe($expected);
        $this->getJson(route('landing-page.get', $this->resource))
            ->assertJsonPath('landing_page.review_status.manual', $enabled)
            ->assertJsonPath('landing_page.preview_url', $this->page->preview_url);
    }

    expect(ResourceCurationEvent::where('resource_id', $this->resource->id)->where('type', 'resource.changed')->count())->toBe(2)
        ->and($curation->automatic($this->resource->fresh())['review_link_sent'])->toBeFalse();
    $this->assertDatabaseCount('resource_review_link_dispatches', 0);
    Mail::assertNothingOutgoing();
    Http::assertNothingSent();
});

it('authorizes review changes and exposes controls only to the permitted roles', function (UserRole $role, bool $allowed): void {
    $this->actingAs(User::factory()->create(['role' => $role]));
    $config = $this->getJson(route('landing-page.get', $this->resource))->assertOk();
    expect($config->json('landing_page.preview_url'))->toBe($this->page->preview_url)
        ->and($config->json('landing_page.review_status') !== null)->toBe($allowed);
    $this->putJson($this->url, $this->payload)->assertStatus($allowed ? 200 : 403);
    expect($this->page->fresh()->manual_review)->toBe($allowed);
})->with([[UserRole::BEGINNER, false], [UserRole::CURATOR, true], [UserRole::GROUP_LEADER, true], [UserRole::ADMIN, true]]);

it('rejects incomplete metadata including a missing embargo date', function (?AccessLevel $access): void {
    $this->resource->update(['access_level' => $access]);
    $this->getJson(route('landing-page.get', $this->resource))->assertJsonPath('landing_page.review_status.disabled_reason',
        'Complete and save the required resource fields to start review.');
    $this->putJson($this->url, $this->payload)->assertUnprocessable()->assertJsonValidationErrors('enabled');
    expect($this->page->fresh()->manual_review)->toBeFalse();
})->with([[null], [AccessLevel::EMBARGOED]]);

it('preserves explicit draft and only applies manual review while metadata is complete', function (): void {
    $this->resource->update(['workflow_status_override' => ResourceWorkflowStatus::DRAFT]);
    $this->putJson($this->url, $this->payload)->assertOk()->assertJsonPath('review_status.public_status', 'review');
    $this->resource->update(['access_level' => null]);
    $this->getJson(route('landing-page.get', $this->resource))->assertJsonPath('landing_page.review_status.public_status', 'draft');
    $this->resource->update(['access_level' => AccessLevel::OPEN, 'doi' => '10.5880/manual-review']);
    $this->getJson(route('landing-page.get', $this->resource))->assertJsonPath('landing_page.review_status.public_status', 'review');
    $this->putJson($this->url, [...$this->payload, 'enabled' => false])->assertOk()->assertJsonPath('review_status.public_status', 'draft');
    expect($this->resource->fresh()->workflow_status_override)->toBe(ResourceWorkflowStatus::DRAFT);
});

it('sets draft when review is switched off after the eligibility or automatic status changed', function (bool $hasDoi): void {
    $this->putJson($this->url, $this->payload)->assertOk();
    $this->resource->update($hasDoi ? ['doi' => '10.5880/manual-review'] : ['access_level' => null]);
    $this->putJson($this->url, [...$this->payload, 'enabled' => false])->assertOk()
        ->assertJsonPath('review_status.manual', false)->assertJsonPath('review_status.public_status', 'draft');
    expect($this->page->fresh()->manual_draft)->toBeTrue();
})->with([true, false]);

it('switches a review without a manual choice to draft and back', function (array $attributes): void {
    $this->resource->update($attributes);
    $this->getJson(route('landing-page.get', $this->resource))
        ->assertJsonPath('landing_page.review_status', ['manual' => false, 'public_status' => 'review', 'disabled_reason' => null]);
    $this->putJson($this->url, $this->payload)->assertOk()->assertJsonPath('review_status.public_status', 'review');

    foreach ([false, false, true] as $enabled) {
        $expected = $enabled ? 'review' : 'draft';
        $this->putJson($this->url, [...$this->payload, 'enabled' => $enabled])->assertOk()
            ->assertJsonPath('review_status', ['manual' => $enabled, 'public_status' => $expected, 'disabled_reason' => null]);
        app(ResourceListingProjectionRefreshService::class)->flushPending();
        expect(ResourceListingProjection::findOrFail($this->resource->id)->workflow_status)->toBe($expected)
            ->and($this->page->fresh()->manual_draft)->toBe(! $enabled)
            ->and($this->page->fresh()->manual_review)->toBe($enabled);
    }
})->with([
    'DOI and saved preview' => [['doi' => '10.5880/manual-review']],
    'legacy review flag' => [['force_review_status' => true]],
    'legacy review override' => [['workflow_status_override' => ResourceWorkflowStatus::REVIEW]],
]);

it('does not turn curation into draft when review was never on', function (): void {
    $this->putJson($this->url, [...$this->payload, 'enabled' => false])->assertOk()
        ->assertJsonPath('review_status.public_status', 'curation');
    expect($this->page->fresh()->manual_draft)->toBeFalse();
});

it('requires complete metadata to leave a draft set with the switch', function (): void {
    $this->page->forceFill(['manual_draft' => true])->save();
    $this->resource->update(['access_level' => null, 'doi' => '10.5880/manual-review']);
    $this->putJson($this->url, $this->payload)->assertUnprocessable()->assertJsonValidationErrors('enabled');
    $this->resource->update(['access_level' => AccessLevel::OPEN]);
    $this->getJson(route('landing-page.get', $this->resource))->assertJsonPath('landing_page.review_status.public_status', 'draft');
    $this->putJson($this->url, $this->payload)->assertOk()->assertJsonPath('review_status.public_status', 'review');
});

it('shows a published resource as published after a draft set with the switch', function (): void {
    $this->page->forceFill(['manual_draft' => true])->save();
    $this->resource->update(['doi' => '10.5880/manual-review']);
    expect($this->resource->fresh()->publicStatus())->toBe('draft');
    $this->page->publish();
    expect($this->resource->fresh()->publicStatus())->toBe('published');
});

it('keeps the switch of a sample tied to its workflow rules', function (): void {
    $sample = Resource::factory()->create([
        'doi' => '10.60510/sample-review', 'force_review_status' => true,
        'resource_type_id' => ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object'])->id,
    ]);
    $page = LandingPage::factory()->for($sample)->draft()->create();
    $url = route('landing-page.review-status', $sample);
    $this->putJson($url, ['landing_page_id' => $page->id, 'enabled' => true])->assertUnprocessable()->assertJsonValidationErrors('enabled');
    $this->putJson($url, ['landing_page_id' => $page->id, 'enabled' => false])->assertOk()
        ->assertJsonPath('review_status.public_status', 'review');
    expect($page->fresh()->manual_draft)->toBeFalse();
});

it('rejects a stale or unavailable preview on the server', function (string $change): void {
    match ($change) {
        'published' => $this->page->update(['is_published' => true]),
        'tombstone' => $this->page->forceFill(['is_tombstone' => true])->save(),
        'missing token' => $this->page->update(['preview_token' => null]),
        'wrong page' => $this->payload = [...$this->payload, 'landing_page_id' => $this->page->id + 1],
    };
    $this->putJson($this->url, $this->payload)->assertConflict();
    expect($this->page->fresh()->manual_review)->toBeFalse();
})->with(['published', 'tombstone', 'missing token', 'wrong page']);

it('scopes the mark to the saved preview and rejects requests for its replacement', function (): void {
    $this->putJson($this->url, $this->payload)->assertOk();
    $this->deleteJson(route('landing-page.destroy', $this->resource))->assertOk();
    $this->putJson($this->url, $this->payload)->assertNotFound();
    $newPage = LandingPage::factory()->for($this->resource)->draft()->create();
    $this->putJson($this->url, $this->payload)->assertConflict();
    expect($newPage->fresh()->manual_review)->toBeFalse();
    $this->getJson(route('landing-page.get', $this->resource))->assertJsonPath('landing_page.review_status.public_status', 'curation');
});

it('validates the requested target state and page identity', function (): void {
    $this->putJson($this->url, [])->assertUnprocessable()->assertJsonValidationErrors(['enabled', 'landing_page_id']);
    $this->putJson($this->url, ['enabled' => 'toggle', 'landing_page_id' => 0])
        ->assertUnprocessable()->assertJsonValidationErrors(['enabled', 'landing_page_id']);
});

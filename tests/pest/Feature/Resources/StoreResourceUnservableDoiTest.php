<?php

declare(strict_types=1);

use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\TitleType;
use App\Models\User;
use App\Rules\LandingPageDoi;

covers(LandingPageDoi::class);

beforeEach(function (): void {
    $this->actingAs(User::factory()->curator()->create());
    TitleType::query()->firstOrCreate(['slug' => 'MainTitle'], ['name' => 'Main Title', 'is_active' => true, 'is_elmo_active' => true]);

    $this->saveDraft = fn (string $doi, ?Resource $resource = null, string $intent = 'save-draft') => $this->postJson(route('editor.resources.store-draft'), [
        'intent' => $intent,
        'resourceId' => $resource?->id,
        'doi' => $doi,
        'titles' => [['title' => 'Special DOI', 'titleType' => 'main-title']],
    ]);
});

dataset('unservable DOIs', [
    'space' => '10.83279/with space',
    'line break' => "10.83279/line\nbreak",
    'question mark' => '10.83279/a?b',
    'hash' => '10.83279/a#b',
    'percent sign' => '10.83279/a%b',
    'angle brackets' => '10.83279/a<b>c',
    'letter outside ASCII' => '10.83279/größe',
    'empty segment' => '10.83279/a//b',
    'trailing slash' => '10.83279/a/',
    'segment starting with a dot' => '10.83279/a/.b',
]);

it('rejects a DOI without a possible landing page in both save modes', function (string $doi): void {
    ($this->saveDraft)($doi)
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['doi' => LandingPageDoi::UNSERVABLE_MESSAGE]);
    $this->postJson(route('editor.resources.store'), ['doi' => $doi])
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['doi' => LandingPageDoi::UNSERVABLE_MESSAGE]);

    expect(Resource::query()->count())->toBe(0);
})->with('unservable DOIs');

it('reports the same DOIs while the user is still editing', function (string $doi): void {
    $this->postJson('/api/v1/doi/validate', ['doi' => $doi])
        ->assertUnprocessable()
        ->assertJson(['is_valid_format' => false, 'exists' => false, 'error' => LandingPageDoi::UNSERVABLE_MESSAGE]);
})->with('unservable DOIs');

it('explains the expected format when the value is not a DOI', function (string $value): void {
    ($this->saveDraft)($value)->assertUnprocessable()->assertJsonValidationErrors(['doi' => LandingPageDoi::FORMAT_MESSAGE]);
})->with(['not-a-doi', '10.83279', '10.83279/', '10.12/too-short']);

it('saves a DOI with brackets, semicolons and colons', function (string $doi, string $stored): void {
    $this->postJson('/api/v1/doi/validate', ['doi' => $doi])->assertOk()->assertJson(['is_valid_format' => true]);
    ($this->saveDraft)($doi)->assertCreated();

    expect(Resource::query()->sole()->doi)->toBe($stored);
})->with([
    ['10.83279/manual-test-20261225-cl(s);2:3', '10.83279/manual-test-20261225-cl(s);2:3'],
    ['https://doi.org/10.83279/A[1]', '10.83279/a[1]'],
]);

it('asks for a new DOI when an imported draft has an unservable one', function (): void {
    $resource = Resource::factory()->create(['doi' => '10.83279/with space']);

    ($this->saveDraft)('10.83279/with space', $resource)->assertUnprocessable()->assertJsonValidationErrors(['doi']);
    ($this->saveDraft)('10.83279/without-space', $resource)->assertOk();
});

it('keeps saving possible when the stored DOI cannot be replaced', function (bool $published, string $role): void {
    $resource = Resource::factory()->create(['doi' => '10.83279/with space']);
    if ($published) {
        LandingPage::factory()->published()->create(['resource_id' => $resource->id, 'doi_prefix' => $resource->doi]);
    }
    $this->actingAs(User::factory()->{$role}()->create());

    ($this->saveDraft)('10.83279/with space', $resource, 'autosave')->assertOk();

    expect($resource->fresh()->doi)->toBe('10.83279/with space');
})->with([
    'published' => [true, 'curator'],
    'published, administrator' => [true, 'admin'],
    'no permission' => [false, 'beginner'],
]);

it('keeps the bare handle of an uploaded sample', function (): void {
    $type = ResourceType::query()->firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object']);
    $resource = Resource::factory()->create(['doi' => 'BORE-0987D691', 'resource_type_id' => $type->id]);
    IgsnMetadata::create(['resource_id' => $resource->id, 'upload_status' => IgsnMetadata::STATUS_UPLOADED, 'sample_type' => 'Rock']);

    ($this->saveDraft)('BORE-0987D691', $resource)->assertJsonMissingValidationErrors(['doi']);
    ($this->saveDraft)('BORE-0987D692', $resource)->assertJsonValidationErrors(['doi']);
});

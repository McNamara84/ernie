<?php

declare(strict_types=1);

use App\Http\Controllers\Api\RelatedIdentifierCitationLabelController;
use App\Models\Datacenter;
use App\Models\DescriptionType;
use App\Models\IdentifierType;
use App\Models\LandingPage;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\Right;
use App\Models\TitleType;
use App\Models\User;
use App\Services\Citations\UrlLabelImportService;
use Database\Seeders\IdentifierTypeSeeder;
use Database\Seeders\RelationTypeSeeder;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Http;
use Illuminate\Validation\ValidationException;

covers(UrlLabelImportService::class, RelatedIdentifierCitationLabelController::class);

beforeEach(function () {
    $this->seed([IdentifierTypeSeeder::class, RelationTypeSeeder::class, TitleTypeSeeder::class]);
    $this->actor = User::factory()->create();
    $this->url = 'https://example.org/Archive?q=1#Part';
    $this->hostResource = Resource::factory()->create(['doi' => null]);
    $this->row = fn (?string $label, ?string $url = null, string $type = 'URL', string $relation = 'References') => $this->hostResource->relatedIdentifiers()->create([
        'identifier' => $url ?? $this->url, 'identifier_type_id' => IdentifierType::where('slug', $type)->firstOrFail()->id,
        'relation_type_id' => RelationType::where('slug', $relation)->firstOrFail()->id, 'citation_label' => $label, 'position' => 0,
    ]);
    $this->preview = fn (array $extra = []) => $this->postJson('/api/v1/related-identifiers/url-labels/preview', $extra + ['urls' => [$this->url]]);
    $this->payload = ['titles' => [['title' => 'CSV source', 'titleType' => 'main-title']],
        'relatedIdentifiers' => [['identifier' => $this->url, 'identifierType' => 'URL', 'relationType' => 'References', 'citationLabel' => 'New text']]];
    Http::preventStrayRequests();
});

it('previews exact local URL occurrences, including blank labels and the resource title', function () {
    $this->hostResource->titles()->create(['title_type_id' => TitleType::where('slug', 'MainTitle')->firstOrFail()->id, 'value' => 'Catalogue']);
    $a = ($this->row)('Old', ' '.$this->url.' ');
    ($this->row)(null);
    ($this->row)('Other path', strtolower($this->url));
    ($this->row)('Different query', $this->url.'x');
    ($this->row)('Different type', $this->url, 'DOI');
    ($this->preview)()->assertUnauthorized();
    $this->actingAs($this->actor);
    ($this->preview)()->assertOk()->assertJsonCount(2, 'occurrences')
        ->assertJsonPath('occurrences.0.id', $a->id)->assertJsonPath('occurrences.0.resourceTitle', 'Catalogue')
        ->assertJsonPath('occurrences.0.relationType', 'References')->assertJsonPath('occurrences.0.label', 'Old')
        ->assertJsonPath('occurrences.1.label', null)->assertJsonPath('nextCursor', null);
    ($this->preview)(['urls' => []])->assertUnprocessable();
    Gate::before(fn ($user, $ability) => $ability === 'update' ? false : null);
    ($this->preview)()->assertOk()->assertJsonPath('occurrences.0.token', null);
    Gate::before(fn ($user, $ability) => $ability === 'view' ? false : null);
    ($this->preview)()->assertJsonCount(0, 'occurrences');
    Http::assertNothingSent();
});

it('shares a per-user limit of thirty requests per minute between citation lookups and URL preview pages', function () {
    $this->freezeTime();
    $this->actingAs($this->actor);
    $lookup = route('api.related-identifiers.citation-label');
    for ($i = 0; $i < 29; $i++) {
        $this->getJson($lookup)->assertUnprocessable();
    }

    ($this->preview)()->assertOk()->assertHeader('X-RateLimit-Limit', '30')->assertHeader('X-RateLimit-Remaining', '0');
    ($this->preview)()->assertTooManyRequests()->assertHeader('Retry-After', '60');
    $this->getJson($lookup)->assertTooManyRequests();

    $this->actingAs(User::factory()->create());
    ($this->preview)()->assertOk()->assertHeader('X-RateLimit-Remaining', '29');
    $this->actingAs($this->actor);
    $this->travel(60)->seconds();
    ($this->preview)()->assertOk()->assertHeader('X-RateLimit-Remaining', '29');
    Http::assertNothingSent();
});

it('continues past the first page of occurrences', function () {
    $first = ($this->row)('First');
    $values = $first->only(['identifier', 'identifier_type_id', 'relation_type_id', 'resource_id', 'position']);
    DB::table('related_identifiers')->insert(array_fill(0, 100, $values + ['citation_label' => 'Another']));
    $this->actingAs($this->actor);
    $cursor = ($this->preview)()->assertJsonCount(100, 'occurrences')->json('nextCursor');
    ($this->preview)(['after' => $cursor])->assertJsonCount(1, 'occurrences')->assertJsonPath('nextCursor', null);
});

it('applies only selected occurrences with the manual source save and accepts a retry', function (bool $draft) {
    $first = ($this->row)('Old');
    $first->update(['citation_label_parts' => [['text' => 'Old', 'italic' => true]]]);
    $untouched = ($this->row)('Other label');
    $otherRelation = ($this->row)('Citation', relation: 'Cites');
    LandingPage::factory()->published()->create(['resource_id' => $this->hostResource->id]);
    $this->actingAs($this->actor);
    $token = ($this->preview)()->json('occurrences.0.token');
    $payload = $this->payload + ['relatedWorkLabelUpdates' => [['sourceIndex' => 0, 'token' => $token]], 'intent' => $draft ? 'save-draft' : 'validate'];
    if (! $draft) {
        DescriptionType::firstOrCreate(['slug' => 'Abstract'], ['name' => 'Abstract', 'is_active' => true]);
        $payload += ['year' => 2026, 'resourceType' => $this->hostResource->resource_type_id, 'accessLevel' => 'open',
            'licenses' => [Right::factory()->create()->identifier], 'language' => 'en',
            'authors' => [['type' => 'person', 'firstName' => 'Jane', 'lastName' => 'Doe', 'position' => 0]],
            'descriptions' => [['descriptionType' => 'abstract', 'description' => 'Test abstract']],
            'datacenter_id' => Datacenter::create(['name' => 'Test centre'])->id];
    }
    $path = $draft ? '/editor/resources/draft' : '/editor/resources';
    $result = $this->postJson($path, $payload)->assertCreated();
    $payload['resourceId'] = $result->json('resource.id');
    $payload['relatedIdentifiers'][0]['id'] = $result->json('relatedWorkLabels.0.id');
    $this->postJson($path, $payload)->assertOk();
    expect($first->fresh()->citation_label)->toBe('New text')->and($first->fresh()->citation_label_parts)->toBeNull()
        ->and($untouched->fresh()->citation_label)->toBe('Other label')
        ->and($otherRelation->fresh()->citation_label)->toBe('Citation');
})->with([true, false]);

it('rejects external updates for automatic, preview and unspecified save intents', function (string $path, ?string $intent) {
    ($this->row)('Old');
    $this->actingAs($this->actor);
    $token = ($this->preview)()->json('occurrences.0.token');
    $this->postJson($path, $this->payload + ['intent' => $intent, 'relatedWorkLabelUpdates' => [['sourceIndex' => 0, 'token' => $token]]])
        ->assertUnprocessable()->assertJsonValidationErrors('relatedWorkLabelUpdates');
    expect($this->hostResource->relatedIdentifiers()->first()->citation_label)->toBe('Old');
})->with([['/editor/resources/draft', 'autosave'], ['/editor/resources/draft', 'landing-page-preview'], ['/editor/resources', null]]);

it('rolls back both the source and previously processed targets on a stale or invalid selection', function (string $change) {
    $first = ($this->row)('First');
    $second = ($this->row)('Second');
    $this->actingAs($this->actor);
    $targets = collect(($this->preview)()->json('occurrences'))->map(fn ($row) => ['sourceIndex' => 0, 'token' => $row['token']])->all();
    $data = $this->payload;
    match ($change) {
        'edited' => $second->update(['citation_label' => 'Parallel edit']),
        'deleted' => $second->delete(),
        'different URL' => $second->update(['identifier' => $this->url.'x']),
        'source relation changed' => $data['relatedIdentifiers'][0]['relationType'] = 'Cites',
        'target relation changed' => $second->update(['relation_type_id' => RelationType::where('slug', 'Cites')->firstOrFail()->id]),
        'target relation changed with matching label' => $second->update([
            'relation_type_id' => RelationType::where('slug', 'Cites')->firstOrFail()->id, 'citation_label' => 'New text',
        ]),
        'other user' => $this->actingAs(User::factory()->create()),
        'tampered proof' => $targets[0]['token'] .= 'invalid',
        'wrong source' => $data['relatedIdentifiers'][0]['identifier'] .= 'x',
        'same resource' => $data['resourceId'] = $this->hostResource->id,
        'duplicate target' => $targets[] = $targets[0],
        'permission revoked' => Gate::before(fn ($user, $ability) => $ability === 'update' ? false : null),
    };
    $count = Resource::count();
    $response = $this->postJson('/editor/resources/draft', $data + ['intent' => 'save-draft', 'relatedWorkLabelUpdates' => $targets]);
    if ($change === 'permission revoked') {
        $response->assertForbidden();
    } else {
        $response->assertUnprocessable()->assertJsonValidationErrors('relatedWorkLabelUpdates');
    }
    expect($first->fresh()->citation_label)->toBe('First')->and(Resource::count())->toBe($count);
})->with([
    'edited', 'deleted', 'different URL', 'source relation changed', 'target relation changed', 'target relation changed with matching label',
    'other user', 'tampered proof', 'wrong source', 'same resource', 'duplicate target', 'permission revoked',
]);

it('requires a new preview for a selection issued without a relation type', function () {
    $target = ($this->row)('Original');
    $this->actingAs($this->actor);
    $proof = json_decode(Crypt::decryptString(($this->preview)()->json('occurrences.0.token')), true, flags: JSON_THROW_ON_ERROR);
    unset($proof['relationType']);
    $legacyToken = Crypt::encryptString(json_encode($proof, JSON_THROW_ON_ERROR));

    $this->postJson('/editor/resources/draft', $this->payload + [
        'intent' => 'save-draft', 'relatedWorkLabelUpdates' => [['sourceIndex' => 0, 'token' => $legacyToken]],
    ])->assertUnprocessable()->assertJsonValidationErrors('relatedWorkLabelUpdates');
    expect($target->fresh()->citation_label)->toBe('Original');
});

it('checks the relation type of the persisted source before updating a selected occurrence', function () {
    $target = ($this->row)('Original');
    $this->actingAs($this->actor);
    $labels = app(UrlLabelImportService::class);
    $updates = [['sourceIndex' => 0, 'token' => ($this->preview)()->json('occurrences.0.token')]];
    $selections = $labels->selections($this->actor, $updates, $this->payload['relatedIdentifiers'], null);
    $source = Resource::factory()->create(['doi' => null]);
    $source->relatedIdentifiers()->create($target->only(['identifier', 'identifier_type_id', 'position']) + [
        'relation_type_id' => RelationType::where('slug', 'Cites')->firstOrFail()->id, 'citation_label' => 'New text',
    ]);

    expect(fn () => DB::transaction(fn () => $labels->apply($this->actor, $source, $selections)))->toThrow(ValidationException::class);
    expect($target->fresh()->citation_label)->toBe('Original');
});

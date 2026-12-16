<?php

declare(strict_types=1);

use App\Enums\AccessLevel;
use App\Enums\IgsnRegistrationItemStatus;
use App\Enums\IgsnRegistrationRunStatus;
use App\Exceptions\DataCiteVerificationException;
use App\Jobs\ProcessIgsnRegistrationRunJob;
use App\Models\DateType;
use App\Models\IdentifierType;
use App\Models\IgsnMetadata;
use App\Models\IgsnRegistrationItem;
use App\Models\IgsnRegistrationRun;
use App\Models\LandingPage;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\DataCite\DataCiteProfileResourceService;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteModeResolverService;
use App\Services\DataCiteRegistrationFactoryService;
use App\Services\DataCiteRequestLimiter;
use App\Services\IgsnCsvParserService;
use App\Services\IgsnRegistrationDependenciesService;
use App\Services\IgsnRegistrationExclusionService;
use App\Services\IgsnRegistrationPreviewService;
use App\Services\IgsnRegistrationRunService;
use App\Services\IgsnStorageService;
use App\Services\ResourceDoiPublicationService;
use Database\Seeders\DateTypeSeeder;
use Database\Seeders\ResourceTypeSeeder;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\URL;

require_once __DIR__.'/../../Support/DataCitePublicationFixtures.php';

uses(RefreshDatabase::class);

beforeEach(function (): void {
    config(['app.url' => 'https://ernie.example']);
    URL::forceRootUrl('https://ernie.example');
    URL::forceScheme('https');
    config([
        'queue.default' => 'database',
        'datacite.queue' => 'datacite',
        'datacite.test_mode' => false,
        'datacite.test.client_id' => 'test.repo',
        'datacite.test.username' => 'TEST.USER',
        'datacite.test.password' => 'test-password',
        'datacite.test.endpoint' => 'https://api.test.datacite.org',
        'datacite.test.prefixes' => ['10.83279', '10.83186', '10.83114'],
        'datacite.production.client_id' => 'prod.repo',
        'datacite.production.username' => 'PROD.USER',
        'datacite.production.password' => 'prod-password',
        'datacite.production.endpoint' => 'https://api.datacite.org',
        'datacite.production.prefixes' => ['10.5880'],
        'datacite.production.igsn_prefix' => '10.60510',
        'datacite.production.igsn_client_id' => 'igsn.repo',
        'datacite.production.igsn_username' => 'GFZ.IGSN',
        'datacite.production.igsn_password' => 'igsn-password',
        'datacite.landing_page_url_update.minimum_interval_ms' => 0,
        'datacite.landing_page_url_update.requests_per_window' => 10000,
    ]);

    Cache::flush();
    Queue::fake();
    $this->curator = User::factory()->curator()->create();
});

/**
 * @param  array<string, mixed>  $resourceOverrides
 * @param  array<string, mixed>  $metadataOverrides
 */
function createQueuedIgsn(array $resourceOverrides = [], array $metadataOverrides = [], bool $withLandingPage = true): Resource
{
    $resource = Resource::factory()->create(array_merge([
        'doi' => '10.60510/'.strtoupper(fake()->unique()->bothify('QUEUE-####??')),
        'publication_year' => 2020,
    ], $resourceOverrides));

    completeDataCiteFixture($resource);
    if (isset($resourceOverrides['access_level'])) {
        $resource->update(['access_level' => $resourceOverrides['access_level']]);
    }

    IgsnMetadata::create(array_merge([
        'resource_id' => $resource->id,
        'upload_status' => IgsnMetadata::STATUS_UPLOADED,
        'sample_type' => 'Rock',
        'material' => 'Granite',
    ], $metadataOverrides));

    if ($withLandingPage) {
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => ($metadataOverrides['upload_status'] ?? IgsnMetadata::STATUS_UPLOADED) === IgsnMetadata::STATUS_REGISTERED]);
    }

    return $resource->fresh(['igsnMetadata', 'landingPage']);
}

/** @return Collection<int, Resource> */
function createQueuedIgsnsInBulk(int $count): Collection
{
    $now = now();
    $resourceRows = [];

    foreach (range(1, $count) as $index) {
        $resourceRows[] = [
            'doi' => sprintf('10.60510/BULK-REGISTER-%04d', $index),
            'identifier_type' => 'DOI',
            'publication_year' => 2020,
            'created_at' => $now,
            'updated_at' => $now,
        ];
    }

    Resource::query()->insert($resourceRows);
    $resources = Resource::query()
        ->where('doi', 'like', '10.60510/BULK-REGISTER-%')
        ->orderBy('id')
        ->get();

    IgsnMetadata::query()->insert($resources->map(fn (Resource $resource): array => [
        'resource_id' => $resource->id,
        'sample_type' => 'Rock',
        'material' => 'Granite',
        'upload_status' => IgsnMetadata::STATUS_UPLOADED,
        'created_at' => $now,
        'updated_at' => $now,
    ])->all());
    LandingPage::query()->insert($resources->map(fn (Resource $resource): array => [
        'resource_id' => $resource->id,
        'doi_prefix' => null,
        'slug' => 'bulk-register-'.$resource->id,
        'template' => 'default_gfz',
        'is_published' => true,
        'published_at' => $now,
        'created_at' => $now,
        'updated_at' => $now,
    ])->all());

    return $resources;
}

function runQueuedIgsnRegistrationStep(string $runId): void
{
    (new ProcessIgsnRegistrationRunJob($runId))->handle(
        app(DataCiteRegistrationFactoryService::class),
        app(DataCiteModeResolverService::class),
        app(IgsnRegistrationRunService::class),
        app(IgsnRegistrationExclusionService::class),
    );
}

/** Reproduce the pre-#1686 approval for an unregistered sample independently of the current writer. */
function legacyPlannedIgsnFingerprint(Resource $sample, bool $simulation = false): string
{
    $sample = $sample->fresh(Resource::DATACITE_EXPORT_RELATIONS);
    $page = $sample->landingPage;
    $metadata = $sample->igsnMetadata;
    $attributes = app(DataCiteProfileResourceService::class)->registrationAttributes($sample, resolveIgsnParent: false);
    $hash = hash('sha256', json_encode([
        ['data' => ['type' => 'dois', 'attributes' => $attributes]],
        $page->template, $page->external_url, $page->is_tombstone, url('/datasets/'.$sample->id),
        $metadata->parent_resource_id, $metadata->description_json['parent_igsn_handle'] ?? null, $metadata->is_private,
    ], JSON_THROW_ON_ERROR));

    return $simulation ? hash('sha256', json_encode([
        $hash, $sample->access_level, $page->is_published, $page->tombstone_revision, false, '10.60510', now(config('app.timezone'))->year,
        $metadata->only(['collector', 'description_json', 'collection_method_description', 'platform_description',
            'collection_date_precision', 'coordinate_system', 'sample_type', 'material']),
        [],
    ], JSON_THROW_ON_ERROR)) : $hash;
}

function declareRegistrationParent(Resource $child, string $identifier): void
{
    $type = IdentifierType::query()->firstOrCreate(['slug' => 'IGSN'], ['name' => 'IGSN']);
    $relation = RelationType::query()->firstOrCreate(['slug' => 'IsPartOf'], ['name' => 'Is Part Of']);
    $child->relatedIdentifiers()->create([
        'identifier' => $identifier,
        'identifier_type_id' => $type->id,
        'relation_type_id' => $relation->id,
    ]);
}

final class IgsnRegistrationAdmissionClock extends DataCiteRequestLimiter
{
    public int $waitedMilliseconds = 0;

    protected function nowMs(): int
    {
        return 1_000_000 + $this->waitedMilliseconds;
    }

    protected function pause(int $milliseconds): void
    {
        $this->waitedMilliseconds += $milliseconds;
    }
}

function useIgsnRegistrationAdmissionClock(): IgsnRegistrationAdmissionClock
{
    config(['datacite.landing_page_url_update.minimum_interval_ms' => 1000]);
    $clock = new IgsnRegistrationAdmissionClock;
    app()->instance(DataCiteRequestLimiter::class, $clock);

    return $clock;
}

test('requires parent approval and publishes every ancestor before the selected sample', function (bool $batch): void {
    $root = createQueuedIgsn(['doi' => 'PARENT-ROOT']);
    $parent = createQueuedIgsn(['doi' => '10.60510/PARENT-MIDDLE']);
    declareRegistrationParent($parent, 'https://doi.org/10.60510/PARENT-ROOT');
    $child = createQueuedIgsn(['doi' => '10.60510/PARENT-LEAF'], ['parent_resource_id' => $parent->id]);
    $path = $batch ? '/igsns/batch-register' : "/igsns/{$child->id}/register";
    $selection = $batch ? ['ids' => [$child->id]] : [];
    fakeIgsnMemberApi();

    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', ['ids' => [$child->id]])
        ->assertOk()->assertJsonPath('plan.total', 3)
        ->assertJsonPath('plan.parents.0.id', $root->id)
        ->assertJsonPath('plan.parents.1.id', $parent->id);
    $approval = $this->postJson($path, $selection)->assertConflict()
        ->assertJsonPath('error', 'igsn_parent_confirmation_required')->json('plan.approval');
    expect(IgsnRegistrationRun::query()->count())->toBe(0);
    expect($root->landingPage->is_published)->toBeFalse();
    Queue::assertNothingPushed();
    Http::assertNothingSent();

    $payload = $selection + ['parent_approval' => $approval];
    $runId = $this->postJson($path, $payload)->assertAccepted()->assertJsonPath('run.total', 3)->json('run.id');
    $this->postJson($path, $payload)->assertAccepted()->assertJsonPath('run.id', $runId);
    Queue::assertPushed(ProcessIgsnRegistrationRunJob::class, 1);
    $run = IgsnRegistrationRun::query()->findOrFail($runId);
    expect($run->items()->orderBy('id')->pluck('resource_id')->all())->toBe([$root->id, $parent->id, $child->id]);

    foreach (range(1, 3) as $step) {
        runQueuedIgsnRegistrationStep($run->id);
    }

    expect($run->fresh()->registered)->toBe(3);
    $writes = Http::recorded(fn (Request $request): bool => $request->method() === 'POST')->values();
    expect($writes->map(fn (array $pair) => $pair[0]['data']['attributes']['doi'])->all())
        ->toBe(['10.60510/parent-root', $parent->doi, $child->doi]);
    expect($writes[1][0]['data']['attributes']['relatedIdentifiers'])->toContain([
        'relatedIdentifier' => '10.60510/parent-root', 'relatedIdentifierType' => 'DOI', 'relationType' => 'IsPartOf', 'resourceTypeGeneral' => 'PhysicalObject',
    ])->and($writes[2][0]['data']['attributes']['relatedIdentifiers'])->toContain([
        'relatedIdentifier' => $parent->doi, 'relatedIdentifierType' => 'DOI', 'relationType' => 'IsPartOf', 'resourceTypeGeneral' => 'PhysicalObject',
    ]);
})->with(['single action' => [false], 'bulk action' => [true]]);

test('deduplicates a manually selected shared parent and always queues it first', function (): void {
    $parent = createQueuedIgsn();
    $first = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $other = createQueuedIgsn();
    declareRegistrationParent($other, strtolower((string) $parent->doi));
    declareRegistrationParent($other, 'https://doi.org/'.$parent->doi);

    $ids = [$first->id, $other->id, $parent->id];
    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', ['ids' => $ids])
        ->assertOk()->assertJsonPath('plan.approval', null)->assertJsonCount(0, 'plan.parents');
    $runId = $this->postJson('/igsns/batch-register', ['ids' => $ids])->assertAccepted()->json('run.id');
    expect(IgsnRegistrationRun::query()->findOrFail($runId)->items()->orderBy('id')->pluck('resource_id')->all())
        ->toBe([$parent->id, $first->id, $other->id]);
});

test('adds a shared required parent above the manual selection limit', function (): void {
    $parent = createQueuedIgsn();
    $ids = createQueuedIgsnsInBulk(1000)->modelKeys();
    IgsnMetadata::query()->whereIn('resource_id', $ids)->update(['parent_resource_id' => $parent->id]);
    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', ['ids' => [...$ids, $parent->id]])
        ->assertUnprocessable()->assertJsonValidationErrors('ids');
    $approval = $this->postJson('/igsns/registration-plan', ['ids' => $ids])
        ->assertOk()->assertJsonPath('plan.total', 1001)->assertJsonCount(1, 'plan.parents')->json('plan.approval');
    $runId = $this->postJson('/igsns/batch-register', ['ids' => $ids, 'parent_approval' => $approval])
        ->assertAccepted()->assertJsonPath('run.total', 1001)->json('run.id');
    $run = IgsnRegistrationRun::query()->findOrFail($runId);
    expect($run->items()->count())->toBe(1001)
        ->and($run->items()->orderBy('id')->firstOrFail()->resource_id)->toBe($parent->id);
});

test('looks past a registered parent and finds its missing ancestor in legacy metadata', function (): void {
    $root = createQueuedIgsn(['doi' => 'OLD-CORE']);
    $parent = createQueuedIgsn(metadataOverrides: [
        'upload_status' => IgsnMetadata::STATUS_REGISTERED,
        'description_json' => ['parent_igsn_handle' => 'OLD-CORE'],
    ]);
    declareRegistrationParent($parent, 'N/A');
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);

    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', ['ids' => [$child->id]])
        ->assertOk()->assertJsonPath('plan.parents.0.id', $root->id)->assertJsonCount(1, 'plan.parents')
        ->assertJsonPath('plan.total', 2);
});

test('blocks a complete batch when a required parent including a manually selected one has no landing page', function (): void {
    $parent = createQueuedIgsn(withLandingPage: false);
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $unrelated = createQueuedIgsn();
    $this->actingAs($this->curator);

    foreach ([[$child->id, $unrelated->id], [$child->id, $unrelated->id, $parent->id]] as $ids) {
        foreach (['/igsns/registration-plan', '/igsns/batch-register'] as $url) {
            $message = $this->postJson($url, ['ids' => $ids])->assertUnprocessable()->assertJsonValidationErrors('parents')->json('errors.parents.0');
            expect($message)->toContain(strtolower((string) $parent->doi), 'landing page');
        }
    }
    expect(IgsnRegistrationRun::query()->count())->toBe(0);
    Queue::assertNothingPushed();
    Http::assertNothingSent();
});

test('requires a new approval when the parent, approved metadata, owner, or mode changes', function (string $change): void {
    $parent = createQueuedIgsn();
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $this->actingAs($this->curator);
    $payload = ['ids' => [$child->id]];
    $approval = $this->postJson('/igsns/registration-plan', $payload)->assertOk()->json('plan.approval');
    $newParent = $parent;
    if ($change === 'parent') {
        $newParent = createQueuedIgsn();
        $child->igsnMetadata()->update(['parent_resource_id' => $newParent->id]);
    } elseif ($change === 'metadata') {
        $parent->titles()->update(['value' => 'Changed after viewing the plan']);
    } elseif ($change === 'actor') {
        $this->actingAs(User::factory()->curator()->create());
    } else {
        config(['datacite.test_mode' => true]);
    }

    $replacement = $this->postJson('/igsns/batch-register', $payload + ['parent_approval' => $approval])
        ->assertConflict()->assertJsonPath('plan.parents.0.id', $newParent->id)->json('plan.approval');
    expect($replacement)->not->toBe($approval);
    Queue::assertNothingPushed();
    $this->postJson('/igsns/batch-register', $payload + ['parent_approval' => $replacement])->assertAccepted();
})->with(['parent', 'metadata', 'actor', 'mode']);

test('checks a legacy IGSN approval in the plan cache and writes only current fingerprints', function (bool $simulation, bool $edited): void {
    config(['datacite.test_mode' => $simulation]);
    Http::fake();
    $parent = createQueuedIgsn(metadataOverrides: ['is_private' => true]);
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $selection = ['ids' => [$child->id]];
    $approval = $this->actingAs($this->curator)->postJson('/igsns/registration-plan', $selection)->assertOk()->json('plan.approval');
    $key = 'igsn:registration:approval:'.hash('sha256', $approval);
    $cached = Cache::get($key);
    $current = $cached['fingerprints'];
    $cached['fingerprints'][$parent->id] = legacyPlannedIgsnFingerprint($parent, $simulation);
    expect($cached['fingerprints'][$parent->id])->not->toBe($current[$parent->id])
        ->and($cached['fingerprints'][$child->id])->toBe(legacyPlannedIgsnFingerprint($child, $simulation));
    Cache::put($key, $cached, 900);
    if ($edited) {
        $parent->titles()->update(['value' => 'A different title']);
    }

    $response = $this->postJson('/igsns/batch-register', $selection + ['parent_approval' => $approval]);
    if ($edited) {
        $response->assertConflict()->assertJsonPath('error', 'igsn_parent_confirmation_required');
        Queue::assertNothingPushed();
    } else {
        $run = IgsnRegistrationRun::findOrFail($response->assertAccepted()->json('run.id'));
        expect($run->items()->pluck('approval_fingerprint', 'resource_id')->all())->toEqual($current);
    }
    Http::assertNothingSent();
})->with(['production' => false, 'simulation' => true])->with(['approved' => false, 'edited parent' => true]);

test('uses an existing parent registration when the parent is registered while approval is pending', function (): void {
    $parent = createQueuedIgsn();
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $payload = ['ids' => [$child->id]];
    $approval = $this->actingAs($this->curator)->postJson('/igsns/registration-plan', $payload)->assertOk()->json('plan.approval');
    $parent->igsnMetadata()->update(['upload_status' => IgsnMetadata::STATUS_REGISTERED]);

    $runId = $this->postJson('/igsns/batch-register', $payload + ['parent_approval' => $approval])
        ->assertAccepted()->assertJsonPath('run.total', 1)->json('run.id');
    expect(IgsnRegistrationRun::query()->findOrFail($runId)->items()->sole()->resource_id)->toBe($child->id);
});

test('rejects invalid local parent declarations even when registration is requested directly', function (string $declaration, string $message): void {
    $child = createQueuedIgsn();
    if ($declaration === 'self') {
        declareRegistrationParent($child, (string) $child->doi);
    } elseif ($declaration === 'cycle') {
        $parent = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $child->id]);
        $child->igsnMetadata()->update(['parent_resource_id' => $parent->id]);
    } elseif ($declaration === 'conflict') {
        declareRegistrationParent($child, 'PARENT-ONE');
        declareRegistrationParent($child, 'PARENT-TWO');
    } else {
        declareRegistrationParent($child, $declaration);
    }

    $error = $this->actingAs($this->curator)->postJson("/igsns/{$child->id}/register")->assertUnprocessable()->json('errors.parents.0');
    expect($error)->toContain($message);
    Queue::assertNothingPushed();
    Http::assertNothingSent();
})->with([
    'self reference' => ['self', 'cycle'],
    'two sample cycle' => ['cycle', 'cycle'],
    'conflicting declarations' => ['conflict', 'conflicting parent identifiers'],
    'unresolved bare handle' => ['PARENT-MISSING', 'could not be found'],
    'invalid identifier' => ['https://example.net/wrong-identifier', 'invalid parent identifier'],
]);

test('requires a verified external parent and accepts registered external identifiers without queuing a parent', function (string $kind, bool $verified): void {
    $child = createQueuedIgsn();
    $identifier = $kind === 'legacy' ? '10273/EXTERNAL001' : '10.12121/external-igsn';
    declareRegistrationParent($child, $identifier);
    if ($kind === 'legacy') {
        Http::fake([
            'https://hdl.handle.net/api/handles/*' => Http::response([
                'responseCode' => 1,
                'handle' => $verified ? $identifier : '10273/DIFFERENT',
            ]),
        ]);
    } else {
        Http::fake([
            'https://api.datacite.org/dois?*' => Http::response(['data' => [dataCiteRecord($identifier, attributes: [
                'types' => ['resourceTypeGeneral' => $verified ? 'PhysicalObject' : 'Dataset'],
            ])['data']]]),
        ]);
    }

    $response = $this->actingAs($this->curator)->postJson('/igsns/batch-register', ['ids' => [$child->id]]);
    if ($verified) {
        $response->assertAccepted()->assertJsonPath('run.total', 1);
        $run = IgsnRegistrationRun::query()->findOrFail($response->json('run.id'));
        expect($run->items()->sole()->resource_id)->toBe($child->id);
    } else {
        expect($response->assertUnprocessable()->json('errors.parents.0'))->toContain($identifier);
        Queue::assertNothingPushed();
    }
    Http::assertSent(fn (Request $request): bool => $request->method() === 'GET'
        && ($kind === 'legacy' || str_contains($request->url(), 'client-type=igsnCatalog'))
        && ! $request->hasHeader('Authorization'));
    Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');
})->with([
    'DataCite Catalog' => ['doi', true],
    'DOI of another resource type' => ['doi', false],
    'legacy Handle' => ['legacy', true],
    'unexpected legacy Handle' => ['legacy', false],
]);

test('includes a verified external parent in the child preview and DataCite publication', function (string $identifier, string $type): void {
    $child = createQueuedIgsn();
    declareRegistrationParent($child, $identifier);
    $relationships = [[
        'relatedIdentifier' => $identifier,
        'relatedIdentifierType' => $type,
        'relationType' => 'IsPartOf',
        'resourceTypeGeneral' => 'PhysicalObject',
    ]];
    Http::fake([
        'https://api.datacite.org/dois?client-type=igsnCatalog*' => Http::response(['data' => [
            dataCiteRecord($identifier, attributes: ['types' => ['resourceTypeGeneral' => 'PhysicalObject']])['data'],
        ]]),
        'https://hdl.handle.net/api/handles/*' => Http::response(['responseCode' => 1, 'handle' => $identifier]),
    ]);
    fakeIgsnMemberApi();

    config(['datacite.test_mode' => true]);
    $selection = ['ids' => [$child->id]];
    $runId = $this->actingAs($this->curator)->postJson('/igsns/batch-register', $selection)
        ->assertAccepted()->assertJsonPath('run.total', 1)->json('run.id');
    runQueuedIgsnRegistrationStep($runId);
    $item = IgsnRegistrationRun::findOrFail($runId)->items()->sole();
    expect($item->status)->toBe(IgsnRegistrationItemStatus::PREVIEW_READY)
        ->and($child->landingPage()->sole()->is_published)->toBeFalse();
    $this->getJson(route('igsns.batch-register.preview', [$runId, $item]))
        ->assertOk()->assertJsonPath('payload.data.attributes.relatedIdentifiers', $relationships);
    Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');

    config(['datacite.test_mode' => false]);
    $runId = $this->postJson('/igsns/batch-register', $selection)
        ->assertAccepted()->assertJsonPath('run.total', 1)->json('run.id');
    $this->travel(2)->minutes();
    runQueuedIgsnRegistrationStep($runId);
    $this->travelBack();

    expect(IgsnRegistrationRun::findOrFail($runId)->items()->sole()->status)->toBe(IgsnRegistrationItemStatus::REGISTERED);
    [$request] = Http::recorded(fn (Request $request): bool => $request->method() === 'POST')->sole();
    expect($request['data']['attributes']['doi'])->toBe($child->doi)
        ->and($request['data']['attributes']['relatedIdentifiers'])->toBe($relationships);
})->with([
    'DataCite Catalog DOI' => ['10.12121/external-igsn', 'DOI'],
    'legacy Handle' => ['10273/EXTERNAL001', 'IGSN'],
]);

test('previews and sends the same descriptions and subjects from an imported CSV', function (bool $legacy, string $type): void {
    $this->seed([ResourceTypeSeeder::class, TitleTypeSeeder::class, DateTypeSeeder::class]);
    $csv = <<<'CSV'
igsn|name|givenName|familyName|description|description|sample_purpose|material|classification|description_1|sample_type
10.60510/csv-descriptions|Core|Casey|Synthetic|"comment: first\; second;inclination: 10°"|"{""descriptions"":[{""description"":""Quartzite; compact"",""descriptionScheme"":""Rock Type""}]}"|Microbiology|Rock|Sedimentary; Igneous; Metamorphic|Lithology: hidden from DataCite|
CSV;
    $csv .= $type;
    $parser = app(IgsnCsvParserService::class);
    $rows = $legacy ? $parser->parseRows($csv, dataCiteMappingVersion: null) : $parser->parseRows($csv);
    $import = app(IgsnStorageService::class)->storeFromCsv([$rows->current()['data']], 'samples.csv', $this->curator->id);
    expect($import['created'])->toBe(1);
    $sample = Resource::where('doi', '10.60510/csv-descriptions')->sole();
    LandingPage::factory()->create(['resource_id' => $sample->id, 'is_published' => false]);
    fakeIgsnMemberApi();

    $descriptions = [
        ['description' => 'comment: first; second', 'descriptionType' => 'Other'],
        ['description' => 'inclination: 10°', 'descriptionType' => 'Other'],
        ['description' => 'Rock Type: Quartzite; compact', 'descriptionType' => 'Other'],
    ];
    if ($type === 'Core Sections') {
        $descriptions = array_map(fn (array $entry) => $entry + ['lang' => 'en'], $descriptions);
    }
    $descriptions[] = ['description' => 'Sample Purpose: Microbiology', 'descriptionType' => 'Other', 'lang' => 'en'];
    $subjects = [
        ['subject' => 'Rock', 'lang' => 'en'],
        ['subject' => 'Sedimentary', 'lang' => 'en'],
        ['subject' => 'Igneous', 'lang' => 'en'],
        ['subject' => 'Metamorphic', 'lang' => 'en'],
    ];
    $selection = ['ids' => [$sample->id]];
    config(['datacite.test_mode' => true]);
    $runId = $this->actingAs($this->curator)->postJson('/igsns/batch-register', $selection)->assertAccepted()->json('run.id');
    runQueuedIgsnRegistrationStep($runId);
    $item = IgsnRegistrationRun::findOrFail($runId)->items()->sole();
    expect($item->status)->toBe(IgsnRegistrationItemStatus::PREVIEW_READY);
    $preview = $this->getJson(route('igsns.batch-register.preview', [$runId, $item]))->assertOk()->json('payload.data.attributes');
    expect($preview['descriptions'])->toEqual($descriptions)
        ->and($preview['subjects'])->toEqual($subjects);
    Http::assertNotSent(fn (Request $request): bool => $request->method() === 'POST');

    config(['datacite.test_mode' => false]);
    $runId = $this->postJson('/igsns/batch-register', $selection)->assertAccepted()->json('run.id');
    $this->travel(2)->minutes();
    runQueuedIgsnRegistrationStep($runId);
    $this->travelBack();

    expect(IgsnRegistrationRun::findOrFail($runId)->items()->sole()->status)->toBe(IgsnRegistrationItemStatus::REGISTERED);
    [$request] = Http::recorded(fn (Request $request): bool => $request->method() === 'POST')->sole();
    expect($request['data']['attributes']['descriptions'])->toBe($descriptions)
        ->and($request['data']['attributes']['subjects'])->toBe($subjects);

    $this->postJson("/igsns/{$sample->id}/update-metadata")->assertOk()->assertJsonPath('updated', true);
    [$update] = Http::recorded(fn (Request $request): bool => $request->method() === 'PUT')->sole();
    expect($update['data']['attributes']['descriptions'])->toBe($descriptions)
        ->and($update['data']['attributes']['subjects'])->toBe($subjects);
})->with(['new import' => [false, ''], 'older import' => [true, ''], 'core sections' => [false, 'Core Sections']]);

test('requires a new registration preview when its CSV export metadata changes', function (array $change, bool $legacy): void {
    config(['datacite.test_mode' => true]);
    Http::fake();
    $type = ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object']);
    $sample = createQueuedIgsn(['resource_type_id' => $type->id], [
        'csv_filename' => 'sample.csv',
        'material' => 'Rock',
        'sample_purpose' => 'Microbiology',
        'datacite_csv_metadata' => $legacy ? null : ['subjects' => [['subject' => 'Rock', 'lang' => 'en']]],
    ]);
    $runId = $this->actingAs($this->curator)->postJson('/igsns/batch-register', ['ids' => [$sample->id]])
        ->assertAccepted()->json('run.id');
    runQueuedIgsnRegistrationStep($runId);
    $item = IgsnRegistrationRun::findOrFail($runId)->items()->sole();
    expect($item->status)->toBe(IgsnRegistrationItemStatus::PREVIEW_READY);

    if (isset($change['classification'])) {
        $sample->igsnClassifications()->create(['value' => $change['classification'], 'position' => 0]);
    } else {
        $sample->igsnMetadata()->sole()->update($change);
    }

    $this->postJson(route('igsns.batch-register.confirm-preview', $runId))->assertOk()->assertJsonPath('run.failed', 1);
    expect($item->fresh()->status)->toBe(IgsnRegistrationItemStatus::FAILED);
    Http::assertNothingSent();
})->with([
    'sample purpose' => [['sample_purpose' => 'Petrography'], false],
    'CSV subjects' => [['datacite_csv_metadata' => ['subjects' => [['subject' => 'Mineral', 'lang' => 'en']]]], false],
    'older sample purpose' => [['sample_purpose' => 'Petrography'], true],
    'older classification' => [['classification' => 'Igneous'], true],
]);

test('keeps the selection blocked when an external registry is unavailable', function (): void {
    $child = createQueuedIgsn();
    $unrelated = createQueuedIgsn();
    declareRegistrationParent($child, '10.12121/unverified');
    Http::fake(['https://api.datacite.org/dois?*' => Http::response([], 503)]);

    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', ['ids' => [$child->id, $unrelated->id]])
        ->assertUnprocessable()->assertJsonValidationErrors('parents');
    expect(IgsnRegistrationRun::query()->count())->toBe(0);
    Queue::assertNothingPushed();
});

test('requires approval for a historical parent with a reserved DOI', function (): void {
    $parent = createQueuedIgsn(['doi' => '10.60510/historical-parent'], ['upload_status' => IgsnMetadata::STATUS_UPLOADED, 'registration_needs_verification' => true]);
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    fakeIgsnMemberApi([$parent->doi => 'draft']);

    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', ['ids' => [$child->id]])
        ->assertOk()->assertJsonPath('plan.parents.0.id', $parent->id);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'GET' && str_contains($request->url(), 'historical-parent')
        && str_contains($request->url(), 'client-id=igsn.repo') && $request->hasHeader('Authorization'));
    Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');
});

test('submits the verified historical parent identity in the child publication', function (string $parentState, bool $reserveChild, bool $private): void {
    useIgsnRegistrationAdmissionClock();
    $parent = createQueuedIgsn(['doi' => '10.60510/historical-parent'], ['upload_status' => IgsnMetadata::STATUS_UPLOADED, 'registration_needs_verification' => true, 'is_private' => $private]);
    $parent->landingPage->publish();
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    fakeIgsnMemberApi([$parent->doi => $parentState] + ($reserveChild ? [$child->doi => 'draft'] : []));

    $selection = ['ids' => [$child->id]];
    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', $selection)->assertOk()->assertJsonCount(0, 'plan.parents');
    $runId = $this->postJson('/igsns/batch-register', $selection)->assertAccepted()->assertJsonPath('run.total', 1)->json('run.id');
    runQueuedIgsnRegistrationStep($runId);

    $run = IgsnRegistrationRun::query()->findOrFail($runId);
    expect($run->registered)->toBe(1)
        ->and($parent->igsnMetadata()->sole()->registration_needs_verification)->toBeTrue();
    $writes = Http::recorded(fn (Request $request): bool => in_array($request->method(), ['POST', 'PUT'], true));
    expect($writes)->toHaveCount(1);
    [$request] = $writes->sole();
    expect($request->method())->toBe($reserveChild ? 'PUT' : 'POST')
        ->and($request['data']['attributes']['doi'])->toBe($child->doi)
        ->and($request['data']['attributes']['relatedIdentifiers'] ?? [])->toBe([[
            'relatedIdentifier' => $parent->doi,
            'relatedIdentifierType' => 'DOI',
            'relationType' => 'IsPartOf',
            'resourceTypeGeneral' => 'PhysicalObject',
        ]]);
    expect(Http::recorded(fn (Request $request): bool => rawurldecode($request->url()) === "https://api.datacite.org/dois/{$parent->doi}"))->toHaveCount(1);
})->with([
    'registered' => ['registered', false, false],
    'findable with reserved child' => ['findable', true, false],
    'findable with is_private set' => ['findable', false, true],
]);

test('blocks a production child if a historical parent found in search cannot be verified individually', function (): void {
    $parent = createQueuedIgsn(['doi' => '10.60510/historical-parent'], ['upload_status' => IgsnMetadata::STATUS_UPLOADED, 'registration_needs_verification' => true]);
    $physicalObject = ResourceType::factory()->create(['name' => 'Physical Object', 'slug' => 'physical-object']);
    $child = createQueuedIgsn(['resource_type_id' => $physicalObject->id], ['parent_resource_id' => $parent->id]);
    Http::fake([
        'https://api.datacite.org/dois?*' => Http::response(['data' => [dataCiteRecord($parent->doi, 'registered', 'igsn.repo')['data']]]),
        '*' => Http::response([], 404),
    ]);

    $run = app(IgsnRegistrationRunService::class)->start([$child->id], $this->curator);
    runQueuedIgsnRegistrationStep($run->id);

    expect($run->fresh()->failed)->toBe(1)
        ->and($child->igsnMetadata()->sole()->upload_status)->toBe(IgsnMetadata::STATUS_ERROR)
        ->and($child->igsnMetadata()->sole()->upload_error_message)->toBe($run->items()->sole()->error_message);
    $this->actingAs($this->curator)->get('/igsns?search='.urlencode($child->doi))->assertInertia(fn ($page) => $page
        ->has('igsns', 1)->where('igsns.0.id', $child->id)
        ->where('igsns.0.upload_error_message', $run->items()->sole()->error_message));
    Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');
});

test('retries a parent failure in order and leaves unrelated registrations available', function (): void {
    $parent = createQueuedIgsn(['doi' => '10.60510/FAIL-PARENT']);
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $unrelated = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$child->id, $parent->id, $unrelated->id], $this->curator);

    $failParent = true;
    Http::fake(function (Request $request) use (&$failParent, $parent) {
        if ($request->method() === 'HEAD') {
            return Http::response('', 200);
        }
        if ($request->method() === 'GET') {
            return Http::response([], 404);
        }
        $attributes = $request['data']['attributes'];
        if ($attributes['doi'] === $parent->doi && $failParent) {
            return Http::response(['errors' => [['title' => 'Parent verification failed']]], 422);
        }

        return Http::response(dataCiteRecord($attributes['doi'], repository: 'igsn.repo', attributes: $attributes), 201);
    });
    foreach (range(1, 3) as $step) {
        runQueuedIgsnRegistrationStep($run->id);
    }
    expect($run->fresh()->failed)->toBe(2)
        ->and($run->fresh()->registered)->toBe(1)
        ->and($run->items()->where('resource_id', $child->id)->sole()->error_message)->toContain(strtolower((string) $parent->doi))
        ->and($child->igsnMetadata()->sole()->upload_status)->toBe(IgsnMetadata::STATUS_ERROR)
        ->and($child->igsnMetadata()->sole()->upload_error_message)->toBe($run->items()->where('resource_id', $child->id)->sole()->error_message)
        ->and($child->landingPage()->sole()->is_published)->toBeFalse();
    Http::assertNotSent(fn (Request $request): bool => $request->method() === 'POST' && $request['data']['attributes']['doi'] === $child->doi);

    $failParent = false;
    $this->actingAs($this->curator)->postJson(route('igsns.batch-register.retry-failed', $run))->assertOk();
    runQueuedIgsnRegistrationStep($run->id);
    runQueuedIgsnRegistrationStep($run->id);
    expect($run->fresh()->failed)->toBe(0)->and($run->fresh()->registered)->toBe(3);
    expect($child->igsnMetadata()->sole()->upload_status)->toBe(IgsnMetadata::STATUS_REGISTERED)
        ->and($child->igsnMetadata()->sole()->upload_error_message)->toBeNull();
    expect($run->items()->where('resource_id', $unrelated->id)->sole()->attempts)->toBe(1);
});

test('carries the approved parent through preview and queued publication of a retained v2 child', function (): void {
    $parent = createQueuedIgsn(['doi' => '10.60510/approved-parent']);
    $child = createQueuedIgsn(['doi' => '10.60510/retained-child'], ['parent_resource_id' => $parent->id]);
    declareRegistrationParent($child, 'APPROVED-PARENT');
    $type = IdentifierType::firstOrCreate(['slug' => 'URL'], ['name' => 'URL']);
    $relation = RelationType::firstOrCreate(['slug' => 'HasMetadata'], ['name' => 'Has Metadata']);
    $child->relatedIdentifiers()->create([
        'identifier' => 'https://example.org/catalog', 'identifier_type_id' => $type->id, 'relation_type_id' => $relation->id,
    ]);
    $extra = '<relatedIdentifiers><relatedIdentifier relatedIdentifierType="IGSN" relationType="IsPartOf">APPROVED-PARENT</relatedIdentifier><relatedIdentifier relatedIdentifierType="URL" relationType="HasMetadata" relatedMetadataScheme="Catalog">https://example.org/catalog</relatedIdentifier></relatedIdentifiers>'
        .'<relatedItems><relatedItem relatedItemType="Dataset" relationType="HasMetadata"><relatedItemIdentifier relatedItemIdentifierType="URL" schemeURI="https://example.org/scheme">https://example.org/item</relatedItemIdentifier><titles><title>Reference</title></titles></relatedItem></relatedItems>';
    $xml = str_replace(['10.9999/pegel', 'Dataset', '</resource>'], [$child->doi, 'PhysicalObject', $extra.'</resource>'],
        file_get_contents(__DIR__.'/../../Fixtures/DataCiteProfile/minimal.xml'));
    app(DataCiteProfileResourceService::class)->remember($child, $xml);
    $fingerprint = ResourceDoiPublicationService::approvalFingerprint($child->fresh(), plannedIgsn: true);
    $preview = app(IgsnRegistrationPreviewService::class)->payload($child->fresh(), $parent->doi)['data']['attributes'];
    $expected = [
        ['relatedIdentifier' => $parent->doi, 'relatedIdentifierType' => 'DOI', 'relationType' => 'IsPartOf', 'resourceTypeGeneral' => 'PhysicalObject'],
        ['relatedIdentifier' => 'https://example.org/catalog', 'relatedIdentifierType' => 'URL', 'relationType' => 'HasMetadata', 'relatedMetadataScheme' => 'Catalog'],
    ];
    expect($preview['relatedIdentifiers'])->toEqual($expected)
        ->and($preview['relatedItems'][0]['relatedItemIdentifier'])->toHaveKey('schemeUri', 'https://example.org/scheme')
        ->not->toHaveKey('schemeURI');
    $parentFingerprint = ResourceDoiPublicationService::approvalFingerprint($parent->fresh(), plannedIgsn: true);
    $run = app(IgsnRegistrationRunService::class)->start([$child->id, $parent->id], $this->curator);
    $parent->igsnMetadata->update(['is_private' => true]);
    $afterChange = app(IgsnRegistrationPreviewService::class)->payload($child->fresh(), $parent->doi);
    expect($afterChange['data']['attributes']['relatedIdentifiers'])->toEqual($expected)
        ->and(ResourceDoiPublicationService::approvalFingerprint($parent->fresh(), plannedIgsn: true))->toBe($parentFingerprint);
    fakeIgsnMemberApi();
    runQueuedIgsnRegistrationStep($run->id);
    expect($parent->fresh()->igsnMetadata->isRegistered())->toBeTrue()
        ->and(ResourceDoiPublicationService::approvalFingerprint($child->fresh(), plannedIgsn: true))->toBe($fingerprint);
    runQueuedIgsnRegistrationStep($run->id);
    expect($run->fresh()->registered)->toBe(2);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'POST'
        && $request['data']['attributes']['doi'] === $child->doi
        && $request['data']['attributes']['relatedIdentifiers'] == $expected);
});

test('resolves declared parents regardless of is_private in both bulk and single exports', function (): void {
    $visible = createQueuedIgsn(['doi' => '10.60510/PUBLIC-PARENT'], ['upload_status' => IgsnMetadata::STATUS_REGISTERED]);
    $flagged = createQueuedIgsn(['doi' => '10.60510/FLAGGED-PARENT'], ['is_private' => true, 'upload_status' => IgsnMetadata::STATUS_REGISTERED]);
    $children = [];
    foreach ([$visible, $flagged, $visible] as $parent) {
        $child = createQueuedIgsn();
        declareRegistrationParent($child, strtolower(substr($parent->doi, strlen('10.60510/'))));
        $children[] = $child;
    }
    $ids = array_map(fn (Resource $child): int => $child->id, $children);
    DB::enableQueryLog();
    try {
        $batch = iterator_to_array(app(DataCiteProfileResourceService::class)->exportBatch($ids, 'json'));
        $queries = collect(DB::getQueryLog())->pluck('query');
    } finally {
        DB::disableQueryLog();
    }
    expect($queries->filter(fn (string $sql): bool => str_contains(strtolower($sql), 'lower(doi)')))->toHaveCount(1);
    foreach ($batch as $i => [$resource, $json]) {
        $record = json_decode($json, true, flags: JSON_THROW_ON_ERROR);
        $ordinary = (new DataCiteJsonExporter)->export($children[$i]->fresh())['data']['attributes'];
        expect($resource->id)->toBe($children[$i]->id)
            ->and($record['relatedIdentifiers'] ?? [])->toEqual($ordinary['relatedIdentifiers'] ?? [])
            ->and($record['relatedIdentifiers'][0]['relatedIdentifier'])->toBe($i === 1 ? $flagged->doi : $visible->doi);
    }
});

test('stops a child when its approved parent changes after starting the run', function (): void {
    $parent = createQueuedIgsn();
    $newParent = createQueuedIgsn();
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $run = app(IgsnRegistrationRunService::class)->start([$parent->id, $child->id], $this->curator);
    $child->igsnMetadata()->update(['parent_resource_id' => $newParent->id]);
    fakeIgsnMemberApi();

    runQueuedIgsnRegistrationStep($run->id);
    runQueuedIgsnRegistrationStep($run->id);
    expect($run->fresh()->registered)->toBe(1)
        ->and($run->items()->where('resource_id', $child->id)->sole()->status)->toBe(IgsnRegistrationItemStatus::FAILED)
        ->and($child->landingPage()->sole()->is_published)->toBeFalse();
    expect(Http::recorded(fn (Request $request) => $request->method() === 'POST'))->toHaveCount(1);
});

test('holds the child until an uncertain parent registration is reconciled without a second create', function (bool $omitYear): void {
    $this->travelTo(Carbon::parse('2031-06-15 12:00:00'));
    $parent = createQueuedIgsn(['doi' => '10.60510/UNCERTAIN-PARENT', 'publication_year' => null], ['registration_needs_verification' => $omitYear]);
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);

    $parentRecord = null;
    Http::fake(function (Request $request) use (&$parentRecord, $parent, $omitYear) {
        if ($request->method() === 'HEAD') {
            return Http::response('', 200);
        }
        if ($request->method() === 'GET') {
            if (str_contains($request->url(), '/dois?')) {
                return Http::response(['data' => $parentRecord === null ? [] : [$parentRecord['data']]]);
            }

            return $parentRecord !== null && str_ends_with(strtolower(rawurldecode($request->url())), strtolower($parent->doi))
                ? Http::response($parentRecord)
                : Http::response([], 404);
        }
        $attributes = $request['data']['attributes'];
        $record = dataCiteRecord($attributes['doi'], repository: 'igsn.repo', attributes: $attributes);
        if ($attributes['doi'] === $parent->doi && $parentRecord === null) {
            $parentRecord = $record;
            if ($omitYear) {
                unset($parentRecord['data']['attributes']['publicationYear']);

                return Http::response($parentRecord, 201);
            }

            return Http::response([], 502);
        }

        return Http::response($record, 201);
    });

    $run = app(IgsnRegistrationRunService::class)->start([$parent->id, $child->id], $this->curator);
    runQueuedIgsnRegistrationStep($run->id);
    runQueuedIgsnRegistrationStep($run->id);
    expect($run->fresh()->failed)->toBe(2)
        ->and($parent->fresh()->publication_year)->toBeNull()
        ->and($run->items()->where('resource_id', $parent->id)->sole()->error_message)->toContain('needs reconciliation');
    Http::assertNotSent(fn (Request $request): bool => $request->method() === 'POST' && $request['data']['attributes']['doi'] === $child->doi);

    $this->travel(3)->minutes();
    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', ['ids' => [$child->id]])->assertOk()
        ->assertJsonPath('plan.parents.0.id', $parent->id);
    expect(fn () => app(IgsnRegistrationDependenciesService::class)->assertReady($child, simulation: false))
        ->toThrow(DataCiteVerificationException::class, 'must be successfully registered first');

    $parentRecord['data']['attributes']['publicationYear'] = 2031;
    $this->postJson(route('igsns.batch-register.retry-failed', $run))->assertOk();
    runQueuedIgsnRegistrationStep($run->id);
    runQueuedIgsnRegistrationStep($run->id);
    expect($run->fresh()->registered)->toBe(2)->and($parent->fresh()->publication_year)->toBe(now()->year)
        ->and(Http::recorded(fn (Request $request): bool => $request->method() === 'POST'))->toHaveCount(2);
})->with(['gateway error' => false, 'accepted without a publication year' => true]);

test('pauses an older run before it can first publish a child with an unregistered parent', function (): void {
    $parent = createQueuedIgsn();
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $run = app(IgsnRegistrationRunService::class)->start([$parent->id, $child->id], $this->curator);
    $run->update(['parent_dependencies' => null, 'total' => 1]);
    $run->items()->where('resource_id', $parent->id)->delete();
    $run->items()->sole()->update(['approval_fingerprint' => ResourceDoiPublicationService::approvalFingerprint($child)]);
    Http::fake();

    runQueuedIgsnRegistrationStep($run->id);

    expect($run->fresh()->status)->toBe(IgsnRegistrationRunStatus::PAUSED)
        ->and($run->fresh()->pause_reason)->toContain('must be successfully registered first');
    Http::assertNothingSent();
});

test('checks a legacy IGSN approval when generating, opening and confirming a simulation', function (bool $edited): void {
    config(['datacite.test_mode' => true]);
    Http::fake();
    $physicalObject = ResourceType::factory()->create(['name' => 'Physical Object', 'slug' => 'physical-object']);
    $sample = createQueuedIgsn(['resource_type_id' => $physicalObject->id], ['is_private' => true]);
    $run = app(IgsnRegistrationRunService::class)->start([$sample->id], $this->curator);
    $item = $run->items()->sole();
    $legacy = legacyPlannedIgsnFingerprint($sample, simulation: true);
    expect($legacy)->not->toBe($item->approval_fingerprint);
    $item->update(['approval_fingerprint' => $legacy]);
    $sample->igsnMetadata->update(['is_private' => false]);
    runQueuedIgsnRegistrationStep($run->id);
    expect($item->refresh()->status)->toBe(IgsnRegistrationItemStatus::PREVIEW_READY);

    $xml = route('igsns.batch-register.preview-core', [$run, $item]);
    $this->actingAs($this->curator)->get($xml)->assertOk();
    if ($edited) {
        $sample->igsnMetadata->update(['coordinate_system' => 'Changed after preview']);
        $this->getJson($xml)->assertConflict();
    }
    $this->postJson(route('igsns.batch-register.confirm-preview', $run))->assertOk()->assertJsonPath('run.failed', (int) $edited);
    expect($item->refresh()->preview_confirmed_at !== null)->toBe(! $edited)
        ->and($sample->fresh()->igsnMetadata->simulated_registered_at !== null)->toBe(! $edited);
    Http::assertNothingSent();
})->with(['flag changed' => false, 'preview metadata also changed' => true]);

test('rejects a legacy IGSN approval for a different workflow', function (bool $simulation, bool $planned, bool $previewHash): void {
    config(['datacite.test_mode' => $simulation]);
    Http::fake();
    $sample = createQueuedIgsn(metadataOverrides: ['is_private' => true]);
    $run = app(IgsnRegistrationRunService::class)->start([$sample->id], $this->curator);
    if (! $planned) {
        $run->update(['parent_dependencies' => null]);
    }
    $item = $run->items()->sole();
    $item->update(['approval_fingerprint' => legacyPlannedIgsnFingerprint($sample, simulation: $previewHash)]);
    runQueuedIgsnRegistrationStep($run->id);

    expect($item->refresh()->status)->toBe(IgsnRegistrationItemStatus::FAILED)
        ->and($item->error_message)->toContain($simulation ? 'Start a new preview' : 'approved metadata');
    Http::assertNothingSent();
})->with([
    'production approval used for a preview' => [true, true, false],
    'preview used for publication' => [false, true, true],
    'planned approval used for an older production run' => [false, false, false],
    'planned preview used for an older simulation' => [true, false, true],
]);

test('confirms child simulations only after the parent preview is confirmed', function (bool $staleParent): void {
    config(['datacite.test_mode' => true]);
    Http::fake();
    $parent = createQueuedIgsn();
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $run = app(IgsnRegistrationRunService::class)->start([$child->id, $parent->id], $this->curator);
    runQueuedIgsnRegistrationStep($run->id);
    runQueuedIgsnRegistrationStep($run->id);
    expect($run->items()->orderBy('id')->pluck('status')->all())->toBe([
        IgsnRegistrationItemStatus::PREVIEW_READY, IgsnRegistrationItemStatus::PREVIEW_READY,
    ]);

    if ($staleParent) {
        $parent->titles()->update(['value' => 'Changed after preview']);
    }
    $this->actingAs($this->curator)->postJson(route('igsns.batch-register.confirm-preview', $run))
        ->assertOk()->assertJsonPath('run.failed', $staleParent ? 2 : 0);
    expect($parent->fresh()->igsnMetadata->simulated_registered_at === null)->toBe($staleParent)
        ->and($child->fresh()->igsnMetadata->simulated_registered_at === null)->toBe($staleParent)
        ->and($child->igsnMetadata()->sole()->upload_status)->toBe(IgsnMetadata::STATUS_UPLOADED)
        ->and($child->igsnMetadata()->sole()->upload_error_message)->toBeNull();

    config(['datacite.test_mode' => false]);
    $this->postJson('/igsns/registration-plan', ['ids' => [$child->id]])->assertOk()->assertJsonCount(1, 'plan.parents');
    Http::assertNothingSent();
})->with(['current' => [false], 'stale' => [true]]);

test('previews the approved draft parent relationship without publishing family landing pages', function (bool $private): void {
    config(['datacite.test_mode' => true]);
    Http::fake();
    $ancestor = createQueuedIgsn(['doi' => 'PREVIEW-ANCESTOR']);
    $parent = createQueuedIgsn(['doi' => 'PREVIEW-PARENT'], ['parent_resource_id' => $ancestor->id, 'is_private' => $private]);
    $physicalObject = ResourceType::factory()->create(['name' => 'Physical Object', 'slug' => 'physical-object']);
    $child = createQueuedIgsn(['resource_type_id' => $physicalObject->id]);
    declareRegistrationParent($child, 'PREVIEW-PARENT');
    // Include a second declaration in the DOI format to check export deduplication.
    $type = IdentifierType::query()->firstOrCreate(['slug' => 'DOI'], ['name' => 'DOI']);
    $child->relatedIdentifiers()->create([
        'identifier' => '10.60510/preview-parent', 'identifier_type_id' => $type->id,
        'relation_type_id' => RelationType::query()->where('slug', 'IsPartOf')->sole()->id,
    ]);
    $run = app(IgsnRegistrationRunService::class)->start([$child->id, $ancestor->id, $parent->id], $this->curator);

    foreach (range(1, 3) as $step) {
        runQueuedIgsnRegistrationStep($run->id);
    }

    $preview = route('igsns.batch-register.preview', [$run, $run->items()->where('resource_id', $child->id)->sole()]);
    $response = $this->actingAs($this->curator)->getJson($preview)->assertOk()->assertJsonPath('parent_needs_review', false);
    $xml = $this->get($preview.'/core.xml')->assertOk();
    $coreParent = '<igsn:parentIdentifier igsn:identifierType="IGSN" igsn:relationType="IsPartOf">PREVIEW-PARENT</igsn:parentIdentifier>';
    // MySQL may reorder object keys when it stores the preview as JSON.
    expect($response->json('payload.data.attributes.relatedIdentifiers'))->toEqual([[
        'relatedIdentifier' => '10.60510/preview-parent', 'relatedIdentifierType' => 'DOI',
        'relationType' => 'IsPartOf', 'resourceTypeGeneral' => 'PhysicalObject',
    ]]);
    $xml->assertSee($coreParent, escape: false);
    expect(collect([$ancestor, $parent, $child])->map(fn (Resource $sample): bool => $sample->landingPage()->sole()->is_published)->all())
        ->toBe([false, false, false]);
    expect($parent->fresh()->doi)->toBe('PREVIEW-PARENT')
        ->and((new DataCiteJsonExporter)->export($child->refresh())['data']['attributes'])->not->toHaveKey('relatedIdentifiers');
    Http::assertNothingSent();
})->with(['is_private off' => [false], 'is_private on' => [true]]);

test('requires permission to read and approve a registration plan', function (): void {
    $parent = createQueuedIgsn();
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $this->postJson('/igsns/registration-plan', ['ids' => [$child->id]])->assertUnauthorized();
    Gate::define('register-doi', fn (User $user): bool => false);
    $this->actingAs($this->curator)
        ->postJson('/igsns/registration-plan', ['ids' => [$child->id]])->assertForbidden();
    Queue::assertNothingPushed();
});

test('blocks a second run from claiming a parent that is already queued', function (): void {
    $parent = createQueuedIgsn();
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $otherChild = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $this->actingAs($this->curator);
    $approval = $this->postJson('/igsns/registration-plan', ['ids' => [$otherChild->id]])->assertOk()->json('plan.approval');
    app(IgsnRegistrationRunService::class)->start([$parent->id, $child->id], $this->curator);

    $error = $this->postJson('/igsns/batch-register', ['ids' => [$otherChild->id], 'parent_approval' => $approval])
        ->assertUnprocessable()->json('errors.parents.0');
    expect($error)->toContain(strtolower((string) $parent->doi), 'already part of an active registration run');
    expect(IgsnRegistrationRun::query()->count())->toBe(1);
    Queue::assertPushed(ProcessIgsnRegistrationRunJob::class, 1);
});

test('requires a current external registration before a queued child is published', function (): void {
    $child = createQueuedIgsn();
    $identifier = '10.12121/external-igsn';
    declareRegistrationParent($child, $identifier);
    Http::fake(['https://api.datacite.org/dois?*' => Http::sequence()->push(['data' => [
        dataCiteRecord($identifier, attributes: ['types' => ['resourceTypeGeneral' => 'PhysicalObject']])['data'],
    ]])->push([], 503)]);

    $run = app(IgsnRegistrationRunService::class)->start([$child->id], $this->curator);
    $this->travel(2)->minutes();
    runQueuedIgsnRegistrationStep($run->id);
    $this->travelBack();

    expect($run->items()->sole()->error_message)->toContain($identifier)
        ->and($run->fresh()->registered)->toBe(0)
        ->and($child->landingPage()->sole()->is_published)->toBeFalse();
    Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');
});

test('guards first publication through both production publication entry points', function (): void {
    $parent = createQueuedIgsn();
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    fakeIgsnMemberApi();
    $service = app(DataCiteRegistrationFactoryService::class)->forMode(false);

    expect(fn () => $service->registerDoi($child, '10.60510'))->toThrow(DataCiteVerificationException::class, 'Use the IGSN list');
    expect(fn () => $service->registerIgsn($child))->toThrow(DataCiteVerificationException::class, 'must be successfully registered first');
    expect($child->landingPage()->sole()->is_published)->toBeFalse();
    Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');
});

test('batch registration creates a persistent run and queues it', function (): void {
    $first = createQueuedIgsn(['doi' => '10.60510/QUEUE-FIRST']);
    $second = createQueuedIgsn(
        ['doi' => '10.60510/QUEUE-SECOND'],
        ['upload_status' => IgsnMetadata::STATUS_REGISTERED],
    );

    $response = $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => [$first->id, $second->id]])
        ->assertAccepted()
        ->assertJsonPath('run.status', IgsnRegistrationRunStatus::QUEUED->value)
        ->assertJsonPath('run.total', 2)
        ->assertJsonPath('run.test_mode', false);

    $runId = $response->json('run.id');
    expect($runId)->toBeString();
    $this->assertDatabaseHas('igsn_registration_runs', [
        'id' => $runId,
        'initiated_by_user_id' => $this->curator->id,
        'total' => 2,
    ]);
    $this->assertDatabaseHas('igsn_registration_items', [
        'run_id' => $runId,
        'resource_id' => $first->id,
        'operation' => 'register',
    ]);
    $this->assertDatabaseHas('igsn_registration_items', [
        'run_id' => $runId,
        'resource_id' => $second->id,
        'status' => IgsnRegistrationItemStatus::ALREADY_REGISTERED->value,
        'attempts' => 0,
    ]);
    Queue::assertPushedOn('datacite', ProcessIgsnRegistrationRunJob::class);
    Http::assertNothingSent();
});

test('activity retains the original actor without an auth session and does not duplicate completed items', function (): void {
    $this->curator->update(['name' => 'Original Initiator']);
    $resource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    $this->curator->update(['name' => 'Renamed Initiator']);
    Auth::logout();
    Log::spy();
    fakeIgsnMemberApi();
    runQueuedIgsnRegistrationStep($run->id);
    runQueuedIgsnRegistrationStep($run->id);
    Log::shouldHaveReceived('info')->withArgs(fn (string $message, array $context): bool => ($context['activity']['action'] ?? null) === 'igsnregistration.completed'
        && $context['activity']['actor']['name'] === 'Original Initiator'
        && $context['activity']['operation_id'] === $run->id && $context['activity']['test_mode'] === false)->once();
    Log::shouldHaveReceived('info')->withArgs(fn (string $message, array $context): bool => ($context['activity']['action'] ?? null) === 'batch.completed')->once();
    expect(Http::recorded(fn (Request $request) => $request->method() === 'POST'))->toHaveCount(1);
});

test('batch registration accepts and persists exactly 1000 ordered items', function (): void {
    $resources = createQueuedIgsnsInBulk(1000);
    $ids = $resources->pluck('id')->all();

    $response = $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => $ids])
        ->assertAccepted()
        ->assertJsonPath('run.total', 1000)
        ->assertJsonPath('run.status', IgsnRegistrationRunStatus::QUEUED->value);

    $run = IgsnRegistrationRun::query()->findOrFail($response->json('run.id'));
    expect($run->items()->count())->toBe(1000)
        ->and($run->items()->orderBy('id')->firstOrFail()->resource_id)->toBe($ids[0])
        ->and($run->items()->orderByDesc('id')->firstOrFail()->resource_id)->toBe($ids[999]);
    Queue::assertPushedOn('datacite', ProcessIgsnRegistrationRunJob::class);
    Http::assertNothingSent();
});

test('a submitted batch locks selected historical registrations before reconciling its cached member lookup', function (bool $mixed): void {
    $doi = '10.60510/sample123';
    $new = $mixed ? createQueuedIgsn() : null;
    $legacy = createQueuedIgsn(['doi' => 'SAMPLE123', 'publication_year' => 1984], ['csv_filename' => 'legacy.csv', 'registration_needs_verification' => true]);
    $legacy->landingPage->publish();
    $ids = $new === null ? [$legacy->id] : [$legacy->id, $new->id];
    $record = dataCiteRecord($doi, 'registered', 'igsn.repo', ['publicationYear' => 2017]);
    Http::fake(fn (Request $request) => Http::response(str_contains($request->url(), '?') ? ['data' => [$record['data']]] : $record));

    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', ['ids' => $ids])
        ->assertOk()->assertJsonPath('plan.already_registered', 1)->assertJsonPath('plan.total', (int) $mixed)->assertJsonPath('plan.requires_submission', true);
    expect($legacy->fresh()->hasConfirmedIgsnRegistration())->toBeFalse()->and($legacy->fresh()->publication_year)->toBe(1984);
    $lock = app(IgsnRegistrationExclusionService::class)->resourceLock($legacy->id);
    expect($lock->get())->toBeTrue();
    try {
        $this->postJson('/igsns/batch-register', ['ids' => $ids])->assertUnprocessable()->assertJsonValidationErrors('ids');
        $legacy->refresh();
        expect($legacy->igsnMetadata->registration_needs_verification)->toBeTrue()
            ->and($legacy->igsnMetadata->publication_check)->toBeNull()->and($legacy->publication_year)->toBe(1984)
            ->and(IgsnRegistrationRun::count())->toBe(0);
        Queue::assertNotPushed(ProcessIgsnRegistrationRunJob::class);
    } finally {
        $lock->release();
    }

    $this->postJson('/igsns/batch-register', ['ids' => $ids])->assertAccepted()
        ->assertJsonPath('run.already_registered', 1)->assertJsonPath('run.status', $mixed ? 'queued' : 'completed');
    Http::assertSentCount(1);
    $legacy->refresh();
    expect($legacy->hasConfirmedIgsnRegistration())->toBeTrue()->and($legacy->igsnMetadata->registration_needs_verification)->toBeFalse()
        ->and($legacy->igsnMetadata->registrationOperation())->toBe('update')->and($legacy->assignedIgsnDoi())->toBe($doi)
        ->and($legacy->publication_year)->toBe(2017);
    $this->postJson('/igsns/registration-plan', ['ids' => [$legacy->id]])->assertOk()->assertJsonPath('plan.requires_submission', false);
    $this->postJson("/igsns/{$legacy->id}/register")->assertConflict()->assertJsonPath('error', 'igsn_already_registered');
    $this->postJson("/igsns/{$legacy->id}/update-metadata")->assertOk()->assertJsonPath('updated', true);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'PUT' && $request['data']['attributes']['publicationYear'] === '2017');
})->with(['all selected samples already registered' => false, 'mixed selection' => true]);

test('a historical skip cannot apply evidence after the selected sample changes identity', function (): void {
    $sample = createQueuedIgsn(['doi' => 'SAMPLE123', 'publication_year' => 1984], ['csv_filename' => 'legacy.csv', 'registration_needs_verification' => true]);
    Http::fake(function () use ($sample) {
        $sample->update(['doi' => 'REPLACEMENT']);

        return Http::response(['data' => [dataCiteRecord('10.60510/sample123', 'findable', 'igsn.repo', ['publicationYear' => 2017])['data']]]);
    });

    $this->actingAs($this->curator)->postJson('/igsns/batch-register', ['ids' => [$sample->id]])
        ->assertUnprocessable()->assertJsonValidationErrors('ids');
    expect($sample->fresh()->assignedIgsnDoi())->toBeNull()->and($sample->fresh()->publication_year)->toBe(1984)
        ->and($sample->fresh()->igsnMetadata->publication_check)->toBeNull()->and(IgsnRegistrationRun::count())->toBe(0);
    Queue::assertNothingPushed();
});

test('plans 1000 historical samples within the admission budget and reuses lookups at start', function (): void {
    $clock = useIgsnRegistrationAdmissionClock();
    $parent = createQueuedIgsn();
    $resources = createQueuedIgsnsInBulk(1000);
    $ids = $resources->modelKeys();
    IgsnMetadata::whereIn('resource_id', $ids)->update([
        'upload_status' => IgsnMetadata::STATUS_UPLOADED, 'registration_needs_verification' => true, 'parent_resource_id' => $parent->id,
    ]);
    fakeIgsnMemberApi(array_fill_keys($resources->pluck('doi')->all(), 'registered'));

    $selection = ['ids' => $ids];
    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', $selection)
        ->assertOk()->assertJsonPath('plan.total', 0)->assertJsonPath('plan.already_registered', 1000)->assertJsonCount(0, 'plan.parents');
    expect($clock->waitedMilliseconds)->toBeLessThan(90_000);
    Http::assertSentCount(40);
    $this->postJson('/igsns/batch-register', $selection)->assertAccepted()->assertJsonPath('run.total', 1000);
    expect(IgsnMetadata::whereIn('resource_id', $ids)->where('registration_needs_verification', true)->count())->toBe(0);
    Http::assertSentCount(40);
    Http::assertNotSent(fn (Request $request): bool => ! str_starts_with($request->url(), 'https://api.datacite.org/dois?client-id=igsn.repo')
        || ! $request->hasHeader('Authorization'));
    Queue::assertNotPushed(ProcessIgsnRegistrationRunJob::class);
});

test('rejects a historical lookup response naming a different repository across planning requests', function (): void {
    $parent = createQueuedIgsn(['doi' => '10.60510/historical-parent'], ['upload_status' => IgsnMetadata::STATUS_UPLOADED, 'registration_needs_verification' => true]);
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    fakeIgsnMemberApi([$parent->doi => 'registered']);
    $selection = ['ids' => [$child->id]];

    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', $selection)->assertOk()->assertJsonCount(0, 'plan.parents');
    config(['datacite.production.igsn_client_id' => 'other.repo']);
    $this->postJson('/igsns/batch-register', $selection)->assertUnprocessable()->assertJsonValidationErrors('parents');
    Http::assertSent(fn (Request $request): bool => str_contains($request->url(), 'client-id=other.repo'));
    Queue::assertNothingPushed();
});

test('batch registration validates boundary, duplicates, resources, and landing pages', function (): void {
    $resource = createQueuedIgsn();
    $withoutLandingPage = createQueuedIgsn(withLandingPage: false);
    $regularResource = Resource::factory()->create();

    $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => range(1, 1001)])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('ids');

    $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => [$resource->id, $resource->id]])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('ids.0');

    $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => [999999]])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('ids.0');

    $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => [$regularResource->id]])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('ids.0');

    $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => [$withoutLandingPage->id]])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('ids.0');

    expect(IgsnRegistrationRun::query()->count())->toBe(0);
    Queue::assertNothingPushed();
});

test('batch registration requires a persistent queue connection', function (): void {
    config(['queue.default' => 'sync']);
    $resource = createQueuedIgsn();

    $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => [$resource->id]])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('queue');

    expect(IgsnRegistrationRun::query()->count())->toBe(0);
});

test('beginner run snapshots test mode when production mode is configured', function (): void {
    config(['datacite.test_mode' => false]);
    $beginner = User::factory()->beginner()->create();
    $resource = createQueuedIgsn();

    $this->actingAs($beginner)
        ->postJson('/igsns/batch-register', ['ids' => [$resource->id]])
        ->assertAccepted()
        ->assertJsonPath('run.test_mode', true)
        ->assertJsonPath('run.is_simulation', true);

    $run = IgsnRegistrationRun::query()->firstOrFail();
    expect($run->test_mode)->toBeTrue()
        ->and($run->datacite_endpoint)->toBe('');
});

test('active runs cannot overlap on the same IGSN', function (): void {
    $resource = createQueuedIgsn();

    $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => [$resource->id]])
        ->assertAccepted();

    $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => [$resource->id]])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('ids');

    expect(IgsnRegistrationRun::query()->count())->toBe(1);
});

test('batch registration does not queue a resource while its single-registration lock is held', function (): void {
    $resource = createQueuedIgsn();
    $lock = app(IgsnRegistrationExclusionService::class)->resourceLock($resource->id);
    expect($lock->get())->toBeTrue();

    try {
        $this->actingAs($this->curator)
            ->postJson('/igsns/batch-register', ['ids' => [$resource->id]])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('ids');
    } finally {
        $lock->release();
    }

    expect(IgsnRegistrationRun::query()->count())->toBe(0);
    Queue::assertNothingPushed();
});

test('IGSN list exposes the current users persistent registration run', function (): void {
    $resource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);

    $this->actingAs($this->curator)
        ->get('/igsns')
        ->assertOk()
        ->assertInertia(fn ($page) => $page
            ->component('igsns/index')
            ->where('igsnRegistrationRun.id', $run->id)
            ->where('igsnRegistrationRun.status', IgsnRegistrationRunStatus::QUEUED->value));
});

test('run endpoints enforce ownership while admins can inspect and control runs', function (): void {
    $resource = createQueuedIgsn();
    $response = $this->actingAs($this->curator)
        ->postJson('/igsns/batch-register', ['ids' => [$resource->id]])
        ->assertAccepted();
    $run = IgsnRegistrationRun::query()->findOrFail($response->json('run.id'));
    $otherCurator = User::factory()->curator()->create();
    $admin = User::factory()->admin()->create();

    $this->actingAs($otherCurator)
        ->getJson(route('igsns.batch-register.show', $run))
        ->assertForbidden();

    $this->actingAs($this->curator)
        ->getJson(route('igsns.batch-register.show', $run))
        ->assertOk()
        ->assertJsonPath('run.id', $run->id);

    $this->actingAs($admin)
        ->postJson(route('igsns.batch-register.cancel', $run))
        ->assertOk()
        ->assertJsonPath('run.status', IgsnRegistrationRunStatus::CANCEL_REQUESTED->value);
});

test('issues endpoint is paginated and filters failed and cancelled items', function (): void {
    $run = IgsnRegistrationRun::factory()->for($this->curator, 'initiatedBy')->create([
        'status' => IgsnRegistrationRunStatus::COMPLETED,
        'total' => 3,
        'processed' => 3,
        'failed' => 1,
        'cancelled' => 1,
    ]);
    IgsnRegistrationItem::factory()->for($run, 'run')->create(['status' => IgsnRegistrationItemStatus::REGISTERED]);
    IgsnRegistrationItem::factory()->for($run, 'run')->create(['status' => IgsnRegistrationItemStatus::FAILED]);
    IgsnRegistrationItem::factory()->for($run, 'run')->create(['status' => IgsnRegistrationItemStatus::CANCELLED]);

    $this->actingAs($this->curator)
        ->getJson(route('igsns.batch-register.items', [$run, 'issues' => 1]))
        ->assertOk()
        ->assertJsonPath('pagination.total', 2)
        ->assertJsonCount(2, 'items');
});

test('job registers one item per invocation and completes the run', function (): void {
    $first = createQueuedIgsn(['doi' => '10.60510/JOB-FIRST', 'publication_year' => 2020]);
    $second = createQueuedIgsn(['doi' => '10.60510/JOB-SECOND', 'publication_year' => 2019]);
    $run = app(IgsnRegistrationRunService::class)->start([$first->id, $second->id], $this->curator);

    fakeIgsnMemberApi();

    runQueuedIgsnRegistrationStep($run->id);
    $run->refresh();
    expect($run->status)->toBe(IgsnRegistrationRunStatus::RUNNING)
        ->and($run->processed)->toBe(1)
        ->and($run->registered)->toBe(1);
    expect($first->fresh()->publication_year)->toBe((int) date('Y'))
        ->and($second->fresh()->publication_year)->toBe(2019);

    runQueuedIgsnRegistrationStep($run->id);
    $run->refresh();
    expect($run->status)->toBe(IgsnRegistrationRunStatus::COMPLETED)
        ->and($run->processed)->toBe(2)
        ->and($run->registered)->toBe(2)
        ->and($run->failed)->toBe(0);
    expect($second->fresh()->publication_year)->toBe((int) date('Y'));
    expect(Http::recorded(fn (Request $request) => $request->method() === 'POST'))->toHaveCount(2);
});

test('job locks out concurrent resource registration and defers an untouched item', function (): void {
    $resource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    Queue::fake();
    Http::fake();
    $lock = app(IgsnRegistrationExclusionService::class)->resourceLock($resource->id);
    expect($lock->get())->toBeTrue();

    try {
        runQueuedIgsnRegistrationStep($run->id);
    } finally {
        $lock->release();
    }

    $item = $run->items()->firstOrFail()->refresh();
    expect($run->fresh()->processed)->toBe(0)
        ->and($item->status)->toBe(IgsnRegistrationItemStatus::PENDING)
        ->and($item->attempts)->toBe(0)
        ->and(IgsnRegistrationExclusionService::LOCK_TTL_SECONDS)->toBeGreaterThan((new ProcessIgsnRegistrationRunJob($run->id))->timeout);
    Queue::assertPushedOn('datacite', ProcessIgsnRegistrationRunJob::class);
    Http::assertNothingSent();
});

test('a mixed selection registers only new samples and retains the skip count on reload', function (): void {
    $parent = createQueuedIgsn(metadataOverrides: ['upload_status' => IgsnMetadata::STATUS_REGISTERED], withLandingPage: false);
    $child = createQueuedIgsn(metadataOverrides: ['parent_resource_id' => $parent->id]);
    $other = createQueuedIgsn();
    $selection = ['ids' => [$child->id, $parent->id, $other->id]];
    $this->actingAs($this->curator)->postJson('/igsns/registration-plan', $selection)->assertOk()
        ->assertJsonPath('plan.total', 2)->assertJsonPath('plan.already_registered', 1)->assertJsonCount(0, 'plan.parents');
    $id = $this->postJson('/igsns/batch-register', $selection)->assertAccepted()->json('run.id');
    $this->postJson("/igsns/{$parent->id}/register")->assertConflict()->assertJsonPath('error', 'igsn_already_registered');
    fakeIgsnMemberApi();
    runQueuedIgsnRegistrationStep($id);
    runQueuedIgsnRegistrationStep($id);
    $this->getJson("/igsns/batch-register/{$id}")->assertOk()
        ->assertJsonPath('run.processed', 3)->assertJsonPath('run.registered', 2)
        ->assertJsonPath('run.already_registered', 1)->assertJsonPath('run.failed', 0);
    expect(Http::recorded(fn (Request $r): bool => $r->method() === 'POST'))->toHaveCount(2);
    Http::assertNotSent(fn (Request $r): bool => $r->method() === 'PUT' || ($r['data']['attributes']['doi'] ?? null) === $parent->doi);
});

test('a retry counts a sample that was registered after selection exactly once', function (bool $legacyUpdate): void {
    $sample = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$sample->id], $this->curator);
    if ($legacyUpdate) {
        $run->items()->sole()->update(['operation' => 'update']);
    } else {
        $sample->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    }
    Http::fake();
    runQueuedIgsnRegistrationStep($run->id);
    runQueuedIgsnRegistrationStep($run->id);
    $this->actingAs($this->curator)->postJson("/igsns/batch-register/{$run->id}/retry-failed")->assertUnprocessable();
    expect($run->fresh()->processed)->toBe(1)->and($run->alreadyRegisteredCount())->toBe(1)
        ->and($run->items()->sole()->attempts)->toBe(1);
    Http::assertNothingSent();
})->with([false, true]);

test('checks a queued legacy IGSN approval before publication and CSV year replacement', function (bool $csv, bool $edited): void {
    $sample = createQueuedIgsn(metadataOverrides: ['is_private' => true, 'csv_filename' => $csv ? 'old.csv' : null]);
    $run = app(IgsnRegistrationRunService::class)->start([$sample->id], $this->curator);
    $item = $run->items()->sole();
    $legacy = legacyPlannedIgsnFingerprint($sample);
    expect($legacy)->not->toBe($item->approval_fingerprint);
    $item->update(['approval_fingerprint' => $legacy]);
    if ($edited) {
        $sample->update(['version' => 'changed-after-approval']);
    }
    fakeIgsnMemberApi();
    runQueuedIgsnRegistrationStep($run->id);

    if ($edited) {
        expect($item->refresh()->error_message)->toContain('approved metadata')
            ->and($item->approval_fingerprint)->toBe($legacy);
        Http::assertNothingSent();
    } else {
        expect($item->refresh()->status)->toBe(IgsnRegistrationItemStatus::REGISTERED);
        if ($csv) {
            expect($item->approval_fingerprint)->not->toBe($legacy);
        }
    }
})->with(['manual' => false, 'CSV' => true])->with(['approved' => false, 'edited sample' => true]);

test('an older CSV year is cleared per queued item and its approved retry still succeeds', function (): void {
    $sample = createQueuedIgsn(['publication_year' => 1995], ['csv_filename' => 'old.csv']);
    $run = app(IgsnRegistrationRunService::class)->start([$sample->id], $this->curator);
    expect($sample->fresh()->publication_year)->toBe(1995);
    $reject = true;
    Http::fake(function (Request $r) use (&$reject, $sample) {
        if ($r->method() === 'GET') {
            return Http::response([], 404);
        }
        if ($r->method() === 'HEAD') {
            return Http::response();
        }
        expect($sample->fresh()->publication_year)->toBeNull();

        return $reject ? Http::response([], 422) : Http::response(dataCiteRecord($sample->doi, 'findable', 'igsn.repo', $r['data']['attributes']));
    });
    runQueuedIgsnRegistrationStep($run->id);
    expect($sample->fresh()->publication_year)->toBeNull()->and($run->fresh()->failed)->toBe(1);
    $reject = false;
    $this->actingAs($this->curator)->postJson("/igsns/batch-register/{$run->id}/retry-failed")->assertOk();
    runQueuedIgsnRegistrationStep($run->id);
    expect($sample->fresh()->publication_year)->toBe(now()->year)->and($run->fresh()->registered)->toBe(1);
});

test('a selection containing only registered samples completes without queuing a write', function (): void {
    $resource = createQueuedIgsn(
        ['doi' => '10.60510/JOB-UPDATE', 'publication_year' => 2018],
        ['upload_status' => IgsnMetadata::STATUS_REGISTERED],
    );
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);

    fakeIgsnMemberApi([$resource->doi => 'findable']);

    runQueuedIgsnRegistrationStep($run->id);

    $run->refresh();
    expect($run->updated)->toBe(0)
        ->and($run->alreadyRegisteredCount())->toBe(1)
        ->and($run->status)->toBe(IgsnRegistrationRunStatus::COMPLETED)
        ->and($run->registered)->toBe(0)
        ->and($resource->fresh()->publication_year)->toBe(2018);
    Http::assertNothingSent();
    Queue::assertNotPushed(ProcessIgsnRegistrationRunJob::class);
});

test('retrying a failed verify item classifies the DOI again before choosing its write', function (string $state): void {
    config(['datacite.transport_transient_attempts' => 1]);
    $resource = createQueuedIgsn(['doi' => 'ICDP1001', 'publication_year' => 2018], ['upload_status' => IgsnMetadata::STATUS_UPLOADED, 'registration_needs_verification' => true]);
    $resource->landingPage->publish();
    Http::fake(['*?*' => Http::response(['data' => []])]);
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    $doi = '10.60510/icdp1001';
    $available = false;
    Http::fake(function (Request $request) use ($doi, $state, &$available) {
        if ($request->method() === 'GET') {
            expect(rawurldecode($request->url()))->toEndWith('/dois/'.$doi);
            if (! $available) {
                return Http::response([], 503);
            }

            return $state === 'missing' ? Http::response([], 404) : Http::response(dataCiteRecord($doi, $state, 'igsn.repo'));
        }
        if ($request->method() === 'HEAD') {
            return Http::response();
        }

        $writtenState = ($request['data']['attributes']['event'] ?? null) === 'publish' ? 'findable' : $state;

        return Http::response(dataCiteRecord($doi, $writtenState, 'igsn.repo', $request['data']['attributes']));
    });

    runQueuedIgsnRegistrationStep($run->id);
    $item = $run->items()->sole();
    expect($item->status)->toBe(IgsnRegistrationItemStatus::FAILED)
        ->and($item->operation)->toBe('verify')
        ->and($resource->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_ERROR);
    expect(Http::recorded(fn (Request $request): bool => ! str_contains($request->url(), '?')))->toHaveCount(1);

    $available = true;
    $this->actingAs($this->curator)->postJson(route('igsns.batch-register.retry-failed', $run))->assertOk();
    runQueuedIgsnRegistrationStep($run->id);

    $existing = in_array($state, ['registered', 'findable'], true);
    $writes = Http::recorded(fn (Request $request): bool => in_array($request->method(), ['POST', 'PUT'], true));
    expect($item->fresh()->attempts)->toBe(2)
        ->and($run->fresh()->failed)->toBe(0)
        ->and($resource->fresh()->publication_year)->toBe($existing ? 2018 : now()->year);
    if ($existing) {
        expect($writes)->toBeEmpty()->and($item->fresh()->status)->toBe(IgsnRegistrationItemStatus::ALREADY_REGISTERED);
    } else {
        $write = $writes->sole()[0];
        expect($write->method())->toBe($state === 'missing' ? 'POST' : 'PUT')
            ->and($write['data']['attributes']['event'])->toBe('publish')
            ->and($write['data']['attributes']['publicationYear'])->toBe((string) now()->year);
    }
})->with(['registered', 'findable', 'draft', 'missing']);

test('job isolates item failures and continues with later registrations', function (): void {
    $invalid = createQueuedIgsn(['doi' => '10.99999/INVALID-PREFIX']);
    $valid = createQueuedIgsn(['doi' => '10.60510/VALID-AFTER-FAILURE']);
    $run = app(IgsnRegistrationRunService::class)->start([$invalid->id, $valid->id], $this->curator);

    fakeIgsnMemberApi();

    runQueuedIgsnRegistrationStep($run->id);
    runQueuedIgsnRegistrationStep($run->id);

    $run->refresh();
    expect($run->status)->toBe(IgsnRegistrationRunStatus::COMPLETED)
        ->and($run->failed)->toBe(1)
        ->and($run->registered)->toBe(1);
    expect($invalid->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_ERROR)
        ->and($valid->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_REGISTERED);
    expect(Http::recorded(fn (Request $request) => $request->method() === 'POST'))->toHaveCount(1);
});

test('job fails only an item whose resource or landing page disappeared after queueing', function (string $race): void {
    $resource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);

    if ($race === 'resource') {
        $resource->delete();
    } else {
        $resource->landingPage()->delete();
    }

    runQueuedIgsnRegistrationStep($run->id);

    $run->refresh();
    expect($run->status)->toBe(IgsnRegistrationRunStatus::COMPLETED)
        ->and($run->processed)->toBe(1)
        ->and($run->failed)->toBe(1)
        ->and($run->items()->firstOrFail()->status)->toBe(IgsnRegistrationItemStatus::FAILED);
    Http::assertNothingSent();
})->with(['resource', 'landing page']);

test('job pauses before writing when the configured DataCite endpoint changed', function (): void {
    $resource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    config(['datacite.production.endpoint' => 'https://different.example.org']);

    runQueuedIgsnRegistrationStep($run->id);

    $run->refresh();
    expect($run->status)->toBe(IgsnRegistrationRunStatus::PAUSED)
        ->and($run->pause_reason)->toContain('repository or endpoint changed')
        ->and($run->processed)->toBe(0);
    Http::assertNothingSent();
});

test('resumed processing skips a remote registration without an owned publication attempt', function (): void {
    $resource = createQueuedIgsn(['doi' => '10.60510/RECOVERED-REMOTE', 'publication_year' => 2017]);
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    $item = $run->items()->firstOrFail();
    $item->update([
        'status' => IgsnRegistrationItemStatus::PROCESSING,
        'attempts' => 1,
    ]);
    (new ProcessIgsnRegistrationRunJob($run->id))->failed(new RuntimeException('worker stopped after DataCite accepted the request'));

    $this->actingAs($this->curator)
        ->postJson(route('igsns.batch-register.resume', $run))
        ->assertOk()
        ->assertJsonPath('run.status', IgsnRegistrationRunStatus::QUEUED->value);

    fakeIgsnMemberApi([$resource->doi => 'findable']);

    runQueuedIgsnRegistrationStep($run->id);

    expect($run->fresh()->status)->toBe(IgsnRegistrationRunStatus::COMPLETED)
        ->and($run->fresh()->alreadyRegisteredCount())->toBe(1)
        ->and($item->fresh()->status)->toBe(IgsnRegistrationItemStatus::ALREADY_REGISTERED)
        ->and($item->fresh()->attempts)->toBe(2)
        ->and($resource->fresh()->publication_year)->toBe(2017);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'GET');
    Http::assertNotSent(fn (Request $request): bool => in_array($request->method(), ['POST', 'PUT'], true));
});

test('retry failed resets only failed items and recalculates run counters', function (): void {
    $failedResource = createQueuedIgsn();
    $registeredResource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$failedResource->id, $registeredResource->id], $this->curator);
    $items = $run->items()->orderBy('id')->get();
    $items[0]->update([
        'status' => IgsnRegistrationItemStatus::FAILED,
        'error_message' => 'Temporary DataCite failure.',
        'processed_at' => now(),
    ]);
    $items[1]->update([
        'status' => IgsnRegistrationItemStatus::REGISTERED,
        'processed_at' => now(),
    ]);
    $run->update([
        'status' => IgsnRegistrationRunStatus::COMPLETED,
        'processed' => 2,
        'registered' => 1,
        'failed' => 1,
        'completed_at' => now(),
    ]);

    $this->actingAs($this->curator)
        ->postJson(route('igsns.batch-register.retry-failed', $run))
        ->assertOk()
        ->assertJsonPath('run.status', IgsnRegistrationRunStatus::QUEUED->value)
        ->assertJsonPath('run.processed', 1)
        ->assertJsonPath('run.registered', 1)
        ->assertJsonPath('run.failed', 0)
        ->assertJsonPath('run.can_retry_failed', false);

    expect($items[0]->fresh()->status)->toBe(IgsnRegistrationItemStatus::PENDING)
        ->and($items[0]->fresh()->error_message)->toBeNull()
        ->and($items[1]->fresh()->status)->toBe(IgsnRegistrationItemStatus::REGISTERED);
    Queue::assertPushedOn('datacite', ProcessIgsnRegistrationRunJob::class);
});

test('queued beginner registration prepares a local preview without an auth context', function (): void {
    config(['datacite.test_mode' => false]);
    $beginner = User::factory()->beginner()->create();
    $resource = createQueuedIgsn(['doi' => '10.60510/BEGINNER-QUEUE']);
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $beginner);
    Auth::logout();

    fakeIgsnMemberApi();

    runQueuedIgsnRegistrationStep($run->id);

    Http::assertNothingSent();
    expect($run->items()->sole()->status)->toBe(IgsnRegistrationItemStatus::PREVIEW_READY);
    expect($run->fresh()->status)->toBe(IgsnRegistrationRunStatus::COMPLETED);
});

test('a local batch confirms successful samples and isolates validation errors', function (): void {
    config(['datacite.test_mode' => true]);
    Http::fake();
    $first = createQueuedIgsn();
    $missingTitle = createQueuedIgsn();
    $missingTitle->titles()->delete();
    $last = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$first->id, $missingTitle->id, $last->id], $this->curator);
    $base = "/igsns/batch-register/{$run->id}";
    $this->actingAs($this->curator)->postJson("{$base}/confirm-preview")->assertConflict();
    foreach (range(1, 3) as $step) {
        runQueuedIgsnRegistrationStep($run->id);
    }
    $items = $this->getJson("{$base}/items")->assertOk()->assertJsonPath('items.1.status', 'failed')
        ->assertJsonPath('items.2.status', 'preview_ready')->json('items');
    $this->getJson("{$base}/items/{$items[1]['id']}/preview")->assertNotFound();
    $this->getJson("{$base}/items/{$items[2]['id']}/preview")->assertOk()->assertJsonPath('payload.data.attributes.doi', $last->doi);
    $this->postJson("{$base}/confirm-preview")->assertOk()->assertJsonPath('run.failed', 1);
    expect($first->fresh()->igsnMetadata->simulated_registered_at)->not->toBeNull()
        ->and($last->fresh()->igsnMetadata->simulated_registered_at)->not->toBeNull()
        ->and($missingTitle->fresh()->igsnMetadata->simulated_registered_at)->toBeNull()
        ->and($missingTitle->fresh()->igsnMetadata->upload_status)->toBe('uploaded');

    $first->titles()->firstOrFail()->replicate()->fill(['resource_id' => $missingTitle->id, 'value' => 'Corrected title'])->save();
    $this->postJson("{$base}/retry-failed")->assertOk();
    runQueuedIgsnRegistrationStep($run->id);
    $this->getJson("{$base}/items/{$items[1]['id']}/preview")->assertOk()->assertJsonPath('payload.data.attributes.titles.0.title', 'Corrected title');
    $this->postJson("{$base}/confirm-preview")->assertOk()->assertJsonPath('run.failed', 0);
    expect($missingTitle->fresh()->igsnMetadata->simulated_registered_at)->not->toBeNull();
    Http::assertNothingSent();
});

test('workers pause an old sandbox run or a simulation whose mode changed', function (bool $oldRun): void {
    config(['datacite.test_mode' => true]);
    Http::fake();
    $resource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    if ($oldRun) {
        $run->update(['is_simulation' => false]);
    } else {
        config(['datacite.test_mode' => false]);
    }
    runQueuedIgsnRegistrationStep($run->id);
    expect($run->fresh()->status)->toBe(IgsnRegistrationRunStatus::PAUSED)->and($run->fresh()->processed)->toBe(0);
    Http::assertNothingSent();
})->with([true, false]);

test('job honours cancellation and marks remaining items terminal', function (): void {
    $first = createQueuedIgsn();
    $second = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$first->id, $second->id], $this->curator);
    $run->update(['status' => IgsnRegistrationRunStatus::CANCEL_REQUESTED]);

    runQueuedIgsnRegistrationStep($run->id);

    $run->refresh();
    expect($run->status)->toBe(IgsnRegistrationRunStatus::CANCELLED)
        ->and($run->processed)->toBe(2)
        ->and($run->cancelled)->toBe(2);
    expect($run->items()->where('status', IgsnRegistrationItemStatus::CANCELLED)->count())->toBe(2);
    Http::assertNothingSent();
});

test('failed job pauses the run and releases a processing item for resume', function (): void {
    $resource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    $item = $run->items()->firstOrFail();
    $item->update(['status' => IgsnRegistrationItemStatus::PROCESSING]);

    (new ProcessIgsnRegistrationRunJob($run->id))->failed(new RuntimeException('worker stopped'));

    expect($run->fresh()->status)->toBe(IgsnRegistrationRunStatus::PAUSED)
        ->and($item->fresh()->status)->toBe(IgsnRegistrationItemStatus::PENDING)
        ->and($run->fresh()->last_error)->toBe('worker stopped');
});

test('a queued update cannot publish a registered IGSN with an embargo draft', function (): void {
    $resource = createQueuedIgsn(
        ['access_level' => AccessLevel::EMBARGOED],
        ['upload_status' => IgsnMetadata::STATUS_REGISTERED],
    );
    $resource->landingPage->update(['is_published' => false, 'published_at' => null]);
    $available = DateType::firstOrCreate(['slug' => 'Available'], ['name' => 'Available', 'is_active' => true]);
    $resource->dates()->create(['date_type_id' => $available->id, 'date_value' => '2099-01-01']);
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    Http::fake();

    runQueuedIgsnRegistrationStep($run->id);

    expect($run->fresh()->alreadyRegisteredCount())->toBe(1)
        ->and($resource->fresh()->landingPage->is_published)->toBeFalse();
    Http::assertNothingSent();
});

test('a queued IGSN can register metadata before Available while keeping data embargoed', function (): void {
    $resource = createQueuedIgsn(['access_level' => AccessLevel::EMBARGOED]);
    $available = DateType::firstOrCreate(['slug' => 'Available'], ['name' => 'Available', 'is_active' => true]);
    $resource->dates()->create(['date_type_id' => $available->id, 'date_value' => '2099-01-01']);
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    fakeIgsnMemberApi();

    runQueuedIgsnRegistrationStep($run->id);

    expect($run->fresh()->registered)->toBe(1)
        ->and($resource->fresh()->access_level)->toBe(AccessLevel::EMBARGOED);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'POST'
        && collect($request->data()['data']['attributes']['rightsList'])->contains('rightsIdentifier', AccessLevel::EMBARGOED->coarIdentifier()));
});

test('a due queued IGSN publishes metadata without releasing its data', function (): void {
    config(['app.timezone' => 'Europe/Berlin']);
    $this->travelTo(Carbon::parse('2027-01-01 00:00:00', 'Europe/Berlin'));
    $resource = createQueuedIgsn(['access_level' => AccessLevel::EMBARGOED]);
    $resource->landingPage->update(['is_published' => false, 'published_at' => null]);
    $available = DateType::firstOrCreate(['slug' => 'Available'], ['name' => 'Available', 'is_active' => true]);
    $resource->dates()->create(['date_type_id' => $available->id, 'date_value' => '2027-01-01']);
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    fakeIgsnMemberApi();

    runQueuedIgsnRegistrationStep($run->id);

    expect($run->fresh()->registered)->toBe(1)
        ->and($resource->fresh()->access_level)->toBe(AccessLevel::EMBARGOED)
        ->and($resource->fresh()->embargo_registration_started_at)->toBeNull()
        ->and($resource->landingPage->fresh()->is_published)->toBeTrue();
    Http::assertSent(fn (Request $request): bool => $request->method() === 'POST'
        && $request->data()['data']['attributes']['url'] === url('/datasets/'.$resource->id));
});

test('queued publication rejects changed approved metadata without sending a request', function (): void {
    $resource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    $resource->update(['version' => 'edited-after-approval']);
    Http::fake();
    runQueuedIgsnRegistrationStep($run->id);
    expect($run->fresh()->failed)->toBe(1)->and($run->items()->sole()->error_message)->toContain('approved metadata');
    Http::assertNothingSent();
});

test('queued IGSN registration pauses after a repository change', function (): void {
    $resource = createQueuedIgsn();
    $run = app(IgsnRegistrationRunService::class)->start([$resource->id], $this->curator);
    config(['datacite.production.igsn_client_id' => 'changed.repository']);
    Http::fake();
    runQueuedIgsnRegistrationStep($run->id);
    expect($run->fresh()->status)->toBe(IgsnRegistrationRunStatus::PAUSED)->and($run->fresh()->processed)->toBe(0);
    Http::assertNothingSent();
});

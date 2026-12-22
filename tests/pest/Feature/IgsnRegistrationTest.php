<?php

declare(strict_types=1);

use App\Exceptions\DataCiteVerificationException;
use App\Jobs\ProcessIgsnCsvImport;
use App\Jobs\ProcessIgsnRegistrationRunJob;
use App\Models\IgsnCsvImport;
use App\Models\IgsnMetadata;
use App\Models\IgsnRegistrationRun;
use App\Models\LandingPage;
use App\Models\OaiPmhDeletedRecord;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Models\ResourceDoiPublication;
use App\Models\ResourceTombstoneTransition;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\Citations\LandingPageCslItemMapperService;
use App\Services\DataCite\DataCiteProfileResourceService;
use App\Services\DataCiteRegistrationService;
use App\Services\Igsn\IgsnPublicationCheckService;
use App\Services\IgsnRegistrationExclusionService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Http\Client\RequestException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\Str;

require_once __DIR__.'/../Support/DataCitePublicationFixtures.php';

uses(RefreshDatabase::class);

beforeEach(function () {
    config(['app.url' => 'https://ernie.example']);
    URL::forceRootUrl('https://ernie.example');
    URL::forceScheme('https');
    config([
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
        'datacite.production.prefixes' => ['10.5880', '10.26026', '10.14470'],
        'datacite.production.igsn_prefix' => '10.60510',
        'datacite.production.igsn_client_id' => 'igsn.repo',
        'datacite.production.igsn_username' => 'GFZ.IGSN',
        'datacite.production.igsn_password' => 'igsn-password',
        'queue.default' => 'database',
        'datacite.queue' => 'datacite',
    ]);

    Queue::fake();
    $this->user = User::factory()->curator()->create();
});

/**
 * Helper to create an IGSN resource with metadata.
 *
 * @param  array<string, mixed>  $resourceOverrides
 * @param  array<string, mixed>  $metadataOverrides
 */
function createIgsnWithMetadata(array $resourceOverrides = [], array $metadataOverrides = []): Resource
{
    $resource = Resource::factory()->create(array_merge([
        'doi' => '10.60510/IGSN-TEST-001',
        'resource_type_id' => ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object', 'is_active' => true])->id,
        'publication_year' => 2024,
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

    return $resource->fresh(['igsnMetadata']);
}

test('a team preview of a draft persists only on dismissal and matches the production request', function (string $identifier, string $doi) {
    config(['datacite.test_mode' => true, 'datacite.test.username' => null, 'datacite.test.password' => null]);
    $resource = createIgsnWithMetadata(['doi' => $identifier], ['csv_filename' => 'older.csv']);
    $page = LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => false]);
    fakeIgsnMemberApi();

    $runId = $this->actingAs($this->user)->postJson("/igsns/{$resource->id}/register")
        ->assertOk()->assertJsonPath('mode', 'simulation')->json('run.id');
    $base = "/igsns/batch-register/{$runId}";
    $item = $this->getJson("{$base}/items")->assertOk()->assertJsonMissingPath('items.0.preview_payload')->json('items.0.id');
    $payload = $this->getJson("{$base}/items/{$item}/preview")->assertOk()
        ->assertJsonPath('payload.data.attributes.doi', $doi)
        ->assertJsonPath('payload.data.attributes.types.resourceTypeGeneral', 'PhysicalObject')
        ->assertJsonPath('payload.data.attributes.event', 'publish')
        ->assertJsonPath('payload.data.attributes.url', url('/datasets/'.$resource->id))->json('payload');
    expect($resource->fresh()->igsnMetadata->simulated_registered_at)->toBeNull();

    $colleague = User::factory()->curator()->create();
    $this->actingAs($colleague)->getJson("{$base}/items/{$item}/preview")->assertForbidden();
    $this->postJson("{$base}/confirm-preview")->assertForbidden();
    $this->actingAs($this->user)->postJson("{$base}/confirm-preview")->assertOk();
    $confirmed = $resource->fresh()->igsnMetadata->simulated_registered_at;
    $this->travel(5)->seconds();
    $this->postJson("{$base}/confirm-preview")->assertOk();
    expect($resource->fresh()->igsnMetadata->simulated_registered_at)->toEqual($confirmed)
        ->and($resource->fresh()->igsnMetadata->upload_status)->toBe('uploaded')
        ->and($resource->fresh()->doi)->toBe($identifier)->and($resource->fresh()->publication_year)->toBe(2024)
        ->and($page->fresh()->is_published)->toBeFalse();
    $this->actingAs($colleague)->get('/igsns?status=curation&sort=upload_status')->assertInertia(fn ($page) => $page
        ->where('igsns.0.publicstatus', 'curation')->where('igsns.0.registration_operation', 'register')
        ->where('filterOptions.statuses', ['curation']));
    $this->getJson('/igsns/count?status=curation')->assertOk()->assertJsonPath('filtered_total', 1);
    $this->getJson('/igsns/count?status=published')->assertOk()->assertJsonPath('filtered_total', 0);
    Http::assertNothingSent();

    config(['datacite.test_mode' => false]);
    $this->getJson('/igsns/count?status=curation')->assertOk()->assertJsonPath('filtered_total', 1);
    $this->get('/igsns')->assertInertia(fn ($page) => $page->where('igsns.0.upload_status', 'uploaded'));
    $this->postJson("/igsns/{$resource->id}/register")->assertOk()->assertJsonPath('updated', false);
    Http::assertSent(fn (Request $request) => $request->method() === 'POST' && $request->data() == $payload);
    expect($resource->fresh()->doi)->toBe($doi)->and($resource->fresh()->igsnMetadata->isRegistered())->toBeTrue();
})->with([['10.60510/IGSN-TEST-001', '10.60510/IGSN-TEST-001'], ['ICDP1001', '10.60510/icdp1001']]);

test('a changed sample or mode cannot confirm a stale preview', function () {
    config(['datacite.test_mode' => true]);
    $resource = createIgsnWithMetadata();
    LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => false]);
    Http::fake();
    $id = $this->actingAs($this->user)->postJson("/igsns/{$resource->id}/register")->assertOk()->json('run.id');
    config(['datacite.test_mode' => false]);
    $this->postJson("/igsns/batch-register/{$id}/confirm-preview")->assertConflict();
    config(['datacite.test_mode' => true]);
    $resource->titles()->update(['value' => 'Revised sample']);
    $this->postJson("/igsns/batch-register/{$id}/confirm-preview")->assertOk()->assertJsonPath('run.failed', 1);
    expect($resource->fresh()->igsnMetadata->simulated_registered_at)->toBeNull();
    Http::assertNothingSent();
});

test('an existing IGSN previews the update with its original publication year and current landing page', function (bool $withdrawn) {
    config(['datacite.test_mode' => true]);
    $resource = createIgsnWithMetadata([], ['upload_status' => 'registered']);
    $page = LandingPage::factory()->published()->create(['resource_id' => $resource->id, 'is_tombstone' => $withdrawn]);
    $target = $withdrawn ? url('/datasets/'.$resource->id) : $page->public_url;
    if ($withdrawn) {
        ResourceTombstoneTransition::create(['resource_id' => $resource->id, 'doi' => $resource->doi, 'revision' => 1,
            'action' => 'activate', 'test_mode' => false, 'target_state' => 'registered', 'target_url' => $target, 'status' => 'succeeded']);
    }
    fakeIgsnMemberApi([$resource->doi => $withdrawn ? 'registered' : 'findable']);
    $id = $this->actingAs($this->user)->postJson("/igsns/{$resource->id}/update-metadata")->assertOk()->json('run.id');
    $item = $this->getJson("/igsns/batch-register/{$id}/items")->assertJsonPath('items.0.operation', 'update')->json('items.0.id');
    $payload = $this->getJson("/igsns/batch-register/{$id}/items/{$item}/preview")
        ->assertJsonPath('payload.data.id', $resource->doi)->assertJsonPath('payload.data.attributes.publicationYear', '2024')
        ->assertJsonPath('payload.data.attributes.url', $target)->assertJsonMissingPath('payload.data.attributes.event')->json('payload');
    Http::assertNothingSent();

    config(['datacite.test_mode' => false]);
    $this->postJson("/igsns/{$resource->id}/update-metadata")->assertOk()->assertJsonPath('updated', true);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'PUT' && $request->data() == $payload);
})->with([false, true]);

test('production checks the IGSN repository before choosing a write for a historical badge', function (bool $alreadyRegistered) {
    $resource = createIgsnWithMetadata(['doi' => 'ICDP1001'], ['upload_status' => IgsnMetadata::STATUS_UPLOADED, 'registration_needs_verification' => true]);
    $doi = '10.60510/icdp1001';
    LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $alreadyRegistered]);
    fakeIgsnMemberApi($alreadyRegistered ? [$doi => 'findable'] : []);

    $response = $this->actingAs($this->user)->postJson("/igsns/{$resource->id}/register");
    if ($alreadyRegistered) {
        $response->assertConflict()->assertJsonPath('error', 'igsn_already_registered');
        Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');
        $this->postJson("/igsns/{$resource->id}/update-metadata")->assertOk()->assertJsonPath('updated', true);
    } else {
        $response->assertOk()->assertJsonPath('updated', false);
    }

    $writes = Http::recorded(fn (Request $request): bool => in_array($request->method(), ['POST', 'PUT'], true));
    expect($writes)->toHaveCount(1);
    $request = $writes->first()[0];
    expect($request->method())->toBe($alreadyRegistered ? 'PUT' : 'POST')
        ->and($request['data']['attributes']['publicationYear'])->toBe($alreadyRegistered ? '2024' : (string) now()->year)
        ->and($resource->fresh()->doi)->toBe($doi)
        ->and($resource->fresh()->igsnMetadata->isRegistered())->toBeTrue();
})->with([true, false]);

test('a CSV handle has a routable public target when DataCite receives the request', function (bool $update, bool $legacyPage, bool $published) {
    $handle = 'ICDP1001';
    $doi = '10.60510/icdp1001';
    $resource = createIgsnWithMetadata(['doi' => $handle], ['upload_status' => $update ? 'registered' : 'uploaded']);
    // Normal setup derives the prefix from the sample. Older pages persisted the bare handle.
    $page = $resource->landingPage()->create([
        'template' => 'default_gfz', 'slug' => 'borehole', 'is_published' => $published,
        ...($legacyPage ? ['doi_prefix' => $handle] : []),
    ]);
    $canonical = url('/'.$doi.'/borehole');
    $stable = url('/datasets/'.$resource->id);
    $expectedTarget = $update ? $canonical : $stable;
    $expectedPrefix = $legacyPage ? $handle : $doi;
    expect($page->doi_prefix)->toBe($expectedPrefix);
    $headUrls = [];
    Http::fake(function (Request $request) use ($resource, $handle, $doi, $update, $stable, $canonical, $expectedTarget, &$headUrls) {
        if ($request->method() === 'HEAD') {
            // Dispatch both the reachability probe and its redirect through ERNIE's real public router.
            $headUrls[] = $request->url();
            $response = $this->head($request->url());

            return Http::response('', $response->status(), $response->headers->all());
        }
        if ($request->method() === 'GET') {
            return $update ? Http::response(dataCiteRecord($doi, 'registered', 'igsn.repo')) : Http::response([], 404);
        }
        expect($resource->fresh()->doi)->toBe($handle)
            ->and($request['data']['attributes']['url'])->toBe($expectedTarget);
        $redirect = $this->get($stable)->assertRedirect($canonical);
        $this->get($redirect->headers->get('Location'))->assertOk();

        return Http::response(dataCiteRecord($doi, $update ? 'registered' : 'findable', 'igsn.repo', $request['data']['attributes']));
    });

    config(['datacite.test_mode' => true]);
    $action = $update ? 'update-metadata' : 'register';
    $runId = $this->actingAs($this->user)->postJson("/igsns/{$resource->id}/{$action}")->assertOk()->json('run.id');
    $preview = IgsnRegistrationRun::findOrFail($runId)->items()->sole()->preview_payload;
    expect($preview['data']['attributes']['url'])->toBe($expectedTarget)
        ->and($page->fresh()->doi_prefix)->toBe($expectedPrefix)
        ->and($page->fresh()->is_published)->toBe($published)
        ->and($resource->fresh()->doi)->toBe($handle);
    Http::assertNothingSent();

    config(['datacite.test_mode' => false]);
    Cache::put("landing-page.{$handle}.borehole", true);
    Cache::put("landing-page.{$doi}.borehole", true);
    $service = app(DataCiteRegistrationService::class);
    auth()->logout();
    $response = $update ? $service->updateMetadata($resource) : $service->registerIgsn($resource);
    expect($response['data']['id'])->toBe($doi)
        ->and($headUrls)->toBe($update ? [] : [$stable, $canonical])
        ->and($resource->fresh()->doi)->toBe($doi)
        ->and($page->fresh()->doi_prefix)->toBe($doi)
        ->and($page->fresh()->public_url)->toBe($canonical)
        ->and(Cache::has("landing-page.{$handle}.borehole"))->toBeFalse()
        ->and(Cache::has("landing-page.{$doi}.borehole"))->toBeFalse()
        ->and(OaiPmhDeletedRecord::where('doi', $handle)->exists())->toBeTrue();
    Http::assertSent(fn (Request $request): bool => $request->method() === ($update ? 'PUT' : 'POST') && $request->data() == $preview);
    $this->followingRedirects()->get($expectedTarget)->assertOk();
})->with([
    'new landing page' => [false, false, false],
    'legacy draft landing page' => [false, true, false],
    'legacy published landing page' => [false, true, true],
    'existing DOI with a new landing page' => [true, false, true],
    'existing DOI with a legacy page' => [true, true, true],
]);

test('a concurrent DOI edit survives confirmation of a metadata update for the original CSV handle', function () {
    $resource = createIgsnWithMetadata(['doi' => 'ICDP1001'], ['upload_status' => 'registered']);
    $page = LandingPage::factory()->published()->withDoi('ICDP1001')->create(['resource_id' => $resource->id]);
    $doi = '10.60510/icdp1001';
    $edited = '10.60510/curator-edit';
    Http::fake(function (Request $request) use ($resource, $doi, $edited) {
        if ($request->method() === 'PUT') {
            $resource->fresh()->update(['doi' => $edited]);
        }

        return Http::response(dataCiteRecord($doi, 'registered', 'igsn.repo'));
    });

    expect(fn () => app(DataCiteRegistrationService::class)->updateMetadata($resource))
        ->toThrow(RuntimeException::class, 'The IGSN changed while DataCite was updating its metadata.');
    expect($resource->fresh()->doi)->toBe($edited)->and($page->fresh()->doi_prefix)->toBe($edited);
});

test('a rejected metadata update keeps the CSV handle and its routable landing page for a retry', function () {
    $resource = createIgsnWithMetadata(['doi' => 'ICDP1001'], ['upload_status' => 'registered']);
    $page = LandingPage::factory()->published()->withDoi('ICDP1001')->create(['resource_id' => $resource->id]);
    $doi = '10.60510/icdp1001';
    Http::fake(fn (Request $request) => $request->method() === 'PUT'
        ? Http::response([], 422)
        : Http::response(dataCiteRecord($doi, 'registered', 'igsn.repo')));

    expect(fn () => app(DataCiteRegistrationService::class)->updateMetadata($resource))
        ->toThrow(RequestException::class);
    expect($resource->fresh()->doi)->toBe('ICDP1001')->and($page->fresh()->doi_prefix)->toBe($doi)
        ->and(OaiPmhDeletedRecord::where('doi', 'ICDP1001')->exists())->toBeFalse();
    $this->followingRedirects()->get('/datasets/'.$resource->id)->assertOk();
});

test('an already normalized resource repairs a legacy bare landing-page prefix on its next metadata update', function () {
    $doi = '10.60510/icdp1001';
    $resource = createIgsnWithMetadata(['doi' => $doi], ['upload_status' => 'registered']);
    $page = LandingPage::factory()->published()->withDoi('ICDP1001')->create(['resource_id' => $resource->id]);
    fakeIgsnMemberApi([$doi => 'registered']);

    app(DataCiteRegistrationService::class)->updateMetadata($resource);

    $page->refresh();
    expect($page->doi_prefix)->toBe($doi);
    Http::assertSent(fn (Request $request): bool => $request->method() === 'PUT' && $request['data']['attributes']['url'] === $page->public_url);
    $this->followingRedirects()->get('/datasets/'.$resource->id)->assertOk();
});

test('an external target changed during verification prevents the stale metadata PUT', function () {
    $resource = createIgsnWithMetadata(['doi' => 'ICDP1001'], ['upload_status' => 'registered']);
    $page = LandingPage::factory()->external()->published()->withDoi('ICDP1001')->create(['resource_id' => $resource->id]);
    Http::fake(function () use ($page) {
        $page->update(['external_path' => 'corrected-sample']);

        return Http::response(dataCiteRecord('10.60510/icdp1001', 'registered', 'igsn.repo'));
    });

    expect(fn () => app(DataCiteRegistrationService::class)->updateMetadata($resource))
        ->toThrow(RuntimeException::class, 'The landing page changed before the metadata update.');
    Http::assertNotSent(fn (Request $request): bool => $request->method() === 'PUT');
    expect($page->fresh()->doi_prefix)->toBe('ICDP1001')->and($resource->fresh()->doi)->toBe('ICDP1001');
});

test('editing an unregistered CSV handle invalidates both canonical landing-page URLs', function () {
    $resource = createIgsnWithMetadata(['doi' => 'ICDP1001']);
    $page = $resource->landingPage()->create(['template' => 'default_gfz', 'slug' => 'borehole']);
    foreach (['10.60510/icdp1001', '10.60510/icdp1002'] as $doi) {
        Cache::put("landing-page.{$doi}.borehole", true);
    }
    $resource->update(['doi' => 'ICDP1002']);
    expect($page->fresh()->doi_prefix)->toBe('10.60510/icdp1002')
        ->and(Cache::has('landing-page.10.60510/icdp1001.borehole'))->toBeFalse()
        ->and(Cache::has('landing-page.10.60510/icdp1002.borehole'))->toBeFalse();
});

test('a preview uses the configured external URL without contacting the landing page', function () {
    config(['datacite.test_mode' => true]);
    $resource = createIgsnWithMetadata();
    $page = LandingPage::factory()->external()->create(['resource_id' => $resource->id, 'external_path' => 'samples/rock']);
    Http::fake();

    $id = $this->actingAs($this->user)->postJson("/igsns/{$resource->id}/register")->assertOk()->json('run.id');
    $item = $this->getJson("/igsns/batch-register/{$id}/items")->json('items.0.id');
    $this->getJson("/igsns/batch-register/{$id}/items/{$item}/preview")->assertOk()
        ->assertJsonPath('payload.data.attributes.url', $page->external_url);
    Http::assertNothingSent();
});

// ============================================================================
// Service: registerIgsn()
// ============================================================================

describe('DataCiteRegistrationService::registerIgsn', function () {
    test('registers an IGSN keeping the existing DOI in the payload', function () {
        $resource = createIgsnWithMetadata();
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        fakeIgsnMemberApi();

        $service = app(DataCiteRegistrationService::class);
        $response = $service->registerIgsn($resource);

        expect($response['data']['id'])->toBe('10.60510/IGSN-TEST-001');

        // Verify the DOI was kept in the payload (not unset like registerDoi)
        // and publicationYear is always set to current year
        Http::assertSent(function ($request) {
            $body = json_decode($request->body(), true);

            return str_contains($request->url(), 'api.datacite.org/dois')
                && $request->method() === 'POST'
                && isset($body['data']['attributes']['doi'])
                && $body['data']['attributes']['doi'] === '10.60510/IGSN-TEST-001'
                && isset($body['data']['attributes']['publicationYear'])
                && $body['data']['attributes']['publicationYear'] === (string) date('Y');
        });
    });

    test('extracts prefix from IGSN automatically', function () {
        $resource = createIgsnWithMetadata(['doi' => '10.60510/SAMPLE-XYZ']);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        fakeIgsnMemberApi();

        $service = app(DataCiteRegistrationService::class);
        $response = $service->registerIgsn($resource);

        expect($response['data']['id'])->toBe('10.60510/SAMPLE-XYZ');

        // Verify the correct prefix was sent
        Http::assertSent(function ($request) {
            $body = json_decode($request->body(), true);

            return $request->method() === 'POST' && str_starts_with($body['data']['attributes']['doi'], '10.60510/');
        });
    });

    test('uses the dedicated repository credentials when registering a production IGSN', function () {
        config(['datacite.test_mode' => false]);
        $resource = createIgsnWithMetadata(['doi' => '10.60510/GFTEST001']);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        fakeIgsnMemberApi();

        $response = app(DataCiteRegistrationService::class)->registerIgsn($resource);

        expect($response['data']['id'])->toBe('10.60510/GFTEST001');
        Http::assertSent(fn (Request $request): bool => ($request->header('Authorization')[0] ?? null)
            === 'Basic '.base64_encode('GFZ.IGSN:igsn-password'));
    });

    test('rejects IGSN with invalid DOI format (missing suffix)', function () {
        $resource = createIgsnWithMetadata(['doi' => '10.83279']);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        $service = app(DataCiteRegistrationService::class);

        expect(fn () => $service->registerIgsn($resource))
            ->toThrow(DataCiteVerificationException::class, 'not permitted');
    });

    test('rejects IGSN with invalid prefix', function () {
        $resource = createIgsnWithMetadata(['doi' => '10.99999/INVALID-PREFIX']);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        $service = app(DataCiteRegistrationService::class);

        expect(fn () => $service->registerIgsn($resource))
            ->toThrow(DataCiteVerificationException::class, 'not permitted');
    });

    test('requires a landing page before registering', function () {
        $resource = createIgsnWithMetadata();
        // No landing page created

        $service = app(DataCiteRegistrationService::class);

        expect(fn () => $service->registerIgsn($resource))
            ->toThrow(RuntimeException::class, 'landing page is required');
    });

    test('requires an IGSN (doi) to register', function () {
        $resource = createIgsnWithMetadata(['doi' => null]);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        $service = app(DataCiteRegistrationService::class);

        expect(fn () => $service->registerIgsn($resource))
            ->toThrow(RuntimeException::class, 'IGSN must be assigned');
    });
});

// ============================================================================
// Controller: IgsnController@registerAtDataCite (single registration)
// ============================================================================

describe('IgsnController@registerAtDataCite', function () {
    test('registers an IGSN at DataCite successfully', function () {
        $resource = createIgsnWithMetadata();
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        fakeIgsnMemberApi();

        $response = $this->actingAs($this->user)
            ->postJson("/igsns/{$resource->id}/register");

        $response->assertOk()
            ->assertJson([
                'success' => true,
                'doi' => '10.60510/IGSN-TEST-001',
                'updated' => false,
            ]);

        // Verify status was updated to registered
        $resource->refresh();
        expect($resource->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_REGISTERED);
    });

    test('sets publicationYear to current year on registration', function () {
        $resource = createIgsnWithMetadata(['publication_year' => 2020]);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        fakeIgsnMemberApi();

        $this->actingAs($this->user)
            ->postJson("/igsns/{$resource->id}/register")
            ->assertOk();

        $resource->refresh();
        expect($resource->publication_year)->toBe((int) date('Y'));
    });

    test('DIVE subjects and descriptions survive upload, single preview, registration and update', function (bool $legacy, string $type, bool $existing) {
        Queue::swap(Queue::getFacadeRoot()->queue);
        Storage::fake('local');
        Http::preventStrayRequests();
        fakeIgsnMemberApi();
        foreach (['TitleType', 'ResourceType', 'DateType', 'IdentifierType'] as $name) {
            $this->seed($name.'Seeder');
        }

        $file = UploadedFile::fake()->createWithContent('DIVE.csv', <<<CSV
"igsn"|"name"|"sample_type"|"material"|"classification"|"sample_purpose"|"givenName"|"familyName"|"description_1"|"description_2"
"ICDP5071EH10001"|"5071_1_A"|"{$type}"|"Rock"|"Igneous; Metamorphic"|"Study the lower crust; compare drill cores"|"Casey"|"Synthetic"|"Curated length: 1; Core catcher: 0"|"Lithology: hidden from DataCite"
CSV);
        $receipt = $this->actingAs($this->user)->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
        $import = IgsnCsvImport::findOrFail($receipt->json('id'));
        if ($legacy) {
            $import->update(['datacite_mapping_version' => null]);
        }
        while ($job = Queue::connection('database')->pop(ProcessIgsnCsvImport::queueName())) {
            $job->fire();
        }
        $this->getJson($receipt->json('status_url'))->assertOk()->assertJsonPath('created', 1);
        $sample = Resource::where('doi', 'ICDP5071EH10001')->sole();
        expect($sample->igsnMetadata->datacite_csv_metadata === null)->toBe($legacy);
        LandingPage::factory()->create(['resource_id' => $sample->id, 'is_published' => false]);
        $subjects = [];
        if ($existing) {
            $sample->subjects()->createMany([
                ['value' => 'Drilling', 'language' => 'en'],
                ['value' => 'Rock', 'language' => 'en', 'subject_scheme' => 'Geology', 'scheme_uri' => 'https://example.org/',
                    'value_uri' => 'https://example.org/rock', 'classification_code' => 'R1'],
            ]);
            $subjects[] = ['subject' => 'Drilling', 'lang' => 'en'];
            $subjects[] = ['subject' => 'Rock', 'lang' => 'en', 'subjectScheme' => 'Geology', 'schemeUri' => 'https://example.org/',
                'valueUri' => 'https://example.org/rock', 'classificationCode' => 'R1'];
        }
        $subjects[] = ['subject' => 'Rock', 'lang' => 'en'];
        $subjects[] = ['subject' => 'Igneous', 'lang' => 'en'];
        $subjects[] = ['subject' => 'Metamorphic', 'lang' => 'en'];
        $descriptions = [];
        if ($type === 'Core Section' && ! $legacy) {
            $descriptions[] = ['description' => 'Curated length: 1', 'descriptionType' => 'Other', 'lang' => 'en'];
            $descriptions[] = ['description' => 'Core catcher: 0', 'descriptionType' => 'Other', 'lang' => 'en'];
        }
        $descriptions[] = ['description' => 'Sample Purpose: Study the lower crust; compare drill cores', 'descriptionType' => 'Other', 'lang' => 'en'];

        Queue::fake();
        config(['datacite.test_mode' => true]);
        $url = "/igsns/{$sample->id}";
        $run = $this->postJson("{$url}/register")->assertOk()->assertJsonPath('mode', 'simulation')->json('run.id');
        $item = IgsnRegistrationRun::findOrFail($run)->items()->sole();
        $preview = $this->getJson(route('igsns.batch-register.preview', [$run, $item]))->assertOk()->json('payload.data.attributes');
        expect($preview['doi'])->toBe('10.60510/icdp5071eh10001')
            ->and($preview['types']['resourceType'])->toBe($type.': Rock')
            ->and($preview['subjects'] ?? null)->toEqual($subjects)
            ->and($preview['descriptions'] ?? null)->toEqual($descriptions);
        $this->postJson(route('igsns.batch-register.confirm-preview', $run))->assertOk();
        Http::assertNothingSent();

        config(['datacite.test_mode' => false]);
        $this->postJson("{$url}/register")->assertOk();
        $this->postJson("{$url}/update-metadata")->assertOk()->assertJsonPath('updated', true);
        foreach (['POST', 'PUT'] as $method) {
            [$request] = Http::recorded(fn (Request $request): bool => $request->method() === $method)->sole();
            expect($request['data']['attributes']['subjects'])->toEqual($subjects)
                ->and($request['data']['attributes']['descriptions'])->toEqual($descriptions);
        }
        expect($sample->subjects()->count())->toBe($existing ? 2 : 0);
    })->with(['new import' => [false, 'Borehole'], 'older import' => [true, 'Borehole'], 'core section' => [false, 'Core Section']])
        ->with(['no other subjects' => false, 'existing subjects' => true]);

    test('a dashboard upload keeps its collection date and obtains the publication year only on confirmed registration', function () {
        Queue::swap(Queue::getFacadeRoot()->queue);
        Storage::fake('local');
        foreach (['TitleType', 'ResourceType', 'DateType', 'IdentifierType'] as $name) {
            $this->seed($name.'Seeder');
        }
        $this->travelTo(Carbon::parse('2031-02-01 12:00:00'));
        $file = UploadedFile::fake()->createWithContent('samples.csv', "igsn|name|collection_start_date|publicationYear\nSAMPLE123|Sample 123|2021-08-06|1999\n");
        uploadIgsnCsvAndReadResult($this->actingAs($this->user), ['file' => $file])
            ->assertOk()->assertJsonPath('created', 1);
        $sample = Resource::where('doi', 'SAMPLE123')->sole();
        expect($sample->publication_year)->toBeNull()->and($sample->dates()->sole()->start_date)->toBe('2021-08-06');
        LandingPage::factory()->create(['resource_id' => $sample->id, 'is_published' => false]);
        fakeIgsnMemberApi();
        $this->postJson("/igsns/{$sample->id}/update-metadata")->assertConflict();
        $this->postJson("/igsns/{$sample->id}/register")->assertOk();
        $sample->igsnMetadata()->update(['upload_status' => IgsnMetadata::STATUS_ERROR]);
        $this->postJson("/igsns/{$sample->id}/register")->assertConflict()->assertJsonPath('error', 'igsn_already_registered');
        $writes = Http::recorded(fn (Request $r): bool => in_array($r->method(), ['POST', 'PUT'], true));
        expect($writes->sole()[0]['data']['attributes']['publicationYear'])->toBe('2031')
            ->and($sample->fresh()->publication_year)->toBe(2031);
    });

    test('keeps the first IGSN write pending until DataCite confirms the submitted year', function (string $method, int|string|null $returnedYear) {
        $this->travelTo(Carbon::parse('2031-12-31 12:00:00'));
        $sample = createIgsnWithMetadata(['publication_year' => 1984], ['csv_filename' => 'legacy.csv']);
        LandingPage::factory()->create(['resource_id' => $sample->id, 'is_published' => false]);
        $remote = $method === 'PUT' ? dataCiteRecord($sample->doi, 'draft', 'igsn.repo') : null;
        Http::fake(function (Request $request) use ($sample, $method, $returnedYear, &$remote) {
            if ($request->method() === 'GET') {
                return $remote === null ? Http::response([], 404) : Http::response($remote);
            }
            if ($request->method() === 'HEAD') {
                return Http::response();
            }
            expect($request->method())->toBe($method)->and($request['data']['attributes']['publicationYear'])->toBe('2031');
            $remote = dataCiteRecord($sample->doi, 'findable', 'igsn.repo', $request['data']['attributes']);
            if ($returnedYear === null) {
                unset($remote['data']['attributes']['publicationYear']);
            } else {
                $remote['data']['attributes']['publicationYear'] = $returnedYear;
            }

            return Http::response($remote, $method === 'POST' ? 201 : 200);
        });

        Log::spy();
        $endpoint = "/igsns/{$sample->id}/register";
        $this->actingAs($this->user)->postJson($endpoint)->assertAccepted()->assertJsonPath('success', false)
            ->assertJsonPath('publication.status', 'pending_reconciliation')->assertJsonPath('publication.last_error_code', 'doi_publication_unconfirmed');
        $publication = $sample->latestDoiPublication()->firstOrFail();
        expect($publication->payload['data']['attributes']['publicationYear'])->toBe('2031')
            ->and($sample->fresh()->publication_year)->toBeNull()->and($sample->fresh()->hasConfirmedIgsnRegistration())->toBeFalse();

        $this->travelTo(Carbon::parse('2032-01-01 12:00:00'));
        $this->postJson($endpoint)->assertAccepted()->assertJsonPath('publication.status', 'pending_reconciliation');
        expect($sample->fresh()->publication_year)->toBeNull();
        $registrationActivity = fn (string $message, array $context = []): bool => ($context['activity']['action'] ?? null) === 'igsns.register';
        Log::shouldNotHaveReceived('info', $registrationActivity);
        $remote['data']['attributes']['publicationYear'] = 2031;
        $this->postJson($endpoint)->assertOk()->assertJsonPath('success', true);
        expect($sample->fresh()->publication_year)->toBe(2031)->and($publication->fresh()->status)->toBe('succeeded')
            ->and(Http::recorded(fn (Request $request): bool => in_array($request->method(), ['POST', 'PUT'], true)))->toHaveCount(1);
        Log::shouldHaveReceived('info')->withArgs($registrationActivity)->once();
    })->with([
        'POST omits the year' => ['POST', null], 'POST returns the collection year' => ['POST', 1984],
        'PUT omits the year' => ['PUT', null], 'PUT returns a different year' => ['PUT', '2030'],
        'PUT returns a malformed year' => ['PUT', '2031.0'],
    ]);

    test('reconciles an accepted first write after New Year using the year sent before the timeout', function (bool $legacyAttempt, bool $metadataChanged, array $unconfirmedAttributes = []) {
        $this->travelTo(Carbon::parse('2031-12-31 12:00:00'));
        $sample = createIgsnWithMetadata(['publication_year' => 1995], ['csv_filename' => $legacyAttempt ? null : 'historical.csv']);
        LandingPage::factory()->create(['resource_id' => $sample->id, 'is_published' => false]);
        $remote = null;
        Http::fake(function (Request $request) use ($sample, $legacyAttempt, &$remote) {
            if ($request->method() === 'GET') {
                return $remote === null ? Http::response([], 404) : Http::response($remote);
            }
            if ($request->method() === 'HEAD') {
                return Http::response();
            }
            expect($request->method())->toBe('POST')->and($request['data']['attributes']['publicationYear'])->toBe('2031')
                ->and($sample->fresh()->publication_year)->toBe($legacyAttempt ? 1995 : null);
            $remote = dataCiteRecord($sample->doi, 'findable', 'igsn.repo', $request['data']['attributes']);

            return Http::response([], 504);
        });
        $endpoint = "/igsns/{$sample->id}/register";
        $this->actingAs($this->user)->postJson($endpoint)->assertAccepted()->assertJsonPath('success', false);
        $publication = $sample->latestDoiPublication()->firstOrFail();
        $sentPayload = $publication->payload;
        expect($sentPayload['data']['attributes']['publicationYear'])->toBe('2031');
        if ($legacyAttempt) {
            // Recreate a pre-fix journal whose approval still includes the imported collection year.
            $sample->igsnMetadata()->update(['csv_filename' => 'historical.csv']);
            $remote['data']['attributes']['publicationYear'] = (int) $sentPayload['data']['attributes']['publicationYear'];
        }
        if ($metadataChanged) {
            $sample->titles()->update(['value' => 'Edited since registration']);
        }
        expect($sample->fresh()->publication_year)->toBe($legacyAttempt ? 1995 : null);
        $this->travelTo(Carbon::parse('2032-01-01 12:00:00'));
        if ($unconfirmedAttributes !== []) {
            $accepted = $remote;
            $remote['data']['attributes'] = array_replace($accepted['data']['attributes'], $unconfirmedAttributes);
            $this->postJson($endpoint)->assertAccepted()->assertJsonPath('publication.status', 'pending_reconciliation');
            expect($sample->fresh()->publication_year)->toBeNull()->and($publication->fresh()->payload)->toBe($sentPayload);
            $remote = $accepted;
        }
        $this->postJson($endpoint)->assertStatus($metadataChanged ? 202 : 200);
        expect($sample->fresh()->publication_year)->toBe($metadataChanged ? null : 2031)
            ->and($publication->fresh()->payload)->toBe($sentPayload)
            ->and(Http::recorded(fn (Request $r): bool => in_array($r->method(), ['POST', 'PUT'], true)))->toHaveCount(1);
    })->with([
        'current import' => [false, false], 'pre-fix journal' => [true, false], 'outdated approval' => [true, true],
        'DataCite reports the collection year' => [true, false, ['publicationYear' => 1995]],
        'DataCite returns no year' => [true, false, ['publicationYear' => null]],
        'DataCite returns a malformed year' => [true, false, ['publicationYear' => '2031.0']],
    ]);

    test('reconciliation preserves the year of a stored legacy request that DataCite already accepted', function () {
        $this->travelTo(Carbon::parse('2032-01-01 12:00:00'));
        $sample = createIgsnWithMetadata(['publication_year' => 1995], ['csv_filename' => 'historical.csv']);
        LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
        $attributes = app(DataCiteProfileResourceService::class)->registrationAttributes($sample);
        $target = url('/datasets/'.$sample->id);
        $sent = [...$attributes, 'publicationYear' => '1995', 'url' => $target, 'event' => 'publish'];
        $journal = $sample->latestDoiPublication()->create([
            'uuid' => (string) Str::uuid(), 'operation' => 'igsn_publication', 'status' => 'pending_reconciliation', 'attempts' => 1,
            'test_mode' => false, 'endpoint' => 'https://api.datacite.org', 'repository' => 'igsn.repo', 'prefix' => '10.60510',
            'doi' => $sample->doi, 'target_url' => $target, 'metadata_hash' => hash('sha256', json_encode($attributes, JSON_THROW_ON_ERROR)),
            'payload' => ['data' => ['type' => 'dois', 'attributes' => $sent]],
        ]);
        $record = dataCiteRecord($sample->doi, 'findable', 'igsn.repo', [...$sent, 'publicationYear' => 1995]);
        Http::fake(fn (Request $request) => $request->method() === 'HEAD' ? Http::response() : Http::response($record));

        $this->actingAs($this->user)->postJson("/igsns/{$sample->id}/register")->assertOk()->assertJsonPath('success', true);
        expect($sample->fresh()->publication_year)->toBe(1995)->and($journal->fresh()->status)->toBe('succeeded')
            ->and($journal->fresh()->payload['data']['attributes']['publicationYear'])->toBe('1995');
        Http::assertNotSent(fn (Request $request): bool => in_array($request->method(), ['POST', 'PUT'], true));
    });

    test('uses the year at the first write when the landing page check crosses New Year', function () {
        $this->travelTo(Carbon::parse('2031-12-31 12:00:00'));
        $sample = createIgsnWithMetadata(['publication_year' => null]);
        LandingPage::factory()->create(['resource_id' => $sample->id, 'is_published' => false]);
        Http::fake(function (Request $request) use ($sample) {
            if ($request->method() === 'GET') {
                return Http::response([], 404);
            }
            if ($request->method() === 'HEAD') {
                $this->travelTo(Carbon::parse('2032-01-01 12:00:00'));

                return Http::response();
            }
            expect($request['data']['attributes']['publicationYear'])->toBe('2032')
                ->and($sample->fresh()->publication_year)->toBeNull();

            return Http::response(dataCiteRecord($sample->doi, 'findable', 'igsn.repo', [...$request['data']['attributes'], 'publicationYear' => 2032]));
        });
        $this->actingAs($this->user)->postJson("/igsns/{$sample->id}/register")->assertOk();
        expect($sample->fresh()->publication_year)->toBe(2032);
    });

    test('a previously registered CSV sample keeps its verified remote year and status on update failure', function () {
        $sample = createIgsnWithMetadata(['publication_year' => 1984], ['csv_filename' => 'legacy.csv']);
        LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
        Http::fake(function (Request $r) use ($sample) {
            if ($r->method() === 'GET') {
                return Http::response(dataCiteRecord($sample->doi, 'registered', 'igsn.repo', ['publicationYear' => 2017]));
            }
            expect($r->method())->toBe('PUT')->and($r['data']['attributes']['publicationYear'])->toBe('2017');

            return Http::response([], 422);
        });
        $this->actingAs($this->user)->postJson("/igsns/{$sample->id}/register")->assertConflict();
        Http::assertNotSent(fn (Request $r): bool => $r->method() !== 'GET');
        Log::spy();
        $this->postJson("/igsns/{$sample->id}/update-metadata")->assertUnprocessable();
        Log::shouldNotHaveReceived('info', fn (string $message, array $context = []): bool => ($context['activity']['action'] ?? null) === 'igsns.update-metadata');
        $this->postJson("/igsns/{$sample->id}/register")->assertConflict();
        expect($sample->fresh()->publication_year)->toBe(2017)->and($sample->fresh()->igsnMetadata->isRegistered())->toBeTrue();
    });

    test('audits a successful IGSN metadata update or its offline preview', function (bool $simulation, string $verb) {
        config(['datacite.test_mode' => $simulation]);
        $sample = createIgsnWithMetadata(['doi' => '10.60510/audit'], ['upload_status' => IgsnMetadata::STATUS_REGISTERED]);
        LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
        fakeIgsnMemberApi([$sample->doi => 'findable']);
        Log::spy();

        $this->actingAs($this->user)->postJson("/igsns/{$sample->id}/update-metadata")
            ->assertOk()->assertJsonPath('mode', $simulation ? 'simulation' : 'production');
        Log::shouldHaveReceived('info')->withArgs(fn (string $message, array $context = []): bool => ($context['activity']['action'] ?? null) === 'igsns.update-metadata'
            && $context['activity']['actor']['id'] === $this->user->id && $context['activity']['subject']['id'] === $sample->id
            && $context['activity']['test_mode'] === $simulation && str_contains($message, "{$verb} IGSN #{$sample->id}"))->once();
    })->with(['production' => [false, 'updated DataCite metadata for'], 'simulation' => [true, 'previewed a DataCite metadata update for']]);

    test('an offline legacy metadata preview rejects an unconfirmed publication year', function (array $overrides) {
        config(['datacite.test_mode' => true]);
        $sample = createIgsnWithMetadata(['publication_year' => 1984], ['csv_filename' => 'legacy.csv', 'upload_status' => IgsnMetadata::STATUS_REGISTERED]);
        LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
        if ($overrides !== []) {
            $sample->igsnMetadata->publication_check = array_replace([
                'doi' => $sample->doi, 'state' => 'registered', 'environment' => 'production', 'owned' => true, 'publication_year' => 2017,
            ], $overrides);
            $sample->igsnMetadata->save();
        }
        Http::fake();

        $this->actingAs($this->user)->postJson("/igsns/{$sample->id}/update-metadata")
            ->assertUnprocessable()->assertJsonPath('error', 'igsn_publication_year_unconfirmed');
        expect(IgsnRegistrationRun::count())->toBe(0)->and($sample->fresh()->publication_year)->toBe(1984);
        Http::assertNothingSent();
    })->with([
        'no observation' => [[]], 'older inventory without year' => [['publication_year' => null]],
        'another DOI' => [['doi' => '10.60510/other']], 'another repository' => [['owned' => false]],
        'test environment' => [['environment' => 'test']], 'draft DOI' => [['state' => 'draft']],
    ]);

    test('the offline legacy metadata preview and subsequent PUT use the publication year verified by the inventory', function () {
        $sample = createIgsnWithMetadata(['publication_year' => 1984], ['csv_filename' => 'legacy.csv']);
        LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
        $record = dataCiteRecord($sample->doi, 'registered', 'igsn.repo', ['publicationYear' => 2017]);
        Http::fake(fn () => Http::response($record));
        $inventory = app(IgsnPublicationCheckService::class);
        $check = $inventory->observe($sample);
        expect($inventory->apply($sample->id, $check))->toBeTrue();
        Http::assertSentCount(1);

        config(['datacite.test_mode' => true]);
        $endpoint = "/igsns/{$sample->id}/update-metadata";
        $id = $this->actingAs($this->user)->postJson($endpoint)->assertOk()->json('run.id');
        $item = IgsnRegistrationRun::findOrFail($id)->items()->sole();
        $payload = $this->getJson("/igsns/batch-register/{$id}/items/{$item->id}/preview")->assertOk()
            ->assertJsonPath('payload.data.attributes.publicationYear', '2017')->json('payload');
        expect($sample->fresh()->publication_year)->toBe(1984);
        Http::assertSentCount(1);

        config(['datacite.test_mode' => false]);
        $this->postJson($endpoint)->assertOk()->assertJsonPath('updated', true);
        Http::assertSent(fn (Request $request): bool => $request->method() === 'PUT' && $request->data() == $payload);
        $sample->refresh();
        expect($sample->publication_year)->toBe(2017)->and($sample->igsnMetadata->publication_check['result'])->toBe($check['result'])
            ->and($sample->igsnMetadata->publication_check['checked_at'])->toBe($check['checked_at']);
    });

    test('a changed DataCite year invalidates stored legacy metadata previews before display or confirmation', function () {
        config(['datacite.test_mode' => true]);
        $sample = createIgsnWithMetadata(['publication_year' => 1984], ['csv_filename' => 'legacy.csv']);
        LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
        $check = ['doi' => $sample->doi, 'state' => 'registered', 'owned' => true, 'environment' => 'production', 'result' => 'not_findable'];
        $sample->igsnMetadata->recordPublicationCheck($check + ['publication_year' => 2017]);
        $sample->igsnMetadata->save();
        Http::fake();
        $id = $this->actingAs($this->user)->postJson("/igsns/{$sample->id}/update-metadata")->assertOk()->json('run.id');
        $item = IgsnRegistrationRun::findOrFail($id)->items()->sole();
        $base = "/igsns/batch-register/{$id}";
        $sample->igsnMetadata->recordPublicationCheck($check + ['publication_year' => 2018]);
        $sample->igsnMetadata->save();

        $this->getJson("{$base}/items/{$item->id}/preview")->assertConflict();
        $this->getJson("{$base}/items/{$item->id}/preview/core.xml")->assertConflict();
        $this->postJson("{$base}/confirm-preview")->assertOk()->assertJsonPath('run.failed', 1);
        expect($sample->fresh()->publication_year)->toBe(1984);
        Http::assertNothingSent();
    });

    test('an owned unpublished DOI is assigned only once its sample is registered', function (string $state, string $uploadStatus, bool $assigned) {
        $sample = createIgsnWithMetadata([], ['csv_filename' => 'legacy.csv']);
        $sample->igsnMetadata->recordPublicationCheck([
            'doi' => $sample->doi, 'state' => $state, 'owned' => true, 'environment' => 'production', 'result' => 'not_findable',
        ]);
        // Recording a draft resets the status, so a registered sample was registered after the check.
        $sample->igsnMetadata->upload_status = $uploadStatus;
        // An earlier publication must not outweigh the current draft or missing state.
        $sample->setRelation('successfulDoiPublications', collect([(new ResourceDoiPublication)->forceFill(['doi' => $sample->doi])]));

        expect($sample->assignedIgsnDoi())->toBe($assigned ? $sample->doi : null);
    })->with([
        'unregistered draft' => ['draft', IgsnMetadata::STATUS_UPLOADED, false],
        'unregistered missing' => ['missing', IgsnMetadata::STATUS_UPLOADED, false],
        'registered draft' => ['draft', IgsnMetadata::STATUS_REGISTERED, true],
        'registered missing' => ['missing', IgsnMetadata::STATUS_REGISTERED, true],
    ]);

    test('discovering an assigned CSV handle exposes its verified DOI and public metadata on reload', function (string $storedPageIdentifier) {
        $doi = '10.60510/sample123';
        $sample = createIgsnWithMetadata(['doi' => 'SAMPLE123', 'publication_year' => 1984], ['csv_filename' => 'legacy.csv']);
        $page = LandingPage::factory()->published()->withDoi($storedPageIdentifier)->create(['resource_id' => $sample->id]);
        Http::fake(fn () => Http::response(dataCiteRecord($doi, 'findable', 'igsn.repo', ['publicationYear' => 2017])));
        expect($sample->assignedIgsnDoi())->toBeNull();

        $this->actingAs($this->user)->postJson("/igsns/{$sample->id}/register")
            ->assertConflict()->assertJsonPath('error', 'igsn_already_registered');
        $sample->refresh();
        expect($sample->assignedIgsnDoi())->toBe($doi)->and($sample->publication_year)->toBe(2017)
            ->and($sample->publicStatus())->not->toBe('published')
            ->and(app(LandingPageCslItemMapperService::class)->map($sample)['DOI'])->toBe($doi);
        $path = $page->fresh()->getPublicPath();
        $this->get($path)->assertOk()->assertInertia(fn ($props) => $props->where('resource.doi', $doi));
        $this->getJson($path.'/metadata/datacite.json')->assertOk()->assertJsonPath('data.attributes.doi', $doi);
        $this->get($path.'/metadata/igsn-core-2.0.xml')->assertOk()->assertSee($doi);
        $this->get('/igsns')->assertInertia(fn ($props) => $props->where('igsns.0.registration_operation', 'update'));
        Http::assertNotSent(fn (Request $request): bool => $request->method() !== 'GET');
    })->with(['SAMPLE123', '10.60510/sample123']);

    test('a draft registered by another writer before the publish PUT is skipped', function () {
        $sample = createIgsnWithMetadata(['publication_year' => null]);
        LandingPage::factory()->create(['resource_id' => $sample->id, 'is_published' => false]);
        $lookups = 0;
        Http::fake(function (Request $r) use ($sample, &$lookups) {
            if ($r->method() === 'HEAD') {
                return Http::response();
            }
            expect($r->method())->toBe('GET');

            return Http::response(dataCiteRecord($sample->doi, ++$lookups === 1 ? 'draft' : 'findable', 'igsn.repo', ['publicationYear' => 2025]));
        });
        $this->actingAs($this->user)->postJson("/igsns/{$sample->id}/register")
            ->assertConflict()->assertJsonPath('error', 'igsn_already_registered');
        expect($sample->fresh()->publication_year)->toBe(2025)->and($sample->fresh()->igsnMetadata->isRegistered())->toBeTrue();
        Http::assertNotSent(fn (Request $r): bool => in_array($r->method(), ['POST', 'PUT'], true));
    });

    test('a historical metadata update requires a valid publication year from DataCite', function () {
        $sample = createIgsnWithMetadata(['publication_year' => 1984], ['csv_filename' => 'legacy.csv', 'upload_status' => IgsnMetadata::STATUS_REGISTERED]);
        LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
        Http::fake(fn () => Http::response(dataCiteRecord($sample->doi, 'findable', 'igsn.repo', ['publicationYear' => 'unknown'])));

        $this->actingAs($this->user)->postJson("/igsns/{$sample->id}/update-metadata")
            ->assertStatus(503)->assertJsonPath('error', 'igsn_publication_year_unconfirmed');
        expect($sample->fresh()->publication_year)->toBe(1984)->and($sample->fresh()->igsnMetadata->isRegistered())->toBeTrue();
        Http::assertNotSent(fn (Request $r): bool => $r->method() !== 'GET');
    });

    test('rejects registration without landing page', function () {
        $resource = createIgsnWithMetadata(['publication_year' => 1995], ['csv_filename' => 'legacy.csv']);
        // No landing page

        $response = $this->actingAs($this->user)
            ->postJson("/igsns/{$resource->id}/register");

        $response->assertStatus(422)
            ->assertJson([
                'error' => 'Landing page required',
            ]);
        expect($resource->fresh()->publication_year)->toBeNull();
    });

    test('rejects single registration while the IGSN is queued in an active batch run', function () {
        $resource = createIgsnWithMetadata();
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);
        Http::fake();

        $this->actingAs($this->user)
            ->postJson('/igsns/batch-register', ['ids' => [$resource->id]])
            ->assertAccepted();

        $this->actingAs($this->user)
            ->postJson("/igsns/{$resource->id}/register")
            ->assertConflict()
            ->assertJsonPath('error', 'Registration already queued');

        expect($resource->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_UPLOADED);
        Http::assertNothingSent();
    });

    test('rejects single registration while the shared resource lock is held', function () {
        $resource = createIgsnWithMetadata();
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);
        Http::fake();
        $lock = app(IgsnRegistrationExclusionService::class)->resourceLock($resource->id);
        expect($lock->get())->toBeTrue();

        try {
            $this->actingAs($this->user)
                ->postJson("/igsns/{$resource->id}/register")
                ->assertConflict()
                ->assertJsonPath('error', 'Registration in progress');
        } finally {
            $lock->release();
        }

        expect($resource->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_UPLOADED);
        Http::assertNothingSent();
    });

    test('updates metadata for already-registered IGSN', function () {
        $resource = createIgsnWithMetadata(
            ['publication_year' => 2020],
            ['upload_status' => IgsnMetadata::STATUS_REGISTERED],
        );
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        fakeIgsnMemberApi([$resource->doi => 'findable']);

        $response = $this->actingAs($this->user)
            ->postJson("/igsns/{$resource->id}/update-metadata");

        $response->assertOk()
            ->assertJson([
                'success' => true,
                'updated' => true,
            ]);

        // Verify PUT was used instead of POST
        Http::assertSent(function ($request) {
            return $request->method() === 'PUT';
        });

        // publicationYear must NOT be overwritten for already-registered IGSNs
        $resource->refresh();
        expect($resource->publication_year)->toBe(2020);
    });

    test('marks IGSN as error on API failure', function () {
        $resource = createIgsnWithMetadata();
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        Http::fake(fn (Request $request) => match ($request->method()) {
            'GET' => Http::response([], 404),
            'HEAD' => Http::response('', 200),
            default => Http::response(['errors' => [['title' => 'Bad Request']]], 400),
        });

        $response = $this->actingAs($this->user)
            ->postJson("/igsns/{$resource->id}/register");

        // DataCite 400 maps to 400 (client error preserved)
        $response->assertStatus(400);
        $response->assertJson([
            'error' => 'DataCite API error',
            'message' => 'Bad Request',
        ]);

        $resource->refresh();
        expect($resource->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_ERROR);
        expect($resource->igsnMetadata->upload_error_message)->not->toBeNull();
    });

    test('keeps the previous IGSN state when verification is retryable', function (string $missingEvidence, string $status): void {
        $previousError = $status === IgsnMetadata::STATUS_ERROR ? 'An earlier registration failed.' : null;
        $resource = createIgsnWithMetadata(['publication_year' => 2020], [
            'upload_status' => $status,
            'upload_error_message' => $previousError,
        ]);
        $registered = $status === IgsnMetadata::STATUS_REGISTERED;
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $registered]);
        $record = dataCiteRecord($resource->doi);
        data_forget($record, $missingEvidence);
        $verificationUnavailable = true;
        Http::fake(function () use ($record, &$verificationUnavailable) {
            return $verificationUnavailable ? Http::response($record) : null;
        });

        $action = $registered ? 'update-metadata' : 'register';
        $this->actingAs($this->user)->postJson("/igsns/{$resource->id}/{$action}")
            ->assertStatus(503)
            ->assertJsonPath('error', 'doi_verification_unavailable')
            ->assertJsonPath('message', 'DataCite did not confirm the DOI identity, repository and state. No publication can be inferred.');

        $resource->refresh();
        expect($resource->igsnMetadata->upload_status)->toBe($status)
            ->and($resource->igsnMetadata->upload_error_message)->toBe($previousError)
            ->and($resource->publication_year)->toBe(2020);
        Http::assertSentCount(1);
        Http::assertNotSent(fn (Request $request) => $request->method() !== 'GET');

        $verificationUnavailable = false;
        fakeIgsnMemberApi($registered ? [$resource->doi => 'findable'] : []);
        $this->postJson("/igsns/{$resource->id}/{$action}")
            ->assertOk()->assertJsonPath('updated', $registered);
        expect($resource->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_REGISTERED);
    })->with(['data.id', 'data.attributes.state', 'data.relationships.client.data.id'])
        ->with([IgsnMetadata::STATUS_UPLOADED, IgsnMetadata::STATUS_REGISTERED, IgsnMetadata::STATUS_ERROR]);

    test('registration actions require an owned production observation for the selected DOI', function (array $observation, bool $confirmed): void {
        $sample = createIgsnWithMetadata(['doi' => 'SAMPLE123'], ['csv_filename' => 'samples.csv']);
        $sample->igsnMetadata->publication_check = $observation + ['doi' => '10.60510/SAMPLE123', 'state' => 'findable', 'environment' => 'production'];
        $sample->igsnMetadata->save();
        LandingPage::factory()->published()->create(['resource_id' => $sample->id]);
        Http::fake();

        expect($sample->hasConfirmedIgsnRegistration())->toBe($confirmed);
        $this->actingAs($this->user)->get('/igsns')->assertInertia(fn ($props) => $props
            ->where('igsns.0.registration_operation', $confirmed ? 'update' : 'register'));
        $this->postJson('/igsns/registration-plan', ['ids' => [$sample->id]])->assertOk()
            ->assertJsonPath('plan.already_registered', (int) $confirmed)->assertJsonPath('plan.total', (int) ! $confirmed);
        if (! $confirmed) {
            $this->postJson("/igsns/{$sample->id}/update-metadata")->assertConflict()->assertJsonPath('error', 'igsn_registration_required');
        }
        Http::assertNothingSent();
    })->with([
        'foreign findable' => [['owned' => false], false], 'foreign registered' => [['owned' => false, 'state' => 'registered'], false],
        'unknown ownership' => [[], false], 'test environment' => [['owned' => true, 'environment' => 'test'], false],
        'another DOI' => [['owned' => true, 'doi' => '10.60510/other'], false], 'draft' => [['owned' => true, 'state' => 'draft'], false],
        'owned findable' => [['owned' => true], true], 'owned registered' => [['owned' => true, 'state' => 'registered'], true],
    ]);

    test('returns a definitive verification failure for a foreign IGSN repository', function (string $status): void {
        $resource = createIgsnWithMetadata([], ['upload_status' => $status]);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $status === IgsnMetadata::STATUS_REGISTERED]);
        Http::fake(fn () => Http::response(dataCiteRecord($resource->doi, repository: 'foreign.repo')));

        $action = $status === IgsnMetadata::STATUS_REGISTERED ? 'update-metadata' : 'register';
        $this->actingAs($this->user)->postJson("/igsns/{$resource->id}/{$action}")
            ->assertUnprocessable()
            ->assertJsonPath('error', 'doi_repository_mismatch')
            ->assertJsonPath('message', 'This DOI belongs to another DataCite repository.');

        $resource->refresh();
        expect($resource->igsnMetadata->upload_status)->toBe($status === IgsnMetadata::STATUS_REGISTERED ? $status : IgsnMetadata::STATUS_ERROR)
            ->and($resource->igsnMetadata->upload_error_message)->toBe('This DOI belongs to another DataCite repository.');
        Http::assertSentCount(1);
        Http::assertNotSent(fn (Request $request) => $request->method() !== 'GET');
    })->with([IgsnMetadata::STATUS_UPLOADED, IgsnMetadata::STATUS_REGISTERED]);

    test('allows retrying IGSN publication after a temporarily unreachable landing page', function (): void {
        $resource = createIgsnWithMetadata(['publication_year' => 2020], ['csv_filename' => 'older.csv']);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => false]);
        $targetUnavailable = true;
        Http::fake(function (Request $request) use (&$targetUnavailable) {
            return $targetUnavailable ? Http::response([], $request->method() === 'HEAD' ? 503 : 404) : null;
        });

        $this->actingAs($this->user)->postJson("/igsns/{$resource->id}/register")
            ->assertStatus(503)
            ->assertJsonPath('error', 'doi_target_unreachable')
            ->assertJsonPath('message', 'The approved landing page is not publicly reachable. DOI publication has not been sent.');

        $resource->refresh();
        expect($resource->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_UPLOADED)
            ->and($resource->igsnMetadata->upload_error_message)->toBeNull()
            ->and($resource->publication_year)->toBeNull()
            ->and($resource->landingPage->is_published)->toBeTrue();
        Http::assertSent(fn (Request $request) => $request->method() === 'HEAD');
        Http::assertNotSent(fn (Request $request) => in_array($request->method(), ['POST', 'PUT'], true));

        $targetUnavailable = false;
        fakeIgsnMemberApi();
        $this->postJson("/igsns/{$resource->id}/register")->assertOk()->assertJsonPath('updated', false);
        expect($resource->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_REGISTERED);
    });

    test('does not persist publicationYear on API failure', function () {
        $resource = createIgsnWithMetadata(['publication_year' => 2020], ['csv_filename' => 'older.csv']);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        Http::fake(fn (Request $request) => match ($request->method()) {
            'GET' => Http::response([], 404),
            'HEAD' => Http::response('', 200),
            default => Http::response(['errors' => [['title' => 'Bad Request']]], 400),
        });

        $this->actingAs($this->user)
            ->postJson("/igsns/{$resource->id}/register");

        $resource->refresh();
        expect($resource->publication_year)->toBeNull();
    });

    test('returns 404 for non-IGSN resource', function () {
        $resource = Resource::factory()->create();
        // No igsnMetadata

        $response = $this->actingAs($this->user)
            ->postJson("/igsns/{$resource->id}/register");

        $response->assertStatus(404);
    });

    test('allows beginners to register IGSNs in test mode', function () {
        $beginner = User::factory()->beginner()->create();
        $resource = createIgsnWithMetadata();
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        config(['datacite.test_mode' => false]);

        fakeIgsnMemberApi();

        $response = $this->actingAs($beginner)
            ->postJson("/igsns/{$resource->id}/register");

        $response->assertOk()->assertJsonPath('mode', 'simulation')->assertJsonPath('run.is_simulation', true);
        Http::assertNothingSent();
        expect($resource->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_UPLOADED);
    });
});

// ============================================================================
// Controller: BatchIgsnRegistrationController@register
// ============================================================================

describe('BatchIgsnRegistrationController@register', function () {
    test('batch registers multiple IGSNs successfully', function () {
        $resource1 = createIgsnWithMetadata(['doi' => '10.60510/BATCH-001']);
        $resource2 = createIgsnWithMetadata(['doi' => '10.60510/BATCH-002']);
        LandingPage::factory()->create(['resource_id' => $resource1->id]);
        LandingPage::factory()->create(['resource_id' => $resource2->id]);

        fakeIgsnMemberApi();

        $response = $this->actingAs($this->user)
            ->postJson('/igsns/batch-register', [
                'ids' => [$resource1->id, $resource2->id],
            ]);

        $response->assertAccepted()
            ->assertJsonPath('run.total', 2)
            ->assertJsonPath('run.status', 'queued');

        Queue::assertPushedOn('datacite', ProcessIgsnRegistrationRunJob::class);
        Http::assertNothingSent();
    });

    test('reports failures for IGSNs without landing pages', function () {
        $resource1 = createIgsnWithMetadata(['doi' => '10.60510/LP-YES']);
        $resource2 = createIgsnWithMetadata(['doi' => '10.60510/LP-NO']);
        LandingPage::factory()->create(['resource_id' => $resource1->id]);
        // resource2 has no landing page

        fakeIgsnMemberApi();

        $response = $this->actingAs($this->user)
            ->postJson('/igsns/batch-register', [
                'ids' => [$resource1->id, $resource2->id],
            ]);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors('ids.1');

        expect(IgsnRegistrationRun::query()->count())->toBe(0);
        Http::assertNothingSent();
    });

    test('sets publicationYear for newly registered IGSNs', function () {
        $resource = createIgsnWithMetadata(['doi' => '10.60510/YEAR-001', 'publication_year' => 2020]);
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        fakeIgsnMemberApi();

        $this->actingAs($this->user)
            ->postJson('/igsns/batch-register', ['ids' => [$resource->id]])
            ->assertAccepted()
            ->assertJsonPath('run.total', 1);

        $resource->refresh();
        expect($resource->publication_year)->toBe(2020);
    });

    test('preserves publicationYear for already-registered IGSNs in batch', function () {
        $resource = createIgsnWithMetadata(
            ['doi' => '10.60510/YEAR-002', 'publication_year' => 2020],
            ['upload_status' => IgsnMetadata::STATUS_REGISTERED],
        );
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        fakeIgsnMemberApi();

        $this->actingAs($this->user)
            ->postJson('/igsns/batch-register', ['ids' => [$resource->id]])
            ->assertAccepted()
            ->assertJsonPath('run.total', 1);

        $resource->refresh();
        expect($resource->publication_year)->toBe(2020);
    });

    test('validates request requires ids', function () {
        $response = $this->actingAs($this->user)
            ->postJson('/igsns/batch-register', []);

        $response->assertStatus(422);
    });

    test('isolates failures from successes in batch', function () {
        $resource1 = createIgsnWithMetadata(['doi' => '10.60510/OK-001']);
        $resource2 = createIgsnWithMetadata(['doi' => '10.99999/BAD-PREFIX']);
        LandingPage::factory()->create(['resource_id' => $resource1->id]);
        LandingPage::factory()->create(['resource_id' => $resource2->id]);

        fakeIgsnMemberApi();

        $response = $this->actingAs($this->user)
            ->postJson('/igsns/batch-register', [
                'ids' => [$resource1->id, $resource2->id],
            ]);

        $response->assertAccepted()
            ->assertJsonPath('run.total', 2);

        expect($resource1->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_UPLOADED)
            ->and($resource2->fresh()->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_UPLOADED);
        Http::assertNothingSent();
    });

    test('allows beginners to batch register IGSNs in test mode', function () {
        $beginner = User::factory()->beginner()->create();
        $resource = createIgsnWithMetadata();
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        config(['datacite.test_mode' => false]);

        fakeIgsnMemberApi();

        $response = $this->actingAs($beginner)
            ->postJson('/igsns/batch-register', ['ids' => [$resource->id]]);

        $response->assertAccepted()
            ->assertJsonPath('run.test_mode', true)
            ->assertJsonPath('run.is_simulation', true);

        Http::assertNothingSent();

        $resource->refresh();
        expect($resource->igsnMetadata->upload_status)->toBe(IgsnMetadata::STATUS_UPLOADED);
    });
});

// ============================================================================
// IgsnController: transformResource includes has_landing_page
// ============================================================================

describe('IgsnController@index includes has_landing_page', function () {
    test('uses the resource-specific creator snapshot for the collector', function () {
        $resource = createIgsnWithMetadata();
        $resource->creators()->delete();
        $person = Person::factory()->create([
            'given_name' => 'Philipp',
            'family_name' => 'Sommer',
        ]);
        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $resource->id,
            'position' => 1,
            'name_snapshot' => 'Sommer, Philipp S.',
            'given_name_snapshot' => 'Philipp S.',
            'family_name_snapshot' => 'Sommer',
        ]);

        $response = $this->actingAs($this->user)->get('/igsns');

        $response->assertOk();
        $igsn = collect($response->original->getData()['page']['props']['igsns'])
            ->firstWhere('id', $resource->id);
        expect($igsn['collector'])->toBe('Sommer, Philipp S.');
    });

    test('returns has_landing_page true when landing page exists', function () {
        $resource = createIgsnWithMetadata();
        LandingPage::factory()->create(['resource_id' => $resource->id, 'is_published' => $resource->igsnMetadata?->isRegistered() ?? false]);

        $response = $this->actingAs($this->user)
            ->get('/igsns');

        $response->assertOk();
        $igsns = $response->original->getData()['page']['props']['igsns'];
        $igsn = collect($igsns)->firstWhere('id', $resource->id);
        expect($igsn['has_landing_page'])->toBeTrue();
    });

    test('returns has_landing_page false when no landing page', function () {
        $resource = createIgsnWithMetadata();
        // No landing page

        $response = $this->actingAs($this->user)
            ->get('/igsns');

        $response->assertOk();
        $igsns = $response->original->getData()['page']['props']['igsns'];
        $igsn = collect($igsns)->firstWhere('id', $resource->id);
        expect($igsn['has_landing_page'])->toBeFalse();
    });
});

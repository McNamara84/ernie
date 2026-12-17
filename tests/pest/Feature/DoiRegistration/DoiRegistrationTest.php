<?php

use App\Enums\UserRole;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\Curation\CurationService;
use App\Services\ResourceCacheService;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\URL;

use function Pest\Laravel\actingAs;
use function Pest\Laravel\withoutVite;

require_once __DIR__.'/../../Support/DataCitePublicationFixtures.php';

beforeEach(function () {
    withoutVite();
    config(['app.url' => 'https://ernie.example']);
    URL::forceRootUrl('https://ernie.example');
    URL::forceScheme('https');

    config([
        'datacite.test_mode' => true,
        'datacite.test.username' => 'TEST.USER',
        'datacite.test.client_id' => 'test.repo',
        'datacite.test.password' => 'test-password',
        'datacite.test.endpoint' => 'https://api.test.datacite.org',
        'datacite.test.prefixes' => ['10.83279', '10.83186', '10.83114'],
        'datacite.production.username' => 'PROD.USER',
        'datacite.production.password' => 'prod-password',
        'datacite.production.endpoint' => 'https://api.datacite.org',
        'datacite.production.prefixes' => ['10.5880', '10.26026', '10.14470'],
    ]);

    $this->user = User::factory()->create(['role' => UserRole::CURATOR]);
    $this->resource = Resource::factory()->create([
        'doi' => null, // Explicitly set DOI to null for registration tests
        'created_by_user_id' => $this->user->id,
        'updated_by_user_id' => $this->user->id,
    ]);
    completeDataCiteFixture($this->resource);
});

test('doi registration requires authentication', function () {
    $response = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.83279',
    ]);

    $response->assertRedirect(route('login'));
});

test('doi registration requires a landing page', function () {
    actingAs($this->user);

    $response = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.83279',
    ]);

    $response->assertStatus(422);
    $response->assertJson([
        'error' => 'Landing page required',
    ]);
});

test('doi registration validates prefix against allowed list in test mode', function () {
    actingAs($this->user);

    // Create landing page
    LandingPage::factory()->create([
        'resource_id' => $this->resource->id,
        'is_published' => false,
    ]);

    config(['datacite.test_mode' => true]);

    $response = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.5880', // Production prefix, not allowed in test mode
    ]);

    $response->assertSessionHasErrors('prefix');
});

test('doi registration validates prefix against allowed list in production mode', function () {
    actingAs($this->user);

    LandingPage::factory()->create([
        'resource_id' => $this->resource->id,
        'is_published' => false,
    ]);

    config(['datacite.test_mode' => false]);

    $response = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.83279', // Test prefix, not allowed in production mode
    ]);

    $response->assertSessionHasErrors('prefix');
});

test('doi registration succeeds with valid data for new doi', function () {
    actingAs($this->user);
    app(CurationService::class)->start($this->resource, $this->user);

    LandingPage::factory()->create([
        'resource_id' => $this->resource->id,
        'is_published' => false,
    ]);

    // Mock DataCite API response - use wildcard to catch any request
    Http::fake([
        'https://ernie.example/*' => Http::response('', 200),
        '*datacite.org/*' => Http::response([
            'data' => [
                'id' => '10.83279/test-12345',
                'type' => 'dois',
                'relationships' => ['client' => ['data' => ['id' => 'test.repo']]],
                'attributes' => [
                    'doi' => '10.83279/test-12345',
                    'state' => 'findable',
                    'url' => url('/datasets/'.$this->resource->id),
                ],
            ],
        ], 201),
    ]);

    $response = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.83279',
    ]);

    $response->assertOk();
    $response->assertJson([
        'success' => true,
        'doi' => '10.83279/test-12345',
        'publishedRecordCounts' => [
            'resources' => 1,
            'igsns' => 0,
            'total' => 1,
        ],
    ]);

    // Verify DOI was saved to database
    $this->resource->refresh();
    $issuedDate = $this->resource->dates()->whereHas('dateType', function ($q) {
        $q->whereRaw('LOWER(slug) = ?', ['issued']);
    })->first();

    expect($this->resource->doi)->toBe('10.83279/test-12345')
        ->and($this->resource->registrationEvidence()->where('environment', 'test')->value('state'))->toBe('findable')
        ->and($issuedDate)->not->toBeNull()
        ->and($issuedDate->date_value)->toBe($issuedDate->created_at->toDateString());
});

test('new doi registration returns a freshly invalidated published inventory count', function () {
    actingAs($this->user);

    $datasetType = ResourceType::firstOrCreate(['slug' => 'dataset'], ['name' => 'Dataset']);
    $this->resource->update(['resource_type_id' => $datasetType->id]);
    LandingPage::factory()->for($this->resource)->published()->withoutDoi()->create();

    expect(app(ResourceCacheService::class)->getPublishedResourceCounts())->toBe([
        'resources' => 0,
        'igsns' => 0,
        'total' => 0,
    ]);

    Http::fake([
        'https://ernie.example/*' => Http::response('', 200),
        '*datacite.org/*' => Http::response([
            'data' => [
                'id' => '10.83279/published-test',
                'type' => 'dois',
                'relationships' => ['client' => ['data' => ['id' => 'test.repo']]],
                'attributes' => [
                    'doi' => '10.83279/published-test',
                    'state' => 'findable',
                    'url' => url('/datasets/'.$this->resource->id),
                ],
            ],
        ], 201),
    ]);

    $response = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.83279',
    ]);

    $response->assertOk()->assertJsonPath('publishedRecordCounts', [
        'resources' => 1,
        'igsns' => 0,
        'total' => 1,
    ]);
});

test('new doi registration remains successful when the optional published inventory count fails', function () {
    actingAs($this->user);

    LandingPage::factory()->for($this->resource)->published()->withoutDoi()->create();

    Http::fake([
        'https://ernie.example/*' => Http::response('', 200),
        '*datacite.org/*' => Http::response([
            'data' => [
                'id' => '10.83279/count-failure',
                'type' => 'dois',
                'relationships' => ['client' => ['data' => ['id' => 'test.repo']]],
                'attributes' => [
                    'doi' => '10.83279/count-failure',
                    'state' => 'findable',
                    'url' => url('/datasets/'.$this->resource->id),
                ],
            ],
        ], 201),
    ]);

    $cacheService = Mockery::mock(ResourceCacheService::class)->shouldIgnoreMissing();
    $cacheService->shouldReceive('getPublishedResourceCounts')
        ->once()
        ->andThrow(new RuntimeException('Published count unavailable'));
    $this->app->instance(ResourceCacheService::class, $cacheService);

    $response = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.83279',
    ]);

    $response->assertOk()
        ->assertJson([
            'success' => true,
            'doi' => '10.83279/count-failure',
            'updated' => false,
        ])
        ->assertJsonMissingPath('publishedRecordCounts');

    expect($this->resource->refresh()->doi)->toBe('10.83279/count-failure');
});

test('doi registration updates metadata for existing doi', function () {
    actingAs($this->user);

    // Set existing DOI
    $this->resource->update(['doi' => '10.83279/existing-doi']);

    LandingPage::factory()->create([
        'resource_id' => $this->resource->id,
        'is_published' => true,
    ]);

    // Mock DataCite API response for update - use wildcard
    Http::fake([
        'https://ernie.example/*' => Http::response('', 200),
        '*datacite.org/*' => Http::response([
            'data' => [
                'id' => '10.83279/existing-doi',
                'type' => 'dois',
                'relationships' => ['client' => ['data' => ['id' => 'test.repo']]],
                'attributes' => [
                    'doi' => '10.83279/existing-doi',
                    'state' => 'findable',
                    'url' => url('/datasets/'.$this->resource->id),
                ],
            ],
        ], 200),
    ]);

    $response = $this->post(route('resources.update-datacite-metadata', ['resource' => $this->resource->id]), [
        'prefix' => '10.83279',
    ]);

    $response->assertOk();
    $response->assertJson([
        'success' => true,
        'updated' => true,
    ]);
    $response->assertJsonMissing(['publishedRecordCounts']);
    $issuedDate = $this->resource->dates()->whereHas('dateType', function ($q) {
        $q->whereRaw('LOWER(slug) = ?', ['issued']);
    })->first();

    expect($response->json('message'))->toContain('metadata updated')
        ->and($issuedDate)->toBeNull();
});

test('doi registration allows metadata update without a prefix', function () {
    actingAs($this->user);

    $this->resource->update(['doi' => '10.83279/existing-doi']);

    LandingPage::factory()->create([
        'resource_id' => $this->resource->id,
        'is_published' => true,
    ]);

    Http::fake([
        'https://ernie.example/*' => Http::response('', 200),
        '*datacite.org/*' => Http::response([
            'data' => [
                'id' => '10.83279/existing-doi',
                'type' => 'dois',
                'relationships' => ['client' => ['data' => ['id' => 'test.repo']]],
                'attributes' => [
                    'doi' => '10.83279/existing-doi',
                    'state' => 'findable',
                    'url' => url('/datasets/'.$this->resource->id),
                ],
            ],
        ], 200),
    ]);

    // Modal submits prefix='' when a DOI already exists – validation must accept it.
    $response = $this->post(route('resources.update-datacite-metadata', ['resource' => $this->resource->id]), [
        'prefix' => '',
    ]);

    $response->assertOk();
    $response->assertJson([
        'success' => true,
        'updated' => true,
    ]);
});

test('returns the error and message when DataCite rejects DOI registration', function () {
    actingAs($this->user);

    LandingPage::factory()->create([
        'resource_id' => $this->resource->id,
        'is_published' => false,
    ]);

    // Mock DataCite API error response - use wildcard
    Http::fake([
        'https://ernie.example/*' => Http::response('', 200),
        '*datacite.org/*' => Http::response([
            'errors' => [
                [
                    'status' => '422',
                    'title' => 'Validation Error',
                    'detail' => 'Invalid metadata',
                ],
            ],
        ], 422),
    ]);

    $response = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.83279',
    ]);

    $response->assertStatus(422);
    $response->assertJsonStructure(['error', 'message']);
});

test('datacite prefixes endpoint returns correct prefixes in test mode', function () {
    actingAs($this->user);

    config([
        'datacite.test_mode' => true,
        'datacite.test.prefixes' => ['10.83279', '10.83186', '10.83114'],
        'datacite.production.prefixes' => ['10.5880', '10.26026', '10.14470'],
    ]);

    $response = $this->get('/api/datacite/prefixes');

    $response->assertOk();
    $response->assertJson([
        'test' => ['10.83279', '10.83186', '10.83114'],
        'production' => ['10.5880', '10.26026', '10.14470'],
        'test_mode' => true,
    ]);
});

test('datacite prefixes endpoint returns correct prefixes in production mode', function () {
    actingAs($this->user);

    config([
        'datacite.test_mode' => false,
        'datacite.test.prefixes' => ['10.83279', '10.83186', '10.83114'],
        'datacite.production.prefixes' => ['10.5880', '10.26026', '10.14470'],
    ]);

    $response = $this->get('/api/datacite/prefixes');

    $response->assertOk();
    $response->assertJson([
        'test' => ['10.83279', '10.83186', '10.83114'],
        'production' => ['10.5880', '10.26026', '10.14470'],
        'test_mode' => false,
    ]);
});
test('datacite prefixes endpoint forces test mode for beginners when global production mode is enabled', function () {
    $beginner = User::factory()->create(['role' => UserRole::BEGINNER]);
    actingAs($beginner);

    config([
        'datacite.test_mode' => false,
        'datacite.test.prefixes' => ['10.83279', '10.83186', '10.83114'],
        'datacite.production.prefixes' => ['10.5880', '10.26026', '10.14470'],
    ]);

    $response = $this->get('/api/datacite/prefixes');

    $response->assertOk();
    $response->assertJson([
        'test' => ['10.83279', '10.83186', '10.83114'],
        'production' => ['10.5880', '10.26026', '10.14470'],
        'test_mode' => true,
    ]);
});

test('beginner doi registration uses test prefixes even when global production mode is enabled', function () {
    $beginner = User::factory()->create(['role' => UserRole::BEGINNER]);
    actingAs($beginner);

    config(['datacite.test_mode' => false]);

    LandingPage::factory()->create([
        'resource_id' => $this->resource->id,
        'is_published' => false,
    ]);

    $productionPrefixResponse = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.5880',
    ]);

    $productionPrefixResponse->assertSessionHasErrors('prefix');

    Http::fake([
        'https://ernie.example/*' => Http::response('', 200),
        '*datacite.org/*' => Http::response([
            'data' => [
                'id' => '10.83279/beginner-training',
                'type' => 'dois',
                'relationships' => ['client' => ['data' => ['id' => 'test.repo']]],
                'attributes' => [
                    'doi' => '10.83279/beginner-training',
                    'state' => 'findable',
                    'url' => url('/datasets/'.$this->resource->id),
                ],
            ],
        ], 201),
    ]);

    $testPrefixResponse = $this->post(route('resources.publish-doi', ['resource' => $this->resource->id]), [
        'confirm_publication' => true,
        'prefix' => '10.83279',
    ]);

    $testPrefixResponse->assertOk();
    $testPrefixResponse->assertJson([
        'success' => true,
        'mode' => 'test',
        'doi' => '10.83279/beginner-training',
    ]);
});

test('datacite prefixes endpoint requires authentication', function () {
    $response = $this->get('/api/datacite/prefixes');

    $response->assertRedirect(route('login'));
});

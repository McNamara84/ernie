<?php

use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Storage;

use function Pest\Laravel\getJson;

beforeEach(function () {
    config(['services.ernie.api_key' => 'test-api-key']);
    Storage::fake();
    // Clear cache to ensure each test starts fresh
    Cache::flush();
});

function createTestPlatformsVocabularyFile(): void
{
    $testData = [
        'lastUpdated' => '2025-10-08 12:13:45',
        'data' => [
            [
                'id' => 'https://gcmd.earthdata.nasa.gov/kms/concept/test-platform-id',
                'text' => 'Test Platform',
                'language' => 'en',
                'scheme' => 'NASA/GCMD Earth Science Keywords',
                'schemeURI' => 'https://gcmd.earthdata.nasa.gov/kms/concepts/concept_scheme/platforms',
                'description' => 'Test platform description',
                'children' => [
                    [
                        'id' => 'https://gcmd.earthdata.nasa.gov/kms/concept/test-platform-child-id',
                        'text' => 'Child Platform',
                        'language' => 'en',
                        'scheme' => 'NASA/GCMD Earth Science Keywords',
                        'schemeURI' => 'https://gcmd.earthdata.nasa.gov/kms/concepts/concept_scheme/platforms',
                        'description' => 'Child platform description',
                        'children' => [],
                    ],
                ],
            ],
        ],
    ];

    Storage::put('gcmd-platforms.json', json_encode($testData));
}

it('returns GCMD Platforms vocabulary', function () {
    createTestPlatformsVocabularyFile();

    $response = getJson('/api/v1/vocabularies/gcmd-platforms', ['X-API-Key' => 'test-api-key'])
        ->assertOk()
        ->assertJsonStructure([
            'lastUpdated',
            'data' => [
                '*' => [
                    'id',
                    'text',
                    'language',
                    'scheme',
                    'schemeURI',
                    'description',
                    'children',
                ],
            ],
        ]);

    expect($response->json('lastUpdated'))->toBe('2025-10-08 12:13:45');
    expect($response->json('data.0.text'))->toBe('Test Platform');
    expect($response->json('data.0.children.0.text'))->toBe('Child Platform');
});

it('serves the editor vocabulary in the background without replacing its session return URL', function () {
    createTestPlatformsVocabularyFile();

    $this->actingAs(User::factory()->groupLeader()->create())
        ->withSession(['_previous.url' => route('data-editor-settings')])
        ->get(route('vocabularies.gcmd-platforms'), ['X-Requested-With' => 'XMLHttpRequest'])
        ->assertOk()
        ->assertJsonPath('data.0.text', 'Test Platform')
        ->assertHeaderMissing('X-Inertia')
        ->assertSessionHas('_previous.url', route('data-editor-settings'));
});

it('returns 404 when platforms file does not exist', function () {
    getJson('/api/v1/vocabularies/gcmd-platforms', ['X-API-Key' => 'test-api-key'])
        ->assertStatus(404)
        ->assertJson([
            'error' => 'Vocabulary file not found. Please run: php artisan get-gcmd-platforms',
        ]);
});

it('rejects platforms requests without an API key when one is configured', function () {
    createTestPlatformsVocabularyFile();

    getJson('/api/v1/vocabularies/gcmd-platforms')
        ->assertStatus(401)
        ->assertJson(['message' => 'Invalid API key.']);
});

it('rejects platforms requests with an invalid API key', function () {
    createTestPlatformsVocabularyFile();

    getJson('/api/v1/vocabularies/gcmd-platforms', ['X-API-Key' => 'wrong-key'])
        ->assertStatus(401)
        ->assertJson(['message' => 'Invalid API key.']);
});

it('allows platforms requests with a valid API key header', function () {
    createTestPlatformsVocabularyFile();

    $response = getJson('/api/v1/vocabularies/gcmd-platforms', ['X-API-Key' => 'test-api-key'])
        ->assertOk();

    expect($response->json('data.0.text'))->toBe('Test Platform');
});

it('rejects API keys in query parameters for security', function () {
    createTestPlatformsVocabularyFile();

    // API keys in query params are rejected as they can leak via logs and Referer headers
    getJson('/api/v1/vocabularies/gcmd-platforms?api_key=test-api-key')
        ->assertStatus(401)
        ->assertJson(['message' => 'Invalid API key.']);
});

it('rejects platforms requests when no API key is configured on server', function () {
    createTestPlatformsVocabularyFile();

    config(['services.ernie.api_key' => null]);

    getJson('/api/v1/vocabularies/gcmd-platforms')
        ->assertStatus(401)
        ->assertJson(['message' => 'API key not configured.']);
});

<?php

use App\Enums\UserRole;
use App\Models\DateType;
use App\Models\DescriptionType;
use App\Models\Language;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\ThesaurusSetting;
use App\Models\TitleType;
use App\Models\User;
use App\Services\ThesaurusStatusService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

beforeEach(function () {
    // Seed thesaurus settings
    ThesaurusSetting::create([
        'type' => ThesaurusSetting::TYPE_SCIENCE_KEYWORDS,
        'display_name' => 'Science Keywords',
        'is_active' => true,
        'is_elmo_active' => true,
    ]);
    ThesaurusSetting::create([
        'type' => ThesaurusSetting::TYPE_PLATFORMS,
        'display_name' => 'Platforms',
        'is_active' => true,
        'is_elmo_active' => false,
    ]);
    ThesaurusSetting::create([
        'type' => ThesaurusSetting::TYPE_INSTRUMENTS,
        'display_name' => 'Instruments',
        'is_active' => false,
        'is_elmo_active' => true,
    ]);
});

describe('ThesaurusSettingsController', function () {
    test('a NASA KMS outage returns the GCMD check error', function () {
        Http::fake(fn () => Http::response('', 503));

        $this->actingAs(User::factory()->admin()->create())
            ->postJson('/thesauri/science_keywords/check')
            ->assertStatus(503)
            ->assertExactJson(['error' => 'Failed to check remote status: Failed to fetch from NASA KMS API: HTTP 503']);
    });

    test('guests cannot access thesaurus settings', function () {
        $this->get('/thesauri')
            ->assertRedirect('/login');
    });

    test('non-admin users cannot access thesaurus settings', function () {
        $user = User::factory()->create(['role' => UserRole::CURATOR]);

        $this->actingAs($user)
            ->get('/thesauri')
            ->assertForbidden();
    });

    test('admins can list thesauri', function () {
        $admin = User::factory()->admin()->create();

        $this->actingAs($admin)
            ->getJson('/thesauri')
            ->assertOk()
            ->assertJsonCount(10)
            ->assertJsonFragment([
                'type' => 'science_keywords',
                'displayName' => 'Science Keywords',
                'isActive' => true,
                'isElmoActive' => true,
            ])
            ->assertJsonFragment([
                'type' => ThesaurusSetting::TYPE_SIMPLE_LITHOLOGY,
                'displayName' => 'CGI Simple Lithology',
                'isActive' => false,
                'isElmoActive' => false,
            ]);
    });

    test('only admins can trigger thesaurus updates', function () {
        $curator = User::factory()->create(['role' => UserRole::CURATOR]);

        $this->actingAs($curator)
            ->postJson('/thesauri/science_keywords/update')
            ->assertForbidden();
    });

    test('admins can trigger thesaurus updates', function () {
        $admin = User::factory()->admin()->create();

        $this->actingAs($admin)
            ->postJson('/thesauri/science_keywords/update')
            ->assertOk()
            ->assertJsonStructure(['jobId', 'message']);
    });

    test('MSL update checks expose version and change reason fields', function () {
        $status = Mockery::mock(ThesaurusStatusService::class);
        $status->shouldReceive('compareWithRemote')->once()->andReturn([
            'localCount' => 119,
            'remoteCount' => 119,
            'updateAvailable' => true,
            'lastUpdated' => '2026-07-20T12:00:00+00:00',
            'localVersion' => '1.1',
            'remoteVersion' => '1.2',
            'localSha' => 'old-sha',
            'remoteSha' => 'new-sha',
            'updateReason' => 'new_version',
        ]);
        $this->app->instance(ThesaurusStatusService::class, $status);
        $admin = User::factory()->admin()->create();

        $this->actingAs($admin)
            ->postJson('/thesauri/msl_laboratories/check')
            ->assertOk()
            ->assertJson([
                'type' => 'msl_laboratories',
                'localCount' => 119,
                'remoteCount' => 119,
                'updateAvailable' => true,
                'localVersion' => '1.1',
                'remoteVersion' => '1.2',
                'reason' => 'new_version',
            ]);
    });

    test('offers an update for an ICS file with entries that are not time units although the source has fewer entries', function (array $names, bool $outdated) {
        Storage::fake();
        $ics = 'http://resource.geosciml.org/classifier/ics/ischart/';
        Storage::put('chronostrat-timescale.json', json_encode([
            'lastUpdated' => '2026-03-09T00:00:00Z',
            'data' => array_map(fn (string $name): array => ['id' => $ics.$name, 'children' => []], $names),
        ], JSON_THROW_ON_ERROR));
        Http::fake(['vocabs.ardc.edu.au/*' => Http::response(['result' => ['items' => [
            ['_about' => $ics.'Phanerozoic', 'prefLabel' => ['_value' => 'Phanerozoic', '_lang' => 'en'], 'notation' => 'a1.1'],
            ['_about' => $ics.'Precambrian', 'prefLabel' => ['_value' => 'Precambrian', '_lang' => 'en'], 'notation' => 'a2'],
            ['_about' => $ics.'Present', 'prefLabel' => ['_value' => 'The Present', '_lang' => 'en']],
        ]]])]);
        $setting = ThesaurusSetting::firstOrCreate(['type' => ThesaurusSetting::TYPE_CHRONOSTRAT], ['display_name' => 'ICS Chronostratigraphy']);

        expect(app(ThesaurusStatusService::class)->getSettingsStatus($setting)['hasNonTimeUnits'])->toBe($outdated);
        Http::assertNothingSent();

        $this->actingAs(User::factory()->admin()->create())
            ->postJson('/thesauri/chronostratigraphy/check')
            ->assertOk()
            ->assertJson([
                'localCount' => count($names),
                'remoteCount' => 2,
                'updateAvailable' => $outdated,
                'reason' => $outdated ? 'non_time_units' : null,
            ]);
    })->with([
        'file from before the filter' => [['Phanerozoic', 'Precambrian', 'Present'], true],
        'only time units' => [['Phanerozoic', 'Precambrian'], false],
    ]);

    test('admins can poll update status', function () {
        $admin = User::factory()->admin()->create();
        $jobId = Str::uuid()->toString();

        Cache::put("thesaurus_update:{$jobId}", [
            'status' => 'running',
            'thesaurusType' => 'science_keywords',
        ], now()->addHour());

        $this->actingAs($admin)
            ->getJson("/thesauri/update-status/{$jobId}")
            ->assertOk()
            ->assertJsonFragment(['status' => 'running'])->assertJsonMissingPath('conceptCount');
    });

    test('polling returns 404 for unknown job', function () {
        $admin = User::factory()->admin()->create();
        $unknownJobId = Str::uuid()->toString();

        $this->actingAs($admin)
            ->getJson("/thesauri/update-status/{$unknownJobId}")
            ->assertNotFound();
    });

    test('returns the published thesaurus metadata when a cached job completes', function () {
        Storage::fake();
        $setting = ThesaurusSetting::where('type', 'platforms')->firstOrFail();
        Storage::put($setting->getFilePath(), json_encode(['data' => [['id' => 'a'], ['id' => 'b']], 'lastUpdated' => '2026-11-29']));
        $jobId = (string) Str::uuid();
        Cache::put("thesaurus_update:{$jobId}", ['status' => 'completed', 'thesaurusType' => 'platforms', 'progress' => 'Done']);
        $this->actingAs(User::factory()->admin()->create())->getJson("/thesauri/update-status/{$jobId}")
            ->assertOk()->assertJson(['exists' => true, 'conceptCount' => 2, 'lastUpdated' => '2026-11-29', 'version' => null, 'sourceSha' => null]);
    });

    test('returns the local vocabulary state after saving a thesaurus version', function (string $version, bool $retained) {
        Storage::fake();
        $setting = ThesaurusSetting::updateOrCreate(['type' => ThesaurusSetting::TYPE_ANALYTICAL_METHODS], ['display_name' => 'Analytical Methods', 'version' => '1-4']);
        Storage::put($setting->getFilePath(), json_encode(['data' => [['id' => 'a']], 'lastUpdated' => '2026-11-29']));
        $this->actingAs(User::factory()->admin()->create())->patchJson('/thesauri/analytical_methods/version', ['version' => $version])
            ->assertOk()->assertJson([
                'version' => $version, 'exists' => $retained, 'conceptCount' => $retained ? 1 : 0,
                'lastUpdated' => $retained ? '2026-11-29' : null, 'sourceSha' => null,
            ]);
    })->with([['1-4', true], ['1-5', false]]);

    test('updateVersion rejects unauthorised users via route middleware', function () {
        // Regression guard: the /thesauri/{type}/version endpoint is gated by
        // the `can:manage-thesauri` route middleware, NOT by the controller or
        // FormRequest. The middleware throws AuthorizationException, which
        // Laravel renders as `{ "message": "This action is unauthorized." }`
        // with HTTP 403. The Gate::denies block that lived in the original
        // controller before the FormRequest migration was unreachable dead
        // code (the middleware always preempted it) — this test pins the
        // actual public contract so the FormRequest migration cannot silently
        // drift from it.
        $curator = User::factory()->create(['role' => UserRole::CURATOR]);

        $this->actingAs($curator)
            ->patchJson('/thesauri/'.ThesaurusSetting::TYPE_SCIENCE_KEYWORDS.'/version', ['version' => '2024-2'])
            ->assertStatus(403)
            ->assertJsonPath('message', 'This action is unauthorized.');
    });
});

describe('VocabularyController with Thesaurus Settings', function () {
    test('returns 404 when thesaurus is disabled for ERNIE', function () {
        Storage::fake();
        Storage::put('gcmd-instruments.json', json_encode(['data' => []]));

        $user = User::factory()->create();

        // Instruments is disabled for ERNIE (is_active = false)
        $this->actingAs($user)
            ->getJson('/vocabularies/gcmd-instruments')
            ->assertNotFound()
            ->assertJsonFragment(['error' => 'Thesaurus is disabled']);
    });

    test('returns vocabulary when thesaurus is enabled for ERNIE', function () {
        Storage::fake();
        Storage::put('gcmd-science-keywords.json', json_encode([
            'data' => [['id' => '1', 'text' => 'Earth Science']],
        ]));

        $user = User::factory()->create();

        // Science Keywords is enabled for ERNIE (is_active = true)
        $this->actingAs($user)
            ->getJson('/vocabularies/gcmd-science-keywords')
            ->assertOk()
            ->assertJsonFragment(['text' => 'Earth Science']);
    });

    test('thesauri-availability endpoint returns correct status', function () {
        $this->getJson('/api/v1/vocabularies/thesauri-availability')
            ->assertOk()
            ->assertJson([
                'science_keywords' => ['available' => true, 'displayName' => 'Science Keywords'],
                'platforms' => ['available' => true, 'displayName' => 'Platforms'],
                'instruments' => ['available' => false, 'displayName' => 'Instruments'],
            ]);
    });

    test('thesauri-availability endpoint returns is_elmo_active for ELMO requests', function () {
        Config::set('services.ernie.api_key', 'test-api-key');

        $this->withHeaders(['X-API-Key' => 'test-api-key'])
            ->getJson('/api/v1/elmo/vocabularies/thesauri-availability')
            ->assertOk()
            ->assertJson([
                'science_keywords' => ['available' => true],
                'platforms' => ['available' => false],
                'instruments' => ['available' => true],
            ]);
    });

    test('ELMO requests check is_elmo_active instead of is_active', function () {
        Storage::fake();
        Storage::put('gcmd-instruments.json', json_encode([
            'data' => [['id' => '1', 'text' => 'Spectrometer']],
        ]));

        // Configure ELMO API key for test
        Config::set('services.ernie.api_key', 'test-api-key');

        // Instruments: is_active = false, is_elmo_active = true
        // ELMO request should succeed
        $this->withHeaders(['X-API-Key' => 'test-api-key'])
            ->getJson('/api/v1/vocabularies/gcmd-instruments')
            ->assertOk();
    });

    test('ELMO requests fail when is_elmo_active is false', function () {
        Storage::fake();
        Storage::put('gcmd-platforms.json', json_encode(['data' => []]));

        // Configure ELMO API key for test
        Config::set('services.ernie.api_key', 'test-api-key');

        // Platforms: is_active = true, is_elmo_active = false
        // ELMO request should fail
        $this->withHeaders(['X-API-Key' => 'test-api-key'])
            ->getJson('/api/v1/vocabularies/gcmd-platforms')
            ->assertNotFound();
    });
});

describe('EditorSettings with Thesauri', function () {
    test('thesauri are included in editor settings page data', function () {
        $user = User::factory()->admin()->create();

        $this->actingAs($user);

        $response = $this->get(route('data-editor-settings'));

        $response->assertInertia(fn ($assert) => $assert
            ->has('thesauri', 10)
            ->where('thesauri', fn ($thesauri) => $thesauri->contains('type', 'science_keywords')
                && $thesauri->contains('type', 'chronostratigraphy')
                && $thesauri->contains('type', 'gemet')
                && $thesauri->contains('type', 'analytical_methods')
                && $thesauri->contains('type', 'euroscivoc')
                && $thesauri->contains('type', 'msl_laboratories')
                && $thesauri->contains('type', 'simple_lithology'))
        );
    });

    test('thesauri settings can be updated via editor settings', function () {
        // Create required test data for all mandatory fields
        $resourceType = ResourceType::create([
            'name' => 'Dataset',
            'slug' => 'Dataset',
            'is_active' => true,
            'is_elmo_active' => true,
        ]);
        $titleType = TitleType::firstOrCreate(
            ['slug' => 'MainTitle'],
            ['name' => 'Main Title', 'is_active' => true, 'is_elmo_active' => true]
        );
        $license = Right::create([
            'identifier' => 'CC-BY-4.0',
            'name' => 'CC BY 4.0',
            'is_active' => true,
            'is_elmo_active' => true,
        ]);
        $language = Language::create([
            'code' => 'en',
            'name' => 'English',
            'active' => true,
            'elmo_active' => true,
        ]);
        $dateType = DateType::create([
            'name' => 'Created',
            'slug' => 'Created',
            'is_active' => true,
        ]);
        $descType = DescriptionType::create([
            'name' => 'Abstract',
            'slug' => 'Abstract',
            'is_active' => true,
            'is_elmo_active' => true,
        ]);

        $user = User::factory()->admin()->create();

        $this->actingAs($user);

        $this->post(route('data-editor-settings.update'), [
            'resourceTypes' => [
                ['id' => $resourceType->id, 'name' => 'Dataset', 'active' => true, 'elmo_active' => true],
            ],
            'titleTypes' => [
                ['id' => $titleType->id, 'name' => 'Main Title', 'slug' => 'MainTitle', 'active' => true, 'elmo_active' => true],
            ],
            'licenses' => [
                ['id' => $license->id, 'active' => true, 'elmo_active' => true, 'excluded_resource_type_ids' => []],
            ],
            'languages' => [
                ['id' => $language->id, 'active' => true, 'elmo_active' => true],
            ],
            'dateTypes' => [
                ['id' => $dateType->id, 'active' => true],
            ],
            'descriptionTypes' => [
                ['id' => $descType->id, 'active' => true, 'elmo_active' => true],
            ],
            'thesauri' => [
                ['type' => 'science_keywords', 'isActive' => false, 'isElmoActive' => true],
                ['type' => 'platforms', 'isActive' => true, 'isElmoActive' => true],
                ['type' => 'instruments', 'isActive' => true, 'isElmoActive' => false],
                ['type' => 'msl_laboratories', 'isActive' => false, 'isElmoActive' => true],
            ],
        ])->assertRedirect();

        $this->assertDatabaseHas('thesaurus_settings', [
            'type' => 'science_keywords',
            'is_active' => false,
            'is_elmo_active' => true,
        ]);
        $this->assertDatabaseHas('thesaurus_settings', [
            'type' => 'platforms',
            'is_active' => true,
            'is_elmo_active' => true,
        ]);
        $this->assertDatabaseHas('thesaurus_settings', [
            'type' => 'instruments',
            'is_active' => true,
            'is_elmo_active' => false,
        ]);
        $this->assertDatabaseHas('thesaurus_settings', [
            'type' => 'msl_laboratories',
            'is_active' => false,
            'is_elmo_active' => true,
        ]);
    });
});

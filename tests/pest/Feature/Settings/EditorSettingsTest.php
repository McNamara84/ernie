<?php

use App\Models\DateType;
use App\Models\DescriptionType;
use App\Models\Language;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\Setting;
use App\Models\ThesaurusSetting;
use App\Models\TitleType;
use App\Models\User;
use App\Services\ThesaurusReviewReminderService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Storage;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\withoutVite;

uses(RefreshDatabase::class);

test('guests are redirected to login when accessing editor settings', function () {
    $this->get(route('data-editor-settings'))->assertRedirect(route('login'));
});

test('admin users can view editor settings page', function () {
    // Issue #379: Only Admin and Group Leader can access Editor Settings
    $user = User::factory()->admin()->create();
    // Remove any resource types seeded by migrations (e.g. DataCite 4.7 upgrade)
    ResourceType::query()->delete();
    ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true]);
    TitleType::create(['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true]);
    Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true]);
    Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    Setting::create(['key' => 'max_titles', 'value' => '99']);
    Setting::create(['key' => 'max_licenses', 'value' => '99']);
    $this->actingAs($user);
    withoutVite();
    $response = $this->get(route('data-editor-settings'))->assertOk();
    $response->assertInertia(fn (Assert $page) => $page
        ->component('data-editor-settings')
        ->has('resourceTypes', 1)
        ->has('titleTypes', 1)
        ->has('licenses', 1)
        ->has('languages', 1)
        // 1 dateType created in this test
        ->has('dateTypes', 1)
        ->missing('maxTitles')
        ->missing('maxLicenses')
    );
});

test('admin users can update resource and title types and settings', function (bool $reviewCompleted) {
    $this->freezeTime();
    // Issue #379: Only Admin and Group Leader can access Editor Settings
    $user = User::factory()->admin()->create();
    $type = ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true, 'is_elmo_active' => true]);
    $title = TitleType::create(['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true, 'is_elmo_active' => true]);
    $right = Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true, 'is_elmo_active' => true]);
    $language = Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    $dateType = DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    Setting::create(['key' => 'max_titles', 'value' => '5']);
    Setting::create(['key' => 'max_licenses', 'value' => '2']);
    $reminders = app(ThesaurusReviewReminderService::class);
    if ($reviewCompleted) {
        $reminders->complete($reminders->status()['period'], $user);
    }
    $reviewBeforeSave = $reminders->status();
    $this->actingAs($user);

    $descType = DescriptionType::create(['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true, 'is_elmo_active' => true]);
    $this->post(route('data-editor-settings.update'), [
        'resourceTypes' => [
            ['id' => $type->id, 'name' => 'Data Set', 'active' => false, 'elmo_active' => true],
        ],
        'titleTypes' => [
            ['id' => $title->id, 'name' => 'Main', 'slug' => 'main', 'active' => false, 'elmo_active' => true],
        ],
        'licenses' => [
            ['id' => $right->id, 'active' => false, 'elmo_active' => true, 'excluded_resource_type_ids' => []],
        ],
        'languages' => [
            ['id' => $language->id, 'active' => false, 'elmo_active' => true],
        ],
        'dateTypes' => [
            ['id' => $dateType->id, 'active' => false],
        ],
        'descriptionTypes' => [
            ['id' => $descType->id, 'active' => true, 'elmo_active' => true],
        ],
    ])->assertRedirect();

    $this->assertDatabaseHas('resource_types', [
        'id' => $type->id,
        'name' => 'Data Set',
        'is_active' => false,
        'is_elmo_active' => true,
    ]);
    $this->assertDatabaseHas('title_types', [
        'id' => $title->id,
        'name' => 'Main',
        'slug' => 'main',
        'is_active' => false,
        'is_elmo_active' => true,
    ]);
    $this->assertDatabaseHas('rights', [
        'id' => $right->id,
        'is_active' => false,
        'is_elmo_active' => true,
    ]);
    $this->assertDatabaseHas('languages', [
        'id' => $language->id,
        'active' => false,
        'elmo_active' => true,
    ]);
    $this->assertDatabaseHas('date_types', [
        'id' => $dateType->id,
        'is_active' => false,
    ]);
    expect(Setting::getValue('max_titles'))->toBe('5');
    expect(Setting::getValue('max_licenses'))->toBe('2');
    expect($reminders->status())->toBe($reviewBeforeSave);
})->with([false, true]);

test('group leaders return to editor settings after a vocabulary request', function (string $submittedName, bool $saved) {
    $this->actingAs(User::factory()->groupLeader()->create());
    $text = ResourceType::factory()->create([
        'name' => 'Text',
        'slug' => 'text',
        'is_active' => false,
        'is_elmo_active' => false,
        'is_elmo_msl_active' => true,
    ]);
    TitleType::factory()->create();
    Right::factory()->create();
    Language::factory()->create();
    DateType::factory()->create();
    DescriptionType::create(['name' => 'Abstract', 'slug' => 'Abstract']);

    $page = $this->get(route('data-editor-settings'))->assertOk()->viewData('page');
    $payload = Arr::only($page['props'], ['titleTypes', 'licenses', 'languages', 'dateTypes', 'descriptionTypes']);
    $payload['resourceTypes'] = [[
        'id' => $text->id,
        'name' => $submittedName,
        'active' => true,
        'elmo_active' => false,
        'elmo_msl_active' => true,
    ]];
    $headers = [
        'Accept' => 'text/html, application/xhtml+xml',
        'X-Inertia' => 'true',
        'X-Inertia-Version' => $page['version'],
        'X-Requested-With' => 'XMLHttpRequest',
    ];

    // The production referrer policy leaves the stale session URL as the only target for back().
    $redirect = $this->withSession(['_previous.url' => route('vocabularies.gcmd-platforms')])
        ->post(route('data-editor-settings.update'), $payload, $headers)
        ->assertRedirectToRoute('data-editor-settings');
    expect(session('success'))->toBe($saved ? 'Settings updated' : null);

    $settings = $this->get($redirect->headers->get('Location'), $headers)
        ->assertOk()
        ->assertHeader('X-Inertia', 'true')
        ->assertJsonPath('component', 'data-editor-settings');
    expect(array_keys($settings->json('props.errors')))->toBe($saved ? [] : ['resourceTypes.0.name']);
    expect($text->refresh()->is_active)->toBe($saved)
        ->and($text->is_elmo_active)->toBeFalse()
        ->and($text->is_elmo_msl_active)->toBeTrue();
})->with([
    'successful save' => ['Text', true],
    'validation error' => ['', false],
]);

test('legacy limit inputs are no longer validated or persisted', function () {
    // Issue #379: Only Admin and Group Leader can access Editor Settings
    $user = User::factory()->admin()->create();
    $type = ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true, 'is_elmo_active' => true]);
    // Use firstOrCreate since migration may have already created MainTitle
    $title = TitleType::firstOrCreate(
        ['slug' => 'MainTitle'],
        ['name' => 'Main Title', 'is_active' => true, 'is_elmo_active' => true]
    );
    $right = Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true, 'is_elmo_active' => true]);
    $language = Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    $dateType = DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    $descType = DescriptionType::create(['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true, 'is_elmo_active' => true]);
    $this->actingAs($user);

    $response = $this->from(route('data-editor-settings'))
        ->post(route('data-editor-settings.update'), [
            'resourceTypes' => [
                ['id' => $type->id, 'name' => 'Data Set', 'active' => true, 'elmo_active' => false],
            ],
            'titleTypes' => [
                ['id' => $title->id, 'name' => 'Main Title', 'slug' => 'main-title', 'active' => true, 'elmo_active' => false],
            ],
            'licenses' => [
                ['id' => $right->id, 'active' => true, 'elmo_active' => false, 'excluded_resource_type_ids' => []],
            ],
            'languages' => [
                ['id' => $language->id, 'active' => true, 'elmo_active' => false],
            ],
            'dateTypes' => [
                ['id' => $dateType->id, 'active' => true],
            ],
            'descriptionTypes' => [
                ['id' => $descType->id, 'active' => true, 'elmo_active' => true],
            ],
            'maxTitles' => 0,
            'maxLicenses' => 7,
        ]);

    $response->assertSessionDoesntHaveErrors(['maxTitles', 'maxLicenses'])
        ->assertRedirect();
    expect(Setting::whereIn('key', ['max_titles', 'max_licenses'])->exists())->toBeFalse();
});

test('thesaurus settings are auto-created when missing', function () {
    // Regression test: Ensure thesauri are automatically created if they don't exist
    // This fixes a bug where thesauri weren't displayed after the seeder wasn't run
    $user = User::factory()->admin()->create();
    ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true]);
    TitleType::create(['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true]);
    Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true]);
    Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    // Verify only migration-seeded settings exist initially.
    expect(ThesaurusSetting::count())->toBe(7);
    expect(ThesaurusSetting::where('type', ThesaurusSetting::TYPE_CHRONOSTRAT)->exists())->toBeTrue();
    expect(ThesaurusSetting::where('type', ThesaurusSetting::TYPE_GEMET)->exists())->toBeTrue();
    expect(ThesaurusSetting::where('type', ThesaurusSetting::TYPE_ANALYTICAL_METHODS)->exists())->toBeTrue();
    expect(ThesaurusSetting::where('type', ThesaurusSetting::TYPE_MSL_LABORATORIES)->exists())->toBeTrue();
    expect(ThesaurusSetting::where('type', ThesaurusSetting::TYPE_SIMPLE_LITHOLOGY)->exists())->toBeTrue();

    $this->actingAs($user);
    withoutVite();

    // Access the settings page - this should auto-create missing thesaurus settings
    $response = $this->get(route('data-editor-settings'))->assertOk();

    // Verify every centralized thesaurus definition now exists.
    expect(ThesaurusSetting::count())->toBe(10);

    $this->assertDatabaseHas('thesaurus_settings', [
        'type' => ThesaurusSetting::TYPE_SCIENCE_KEYWORDS,
        'display_name' => 'GCMD Science Keywords',
        'is_active' => true,
        'is_elmo_active' => true,
    ]);
    $this->assertDatabaseHas('thesaurus_settings', [
        'type' => ThesaurusSetting::TYPE_PLATFORMS,
        'display_name' => 'GCMD Platforms',
        'is_active' => true,
        'is_elmo_active' => true,
    ]);
    $this->assertDatabaseHas('thesaurus_settings', [
        'type' => ThesaurusSetting::TYPE_INSTRUMENTS,
        'display_name' => 'GCMD Instruments',
        'is_active' => true,
        'is_elmo_active' => true,
    ]);
    $this->assertDatabaseHas('thesaurus_settings', [
        'type' => ThesaurusSetting::TYPE_SIMPLE_LITHOLOGY,
        'display_name' => 'CGI Simple Lithology',
        'is_active' => false,
        'is_elmo_active' => false,
    ]);

    // Verify all thesauri are returned in the response.
    $response->assertInertia(fn (Assert $page) => $page
        ->component('data-editor-settings')
        ->has('thesauri', 10)
        ->where('thesauri', fn ($thesauri) => $thesauri->contains('type', ThesaurusSetting::TYPE_SCIENCE_KEYWORDS)
            && $thesauri->contains('type', ThesaurusSetting::TYPE_PLATFORMS)
            && $thesauri->contains('type', ThesaurusSetting::TYPE_INSTRUMENTS)
            && $thesauri->contains('type', ThesaurusSetting::TYPE_CHRONOSTRAT)
            && $thesauri->contains('type', ThesaurusSetting::TYPE_GEMET)
            && $thesauri->contains('type', ThesaurusSetting::TYPE_ANALYTICAL_METHODS)
            && $thesauri->contains('type', ThesaurusSetting::TYPE_EUROSCIVOC)
            && $thesauri->contains('type', ThesaurusSetting::TYPE_MSL_LABORATORIES)
            && $thesauri->contains('type', ThesaurusSetting::TYPE_SIMPLE_LITHOLOGY))
    );
});

test('MSL Laboratories displays the local wrapper version when the setting has none', function () {
    Storage::fake('local');
    Storage::put('msl-laboratories.json', json_encode([
        'version' => '1.1',
        'lastUpdated' => '2026-07-21T12:00:00+00:00',
        'total' => 1,
        'source' => [
            'repository' => 'UtrechtUniversity/msl_vocabularies',
            'ref' => 'main',
            'path' => 'vocabularies/labs/1.1/laboratories.json',
            'sha' => 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        ],
        'data' => [[
            'identifier' => 'lab-001',
            'name' => 'Rock Physics Lab',
            'display_name' => 'Rock Physics Lab — GFZ',
            'affiliation_name' => 'GFZ Helmholtz Centre',
            'affiliation_ror' => null,
            'scientific_domain' => 'Geosciences',
            'country' => 'Germany',
        ]],
    ], JSON_THROW_ON_ERROR));
    ThesaurusSetting::query()
        ->where('type', ThesaurusSetting::TYPE_MSL_LABORATORIES)
        ->update(['version' => null]);
    $user = User::factory()->admin()->create();

    $response = $this->actingAs($user)->get(route('data-editor-settings'))->assertOk();

    $response->assertInertia(fn (Assert $page) => $page
        ->where('thesauri', fn ($thesauri) => $thesauri
            ->contains(fn ($thesaurus) => $thesaurus['type'] === 'msl_laboratories'
                && $thesaurus['version'] === '1.1'))
    );

    $this->actingAs($user)
        ->getJson('/thesauri')
        ->assertOk()
        ->assertJsonFragment([
            'type' => 'msl_laboratories',
            'version' => '1.1',
        ]);
});

// Issue #365: Select / Deselect All in Editor Settings
// These tests verify the backend correctly handles bulk-toggled payloads (all active / all inactive).

test('admin can set all resource types to inactive at once', function () {
    $user = User::factory()->admin()->create();
    $rt1 = ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true, 'is_elmo_active' => true]);
    $rt2 = ResourceType::create(['name' => 'Collection', 'slug' => 'Collection', 'is_active' => true, 'is_elmo_active' => true]);
    $title = TitleType::create(['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true, 'is_elmo_active' => true]);
    $right = Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true, 'is_elmo_active' => true]);
    $language = Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    $dateType = DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    $this->actingAs($user);

    $descType = DescriptionType::create(['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true, 'is_elmo_active' => true]);
    $this->post(route('data-editor-settings.update'), [
        'resourceTypes' => [
            ['id' => $rt1->id, 'name' => 'Dataset', 'active' => false, 'elmo_active' => false],
            ['id' => $rt2->id, 'name' => 'Collection', 'active' => false, 'elmo_active' => false],
        ],
        'titleTypes' => [
            ['id' => $title->id, 'name' => 'Main Title', 'slug' => 'MainTitle', 'active' => true, 'elmo_active' => true],
        ],
        'licenses' => [
            ['id' => $right->id, 'active' => true, 'elmo_active' => true, 'excluded_resource_type_ids' => []],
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
    ])->assertSessionHasNoErrors()->assertRedirect();

    $this->assertDatabaseHas('resource_types', ['id' => $rt1->id, 'is_active' => false, 'is_elmo_active' => false]);
    $this->assertDatabaseHas('resource_types', ['id' => $rt2->id, 'is_active' => false, 'is_elmo_active' => false]);
});

test('admin can set all resource types to active at once', function () {
    $user = User::factory()->admin()->create();
    $rt1 = ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => false, 'is_elmo_active' => false]);
    $rt2 = ResourceType::create(['name' => 'Collection', 'slug' => 'Collection', 'is_active' => false, 'is_elmo_active' => false]);
    $title = TitleType::create(['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true, 'is_elmo_active' => true]);
    $right = Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true, 'is_elmo_active' => true]);
    $language = Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    $dateType = DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    $this->actingAs($user);

    $descType = DescriptionType::create(['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true, 'is_elmo_active' => true]);
    $this->post(route('data-editor-settings.update'), [
        'resourceTypes' => [
            ['id' => $rt1->id, 'name' => 'Dataset', 'active' => true, 'elmo_active' => true],
            ['id' => $rt2->id, 'name' => 'Collection', 'active' => true, 'elmo_active' => true],
        ],
        'titleTypes' => [
            ['id' => $title->id, 'name' => 'Main Title', 'slug' => 'MainTitle', 'active' => true, 'elmo_active' => true],
        ],
        'licenses' => [
            ['id' => $right->id, 'active' => true, 'elmo_active' => true, 'excluded_resource_type_ids' => []],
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
    ])->assertSessionHasNoErrors()->assertRedirect();

    $this->assertDatabaseHas('resource_types', ['id' => $rt1->id, 'is_active' => true, 'is_elmo_active' => true]);
    $this->assertDatabaseHas('resource_types', ['id' => $rt2->id, 'is_active' => true, 'is_elmo_active' => true]);
});

test('admin can set all licenses to inactive at once', function () {
    $user = User::factory()->admin()->create();
    $type = ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true, 'is_elmo_active' => true]);
    $title = TitleType::create(['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true, 'is_elmo_active' => true]);
    $lic1 = Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true, 'is_elmo_active' => true]);
    $lic2 = Right::create(['identifier' => 'CC0', 'name' => 'Public Domain', 'is_active' => true, 'is_elmo_active' => true]);
    $language = Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    $dateType = DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    $this->actingAs($user);

    $descType = DescriptionType::create(['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true, 'is_elmo_active' => true]);
    $this->post(route('data-editor-settings.update'), [
        'resourceTypes' => [
            ['id' => $type->id, 'name' => 'Dataset', 'active' => true, 'elmo_active' => true],
        ],
        'titleTypes' => [
            ['id' => $title->id, 'name' => 'Main Title', 'slug' => 'MainTitle', 'active' => true, 'elmo_active' => true],
        ],
        'licenses' => [
            ['id' => $lic1->id, 'active' => false, 'elmo_active' => false, 'excluded_resource_type_ids' => []],
            ['id' => $lic2->id, 'active' => false, 'elmo_active' => false, 'excluded_resource_type_ids' => []],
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
    ])->assertSessionHasNoErrors()->assertRedirect();

    $this->assertDatabaseHas('rights', ['id' => $lic1->id, 'is_active' => false, 'is_elmo_active' => false]);
    $this->assertDatabaseHas('rights', ['id' => $lic2->id, 'is_active' => false, 'is_elmo_active' => false]);
});

test('admin can set all languages to inactive at once', function () {
    $user = User::factory()->admin()->create();
    $type = ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true, 'is_elmo_active' => true]);
    $title = TitleType::create(['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true, 'is_elmo_active' => true]);
    $right = Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true, 'is_elmo_active' => true]);
    $lang1 = Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    $lang2 = Language::create(['code' => 'de', 'name' => 'German', 'active' => true, 'elmo_active' => true]);
    $dateType = DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    $this->actingAs($user);

    $descType = DescriptionType::create(['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true, 'is_elmo_active' => true]);
    $this->post(route('data-editor-settings.update'), [
        'resourceTypes' => [
            ['id' => $type->id, 'name' => 'Dataset', 'active' => true, 'elmo_active' => true],
        ],
        'titleTypes' => [
            ['id' => $title->id, 'name' => 'Main Title', 'slug' => 'MainTitle', 'active' => true, 'elmo_active' => true],
        ],
        'licenses' => [
            ['id' => $right->id, 'active' => true, 'elmo_active' => true, 'excluded_resource_type_ids' => []],
        ],
        'languages' => [
            ['id' => $lang1->id, 'active' => false, 'elmo_active' => false],
            ['id' => $lang2->id, 'active' => false, 'elmo_active' => false],
        ],
        'dateTypes' => [
            ['id' => $dateType->id, 'active' => true],
        ],
        'descriptionTypes' => [
            ['id' => $descType->id, 'active' => true, 'elmo_active' => true],
        ],
    ])->assertSessionHasNoErrors()->assertRedirect();

    $this->assertDatabaseHas('languages', ['id' => $lang1->id, 'active' => false, 'elmo_active' => false]);
    $this->assertDatabaseHas('languages', ['id' => $lang2->id, 'active' => false, 'elmo_active' => false]);
});

test('admin can set all title types to inactive at once', function () {
    $user = User::factory()->admin()->create();
    $type = ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true, 'is_elmo_active' => true]);
    $tt1 = TitleType::create(['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true, 'is_elmo_active' => true]);
    $tt2 = TitleType::create(['name' => 'Alternative', 'slug' => 'Alternative', 'is_active' => true, 'is_elmo_active' => true]);
    $right = Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true, 'is_elmo_active' => true]);
    $language = Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    $dateType = DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    $this->actingAs($user);

    $descType = DescriptionType::create(['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true, 'is_elmo_active' => true]);
    $this->post(route('data-editor-settings.update'), [
        'resourceTypes' => [
            ['id' => $type->id, 'name' => 'Dataset', 'active' => true, 'elmo_active' => true],
        ],
        'titleTypes' => [
            ['id' => $tt1->id, 'name' => 'Main Title', 'slug' => 'MainTitle', 'active' => false, 'elmo_active' => false],
            ['id' => $tt2->id, 'name' => 'Alternative', 'slug' => 'Alternative', 'active' => false, 'elmo_active' => false],
        ],
        'licenses' => [
            ['id' => $right->id, 'active' => true, 'elmo_active' => true, 'excluded_resource_type_ids' => []],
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
    ])->assertSessionHasNoErrors()->assertRedirect();

    $this->assertDatabaseHas('title_types', ['id' => $tt1->id, 'is_active' => false, 'is_elmo_active' => false]);
    $this->assertDatabaseHas('title_types', ['id' => $tt2->id, 'is_active' => false, 'is_elmo_active' => false]);
});

test('admin can set all date types to inactive at once', function () {
    $user = User::factory()->admin()->create();
    $type = ResourceType::create(['name' => 'Dataset', 'slug' => 'Dataset', 'is_active' => true, 'is_elmo_active' => true]);
    $title = TitleType::create(['name' => 'Main Title', 'slug' => 'MainTitle', 'is_active' => true, 'is_elmo_active' => true]);
    $right = Right::create(['identifier' => 'MIT', 'name' => 'MIT License', 'is_active' => true, 'is_elmo_active' => true]);
    $language = Language::create(['code' => 'en', 'name' => 'English', 'active' => true, 'elmo_active' => true]);
    $dt1 = DateType::create(['name' => 'Created', 'slug' => 'Created', 'is_active' => true]);
    $dt2 = DateType::create(['name' => 'Accepted', 'slug' => 'Accepted', 'is_active' => true]);
    $this->actingAs($user);

    $descType = DescriptionType::create(['name' => 'Abstract', 'slug' => 'Abstract', 'is_active' => true, 'is_elmo_active' => true]);
    $this->post(route('data-editor-settings.update'), [
        'resourceTypes' => [
            ['id' => $type->id, 'name' => 'Dataset', 'active' => true, 'elmo_active' => true],
        ],
        'titleTypes' => [
            ['id' => $title->id, 'name' => 'Main Title', 'slug' => 'MainTitle', 'active' => true, 'elmo_active' => true],
        ],
        'licenses' => [
            ['id' => $right->id, 'active' => true, 'elmo_active' => true, 'excluded_resource_type_ids' => []],
        ],
        'languages' => [
            ['id' => $language->id, 'active' => true, 'elmo_active' => true],
        ],
        'dateTypes' => [
            ['id' => $dt1->id, 'active' => false],
            ['id' => $dt2->id, 'active' => false],
        ],
        'descriptionTypes' => [
            ['id' => $descType->id, 'active' => true, 'elmo_active' => true],
        ],
    ])->assertSessionHasNoErrors()->assertRedirect();

    $this->assertDatabaseHas('date_types', ['id' => $dt1->id, 'is_active' => false]);
    $this->assertDatabaseHas('date_types', ['id' => $dt2->id, 'is_active' => false]);
});

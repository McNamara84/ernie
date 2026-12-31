<?php

use App\Enums\AccessLevel;
use App\Models\DateType;
use App\Models\Description;
use App\Models\DescriptionType;
use App\Models\Language;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Models\ResourceDate;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\TitleType;
use App\Models\User;
use App\Services\Resources\ResourceListingProjectorService;
use App\Services\ResourceStorageService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;

use function Pest\Laravel\actingAs;
use function Pest\Laravel\get;

uses(RefreshDatabase::class);

beforeEach(function (): void {
    $this->withoutVite();

    actingAs(User::factory()->create([
        'email_verified_at' => now(),
    ]));
});

/**
 * Helper: create a fully complete resource with a single MainTitle.
 */
function makeListedResource(string $title): Resource
{
    $resourceType = ResourceType::firstOrCreate(
        ['slug' => 'dataset'],
        ['name' => 'Dataset'],
    );
    $language = Language::firstOrCreate(
        ['code' => 'en'],
        ['name' => 'English'],
    );
    $titleType = TitleType::firstOrCreate(
        ['slug' => 'MainTitle'],
        ['name' => 'Main Title'],
    );
    $right = Right::firstOrCreate(
        ['identifier' => 'cc-by-4'],
        ['name' => 'CC-BY 4.0'],
    );
    $abstractType = DescriptionType::firstOrCreate(
        ['slug' => 'Abstract'],
        ['name' => 'Abstract'],
    );

    $resource = Resource::factory()->create([
        'resource_type_id' => $resourceType->id,
        'language_id' => $language->id,
        'publication_year' => 2024,
        'access_level' => AccessLevel::OPEN,
    ]);
    $resource->titles()->create([
        'value' => $title,
        'title_type_id' => $titleType->id,
    ]);

    $person = Person::create(['family_name' => 'A', 'given_name' => 'B']);
    ResourceCreator::create([
        'resource_id' => $resource->id,
        'creatorable_type' => Person::class,
        'creatorable_id' => $person->id,
        'position' => 0,
    ]);
    $resource->rights()->attach($right->id);
    Description::create([
        'resource_id' => $resource->id,
        'value' => 'Abstract',
        'description_type_id' => $abstractType->id,
    ]);

    return $resource;
}

/**
 * Give a listed resource metadata dates and record timestamps that contradict each other.
 *
 * @param  array<string, list<string>>  $metadataDates  Date values by date type slug
 */
function setListedResourceDates(Resource $resource, array $metadataDates, string $createdAt, string $updatedAt): void
{
    foreach ($metadataDates as $slug => $values) {
        $dateType = DateType::firstOrCreate(['slug' => $slug], ['name' => $slug]);
        foreach ($values as $value) {
            ResourceDate::create(['resource_id' => $resource->id, 'date_type_id' => $dateType->id, 'date_value' => $value]);
        }
    }

    // Saving a date touches the resource, so the timestamps are set last.
    DB::table('resources')->where('id', $resource->id)->update(['created_at' => $createdAt, 'updated_at' => $updatedAt]);
    app(ResourceListingProjectorService::class)->refreshMany([$resource->id]);
}

/**
 * The list mixed two kinds of dates: Created and Updated from the DataCite metadata
 * if a resource had them, and the record timestamps otherwise.
 */
it('shows and sorts by the record dates, whatever Created and Updated dates the metadata has', function (string $sortKey): void {
    $first = makeListedResource('First record, newest metadata');
    setListedResourceDates($first, ['Created' => ['2025-12-01', '2024-06-15'], 'Updated' => ['2026-01-01']], '2021-01-01 08:00:00', '2021-02-01 08:00:00');
    $second = makeListedResource('Second record, no metadata dates');
    setListedResourceDates($second, [], '2022-06-01 08:00:00', '2022-07-01 08:00:00');
    $third = makeListedResource('Third record, oldest metadata');
    setListedResourceDates($third, ['Created' => ['2020-01-01'], 'Updated' => ['2020-02-01']], '2025-01-01 08:00:00', '2025-02-01 08:00:00');

    get(route('resources', ['sort_key' => $sortKey, 'sort_direction' => 'asc']))
        ->assertOk()
        ->assertInertia(fn ($page) => $page
            ->component('resources')
            ->has('resources', 3)
            ->where('resources.0.id', $first->id)
            ->where('resources.0.created_at', '2021-01-01T08:00:00+00:00')
            ->where('resources.0.updated_at', '2021-02-01T08:00:00+00:00')
            ->where('resources.1.id', $second->id)
            ->where('resources.1.created_at', '2022-06-01T08:00:00+00:00')
            ->where('resources.1.updated_at', '2022-07-01T08:00:00+00:00')
            ->where('resources.2.id', $third->id)
            ->where('resources.2.created_at', '2025-01-01T08:00:00+00:00')
            ->where('resources.2.updated_at', '2025-02-01T08:00:00+00:00')
        );
})->with(['created_at', 'updated_at']);

it('finds a resource by the date that its row shows', function (): void {
    $resource = makeListedResource('Imported with an earlier Created date');
    setListedResourceDates($resource, ['Created' => ['2025-12-01']], '2026-03-10 08:00:00', '2026-03-10 08:00:00');

    get(route('resources', ['created_from' => '2026-03-10', 'created_to' => '2026-03-10']))
        ->assertInertia(fn ($page) => $page->has('resources', 1)->where('resources.0.created_at', '2026-03-10T08:00:00+00:00'));
    get(route('resources', ['created_from' => '2025-12-01', 'created_to' => '2025-12-01']))
        ->assertInertia(fn ($page) => $page->has('resources', 0));
});

it('lists a resource first right after it was saved in the editor', function (): void {
    DateType::firstOrCreate(['slug' => 'Updated'], ['name' => 'Updated']);
    $this->travelTo('2026-03-10 08:00:00');
    $edited = makeListedResource('Edited in the afternoon');
    $this->travelTo('2026-03-10 12:00:00');
    $other = makeListedResource('Saved at noon');

    $this->travelTo('2026-03-10 15:00:00');
    (void) app(ResourceStorageService::class)->store([
        'resourceId' => $edited->id,
        'titles' => [['title' => 'Edited in the afternoon, new title', 'titleType' => 'MainTitle']],
    ], auth()->id());

    get(route('resources'))
        ->assertOk()
        ->assertInertia(fn ($page) => $page
            ->where('sort', ['key' => 'updated_at', 'direction' => 'desc'])
            ->has('resources', 2)
            ->where('resources.0.id', $edited->id)
            ->where('resources.0.created_at', '2026-03-10T08:00:00+00:00')
            ->where('resources.0.updated_at', '2026-03-10T15:00:00+00:00')
            ->where('resources.1.id', $other->id)
        );
});

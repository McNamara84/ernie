<?php

declare(strict_types=1);

use App\Jobs\RefreshResourceListingProjectionsForDependencyJob;
use App\Models\ContributorType;
use App\Models\Institution;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceContributor;
use App\Models\ResourceCreator;
use App\Models\ResourceListingProjection;
use App\Models\Title;
use App\Models\User;
use App\Services\ListingCountService;
use App\Services\PortalCacheInvalidationService;
use App\Services\ResourceCacheService;
use App\Services\Resources\ResourceListingProjectionRefreshService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\actingAs;
use function Pest\Laravel\get;
use function Pest\Laravel\getJson;

uses(RefreshDatabase::class);

beforeEach(function (): void {
    $this->withoutVite();
    actingAs(User::factory()->create(['email_verified_at' => now()]));
});

/** @return array{resource:Resource, person:Person} */
function createResourcePartySearchFixture(): array
{
    $resource = Resource::factory()->create([
        'doi' => '10.5880/party-search-target',
        'publication_year' => 2024,
    ]);
    Title::factory()->create(['resource_id' => $resource->id, 'value' => 'Unrelated ocean record']);
    $person = Person::factory()->create(['given_name' => 'Peter', 'family_name' => 'Hans']);
    ResourceCreator::factory()->forPerson($person)->create([
        'resource_id' => $resource->id,
        'position' => 0,
        'is_contact' => true,
        'email' => 'Hans@Peter.Egal',
    ]);

    $researcher = ContributorType::query()->create(['name' => 'Researcher', 'slug' => 'Researcher']);
    $contactPerson = ContributorType::query()->create(['name' => 'Contact Person', 'slug' => 'ContactPerson']);
    $contributor = ResourceContributor::factory()->forPerson($person)->create([
        'resource_id' => $resource->id,
        'position' => 0,
        'email' => 'Hans@Peter.Egal',
    ]);
    $contributor->contributorTypes()->sync([$researcher->id, $contactPerson->id]);

    Resource::factory()->create(['doi' => '10.5880/unrelated-resource']);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    return compact('resource', 'person');
}

it('finds creator and contributor names in normalized partial forms', function (string $search): void {
    ['resource' => $resource] = createResourcePartySearchFixture();

    get(route('resources', ['search' => $search]))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.id', $resource->id)
            ->where('resources.0.search_matches', [[
                'display_value' => 'Hans, Peter',
                'matched_field' => 'name',
                'roles' => ['contact_person', 'author', 'contributor'],
            ]]));
})->with(['Hans', 'HansPeter', 'peter', 'PETER HANS', 'Hans, Peter']);

it('finds a DOI that is entered as a link or with a label', function (string $search): void {
    ['resource' => $resource] = createResourcePartySearchFixture();

    get(route('resources', ['search' => $search]))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.id', $resource->id));
})->with([
    'https://doi.org/10.5880/party-search-target',
    'http://dx.doi.org/10.5880/PARTY-search-target',
    'https://doi.org/10.5880%2Fparty-search-target',
    'doi:10.5880/party-search-target',
    'DOI: 10.5880/party-search-target',
]);

it('indexes and displays the resource-specific creator name instead of the shared person spelling', function (): void {
    $resource = Resource::factory()->create();
    $person = Person::factory()->create(['given_name' => 'Philipp', 'family_name' => 'Sommer']);
    ResourceCreator::factory()->forPerson($person)->create([
        'resource_id' => $resource->id,
        'name_snapshot' => 'Sommer, Philipp S.',
        'given_name_snapshot' => 'Philipp S.',
        'family_name_snapshot' => 'Sommer',
    ]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    get(route('resources', ['search' => 'PhilippS']))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.id', $resource->id)
            ->where('resources.0.first_author', [
                'name' => 'Sommer, Philipp S.',
                'givenName' => 'Philipp S.',
                'familyName' => 'Sommer',
            ])
            ->where('resources.0.search_matches.0.display_value', 'Sommer, Philipp S.')
            ->where('resources.0.search_matches.0.roles', ['author']));
});

it('finds case-insensitive email substrings and shows the matching email', function (string $search): void {
    ['resource' => $resource] = createResourcePartySearchFixture();

    get(route('resources', ['search' => $search]))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.id', $resource->id)
            ->where('resources.0.search_matches.0.display_value', 'Hans@Peter.Egal')
            ->where('resources.0.search_matches.0.matched_field', 'email')
            ->where('resources.0.search_matches.0.roles', ['contact_person', 'author', 'contributor']));
})->with(['hans@peter', '@PETER.EGAL']);

it('returns separate stable matches for different identities and supports institutions', function (): void {
    ['resource' => $resource] = createResourcePartySearchFixture();
    $institution = Institution::factory()->create(['name' => 'Hans Peter Observatory']);
    $type = ContributorType::query()->create(['name' => 'Hosting Institution', 'slug' => 'HostingInstitution']);
    $contributor = ResourceContributor::factory()->forInstitution($institution)->create([
        'resource_id' => $resource->id,
        'position' => 2,
    ]);
    $contributor->contributorTypes()->sync([$type->id]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    get(route('resources', ['search' => 'HansPeter']))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources.0.search_matches', 2)
            ->where('resources.0.search_matches.0.display_value', 'Hans, Peter')
            ->where('resources.0.search_matches.0.roles', ['contact_person', 'author', 'contributor'])
            ->where('resources.0.search_matches.1.display_value', 'Hans Peter Observatory')
            ->where('resources.0.search_matches.1.roles', ['contributor']));
});

it('names an institution that is an author', function (string $search): void {
    $resource = Resource::factory()->create();
    Title::factory()->create(['resource_id' => $resource->id, 'value' => 'Tide gauge record']);
    ResourceCreator::factory()
        ->forInstitution(Institution::factory()->create(['name' => 'Northern Sea Observatory']))
        ->create(['resource_id' => $resource->id]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    get(route('resources', ['search' => $search]))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.search_matches', [[
                'display_value' => 'Northern Sea Observatory',
                'matched_field' => 'name',
                'roles' => ['author'],
            ]]));
})->with([
    'words of the name' => 'Observatory northern',
    'name and title' => 'gauge Observatory',
]);

it('derives each compact role-label combination from the matching identity', function (
    bool $hasCreator,
    bool $creatorIsContact,
    array $contributorSlugs,
    array $expectedRoles,
): void {
    $resource = Resource::factory()->create();
    $person = Person::factory()->create(['given_name' => 'Person', 'family_name' => 'Rolematch']);

    if ($hasCreator) {
        ResourceCreator::factory()->forPerson($person)->create([
            'resource_id' => $resource->id,
            'is_contact' => $creatorIsContact,
        ]);
    }

    if ($contributorSlugs !== []) {
        $types = collect($contributorSlugs)->map(fn (string $slug): ContributorType => ContributorType::query()->create([
            'name' => $slug,
            'slug' => $slug,
        ]));
        $contributor = ResourceContributor::factory()->forPerson($person)->create(['resource_id' => $resource->id]);
        $contributor->contributorTypes()->sync($types->pluck('id')->all());
    }

    app(ResourceListingProjectionRefreshService::class)->flushPending();

    get(route('resources', ['search' => 'Rolematch']))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->where('resources.0.search_matches.0.display_value', 'Rolematch, Person')
            ->where('resources.0.search_matches.0.roles', $expectedRoles));
})->with([
    'Author' => [true, false, [], ['author']],
    'Contributor' => [false, false, ['Researcher'], ['contributor']],
    'Author & Contributor' => [true, false, ['Researcher'], ['author', 'contributor']],
    'CP & Contributor' => [false, false, ['ContactPerson', 'Researcher'], ['contact_person', 'contributor']],
    'CP & Author' => [true, true, [], ['contact_person', 'author']],
]);

it('keeps title and DOI matches while returning no party annotation', function (string $search): void {
    ['resource' => $resource] = createResourcePartySearchFixture();

    get(route('resources', ['search' => $search]))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.id', $resource->id)
            ->where('resources.0.search_matches', []));
})->with(['ocean record', 'party-search-target']);

it('finds resources that contain all words in any order, distance and field', function (string $search, array $matchingNames): void {
    ['resource' => $resource] = createResourcePartySearchFixture();
    $other = Resource::factory()->create(['doi' => '10.5880/other-ocean']);
    Title::factory()->create(['resource_id' => $other->id, 'value' => 'Another ocean record']);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    get(route('resources', ['search' => $search]))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.id', $resource->id)
            ->where('resources.0.search_matches', fn ($matches): bool => $matches->pluck('display_value')->all() === $matchingNames));

    getJson(route('resources.count', ['search' => $search]))
        ->assertOk()
        ->assertJsonPath('total', 1);
})->with([
    'distance' => ['unrelated record', []],
    'order' => ['record unrelated', []],
    'phrase' => ['"unrelated ocean"', []],
    'phrase and word' => ['record "Unrelated ocean"', []],
    'title and name' => ['ocean Hans', ['Hans, Peter']],
    'title and email' => ['ocean hans@peter', ['Hans@Peter.Egal']],
    'title and DOI link' => ['ocean https://doi.org/10.5880/party-search-target', []],
]);

it('finds a quoted phrase only if its words are next to each other', function (): void {
    createResourcePartySearchFixture();

    get(route('resources', ['search' => '"unrelated record"']))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page->has('resources', 0));
});

it('does not add typo tolerance and treats SQL wildcard characters literally', function (): void {
    createResourcePartySearchFixture();
    $literal = Resource::factory()->create(['doi' => '10.5880/literal-percent']);
    Title::factory()->create(['resource_id' => $literal->id, 'value' => 'Coverage 100%_done']);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    get(route('resources', ['search' => 'Hnas']))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page->has('resources', 0));

    get(route('resources', ['search' => '%_']))
        ->assertOk()
        ->assertInertia(fn (Assert $page) => $page
            ->has('resources', 1)
            ->where('resources.0.id', $literal->id));
});

it('uses the same party criteria and payload for count and load-more', function (): void {
    ['resource' => $resource] = createResourcePartySearchFixture();

    getJson(route('resources.count', ['search' => 'HansPeter']))
        ->assertOk()
        ->assertJsonPath('total', 1);

    getJson(route('resources.load-more', ['search' => 'HansPeter']))
        ->assertOk()
        ->assertJsonCount(1, 'resources')
        ->assertJsonPath('resources.0.id', $resource->id)
        ->assertJsonPath('resources.0.search_matches.0.display_value', 'Hans, Peter')
        ->assertJsonPath('resources.0.search_matches.0.roles', ['contact_person', 'author', 'contributor']);
});

it('projects creator and contributor parties without mixing them into title search text', function (): void {
    ['resource' => $resource] = createResourcePartySearchFixture();

    $projection = ResourceListingProjection::query()->findOrFail($resource->id);

    expect($projection->party_search_text)->toContain('peter hans')
        ->toContain('hanspeter')
        ->toContain('hans@peter.egal')
        ->and($projection->search_text)->not->toContain('hanspeter');
});

it('refreshes the party projection when a contributor is changed or deleted', function (): void {
    $resource = Resource::factory()->create();
    $person = Person::factory()->create(['given_name' => 'Initial', 'family_name' => 'Contributor']);
    $contributor = ResourceContributor::factory()->forPerson($person)->create([
        'resource_id' => $resource->id,
        'email' => 'initial@example.test',
    ]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($resource->id)->party_search_text)
        ->toContain('initial@example.test');

    $contributor->update(['email' => 'updated@example.test']);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($resource->id)->party_search_text)
        ->toContain('updated@example.test')
        ->not->toContain('initial@example.test');

    $contributor->delete();
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($resource->id)->party_search_text)->toBe('');
});

it('refreshes contributor-only projections when a party name changes', function (): void {
    $resource = Resource::factory()->create();
    $person = Person::factory()->create(['given_name' => 'Old', 'family_name' => 'Contributor']);
    ResourceContributor::factory()->forPerson($person)->create(['resource_id' => $resource->id]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $person->updateQuietly(['given_name' => 'Renamed']);
    (new RefreshResourceListingProjectionsForDependencyJob(
        Person::class,
        $person->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    ))->handle(
        app(ResourceListingProjectionRefreshService::class),
        app(ResourceCacheService::class),
        app(ListingCountService::class),
        app(PortalCacheInvalidationService::class),
    );
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($resource->id)->party_search_text)
        ->toContain('renamed contributor')
        ->not->toContain('old contributor');
});

it('refreshes contributor-only projections when an institution name changes', function (): void {
    $resource = Resource::factory()->create();
    $institution = Institution::factory()->create(['name' => 'Original Observatory']);
    ResourceContributor::factory()->forInstitution($institution)->create(['resource_id' => $resource->id]);
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    $institution->updateQuietly(['name' => 'Renamed Observatory']);
    (new RefreshResourceListingProjectionsForDependencyJob(
        Institution::class,
        $institution->id,
        RefreshResourceListingProjectionsForDependencyJob::EVENT_UPDATED,
    ))->handle(
        app(ResourceListingProjectionRefreshService::class),
        app(ResourceCacheService::class),
        app(ListingCountService::class),
        app(PortalCacheInvalidationService::class),
    );
    app(ResourceListingProjectionRefreshService::class)->flushPending();

    expect(ResourceListingProjection::query()->findOrFail($resource->id)->party_search_text)
        ->toContain('renamed observatory')
        ->not->toContain('original observatory');
});

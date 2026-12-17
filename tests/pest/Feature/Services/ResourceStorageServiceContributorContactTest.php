<?php

declare(strict_types=1);

use App\Models\ContributorType;
use App\Models\ResourceType;
use App\Models\TitleType;
use App\Models\User;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteXmlExporter;
use App\Services\Editor\EditorDataTransformer;
use App\Services\ResourceStorageService;
use Illuminate\Foundation\Testing\RefreshDatabase;

uses(RefreshDatabase::class);

describe('ResourceStorageService – Contributor Contact Person email/website', function () {
    beforeEach(function () {
        $this->service = app(ResourceStorageService::class);
        $this->user = User::factory()->create();

        if (TitleType::where('slug', 'MainTitle')->doesntExist()) {
            $this->artisan('db:seed', ['--class' => 'TitleTypeSeeder']);
        }
        if (ResourceType::count() === 0) {
            $this->artisan('db:seed', ['--class' => 'ResourceTypeSeeder']);
        }

        // Ensure Contact Person contributor type exists
        ContributorType::firstOrCreate(
            ['slug' => 'ContactPerson'],
            ['name' => 'Contact Person', 'category' => 'person'],
        );
    });

    /**
     * Build minimal resource data with a person contributor.
     *
     * @param  array<string, mixed>  $contributorOverrides
     * @return array<string, mixed>
     */
    function contributorResourceData(array $contributorOverrides = []): array
    {
        return [
            'resourceId' => null,
            'year' => 2025,
            'resourceType' => ResourceType::first()->id,
            'titles' => [
                ['title' => 'Test Resource', 'titleType' => 'MainTitle'],
            ],
            'authors' => [
                [
                    'type' => 'person',
                    'firstName' => 'Jane',
                    'lastName' => 'Doe',
                    'position' => 0,
                ],
            ],
            'contributors' => [
                array_merge([
                    'type' => 'person',
                    'firstName' => 'Contact',
                    'lastName' => 'Person',
                    'roles' => ['Contact Person'],
                    'email' => 'contact@example.org',
                    'website' => 'https://example.org',
                    'affiliations' => [],
                    'position' => 0,
                ], $contributorOverrides),
            ],
        ];
    }

    it('ignores incoming author association markers on standalone contacts', function () {
        $data = contributorResourceData(['_contactAuthorIndex' => 0]);

        [$resource] = $this->service->store($data, $this->user->id);

        $creator = $resource->creators()->sole();
        $contributor = $resource->contributors()->sole();
        expect($contributor->contributorable_id)->not->toBe($creator->creatorable_id)
            ->and($contributor->contributorable->given_name)->toBe('Contact')
            ->and($contributor->contributorable->family_name)->toBe('Person');
    });

    it('stores email and website when contributor has Contact Person role', function () {
        $data = contributorResourceData();

        [$resource] = $this->service->store($data, $this->user->id);

        $contributor = $resource->contributors()->first();
        expect($contributor->email)->toBe('contact@example.org')
            ->and($contributor->website)->toBe('https://example.org');
    });

    it('stores email and website when a creator is marked as contact person', function () {
        $data = contributorResourceData();
        $data['contributors'] = [];
        $data['authors'][0]['isContact'] = true;
        $data['authors'][0]['email'] = 'author.contact@example.org';
        $data['authors'][0]['website'] = 'https://author.example.org';

        [$resource] = $this->service->store($data, $this->user->id);

        $creator = $resource->creators()->first();
        expect($creator->is_contact)->toBeTrue()
            ->and($creator->email)->toBe('author.contact@example.org')
            ->and($creator->website)->toBe('https://author.example.org');
    });

    it('keeps separate contact details for a promoted author sharing the same person', function (?bool $firstIsContact) {
        $data = contributorResourceData();
        $person = ['orcid' => '0000-0002-1825-0097', 'firstName' => 'Ada', 'lastName' => 'Lovelace'];
        $data['authors'] = [];
        if ($firstIsContact !== null) {
            $data['authors'][] = $person + [
                'isContact' => $firstIsContact,
                'email' => $firstIsContact ? 'first@example.org' : null,
                'website' => $firstIsContact ? 'https://first.example.org' : null,
                'position' => 0,
            ];
        }
        $promotedPosition = count($data['authors']);
        $data['authors'][] = $person + [
            'keepSeparateInEditor' => true,
            'isContact' => true,
            'email' => 'promoted@example.org',
            'website' => 'https://promoted.example.org',
            'position' => $promotedPosition,
        ];
        $data['contributors'] = [
            $person + ['roles' => ['ContactPerson'], 'email' => 'independent@example.org', 'position' => 0],
        ];

        [$resource] = $this->service->store($data, $this->user->id);
        $transformer = app(EditorDataTransformer::class);
        $relations = ['creators.creatorable', 'creators.affiliations', 'contributors.contributorable', 'contributors.affiliations', 'contributors.contributorTypes'];
        $reloaded = $transformer->transformCreators($resource->load($relations));

        if ($firstIsContact !== null) {
            expect($reloaded['authors'][0]['isContact'])->toBe($firstIsContact)
                ->and($reloaded['authors'][0]['email'] ?? null)->toBe($firstIsContact ? 'first@example.org' : null);
        }
        expect($reloaded['authors'])->toHaveCount($promotedPosition + 1)
            ->and($reloaded['authors'][$promotedPosition])->toMatchArray([
                'keepSeparateInEditor' => true,
                'isContact' => true,
                'email' => 'promoted@example.org',
                'website' => 'https://promoted.example.org',
            ])
            ->and($reloaded['contributors'])->toHaveCount(1)
            ->and($reloaded['contributors'][0])->toMatchArray(['roles' => ['Contact Person'], 'email' => 'independent@example.org']);
        $expectedEmails = $firstIsContact ? ['first@example.org', 'independent@example.org', 'promoted@example.org'] : ['independent@example.org', 'promoted@example.org'];
        expect($resource->contributors->pluck('email')->sort()->values()->all())->toBe($expectedEmails);

        [$resaved] = $this->service->store([
            ...$data,
            ...$reloaded,
            'resourceId' => $resource->id,
        ], $this->user->id);

        expect($resaved->contributors->pluck('email')->sort()->values()->all())->toBe($expectedEmails);
        $json = app(DataCiteJsonExporter::class)->export($resaved);
        expect($json['data']['attributes']['creators'])->toHaveCount($promotedPosition + 1)
            ->and(array_column($json['data']['attributes']['contributors'], 'contributorType'))->toBe(array_fill(0, count($expectedEmails), 'ContactPerson'));
    })->with(['first author is not present' => [null], 'first author is not a contact' => [false], 'first author is a contact' => [true]]);

    it('stores a matching ContactPerson contributor for a creator marked as contact person', function () {
        $data = contributorResourceData();
        $data['contributors'] = [];
        $data['authors'][0]['isContact'] = true;
        $data['authors'][0]['email'] = 'author.contact@example.org';
        $data['authors'][0]['website'] = 'https://author.example.org';

        [$resource] = $this->service->store($data, $this->user->id);
        $resource->load(['creators.creatorable', 'contributors.contributorable', 'contributors.contributorTypes']);

        $creator = $resource->creators->sole();
        $contributor = $resource->contributors->sole();

        expect($creator->is_contact)->toBeTrue()
            ->and($contributor->email)->toBe('author.contact@example.org')
            ->and($contributor->website)->toBe('https://author.example.org')
            ->and($contributor->contributorTypes->pluck('slug')->all())->toBe(['ContactPerson']);

        $json = app(DataCiteJsonExporter::class)->export($resource->fresh());
        $xml = app(DataCiteXmlExporter::class)->export($resource->fresh());

        expect($json['data']['attributes']['creators'])->toHaveCount(1)
            ->and($json['data']['attributes']['contributors'])->toHaveCount(1)
            ->and($json['data']['attributes']['contributors'][0]['contributorType'])->toBe('ContactPerson')
            ->and($xml)->toContain('<contributor contributorType="ContactPerson">');
    });

    it('adds ContactPerson role to a matching contributor instead of creating a duplicate row', function () {
        ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector', 'category' => 'person'],
        );

        $data = contributorResourceData([
            'firstName' => 'Jane',
            'lastName' => 'Doe',
            'roles' => ['DataCollector'],
            'email' => null,
            'website' => null,
        ]);
        $data['authors'][0]['isContact'] = true;
        $data['authors'][0]['email'] = 'jane.doe@example.org';
        $data['authors'][0]['website'] = 'https://jane.example.org';

        [$resource] = $this->service->store($data, $this->user->id);
        $contributor = $resource->contributors()->with('contributorTypes')->sole();

        expect($resource->contributors()->count())->toBe(1)
            ->and($contributor->email)->toBe('jane.doe@example.org')
            ->and($contributor->website)->toBe('https://jane.example.org')
            ->and($contributor->contributorTypes->pluck('slug')->sort()->values()->all())->toBe(['ContactPerson', 'DataCollector']);
    });

    it('does not reuse a different contributor through an empty ORCID identity key', function () {
        ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector', 'category' => 'person'],
        );

        $data = contributorResourceData([
            'firstName' => 'Bailey',
            'lastName' => 'Contact',
            'orcid' => 'https://orcid.org/',
            'roles' => ['DataCollector'],
            'email' => null,
            'website' => null,
        ]);
        $data['authors'][0]['firstName'] = 'Avery';
        $data['authors'][0]['lastName'] = 'Author';
        $data['authors'][0]['orcid'] = 'orcid.org/';
        $data['authors'][0]['isContact'] = true;
        $data['authors'][0]['email'] = 'avery.author@example.org';
        $data['authors'][0]['website'] = 'https://avery.example.org';

        [$resource] = $this->service->store($data, $this->user->id);
        $resource->load(['contributors.contributorable', 'contributors.contributorTypes']);

        $contributorsByGivenName = $resource->contributors
            ->keyBy(fn ($contributor): string => $contributor->contributorable->given_name);

        expect($resource->contributors)->toHaveCount(2)
            ->and($contributorsByGivenName->get('Bailey')?->contributorTypes->pluck('slug')->all())->toBe(['DataCollector'])
            ->and($contributorsByGivenName->get('Bailey')?->email)->toBeNull()
            ->and($contributorsByGivenName->get('Avery')?->contributorTypes->pluck('slug')->all())->toBe(['ContactPerson'])
            ->and($contributorsByGivenName->get('Avery')?->email)->toBe('avery.author@example.org');
    });

    it('does not reuse a same-name contributor when valid ORCIDs differ', function () {
        ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector', 'category' => 'person'],
        );

        $data = contributorResourceData([
            'firstName' => 'Morgan',
            'lastName' => 'Shared',
            'orcid' => 'https://orcid.org/0000-0002-1694-233X',
            'roles' => ['DataCollector'],
            'email' => null,
            'website' => null,
        ]);
        $data['authors'][0]['firstName'] = 'Morgan';
        $data['authors'][0]['lastName'] = 'Shared';
        $data['authors'][0]['orcid'] = 'https://orcid.org/0000-0002-1825-0097';
        $data['authors'][0]['isContact'] = true;
        $data['authors'][0]['email'] = 'morgan.author@example.org';
        $data['authors'][0]['website'] = 'https://morgan-author.example.org';

        [$resource] = $this->service->store($data, $this->user->id);
        $resource->load(['contributors.contributorable', 'contributors.contributorTypes']);

        $contributorsByOrcid = $resource->contributors
            ->keyBy(fn ($contributor): string => $contributor->contributorable->name_identifier);

        expect($resource->contributors)->toHaveCount(2)
            ->and($contributorsByOrcid->get('https://orcid.org/0000-0002-1694-233X')?->contributorTypes->pluck('slug')->all())->toBe(['DataCollector'])
            ->and($contributorsByOrcid->get('https://orcid.org/0000-0002-1694-233X')?->email)->toBeNull()
            ->and($contributorsByOrcid->get('https://orcid.org/0000-0002-1825-0097')?->contributorTypes->pluck('slug')->all())->toBe(['ContactPerson'])
            ->and($contributorsByOrcid->get('https://orcid.org/0000-0002-1825-0097')?->email)->toBe('morgan.author@example.org');
    });

    it('does not duplicate an explicitly submitted matching ContactPerson contributor', function () {
        $data = contributorResourceData([
            'firstName' => 'Jane',
            'lastName' => 'Doe',
            'roles' => ['ContactPerson'],
            'email' => 'stale-contact@example.org',
            'website' => 'https://stale.example.org',
        ]);
        $data['authors'][0]['isContact'] = true;
        $data['authors'][0]['email'] = 'jane.author@example.org';
        $data['authors'][0]['website'] = 'https://jane-author.example.org';

        [$resource] = $this->service->store($data, $this->user->id);
        $contributor = $resource->contributors()->with('contributorTypes')->sole();

        expect($resource->contributors()->count())->toBe(1)
            ->and($contributor->email)->toBe('jane.author@example.org')
            ->and($contributor->website)->toBe('https://jane-author.example.org')
            ->and($contributor->contributorTypes->pluck('slug')->all())->toBe(['ContactPerson']);
    });

    it('keeps ContactPerson contributor after an editor load-save cycle with merged authors', function () {
        $data = contributorResourceData();
        $data['contributors'] = [];
        $data['authors'][0]['isContact'] = true;
        $data['authors'][0]['email'] = 'cycle.contact@example.org';
        $data['authors'][0]['website'] = 'https://cycle.example.org';

        [$resource] = $this->service->store($data, $this->user->id);
        $editorData = app(EditorDataTransformer::class)->transformResource($resource->fresh([
            'resourceType',
            'language',
            'titles.titleType',
            'rights',
            'creators.creatorable',
            'creators.affiliations',
            'contributors.contributorable',
            'contributors.affiliations',
            'contributors.contributorTypes',
            'descriptions',
            'dates',
            'subjects',
            'geoLocations',
            'relatedIdentifiers.identifierType',
            'relatedIdentifiers.relationType',
            'fundingReferences.funderIdentifierType',
            'instruments',
            'community',
        ]));

        expect($editorData['authors'])->toHaveCount(1)
            ->and($editorData['authors'][0]['isContact'])->toBeTrue()
            ->and($editorData['contributors'])->toBeEmpty();

        $updateData = $data;
        $updateData['resourceId'] = $resource->id;
        $updateData['authors'] = $editorData['authors'];
        $updateData['contributors'] = $editorData['contributors'];

        [$updatedResource] = $this->service->store($updateData, $this->user->id);
        $updatedResource->load(['creators', 'contributors.contributorTypes']);

        expect($updatedResource->creators)->toHaveCount(1)
            ->and($updatedResource->contributors)->toHaveCount(1)
            ->and($updatedResource->contributors->first()?->contributorTypes->pluck('slug')->all())->toBe(['ContactPerson']);

        $json = app(DataCiteJsonExporter::class)->export($updatedResource->fresh());

        expect($json['data']['attributes']['creators'])->toHaveCount(1)
            ->and($json['data']['attributes']['contributors'])->toHaveCount(1)
            ->and($json['data']['attributes']['contributors'][0]['contributorType'])->toBe('ContactPerson');
    });

    it('drops invalid creator contact email and unsafe website values', function () {
        $data = contributorResourceData();
        $data['contributors'] = [];
        $data['authors'][0]['isContact'] = true;
        $data['authors'][0]['email'] = 'not-an-email';
        $data['authors'][0]['website'] = 'javascript:alert(1)';

        [$resource] = $this->service->store($data, $this->user->id);

        $creator = $resource->creators()->first();
        expect($creator->is_contact)->toBeTrue()
            ->and($creator->email)->toBeNull()
            ->and($creator->website)->toBeNull();
    });

    it('stores null email and website when contributor has no Contact Person role', function () {
        $data = contributorResourceData([
            'roles' => ['DataCollector'],
            'email' => 'should-be-ignored@example.org',
            'website' => 'https://should-be-ignored.org',
        ]);

        // Ensure DataCollector type exists
        ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector', 'category' => 'person'],
        );

        [$resource] = $this->service->store($data, $this->user->id);

        $contributor = $resource->contributors()->first();
        expect($contributor->email)->toBeNull()
            ->and($contributor->website)->toBeNull();
    });

    it('drops invalid contributor contact email and unsafe website values', function () {
        $data = contributorResourceData([
            'email' => 'invalid-email',
            'website' => 'ftp://example.org/profile',
        ]);

        [$resource] = $this->service->store($data, $this->user->id);

        $contributor = $resource->contributors()->first();
        expect($contributor->email)->toBeNull()
            ->and($contributor->website)->toBeNull();
    });

    it('stores email but null website when website is not provided', function () {
        $data = contributorResourceData([
            'email' => 'contact@example.org',
            'website' => null,
        ]);

        [$resource] = $this->service->store($data, $this->user->id);

        $contributor = $resource->contributors()->first();
        expect($contributor->email)->toBe('contact@example.org')
            ->and($contributor->website)->toBeNull();
    });

    it('detects Contact Person role by display name', function () {
        $data = contributorResourceData([
            'roles' => ['Contact Person'],
            'email' => 'name@example.org',
        ]);

        [$resource] = $this->service->store($data, $this->user->id);

        $contributor = $resource->contributors()->first();
        expect($contributor->email)->toBe('name@example.org');
    });

    it('clears email and website when updating contributor without Contact Person role', function () {
        // First: store with Contact Person
        $data = contributorResourceData();
        [$resource] = $this->service->store($data, $this->user->id);

        // Second: update same resource without Contact Person role
        ContributorType::firstOrCreate(
            ['slug' => 'DataCollector'],
            ['name' => 'Data Collector', 'category' => 'person'],
        );

        $updateData = contributorResourceData([
            'roles' => ['DataCollector'],
            'email' => 'stale@example.org',
            'website' => 'https://stale.org',
        ]);
        $updateData['resourceId'] = $resource->id;

        [$updatedResource] = $this->service->store($updateData, $this->user->id);

        $contributor = $updatedResource->contributors()->first();
        expect($contributor->email)->toBeNull()
            ->and($contributor->website)->toBeNull();
    });

    it('detects Contact Person role by slug form (ContactPerson)', function () {
        $data = contributorResourceData([
            'roles' => ['ContactPerson'],
            'email' => 'slug@example.org',
            'website' => 'https://slug.example.org',
        ]);

        [$resource] = $this->service->store($data, $this->user->id);

        $contributor = $resource->contributors()->first();
        expect($contributor->email)->toBe('slug@example.org')
            ->and($contributor->website)->toBe('https://slug.example.org');
    });

    it('leaves contributor contact fields empty when roles are absent', function () {
        $data = contributorResourceData();
        // Remove the roles key entirely from contributor data
        unset($data['contributors'][0]['roles']);

        [$resource] = $this->service->store($data, $this->user->id);

        $contributor = $resource->contributors()->first();
        expect($contributor->email)->toBeNull()
            ->and($contributor->website)->toBeNull();
    });
});

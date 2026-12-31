<?php

declare(strict_types=1);

use App\Enums\AccessLevel;
use App\Enums\EditorDraftSaveIntent;
use App\Enums\ResourceWorkflowStatus;
use App\Http\Controllers\EditorController;
use App\Http\Controllers\ResourceController;
use App\Models\Community;
use App\Models\ContributorType;
use App\Models\DescriptionType;
use App\Models\IdentifierType;
use App\Models\Institution;
use App\Models\LandingPage;
use App\Models\Language;
use App\Models\Person;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\TitleType;
use App\Models\User;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteXmlExporter;
use App\Services\Editor\EditorDataTransformer;
use App\Services\Editor\EditorResourceSaveService;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Http;

covers(ResourceController::class, EditorResourceSaveService::class);

beforeEach(function () {
    $this->user = User::factory()->create();
    $this->community = Community::factory()->create();
    $this->resourceType = ResourceType::create([
        'name' => 'Dataset',
        'slug' => 'dataset',
    ]);
    $this->language = Language::create([
        'code' => 'en',
        'name' => 'English',
        'is_active' => true,
        'is_elmo_active' => true,
    ]);
    $this->right = Right::create([
        'identifier' => 'cc-by-4',
        'name' => 'Creative Commons Attribution 4.0',
    ]);
    $this->titleType = TitleType::create([
        'name' => 'Main Title',
        'slug' => 'MainTitle',
    ]);
    $this->descriptionType = DescriptionType::create([
        'name' => 'Abstract',
        'slug' => 'Abstract',
    ]);

    $this->validEditorPayload = fn (array $overrides = []): array => array_merge([
        'doi' => null,
        'year' => 2025,
        'resourceType' => $this->resourceType->id,
        'accessLevel' => AccessLevel::OPEN->value,
        'titles' => [
            ['title' => 'Validated Dataset', 'titleType' => 'main-title'],
        ],
        'licenses' => [$this->right->identifier],
        'authors' => [
            [
                'type' => 'person',
                'firstName' => 'Jane',
                'lastName' => 'Doe',
                'isContact' => false,
                'position' => 0,
                'affiliations' => [],
            ],
        ],
        'descriptions' => [
            ['descriptionType' => 'abstract', 'description' => 'A complete abstract.'],
        ],
        'community_id' => $this->community->id,
    ], $overrides);
});

describe('Removing the last contributor', function () {
    it('persists an empty contributor section and preserves other credits', function (string $type, bool $preserveDerived, string $endpoint) {
        $role = $type === 'contact' ? 'ContactPerson' : 'Other';
        ContributorType::firstOrCreate(['slug' => $role], ['name' => $role, 'category' => $type === 'contact' ? 'person' : 'both']);
        $contributor = [
            'type' => $type === 'institution' ? 'institution' : 'person',
            'roles' => [$role],
            'position' => 0,
            'affiliations' => [['value' => 'Contributor affiliation', 'rorId' => null]],
        ];
        if ($type === 'institution') {
            $contributor['institutionName'] = 'Contributor Institute';
        } else {
            $contributor['firstName'] = 'Removed';
            $contributor['lastName'] = 'Contributor';
            if ($type === 'contact') {
                $contributor['email'] = 'removed@example.org';
            }
        }

        $payload = ($this->validEditorPayload)(['contributors' => [$contributor]]);
        if ($preserveDerived) {
            ContributorType::firstOrCreate(['slug' => 'ContactPerson'], ['name' => 'Contact Person', 'category' => 'person']);
            ContributorType::firstOrCreate(['slug' => 'HostingInstitution'], ['name' => 'Hosting Institution', 'category' => 'institution']);
            $payload['authors'][0]['isContact'] = true;
            $payload['authors'][0]['email'] = 'author@example.org';
            $payload['authors'][0]['website'] = 'https://example.org/author';
            $payload['mslLaboratories'] = [[
                'identifier' => 'lab-1540',
                'name' => 'Retained Laboratory',
                'affiliation_name' => 'Laboratory affiliation',
                'position' => 0,
            ]];
        }
        if ($endpoint === '/editor/resources/draft') {
            $payload['intent'] = EditorDraftSaveIntent::SAVE_DRAFT->value;
        }

        $created = $this->actingAs($this->user)->postJson($endpoint, $payload)->assertCreated();
        $resource = Resource::findOrFail($created->json('resource.id'));
        $removed = $resource->contributors()->whereHas('contributorTypes', fn ($query) => $query->where('slug', $role))->sole();
        $affiliationId = $removed->affiliations()->sole()->id;
        $this->assertDatabaseHas('resource_contributor_contributor_type', ['resource_contributor_id' => $removed->id]);
        $transformer = app(EditorDataTransformer::class);
        $before = $transformer->transformCreators($resource);
        expect($before['contributors'])->toHaveCount(1);

        $this->postJson($endpoint, [
            ...$payload,
            'resourceId' => $resource->id,
            'contributors' => [],
        ])->assertOk()->assertJsonPath('resource.id', $resource->id);

        $this->assertDatabaseMissing('resource_contributors', ['id' => $removed->id]);
        $this->assertDatabaseMissing('affiliations', ['id' => $affiliationId]);
        $this->assertDatabaseMissing('resource_contributor_contributor_type', ['resource_contributor_id' => $removed->id]);

        $reloaded = $resource->fresh();
        $editorUrl = '/editor?resourceId='.$resource->id;
        $token = $this->get($editorUrl)->assertOk()->inertiaProps('editorLoad.token');
        $editor = $this->withHeader(EditorController::RESOURCE_LOAD_TOKEN_HEADER, $token)->get($editorUrl)->assertOk();
        $authors = $editor->inertiaProps('authors');

        // Saving rebuilds the resource-creator links; compare their metadata, not their row IDs.
        expect($editor->inertiaProps('contributors'))->toBeEmpty()
            ->and($authors)->toHaveCount(1)
            ->and(Arr::except($authors[0], ['resourceCreatorId']))->toEqual(Arr::except($before['authors'][0], ['resourceCreatorId']))
            ->and($reloaded->contributors)->toHaveCount($preserveDerived ? 2 : 0);

        if ($preserveDerived) {
            expect($authors[0]['isContact'])->toBeTrue()
                ->and($authors[0]['email'])->toBe('author@example.org')
                ->and($authors[0]['website'])->toBe('https://example.org/author');
            $labs = $editor->inertiaProps('mslLaboratories');
            expect($labs)->toHaveCount(1)
                ->and($labs[0]['identifier'])->toBe('lab-1540')
                ->and($labs[0]['name'])->toBe('Retained Laboratory')
                ->and($labs[0]['affiliation_name'])->toBe('Laboratory affiliation');
        }
    })->with([
        'person' => ['person', false],
        'institution' => ['institution', false],
        'standalone contact person' => ['contact', false],
        'contact author and laboratory' => ['person', true],
    ])->with([
        'validate' => '/editor/resources',
        'save draft' => '/editor/resources/draft',
    ]);
});

describe('Make Author', function () {
    it('persists an additional author even for an identical party after save and reload', function (string $type, string $endpoint, ?string $intent) {
        $this->actingAs($this->user);
        ContributorType::firstOrCreate(['slug' => 'Other'], ['name' => 'Other', 'category' => 'both']);
        $party = $type === 'person'
            ? ['type' => 'person', 'firstName' => 'Ada', 'lastName' => 'Lovelace', 'orcid' => '0000-0002-1825-0097']
            : ['type' => 'institution', 'institutionName' => 'Analytical Society', 'identifier' => 'https://ror.org/04z8jg394', 'identifierType' => 'ROR'];
        $affiliation = ['value' => 'Research Institute', 'rorId' => 'https://ror.org/04wxnsj81'];
        $payload = ($this->validEditorPayload)([
            'authors' => [$party + ['position' => 0]],
            'contributors' => [$party + ['roles' => ['Other'], 'position' => 0, 'affiliations' => [$affiliation]]],
        ]);
        if ($intent !== null) {
            $payload['intent'] = $intent;
        }

        $creation = $this->postJson($endpoint, $payload)->assertCreated();
        $resource = Resource::findOrFail($creation->json('resource.id'));
        $original = $resource->contributors()->sole();
        $promoted = $party + ['position' => 1, 'keepSeparateInEditor' => true, 'affiliations' => [$affiliation]];

        $this->postJson($endpoint, [
            ...$payload,
            'resourceId' => $resource->id,
            'authors' => [...$payload['authors'], $promoted],
            'contributors' => [],
        ])->assertOk();

        $this->assertDatabaseMissing('resource_contributors', ['id' => $original->id]);
        $this->assertDatabaseMissing('resource_contributor_contributor_type', ['resource_contributor_id' => $original->id]);
        $creators = $resource->creators()->get();
        expect($creators->pluck('creatorable_id')->all())->toBe([$original->contributorable_id, $original->contributorable_id])
            ->and($creators->pluck('position')->all())->toBe([0, 1])
            ->and($creators->pluck('keep_separate_in_editor')->all())->toBe([false, true]);

        $editorUrl = '/editor?resourceId='.$resource->id;
        $loadEditor = function () use ($editorUrl) {
            $token = $this->get($editorUrl)->assertOk()->inertiaProps('editorLoad.token');

            return $this->withHeader(EditorController::RESOURCE_LOAD_TOKEN_HEADER, $token)->get($editorUrl)->assertOk();
        };
        $editor = $loadEditor();
        $authors = $editor->inertiaProps('authors');
        expect($editor->inertiaProps('contributors'))->toBeEmpty()
            ->and($authors)->toHaveCount(2)
            ->and($authors[0]['affiliations'])->toBeEmpty()
            ->and($authors[1])->toMatchArray(['position' => 1, 'keepSeparateInEditor' => true, 'affiliations' => [$affiliation]]);
        if ($type === 'institution') {
            expect($authors[1])->toMatchArray(['identifier' => $party['identifier'], 'identifierType' => 'ROR']);
        }

        $this->postJson($endpoint, [
            ...$payload,
            'resourceId' => $resource->id,
            'authors' => $authors,
            'contributors' => [],
        ])->assertOk();
        $reloadedAuthors = $loadEditor()->inertiaProps('authors');
        expect($reloadedAuthors)->toHaveCount(2)
            ->and(Arr::except($reloadedAuthors[1], ['resourceCreatorId']))->toEqual(Arr::except($authors[1], ['resourceCreatorId']));
    })->with(['person', 'institution'])->with([
        'validate' => ['/editor/resources', null],
        'manual draft' => ['/editor/resources/draft', 'save-draft'],
        'autosave' => ['/editor/resources/draft', 'autosave'],
    ]);

    it('validates the separate author flag', function (string $endpoint) {
        $data = ($this->validEditorPayload)();
        $data['authors'][0]['keepSeparateInEditor'] = 'invalid';

        $this->actingAs($this->user)->postJson($endpoint, $data)->assertUnprocessable()
            ->assertJsonValidationErrors('authors.0.keepSeparateInEditor');
    })->with(['/editor/resources', '/editor/resources/draft']);

    it('rejects labid as an institution author identifier scheme', function (string $endpoint, string $scheme) {
        $payload = ($this->validEditorPayload)([
            'authors' => [[
                'type' => 'institution',
                'institutionName' => 'Rock Mechanics Lab',
                'identifier' => 'lab-001',
                'identifierType' => $scheme,
            ]],
        ]);

        $this->actingAs($this->user)->postJson($endpoint, $payload)->assertUnprocessable()
            ->assertJsonValidationErrors('authors.0.identifierType');

        $this->assertDatabaseCount('resources', 0);
    })->with(['/editor/resources', '/editor/resources/draft'])->with(['labid', 'LaBiD', ' LABID ']);

    it('rejects an institution author identifier that resolves to an existing MSL laboratory', function (string $endpoint, ?string $scheme) {
        $lab = Institution::factory()->create([
            'name' => 'Rock Mechanics Lab',
            'name_identifier' => 'lab-001',
            'name_identifier_scheme' => 'labid',
        ]);
        $payload = ($this->validEditorPayload)([
            'authors' => [[
                'type' => 'institution',
                'institutionName' => 'Research Institute',
                'identifier' => $lab->name_identifier,
                'identifierType' => $scheme,
            ]],
        ]);

        $this->actingAs($this->user)->postJson($endpoint, $payload)->assertUnprocessable()
            ->assertJsonValidationErrors('authors');

        $this->assertDatabaseCount('resources', 0);
        expect($lab->refresh()->name)->toBe('Rock Mechanics Lab')
            ->and($lab->name_identifier_scheme)->toBe('labid');
    })->with(['/editor/resources', '/editor/resources/draft'])->with([
        'untyped' => [null],
        'different scheme' => ['GRID'],
    ]);

    it('keeps an untyped institution author identifier in the editor and omits it from DataCite', function (string $endpoint) {
        $payload = ($this->validEditorPayload)([
            'authors' => [[
                'type' => 'institution',
                'institutionName' => 'Research Institute',
                'identifier' => 'grid.1234.5',
            ]],
        ]);

        $created = $this->actingAs($this->user)->postJson($endpoint, $payload)->assertCreated();
        $resource = Resource::findOrFail($created->json('resource.id'));
        $transformer = app(EditorDataTransformer::class);
        $authors = $transformer->transformCreators($resource)['authors'];
        $identity = ['identifier' => 'grid.1234.5', 'identifierType' => null, 'rorId' => ''];
        expect($authors)->toHaveCount(1)->and($authors[0])->toMatchArray($identity);

        $this->postJson($endpoint, [...$payload, 'resourceId' => $resource->id, 'authors' => $authors])->assertOk();
        $resource->refresh();

        expect($transformer->transformCreators($resource)['authors'][0])->toMatchArray($identity);
        $creators = app(DataCiteJsonExporter::class)->export($resource)['data']['attributes']['creators'];
        expect($creators)->toBe([['name' => 'Research Institute', 'nameType' => 'Organizational']]);
        expect(app(DataCiteXmlExporter::class)->export($resource))
            ->toContain('Research Institute')->not->toContain('<nameIdentifier');
    })->with(['/editor/resources', '/editor/resources/draft']);

    it('does not infer an ORCID from an identically named author during promotion', function () {
        $this->actingAs($this->user);
        $existing = Person::factory()->withOrcid('0000-0002-1825-0097')->create(['given_name' => 'Ada', 'family_name' => 'Lovelace']);
        $name = ['type' => 'person', 'firstName' => 'Ada', 'lastName' => 'Lovelace'];
        $response = $this->postJson('/editor/resources/draft', ($this->validEditorPayload)([
            'authors' => [
                $name + ['position' => 0, 'orcid' => $existing->name_identifier],
                $name + ['position' => 1, 'keepSeparateInEditor' => true],
            ],
        ]))->assertCreated();

        $creators = Resource::findOrFail($response->json('resource.id'))->creators()->with('creatorable')->get();
        expect($creators)->toHaveCount(2)
            ->and($creators[0]->creatorable_id)->toBe($existing->id)
            ->and($creators[1]->creatorable_id)->not->toBe($existing->id)
            ->and($creators[1]->creatorable->name_identifier)->toBeNull();
    });
});

describe('Draft save', function () {
    it('saves a draft with only a Main Title', function () {
        $payload = [
            'titles' => [
                ['title' => 'My Draft Dataset', 'titleType' => 'main-title'],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertStatus(201)
            ->assertJsonPath('message', 'Draft saved successfully.');

        $resource = Resource::latest('id')->first();
        expect($resource)->not->toBeNull()
            ->and($resource->publication_year)->toBeNull()
            ->and($resource->resource_type_id)->toBeNull()
            ->and($resource->created_by_user_id)->toBe($this->user->id)
            ->and($resource->community_id)->toBeNull()
            ->and($resource->workflow_status_override)->toBe(ResourceWorkflowStatus::DRAFT);
    });

    it('saves a draft with partial data', function () {
        $payload = [
            'year' => 2025,
            'titles' => [
                ['title' => 'Partial Draft', 'titleType' => 'main-title'],
            ],
            'authors' => [
                [
                    'type' => 'person',
                    'firstName' => 'Jane',
                    'lastName' => 'Doe',
                    'position' => 0,
                    'affiliations' => [],
                ],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertStatus(201);

        $resource = Resource::latest()->first();
        expect($resource->publication_year)->toBe(2025)
            ->and($resource->creators)->toHaveCount(1);
    });

    it('keeps values that only Validate rejects', function () {
        IdentifierType::firstOrCreate(['slug' => 'DOI'], ['name' => 'DOI', 'is_active' => true]);
        RelationType::firstOrCreate(['slug' => 'Cites'], ['name' => 'Cites', 'is_active' => true]);
        $payload = [
            'year' => 2999,
            'titles' => [
                ['title' => 'Unfinished Draft', 'titleType' => 'main-title'],
            ],
            'spatialTemporalCoverages' => [
                ['type' => 'box', 'latMin' => '50', 'latMax' => '40', 'lonMin' => '10', 'lonMax' => '20'],
            ],
            'relatedIdentifiers' => [
                ['identifier' => 'notadoi', 'identifierType' => 'DOI', 'relationType' => 'Cites', 'citationLabel' => 'Example'],
            ],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', [...$payload, 'intent' => 'save-draft'])
            ->assertCreated();
    });

    it('distinguishes an omitted access level from an explicit null on draft updates', function () {
        $resource = Resource::factory()->create([
            'access_level' => AccessLevel::RESTRICTED,
            'created_by_user_id' => $this->user->id,
        ]);
        $payload = [
            'resourceId' => $resource->id,
            'titles' => [
                ['title' => 'Draft Access Update', 'titleType' => 'main-title'],
            ],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload)
            ->assertOk();

        expect($resource->fresh()->access_level)->toBe(AccessLevel::RESTRICTED);

        $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', [
                ...$payload,
                'accessLevel' => null,
            ])
            ->assertOk();

        expect($resource->fresh()->access_level)->toBeNull();
    });

    it('saves a draft with one community', function () {
        $payload = [
            'titles' => [
                ['title' => 'Draft with Community', 'titleType' => 'main-title'],
            ],
            'community_id' => $this->community->id,
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertCreated();

        $resource = Resource::latest('id')->first();
        expect($resource)->not->toBeNull()
            ->and($resource->community_id)->toBe($this->community->id);
    });

    it('accepts a canonical community with an empty legacy array for a draft', function () {
        $payload = [
            'titles' => [
                ['title' => 'Draft with Empty Legacy Communities', 'titleType' => 'main-title'],
            ],
            'community_id' => $this->community->id,
            'communities' => [],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertCreated()
            ->assertJsonMissingValidationErrors(['community_id', 'communities']);

        $resource = Resource::latest('id')->first();
        expect($resource)->not->toBeNull()
            ->and($resource->community_id)->toBe($this->community->id);
    });

    it('accepts one community through the legacy array for a draft', function () {
        $payload = [
            'titles' => [
                ['title' => 'Legacy Draft Community', 'titleType' => 'main-title'],
            ],
            'communities' => [$this->community->id],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertCreated();

        $resource = Resource::latest('id')->first();
        expect($resource)->not->toBeNull()
            ->and($resource->community_id)->toBe($this->community->id);
    });

    it('rejects conflicting canonical and legacy community values for a draft', function () {
        $secondCommunity = Community::factory()->create();
        $payload = [
            'titles' => [
                ['title' => 'Draft with Conflicting Communities', 'titleType' => 'main-title'],
            ],
            'community_id' => $this->community->id,
            'communities' => [$secondCommunity->id],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['community_id']);
    });

    it('rejects more than one community through the legacy array for a draft', function () {
        $secondCommunity = Community::factory()->create();
        $payload = [
            'titles' => [
                ['title' => 'Draft with Multiple Communities', 'titleType' => 'main-title'],
            ],
            'communities' => [
                $this->community->id,
                $secondCommunity->id,
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['communities']);
    });

    it('prefixes duplicate legacy community errors with the resource section for a draft', function () {
        $payload = [
            'titles' => [
                ['title' => 'Draft with Duplicate Community', 'titleType' => 'main-title'],
            ],
            'communities' => [
                $this->community->id,
                $this->community->id,
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['communities.0']);

        $errors = $response->json('errors');
        expect($errors)->toBeArray()
            ->and($errors['communities.0'][0] ?? null)
            ->toBeString()
            ->toStartWith('[Resource Information]');
    });

    it('rejects draft without a Main Title', function () {
        $payload = [
            'titles' => [
                ['title' => '', 'titleType' => 'main-title'],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertStatus(422);
    });

    it('rejects draft without titles', function () {
        $payload = [];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertStatus(422);
    });

    it('does not trigger DataCite sync for drafts', function () {
        $payload = [
            'doi' => '10.5880/test.draft.001',
            'titles' => [
                ['title' => 'Draft with DOI', 'titleType' => 'main-title'],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', $payload);

        $response->assertStatus(201);

        // Draft response should not include dataCiteSync key
        $response->assertJsonMissing(['dataCiteSync']);
    });

    it('preserves workflow state for background and landing-page saves', function (EditorDraftSaveIntent $intent) {
        $resource = Resource::factory()->create([
            'workflow_status_override' => ResourceWorkflowStatus::REVIEW,
            'force_review_status' => true,
            'created_by_user_id' => $this->user->id,
        ]);

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', [
                'intent' => $intent->value,
                'resourceId' => $resource->id,
                'doi' => $resource->doi,
                'titles' => [
                    ['title' => 'Preserved workflow', 'titleType' => 'main-title'],
                ],
            ]);

        $response->assertOk();

        expect($resource->fresh()->workflow_status_override)->toBe(ResourceWorkflowStatus::REVIEW)
            ->and($resource->fresh()->force_review_status)->toBeTrue();
    })->with([
        EditorDraftSaveIntent::AUTOSAVE,
        EditorDraftSaveIntent::LANDING_PAGE_PREVIEW,
    ]);

    it('keeps review on every editor save', function (string $endpoint, ?EditorDraftSaveIntent $intent, string $source) {
        $payload = ($this->validEditorPayload)(['doi' => $source === 'doi' ? '10.5880/editor.stays-in-review' : null]);
        $id = $this->actingAs($this->user)->postJson('/editor/resources', $payload)->assertCreated()->json('resource.id');
        $resource = Resource::query()->findOrFail($id);
        $page = LandingPage::factory()->for($resource)->draft()->create(['manual_review' => $source === 'switch']);
        if ($source === 'legacy') {
            $resource->update(['workflow_status_override' => ResourceWorkflowStatus::REVIEW, 'force_review_status' => true]);
        }

        $this->postJson($endpoint, [
            ...$payload,
            ...($intent === null ? [] : ['intent' => $intent->value]),
            'resourceId' => $id,
            'titles' => [['title' => 'Changed during review', 'titleType' => 'main-title']],
        ])->assertOk()->assertJsonPath('resource.publicStatus', 'review');

        $fresh = $resource->fresh(['landingPage', 'titles.titleType', 'creators', 'rights', 'descriptions.descriptionType', 'dates.dateType']);
        expect($fresh->publicStatus())->toBe('review')
            ->and($fresh->workflow_status_override)->toBe($source === 'legacy' ? ResourceWorkflowStatus::REVIEW : null)
            ->and($page->fresh()->manual_review)->toBe($source === 'switch');
    })->with([
        'Save Draft' => ['/editor/resources/draft', EditorDraftSaveIntent::SAVE_DRAFT],
        'autosave' => ['/editor/resources/draft', EditorDraftSaveIntent::AUTOSAVE],
        'Preview LP' => ['/editor/resources/draft', EditorDraftSaveIntent::LANDING_PAGE_PREVIEW],
        'Validate' => ['/editor/resources', null],
    ])->with(['switch', 'doi', 'legacy']);

    it('returns to review after a required field was missing for some time', function (string $source) {
        $payload = ($this->validEditorPayload)(['doi' => $source === 'doi' ? '10.5880/editor.back-in-review' : null]);
        $id = $this->actingAs($this->user)->postJson('/editor/resources', $payload)->assertCreated()->json('resource.id');
        LandingPage::factory()->for(Resource::query()->findOrFail($id))->draft()->create(['manual_review' => $source === 'switch']);
        $save = fn (EditorDraftSaveIntent $intent, array $changes = []) => $this->postJson('/editor/resources/draft', [
            ...$payload, ...$changes, 'resourceId' => $id, 'intent' => $intent->value,
        ])->assertOk();

        $save(EditorDraftSaveIntent::AUTOSAVE, ['licenses' => []])->assertJsonPath('resource.publicStatus', 'draft');
        $save(EditorDraftSaveIntent::SAVE_DRAFT, ['licenses' => []])->assertJsonPath('resource.publicStatus', 'draft');
        $save(EditorDraftSaveIntent::SAVE_DRAFT)->assertJsonPath('resource.publicStatus', 'review')
            ->assertJsonPath('message', 'Changes saved. The resource stays in Review.');
    })->with(['switch', 'doi']);

    it('keeps review when a validated save removes the DOI', function () {
        $payload = ($this->validEditorPayload)(['doi' => '10.5880/editor.removed-doi']);
        $id = $this->actingAs(User::factory()->admin()->create())->postJson('/editor/resources', $payload)->assertCreated()->json('resource.id');
        LandingPage::factory()->for(Resource::query()->findOrFail($id))->draft()->create();

        $this->postJson('/editor/resources', [...$payload, 'doi' => null, 'resourceId' => $id])
            ->assertOk()->assertJsonPath('resource.publicStatus', 'review');
    });

    it('keeps a draft set with the switch on every editor save', function () {
        $payload = ($this->validEditorPayload)(['doi' => '10.5880/editor.manual-draft']);
        $id = $this->actingAs($this->user)->postJson('/editor/resources', $payload)->assertCreated()->json('resource.id');
        $page = LandingPage::factory()->for(Resource::query()->findOrFail($id))->draft()->create(['manual_draft' => true]);

        foreach (EditorDraftSaveIntent::cases() as $intent) {
            $this->postJson('/editor/resources/draft', [...$payload, 'resourceId' => $id, 'intent' => $intent->value])
                ->assertOk()->assertJsonPath('resource.publicStatus', 'draft');
        }
        $this->postJson('/editor/resources', [...$payload, 'resourceId' => $id])
            ->assertOk()->assertJsonPath('resource.publicStatus', 'draft');
        expect($page->fresh()->manual_draft)->toBeTrue()->and($page->fresh()->manual_review)->toBeFalse();
    });

    it('sets draft with Save Draft outside review and lifts it with Validate', function () {
        $payload = ($this->validEditorPayload)();
        $id = $this->actingAs($this->user)->postJson('/editor/resources', $payload)
            ->assertCreated()->assertJsonPath('resource.publicStatus', 'curation')->json('resource.id');
        LandingPage::factory()->for(Resource::query()->findOrFail($id))->draft()->create();

        $this->postJson('/editor/resources/draft', [...$payload, 'resourceId' => $id, 'intent' => EditorDraftSaveIntent::SAVE_DRAFT->value])
            ->assertOk()->assertJsonPath('resource.publicStatus', 'draft')->assertJsonPath('message', 'Draft updated successfully.');
        $this->postJson('/editor/resources', [...$payload, 'resourceId' => $id])
            ->assertOk()->assertJsonPath('resource.publicStatus', 'curation');
    });

    it('rejects an explicit draft transition for a published resource', function () {
        $resource = Resource::factory()->create(['created_by_user_id' => $this->user->id]);
        LandingPage::factory()->for($resource)->published()->withDoi((string) $resource->doi)->create();

        $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', [
                'intent' => EditorDraftSaveIntent::SAVE_DRAFT->value,
                'resourceId' => $resource->id,
                'doi' => $resource->doi,
                'titles' => [
                    ['title' => 'Published resource', 'titleType' => 'main-title'],
                ],
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['intent']);

        expect($resource->fresh()->workflow_status_override)->toBeNull();
    });

    it('validates locally, clears an explicit draft, and never writes to DataCite', function () {
        Http::fake();
        $payload = ($this->validEditorPayload)([
            'doi' => '10.5880/editor.validate-only',
        ]);

        $draftResponse = $this->actingAs($this->user)
            ->postJson('/editor/resources/draft', [
                ...$payload,
                'intent' => EditorDraftSaveIntent::SAVE_DRAFT->value,
            ])
            ->assertCreated();

        $resource = Resource::query()->findOrFail($draftResponse->json('resource.id'));
        expect($resource->workflow_status_override)->toBe(ResourceWorkflowStatus::DRAFT);

        LandingPage::factory()->for($resource)->published()->withDoi((string) $resource->doi)->create();

        $this->actingAs($this->user)
            ->postJson('/editor/resources', [
                ...$payload,
                'resourceId' => $resource->id,
            ])
            ->assertOk()
            ->assertJsonPath('resource.id', $resource->id)
            ->assertJsonPath('resource.publicStatus', 'published')
            ->assertJsonMissing(['dataCiteSync']);

        expect($resource->fresh()->workflow_status_override)->toBeNull();
        Http::assertNothingSent();
    });

    it('requires authentication for draft save', function () {
        $payload = [
            'titles' => [
                ['title' => 'Unauthenticated Draft', 'titleType' => 'main-title'],
            ],
        ];

        $response = $this->postJson('/editor/resources/draft', $payload);

        $response->assertStatus(401);
    });
});

describe('Draft status in resource list', function () {
    it('marks incomplete resources as draft status', function () {
        // Create a resource with only a title (no year, no type, no creators, no rights, no abstract)
        $resource = Resource::create([
            'doi' => null,
            'publication_year' => null,
            'resource_type_id' => null,
            'version' => null,
            'language_id' => null,
            'created_by_user_id' => $this->user->id,
            'updated_by_user_id' => $this->user->id,
            'publisher_id' => null,
        ]);

        $resource->titles()->create([
            'value' => 'Draft Resource',
            'title_type_id' => $this->titleType->id,
            'position' => 0,
        ]);

        $response = $this->actingAs($this->user)
            ->get('/resources');

        $response->assertStatus(200);

        // Find our resource in the response data
        $resources = $response->original->getData()['page']['props']['resources'];
        $draftResource = collect($resources)->firstWhere('id', $resource->id);

        expect($draftResource)->not->toBeNull()
            ->and($draftResource['publicstatus'])->toBe('draft');
    });

    it('marks complete resources as curation status', function () {
        // Create a complete resource
        $resource = Resource::create([
            'doi' => null,
            'publication_year' => 2025,
            'resource_type_id' => $this->resourceType->id,
            'access_level' => AccessLevel::OPEN,
            'version' => null,
            'language_id' => null,
            'created_by_user_id' => $this->user->id,
            'updated_by_user_id' => $this->user->id,
            'publisher_id' => null,
        ]);

        $resource->titles()->create([
            'value' => 'Complete Resource',
            'title_type_id' => $this->titleType->id,
            'position' => 0,
        ]);

        $person = Person::create([
            'family_name' => 'Test',
            'given_name' => 'Author',
        ]);

        $resource->creators()->create([
            'creatorable_type' => Person::class,
            'creatorable_id' => $person->id,
            'position' => 0,
        ]);

        $resource->rights()->attach($this->right->id);

        $resource->descriptions()->create([
            'value' => 'This is a valid abstract for the resource.',
            'description_type_id' => $this->descriptionType->id,
            'position' => 0,
        ]);

        $response = $this->actingAs($this->user)
            ->get('/resources');

        $response->assertStatus(200);

        $resources = $response->original->getData()['page']['props']['resources'];
        $completeResource = collect($resources)->firstWhere('id', $resource->id);

        expect($completeResource)->not->toBeNull()
            ->and($completeResource['publicstatus'])->toBe('curation');
    });
});

describe('Draft filter in resource list', function () {
    it('filters resources by draft status', function () {
        // Create a draft resource (incomplete)
        $draft = Resource::create([
            'doi' => null,
            'publication_year' => null,
            'resource_type_id' => null,
            'created_by_user_id' => $this->user->id,
            'updated_by_user_id' => $this->user->id,
        ]);
        $draft->titles()->create([
            'value' => 'Draft Only',
            'title_type_id' => $this->titleType->id,
            'position' => 0,
        ]);

        // Create a complete resource
        $complete = Resource::create([
            'doi' => null,
            'publication_year' => 2025,
            'resource_type_id' => $this->resourceType->id,
            'access_level' => AccessLevel::OPEN,
            'created_by_user_id' => $this->user->id,
            'updated_by_user_id' => $this->user->id,
        ]);
        $complete->titles()->create([
            'value' => 'Complete Resource',
            'title_type_id' => $this->titleType->id,
            'position' => 0,
        ]);
        $complete->creators()->create([
            'creatorable_type' => Person::class,
            'creatorable_id' => Person::create(['family_name' => 'Tester'])->id,
            'position' => 0,
        ]);
        $complete->rights()->attach($this->right->id);
        $complete->descriptions()->create([
            'value' => 'A valid abstract.',
            'description_type_id' => $this->descriptionType->id,
            'position' => 0,
        ]);

        $response = $this->actingAs($this->user)
            ->get('/resources?status=draft');

        $response->assertStatus(200);
        $resources = $response->original->getData()['page']['props']['resources'];

        // Only the draft should appear
        expect(collect($resources)->pluck('id')->toArray())->toContain($draft->id)
            ->and(collect($resources)->pluck('id')->toArray())->not->toContain($complete->id);
    });
});

it('persists previous editor community fields and rejects conflicting assignments', function (string $endpoint, string $key): void {
    $payload = ($this->validEditorPayload)();
    unset($payload['community_id']);
    if ($endpoint === '/editor/resources/draft') {
        $payload['intent'] = EditorDraftSaveIntent::SAVE_DRAFT->value;
    }
    $payload[$key] = $key === 'datacenter_id' ? $this->community->id : [$this->community->id];
    $response = $this->actingAs($this->user)->postJson($endpoint, $payload)->assertCreated();
    $this->assertDatabaseHas('resources', ['id' => $response->json('resource.id'), 'community_id' => $this->community->id]);
    $payload['community_id'] = Community::factory()->create()->id;
    $this->postJson($endpoint, $payload)->assertUnprocessable()->assertJsonValidationErrors(['community_id']);
})->with(['/editor/resources', '/editor/resources/draft'])->with(['datacenter_id', 'datacenters']);

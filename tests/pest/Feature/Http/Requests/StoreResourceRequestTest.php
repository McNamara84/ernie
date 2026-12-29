<?php

declare(strict_types=1);

use App\Http\Requests\StoreResourceRequest;
use App\Models\Community;
use App\Models\ContributorType;
use App\Models\DateType;
use App\Models\DescriptionType;
use App\Models\IdentifierType;
use App\Models\RelatedIdentifier;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\TitleType;
use App\Models\User;
use App\Services\Citations\RelatedIdentifierCitationLabelService;

covers(StoreResourceRequest::class);

/**
 * Build valid minimal resource payload.
 *
 * @return array<string, mixed>
 */
function validResourcePayload(int $resourceTypeId, string $licenseIdentifier): array
{
    return [
        'year' => 2025,
        'resourceType' => $resourceTypeId,
        'accessLevel' => 'open',
        'titles' => [
            ['title' => 'Test Resource', 'titleType' => 'main-title'],
        ],
        'licenses' => [$licenseIdentifier],
        'authors' => [
            [
                'type' => 'person',
                'position' => 0,
                'firstName' => 'Jane',
                'lastName' => 'Doe',
                'isContact' => false,
                'affiliations' => [],
            ],
        ],
        // Abstract description is required by after() validator
        'descriptions' => [
            ['descriptionType' => 'abstract', 'description' => 'Test abstract.'],
        ],
        'community_id' => Community::first()->id,
    ];
}

beforeEach(function () {
    $this->user = User::factory()->create();
    TitleType::factory()->count(5)->create();
    TitleType::firstOrCreate(
        ['slug' => 'MainTitle'],
        ['name' => 'MainTitle'],
    );
    DescriptionType::firstOrCreate(
        ['slug' => 'Abstract'],
        ['name' => 'Abstract'],
    );
    IdentifierType::firstOrCreate(
        ['slug' => 'DOI'],
        ['name' => 'DOI', 'is_active' => true],
    );
    RelationType::firstOrCreate(
        ['slug' => 'Cites'],
        ['name' => 'Cites', 'is_active' => true],
    );
    $this->resourceType = ResourceType::factory()->create();
    $this->right = Right::factory()->create();

    ContributorType::firstOrCreate(
        ['slug' => 'ContactPerson'],
        ['name' => 'Contact Person', 'category' => 'person'],
    );

    Community::create(['name' => 'Test Community']);
});

// =========================================================================
// Required field validation
// =========================================================================

describe('required fields', function () {
    it('validates a preserved Available date when a final update omits dates', function () {
        $resource = Resource::factory()->create(['doi' => null, 'access_level' => 'embargoed']);
        $type = DateType::firstOrCreate(['slug' => 'Available'], ['name' => 'Available', 'is_active' => true]);
        $resource->dates()->create(['date_type_id' => $type->id, 'date_value' => '2020-01-01']);
        $data = [...validResourcePayload($this->resourceType->id, $this->right->identifier), 'resourceId' => $resource->id];
        $this->actingAs($this->user)->postJson('/editor/resources', $data)->assertOk();
        expect($resource->fresh()->access_level->value)->toBe('embargoed')
            ->and($resource->dates()->where('date_type_id', $type->id)->value('date_value'))->toBe('2020-01-01');
    });

    it('rejects removing Available while an existing embargo overrides submitted Open access', function () {
        $resource = Resource::factory()->create(['doi' => null, 'access_level' => 'embargoed']);
        $type = DateType::firstOrCreate(['slug' => 'Available'], ['name' => 'Available', 'is_active' => true]);
        $resource->dates()->create(['date_type_id' => $type->id, 'date_value' => '2020-01-01']);
        $data = [...validResourcePayload($this->resourceType->id, $this->right->identifier),
            'resourceId' => $resource->id, 'accessLevel' => 'open', 'dates' => [],
        ];
        $this->actingAs($this->user)->postJson('/editor/resources', $data)
            ->assertUnprocessable()->assertJsonValidationErrors('accessLevel');
        expect($resource->dates()->value('date_value'))->toBe('2020-01-01');
    });

    it('rejects empty payload', function () {
        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', []);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['year', 'resourceType', 'accessLevel', 'titles', 'licenses', 'authors', 'community_id']);
    });

    it('accepts valid minimal payload', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        // Should not fail on validation (may fail on other things like missing publisher)
        $response->assertJsonMissingValidationErrors(['year', 'resourceType', 'accessLevel', 'titles', 'licenses', 'authors', 'community_id']);
    });

    it('rejects an unknown access level', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['accessLevel'] = 'closed';

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['accessLevel']);
    });

    it('requires an Available date for embargoed access', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['accessLevel'] = 'embargoed';

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['accessLevel']);

        $data['dates'] = [
            ['dateType' => 'available', 'startDate' => '2027-01-01', 'endDate' => ''],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonMissingValidationErrors(['accessLevel']);
    });

    it('automatically selects embargoed access for a future Available day', function (string $dateType) {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['dates'] = [['dateType' => $dateType, 'startDate' => '2099-01-01', 'endDate' => '']];

        $this->actingAs($this->user)->postJson('/editor/resources', $data)
            ->assertJsonMissingValidationErrors(['dates.0.startDate']);

        $data['accessLevel'] = 'embargoed';
        $this->actingAs($this->user)->postJson('/editor/resources', $data)
            ->assertJsonMissingValidationErrors(['accessLevel', 'dates.0.startDate']);
    })->with(['available', 'Available']);

    it('requires one complete Available day for embargoed access', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['accessLevel'] = 'embargoed';
        foreach (['2099', '2099-01', '2099-01-01T12:00:00Z'] as $value) {
            $data['dates'] = [['dateType' => 'available', 'startDate' => $value, 'endDate' => '']];
            $this->actingAs($this->user)->postJson('/editor/resources', $data)
                ->assertJsonValidationErrors(['accessLevel']);
        }
        $data['dates'] = [
            ['dateType' => 'available', 'startDate' => '2099-01-01', 'endDate' => ''],
            ['dateType' => 'available', 'startDate' => '2099-02-01', 'endDate' => ''],
        ];
        $this->actingAs($this->user)->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['accessLevel']);
    });

    it('accepts one community through the legacy array', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $communityId = $data['community_id'];
        unset($data['community_id']);
        $data['communities'] = [$communityId];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors(['community_id', 'communities']);
    });

    it('accepts a canonical community with an empty legacy array', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['communities'] = [];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors(['community_id', 'communities']);
    });

    it('rejects more than one community through the legacy array', function () {
        $secondCommunity = Community::factory()->create();
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        unset($data['community_id']);
        $data['communities'] = [
            Community::first()->id,
            $secondCommunity->id,
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['communities']);
    });

    it('prefixes duplicate legacy community errors with the resource section', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $communityId = $data['community_id'];
        unset($data['community_id']);
        $data['communities'] = [$communityId, $communityId];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['communities.0']);

        $errors = $response->json('errors');
        expect($errors)->toBeArray()
            ->and($errors['communities.0'][0] ?? null)
            ->toBeString()
            ->toStartWith('[Resource Information]');
    });

    it('rejects conflicting canonical and legacy community values', function () {
        $secondCommunity = Community::factory()->create();
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['communities'] = [$secondCommunity->id];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertUnprocessable()
            ->assertJsonValidationErrors(['community_id']);
    });
});

// =========================================================================
// Date period validation
// =========================================================================

describe('date period validation', function () {
    it('rejects periods for unsupported date types', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['dates'] = [
            ['dateType' => 'available', 'startDate' => '2024-01-01', 'endDate' => '2024-01-31'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['dates.0.dateType'])
            ->assertJsonMissingValidationErrors(['dates.0.endDate']);
    });

    it('rejects end dates without start dates', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['dates'] = [
            ['dateType' => 'collected', 'startDate' => null, 'endDate' => '2024-01-31'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['dates.0.startDate']);
    });

    it('rejects periods whose end date is before the start date', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['dates'] = [
            ['dateType' => 'valid', 'startDate' => '2024-02-01', 'endDate' => '2024-01-31'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['dates.0.endDate']);
    });
});

// =========================================================================
// Year validation
// =========================================================================

describe('year validation', function () {
    it('rejects a year outside the possible range', function (int $year) {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['year'] = $year;
        $latest = now()->year + 1;

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['year' => "[Resource Information] Publication Year must be between 1900 and {$latest}."]);
    })->with([
        '1800' => 1800,
        'the year before the first possible one' => 1899,
        'the year after next' => fn () => now()->year + 2,
        '2999' => 2999,
    ]);

    it('accepts the first and the last possible year', function (int $year) {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['year'] = $year;

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonMissingValidationErrors(['year']);
    })->with([
        '1900' => 1900,
        'next year' => fn () => now()->year + 1,
    ]);

    it('accepts a later year only up to the end of an embargo', function () {
        $embargoEnd = now()->year + 4;
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['accessLevel'] = 'embargoed';
        $data['dates'] = [['dateType' => 'available', 'startDate' => "{$embargoEnd}-06-30", 'endDate' => '']];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', [...$data, 'year' => $embargoEnd])
            ->assertJsonMissingValidationErrors(['year']);

        $this->actingAs($this->user)
            ->postJson('/editor/resources', [...$data, 'year' => $embargoEnd + 1])
            ->assertJsonValidationErrors(['year']);
    });

    it('rejects non-integer year', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['year'] = 'not-a-number';

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['year']);
    });
});

// =========================================================================
// Resource type validation
// =========================================================================

describe('resource type validation', function () {
    it('rejects non-existent resource type', function () {
        $data = validResourcePayload(99999, $this->right->identifier);

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['resourceType']);
    });
});

// =========================================================================
// Titles validation
// =========================================================================

describe('titles validation', function () {
    it('requires at least one title', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['titles'] = [];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['titles']);
    });

    it('requires title text', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['titles'] = [['title' => '', 'titleType' => 'main-title']];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['titles.0.title']);
    });

    it('requires title type', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['titles'] = [['title' => 'Test', 'titleType' => '']];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['titles.0.titleType']);
    });
});

// =========================================================================
// Licenses validation
// =========================================================================

describe('licenses validation', function () {
    it('requires at least one license', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['licenses'] = [];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['licenses']);
    });

    it('accepts imported raw rights when no catalog license is selected', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['licenses'] = [];
        $data['rawRights'] = [
            [
                'rights' => 'CC BY 4.0',
                'rightsUri' => 'http://creativecommons.org/licenses/by/4.0',
                'source' => 'xml-upload',
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors(['licenses']);
    });

    it('accepts text-only imported raw rights when no catalog license is selected', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['licenses'] = [];
        $data['rawRights'] = [
            [
                'rights' => 'HyMap imagery is available under commercial End User Licencing Agreements',
                'source' => 'legacy-sumario',
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors(['licenses', 'rawRights.0.rightsUri']);
    });

    it('accepts null licenses when imported raw rights evidence is present', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['licenses'] = null;
        $data['rawRights'] = [
            [
                'rights' => 'CC BY 4.0',
                'rightsUri' => 'http://creativecommons.org/licenses/by/4.0',
                'source' => 'xml-upload',
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors(['licenses']);
    });

    it('rejects non-array licenses without throwing during normalization', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['licenses'] = 'CC-BY-4.0';
        $data['rawRights'] = [
            [
                'rights' => 'CC BY 4.0',
                'source' => 'xml-upload',
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['licenses']);
    });

    it('rejects non-existent license identifier', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['licenses'] = ['NON-EXISTENT-LICENSE'];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['licenses.0']);
    });
});

// =========================================================================
// Authors validation
// =========================================================================

describe('authors validation', function () {
    it('requires at least one author', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['authors'] = [];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['authors']);
    });

    it('validates author website URL format when isContact is true', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['authors'][0]['isContact'] = true;
        $data['authors'][0]['website'] = 'not-a-url';

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['authors.0.website']);
    });

    it('normalizes missing author type to person via prepareForValidation', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['authors'] = [
            ['position' => 0, 'firstName' => 'A', 'lastName' => 'B', 'isContact' => false, 'affiliations' => []],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        // prepareForValidation defaults missing type to 'person', so no validation error on type
        $response->assertJsonMissingValidationErrors(['authors.0.type']);
    });

    it('accepts authors without an affiliations field', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        unset($data['authors'][0]['affiliations']);

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors([
            'authors.0.affiliations',
            'authors.0.affiliations.0.value',
        ]);
    });

    it('accepts empty and ROR-only author affiliation rows', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['authors'][0]['affiliations'] = [
            ['value' => '', 'rorId' => ''],
            ['value' => '', 'rorId' => 'https://ror.org/04wxnsj81'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors([
            'authors.0.affiliations',
            'authors.0.affiliations.0.value',
            'authors.0.affiliations.1.value',
        ]);
    });
});

// =========================================================================
// Descriptions validation
// =========================================================================

describe('descriptions validation', function () {
    it('rejects invalid description type', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['descriptions'] = [
            ['descriptionType' => 'invalid-type', 'description' => 'Some text'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['descriptions.0.descriptionType']);
    });

    it('accepts valid description types', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['descriptions'] = [
            ['descriptionType' => 'abstract', 'description' => 'An abstract'],
            ['descriptionType' => 'methods', 'description' => 'Method description'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors([
            'descriptions.0.descriptionType',
            'descriptions.1.descriptionType',
        ]);
    });
});

// =========================================================================
// Spatial/Temporal coverage validation
// =========================================================================

describe('spatial temporal coverage validation', function () {
    it('rejects latitude outside valid range', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [
            ['type' => 'point', 'latMin' => 91.0, 'lonMin' => 0.0],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['spatialTemporalCoverages.0.latMin']);
    });

    it('rejects longitude outside valid range', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [
            ['type' => 'point', 'latMin' => 0.0, 'lonMin' => 181.0],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['spatialTemporalCoverages.0.lonMin']);
    });

    it('rejects a bounding box whose minimum latitude is greater than its maximum latitude', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [
            ['type' => 'box', 'latMin' => '9', 'latMax' => '10', 'lonMin' => '10', 'lonMax' => '20'],
            ['type' => 'box', 'latMin' => '50', 'latMax' => '40', 'lonMin' => '10', 'lonMax' => '20'],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonMissingValidationErrors(['spatialTemporalCoverages.0.latMax'])
            ->assertJsonValidationErrors([
                'spatialTemporalCoverages.1.latMax' => '[Spatial & Temporal Coverage] Coverage #2: The minimum latitude must not be greater than the maximum latitude.',
            ]);
    });

    it('reports a latitude outside the valid range without comparing it', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [
            ['type' => 'box', 'latMin' => '95', 'latMax' => '40', 'lonMin' => '10', 'lonMax' => '20'],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['spatialTemporalCoverages.0.latMin'])
            ->assertJsonMissingValidationErrors(['spatialTemporalCoverages.0.latMax']);
    });

    it('accepts bounding boxes across the antimeridian and along one latitude', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [
            ['type' => 'box', 'latMin' => '-20', 'latMax' => '-10', 'lonMin' => '170', 'lonMax' => '-170'],
            ['type' => 'box', 'latMin' => '50', 'latMax' => '50', 'lonMin' => '10', 'lonMax' => '20'],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertCreated();
    });

    it('validates coverage type values at rule level', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [
            ['type' => 'point', 'latMin' => 52.0, 'lonMin' => 13.0],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        // Valid type should not produce validation error for the type field
        $response->assertJsonMissingValidationErrors(['spatialTemporalCoverages.0.type']);
    });

    it('accepts temporal-only sparse coverage fields', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [
            [
                'type' => 'point',
                'endDate' => '2026-08-27',
                'endTime' => '17:37:42',
                'timezone' => '+02:00',
            ],
        ];

        $response = $this->actingAs($this->user)->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors([
            'spatialTemporalCoverages.0.endDate',
            'spatialTemporalCoverages.0.endTime',
            'spatialTemporalCoverages.0.timezone',
        ]);
    });

    it('accepts reduced-precision temporal coverage instants', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [[
            'type' => 'point',
            'startDate' => '2026-05',
            'temporalMode' => 'instant',
        ]];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonMissingValidationErrors([
                'spatialTemporalCoverages.0.startDate',
                'spatialTemporalCoverages.0.temporalMode',
            ]);
    });

    it('rejects times without their corresponding coverage dates', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [[
            'type' => 'point',
            'startTime' => '14:37',
            'endTime' => '17:37',
        ]];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors([
                'spatialTemporalCoverages.0.startTime',
                'spatialTemporalCoverages.0.endTime',
            ]);
    });

    it('rejects timezone-only coverage metadata', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [[
            'type' => 'point',
            'timezone' => 'UTC',
        ]];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['spatialTemporalCoverages.0.timezone']);
    });

    it('rejects non-ISO temporal coverage dates', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [[
            'type' => 'point',
            'startDate' => '12/31/2025',
            'endDate' => '01/01/2026',
        ]];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors([
                'spatialTemporalCoverages.0.startDate',
                'spatialTemporalCoverages.0.endDate',
            ]);
    });

    it('rejects invalid temporal coverage timezones', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [
            ['type' => 'point', 'startDate' => '2026-08-25', 'timezone' => '+14:30'],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['spatialTemporalCoverages.0.timezone']);
    });

    it('rejects a temporal coverage whose end date precedes its start date', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [[
            'type' => 'point',
            'startDate' => '2026-08-27',
            'endDate' => '2026-08-25',
        ]];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['spatialTemporalCoverages.0.endDate']);
    });

    it('rejects reversed times on the same temporal coverage date', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['spatialTemporalCoverages'] = [[
            'type' => 'point',
            'startDate' => '2026-08-27',
            'endDate' => '2026-08-27',
            'startTime' => '17:37',
            'endTime' => '14:37',
        ]];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['spatialTemporalCoverages.0.endTime'])
            ->assertJsonMissingValidationErrors(['spatialTemporalCoverages.0.endDate']);
    });
});

// =========================================================================
// Related identifiers validation
// =========================================================================

describe('related identifiers validation', function () {
    it('rejects invalid identifier type', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            ['identifier' => '10.1234/test', 'identifierType' => 'INVALID', 'relationType' => 'Cites'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['relatedIdentifiers.0.identifierType']);
    });

    it('rejects invalid relation type', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            ['identifier' => '10.1234/test', 'identifierType' => 'DOI', 'relationType' => 'InvalidRelation'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['relatedIdentifiers.0.relationType']);
    });

    it('accepts valid related identifier', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            ['identifier' => '10.1234/test', 'identifierType' => 'DOI', 'relationType' => 'Cites', 'citationLabel' => 'Doe, J. (2026): Example. Publisher.'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors([
            'relatedIdentifiers.0.identifier',
            'relatedIdentifiers.0.identifierType',
            'relatedIdentifiers.0.relationType',
            'relatedIdentifiers.0.citationLabel',
        ]);
    });

    it('ignores related identifiers without an identifier and requires a type for the others', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            'not an entry',
            ['identifierType' => 'DOI', 'relationType' => 'Cites'],
            ['identifier' => null, 'identifierType' => 'DOI', 'relationType' => 'Cites'],
            ['identifier' => 'notadoi', 'relationType' => 'Cites', 'citationLabel' => 'Example'],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonValidationErrors(['relatedIdentifiers.0.identifierType' => 'must have a type'])
            ->assertJsonMissingValidationErrors(['relatedIdentifiers.0.identifier', 'relatedIdentifiers.1.identifier']);
    });

    it('rejects a related identifier of type DOI that is not a DOI', function (string $identifier) {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            ['identifier' => '10.1234/test', 'identifierType' => 'DOI', 'relationType' => 'Cites', 'citationLabel' => 'Example'],
            ['identifier' => $identifier, 'identifierType' => 'DOI', 'relationType' => 'Cites', 'citationLabel' => 'Example'],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonMissingValidationErrors(['relatedIdentifiers.0.identifier'])
            ->assertJsonValidationErrors([
                'relatedIdentifiers.1.identifier' => "[Related Work] \"{$identifier}\" is not a valid DOI.",
            ]);
    })->with(['notadoi', '10.1234/with space', '10.12/test', 'https://example.org/10.1234/test']);

    it('accepts every DOI notation that the editor accepts', function (string $identifier) {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            ['identifier' => $identifier, 'identifierType' => 'DOI', 'relationType' => 'Cites', 'citationLabel' => 'Example'],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonMissingValidationErrors(['relatedIdentifiers.0.identifier']);
    })->with([
        'https://doi.org/10.1234/test',
        'http://dx.doi.org/10.1234/test',
        'doi:10.1234/test',
        'DOI: 10.1234/test',
        '10.1002/(SICI)1097-0258(19980815/30)17:15/16<1661::AID-SIM968>3.0.CO;2-2',
    ]);

    it('does not check other identifier types for the DOI format', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            ['identifier' => 'https://example.org/notadoi', 'identifierType' => 'URL', 'relationType' => 'Cites', 'citationLabel' => 'Example'],
        ];

        $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertJsonMissingValidationErrors(['relatedIdentifiers.0.identifier']);
    });

    it('rejects related identifier citation labels that exceed the text-safe maximum', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            [
                'identifier' => '10.1234/test',
                'identifierType' => 'DOI',
                'relationType' => 'Cites',
                'citationLabel' => str_repeat('a', 65536),
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['relatedIdentifiers.0.citationLabel']);
    });

    it('auto-fills a missing citation label during save', function () {
        $mock = Mockery::mock(RelatedIdentifierCitationLabelService::class);
        $mock->shouldReceive('resolveBestEffortBatchForStorage')
            ->once()
            ->with(Mockery::type('array'), Mockery::type('float'))
            ->andReturnUsing(function (array $relatedIdentifiers): array {
                $relatedIdentifiers[0]['citationLabel'] = 'Doe, J. (2026): Auto-filled. Publisher.';

                return $relatedIdentifiers;
            });
        $this->app->instance(RelatedIdentifierCitationLabelService::class, $mock);

        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            ['identifier' => '10.1234/test', 'identifierType' => 'DOI', 'relationType' => 'Cites'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertCreated();

        $resourceId = $response->json('resource.id');

        expect($resourceId)->toBeInt();

        $related = RelatedIdentifier::query()->where('resource_id', $resourceId)->first();

        expect($related)->not->toBeNull()
            ->and($related?->citation_label)->toBe('Doe, J. (2026): Auto-filled. Publisher.');
    });

    it('preserves a manually provided citation label during save', function () {
        $mock = Mockery::mock(RelatedIdentifierCitationLabelService::class);
        $mock->shouldNotReceive('resolveBestEffort');
        $mock->shouldReceive('resolveBestEffortBatchForStorage')
            ->once()
            ->with(Mockery::type('array'), Mockery::type('float'))
            ->andReturnUsing(fn (array $relatedIdentifiers): array => $relatedIdentifiers);
        $this->app->instance(RelatedIdentifierCitationLabelService::class, $mock);

        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['relatedIdentifiers'] = [
            ['identifier' => '10.1234/test', 'identifierType' => 'DOI', 'relationType' => 'Cites', 'citationLabel' => 'Manual citation text'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data)
            ->assertCreated();

        $resourceId = $response->json('resource.id');

        $related = RelatedIdentifier::query()->where('resource_id', $resourceId)->first();

        expect($related)->not->toBeNull()
            ->and($related?->citation_label)->toBe('Manual citation text');
    });
});

// =========================================================================
// Funding references validation
// =========================================================================

describe('funding references validation', function () {
    it('validates funding reference funder name is required', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['fundingReferences'] = [
            ['funderName' => 'Valid Funder', 'awardNumber' => '12345'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        // Valid funder name should not produce validation error
        $response->assertJsonMissingValidationErrors(['fundingReferences.0.funderName']);
    });

    it('rejects invalid funder identifier type', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['fundingReferences'] = [
            ['funderName' => 'DFG', 'funderIdentifierType' => 'INVALID'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['fundingReferences.0.funderIdentifierType']);
    });

    it('rejects invalid award URI', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['fundingReferences'] = [
            ['funderName' => 'DFG', 'awardUri' => 'not-a-url'],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['fundingReferences.0.awardUri']);
    });
});

// =========================================================================
// Contributor Contact Person email/website validation
// =========================================================================

describe('contributor contact person validation', function () {
    it('requires email when Contact Person role is assigned', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['contributors'] = [
            [
                'type' => 'person',
                'firstName' => 'Contact',
                'lastName' => 'Person',
                'roles' => ['Contact Person'],
                'email' => '',
                'website' => '',
                'affiliations' => [],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['contributors.0.email']);
    });

    it('accepts valid email when Contact Person role is assigned', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['contributors'] = [
            [
                'type' => 'person',
                'firstName' => 'Contact',
                'lastName' => 'Person',
                'roles' => ['Contact Person'],
                'email' => 'contact@example.org',
                'website' => 'https://example.org',
                'affiliations' => [],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors(['contributors.0.email', 'contributors.0.website']);
    });

    it('does not require email when no Contact Person role', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['contributors'] = [
            [
                'type' => 'person',
                'firstName' => 'Other',
                'lastName' => 'Contributor',
                'roles' => ['DataCollector'],
                'email' => '',
                'website' => '',
                'affiliations' => [],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors(['contributors.0.email']);
    });

    it('accepts contributors without an affiliations field', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['contributors'] = [
            [
                'type' => 'person',
                'firstName' => 'Other',
                'lastName' => 'Contributor',
                'roles' => ['DataCollector'],
                'email' => '',
                'website' => '',
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors([
            'contributors.0.affiliations',
            'contributors.0.affiliations.0.value',
        ]);
    });

    it('accepts empty and ROR-only contributor affiliation rows', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['contributors'] = [
            [
                'type' => 'person',
                'firstName' => 'Other',
                'lastName' => 'Contributor',
                'roles' => ['DataCollector'],
                'email' => '',
                'website' => '',
                'affiliations' => [
                    ['value' => '', 'rorId' => ''],
                    ['value' => '', 'rorId' => 'https://ror.org/04wxnsj81'],
                ],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors([
            'contributors.0.affiliations',
            'contributors.0.affiliations.0.value',
            'contributors.0.affiliations.1.value',
        ]);
    });

    it('requires email when ContactPerson slug role is used', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['contributors'] = [
            [
                'type' => 'person',
                'firstName' => 'Contact',
                'lastName' => 'Person',
                'roles' => ['ContactPerson'],
                'email' => '',
                'website' => '',
                'affiliations' => [],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['contributors.0.email']);
    });

    it('rejects invalid email format on contributor', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['contributors'] = [
            [
                'type' => 'person',
                'firstName' => 'Bad',
                'lastName' => 'Email',
                'roles' => ['Contact Person'],
                'email' => 'not-an-email',
                'affiliations' => [],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['contributors.0.email']);
    });

    it('rejects invalid website URL on contributor', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['contributors'] = [
            [
                'type' => 'person',
                'firstName' => 'Bad',
                'lastName' => 'Website',
                'roles' => ['Contact Person'],
                'email' => 'ok@example.org',
                'website' => 'not-a-url',
                'affiliations' => [],
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonValidationErrors(['contributors.0.website']);
    });
});

// =========================================================================
// Custom licenses validation
// =========================================================================

describe('custom licenses validation', function () {
    it('accepts a custom license when no catalog license is selected', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['licenses'] = [];
        $data['customLicenses'] = [
            [
                'name' => 'Community Data License',
                'uri' => 'https://example.test/licenses/community-data',
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertJsonMissingValidationErrors(['licenses', 'customLicenses.0.name', 'customLicenses.0.uri']);
    });

    it('requires a URL for custom licenses', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['licenses'] = [];
        $data['customLicenses'] = [
            [
                'name' => 'Community Data License',
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['customLicenses.0.uri'])
            ->assertJsonMissingValidationErrors(['licenses']);
    });

    it('rejects unsafe custom license URL schemes', function () {
        $data = validResourcePayload($this->resourceType->id, $this->right->identifier);
        $data['licenses'] = [];
        $data['customLicenses'] = [
            [
                'name' => 'Unsafe License',
                'uri' => 'javascript:alert(1)',
            ],
        ];

        $response = $this->actingAs($this->user)
            ->postJson('/editor/resources', $data);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['customLicenses.0.uri']);

        $errors = $response->json('errors');
        $message = $errors['customLicenses.0.uri'][0] ?? null;

        expect($message)->toBe('[Licenses & Rights] The Custom license #1 license text URL must use http or https protocol.');
        expect($message)->not->toContain('customLicenses.0.uri');
    });
});

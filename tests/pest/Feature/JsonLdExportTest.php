<?php

declare(strict_types=1);

use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceCreator;
use App\Models\ResourceType;
use App\Models\TitleType;
use App\Models\User;
use App\Services\DataCiteJsonLdContextService;
use App\Services\DataCiteLinkedDataExporter;
use Illuminate\Foundation\Testing\RefreshDatabase;

uses(RefreshDatabase::class);

dataset('igsn datacite download formats', [
    'Default JSON' => 'json',
    'Default JSON-LD' => 'jsonld',
    'XSD profile JSON' => 'json?revision=v2',
    'XSD profile JSON-LD' => 'jsonld?revision=v2',
]);

beforeEach(function () {
    $this->artisan('db:seed', ['--class' => 'TitleTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'ResourceTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'DateTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'DescriptionTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'ContributorTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'IdentifierTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'RelationTypeSeeder']);
    $this->artisan('db:seed', ['--class' => 'LanguageSeeder']);
    $this->artisan('db:seed', ['--class' => 'PublisherSeeder']);
});

describe('Resource JSON-LD Export', function () {
    it('exports resource as DataCite Linked Data JSON-LD', function () {
        $user = User::factory()->create();
        $resource = createJsonLdTestResource();

        $response = $this->actingAs($user)
            ->get(route('resources.export-jsonld', $resource));

        $response->assertOk();
        expect($response->headers->get('Content-Type'))->toContain('application/ld+json');

        $contentDisposition = $response->headers->get('Content-Disposition');
        expect($contentDisposition)->toContain('attachment');
        expect($contentDisposition)->toContain('.jsonld');

        $json = json_decode($response->content(), true);
        expect($json['@context'])->toBe(app(DataCiteJsonLdContextService::class)->url());
        expect($json['@type'])->toBe('Resource');
        expect($json)->toHaveKey('titles');
        expect($json)->toHaveKey('publicationYear');
    });

    it('includes @id when resource has DOI', function () {
        $user = User::factory()->create();
        $resource = createJsonLdTestResource('10.5880/test.jsonld.001');

        $response = $this->actingAs($user)
            ->get(route('resources.export-jsonld', $resource));

        $json = json_decode($response->content(), true);
        expect($json['@id'])->toBe('https://doi.org/10.5880/test.jsonld.001');
    });

    it('requires authentication', function () {
        $resource = createJsonLdTestResource();

        $response = $this->get(route('resources.export-jsonld', $resource));

        $response->assertRedirect('/login');
    });

    it('returns 404 for non-existent resource', function () {
        $user = User::factory()->create();

        $response = $this->actingAs($user)
            ->get('/resources/99999/export-jsonld');

        $response->assertNotFound();
    });
});

describe('IGSN JSON-LD Export', function () {
    it('exports IGSN as DataCite Linked Data JSON-LD', function () {
        $user = User::factory()->create();
        $resource = createIgsnJsonLdTestResource();

        $response = $this->actingAs($user)
            ->get(route('igsns.export.jsonld', $resource));

        $response->assertOk()
            ->assertHeader('Content-Type', 'application/ld+json; charset=utf-8')
            ->assertDownload('igsn-10.5880-IGSN-JSONLD-TEST-001.jsonld')
            ->assertJsonPath('@context', app(DataCiteJsonLdContextService::class)->url())
            ->assertJsonPath('@type', 'Resource')
            ->assertJsonPath('@id', 'https://doi.org/10.5880/IGSN-JSONLD-TEST-001')
            ->assertJsonPath('publicationYear.value', '2025')
            ->assertJsonStructure(['titles', 'creators', 'publisher', 'resourceType']);
    });

    it('downloads JSON-LD for a registered IGSN with a point, bounding box, and polygon', function () {
        $resource = createIgsnJsonLdTestResource();
        $resource->geoLocations()->create([
            'place' => 'Sample location',
            'point_longitude' => 13.1,
            'point_latitude' => 0.00000001,
            'west_bound_longitude' => 13.0,
            'east_bound_longitude' => 14.0,
            'south_bound_latitude' => 0.0,
            'north_bound_latitude' => 1.0,
            'polygon_points' => [
                ['longitude' => 13.0, 'latitude' => 0.0],
                ['longitude' => 14.0, 'latitude' => 0.0],
                ['longitude' => 13.0, 'latitude' => 1.0],
            ],
            'in_polygon_point_longitude' => 13.3,
            'in_polygon_point_latitude' => 0.2,
        ]);

        $this->actingAs(User::factory()->create())
            ->get(route('igsns.export.jsonld', $resource))
            ->assertOk()
            ->assertDownload('igsn-10.5880-IGSN-JSONLD-TEST-001.jsonld')
            ->assertJsonPath('geoLocations.geoLocation.geoLocationPoint.pointLongitude.value', '13.1')
            ->assertJsonPath('geoLocations.geoLocation.geoLocationPoint.pointLatitude.value', '1.0E-8')
            ->assertJsonPath('geoLocations.geoLocation.geoLocationBox.westBoundLongitude.value', '13')
            ->assertJsonPath('geoLocations.geoLocation.geoLocationPolygon.polygonPoint.3.pointLongitude.value', '13')
            ->assertJsonPath('geoLocations.geoLocation.geoLocationPolygon.inPolygonPoint.pointLatitude.value', '0.2');
    });

    it('validates the generated Default JSON-LD output even when stored metadata is valid', function (string $field, mixed $value, string $diagnostic) {
        $resource = createIgsnJsonLdTestResource();
        $document = app(DataCiteLinkedDataExporter::class)->export($resource);
        if ($value === null) {
            unset($document[$field]);
        } else {
            $document[$field] = $value;
        }
        $this->mock(DataCiteLinkedDataExporter::class)->shouldReceive('export')->once()->andReturn($document);

        $response = $this->actingAs(User::factory()->create())
            ->get(route('igsns.export.jsonld', $resource))
            ->assertUnprocessable()
            ->assertHeaderMissing('Content-Disposition')
            ->assertJsonStructure(['message']);

        expect($response->getContent())->toContain($diagnostic);
    })->with([
        'omitted publication year' => ['publicationYear', null, 'publicationYear'],
        'invalid publication year' => ['publicationYear', ['value' => 'abcd'], 'publicationYear'],
        'omitted titles' => ['titles', null, 'titles'],
        'unsupported context' => ['@context', 'https://example.test/other-context.jsonld', 'Unsupported JSON-LD context'],
    ]);

    it('rejects invalid coordinates and unsupported coordinate fields in the JSON-LD output', function (string $field, mixed $value, string $diagnostic) {
        $resource = createIgsnJsonLdTestResource();
        $document = app(DataCiteLinkedDataExporter::class)->export($resource);
        $document['geoLocations']['geoLocation']['geoLocationPoint'] = [
            'pointLongitude' => ['value' => '13.1'],
            'pointLatitude' => ['value' => '52.3'],
            $field => ['value' => $value],
        ];
        $this->mock(DataCiteLinkedDataExporter::class)->shouldReceive('export')->once()->andReturn($document);

        $response = $this->actingAs(User::factory()->create())
            ->get(route('igsns.export.jsonld', $resource))
            ->assertUnprocessable()
            ->assertHeaderMissing('Content-Disposition');

        expect($response->getContent())->toContain($diagnostic);
    })->with([
        'non-numeric longitude' => ['pointLongitude', 'west', 'pointLongitude'],
        'boolean longitude' => ['pointLongitude', true, 'pointLongitude'],
        'non-finite longitude' => ['pointLongitude', '1e1000', 'pointLongitude'],
        'latitude outside the valid range' => ['pointLatitude', '90.1', 'pointLatitude'],
        'unsupported property' => ['unknownCoordinate', '0.5', 'Unsupported DataCite JSON-LD field: unknownCoordinate'],
    ]);

    it('exports the proven DOI of a verified legacy IGSN with a local handle', function () {
        config(['datacite.production.igsn_prefix' => '10.5880']);
        $resource = createIgsnJsonLdTestResource();
        $resource->update(['doi' => 'LEGACY123']);
        $resource->igsnMetadata->forceFill([
            'upload_status' => IgsnMetadata::STATUS_UPLOADED,
            'publication_check' => ['environment' => 'production', 'owned' => true, 'state' => 'findable', 'doi' => '10.5880/LEGACY123'],
        ])->save();

        $this->actingAs(User::factory()->create())
            ->get(route('igsns.export.jsonld', $resource))
            ->assertOk()
            ->assertDownload('igsn-LEGACY123.jsonld')
            ->assertJsonPath('@id', 'https://doi.org/10.5880/legacy123');

        $response = $this->get(route('igsns.export.json', $resource))
            ->assertOk()
            ->assertDownload('igsn-LEGACY123.json');
        $export = json_decode($response->streamedContent(), true, flags: JSON_THROW_ON_ERROR);

        expect($export['data']['attributes']['doi'])->toBe('10.5880/legacy123')
            ->and($resource->refresh()->doi)->toBe('LEGACY123');
    });

    it('returns 404 for non-IGSN resources', function () {
        $user = User::factory()->create();
        $resource = createJsonLdTestResource();

        $response = $this->actingAs($user)
            ->get(route('igsns.export.jsonld', $resource));

        $response->assertNotFound();
    });

    it('requires authentication', function () {
        $resource = createIgsnJsonLdTestResource();

        $response = $this->get(route('igsns.export.jsonld', $resource));

        $response->assertRedirect('/login');
    });
});

it('requires confirmed IGSN registration in all DataCite download formats', function (?int $year, array $metadata, string $format) {
    $resource = createIgsnJsonLdTestResource();
    $resource->update(['publication_year' => $year]);
    $resource->igsnMetadata->update($metadata);

    $this->actingAs(User::factory()->create())
        ->get("/igsns/{$resource->id}/export/{$format}")
        ->assertUnprocessable()
        ->assertHeaderMissing('Content-Disposition')
        ->assertJsonPath('error', 'igsn_registration_required')
        ->assertJsonStructure(['message']);
})->with([
    'new CSV import' => [null, ['upload_status' => IgsnMetadata::STATUS_UPLOADED]],
    'older import with a year' => [2025, ['upload_status' => IgsnMetadata::STATUS_UPLOADED]],
    'legacy status awaiting verification' => [2025, ['registration_needs_verification' => true]],
    'simulation' => [2025, ['upload_status' => IgsnMetadata::STATUS_UPLOADED, 'simulated_registered_at' => '2025-01-01 00:00:00']],
])->with('igsn datacite download formats');

it('rejects a confirmed IGSN with a missing or invalid publication year in all DataCite download formats', function (?int $year, string $format) {
    $resource = createIgsnJsonLdTestResource();
    $resource->update(['publication_year' => $year]);

    $response = $this->actingAs(User::factory()->create())
        ->get("/igsns/{$resource->id}/export/{$format}")
        ->assertUnprocessable()
        ->assertHeaderMissing('Content-Disposition')
        ->assertJsonStructure(['message']);

    expect($response->getContent())->toContain('publicationYear');
})->with(['missing' => [null], 'three digits' => [999]])->with('igsn datacite download formats');

describe('Landing Page JSON-LD Export', function () {
    it('exports published landing page as DataCite Linked Data JSON-LD', function () {
        $resource = createJsonLdTestResource('10.5880/test.jsonld.lp');

        $landingPage = LandingPage::factory()->published()->create([
            'resource_id' => $resource->id,
            'doi_prefix' => '10.5880/test.jsonld.lp',
            'slug' => 'test-jsonld-dataset',
            'template' => 'default_gfz',
        ]);

        $response = $this->get('/10.5880/test.jsonld.lp/test-jsonld-dataset/jsonld');

        $response->assertOk();
        expect($response->headers->get('Content-Type'))->toContain('application/ld+json');

        $json = json_decode($response->content(), true);
        expect($json['@context'])->toBe(app(DataCiteJsonLdContextService::class)->url());
        expect($json['@type'])->toBe('Resource');
        expect($json['@id'])->toBe('https://doi.org/10.5880/test.jsonld.lp');
    });

    it('returns 404 for draft landing pages', function () {
        $resource = createJsonLdTestResource('10.5880/test.jsonld.draft');

        LandingPage::factory()->draft()->create([
            'resource_id' => $resource->id,
            'doi_prefix' => '10.5880/test.jsonld.draft',
            'slug' => 'draft-jsonld-dataset',
            'template' => 'default_gfz',
        ]);

        $response = $this->get('/10.5880/test.jsonld.draft/draft-jsonld-dataset/jsonld');

        $response->assertNotFound();
    });

    it('returns 404 for non-existent landing pages', function () {
        $response = $this->get('/10.5880/nonexistent/unknown-slug/jsonld');

        $response->assertNotFound();
    });

    it('does not require authentication for public landing pages', function () {
        $resource = createJsonLdTestResource('10.5880/test.public.jsonld');

        LandingPage::factory()->published()->create([
            'resource_id' => $resource->id,
            'doi_prefix' => '10.5880/test.public.jsonld',
            'slug' => 'public-jsonld-dataset',
            'template' => 'default_gfz',
        ]);

        $response = $this->get('/10.5880/test.public.jsonld/public-jsonld-dataset/jsonld');

        $response->assertOk();
    });

    it('includes proper content-disposition filename', function () {
        $resource = createJsonLdTestResource('10.5880/test.jsonld.fn');

        LandingPage::factory()->published()->create([
            'resource_id' => $resource->id,
            'doi_prefix' => '10.5880/test.jsonld.fn',
            'slug' => 'my-dataset',
            'template' => 'default_gfz',
        ]);

        $response = $this->get('/10.5880/test.jsonld.fn/my-dataset/jsonld');

        $contentDisposition = $response->headers->get('Content-Disposition');
        expect($contentDisposition)->toContain('my-dataset-datacite-ld.jsonld');
    });
});

// --- Helpers ---

function createJsonLdTestResource(?string $doi = '10.5880/test.jsonld.001'): Resource
{
    $mainTitleType = TitleType::where('slug', 'MainTitle')->first();

    $resource = Resource::factory()->create([
        'doi' => $doi,
        'publication_year' => 2025,
    ]);

    $resource->titles()->create([
        'value' => 'JSON-LD Test Resource',
        'title_type_id' => $mainTitleType?->id,
    ]);

    $person = Person::factory()->create([
        'family_name' => 'Test',
        'given_name' => 'Author',
    ]);

    ResourceCreator::create([
        'resource_id' => $resource->id,
        'creatorable_type' => Person::class,
        'creatorable_id' => $person->id,
        'position' => 1,
    ]);

    return $resource;
}

function createIgsnJsonLdTestResource(): Resource
{
    $physicalObjectType = ResourceType::where('slug', 'physical-object')->first();
    $mainTitleType = TitleType::where('slug', 'MainTitle')->first();

    $resource = Resource::factory()->create([
        'resource_type_id' => $physicalObjectType->id,
        'doi' => '10.5880/IGSN-JSONLD-TEST-001',
        'publication_year' => 2025,
    ]);

    $resource->titles()->create([
        'value' => 'IGSN JSON-LD Test Sample',
        'title_type_id' => $mainTitleType?->id,
    ]);

    $person = Person::factory()->create([
        'family_name' => 'Sample',
        'given_name' => 'Collector',
    ]);

    ResourceCreator::create([
        'resource_id' => $resource->id,
        'creatorable_type' => Person::class,
        'creatorable_id' => $person->id,
        'position' => 1,
    ]);

    IgsnMetadata::create([
        'resource_id' => $resource->id,
        'sample_type' => 'Rock',
        'material' => 'Granite',
        'upload_status' => IgsnMetadata::STATUS_REGISTERED,
    ]);

    return $resource;
}

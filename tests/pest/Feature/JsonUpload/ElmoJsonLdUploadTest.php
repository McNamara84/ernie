<?php

declare(strict_types=1);

use App\Http\Controllers\UploadJsonController;
use App\Models\Resource;
use App\Models\User;
use App\Services\DataCiteJsonLdContextService;
use App\Services\DataCiteJsonLdToJsonConverterService;
use Database\Seeders\ResourceTypeSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Testing\TestResponse;

uses(RefreshDatabase::class);

covers(UploadJsonController::class, DataCiteJsonLdContextService::class);

/**
 * JSON-LD as ELMO saves it for a new dataset: derived from DataCite XML, without DOI.
 *
 * @return array<string, mixed>
 */
function elmoUploadDocument(): array
{
    return json_decode((string) file_get_contents(base_path('tests/pest/Fixtures/JsonLd/elmo-new-dataset.jsonld')), true, flags: JSON_THROW_ON_ERROR);
}

/**
 * @param  array<string, mixed>  $document
 */
function uploadElmoJsonLd(array $document, string $route = '/dashboard/upload-json'): TestResponse
{
    $file = UploadedFile::fake()->createWithContent('elmo-dataset.jsonld', json_encode($document, JSON_THROW_ON_ERROR));

    return test()->postJson($route, ['file' => $file]);
}

beforeEach(function () {
    $this->seed(ResourceTypeSeeder::class);
    $this->actingAs(User::factory()->create());
});

it('imports a new ELMO dataset without DOI like the XML upload', function (string $legacy) {
    $document = elmoUploadDocument();
    $document['@context'] = $legacy;

    $response = uploadElmoJsonLd($document);

    $response->assertOk()->assertJsonStructure(['resourceId', 'sessionKey']);
    $resource = Resource::with('titles')->findOrFail($response->json('resourceId'));
    expect($resource->doi)->toBeNull()
        ->and($resource->titles->pluck('value')->all())->toBe(['Seismic records of the ELMO test array']);

    $data = getJsonUploadData($response);
    expect($data['doi'] ?? null)->toBeEmpty()
        ->and($data['year'])->toBe('2026')
        ->and($data['titles'][0]['title'])->toBe('Seismic records of the ELMO test array')
        ->and($data['authors'])->toHaveCount(1)
        ->and($data['authors'][0]['firstName'])->toBe('Jane')
        ->and($data['authors'][0]['lastName'])->toBe('Doe')
        ->and($data['authors'][0]['orcid'])->toContain('0000-0002-1825-0097')
        ->and(json_encode($data['authors'][0]['affiliations'], JSON_THROW_ON_ERROR))->toContain('04z8jg394')
        ->and(json_encode($data['contributors'], JSON_THROW_ON_ERROR))->toContain('Roe', 'ELMO Test Laboratory')
        ->and($data['descriptions'][0]['description'])->toBe('Records of a temporary seismic test array, saved as JSON-LD in ELMO.')
        ->and((float) $data['coverages'][0]['latMin'])->toBe(47.37)
        ->and((float) $data['coverages'][0]['lonMax'])->toBe(10.45)
        ->and($data['fundingReferences'][0]['funderName'])->toBe('Deutsche Forschungsgemeinschaft')
        ->and($data['fundingReferences'][0]['awardNumber'])->toBe('12345678');
})->with(DataCiteJsonLdContextService::LEGACY_CONTEXTS);

it('imports ELMO JSON-LD through the Data Editor preview as well', function () {
    $response = uploadElmoJsonLd(elmoUploadDocument(), '/editor/upload-json/preview');

    expect($response->status())->toBeLessThan(400)
        ->and($response->json('error.code'))->not->toBe('json_ld_conversion_error');
});

it('keeps the DOI of an ELMO dataset that already has one', function () {
    $document = elmoUploadDocument();
    $document['@id'] = 'https://doi.org/10.5880/elmo.2026.001';
    $document['identifier']['value'] = '10.5880/elmo.2026.001';

    $response = uploadElmoJsonLd($document);

    $response->assertOk();
    expect(Resource::findOrFail($response->json('resourceId'))->doi)->toBe('10.5880/elmo.2026.001');
});

it('reports a missing required field of an ELMO file as a schema error', function () {
    $document = elmoUploadDocument();
    $document['publicationYear'] = [];
    $before = Resource::count();

    $response = uploadElmoJsonLd($document);

    // The schema reports a missing required property at the document root.
    $response->assertStatus(422)
        ->assertJsonPath('error.code', 'json_schema_validation_error')
        ->assertJsonPath('errors.0.field', '/');
    expect(Resource::count())->toBe($before);
});

it('names the reason when a JSON-LD file is rejected', function (array $changes, string $reason) {
    $document = array_replace(elmoUploadDocument(), $changes);
    $before = Resource::count();

    $response = uploadElmoJsonLd($document);

    $message = 'The JSON-LD file could not be converted to DataCite JSON: '.$reason;
    $response->assertStatus(422)
        ->assertJsonPath('error.code', 'json_ld_conversion_error')
        ->assertJsonPath('message', $message)
        ->assertJsonPath('error.message', $message);
    expect(Resource::count())->toBe($before);
})->with([
    'description with a line break element' => [
        ['descriptions' => ['description' => ['attrs' => ['descriptionType' => 'Abstract'], 'br' => [], 'value' => 'Line']]],
        'Unsupported DataCite JSON-LD field: br.',
    ],
    'affiliation identifier without name' => [
        ['creators' => ['creator' => ['creatorName' => ['value' => 'Doe, Jane'], 'affiliation' => ['attrs' => ['affiliationIdentifier' => 'https://ror.org/04z8jg394']]]]],
        'Invalid DataCite JSON-LD affiliation: expected a scalar value.',
    ],
    'empty unknown root field' => [
        ['unexpected' => []],
        'Unsupported DataCite JSON-LD field: unexpected.',
    ],
    'attribute of another term on an empty literal' => [
        ['language' => ['attrs' => ['dateType' => 'Created']]],
        'Invalid DataCite JSON-LD language: expected a scalar value.',
    ],
    'unknown context' => [
        ['@context' => 'https://example.org/context.jsonld'],
        'Unsupported JSON-LD context. Upload an ERNIE DataCite JSON-LD export or DataCite JSON/XML.',
    ],
]);

it('keeps the strict profile for ERNIE JSON-LD and names the reason', function () {
    $document = elmoUploadDocument();
    $document['@context'] = app(DataCiteJsonLdContextService::class)->url();

    uploadElmoJsonLd($document)
        ->assertStatus(422)
        ->assertJsonPath('error.code', 'json_ld_conversion_error')
        ->assertJsonPath('message', 'The JSON-LD file could not be converted to DataCite JSON: Invalid DataCite JSON-LD identifier: expected a scalar value.');
});

it('keeps the generic message for unexpected conversion errors', function () {
    $converter = Mockery::mock(DataCiteJsonLdToJsonConverterService::class);
    $converter->shouldReceive('convert')->andThrow(new RuntimeException('Internal converter detail'));
    $this->app->instance(DataCiteJsonLdToJsonConverterService::class, $converter);

    $response = uploadElmoJsonLd(elmoUploadDocument());

    $response->assertStatus(422)
        ->assertJsonPath('error.code', 'json_ld_conversion_error')
        ->assertJsonPath('message', 'The JSON-LD file could not be converted to DataCite JSON.');
    expect($response->getContent())->not->toContain('Internal converter detail');
});

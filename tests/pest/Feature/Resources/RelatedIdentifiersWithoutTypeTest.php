<?php

declare(strict_types=1);

use App\Exceptions\DataCiteVerificationException;
use App\Models\Community;
use App\Models\LandingPage;
use App\Models\RelatedIdentifier;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\Right;
use App\Models\User;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteLinkedDataExporter;
use App\Services\DataCitePayloadService;
use App\Services\DataCiteXmlExporter;
use App\Services\DcatAp\DcatApRdfXmlExporter;
use App\Services\Editor\EditorDataTransformer;
use App\Services\Iso19115\Iso19115JsonExporter;
use App\Services\Iso19115\Iso19115XmlExporter;
use App\Services\LandingPageResourceTransformer;
use App\Services\OaiPmh\DublinCoreMapper;
use App\Services\SchemaOrgJsonLdExporter;
use Database\Seeders\ContributorTypeSeeder;
use Database\Seeders\DescriptionTypeSeeder;
use Database\Seeders\IdentifierTypeSeeder;
use Database\Seeders\LanguageSeeder;
use Database\Seeders\PublisherSeeder;
use Database\Seeders\RelationTypeSeeder;
use Database\Seeders\ResourceTypeSeeder;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;

beforeEach(function (): void {
    Http::preventStrayRequests();
    $this->seed([
        TitleTypeSeeder::class, DescriptionTypeSeeder::class,
        IdentifierTypeSeeder::class, RelationTypeSeeder::class,
        ResourceTypeSeeder::class, ContributorTypeSeeder::class,
        LanguageSeeder::class, PublisherSeeder::class,
    ]);
    $this->actingAs(User::factory()->curator()->create());
    $right = Right::factory()->create();
    $community = Community::create(['name' => 'Related work test community']);
    $this->payload = [
        'year' => 2026, 'resourceType' => ResourceType::where('slug', 'dataset')->firstOrFail()->id,
        'accessLevel' => 'open', 'titles' => [['title' => 'Untyped relation', 'titleType' => 'MainTitle']],
        'licenses' => [$right->identifier], 'community_id' => $community->id,
        'authors' => [['type' => 'person', 'firstName' => 'Ada', 'lastName' => 'Lovelace', 'isContact' => false, 'affiliations' => [], 'position' => 0]],
        'descriptions' => [['descriptionType' => 'Abstract', 'description' => 'A draft with an untyped relation.']],
    ];
    $this->relation = fn (?string $type, string $identifier = '20.500.12345/abc'): array => [
        'identifier' => $identifier, 'identifierType' => $type, 'relationType' => 'IsDerivedFrom',
    ];
    $this->saveDraft = function (array $relations, ?int $resourceId = null): Resource {
        $this->postJson('/editor/resources/draft', [
            ...$this->payload, 'relatedIdentifiers' => $relations, 'resourceId' => $resourceId,
        ])->assertSuccessful();

        return Resource::with(['titles.titleType', 'descriptions.descriptionType'])->findOrFail($resourceId ?? Resource::max('id'));
    };
});

function untypedRelationXml(string $relatedIdentifiers): UploadedFile
{
    return UploadedFile::fake()->createWithContent('untyped.xml', <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns="http://datacite.org/schema/kernel-4">
    <titles><title>Imported from ELMO</title></titles>
    <publicationYear>2026</publicationYear>
    <relatedIdentifiers>{$relatedIdentifiers}</relatedIdentifiers>
</resource>
XML);
}

it('imports an entry without a recognised type as incomplete', function (string $attribute): void {
    $response = $this->postJson('/dashboard/upload-xml', ['file' => untypedRelationXml(
        '<relatedIdentifier relatedIdentifierType="DOI" relationType="Cites">10.5880/typed</relatedIdentifier>'
        .'<relatedIdentifier '.$attribute.' relationType="References">hdl:20.500.12345/abc</relatedIdentifier>'
    )])->assertOk()
        ->assertJsonPath('relatedIdentifiersWithoutType', 1)
        ->assertJsonPath('relatedIdentifiersNotImported', []);

    $resource = Resource::findOrFail($response->json('resourceId'));
    [$typed, $untyped] = $resource->relatedIdentifiers()->orderBy('position')->get();
    expect($typed->isIncomplete())->toBeFalse()
        ->and($untyped->isIncomplete())->toBeTrue()
        ->and($untyped->identifier)->toBe('hdl:20.500.12345/abc')
        ->and($untyped->relationType->slug)->toBe('References')
        ->and(app(EditorDataTransformer::class)->transformRelatedIdentifiers($resource)[1])
        ->toMatchArray(['identifier' => 'hdl:20.500.12345/abc', 'identifier_type' => '', 'relation_type' => 'References']);
})->with([
    'empty' => 'relatedIdentifierType=""',
    'blank' => 'relatedIdentifierType="  "',
    'missing' => '',
    'unsupported' => 'relatedIdentifierType="Local ID"',
]);

it('names every entry that cannot be imported', function (string $url): void {
    $this->postJson($url, ['file' => untypedRelationXml(
        '<relatedIdentifier relatedIdentifierType="" relationType="References">swh:1:rel:abc</relatedIdentifier>'
        .'<relatedIdentifier relatedIdentifierType="Handle" relationType="">20.500.12345/abc</relatedIdentifier>'
        .'<relatedIdentifier relatedIdentifierType="Handle" relationType="References"></relatedIdentifier>'
    )])->assertOk()
        ->assertJsonPath('relatedIdentifiersWithoutType', 1)
        ->assertJsonPath('relatedIdentifiersNotImported', [
            ['entry' => 2, 'identifier' => '20.500.12345/abc', 'reason' => 'The relation type is missing.'],
            ['entry' => 3, 'identifier' => '', 'reason' => 'The identifier is empty.'],
        ]);
})->with(['Import Hub' => '/dashboard/upload-xml', 'editor preview' => '/editor/upload-xml/preview']);

it('hands untyped entries to the editor through the upload preview', function (): void {
    $this->postJson('/editor/upload-xml/preview', ['file' => untypedRelationXml(
        '<relatedIdentifier relatedIdentifierType="" relationType="References">hdl:20.500.12345/abc</relatedIdentifier>'
    )])->assertOk()
        ->assertJsonPath('metadata.relatedWorks.0.identifier', 'hdl:20.500.12345/abc')
        ->assertJsonPath('metadata.relatedWorks.0.identifier_type', '');
});

it('keeps an untyped entry in the draft until a curator chooses the type', function (?string $empty): void {
    $resource = ($this->saveDraft)([($this->relation)($empty)]);
    $entry = $resource->relatedIdentifiers()->sole();
    expect($entry->identifier_type_id)->toBeNull()
        ->and($resource->isComplete())->toBeFalse()
        ->and($resource->publicStatus())->toBe('draft');

    $updated = ($this->saveDraft)([['id' => $entry->id, ...($this->relation)('Handle')]], $resource->id);
    expect($updated->relatedIdentifiers()->sole())
        ->id->toBe($entry->id)
        ->identifierType->slug->toBe('Handle')
        ->and($updated->isComplete())->toBeTrue();
})->with(['empty string' => '', 'null' => null]);

it('still requires a known type on Validate and rejects unknown types in drafts', function (): void {
    $this->postJson('/editor/resources', [...$this->payload, 'relatedIdentifiers' => [($this->relation)('')]])
        ->assertUnprocessable()->assertJsonValidationErrors('relatedIdentifiers.0.identifierType');
    $this->postJson('/editor/resources/draft', [...$this->payload, 'relatedIdentifiers' => [($this->relation)('Local ID')]])
        ->assertUnprocessable()->assertJsonValidationErrors('relatedIdentifiers.0.identifierType');
    expect(RelatedIdentifier::count())->toBe(0);
});

it('leaves untyped entries out of every export and the landing page', function (): void {
    config(['dcatap.enabled' => true]);
    $resource = ($this->saveDraft)([
        ($this->relation)('Handle', '20.500.12345/typed'),
        ($this->relation)(null, '20.500.12345/untyped'),
    ]);
    $resource->update(['doi' => '10.5880/untyped.relation']);
    LandingPage::factory()->published()->create(['resource_id' => $resource->id, 'doi_prefix' => $resource->doi, 'slug' => 'untyped-relation']);

    $exports = [
        'DataCite XML' => app(DataCiteXmlExporter::class)->export($resource->fresh()),
        'DataCite JSON' => json_encode(app(DataCiteJsonExporter::class)->export($resource->fresh()), JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES),
        'DataCite JSON-LD' => json_encode(app(DataCiteLinkedDataExporter::class)->export($resource->fresh()), JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES),
        'ISO 19115 XML' => app(Iso19115XmlExporter::class)->export($resource->fresh()),
        'ISO 19115 JSON' => json_encode(app(Iso19115JsonExporter::class)->export($resource->fresh()), JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES),
        'DCAT-AP' => app(DcatApRdfXmlExporter::class)->export($resource->fresh()),
        'Dublin Core' => json_encode(app(DublinCoreMapper::class)->map($resource->fresh()), JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES),
        'landing page' => json_encode(app(LandingPageResourceTransformer::class)->transform($resource->fresh())['related_identifiers'], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES),
    ];
    foreach ($exports as $name => $export) {
        expect($export)->toContain('20.500.12345/typed')
            ->and(str_contains($export, '20.500.12345/untyped'))->toBeFalse($name);
    }
    expect(json_encode(app(SchemaOrgJsonLdExporter::class)->export($resource->fresh()), JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES))
        ->not->toContain('20.500.12345/untyped');
});

it('refuses to send an untyped entry to DataCite', function (): void {
    $resource = ($this->saveDraft)([($this->relation)(null)]);
    $payloads = app(DataCitePayloadService::class);
    expect(fn () => $payloads->publication($resource->fresh(), '10.83279', ['10.83279'], false))
        ->toThrow(DataCiteVerificationException::class, 'Choose an identifier type for every entry in Related Work');

    $resource->update(['doi' => '10.83279/untyped']);
    LandingPage::factory()->published()->create(['resource_id' => $resource->id, 'doi_prefix' => $resource->doi, 'slug' => 'untyped']);
    expect(fn () => $payloads->metadataUpdate($resource->fresh()))
        ->toThrow(DataCiteVerificationException::class, 'Choose an identifier type for every entry in Related Work');
    Http::assertNothingSent();
});

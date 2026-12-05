<?php

declare(strict_types=1);

use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\TitleType;
use App\Models\User;
use App\Services\DataCiteJsonLdContextService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;

uses(RefreshDatabase::class);

function editorPreviewXml(string $doi = '10.5880/preview', string $relatedItems = ''): UploadedFile
{
    $xml = <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns="http://datacite.org/schema/kernel-4">
    <identifier identifierType="DOI">{$doi}</identifier>
    <titles><title>Imported title</title></titles>
    {$relatedItems}
</resource>
XML;

    return UploadedFile::fake()->createWithContent('import.xml', $xml);
}

test('XML and JSON uploads preserve formats and size meanings through preview and draft persistence', function (string $format, bool $preview) {
    $this->actingAs(User::factory()->curator()->create());
    $type = ResourceType::firstOrCreate(['slug' => 'dataset'], ['name' => 'Dataset']);
    if ($format === 'xml') {
        $file = editorPreviewXml(relatedItems: '<resourceType resourceTypeGeneral="Dataset">Dataset</resourceType><formats><format>text/csv</format><format>application/x-legacy-format</format></formats><sizes><size>2048 Uncompressed Primary Data Size [bytes]</size><size>15 pages</size></sizes>');
    } elseif ($format === 'jsonld') {
        $file = UploadedFile::fake()->createWithContent('content.jsonld', json_encode([
            '@context' => app(DataCiteJsonLdContextService::class)->url(),
            'titles' => ['title' => ['value' => 'Imported title']],
            'creators' => ['creator' => ['creatorName' => ['value' => 'Doe, Jane']]],
            'publisher' => ['value' => 'GFZ Data Services'],
            'publicationYear' => ['value' => '2026'],
            'resourceType' => ['attrs' => ['resourceTypeGeneral' => 'Dataset'], 'value' => 'Dataset'],
            'formats' => ['format' => [['value' => 'text/csv'], ['value' => 'application/x-legacy-format']]],
            'sizes' => ['size' => [['value' => '2048 Uncompressed Primary Data Size [bytes]'], ['value' => '15 pages']]],
        ], JSON_THROW_ON_ERROR));
    } else {
        $file = UploadedFile::fake()->createWithContent('content.json', dataCiteJson(minimalAttributes([
            'formats' => ['text/csv', 'application/x-legacy-format'],
            'sizes' => ['2048 Uncompressed Primary Data Size [bytes]', '15 pages'],
        ])));
    }
    $routeFormat = $format === 'xml' ? 'xml' : 'json';
    $url = $preview ? route('editor.upload-'.$routeFormat.'.preview') : '/dashboard/upload-'.$routeFormat;
    $response = $this->postJson($url, ['file' => $file])->assertSuccessful();
    if ($preview) {
        $response->assertJsonPath('metadata.formats.0.value', 'text/csv')
            ->assertJsonPath('metadata.sizes.0.type', 'Uncompressed Primary Data Size')
            ->assertJsonPath('metadata.sizes.1.editable', false);
        $data = $response->json('metadata');
        $sizes = array_map(fn (array $row) => array_diff_key($row, ['editable' => true]), $data['sizes']);
        $this->postJson('/editor/resources/draft', ['intent' => 'save-draft', 'resourceType' => $type->id,
            'titles' => $data['titles'], 'formats' => $data['formats'], 'sizes' => $sizes,
        ])->assertCreated();
    }
    $resource = Resource::latest('id')->firstOrFail();
    expect($resource->formats()->pluck('value')->all())->toBe(['text/csv', 'application/x-legacy-format'])
        ->and($resource->sizes()->first()->export_string)->toBe('2048 Uncompressed Primary Data Size [bytes]')
        ->and($resource->sizes()->latest('id')->first()->unit)->toBe('pages');
    $this->assertDatabaseCount('content_metadata_import_rows', 0);
})->with(['xml', 'json', 'jsonld'])->with([true, false]);

test('editor XML preview returns parsed metadata without creating a draft or session', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    $existing = Resource::factory()->create(['doi' => '10.5880/preview']);
    $before = Resource::count();

    $this->postJson(route('editor.upload-xml.preview'), ['file' => editorPreviewXml()])
        ->assertOk()
        ->assertJsonPath('metadata.doi', '10.5880/preview')
        ->assertJsonPath('metadata.titles.0.title', 'Imported title')
        ->assertJsonMissingPath('resourceId')
        ->assertJsonMissingPath('sessionKey');

    expect(Resource::count())->toBe($before)
        ->and(Resource::find($existing->id)?->doi)->toBe('10.5880/preview');
});

test('editor upload preview keeps institutional name identifiers separate from affiliations', function (string $format) {
    $this->actingAs(User::factory()->curator()->create());
    $institutionId = 'https://ror.org/04z8jg394';
    $affiliationId = 'https://ror.org/04wxnsj81';

    if ($format === 'xml') {
        $file = editorPreviewXml(relatedItems: <<<XML
<contributors>
    <contributor contributorType="Other">
        <contributorName nameType="Organizational">Analytical Society</contributorName>
        <nameIdentifier nameIdentifierScheme="ROR">{$institutionId}</nameIdentifier>
        <affiliation affiliationIdentifier="{$affiliationId}" affiliationIdentifierScheme="ROR">Research Institute</affiliation>
    </contributor>
</contributors>
XML);
    } else {
        $file = UploadedFile::fake()->createWithContent('institutions.json', dataCiteJson(minimalAttributes([
            'contributors' => [[
                'name' => 'Analytical Society',
                'nameType' => 'Organizational',
                'contributorType' => 'Other',
                'nameIdentifiers' => [['nameIdentifier' => $institutionId, 'nameIdentifierScheme' => 'ROR']],
                'affiliation' => [['name' => 'Research Institute', 'affiliationIdentifier' => $affiliationId, 'affiliationIdentifierScheme' => 'ROR']],
            ]],
        ])));
    }

    $this->postJson(route('editor.upload-'.$format.'.preview'), ['file' => $file])->assertOk()
        ->assertJsonPath('metadata.contributors.0.institutionName', 'Analytical Society')
        ->assertJsonPath('metadata.contributors.0.identifier', $institutionId)
        ->assertJsonPath('metadata.contributors.0.identifierType', 'ROR')
        ->assertJsonPath('metadata.contributors.0.affiliations.0.rorId', $affiliationId);
})->with(['xml', 'json']);

test('XML citations survive both draft save and autosave', function (string $intent) {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    ResourceType::create(['name' => 'Journal Article', 'slug' => 'journal-article']);
    RelationType::create(['name' => 'Cites', 'slug' => 'Cites']);

    $xml = '<relatedItems><relatedItem relatedItemType="JournalArticle" relationType="Cites">'
        .'<relatedItemIdentifier relatedItemIdentifierType="DOI">10.1234/cited</relatedItemIdentifier>'
        .'<titles><title xml:lang="es">Cited article</title></titles>'
        .'<creators><creator><creatorName nameType="Personal">Doe, Jane</creatorName></creator></creators>'
        .'</relatedItem></relatedItems>';
    $items = $this->postJson(route('editor.upload-xml.preview'), ['file' => editorPreviewXml(relatedItems: $xml)])
        ->assertOk()
        ->json('metadata.relatedItems');

    expect($items)->toHaveCount(1);
    expect($items[0]['titles'][0]['language'])->toBe('es');
    $this->postJson('/editor/resources/draft', [
        'intent' => $intent,
        'titles' => [['title' => 'Imported title', 'titleType' => 'main-title']],
        'relatedItems' => $items,
    ])->assertCreated();

    $item = Resource::latest('id')->firstOrFail()->relatedItems()->with(['titles', 'creators'])->sole();
    expect($item->related_item_type)->toBe('JournalArticle')
        ->and($item->identifier)->toBe('10.1234/cited')
        ->and($item->titles->sole()->title)->toBe('Cited article')
        ->and($item->titles->sole()->language)->toBe('es')
        ->and($item->creators->sole()->name)->toBe('Doe, Jane');
})->with(['save-draft', 'autosave']);

test('draft validation rejects incomplete inline citations', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    ResourceType::create(['name' => 'Journal Article', 'slug' => 'journal-article']);
    RelationType::create(['name' => 'Cites', 'slug' => 'Cites']);

    $this->postJson('/editor/resources/draft', [
        'intent' => 'save-draft',
        'titles' => [['title' => 'Draft title', 'titleType' => 'main-title']],
        'relatedItems' => [[
            'related_item_type' => 'JournalArticle',
            'relation_type_slug' => 'Cites',
            'titles' => [],
        ]],
    ])->assertUnprocessable()
        ->assertJsonValidationErrors('relatedItems.0.titles');

    expect(Resource::count())->toBe(0);
});

test('editor JSON preview returns parsed metadata without creating a draft', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    $before = Resource::count();
    $file = UploadedFile::fake()->createWithContent('import.json', dataCiteJson(minimalAttributes()));

    $this->postJson(route('editor.upload-json.preview'), ['file' => $file])
        ->assertOk()
        ->assertJsonPath('metadata.titles.0.title', 'Test Dataset')
        ->assertJsonMissingPath('resourceId');

    expect(Resource::count())->toBe($before);
});

test('editor JSON preview preserves title languages through draft save', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    TitleType::create(['name' => 'Subtitle', 'slug' => 'subtitle', 'is_active' => true]);
    $attributes = minimalAttributes([
        'titles' => [
            ['title' => 'English main title', 'lang' => 'en'],
            ['title' => 'Deutscher Untertitel', 'titleType' => 'Subtitle', 'lang' => 'de'],
        ],
    ]);

    $titles = $this->postJson(route('editor.upload-json.preview'), [
        'file' => UploadedFile::fake()->createWithContent('titles.json', dataCiteJson($attributes)),
    ])->assertOk()
        ->assertJsonPath('metadata.titles.0.language', 'en')
        ->assertJsonPath('metadata.titles.1.language', 'de')
        ->json('metadata.titles');

    $this->postJson('/editor/resources/draft', [
        'intent' => 'save-draft',
        'titles' => $titles,
    ])->assertCreated();

    $storedTitles = Resource::latest('id')->firstOrFail()->titles()->pluck('language', 'value');
    expect($storedTitles->all())->toBe([
        'English main title' => 'en',
        'Deutscher Untertitel' => 'de',
    ]);
});

test('editor JSON preview normalizes inline citations and persists them on draft save', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    ResourceType::create(['name' => 'Journal Article', 'slug' => 'journal-article']);
    RelationType::create(['name' => 'Cites', 'slug' => 'Cites']);

    $attributes = minimalAttributes([
        'relatedItems' => [[
            'relatedItemType' => 'JournalArticle',
            'relationType' => 'Cites',
            'relatedItemIdentifier' => [
                'relatedItemIdentifier' => '10.1234/json-citation',
                'relatedItemIdentifierType' => 'DOI',
            ],
            'titles' => [['title' => 'JSON citation', 'lang' => 'de']],
            'creators' => [['name' => 'Smith, John', 'nameType' => 'Personal']],
            'publicationYear' => '2024',
        ]],
    ]);
    $items = $this->postJson(route('editor.upload-json.preview'), [
        'file' => UploadedFile::fake()->createWithContent('citation.json', dataCiteJson($attributes)),
    ])->assertOk()
        ->assertJsonPath('metadata.relatedItems.0.identifier', '10.1234/json-citation')
        ->assertJsonPath('metadata.relatedItems.0.titles.0.title_type', 'MainTitle')
        ->assertJsonPath('metadata.relatedItems.0.titles.0.language', 'de')
        ->assertJsonPath('metadata.relatedItems.0.creators.0.name', 'Smith, John')
        ->assertJsonPath('metadata.relatedItems.0.publication_year', 2024)
        ->json('metadata.relatedItems');

    $this->postJson('/editor/resources/draft', [
        'intent' => 'save-draft',
        'titles' => [['title' => 'JSON import', 'titleType' => 'main-title']],
        'relatedItems' => $items,
    ])->assertCreated();

    $item = Resource::latest('id')->firstOrFail()->relatedItems()->with('titles')->sole();
    expect($item->identifier)->toBe('10.1234/json-citation')
        ->and($item->titles->sole()->language)->toBe('de');
});

test('editor JSON-LD preview includes inline citations', function () {
    $this->actingAs(User::factory()->create(['role' => 'curator']));
    $jsonLd = [
        '@context' => 'https://schema.datacite.org/meta/kernel-4.7/doc/jsonldcontext.jsonld',
        'titles' => ['title' => ['attrs' => ['lang' => 'es'], 'value' => 'JSON-LD import']],
        'creators' => ['creator' => ['creatorName' => ['value' => 'Doe, Jane']]],
        'publisher' => ['value' => 'GFZ Data Services'],
        'publicationYear' => ['value' => '2025'],
        'resourceType' => ['attrs' => ['resourceTypeGeneral' => 'Dataset'], 'value' => 'Dataset'],
        'relatedItems' => [
            'relatedItem' => [
                'attrs' => ['relatedItemType' => 'JournalArticle', 'relationType' => 'Cites'],
                'value' => [
                    'titles' => ['title' => ['attrs' => ['lang' => 'fr'], 'value' => 'JSON-LD citation']],
                    'relatedItemIdentifier' => [
                        'attrs' => ['relatedItemIdentifierType' => 'DOI'],
                        'value' => '10.1234/jsonld-citation',
                    ],
                ],
            ],
        ],
    ];

    $this->postJson(route('editor.upload-json.preview'), [
        'file' => UploadedFile::fake()->createWithContent('citation.jsonld', json_encode($jsonLd, JSON_THROW_ON_ERROR)),
    ])->assertOk()
        ->assertJsonPath('metadata.titles.0.language', 'es')
        ->assertJsonPath('metadata.relatedItems.0.related_item_type', 'JournalArticle')
        ->assertJsonPath('metadata.relatedItems.0.identifier', '10.1234/jsonld-citation')
        ->assertJsonPath('metadata.relatedItems.0.titles.0.language', 'fr');
});

test('editor upload previews preserve file validation and reject malformed data', function () {
    $this->actingAs(User::factory()->create());

    $this->postJson(route('editor.upload-xml.preview'), [])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('file');

    $this->postJson(route('editor.upload-json.preview'), [
        'file' => UploadedFile::fake()->createWithContent('invalid.json', '{invalid'),
    ])->assertUnprocessable()
        ->assertJsonPath('error.code', 'json_parse_error');

    expect(Resource::count())->toBe(0);
});

test('editor upload previews require authentication', function () {
    $this->postJson(route('editor.upload-xml.preview'), ['file' => editorPreviewXml()])->assertUnauthorized();
    $this->postJson(route('editor.upload-json.preview'), [
        'file' => UploadedFile::fake()->createWithContent('import.json', dataCiteJson(minimalAttributes())),
    ])->assertUnauthorized();
});

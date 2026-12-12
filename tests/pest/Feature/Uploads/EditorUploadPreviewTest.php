<?php

declare(strict_types=1);

use App\Models\ContributorType;
use App\Models\Person;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\TitleType;
use App\Models\User;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteJsonLdContextService;
use App\Services\DataCiteXmlExporter;
use App\Services\Editor\EditorDataTransformer;
use App\Services\ResourceStorageService;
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

function contactRolesUpload(string $format): UploadedFile
{
    $contents = $format === 'xml'
        ? file_get_contents(base_path('tests/pest/dataset-examples/issue-1496-contact-persons.xml'))
        : dataCiteJson(minimalAttributes([
            'creators' => [['name' => 'Author, Anna', 'nameType' => 'Personal', 'givenName' => 'Anna', 'familyName' => 'Author', 'affiliation' => ['Author Institute']]],
            'contributors' => [
                ['name' => 'Author, Anna', 'nameType' => 'Personal', 'givenName' => 'Anna', 'familyName' => 'Author', 'contributorType' => 'ContactPerson', 'affiliation' => ['Contact Institute']],
                ['name' => 'Contact, Chris', 'nameType' => 'Personal', 'givenName' => 'Chris', 'familyName' => 'Contact', 'contributorType' => 'ContactPerson', 'affiliation' => ['Contributor Institute']],
            ],
        ]));

    return UploadedFile::fake()->createWithContent('issue-1496.'.$format, $contents);
}

/** @param list<array<string, mixed>> $authors
 * @param  list<array<string, mixed>>  $contributors
 */
function contactPartiesUpload(string $format, array $authors, array $contributors): UploadedFile
{
    $attributes = minimalAttributes(['creators' => $authors, 'contributors' => $contributors]);
    if ($format === 'json') {
        return UploadedFile::fake()->createWithContent('contacts.json', dataCiteJson($attributes));
    }
    $xml = new SimpleXMLElement('<resource xmlns="http://datacite.org/schema/kernel-4"/>');
    $xml->addChild('titles')->addChild('title', 'Contact regression');
    foreach (['creators' => 'creator', 'contributors' => 'contributor'] as $group => $element) {
        $parent = $xml->addChild($group);
        foreach ($attributes[$group] as $party) {
            $entry = $parent->addChild($element);
            if ($element === 'contributor') {
                $entry->addAttribute('contributorType', $party['contributorType']);
            }
            $entry->addChild($element.'Name', $party['name'])->addAttribute('nameType', $party['nameType'] ?? 'Personal');
            foreach (['givenName', 'familyName'] as $field) {
                if (isset($party[$field])) {
                    $entry->addChild($field, $party[$field]);
                }
            }
            foreach ($party['nameIdentifiers'] ?? [] as $identifier) {
                $entry->addChild('nameIdentifier', $identifier['nameIdentifier'])->addAttribute('nameIdentifierScheme', 'ORCID');
            }
            foreach ($party['affiliation'] ?? [] as $affiliation) {
                $affiliationElement = $entry->addChild('affiliation', $affiliation['name']);
                $affiliationElement->addAttribute('affiliationIdentifier', $affiliation['affiliationIdentifier']);
                $affiliationElement->addAttribute('affiliationIdentifierScheme', 'ROR');
            }
        }
    }

    return UploadedFile::fake()->createWithContent('contacts.xml', $xml->asXML());
}

describe('Imported contact roles', function (): void {
    beforeEach(function () {
        $this->actingAs(User::factory()->create(['role' => 'curator']));
        ContributorType::firstOrCreate(['slug' => 'ContactPerson'], ['name' => 'Contact Person', 'category' => 'person']);
    });

    it('preserves contact roles through preview, upload, editor save and export', function (string $format) {
        $response = $this->postJson('/editor/upload-'.$format.'/preview', ['file' => contactRolesUpload($format)])->assertOk();
        $data = $response->json('metadata');

        expect($data['authors'])->toHaveCount(1)
            ->and($data['authors'][0]['firstName'])->toBe('Anna')
            ->and($data['authors'][0]['isContact'])->toBeTrue()
            ->and(array_column($data['authors'][0]['affiliations'], 'value'))->toBe(['Author Institute', 'Contact Institute'])
            ->and($data['contributors'])->toHaveCount(1)
            ->and($data['contributors'][0]['firstName'])->toBe('Chris')
            ->and($data['contributors'][0]['roles'])->toBe(['Contact Person']);

        if ($format === 'xml') {
            expect($data['authors'][0]['email'])->toBe('anna@example.org')
                ->and($data['contributors'][0]['email'])->toBe('chris@example.org')
                ->and($data['contributors'][0]['website'])->toBe('https://example.org/chris');
        }
        expect(Resource::count())->toBe(0);

        $response = $this->postJson('/dashboard/upload-'.$format, ['file' => contactRolesUpload($format)])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        $editor = app(EditorDataTransformer::class)->transformResource($resource);

        expect($editor['authors'])->toHaveCount(1)
            ->and($editor['authors'][0]['firstName'])->toBe('Anna')
            ->and($editor['authors'][0]['isContact'])->toBeTrue()
            ->and($editor['contributors'])->toHaveCount(1)
            ->and($editor['contributors'][0]['firstName'])->toBe('Chris')
            ->and($editor['contributors'][0]['roles'])->toBe(['Contact Person']);

        [$saved] = app(ResourceStorageService::class)->store([
            'resourceId' => $resource->id,
            'authors' => $editor['authors'],
            'contributors' => $editor['contributors'],
            'titles' => [['title' => 'Issue 1496', 'titleType' => 'MainTitle']],
            'year' => '2026',
        ], auth()->id());

        expect($saved->creators()->count())->toBe(1)
            ->and($saved->contributors()->count())->toBe(2);
        if ($format === 'xml') {
            expect($editor['authors'][0]['email'])->toBe('anna@example.org')
                ->and($editor['contributors'][0]['email'])->toBe('chris@example.org')
                ->and($editor['contributors'][0]['website'])->toBe('https://example.org/chris');
        }

        $json = app(DataCiteJsonExporter::class)->export($saved->fresh())['data']['attributes'];
        expect($json['creators'])->toHaveCount(1)
            ->and($json['creators'][0]['givenName'])->toBe('Anna')
            ->and($json['contributors'])->toHaveCount(2)
            ->and(array_column($json['contributors'], 'contributorType'))->toBe(['ContactPerson', 'ContactPerson']);
        $xml = app(DataCiteXmlExporter::class)->export($saved->fresh());
        $reimport = $this->postJson('/editor/upload-xml/preview', [
            'file' => UploadedFile::fake()->createWithContent('export.xml', $xml),
        ])->assertOk()->json('metadata');
        expect($reimport['authors'])->toHaveCount(1)
            ->and($reimport['contributors'])->toHaveCount(1)
            ->and($reimport['contributors'][0]['firstName'])->toBe('Chris');
    })->with(['xml', 'json']);

    it('keeps different institutional contributors sharing a parent ROR after upload save and reload', function (string $format) {
        $authors = [['name' => 'Author, Anna', 'givenName' => 'Anna', 'familyName' => 'Author']];
        $contributors = array_map(fn (string $name): array => [
            'name' => $name, 'nameType' => 'Organizational', 'contributorType' => 'ContactPerson',
            'affiliation' => [['name' => 'Parent Institute', 'affiliationIdentifier' => 'https://ror.org/04z8jg394', 'affiliationIdentifierScheme' => 'ROR']],
        ], ['Laboratory A', 'Laboratory B']);
        $preview = $this->postJson('/editor/upload-'.$format.'/preview', [
            'file' => contactPartiesUpload($format, $authors, $contributors),
        ])->assertOk()->json('metadata');
        expect(array_column($preview['contributors'], 'institutionName'))->toBe(['Laboratory A', 'Laboratory B']);

        $response = $this->postJson('/dashboard/upload-'.$format, [
            'file' => contactPartiesUpload($format, $authors, $contributors),
        ])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        for ($cycle = 0; $cycle < 3; $cycle++) {
            $editor = app(EditorDataTransformer::class)->transformResource($resource->fresh());
            expect(array_column($editor['contributors'], 'institutionName'))->toBe(['Laboratory A', 'Laboratory B']);
            foreach ($editor['contributors'] as $contributor) {
                expect($contributor['affiliations'][0]['rorId'])->toBe('https://ror.org/04z8jg394');
            }
            if ($cycle < 2) {
                $this->postJson('/editor/resources/draft', [
                    'resourceId' => $resource->id, 'authors' => $editor['authors'], 'contributors' => $editor['contributors'],
                    'titles' => [['title' => 'Institution contact regression', 'titleType' => 'MainTitle']],
                ])->assertOk();
            }
        }
    })->with(['xml', 'json']);

    it('preserves unresolved surname-only contacts through upload draft saves and editor reconstruction', function (string $format, bool $markAuthorAsContact) {
        $person = ['name' => 'Doe', 'familyName' => 'Doe', 'nameType' => 'Personal'];
        $contact = $person + ['contributorType' => 'ContactPerson'];
        $preview = $this->postJson('/editor/upload-'.$format.'/preview', [
            'file' => contactPartiesUpload($format, [$person], [$contact]),
        ])->assertOk()->json('metadata');
        expect($preview['authors'][0]['isContact'] ?? false)->toBeFalse()
            ->and($preview['contributors'])->toHaveCount(1);

        $response = $this->postJson('/dashboard/upload-'.$format, [
            'file' => contactPartiesUpload($format, [$person], [$contact]),
        ])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        $creatorPersonId = $resource->creators()->sole()->creatorable_id;
        $contributorPersonId = $resource->contributors()->sole()->contributorable_id;
        expect($contributorPersonId)->not->toBe($creatorPersonId);

        for ($cycle = 0; $cycle < 3; $cycle++) {
            $editor = app(EditorDataTransformer::class)->transformResource($resource->fresh());
            expect($editor['authors'])->toHaveCount(1)
                ->and($editor['authors'][0]['isContact'])->toBe($cycle > 0 && $markAuthorAsContact)
                ->and($editor['contributors'])->toHaveCount(1)
                ->and($editor['contributors'][0]['lastName'])->toBe('Doe')
                ->and($editor['contributors'][0]['firstName'])->toBe('')
                ->and($editor['contributors'][0]['roles'])->toBe(['Contact Person']);
            expect($resource->contributors()->where('contributorable_id', $contributorPersonId)->count())->toBe(1)
                ->and($resource->creators()->sole()->creatorable_id)->toBe($creatorPersonId)
                ->and(Person::count())->toBe(2);
            if ($cycle > 0) {
                expect($editor['contributors'][0]['email'])->toBe('standalone@example.org')
                    ->and($editor['authors'][0]['email'] ?? null)->toBe($markAuthorAsContact ? 'author@example.org' : null)
                    ->and($resource->contributors()->count())->toBe($markAuthorAsContact ? 2 : 1);
            }
            if ($cycle < 2) {
                $editor['authors'][0]['isContact'] = $markAuthorAsContact;
                $editor['authors'][0]['email'] = $markAuthorAsContact ? 'author@example.org' : '';
                $editor['contributors'][0]['email'] = 'standalone@example.org';
                $this->postJson('/editor/resources/draft', [
                    'resourceId' => $resource->id, 'authors' => $editor['authors'], 'contributors' => $editor['contributors'],
                    'titles' => [['title' => 'Surname contact regression', 'titleType' => 'MainTitle']],
                ])->assertOk();
            }
        }
    })->with(['xml', 'json'])->with([false, true]);

    it('keeps an unidentified contact separate from conflicting same-name authors after saving twice', function (string $format) {
        $person = ['name' => 'Shared, Morgan', 'givenName' => 'Morgan', 'familyName' => 'Shared', 'nameType' => 'Personal'];
        $authors = array_map(fn (string $orcid): array => $person + ['nameIdentifiers' => [
            ['nameIdentifier' => $orcid, 'nameIdentifierScheme' => 'ORCID'],
        ]], ['0000-0002-1825-0097', '0000-0002-1694-233X']);
        $response = $this->postJson('/dashboard/upload-'.$format, [
            'file' => contactPartiesUpload($format, $authors, [$person + ['contributorType' => 'ContactPerson']]),
        ])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        for ($cycle = 0; $cycle < 2; $cycle++) {
            $editor = app(EditorDataTransformer::class)->transformResource($resource->fresh());
            expect($editor['authors'])->toHaveCount(2)
                ->and(array_column($editor['authors'], 'isContact'))->toBe([false, false])
                ->and($editor['contributors'])->toHaveCount(1)
                ->and($editor['contributors'][0]['orcid'])->toBe('');
            [$resource] = app(ResourceStorageService::class)->store([
                'resourceId' => $resource->id, 'authors' => $editor['authors'], 'contributors' => $editor['contributors'],
                'titles' => [['title' => 'Contact regression', 'titleType' => 'MainTitle']],
            ], auth()->id());
        }
    })->with(['xml', 'json']);

    it('preserves a contact with a conflicting ORCID and organizational contacts', function (string $format) {
        $person = ['name' => 'Shared, Morgan', 'givenName' => 'Morgan', 'familyName' => 'Shared', 'nameType' => 'Personal'];
        $author = $person + ['nameIdentifiers' => [['nameIdentifier' => '0000-0002-1825-0097', 'nameIdentifierScheme' => 'ORCID']]];
        $contact = $person + ['contributorType' => 'ContactPerson', 'nameIdentifiers' => [['nameIdentifier' => '0000-0002-1694-233X', 'nameIdentifierScheme' => 'ORCID']]];
        $institution = ['name' => 'Contact Institute', 'nameType' => 'Organizational', 'contributorType' => 'ContactPerson'];
        $response = $this->postJson('/dashboard/upload-'.$format, [
            'file' => contactPartiesUpload($format, [$author], [$contact, $institution]),
        ])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        $editor = app(EditorDataTransformer::class)->transformResource($resource);
        expect($editor['authors'])->toHaveCount(1)
            ->and($editor['authors'][0]['isContact'])->toBeFalse()
            ->and($editor['contributors'])->toHaveCount(2)
            ->and($editor['contributors'][0]['roles'])->toBe(['Contact Person'])
            ->and($editor['contributors'][1]['type'])->toBe('institution')
            ->and($editor['contributors'][1]['institutionName'])->toBe('Contact Institute')
            ->and($editor['contributors'][1]['roles'])->toBe(['Contact Person']);
    })->with(['xml', 'json']);

    it('preserves all roles when a contact is also a data collector', function (string $format, bool $reverse, bool $isAuthor) {
        ContributorType::firstOrCreate(['slug' => 'DataCollector'], ['name' => 'Data Collector', 'category' => 'person']);
        $person = ['name' => 'Contact, Chris', 'givenName' => 'Chris', 'familyName' => 'Contact', 'nameType' => 'Personal'];
        $contributors = [$person + ['contributorType' => 'ContactPerson'], $person + ['contributorType' => 'DataCollector']];
        $response = $this->postJson('/dashboard/upload-'.$format, [
            'file' => contactPartiesUpload($format, [$isAuthor ? $person : ['name' => 'Author, Anna', 'givenName' => 'Anna', 'familyName' => 'Author']], $reverse ? array_reverse($contributors) : $contributors),
        ])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        $editor = app(EditorDataTransformer::class)->transformResource($resource);
        expect($editor['authors'])->toHaveCount(1)
            ->and($editor['authors'][0]['isContact'])->toBe($isAuthor)
            ->and($editor['contributors'])->toHaveCount(1)
            ->and($editor['contributors'][0]['roles'])->toContain('Data Collector');
        expect(in_array('Contact Person', $editor['contributors'][0]['roles'], true))->toBe(! $isAuthor);
        $export = app(DataCiteJsonExporter::class)->export($resource)['data']['attributes'];
        expect($export['creators'])->toHaveCount(1)
            ->and(array_column($export['contributors'], 'contributorType'))->toContain('ContactPerson', 'DataCollector');
    })->with(['xml', 'json'])->with([false, true])->with([false, true]);

    it('does not use conflicting ISO contact addresses for the same name', function (bool $reverse) {
        $xml = file_get_contents(base_path('tests/pest/dataset-examples/issue-1496-contact-persons.xml'));
        preg_match('~<pointOfContact><CI_ResponsibleParty>\s*<individualName><gco:CharacterString>Contact, Chris.*?</pointOfContact>~s', $xml, $match);
        $original = $match[0];
        $conflicting = str_replace('chris@example.org', 'different@example.org', $original);
        $xml = str_replace($original, $reverse ? $conflicting.$original : $original.$conflicting, $xml);
        $metadata = $this->postJson('/editor/upload-xml/preview', [
            'file' => UploadedFile::fake()->createWithContent('conflicting-iso.xml', $xml),
        ])->assertOk()->json('metadata');
        expect($metadata['authors'][0]['email'])->toBe('anna@example.org')
            ->and($metadata['contributors'][0]['email'] ?? '')->toBe('')
            ->and($metadata['contributors'][0]['website'] ?? '')->toBe('');
    })->with([false, true]);

    it('retains safe ISO contact websites and rejects unsafe schemes', function (string $website, ?string $expected) {
        $xml = str_replace('example.org/chris', $website, file_get_contents(base_path('tests/pest/dataset-examples/issue-1496-contact-persons.xml')));
        $response = $this->postJson('/dashboard/upload-xml', [
            'file' => UploadedFile::fake()->createWithContent('contact-website.xml', $xml),
        ])->assertOk();
        $resource = Resource::findOrFail($response->json('resourceId'));
        $contact = $resource->contributors()->where('email', 'chris@example.org')->sole();
        expect($contact->website)->toBe($expected);
    })->with([
        ['//example.org/chris', 'https://example.org/chris'],
        ['http://example.org/chris', 'http://example.org/chris'],
        ['javascript:alert(1)', null],
        ['', null],
    ]);
})->group('contact-import');

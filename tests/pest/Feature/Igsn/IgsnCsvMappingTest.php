<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use App\Models\DescriptionType;
use App\Models\IgsnMetadata;
use App\Models\LandingPage;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\Citations\LandingPageCslItemMapperService;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteXmlExporter;
use App\Services\DataCiteXmlValidator;
use App\Services\Igsn\Export\IgsnCoreXmlExporter;
use App\Services\Igsn\Export\IgsnCoreXmlValidator;
use App\Services\Resources\IgsnListingHierarchyIndexService;
use App\Services\Resources\IgsnListingHierarchyQueryService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Inertia\Testing\AssertableInertia as Assert;

uses(RefreshDatabase::class);

beforeEach(function (): void {
    Storage::fake('local');
    foreach (['TitleType', 'ResourceType', 'DateType', 'DescriptionType', 'ContributorType', 'IdentifierType', 'RelationType'] as $name) {
        $this->seed($name.'Seeder');
    }

    $this->withoutVite()->actingAs(User::factory()->curator()->create());
    Http::fake();
    config(['datacite.test_mode' => true, 'datacite.production.igsn_prefix' => '10.60510']);
});

it('exports the CSV collection method description as DataCite Methods', function (): void {
    $file = UploadedFile::fake()->createWithContent('synthetic-method.csv', <<<'CSV'
igsn|name|givenName|familyName|collection_method_descr
SYNTH.METHOD|Synthetic method sample|Casey|Synthetic|<p>Rotary drilling &amp; core sampling</p>
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertJsonPath('created', 1);

    $sample = Resource::where('doi', 'SYNTH.METHOD')->sole();
    $sample->update(['doi' => '10.60510/synth.method', 'publication_year' => 2031]);
    $metadata = $sample->igsnMetadata()->sole();
    $description = 'Rotary drilling & core sampling';
    expect($metadata->collection_method_description)->toBe('<p>Rotary drilling &amp; core sampling</p>');
    $metadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);

    $response = $this->get("/igsns/{$sample->id}/export/json")->assertOk();
    $json = json_decode($response->streamedContent(), true, flags: JSON_THROW_ON_ERROR);
    expect(data_get($json, 'data.attributes.descriptions'))->toBe([['description' => $description, 'descriptionType' => 'Methods']]);

    $this->get("/igsns/{$sample->id}/export/jsonld")->assertOk()
        ->assertJsonPath('descriptions.description.value', $description)
        ->assertJsonPath('descriptions.description.attrs.descriptionType', 'Methods');

    $xml = $this->get("/resources/{$sample->id}/export-datacite-xml")->assertOk();
    expect($xml->getContent())->toContain('<description descriptionType="Methods">Rotary drilling &amp; core sampling</description>');

    $this->get("/igsns/{$sample->id}/export/json?revision=v2")->assertOk()
        ->assertJsonPath('descriptions.0.description', $description)
        ->assertJsonPath('descriptions.0.descriptionType', 'Methods');
});

it('exports the five descriptions from the registration issue in all DataCite formats', function (): void {
    $file = UploadedFile::fake()->createWithContent('synthetic-descriptions.csv', <<<'CSV'
igsn|name|givenName|familyName|description|location_description|collection_method_descr
SYNTH.DESCRIPTIONS|Borehole|Casey|Synthetic|"direction: NW; inclination: 10°; drillers_reference_height: 0 m; comment: Since the inclination was < 15°, it was decided to abandon the hole and start afresh; comment_drillers_reference: Top of concrete well during drilling"|Reference bore & grid|Rotary drilling
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertJsonPath('created', 1)->assertJsonPath('warnings', []);

    $sample = Resource::where('doi', 'SYNTH.DESCRIPTIONS')->sole();
    $sample->update(['doi' => '10.60510/synth.descriptions', 'publication_year' => 2031]);
    $sample->descriptions()->create([
        'description_type_id' => DescriptionType::where('slug', 'Abstract')->sole()->id,
        'value' => 'A sample description from the editor.',
    ]);

    $texts = [
        'direction: NW',
        'inclination: 10°',
        'drillers_reference_height: 0 m',
        'comment: Since the inclination was < 15°, it was decided to abandon the hole and start afresh',
        'comment_drillers_reference: Top of concrete well during drilling',
    ];
    $metadata = $sample->igsnMetadata()->sole();
    expect($metadata->description_json)->toBe(['datacite_descriptions' => $texts]);
    $metadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    $page = LandingPage::factory()->published()->withDoi($sample->doi)->create(['resource_id' => $sample->id]);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_metadata.description_groups', [['entries' => [['value' => implode("\n", $texts), 'scheme' => null]]]])
        ->missing('resource.igsn_metadata.datacite_descriptions'));

    $expected = [
        ['description' => 'A sample description from the editor.', 'descriptionType' => 'Abstract'],
        ['description' => 'location_description: Reference bore & grid', 'descriptionType' => 'Other'],
        ['description' => 'Rotary drilling', 'descriptionType' => 'Methods'],
        ...array_map(fn (string $text): array => ['description' => $text, 'descriptionType' => 'Other'], $texts),
    ];
    $json = $this->get("/igsns/{$sample->id}/export/json")->assertOk()->streamedContent();
    expect(data_get(json_decode($json, true, flags: JSON_THROW_ON_ERROR), 'data.attributes.descriptions'))->toBe($expected);

    $linkedData = $this->get("/igsns/{$sample->id}/export/jsonld")->assertOk()->assertJsonCount(count($expected), 'descriptions.description');
    $profile = $this->get("/igsns/{$sample->id}/export/json?revision=v2")->assertOk()->assertJsonCount(count($expected), 'descriptions');
    foreach ($expected as $index => $entry) {
        $linkedData->assertJsonPath("descriptions.description.{$index}.value", $entry['description'])
            ->assertJsonPath("descriptions.description.{$index}.attrs.descriptionType", $entry['descriptionType']);
        $profile->assertJsonPath("descriptions.{$index}.description", $entry['description'])
            ->assertJsonPath("descriptions.{$index}.descriptionType", $entry['descriptionType']);
    }

    $xml = $this->get("/resources/{$sample->id}/export-datacite-xml")->assertOk()->getContent();
    expect(app(DataCiteXmlValidator::class)->validate($xml))->toBeTrue();
    $dom = new DOMDocument;
    expect($dom->loadXML($xml, LIBXML_NONET))->toBeTrue();
    $entries = [];
    foreach ($dom->getElementsByTagName('description') as $description) {
        $entries[] = ['description' => $description->textContent, 'descriptionType' => $description->getAttribute('descriptionType')];
    }
    expect($entries)->toBe($expected);
});

it('keeps the original plain text order when a JSON description has identical text', function (string $cells, string $plainText): void {
    $file = UploadedFile::fake()->createWithContent('mixed.csv',
        "igsn|name|givenName|familyName|description|description\nSYNTH.ORDER|Borehole|Casey|Synthetic|{$cells}");
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertJsonPath('created', 1)->assertJsonPath('warnings', []);

    $sample = Resource::where('doi', 'SYNTH.ORDER')->sole();
    $sample->update(['doi' => '10.60510/synth.order', 'publication_year' => 2031]);
    $sample->igsnMetadata()->sole()->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    $page = LandingPage::factory()->published()->withDoi($sample->doi)->create(['resource_id' => $sample->id]);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_metadata.description_groups', [
            ['entries' => [['value' => $plainText, 'scheme' => null]]],
            ['entries' => [['value' => 'NW', 'scheme' => 'Direction']]],
        ])
        ->missing('resource.igsn_metadata.grouped_description_indices'));

    // Both rows intentionally produce the same DataCite sequence.
    $export = app(DataCiteJsonExporter::class)->export($sample);
    expect(data_get($export, 'data.attributes.descriptions.*.description'))->toBe(['Direction: NW', 'Other: NW', 'Direction: NW']);
})->with([
    'plain text first' => ['Direction: NW; Other: NW|"[{""scheme"":""Direction"",""value"":""NW""}]"', "Direction: NW\nOther: NW"],
    'JSON first' => ['"[{""scheme"":""Direction"",""value"":""NW""}]"|Other: NW; Direction: NW', "Other: NW\nDirection: NW"],
]);

it('separates core section lithology from general descriptions in every DataCite download', function (string $headers): void {
    $file = UploadedFile::fake()->createWithContent('section.csv',
        "igsn|name|givenName|familyName|sample_type|collection_method_descr|location_description|sample_purpose|{$headers}\n".
        'SYNTH.SECTION|Section|Casey|Synthetic|Core Section|Fluid: water; Bit: HQ2|Site A|Imaging|Curated length: 0.23; Core catcher: 0;|Top: 0; Color: grey;|Top: 12; Color: white;');
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertJsonPath('created', 1)->assertJsonPath('warnings', []);
    $sample = Resource::where('doi', 'SYNTH.SECTION')->sole();
    $sample->update(['doi' => '10.60510/synth.section', 'publication_year' => 2031]);
    $sample->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    $sample->descriptions()->create([
        'description_type_id' => DescriptionType::where('slug', 'Abstract')->sole()->id,
        'value' => 'Existing description',
        'language' => 'de',
    ]);

    $page = LandingPage::factory()->published()->withDoi($sample->doi)->create(['resource_id' => $sample->id]);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_metadata.collection_method_description', 'Fluid: water; Bit: HQ2')
        ->has('resource.igsn_metadata.description_groups', 3)
        ->where('resource.igsn_metadata.description_groups.0.entries.0.value', "Curated length: 0.23\nCore catcher: 0")
        ->where('resource.igsn_metadata.description_groups.1.kind', 'lithology')
        ->where('resource.igsn_metadata.description_groups.1.entries.0.value', '0')
        ->where('resource.igsn_metadata.description_groups.2.entries.1.value', 'white'));

    $expected = [
        ['description' => 'Existing description', 'descriptionType' => 'Abstract', 'lang' => 'de'],
        ['description' => 'location_description: Site A', 'descriptionType' => 'Other'],
        ['description' => 'Fluid: water; Bit: HQ2', 'descriptionType' => 'Methods'],
        ['description' => 'Curated length: 0.23', 'descriptionType' => 'Other', 'lang' => 'en'],
        ['description' => 'Core catcher: 0', 'descriptionType' => 'Other', 'lang' => 'en'],
        ['description' => 'Sample Purpose: Imaging', 'descriptionType' => 'Other', 'lang' => 'en'],
    ];
    $base = "/igsns/{$sample->id}/export";
    $json = $this->get("{$base}/json")->assertOk()->streamedContent();
    expect(data_get(json_decode($json, true, flags: JSON_THROW_ON_ERROR), 'data.attributes.descriptions'))->toBe($expected);
    expect($this->get("{$base}/json?revision=v2")->assertOk()->json('descriptions'))->toEqual($expected);
    foreach (['', '?revision=v2'] as $revision) {
        $linked = $this->get("{$base}/jsonld{$revision}")->assertOk()->assertJsonCount(count($expected), 'descriptions.description');
        foreach ($expected as $index => $entry) {
            $value = $revision === '?revision=v2' && isset($entry['lang'])
                ? ['@value' => $entry['description'], '@language' => $entry['lang']]
                : $entry['description'];
            $linked->assertJsonPath("descriptions.description.{$index}.value", $value)
                ->assertJsonPath("descriptions.description.{$index}.attrs.descriptionType", $entry['descriptionType'])
                ->assertJsonPath("descriptions.description.{$index}.attrs.lang", $entry['lang'] ?? null);
        }
    }

    $xml = $this->get("/resources/{$sample->id}/export-datacite-xml")->assertOk()->getContent();
    expect(app(DataCiteXmlValidator::class)->validate($xml))->toBeTrue();
    $dom = new DOMDocument;
    expect($dom->loadXML($xml, LIBXML_NONET))->toBeTrue();
    $entries = [];
    foreach ($dom->getElementsByTagName('description') as $node) {
        $entries[] = array_filter(['description' => $node->textContent, 'descriptionType' => $node->getAttribute('descriptionType'), 'lang' => $node->getAttribute('xml:lang')]);
    }
    expect($entries)->toBe($expected);
})->with(['general header' => 'description|description_1|description_2', 'DIVE' => 'description_1|description_2|description_3']);

it('does not infer an English CSV description from the sample type of an older IGSN', function (): void {
    $sample = Resource::factory()->create(['resource_type_id' => ResourceType::where('slug', 'physical-object')->sole()->id]);
    $sample->igsnMetadata()->create([
        'sample_type' => 'Core Section',
        'csv_filename' => 'old.csv',
        'description_json' => ['datacite_descriptions' => ['Older description']],
    ]);
    $export = app(DataCiteJsonExporter::class)->export($sample);
    expect(data_get($export, 'data.attributes.descriptions'))->toBe([['description' => 'Older description', 'descriptionType' => 'Other']]);
});

it('exports an IGSN sample purpose and material subjects in all DataCite formats', function (): void {
    $file = UploadedFile::fake()->createWithContent('synthetic-purpose-and-subjects.csv', <<<'CSV'
igsn|name|givenName|familyName|sample_type|material|classification|sample_purpose
SYNTH.PURPOSE|Core|Casey|Synthetic|Core|Rock; https://vocabulary.odm2.org/medium/soil/|sedimentary;Igneous|"Grain size < 15° & texture; imaging"
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertJsonPath('created', 1)->assertJsonPath('warnings', []);
    $sample = Resource::where('doi', 'SYNTH.PURPOSE')->sole();
    $sample->update(['doi' => '10.60510/synth.purpose', 'publication_year' => 2031]);
    $sample->igsnMetadata()->sole()->updateStatus(IgsnMetadata::STATUS_REGISTERED);

    $purpose = 'Sample Purpose: Grain size < 15° & texture; imaging';
    $other = DescriptionType::where('slug', 'Other')->sole();
    $sample->descriptions()->create(['description_type_id' => $other->id, 'value' => $purpose, 'language' => 'de']);
    $sample->subjects()->createMany([
        ['value' => 'Rock', 'language' => 'en'],
        ['value' => 'Soil', 'language' => 'de'],
    ]);
    $uri = 'https://vocabulary.odm2.org/medium/soil/';
    $subjects = [
        ['subject' => 'Rock', 'lang' => 'en'],
        ['subject' => 'Soil', 'lang' => 'de'],
        ['subject' => 'Soil', 'lang' => 'en', 'valueUri' => $uri],
        ['subject' => 'sedimentary', 'lang' => 'en'],
        ['subject' => 'Igneous', 'lang' => 'en'],
    ];
    $descriptions = [
        ['description' => $purpose, 'descriptionType' => 'Other', 'lang' => 'de'],
        ['description' => $purpose, 'descriptionType' => 'Other', 'lang' => 'en'],
    ];

    $json = "/igsns/{$sample->id}/export/json";
    $jsonLd = "/igsns/{$sample->id}/export/jsonld";
    $attributes = json_decode($this->get($json)->assertOk()->streamedContent(), true, flags: JSON_THROW_ON_ERROR)['data']['attributes'];
    expect($attributes['subjects'])->toBe($subjects)
        ->and($attributes['descriptions'])->toBe($descriptions)
        ->and($attributes['types'])->toBe(['resourceTypeGeneral' => 'PhysicalObject', 'resourceType' => 'Core']);

    $this->get($jsonLd)->assertOk()->assertJsonCount(5, 'subjects.subject')
        ->assertJsonPath('subjects.subject.2', ['value' => 'Soil', 'attrs' => ['valueUri' => $uri, 'lang' => 'en']])
        ->assertJsonPath('descriptions.description.1', ['value' => $purpose, 'attrs' => ['descriptionType' => 'Other', 'lang' => 'en']]);
    $this->get("{$json}?revision=v2")->assertOk()
        ->assertJsonCount(5, 'subjects')->assertJsonPath('subjects.2.valueUri', $uri)
        ->assertJsonPath('subjects.2.lang', 'en')->assertJsonPath('descriptions.1.lang', 'en')
        ->assertJsonPath('descriptions.1.description', $purpose);
    $this->get("{$jsonLd}?revision=v2")->assertOk()->assertJsonPath('subjects.subject.2.attrs.valueURI', $uri)
        ->assertJsonPath('descriptions.description.1.attrs.lang', 'en');

    $xmlUrl = "/resources/{$sample->id}/export-datacite-xml";
    $xml = $this->get($xmlUrl)->assertOk()->getContent();
    expect(app(DataCiteXmlValidator::class)->validate($xml))->toBeTrue();
    $dom = new DOMDocument;
    expect($dom->loadXML($xml, LIBXML_NONET))->toBeTrue();
    $xpath = new DOMXPath($dom);
    $xpath->registerNamespace('dc', 'http://datacite.org/schema/kernel-4');
    expect($xpath->evaluate('count(//dc:subject)'))->toBe(5.0)
        ->and($xpath->evaluate('string(//dc:subject[@valueURI]/@valueURI)'))->toBe($uri)
        ->and($xpath->evaluate('string(//dc:subject[@valueURI and @xml:lang="en"])'))->toBe('Soil')
        ->and($xpath->evaluate('string(//dc:description[@descriptionType="Other" and @xml:lang="en"])'))->toBe($purpose);

    $sample->descriptions()->create(['description_type_id' => $other->id, 'value' => $purpose, 'language' => 'en']);
    $updated = json_decode($this->get($json)->assertOk()->streamedContent(), true, flags: JSON_THROW_ON_ERROR)['data']['attributes'];
    expect($updated['descriptions'])->toBe($descriptions);
    $this->get($xmlUrl)->assertOk()->assertContent($xml);
});

it('appends stored IGSN subjects and an older CSV purpose across DataCite formats', function (): void {
    $file = UploadedFile::fake()->createWithContent('older.csv', <<<'CSV'
igsn|name|givenName|familyName|material|classification|sample_purpose
SYNTH.OLDER|Core|Casey|Synthetic|Rock|Igneous; Metamorphic|Core analysis
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertJsonPath('created', 1);
    $sample = Resource::where('doi', 'SYNTH.OLDER')->sole();
    $sample->update(['doi' => '10.60510/synth.older', 'publication_year' => 2031]);
    $sample->igsnMetadata()->update(['datacite_csv_metadata' => null, 'upload_status' => IgsnMetadata::STATUS_REGISTERED]);
    $sample->subjects()->createMany([
        ['value' => 'Drilling', 'language' => 'en'],
        ['value' => 'Rock', 'language' => 'de'],
        ['value' => 'Igneous', 'language' => 'en'],
    ]);

    $expected = [
        ['subject' => 'Drilling', 'lang' => 'en'],
        ['subject' => 'Rock', 'lang' => 'de'],
        ['subject' => 'Igneous', 'lang' => 'en'],
        ['subject' => 'Rock', 'lang' => 'en'],
        ['subject' => 'Metamorphic', 'lang' => 'en'],
    ];
    $purpose = ['description' => 'Sample Purpose: Core analysis', 'descriptionType' => 'Other', 'lang' => 'en'];
    $url = "/igsns/{$sample->id}/export";
    $json = $this->get("{$url}/json")->assertOk()->streamedContent();
    $attributes = json_decode($json, true, flags: JSON_THROW_ON_ERROR)['data']['attributes'];
    expect($attributes['subjects'])->toBe($expected)->and($attributes['descriptions'])->toBe([$purpose]);
    $this->get("{$url}/json?revision=v2")->assertOk()->assertJsonCount(5, 'subjects')
        ->assertJsonPath('subjects.3.subject', 'Rock')->assertJsonPath('descriptions.0.description', $purpose['description']);
    $this->get("{$url}/jsonld")->assertOk()->assertJsonCount(5, 'subjects.subject')
        ->assertJsonPath('subjects.subject.3', ['value' => 'Rock', 'attrs' => ['lang' => 'en']]);
    $xml = $this->get("/resources/{$sample->id}/export-datacite-xml")->assertOk()->getContent();
    expect(app(DataCiteXmlValidator::class)->validate($xml))->toBeTrue();
    $dom = new DOMDocument;
    $dom->loadXML($xml, LIBXML_NONET);
    $subjects = [];
    foreach ($dom->getElementsByTagName('subject') as $subject) {
        $subjects[] = ['subject' => $subject->textContent, 'lang' => $subject->getAttribute('xml:lang')];
    }
    expect($subjects)->toBe($expected)
        ->and($xml)->toContain('<description descriptionType="Other" xml:lang="en">Sample Purpose: Core analysis</description>');
    $sample->descriptions()->create([
        'description_type_id' => DescriptionType::where('slug', 'Other')->sole()->id,
        'value' => $purpose['description'], 'language' => 'en',
    ]);
    expect(app(DataCiteJsonExporter::class)->export($sample->fresh())['data']['attributes']['descriptions'])->toBe([$purpose]);
});

it('uses local IGSN values in position order without requiring a CSV import', function (?string $material, array $values, array $expected): void {
    $sample = Resource::factory()->create(['resource_type_id' => ResourceType::where('slug', 'physical-object')->sole()->id]);
    $sample->igsnMetadata()->create([
        'material' => $material, 'sample_purpose' => 'Not from a CSV', 'upload_status' => IgsnMetadata::STATUS_UPLOADED,
    ]);
    foreach (array_reverse($values, true) as $position => $value) {
        $sample->igsnClassifications()->create(['value' => $value, 'position' => $position]);
    }
    $sample->subjects()->create(['value' => 'Existing', 'language' => 'fr']);
    $attributes = app(DataCiteJsonExporter::class)->export($sample->fresh())['data']['attributes'];
    expect($attributes['subjects'])->toBe([
        ['subject' => 'Existing', 'lang' => 'fr'],
        ...array_map(fn (string $value): array => ['subject' => $value, 'lang' => 'en'], $expected),
    ])->and($attributes)->not->toHaveKey('descriptions');
})->with([
    'material only' => ['Rock', [], ['Rock']],
    'classifications only' => [null, ['Igneous', 'Metamorphic'], ['Igneous', 'Metamorphic']],
    'combined values and duplicates' => [' Rock; Soil; Rock ', ['Igneous;Metamorphic', 'Rock'], ['Rock', 'Soil', 'Igneous', 'Metamorphic']],
    'placeholders only' => ['NotApplicable', ['n/A; ; NOT APPLICABLE'], []],
]);

it('uses stored values when the CSV subject list is empty and preloads them in a batch', function (): void {
    $file = UploadedFile::fake()->createWithContent('empty.csv', "igsn|name|sample_purpose\nEMPTY.1|One|N/A\nEMPTY.2|Two|Not Applicable");
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertJsonPath('created', 2);
    $samples = Resource::whereIn('doi', ['EMPTY.1', 'EMPTY.2'])->get();
    foreach ($samples as $sample) {
        $sample->igsnClassifications()->create(['value' => 'Igneous', 'position' => 0]);
    }
    $samples->load(Resource::DATACITE_EXPORT_RELATIONS);
    foreach ($samples as $sample) {
        expect($sample->relationLoaded('igsnClassifications'))->toBeTrue()
            ->and($sample->igsnMetadata->datacite_csv_metadata)->toBe(['subjects' => []]);
        $attributes = app(DataCiteJsonExporter::class)->export($sample)['data']['attributes'];
        expect($attributes['subjects'])->toBe([['subject' => 'Igneous', 'lang' => 'en']])
            ->and($attributes)->not->toHaveKey('descriptions');
    }
});

it('keeps ordinary resource subjects unchanged even for a physical object without IGSN metadata', function (bool $physical): void {
    $resource = Resource::factory()->create($physical ? ['resource_type_id' => ResourceType::where('slug', 'physical-object')->sole()->id] : []);
    $resource->subjects()->create(['value' => 'Original', 'language' => 'fr']);
    $resource->igsnClassifications()->create(['value' => 'Igneous', 'position' => 0]);
    if (! $physical) {
        $resource->igsnMetadata()->create([
            'upload_status' => IgsnMetadata::STATUS_UPLOADED, 'material' => 'Rock',
            'csv_filename' => 'older.csv', 'sample_purpose' => 'Research',
        ]);
    }
    $attributes = app(DataCiteJsonExporter::class)->export($resource->fresh())['data']['attributes'];
    expect($attributes['subjects'])->toBe([['subject' => 'Original', 'lang' => 'fr']])
        ->and($attributes)->not->toHaveKey('descriptions');
})->with(['physical object without metadata' => true, 'dataset with leftover metadata' => false]);

it('exports a purpose without subjects and omits the CSV placeholders', function (): void {
    $file = UploadedFile::fake()->createWithContent('synthetic-optional-fields.csv', <<<'CSV'
igsn|name|sample_purpose|material|classification
SYNTH.PURPOSE.ONLY|Core|Microbiology|N/a|
SYNTH.MISSING.PURPOSE.1|Core|Not Applicable|NotApplicable|n/a
SYNTH.MISSING.PURPOSE.2|Core|notapplicable||Not Applicable
SYNTH.MISSING.PURPOSE.3|Core|n/A|Not applicable|NotApplicable
SYNTH.MISSING.PURPOSE.4|Core|||
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertJsonPath('created', 5);
    $sample = Resource::where('doi', 'SYNTH.PURPOSE.ONLY')->sole();
    expect($sample->igsnMetadata->datacite_csv_metadata)->toBe(['subjects' => []]);
    $attributes = app(DataCiteJsonExporter::class)->export($sample)['data']['attributes'];
    expect($attributes['descriptions'])->toBe([['description' => 'Sample Purpose: Microbiology', 'descriptionType' => 'Other', 'lang' => 'en']])
        ->and($attributes)->not->toHaveKey('subjects');
    expect(app(DataCiteXmlExporter::class)->export($sample))
        ->toContain('<description descriptionType="Other" xml:lang="en">Sample Purpose: Microbiology</description>');

    foreach (Resource::where('doi', 'like', 'SYNTH.MISSING.PURPOSE.%')->get() as $missing) {
        $attributes = app(DataCiteJsonExporter::class)->export($missing)['data']['attributes'];
        expect($attributes)->not->toHaveKey('descriptions')->not->toHaveKey('subjects');
        expect(app(DataCiteXmlExporter::class)->export($missing))->not->toContain('<descriptions>', '<subjects>');
    }
});

it('preserves end-only, open and closed collection dates and reports malformed dates by row', function (): void {
    $file = UploadedFile::fake()->createWithContent('synthetic-dates.csv', <<<'CSV'
igsn|name|collection_start_date|collection_end_date|collection_date_time_zone
SYNTH.DATE.A|A||2032-04-08T11:24:00|UTC+3
SYNTH.DATE.B|B|2032-04||
SYNTH.DATE.C|C|2032-04-08|2032-04-08|
SYNTH.DATE.D|D|2032-04-08|invalid date|
SYNTH.DATE.E|E|||
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()
        ->assertJsonPath('created', 5)->assertJsonPath('warnings.0.row', 5)->assertJsonPath('warnings.0.field', 'collection_date');

    $single = Resource::where('doi', 'SYNTH.DATE.A')->sole();
    expect($single->dates()->sole()->date_value)->toBe('2032-04-08T11:24:00+03:00')
        ->and($single->dates()->sole()->start_date)->toBeNull()
        ->and($single->publication_year)->toBeNull();
    $exporter = app(DataCiteJsonExporter::class);
    $open = Resource::where('doi', 'SYNTH.DATE.B')->sole();
    expect(Resource::whereIn('doi', ['SYNTH.DATE.A', 'SYNTH.DATE.B', 'SYNTH.DATE.C', 'SYNTH.DATE.D', 'SYNTH.DATE.E'])
        ->whereNotNull('publication_year')->exists())->toBeFalse();
    expect(data_get($exporter->export($single), 'data.attributes.dates.0'))->toBe([
        'dateType' => 'Collected', 'date' => '2032-04-08T11:24:00+03:00',
    ])->and(data_get($exporter->export($open), 'data.attributes.dates.0'))->toBe([
        'dateType' => 'Collected', 'date' => '2032-04', 'dateInformation' => 'Collection ongoing',
    ])->and(data_get($exporter->export(Resource::where('doi', 'SYNTH.DATE.C')->sole()), 'data.attributes.dates.0.date'))
        ->toBe('2032-04-08/2032-04-08');
    expect(Resource::whereIn('doi', ['SYNTH.DATE.D', 'SYNTH.DATE.E'])->whereHas('dates')->exists())->toBeFalse();
    $open->update(['doi' => '10.60510/synth.date.b', 'publication_year' => 2037]);
    $core = app(IgsnCoreXmlExporter::class)->export($open)->xml;
    expect($core)->toContain('>2032-04/</igsn:date>')
        ->and(app(IgsnCoreXmlValidator::class)->validate($core)->isValid())->toBeTrue()
        ->and(app(DataCiteXmlExporter::class)->export($open))->toContain('dateInformation="Collection ongoing">2032-04</date>');
});

it('projects distinct geographic, measurement, operator and local-name fields into each schema', function (): void {
    $file = UploadedFile::fake()->createWithContent('synthetic-measurements.csv', <<<'CSV'
igsn|name|title|sample_other_names|sample_type|material|classification|size|size_unit|primary_location_type|location_description|latitude|longitude|givenName|familyName|operator|collection_end_date
SYNTH.METADATA|Local 17|Synthetic measurement sample|Local 17; Bench copy|Core|Sediment|Unclassified fraction|2;;350; 7|length [cm]; ignored;diameter [um];g|Artificial biome|Reference bore & grid|0|0|Casey|Synthetic|Example Drillworks (Unit 9; Test site)|2030
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 1);
    $sample = Resource::where('doi', 'SYNTH.METADATA')->sole();
    $location = $sample->geoLocations()->sole();
    expect($location->location_type)->toBe('Artificial biome')
        ->and($location->location_description)->toBe('Reference bore & grid')
        ->and($location->place)->toBeNull();

    $sample->update(['doi' => '10.60510/synth.metadata', 'publication_year' => 2031]);
    $attributes = app(DataCiteJsonExporter::class)->export($sample)['data']['attributes'];
    expect($attributes['types'])->toBe(['resourceTypeGeneral' => 'PhysicalObject', 'resourceType' => 'Core: Sediment'])
        ->and($attributes['sizes'])->toBe(['2 length [cm]', '350 diameter [um]', '7 g'])
        ->and($attributes['geoLocations'][0])->toBe(['geoLocationPoint' => ['pointLongitude' => 0.0, 'pointLatitude' => 0.0]])
        ->and($attributes['descriptions'])->toBe([['description' => 'location_description: Reference bore & grid', 'descriptionType' => 'Other']])
        ->and($attributes['contributors'])->toBe([['name' => 'Example Drillworks (Unit 9; Test site)', 'contributorType' => 'Other']])
        ->and(array_column($attributes['creators'], 'name'))->toBe(['Synthetic, Casey']);

    $dataCiteXml = app(DataCiteXmlExporter::class)->export($sample);
    expect($dataCiteXml)->toContain('location_description: Reference bore &amp; grid', 'contributorType="Other"', 'Example Drillworks');

    $xml = app(IgsnCoreXmlExporter::class)->export($sample)->xml;
    expect(app(IgsnCoreXmlValidator::class)->validate($xml)->isValid())->toBeTrue();
    $dom = new DOMDocument;
    $dom->loadXML($xml);
    $xpath = new DOMXPath($dom);
    $xpath->registerNamespace('i', 'urn:FAIR-AIMS:Core:1');
    expect($xpath->evaluate('count(//i:name[@i:titleType="AlternativeTitle"])'))->toBe(2.0)
        ->and($xpath->evaluate('count(//i:material)'))->toBe(1.0)
        ->and($xpath->evaluate('string(//i:material)'))->toBe('Sediment')
        ->and($xpath->evaluate('string(//i:description[@i:descriptionType="Other"])'))->toBe('Reference bore & grid')
        ->and($xpath->evaluate('string(//i:date[@i:dateType="Collected"])'))->toBe('2030');
});

it('retains the CSV is_private flag without suppressing established parent identifiers', function (): void {
    $childCsv = UploadedFile::fake()->createWithContent('synthetic-child.csv', <<<'CSV'
igsn|name|parent_igsn|relatedIdentifier|relatedIdentifierType|relationtype
SYNTH.CHILD|Child|SYNTH.PARENT|https://doi.org/10.60510/SYNTH.PARENT|URL|IsPartOf
SYNTH.EXTERNAL|External child|10.99999/synthetic-parent|||
SYNTH.HANDLE|Legacy child|10273/TEST-LEGACY|https://hdl.handle.net/10273/TEST-LEGACY|URL|IsPartOf
SYNTH.NONE|No parent|#N/A|||
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $childCsv])->assertOk()->assertJsonPath('created', 4);
    $child = Resource::where('doi', 'SYNTH.CHILD')->sole();
    $export = fn (Resource $sample): array => data_get(app(DataCiteJsonExporter::class)->export($sample->fresh()), 'data.attributes.relatedIdentifiers', []);
    expect($export($child))->toBe([]);
    expect($export(Resource::where('doi', 'SYNTH.EXTERNAL')->sole()))->toBe([[
        'relatedIdentifier' => '10.99999/synthetic-parent', 'relatedIdentifierType' => 'DOI', 'relationType' => 'IsPartOf', 'resourceTypeGeneral' => 'PhysicalObject',
    ]])->and($export(Resource::where('doi', 'SYNTH.HANDLE')->sole()))->toBe([[
        'relatedIdentifier' => '10273/TEST-LEGACY', 'relatedIdentifierType' => 'IGSN', 'relationType' => 'IsPartOf', 'resourceTypeGeneral' => 'PhysicalObject',
    ]])
        ->and(Resource::where('doi', 'SYNTH.NONE')->sole()->relatedIdentifiers()->exists())->toBeFalse();

    uploadIgsnCsvAndReadResult($this, ['file' => UploadedFile::fake()->createWithContent(
        'synthetic-parent.csv', "igsn|name|is_private\nSYNTH.PARENT|Parent|1\n",
    )])->assertOk();
    $parent = Resource::where('doi', 'SYNTH.PARENT')->sole();
    expect($parent->igsnMetadata->is_private)->toBeTrue();
    $parent->update(['doi' => '10.60510/synth.parent', 'publication_year' => 2030]);
    $parent->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    $page = LandingPage::factory()->published()->withDoi($parent->doi)->create(['resource_id' => $parent->id]);
    expect($export($child))->toBe([[
        'relatedIdentifier' => '10.60510/synth.parent', 'relatedIdentifierType' => 'DOI', 'relationType' => 'IsPartOf', 'resourceTypeGeneral' => 'PhysicalObject',
    ]]);
    $child->update(['doi' => '10.60510/synth.child', 'publication_year' => 2030]);
    $xml = app(IgsnCoreXmlExporter::class)->export($child->fresh())->xml;
    expect($xml)->toContain('<igsn:parentIdentifier igsn:identifierType="IGSN" igsn:relationType="IsPartOf">SYNTH.PARENT</igsn:parentIdentifier>')
        ->and(app(IgsnCoreXmlValidator::class)->validate($xml)->isValid())->toBeTrue()
        ->and($child->igsnMetadata->parent_resource_id)->toBeNull();
    $identifiers = $export($child);
    $parent->igsnMetadata->update(['is_private' => false]);
    expect($export($child))->toBe($identifiers)
        ->and(app(IgsnCoreXmlExporter::class)->export($child->fresh())->xml)->toBe($xml);
    $page->update(['is_published' => false]);
    expect($export($child))->toBe([])
        ->and(app(IgsnCoreXmlExporter::class)->export($child->fresh())->xml)->not->toContain('SYNTH.PARENT');
});

it('reviews an unresolved collector through the IGSN list and unlocks Core only after curation', function (): void {
    $file = UploadedFile::fake()->createWithContent('synthetic-collector.csv', <<<'CSV'
igsn|name|collector|collection_end_date
SYNTH.PARTY|Curation sample|Example Committee, Test Division|2031-02-13
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 1);
    $sample = Resource::where('doi', 'SYNTH.PARTY')->sole();
    $sample->update(['doi' => '10.60510/synth.party', 'publication_year' => 2032]);
    $sample->igsnMetadata->recordPublicationCheck([
        'result' => 'not_findable', 'doi' => $sample->doi, 'environment' => 'production',
        'owned' => true, 'state' => 'registered', 'publication_year' => 2032,
    ]);
    $sample->igsnMetadata->save();
    $page = LandingPage::factory()->published()->withDoi($sample->doi)->create(['resource_id' => $sample->id]);
    $core = $page->getPublicPath().'/metadata/igsn-core-2.0.xml';
    expect(data_get(app(DataCiteJsonExporter::class)->export($sample), 'data.attributes.creators'))->toBe([['name' => 'Example Committee, Test Division']])
        ->and($sample->creators()->count())->toBe(0)
        ->and(app(LandingPageCslItemMapperService::class)->map($sample)['author'])->toBe([['literal' => 'Example Committee, Test Division']]);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
        ->has('resource.creators', 1)
        ->where('resource.creators.0.creatorable.type', 'Literal')
        ->where('resource.creators.0.creatorable.name', 'Example Committee, Test Division')
        ->where('resource.creators.0.creatorable.given_name', null)
        ->where('resource.creators.0.creatorable.family_name', null));
    $this->getJson($core)->assertUnprocessable()->assertJsonPath('fields.0', 'collector_type');
    $this->get('/igsns')->assertInertia(fn (Assert $props) => $props
        ->where('igsns.0.collector_review.name', 'Example Committee, Test Division')
        ->where('igsns.0.landing_page_status', 'published'));
    $run = $this->postJson("/igsns/{$sample->id}/update-metadata")->assertOk()->json('run.id');
    $items = "/igsns/batch-register/{$run}/items";
    $item = $this->getJson($items)->assertOk()->json('items.0.id');
    $this->getJson("{$items}/{$item}/preview/core.xml")->assertUnprocessable()->assertJsonPath('fields.0', 'collector_type');

    $curator = auth()->user();
    $edit = ['type' => 'Organizational', 'name' => 'Example Committee, Test Division'];
    $this->actingAs(User::factory()->beginner()->create())->patchJson("/igsns/{$sample->id}/collector", $edit)->assertForbidden();
    $this->actingAs($curator)->patchJson("/igsns/{$sample->id}/collector", $edit)->assertOk();
    $this->patchJson("/igsns/{$sample->id}/collector", $edit)->assertConflict();
    $this->getJson("{$items}/{$item}/preview/core.xml")->assertConflict();
    $this->get($core)->assertOk()->assertSee('igsn:nameType="Organizational"', false);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
        ->has('resource.creators', 1)->where('resource.creators.0.creatorable.type', 'Institution'));
    expect($sample->igsnMetadata()->sole()->unresolvedCollectorName())->toBeNull();
});

it('shows the same four-level CSV family on every landing page before the first hierarchy search', function (): void {
    $file = UploadedFile::fake()->createWithContent('sample-family.csv', <<<'CSV'
igsn|name|parent_igsn
10.60510/family.hole|Hole|
10.60510/family.core|Core|FAMILY.HOLE
10.60510/family.section|Section|https://doi.org/10.60510/FAMILY.CORE
10.60510/family.split|Split|10.60510/family.section
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 4);
    $samples = Resource::query()->where('doi', 'like', '10.60510/family.%')->orderBy('id')->get();
    $pages = [];
    foreach ($samples as $sample) {
        $sample->update(['publication_year' => 2026]);
        $sample->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
        $pages[] = LandingPage::factory()->published()->withDoi($sample->doi)->create(['resource_id' => $sample->id]);
    }

    foreach (array_reverse($pages) as $page) {
        $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
            ->where('resource.igsn_sample_family.member_count', 4)
            ->where('resource.igsn_sample_family.root.resource_id', $samples[0]->id)
            ->where('resource.igsn_sample_family.root.children.0.resource_id', $samples[1]->id)
            ->where('resource.igsn_sample_family.root.children.0.children.0.resource_id', $samples[2]->id)
            ->where('resource.igsn_sample_family.root.children.0.children.0.children.0.resource_id', $samples[3]->id)
            ->where('resource.igsn_sample_family.root.landing_page.public_url', $pages[0]->public_url));
    }

    $this->get('/igsns?view=hierarchy&search=family.split')->assertOk()->assertInertia(fn (Assert $props) => $props
        ->has('igsns', 4)->where('igsns.0.id', $samples[0]->id)->where('igsns.1.id', $samples[1]->id)
        ->where('igsns.2.id', $samples[2]->id)->where('igsns.3.id', $samples[3]->id));
    expect(IgsnMetadata::whereIn('resource_id', $samples->modelKeys())->whereNull('parent_resource_id')->count())->toBe(4);
    $snapshot = static fn (Resource $sample): array => [
        $sample->igsnMetadata()->sole()->parent_resource_id,
        $sample->relatedIdentifiers()->get()->toArray(),
        app(DataCiteJsonExporter::class)->export($sample->fresh()),
        app(IgsnCoreXmlExporter::class)->export($sample->fresh())->xml,
    ];
    $before = $samples->map($snapshot);
    app(IgsnListingHierarchyIndexService::class)->rebuild();
    expect($samples->map($snapshot)->all())->toBe($before->all());
});

it('refreshes a cached singleton when a later CSV supplies only HasPart without changing the child registration', function (): void {
    config(['cache.default' => 'array', 'bot_protection.enabled' => true, 'bot_protection.landing_cache_ttl' => 600, 'dcatap.enabled' => false, 'dcatap.epos.enabled' => false]);
    $file = UploadedFile::fake()->createWithContent('split.csv', "igsn|name\n10.60510/late.split|Split\n");
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 1);
    $child = Resource::where('doi', '10.60510/late.split')->sole();
    $child->update(['publication_year' => 2026]);
    $child->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    $page = LandingPage::factory()->published()->withDoi($child->doi)->create(['resource_id' => $child->id]);
    $query = app(IgsnListingHierarchyQueryService::class);
    $singleton = $query->familyGeneration($child->id);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_sample_family', null));
    $dataCite = app(DataCiteJsonExporter::class)->export($child->fresh());
    $core = app(IgsnCoreXmlExporter::class)->export($child->fresh())->xml;
    expect($singleton)->toBeString();

    $file = UploadedFile::fake()->createWithContent('section.csv', <<<'CSV'
igsn|name|relatedIdentifier|relatedIdentifierType|relationtype
10.60510/late.section|Section|10.60510/late.split|IGSN|HasPart
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 1);
    $parent = Resource::where('doi', '10.60510/late.section')->sole();
    $family = $query->familyGeneration($child->id);
    expect($family)->toBeString()->not->toBe($singleton);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_sample_family.root.resource_id', $parent->id)
        ->where('resource.igsn_sample_family.root.children.0.resource_id', $child->id)
        ->where('resource.igsn_metadata.parent', null));
    expect($query->familyGeneration($parent->id))->toBe($family)
        ->and($child->relatedIdentifiers()->exists())->toBeFalse()
        ->and($child->igsnMetadata()->sole()->parent_resource_id)->toBeNull()
        ->and(app(DataCiteJsonExporter::class)->export($child->fresh()))->toBe($dataCite)
        ->and(app(IgsnCoreXmlExporter::class)->export($child->fresh())->xml)->toBe($core);

    $parent->relatedIdentifiers()->sole()->delete();
    expect($query->familyGeneration($child->id))->toBeString()->not->toBeIn([$family, $singleton]);
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_sample_family', null));
    Http::assertNothingSent();
});

it('refreshes cached children on parent publication changes and ignores is_private', function (string $declaration, ?string $legacyHandle): void {
    config(['cache.default' => 'array', 'bot_protection.enabled' => true, 'bot_protection.landing_cache_ttl' => 600, 'dcatap.enabled' => false, 'dcatap.epos.enabled' => false]);
    $parentDoi = '10.60510/synth.cache.parent';
    $childDoi = '10.60510/synth.cache.child';
    $file = UploadedFile::fake()->createWithContent('synthetic-family-cache.csv', <<<CSV
igsn|name|parent_igsn
{$parentDoi}|Synthetic parent|
{$childDoi}|Synthetic child|{$declaration}
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 2);
    $parent = Resource::where('doi', $parentDoi)->sole();
    $child = Resource::where('doi', $childDoi)->sole();
    $child->update(['publication_year' => 2037]);
    $child->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    if ($legacyHandle !== null) {
        $child->igsnMetadata->update(['description_json' => ['parent_igsn_handle' => $legacyHandle]]);
    }
    $parentPage = LandingPage::factory()->published()->withDoi($parentDoi)->create(['resource_id' => $parent->id]);
    $childPage = LandingPage::factory()->published()->withDoi($childDoi)->create(['resource_id' => $child->id]);
    $path = $childPage->getPublicPath();
    $core = $path.'/metadata/igsn-core-2.0.xml';
    $json = $path.'/metadata/datacite.json';
    $cache = Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags());
    $cacheKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($childPage->id).':igsn';

    expect($parent->assignedIgsnDoi())->toBeNull();
    $this->getJson($json)->assertOk()->assertJsonMissingPath('data.attributes.relatedIdentifiers');
    $this->get($core)->assertOk()->assertDontSee('parentIdentifier', false);
    $this->get($path)->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_metadata.parent', null));
    expect($cache->has($cacheKey))->toBeTrue();

    $parent->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    expect($cache->has($cacheKey))->toBeFalse();
    $this->getJson($json)->assertOk()->assertJsonPath('data.attributes.relatedIdentifiers.0.relatedIdentifier', $parentDoi);
    $this->get($core)->assertOk()->assertSee('SYNTH.CACHE.PARENT', false);
    $this->get($path)->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_metadata.parent.doi', $parentDoi));
    expect($cache->has($cacheKey))->toBeTrue();

    $parentPage->update(['is_published' => false]);
    expect($cache->has($cacheKey))->toBeFalse();
    $this->get($path)->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_metadata.parent', null)
        ->where('resource.igsn_sample_family.root.resource_id', $parent->id)
        ->where('resource.igsn_sample_family.root.landing_page', null));
    $parent->igsnMetadata->update(['is_private' => true]);
    $parentPage->update(['is_published' => true]);
    $this->get($path)->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_metadata.parent.doi', $parentDoi)
        ->where('resource.igsn_sample_family.root.name', 'Synthetic parent')
        ->where('resource.igsn_sample_family.root.igsn', 'SYNTH.CACHE.PARENT')
        ->where('resource.igsn_sample_family.root.landing_page.public_url', $parentPage->public_url));
    $this->getJson($json)->assertOk()->assertJsonPath('data.attributes.relatedIdentifiers.0.relatedIdentifier', $parentDoi);
    $this->get($core)->assertOk()->assertSee('SYNTH.CACHE.PARENT', false);
    $this->get($parentPage->getPublicPath())->assertOk();
    $parentKey = CacheKey::LANDING_PAGE_RENDER_DATA->key($parentPage->id).':igsn';
    $parentVersion = $cache->get($parentKey);
    $version = $cache->get($cacheKey);
    config(['dcatap.enabled' => true]);
    $parent->igsnMetadata->update(['is_private' => false]);
    config(['dcatap.enabled' => false]);
    expect($version)->toBeString()->and($cache->get($cacheKey))->toBe($version)
        ->and($parentVersion)->toBeString()->and($cache->get($parentKey))->toBe($parentVersion);
    $this->get($path)->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_metadata.parent.doi', $parentDoi)
        ->where('resource.igsn_sample_family.root.landing_page.public_url', $parentPage->public_url)
        ->where('resource.igsn_sample_family.root.children.0.resource_id', $child->id));
    $parent->igsnMetadata->update(['is_private' => true, 'sample_type' => 'Borehole']);
    $this->get($path)->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.igsn_sample_family.root.sample_type', 'Borehole'));
    expect($child->igsnMetadata()->sole()->parent_resource_id)->toBeNull();
})->with([
    'CSV DOI URL' => ['https://DX.DOI.ORG/10.60510/SYNTH.CACHE.PARENT', null],
    'CSV handle URL' => ['https://doi.org/SYNTH.CACHE.PARENT', null],
    'legacy handle' => ['', 'SYNTH.CACHE.PARENT'],
]);

it('evicts cached children of the previous and current parent DOI after the update commits', function (): void {
    config(['cache.default' => 'array', 'bot_protection.enabled' => true, 'bot_protection.landing_cache_ttl' => 600, 'dcatap.enabled' => false, 'dcatap.epos.enabled' => false]);
    $previousDoi = '10.60510/synth.parent-before';
    $currentDoi = '10.60510/synth.parent-after';
    $file = UploadedFile::fake()->createWithContent('synthetic-parent-doi-change.csv', <<<CSV
igsn|name|parent_igsn
{$previousDoi}|Synthetic parent|
10.60510/synth.child-before|Synthetic child of previous DOI|https://dx.doi.org/{$previousDoi}
10.60510/synth.child-after|Synthetic child of current DOI|
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 3);
    $parent = Resource::where('doi', $previousDoi)->sole();
    $previousChild = Resource::where('doi', '10.60510/synth.child-before')->sole();
    $currentChild = Resource::where('doi', '10.60510/synth.child-after')->sole();
    $currentChild->igsnMetadata->update(['description_json' => ['parent_igsn_handle' => $currentDoi]]);
    expect($previousChild->igsnMetadata->parent_resource_id)->toBeNull()
        ->and($currentChild->igsnMetadata->parent_resource_id)->toBeNull();

    $previousPage = LandingPage::factory()->published()->withDoi($previousChild->doi)->create(['resource_id' => $previousChild->id]);
    $currentPage = LandingPage::factory()->published()->withDoi($currentChild->doi)->create(['resource_id' => $currentChild->id]);
    $this->get($previousPage->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_metadata.parent', null));
    $this->get($currentPage->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_metadata.parent.doi', $currentDoi));

    $cache = Cache::tags(CacheKey::LANDING_PAGE_RENDER_DATA->tags());
    $query = app(IgsnListingHierarchyQueryService::class);
    $versionKey = static fn (Resource $sample): string => CacheKey::LANDING_PAGE_RENDER_DATA->key('igsn-family:'.$query->familyGeneration($sample->id));
    $previousKey = $versionKey($previousChild);
    $currentKey = $versionKey($currentChild);
    $versions = [$previousKey => $cache->get($previousKey), $currentKey => $cache->get($currentKey)];
    expect($versions[$previousKey])->toBeString()->and($versions[$currentKey])->toBeString();

    // The listing projection's saved observer flushes the entire resources tag after commit.
    Event::fakeFor(
        fn () => DB::transaction(function () use ($parent, $currentDoi, $cache, $versions): void {
            $parent->update(['doi' => $currentDoi]);
            // A concurrent request can still use the old family versions during the edit.
            foreach ($versions as $key => $version) {
                $cache->put($key, $version, 600);
            }
        }),
        ['eloquent.saved: '.Resource::class],
    );

    expect([$cache->has($versionKey($previousChild)), $cache->has($versionKey($currentChild))])->toBe([false, false]);
    $this->get($previousPage->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_metadata.parent.doi', $previousDoi));
    $this->get($currentPage->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props->where('resource.igsn_metadata.parent', null));
});

it('validates organizational names against the institution storage limit', function (): void {
    uploadIgsnCsvAndReadResult($this, ['file' => UploadedFile::fake()->createWithContent(
        'synthetic-organization.csv', "igsn|name|collector\nSYNTH.ORGANIZATION|Synthetic collection|Example Assembly\n",
    )])->assertOk();
    $sample = Resource::where('doi', 'SYNTH.ORGANIZATION')->sole();
    $endpoint = "/igsns/{$sample->id}/collector";
    $this->patchJson($endpoint, ['type' => 'Organizational', 'name' => str_repeat('A', 256)])
        ->assertUnprocessable()->assertJsonValidationErrors('name');
    expect($sample->igsnMetadata()->sole()->unresolvedCollectorName())->toBe('Example Assembly')
        ->and($sample->creators()->exists())->toBeFalse();

    $name = str_repeat('A', 255);
    $this->patchJson($endpoint, ['type' => 'Organizational', 'name' => $name])->assertOk();
    expect($sample->creators()->sole()->creatorable->name)->toBe($name);
});

it('uses a supplied ORCID to establish a collector type without manufacturing name parts or reassigning identities', function (): void {
    $orcid = 'https://orcid.org/0000-0000-0000-0001';
    $file = UploadedFile::fake()->createWithContent('synthetic-orcid.csv', <<<CSV
igsn|name|collector|orcid
SYNTH.ORCID|Identity sample|Test Identity|{$orcid}
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 1);
    $sample = Resource::where('doi', 'SYNTH.ORCID')->sole();
    $creator = $sample->creators()->sole();
    expect($creator->creatorable)->toBeInstanceOf(Person::class)
        ->and($creator->creatorable->name_identifier)->toBe($orcid)
        ->and($creator->given_name_snapshot)->toBeNull()
        ->and($creator->family_name_snapshot)->toBeNull()
        ->and($sample->igsnMetadata()->sole()->collector['type'])->toBe('Personal');
    $creator->creatorable->update(['given_name' => 'Test', 'family_name' => 'Identity']);
    uploadIgsnCsvAndReadResult($this, ['file' => UploadedFile::fake()->createWithContent(
        'synthetic-orcid-conflict.csv', "igsn|name|collector|orcid\nSYNTH.ORCID.CONFLICT|Other sample|Different Source Name|{$orcid}\n",
    )])->assertOk()->assertJsonPath('created', 1);
    $conflict = Resource::where('doi', 'SYNTH.ORCID.CONFLICT')->sole();
    $this->patchJson("/igsns/{$conflict->id}/collector", ['type' => 'Personal', 'name' => 'Different Source Name', 'orcid' => $orcid])
        ->assertUnprocessable()->assertJsonValidationErrors('orcid');
    $this->patchJson("/igsns/{$conflict->id}/collector", [
        'type' => 'Personal', 'name' => 'Different Source Name', 'given_name' => 'Different', 'family_name' => 'Name', 'orcid' => $orcid,
    ])->assertUnprocessable()->assertJsonValidationErrors('orcid');
    expect($conflict->creators()->exists())->toBeFalse()
        ->and($conflict->igsnMetadata()->sole()->unresolvedCollectorName())->toBe('Different Source Name');
    $this->patchJson("/igsns/{$conflict->id}/collector", [
        'type' => 'Personal', 'name' => 'Test Identity', 'given_name' => 'Test', 'family_name' => 'Identity', 'orcid' => $orcid,
    ])->assertOk();
    expect($conflict->creators()->sole()->creatorable_id)->toBe($creator->creatorable_id);
});

it('keeps projected DOIs private while producing an authorized and versioned Core preview', function (): void {
    uploadIgsnCsvAndReadResult($this, ['file' => UploadedFile::fake()->createWithContent(
        'synthetic-simulation.csv', "igsn|name|collection_start_date\nSYNTH.PREVIEW|Preview sample|2032\n",
    )])->assertOk();
    $sample = Resource::where('doi', 'SYNTH.PREVIEW')->sole();
    $doi = '10.60510/synth.preview';
    $page = LandingPage::factory()->published()->withDoi($doi)->create(['resource_id' => $sample->id]);
    $publicCore = $page->getPublicPath().'/metadata/igsn-core-2.0.xml';
    $this->get($page->getPublicPath())->assertOk()->assertInertia(fn (Assert $props) => $props
        ->where('resource.doi', null)->where('resource.igsn_metadata.igsn', 'SYNTH.PREVIEW')
        ->where('igsnCoreMissingFields', ['identifier', 'publication_year']));
    expect(app(LandingPageCslItemMapperService::class)->map($sample))->not->toHaveKey('DOI');
    $this->getJson($publicCore)->assertUnprocessable()->assertJsonPath('fields.0', 'identifier');
    $this->getJson($page->getPublicPath().'/jsonld')->assertNotFound();

    $run = $this->postJson("/igsns/{$sample->id}/register")->assertOk()->json('run.id');
    $items = "/igsns/batch-register/{$run}/items";
    $id = $this->getJson($items)->assertOk()->json('items.0.id');
    $this->getJson("{$items}/{$id}/preview")->assertOk()->assertJsonPath('payload.data.attributes.doi', $doi);
    $response = $this->get("{$items}/{$id}/preview/core.xml")->assertOk()->assertSee($doi);
    expect($response->headers->get('Cache-Control'))->toContain('private', 'no-store');
    $xml = $response->getContent();
    expect(app(IgsnCoreXmlValidator::class)->validate($xml)->isValid())->toBeTrue();
    $curator = auth()->user();
    $this->actingAs(User::factory()->curator()->create())->get("{$items}/{$id}/preview/core.xml")->assertForbidden();
    $this->actingAs($curator)->postJson("/igsns/batch-register/{$run}/confirm-preview")->assertOk();
    $this->get('/igsns?status=curation')->assertInertia(fn (Assert $props) => $props
        ->where('igsns.0.publicstatus', 'curation')->where('igsns.0.landing_page_status', 'published'));
    $this->getJson('/igsns/count?status=published')->assertOk()->assertJsonPath('filtered_total', 0);
    $this->getJson($publicCore)->assertUnprocessable();
    expect($sample->fresh()->doi)->toBe('SYNTH.PREVIEW')->and($sample->fresh()->publication_year)->toBeNull();

    $sample->igsnMetadata->update(['platform_description' => 'Changed engineering platform']);
    $this->getJson("{$items}/{$id}/preview/core.xml")->assertConflict();
    $sample->update(['doi' => $doi, 'publication_year' => now()->year]);
    $sample->igsnMetadata->updateStatus(IgsnMetadata::STATUS_REGISTERED);
    $this->get($publicCore)->assertOk()->assertSee($doi);
    $this->getJson($page->getPublicPath().'/metadata/datacite.json')->assertOk()->assertJsonPath('data.attributes.doi', $doi);
    $year = $sample->publication_year;
    $sample->update(['publication_year' => null]);
    $this->getJson($publicCore)->assertUnprocessable()->assertJsonPath('fields', ['publication_year']);
    $sample->update(['publication_year' => $year]);
    $page->update(['is_tombstone' => true]);
    $this->get($publicCore)->assertOk()->assertSee($doi);
    Http::assertNothingSent();
});

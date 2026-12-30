<?php

declare(strict_types=1);

use App\Enums\IgsnCsvImportStatus;
use App\Exceptions\WfoPlantListUnavailable;
use App\Jobs\ProcessIgsnCsvImport;
use App\Models\IgsnCsvImport;
use App\Models\IgsnCsvImportRow;
use App\Models\IgsnMetadata;
use App\Models\Person;
use App\Models\Publisher;
use App\Models\Resource;
use App\Models\User;
use App\Services\DataCiteJsonExporter;
use App\Services\Igsn\IgsnCsvImportService;
use App\Services\LandingPageResourceTransformer;
use App\Support\IgsnCsvDataCiteMapping;
use Database\Seeders\ContributorTypeSeeder;
use Database\Seeders\DateTypeSeeder;
use Database\Seeders\IdentifierTypeSeeder;
use Database\Seeders\RelationTypeSeeder;
use Database\Seeders\ResourceTypeSeeder;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Cache\Events\CacheFlushed;
use Illuminate\Contracts\Queue\Job;
use Illuminate\Http\UploadedFile;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\Support\WfoPlantListFixture;

function nextIgsnCsvImportJob(): Job
{
    $job = Queue::connection('database')->pop(ProcessIgsnCsvImport::QUEUE);
    expect($job)->not->toBeNull();

    return $job;
}

function igsnCsvImportFile(string $contents = "igsn|name\nIMPORT.TEST|Sample\n"): UploadedFile
{
    return UploadedFile::fake()->createWithContent('samples.csv', $contents);
}

beforeEach(function (): void {
    Storage::fake('local');
    config(['queue.default' => 'sync']);
    $this->seed([ResourceTypeSeeder::class, TitleTypeSeeder::class, DateTypeSeeder::class, IdentifierTypeSeeder::class, RelationTypeSeeder::class]);
    $this->owner = User::factory()->create();
    $this->actingAs($this->owner);
});

it('adds and rolls back the DataCite mapping columns without changing older CSV imports', function (): void {
    $migration = require database_path('migrations/2026_12_11_000001_add_datacite_mapping_to_igsn_csv_imports.php');
    $migration->down();
    try {
        expect(Schema::hasColumn('igsn_csv_imports', 'datacite_mapping_version'))->toBeFalse()
            ->and(Schema::hasColumn('igsn_metadata', 'datacite_csv_metadata'))->toBeFalse();
        $run = IgsnCsvImport::create([
            'id' => (string) Str::uuid7(),
            'user_id' => $this->owner->id,
            'sha256' => hash('sha256', 'older CSV'),
            'filename' => 'older.csv',
            'status' => IgsnCsvImportStatus::VALIDATING,
            'next_row' => 202,
        ]);
        $resource = Resource::factory()->create();
        $sample = $resource->igsnMetadata()->create([
            'upload_status' => IgsnMetadata::STATUS_UPLOADED,
            'csv_filename' => 'older.csv',
            'material' => 'Rock',
            'sample_purpose' => 'Microbiology',
        ]);
    } finally {
        $migration->up();
    }

    $run->refresh();
    $sample->refresh();
    expect($run->datacite_mapping_version)->toBeNull()->and($run->next_row)->toBe(202)
        ->and($sample->datacite_csv_metadata)->toBeNull()->and($sample->sample_purpose)->toBe('Microbiology')
        ->and($sample->material)->toBe('Rock');
});

it('queues the real upload and exposes its progress to the owner', function (): void {
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|parent_igsn|relatedIdentifier|relatedIdentifierType|relationType|relatedIdentifier|relatedIdentifierType|relationType
IMPORT.TEST|Core section|10.9999/PARENT|https://doi.org/10.48440/ICDP.5071.001; https://doi.org/10.48440/ICDP.5071.002|DOI; DOI|IsCitedBy; IsCitedBy|https://doi.org/10.5880/ICDP.5071.001|DOI|IsCitedBy
CSV);
    $response = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    $url = $response->json('status_url');
    $run = IgsnCsvImport::findOrFail($response->json('id'));
    Storage::disk('local')->assertExists($run->filePath());
    $this->getJson($url)->assertOk()->assertHeader('Cache-Control', 'no-store, private')
        ->assertJsonPath('status', 'queued')->assertJsonPath('total', null);
    expect(Resource::where('doi', 'IMPORT.TEST')->exists())->toBeFalse();

    $this->actingAs(User::factory()->create())->getJson($url)->assertNotFound();
    $this->actingAs($this->owner);

    nextIgsnCsvImportJob()->fire();
    $this->getJson($url)->assertOk()->assertJsonPath('status', 'importing')->assertJsonPath('total', 1)->assertJsonPath('processed', 0);
    expect(Resource::where('doi', 'IMPORT.TEST')->exists())->toBeFalse();

    nextIgsnCsvImportJob()->fire();
    $this->getJson($url)->assertOk()->assertJsonPath('status', 'completed')
        ->assertJsonPath('created', 1)->assertJsonPath('processed', 1)->assertJsonPath('errors', [])
        ->assertJsonCount(1, 'warnings')->assertJsonPath('warnings.0.field', 'parent_igsn');
    Storage::disk('local')->assertMissing($run->filePath());

    $expectedWorks = [
        'https://doi.org/10.48440/ICDP.5071.001',
        'https://doi.org/10.48440/ICDP.5071.002',
        'https://doi.org/10.5880/ICDP.5071.001',
    ];
    $sample = Resource::where('doi', 'IMPORT.TEST')->sole();
    $related = $sample->relatedIdentifiers()->with(['identifierType', 'relationType'])->orderBy('position')->get();
    expect($related->pluck('identifier')->all())->toBe(['10.9999/PARENT', ...$expectedWorks])
        ->and($related->pluck('identifierType.slug')->all())->toBe(['IGSN', 'DOI', 'DOI', 'DOI'])
        ->and($related->pluck('relationType.slug')->all())->toBe(['IsPartOf', 'IsCitedBy', 'IsCitedBy', 'IsCitedBy'])
        ->and($sample->igsnMetadata->csv_row_number)->toBe(2);

    $export = app(DataCiteJsonExporter::class)->export($sample);
    $relationships = collect($export['data']['attributes']['relatedIdentifiers']);
    expect($relationships->where('relationType', 'IsCitedBy')->pluck('relatedIdentifier')->all())->toBe($expectedWorks)
        ->and($relationships->where('relationType', 'IsPartOf')->sole()['relatedIdentifier'])->toBe('10.9999/PARENT');
});

it('keeps new CSV samples out of DCAT reconciliation and invalidates caches once per write batch', function (): void {
    config(['dcatap.enabled' => true, 'dcatap.epos.enabled' => true]);
    $rows = ['BATCH.PARENT|Borehole|Example, Casey|'];
    foreach (range(1, 22) as $i) {
        $rows[] = "BATCH.{$i}|Core {$i}|Example, Casey|BATCH.PARENT";
    }
    $file = igsnCsvImportFile("igsn|name|contributor|parent_igsn\n".implode("\n", $rows));
    $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();
    expect(DB::table('igsn_listing_hierarchy')->where('indexed', true)->where('dirty', false)->count())->toBe(20);
    $root = DB::table('igsn_listing_hierarchy')->whereNull('parent_id')->sole();
    expect($root->family_generation)->toBeString();

    $saves = 0;
    $flushes = [];
    Event::listen(['eloquent.saved: '.Publisher::class, 'eloquent.saved: '.Person::class], function () use (&$saves): void {
        $saves++;
    });
    Event::listen(CacheFlushed::class, function (CacheFlushed $event) use (&$flushes): void {
        array_push($flushes, ...($event->tags ?? []));
    });
    DB::enableQueryLog();
    try {
        DB::transaction(function (): void {
            nextIgsnCsvImportJob()->fire();
            expect(DB::table('igsn_listing_hierarchy')->where('dirty', true)->count())->toBe(3);
        });
        $queries = collect(DB::getQueryLog())->map(fn (array $entry) => str_replace(['`', '"'], '', $entry['query']));
    } finally {
        DB::disableQueryLog();
        DB::flushQueryLog();
    }

    expect($saves)->toBe(0)
        ->and(array_count_values($flushes))->toMatchArray(['resources' => 1, 'internal_listing_counts' => 1])
        ->and($queries->filter(fn (string $sql) => str_starts_with($sql, 'select * from oai_pmh_format_records')))->toBeEmpty()
        ->and($queries->filter(fn (string $sql) => str_starts_with($sql, 'delete from igsn_csv_import_rows')))->toHaveCount(2)
        ->and(IgsnCsvImport::sole()->created)->toBe(23)
        ->and(Person::where('family_name', 'Example')->count())->toBe(1)
        ->and($queries->filter(fn (string $sql) => str_starts_with($sql, 'update igsn_listing_hierarchy set dirty = ')))->toHaveCount(1)
        // The second batch must invalidate the family without enumerating the first 19 siblings.
        ->and($queries->filter(fn (string $sql) => str_contains($sql, 'from igsn_listing_hierarchy') && str_contains($sql, ' parent_id in (')))->toBeEmpty()
        ->and(DB::table('igsn_listing_hierarchy')->where('resource_id', $root->resource_id)->value('family_generation'))->not->toBe($root->family_generation)
        ->and(DB::table('igsn_listing_hierarchy')->where('parent_id', $root->resource_id)->count())->toBe(22)
        ->and(DB::table('igsn_listing_hierarchy')->where('indexed', true)->where('dirty', false)->count())->toBe(23);
});

it('persists ordered CSV descriptions while reporting malformed description cells', function (): void {
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|description|description|description
IMPORT.DESCRIPTION|Core|"comment: first\; second;inclination: 10°"|"{""descriptions"":[{""description"":""Quartzite; compact"",""descriptionScheme"":""Rock Type""}]}"|"{""descriptions"":[{""note"":""Quartzite""}]}"
CSV);
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();

    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();

    $this->getJson($receipt->json('status_url'))->assertOk()
        ->assertJsonPath('status', 'completed')
        ->assertJsonPath('created', 1)
        ->assertJsonPath('errors', [])
        ->assertJsonCount(1, 'warnings')
        ->assertJsonPath('warnings.0.row', 2)
        ->assertJsonPath('warnings.0.field', 'description');

    $sample = Resource::where('doi', 'IMPORT.DESCRIPTION')->sole();
    $texts = ['comment: first; second', 'inclination: 10°', 'Rock Type: Quartzite; compact'];
    expect($sample->igsnMetadata()->sole()->description_json)->toEqual([
        'description_groups' => [['entries' => [['value' => 'Quartzite; compact', 'scheme' => 'Rock Type']]]],
        'material_descriptions' => ['Quartzite; compact'],
        'datacite_descriptions' => $texts,
        'grouped_description_indices' => [2],
    ]);

    $export = app(DataCiteJsonExporter::class)->export($sample);
    expect(data_get($export, 'data.attributes.descriptions'))->toBe([
        ['description' => $texts[0], 'descriptionType' => 'Other'],
        ['description' => $texts[1], 'descriptionType' => 'Other'],
        ['description' => $texts[2], 'descriptionType' => 'Other'],
    ]);
});

it('retains valid lithology and reports invalid fields together for a mixed CSV upload', function (): void {
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|sample_type|description_1|description_2|description_3
IMPORT.SECTION|First|Core Section|Curated length: 0.23; Core catcher: 0;|Top: 0; invalid; Color: grey|: missing key; Top: 10;
IMPORT.BORE|Second|Borehole|Curated length: 0.23; Core catcher: 0;|Top: 0; invalid|Top: 10;
IMPORT.EMPTY|Third|Core Section|Curated length: ; Core catcher: ;||
CSV);
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();
    $result = $this->getJson($receipt->json('status_url'))->assertOk()
        ->assertJsonPath('created', 3)->assertJsonPath('errors', [])->assertJsonCount(1, 'warnings')
        ->assertJsonPath('warnings.0.row', 2)->assertJsonPath('warnings.0.field', 'description');
    expect($result->json('warnings.0.message'))->toContain('description_2', 'description_3');

    $metadata = Resource::with('igsnMetadata')->whereIn('doi', ['IMPORT.SECTION', 'IMPORT.BORE', 'IMPORT.EMPTY'])
        ->get()->pluck('igsnMetadata.description_json', 'doi');
    expect($metadata['IMPORT.SECTION'])->toEqual([
        'core_section_csv' => true,
        'datacite_descriptions' => ['Curated length: 0.23', 'Core catcher: 0'],
        'description_groups' => [
            ['entries' => [['scheme' => 'Top', 'value' => '0'], ['scheme' => 'Color', 'value' => 'grey']]],
            ['entries' => [['scheme' => 'Top', 'value' => '10']]],
        ],
        'material_descriptions' => ['0', 'grey', '10'],
    ])->and($metadata['IMPORT.BORE'])->toBeNull()->and($metadata['IMPORT.EMPTY'])->toBeNull();
});

it('pins the CSV description and subject rules across a validation pause', function (?int $version): void {
    $rows = array_map(fn (int $n): string => "SECTION.{$n}|Sample|Core Section|Rock|Core catcher: 0|Depth: {$n}", range(1, 201));
    $file = igsnCsvImportFile("igsn|name|sample_type|material|description|description_1\n".implode("\n", $rows));
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    $run = IgsnCsvImport::findOrFail($receipt->json('id'));
    expect($run->datacite_mapping_version)->toBe(2);
    $run->update(['datacite_mapping_version' => $version]);
    $url = $receipt->json('status_url');
    nextIgsnCsvImportJob()->fire();
    expect($run->refresh()->next_row)->toBe(202);
    $this->patchJson($url, ['paused' => true])->assertNoContent();
    nextIgsnCsvImportJob()->fire();
    $this->patchJson($url, ['paused' => false])->assertNoContent();
    nextIgsnCsvImportJob()->fire();
    expect($run->refresh()->datacite_mapping_version)->toBe($version)->and($run->total)->toBe(201);
    foreach ([200, 201] as $n) {
        $payload = $run->rows()->where('igsn', "SECTION.{$n}")->sole()->payload;
        $expected = ['datacite_descriptions' => ['Core catcher: 0']];
        if ($version === 2) {
            $expected += [
                'core_section_csv' => true,
                'description_groups' => [['entries' => [['scheme' => 'Depth', 'value' => (string) $n]]]],
                'material_descriptions' => [(string) $n],
            ];
        }
        expect($payload['_description_metadata'])->toEqual($expected)
            ->and($payload['_datacite_csv_metadata']['subjects'] ?? null)->toEqual($version === null ? null : [['subject' => 'Rock', 'lang' => 'en']]);
    }
})->with(['legacy' => [null], 'before core sections' => [1], 'current' => [2]]);

it('can store a checkpoint from before CSV descriptions and subjects were mapped to DataCite', function (): void {
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|description|material|classification|sample_purpose
IMPORT.LEGACY|Core|"{""descriptions"":[{""description"":""Quartzite"",""descriptionScheme"":""Rock Type""}]}"|Rock|Sedimentary|Microbiology
CSV);
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    $run = IgsnCsvImport::findOrFail($receipt->json('id'));
    $run->update(['datacite_mapping_version' => null]);
    nextIgsnCsvImportJob()->fire();

    $row = $run->rows()->sole();
    $payload = $row->payload;
    expect($payload)->not->toHaveKey('_datacite_csv_metadata');
    unset($payload['_description_metadata']);
    $row->update(['payload' => $payload]);

    nextIgsnCsvImportJob()->fire();
    $this->getJson($receipt->json('status_url'))->assertOk()
        ->assertJsonPath('status', 'completed')
        ->assertJsonPath('created', 1);

    $sample = Resource::where('doi', 'IMPORT.LEGACY')->sole();
    $metadata = $sample->igsnMetadata()->sole();
    expect($metadata->description_json)->toEqual([
        'description_groups' => [['entries' => [['value' => 'Quartzite', 'scheme' => 'Rock Type']]]],
        'material_descriptions' => ['Quartzite'],
    ])->and($metadata->datacite_csv_metadata)->toBeNull()
        ->and($metadata->sample_purpose)->toBe('Microbiology')
        ->and($sample->igsnClassifications()->sole()->classification_type?->value)->toBe('rock');

    $export = app(DataCiteJsonExporter::class)->export($sample);
    expect($export['data']['attributes']['subjects'])->toBe([
        ['subject' => 'Rock', 'lang' => 'en'],
        ['subject' => 'Sedimentary', 'lang' => 'en'],
    ])->and($export['data']['attributes']['descriptions'])->toBe([
        ['description' => 'Sample Purpose: Microbiology', 'descriptionType' => 'Other', 'lang' => 'en'],
    ]);
});

it('reports a classification shared by multiple material vocabularies and stores it without a type', function (): void {
    $file = igsnCsvImportFile("igsn|name|material|classification\nIMPORT.AMBIGUOUS|Core|Rock; Mineral|Unknown; Unknown");
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();

    $this->getJson($receipt->json('status_url'))->assertOk()
        ->assertJsonPath('status', 'completed')->assertJsonPath('created', 1)
        ->assertJsonPath('warnings', [[
            'row' => 2,
            'field' => 'classification',
            'message' => "Classification 'Unknown' matches multiple material vocabularies. Review the classification.",
        ]]);

    $sample = Resource::where('doi', 'IMPORT.AMBIGUOUS')->sole();
    $classification = $sample->igsnClassifications()->sole();
    expect($classification->value)->toBe('Unknown')
        ->and($classification->classification_type)->toBeNull()
        ->and($sample->igsnMetadata->material)->toBeNull()
        ->and($sample->igsnMetadata->datacite_csv_metadata['subjects'])->toEqual([
            ['subject' => 'Rock', 'lang' => 'en'],
            ['subject' => 'Mineral', 'lang' => 'en'],
            ['subject' => 'Unknown', 'lang' => 'en'],
        ]);
});

it('reports an unknown classification from a mixed-material row before storing any samples', function (): void {
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|material|classification
IMPORT.VALID|Core|Rock|Sedimentary
IMPORT.INVALID|Core|Rock; Mineral|bogus term
CSV);
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    nextIgsnCsvImportJob()->fire();

    $this->getJson($receipt->json('status_url'))->assertOk()
        ->assertJsonPath('status', 'failed')->assertJsonPath('created', 0)
        ->assertJsonPath('errors.0.row', 3)
        ->assertJsonPath('errors.0.message', 'Unsupported IGSN classification for Rock, Mineral: bogus term');
    expect(Resource::whereIn('doi', ['IMPORT.VALID', 'IMPORT.INVALID'])->exists())->toBeFalse();
});

it('imports rock classifications with hyphens between the levels', function (): void {
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|material|classification
IMPORT.HYPHEN|Core|Rock|Metamorphic-Granulite
IMPORT.CANONICAL|Core|Rock|Metamorphic>Calc-Silicate
CSV);
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();

    $this->getJson($receipt->json('status_url'))->assertOk()
        ->assertJsonPath('status', 'completed')
        ->assertJsonPath('created', 2)
        ->assertJsonPath('errors', []);

    $classification = Resource::where('doi', 'IMPORT.HYPHEN')->sole()->igsnClassifications()->sole();
    expect($classification->value)->toBe('Metamorphic>Granulite')
        ->and($classification->classification_type?->value)->toBe('rock')
        ->and(Resource::where('doi', 'IMPORT.CANONICAL')->sole()->igsnClassifications()->sole()->value)->toBe('Metamorphic>Calc-Silicate');
});

it('lists every row whose classification cannot be converted', function (): void {
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|material|classification
IMPORT.FIRST|Core|Rock|Metamorphic-Granite
IMPORT.HYPHEN|Core|Rock|Metamorphic-Granulite
IMPORT.SECOND|Core|Rock|Igneous-Granulite
CSV);
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    nextIgsnCsvImportJob()->fire();

    $run = $this->getJson($receipt->json('status_url'))->assertOk()
        ->assertJsonPath('status', 'failed')
        ->assertJsonPath('created', 0);
    expect(array_column($run->json('errors'), 'message', 'row'))->toBe([
        2 => 'Unsupported IGSN rock classification: Metamorphic-Granite',
        4 => 'Unsupported IGSN rock classification: Igneous-Granulite',
    ]);
});

it('rejects impossible values with their row and column before storing any samples', function (): void {
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|latitude|longitude|depth_min|depth_max|collection_start_date|collection_end_date
IMPORT.VALID|Core|52.38|13.06|10|50|2024-05-01|2024-05-02
IMPORT.LATITUDE|Core|95|13.06||||
IMPORT.LONGITUDE|Core|52.38|-180.5||||
IMPORT.DEPTH|Core|||50|10||
IMPORT.DATE|Core|||||2024-05-02|2024-05-01
MTCL bad igsn!|Core||||||
CSV);
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    nextIgsnCsvImportJob()->fire();

    $run = $this->getJson($receipt->json('status_url'))->assertOk()
        ->assertJsonPath('status', 'failed')
        ->assertJsonPath('created', 0);
    expect(array_map(fn (array $error): array => [$error['row'], $error['field'], $error['identifier']], $run->json('errors')))->toBe([
        [3, 'latitude', 'IMPORT.LATITUDE'],
        [4, 'longitude', 'IMPORT.LONGITUDE'],
        [5, 'depth_max', 'IMPORT.DEPTH'],
        [6, 'collection_end_date', 'IMPORT.DATE'],
        [7, 'igsn', 'MTCL bad igsn!'],
    ])->and($run->json('errors.0.message'))->toBe('The value 95 in column latitude must be between -90 and 90.')
        ->and(Resource::query()->exists())->toBeFalse();
});

it('imports samples with a missing parent and warns only about parents that are neither stored nor in the file', function (): void {
    config(['datacite.production.igsn_prefix' => '10.60510']);
    $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile("igsn|name\nSTORED.PARENT|Hole")])->assertAccepted();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();

    $rows = [
        'CHILD.STORED|Core|https://doi.org/10.60510/stored.parent',
        'CHILD.BEFORE|Core|10.60510/file.last',
        'FILE.FIRST|Hole|N/A',
        'CHILD.MISSING|Core|MISSING.PARENT',
        // Two write batches, so that each parent is stored in a different one than its child.
        ...array_map(fn (int $number): string => "FILLER.{$number}|Core|", range(1, 20)),
        'CHILD.AFTER|Core|file.first',
        'CHILD.INVALID|Core|not an igsn!',
        'FILE.LAST|Hole|',
    ];
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile("igsn|name|parent_igsn\n".implode("\n", $rows))])->assertAccepted();
    foreach (range(1, 3) as $ignored) {
        nextIgsnCsvImportJob()->fire();
    }

    $this->getJson($receipt->json('status_url'))->assertOk()
        ->assertJsonPath('status', 'completed')
        ->assertJsonPath('created', count($rows))
        ->assertJsonPath('errors', [])
        ->assertJsonPath('warnings', [
            ['row' => 5, 'field' => 'parent_igsn', 'message' => "Parent IGSN 'MISSING.PARENT' is neither in ERNIE nor in this file. Check it, or import the parent later."],
            ['row' => 27, 'field' => 'parent_igsn', 'message' => "Parent IGSN 'not an igsn!' is neither in ERNIE nor in this file. Check it, or import the parent later."],
        ]);
    expect(Resource::where('doi', 'CHILD.MISSING')->sole()->relatedIdentifiers()->sole()->identifier)->toBe('MISSING.PARENT');
});

it('shows the location columns of a CSV file on the landing page', function (): void {
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|locality|country|province|county|city
IMPORT.CORE|Core|Megolo|Italy|Piemonte|Ossola|Verbania
IMPORT.COUNTY|County only||||Ossola|
IMPORT.SITE|Site only|Megolo||||
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 3);

    $location = fn (string $igsn): array => app(LandingPageResourceTransformer::class)
        ->transform(Resource::where('doi', $igsn)->sole())['geo_locations'][0];

    expect($location('IMPORT.CORE'))->toMatchArray([
        'place' => 'Megolo, Verbania, Piemonte, Italy',
        'country' => 'Italy', 'province' => 'Piemonte', 'county' => 'Ossola', 'city' => 'Verbania',
    ])->and($location('IMPORT.COUNTY'))->toMatchArray(['place' => null, 'country' => null, 'county' => 'Ossola'])
        ->and($location('IMPORT.SITE'))->toMatchArray([
            'place' => 'Megolo', 'country' => null, 'province' => null, 'county' => null, 'city' => null,
        ]);
});

it('saves contributors with an unknown role as Other and warns about the original role', function (): void {
    $this->seed(ContributorTypeSeeder::class);
    $file = igsnCsvImportFile(<<<'CSV'
igsn|name|contributor|contributorType
IMPORT.CORE|Core|Greenwood, Andrew; Venier, Marco; Zanetti, Alberto|Project Leader; SiteManager;
CSV);
    uploadIgsnCsvAndReadResult($this, ['file' => $file])->assertOk()->assertJsonPath('created', 1)
        ->assertJsonPath('warnings', [[
            'row' => 2,
            'field' => 'contributorType',
            'message' => "Role 'SiteManager' of contributor 'Venier, Marco' is unknown and was saved as 'Other'.",
        ]]);

    $roles = Resource::where('doi', 'IMPORT.CORE')->sole()->contributors()->orderBy('position')->get()
        ->map(fn ($contributor): array => $contributor->contributorTypes->pluck('slug')->all());
    expect($roles->all())->toBe([['ProjectLeader'], ['Other'], ['Other']]);
});

it('returns the same run for an idempotent retry and rejects conflicting contents', function (): void {
    $requestId = (string) Str::uuid();
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile(), 'request_id' => $requestId])->assertAccepted();
    $run = IgsnCsvImport::findOrFail($receipt->json('id'));
    expect($run->datacite_mapping_version)->toBe(IgsnCsvDataCiteMapping::VERSION);
    $run->update(['datacite_mapping_version' => null]);
    $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile(), 'request_id' => $requestId])->assertAccepted()
        ->assertJsonPath('id', $receipt->json('id'));
    $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile("igsn|name\nIMPORT.OTHER|Other"), 'request_id' => $requestId])
        ->assertConflict()->assertJsonPath('error.code', 'request_conflict');
    $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile(), 'request_id' => 'invalid'])
        ->assertUnprocessable()->assertJsonPath('error.field', 'request_id');

    expect(IgsnCsvImport::count())->toBe(1)
        ->and($run->fresh()->datacite_mapping_version)->toBeNull()
        ->and(DB::table('jobs')->where('queue', ProcessIgsnCsvImport::QUEUE)->count())->toBe(1);
});

it('keeps test import jobs and their successors off the development queue', function (): void {
    $queueName = 'igsn-imports-playwright';
    config(['queue.igsn_import_queue' => $queueName]);
    $queue = Queue::connection('database');
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile()])->assertAccepted();

    expect($queue->pop(ProcessIgsnCsvImport::QUEUE))->toBeNull();
    $queue->pop($queueName)->fire();
    expect($queue->pop(ProcessIgsnCsvImport::QUEUE))->toBeNull();
    $queue->pop($queueName)->fire();

    $this->getJson($receipt->json('status_url'))->assertOk()->assertJsonPath('created', 1)->assertJsonPath('status', 'completed');
});

it('rolls back admission and removes the private file when queuing fails', function (): void {
    Bus::partialMock()->shouldReceive('dispatch')->andThrow(new RuntimeException('Queue storage unavailable'));

    $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile()])->assertServiceUnavailable()
        ->assertJsonPath('error.code', 'storage_error');
    expect(IgsnCsvImport::count())->toBe(0)
        ->and(Storage::disk('local')->files(IgsnCsvImport::STORAGE_DIRECTORY))->toBe([]);
});

it('validates all sections of the file before creating resources', function (): void {
    $lines = array_map(fn (int $number): string => "IMPORT.{$number}|Section {$number}", range(1, 200));
    $file = igsnCsvImportFile("\xEF\xBB\xBFigsn|name\r\n".implode("\r", $lines)."\r\r\nIMPORT.INVALID|");
    $response = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    $url = $response->json('status_url');
    nextIgsnCsvImportJob()->fire();
    $this->getJson($url)->assertOk()->assertJsonPath('status', 'validating')->assertJsonPath('processed', 0);

    nextIgsnCsvImportJob()->fire();
    $this->getJson($url)->assertOk()->assertJsonPath('status', 'failed')->assertJsonPath('created', 0)
        ->assertJsonPath('errors.0.row', 203)->assertJsonPath('errors.0.code', 'csv_parse_error');
    expect(Resource::where('doi', 'like', 'IMPORT.%')->count())->toBe(0);
});

it('uses one WFO release across validation batches and retries', function (string $resume): void {
    $first = WfoPlantListFixture::archive();
    $second = WfoPlantListFixture::archive([
        'taxon.tsv' => "ID\tnameID\nwfo-9000000201\twfo-9000000001",
        'synonym.tsv' => "nameID\ttaxonID\nwfo-9000000002\twfo-9000000201",
    ]);
    Http::preventStrayRequests()->fake([
        WfoPlantListFixture::LATEST_URL => Http::sequence()
            ->push(WfoPlantListFixture::record($first))
            ->push(WfoPlantListFixture::record($second, '2026-12', 1629002)),
        WfoPlantListFixture::archiveUrl() => Http::response($first),
        WfoPlantListFixture::archiveUrl('2026-12', 1629002) => Http::response($second),
    ]);
    $this->artisan('igsn:sync-plant-list')->expectsOutput('Activated WFO Plant List 2026-06.')->assertSuccessful();

    $rows = array_map(fn (int $number): string => "IMPORT.{$number}|Section {$number}|Biology|leaf", range(1, 201));
    $rows[0] = 'IMPORT.1|First plant|Rock; Biology|Picea fixtureana';
    $rows[200] = 'IMPORT.201|Last plant|Rock; Biology|Picea fixtureana';
    $file = igsnCsvImportFile("igsn|name|material|classification\n".implode("\n", $rows));
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    $run = IgsnCsvImport::findOrFail($receipt->json('id'));
    $firstJob = nextIgsnCsvImportJob();

    if ($resume === 'retry') {
        $dispatcher = Bus::getFacadeRoot();
        Bus::partialMock()->shouldReceive('dispatch')->andThrow(new RuntimeException('Successor could not be queued'));
        expect(fn () => app(IgsnCsvImportService::class)->process($run->id, 0))
            ->toThrow(RuntimeException::class, 'Successor could not be queued');
        expect($run->rows()->count())->toBe(0);
        Bus::swap($dispatcher);
        $firstJob->release();
    } else {
        $firstJob->fire();
        expect($run->rows()->count())->toBe(200);
    }
    expect($run->refresh()->wfo_release_snapshot['release']['version'])->toBe('2026-06');

    if ($resume === 'legacy') {
        $run->update(['wfo_release_snapshot' => null]);
    }
    $this->artisan('igsn:sync-plant-list')->expectsOutput('Activated WFO Plant List 2026-12.')->assertSuccessful();

    if ($resume !== 'next batch') {
        nextIgsnCsvImportJob()->fire();
    }
    nextIgsnCsvImportJob()->fire();
    expect($run->refresh()->status->value)->toBe('importing')->and($run->total)->toBe(201);

    $classifications = $run->rows()->whereIn('row_number', [2, 202])->orderBy('row_number')->get()
        ->map(fn (IgsnCsvImportRow $row) => data_get($row->payload, '_normalized_classifications.0'));
    $expectedTaxon = $resume === 'legacy' ? 'wfo-9000000201' : 'wfo-9000000101';
    expect($classifications->pluck('taxon_reference.taxon_id')->all())->toBe([$expectedTaxon, $expectedTaxon])
        ->and($classifications->pluck('classification_type')->all())->toBe(['biology', 'biology']);
})->with([
    'release change between batches' => ['next batch'],
    'release change before retrying the first batch' => ['retry'],
    'resuming a checkpoint created before snapshot support' => ['legacy'],
]);

it('can pin the first WFO release when retrying after the catalog was unavailable', function (): void {
    $file = igsnCsvImportFile("igsn|name|material|classification\nIMPORT.TEST|Plant sample|Biology|Picea fixtureana\n");
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted();
    $run = IgsnCsvImport::findOrFail($receipt->json('id'));
    $job = nextIgsnCsvImportJob();

    expect(fn () => $job->fire())->toThrow(WfoPlantListUnavailable::class);
    expect($run->refresh()->wfo_release_snapshot)->toBe(['release' => null]);

    $archive = WfoPlantListFixture::archive();
    Http::preventStrayRequests()->fake([
        WfoPlantListFixture::LATEST_URL => Http::response(WfoPlantListFixture::record($archive)),
        WfoPlantListFixture::archiveUrl() => Http::response($archive),
    ]);
    $this->artisan('igsn:sync-plant-list')->assertSuccessful();

    $job->release();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();
    expect($run->refresh()->wfo_release_snapshot['release']['version'])->toBe('2026-06');
    $this->getJson($receipt->json('status_url'))->assertOk()->assertJsonPath('created', 1)->assertJsonPath('status', 'completed');
});

it('resumes interrupted jobs from their committed batch and ignores an old delivery', function (): void {
    // Keep diagnostics for the processed prefix so resuming needs a bounded range query.
    $rows = array_map(fn (int $number): string => "IMPORT.{$number}|Core {$number}|10.9999/work", range(1, 25));
    $rows[20] .= '|Rock; Mineral|Sedimentary;Quartz|Petrography';
    $contents = "igsn|name|relatedIdentifier|material|classification|sample_purpose\n".implode("\n", $rows);
    $subjects = [
        ['subject' => 'Rock', 'lang' => 'en'],
        ['subject' => 'Mineral', 'lang' => 'en'],
        ['subject' => 'Sedimentary', 'lang' => 'en'],
        ['subject' => 'Quartz', 'lang' => 'en'],
    ];
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile($contents)])->assertAccepted();
    $url = $receipt->json('status_url');
    $id = $receipt->json('id');
    nextIgsnCsvImportJob()->fire(); // validation
    nextIgsnCsvImportJob()->fire(); // first 20 samples
    $this->getJson($url)->assertOk()->assertJsonPath('created', 20)->assertJsonPath('status', 'importing');
    $run = IgsnCsvImport::findOrFail($id);
    expect($run->last_written_row)->toBe(21)->and($run->rows()->whereNull('payload')->count())->toBe(20);
    expect($run->rows()->where('row_number', 22)->sole()->payload['_datacite_csv_metadata'])->toEqual(['subjects' => $subjects]);

    $oldDelivery = new ProcessIgsnCsvImport($id, 1);
    $oldDelivery->handle(app(IgsnCsvImportService::class));
    $oldDelivery->failed(new RuntimeException('Old worker exited'));
    expect(Resource::where('doi', 'like', 'IMPORT.%')->count())->toBe(20);

    $interrupted = nextIgsnCsvImportJob();
    Queue::connection('database')->pushOn('default', new ProcessIgsnCsvImport($id, 0));
    $other = Queue::connection('database')->pop('default');
    app(IgsnCsvImportService::class)->releaseInterruptedJobs();
    expect(DB::table('jobs')->where('id', $interrupted->getJobId())->value('reserved_at'))->not->toBeNull();
    $this->travel(4)->minutes();
    app(IgsnCsvImportService::class)->releaseInterruptedJobs();
    $current = nextIgsnCsvImportJob();
    expect($current->getJobId())->toBe($interrupted->getJobId())
        ->and($current->attempts())->toBe(2)
        ->and(DB::table('jobs')->where('id', $other->getJobId())->value('reserved_at'))->not->toBeNull();
    DB::enableQueryLog();
    try {
        $current->fire();
        $rowQuery = collect(DB::getQueryLog())->first(fn (array $entry) => str_starts_with($entry['query'], 'select')
            && str_contains($entry['query'], 'igsn_csv_import_rows') && str_contains($entry['query'], ' order by '));
    } finally {
        DB::disableQueryLog();
        DB::flushQueryLog();
    }
    expect($rowQuery['query'])->toMatch('/row_number["`]? > \\?/')->and($rowQuery['bindings'])->toContain(21);

    $this->getJson($url)->assertOk()->assertJsonPath('status', 'completed')->assertJsonPath('created', 25)->assertJsonCount(25, 'warnings');
    $sample = Resource::where('doi', 'IMPORT.21')->sole();
    $classifications = $sample->igsnClassifications()->get();
    expect($sample->igsnMetadata->datacite_csv_metadata)->toEqual(['subjects' => $subjects])
        ->and($sample->igsnMetadata->material)->toBeNull()
        ->and($classifications->pluck('value')->all())->toBe(['Sedimentary', 'Quartz'])
        ->and($classifications->map(fn ($entry) => $entry->classification_type?->value)->all())->toBe(['rock', 'mineral']);
    $sample->subjects()->create(['value' => 'Rock', 'language' => 'en']);
    $attributes = app(DataCiteJsonExporter::class)->export($sample)['data']['attributes'];
    expect($attributes['subjects'])->toBe($subjects)->and($attributes['descriptions'])->toBe([
        ['description' => 'Sample Purpose: Petrography', 'descriptionType' => 'Other', 'lang' => 'en'],
    ]);
    expect($run->refresh()->last_written_row)->toBe(26);
    expect(Resource::where('doi', 'like', 'IMPORT.%')->count())->toBe(25);
});

it('lets only the owner pause and resumes once at the committed checkpoint', function (int $jobs): void {
    $rows = array_map(fn (int $i): string => "PAUSE.{$i}|Core {$i}", range(1, 21));
    $file = igsnCsvImportFile("igsn|name\n".implode("\n", $rows));
    $url = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->json('status_url');
    for ($i = 0; $i < $jobs; $i++) {
        nextIgsnCsvImportJob()->fire();
    }

    $pending = nextIgsnCsvImportJob();
    $this->actingAs(User::factory()->create())->patchJson($url, ['paused' => true])->assertNotFound();
    $this->actingAs($this->owner)->patchJson($url, ['paused' => 'invalid'])->assertUnprocessable();
    $this->patchJson($url, ['paused' => true])->assertNoContent();
    $this->patchJson($url, ['paused' => true])->assertNoContent();
    $pending->fire();
    $this->getJson($url)->assertJsonPath('status', 'paused')->assertJsonPath('created', $jobs === 2 ? 20 : 0);
    expect(Queue::connection('database')->pop(ProcessIgsnCsvImport::QUEUE))->toBeNull();
    $this->patchJson($url, ['paused' => false])->assertNoContent();
    $this->patchJson($url, ['paused' => false])->assertNoContent();
    expect(DB::table('jobs')->where('queue', ProcessIgsnCsvImport::QUEUE)->count())->toBe(1);
    for ($i = $jobs; $i < 3; $i++) {
        nextIgsnCsvImportJob()->fire();
    }
    $this->patchJson($url, ['paused' => true])->assertNoContent();
    $this->getJson($url)->assertJsonPath('status', 'completed')->assertJsonPath('created', 21)->assertJsonPath('failed', 0);
})->with([0, 1, 2]);

it('expires a paused import at seven days without losing committed samples or accepting stale work', function (): void {
    $this->freezeSecond();
    $contents = "igsn|name\n".implode("\n", array_map(fn (int $number): string => "EXPIRY.{$number}|Core {$number}", range(1, 21)));
    $url = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile($contents)])->assertAccepted()->json('status_url');
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();
    $pending = nextIgsnCsvImportJob();
    $this->patchJson($url, ['paused' => true])->assertNoContent();
    $run = IgsnCsvImport::sole();
    $deadline = now()->addDays(7);
    $imports = app(IgsnCsvImportService::class);

    $this->travelTo($deadline->copy()->subSecond());
    $this->patchJson($url, ['paused' => true])->assertNoContent();
    $imports->pruneFiles();
    $this->getJson($url)->assertJsonPath('status', 'paused')->assertJsonPath('pause_expires_at', $deadline->toISOString());
    Storage::disk('local')->assertExists($run->filePath());
    expect($run->rows()->whereNotNull('payload')->count())->toBe(1);

    $this->travelTo($deadline);
    $this->getJson($url)->assertJsonPath('status', 'failed')->assertJsonPath('error.code', 'csv_import_expired')
        ->assertJsonPath('success', false)->assertJsonPath('pause_expires_at', null);
    expect($run->refresh()->status)->toBe(IgsnCsvImportStatus::PAUSED);
    $imports->pruneFiles();
    $imports->pruneFiles();
    $pending->fire();
    $this->patchJson($url, ['paused' => false])->assertNoContent();
    $this->getJson($url)->assertJsonPath('status', 'failed')->assertJsonPath('error.code', 'csv_import_expired')
        ->assertJsonPath('created', 20)->assertJsonPath('processed', 20)->assertJsonPath('total', 21);
    expect($run->refresh()->status)->toBe(IgsnCsvImportStatus::FAILED)
        ->and($run->rows()->whereNotNull('payload')->exists())->toBeFalse()
        ->and(Resource::where('doi', 'like', 'EXPIRY.%')->count())->toBe(20)
        ->and(Queue::connection('database')->pop(ProcessIgsnCsvImport::QUEUE))->toBeNull();
    Storage::disk('local')->assertMissing($run->filePath());
});

it('clears expired staged rows even if the private CSV disappeared', function (bool $resume): void {
    $url = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile()])->assertAccepted()->json('status_url');
    nextIgsnCsvImportJob()->fire();
    $this->patchJson($url, ['paused' => true])->assertNoContent();
    $run = IgsnCsvImport::sole();
    expect($run->rows()->count())->toBe(1);
    Storage::disk('local')->delete($run->filePath());
    $this->travel(8)->days();

    if ($resume) {
        $this->patchJson($url, ['paused' => false])->assertNoContent();
    } else {
        app(IgsnCsvImportService::class)->pruneFiles();
    }

    expect($run->refresh()->status)->toBe(IgsnCsvImportStatus::FAILED)
        ->and($run->error['code'])->toBe('csv_import_expired')
        ->and($run->rows()->exists())->toBeFalse();
    expect(Resource::where('doi', 'IMPORT.TEST')->exists())->toBeFalse();
})->with(['daily cleanup' => false, 'late resume' => true]);

it('counts retention from the latest pause even for an older file', function (): void {
    $this->freezeSecond();
    $url = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile()])->assertAccepted()->json('status_url');
    $this->patchJson($url, ['paused' => true])->assertNoContent();
    $this->travel(6)->days();
    $this->patchJson($url, ['paused' => false])->assertNoContent();
    $this->getJson($url)->assertJsonPath('status', 'validating')->assertJsonPath('pause_expires_at', null);
    $this->patchJson($url, ['paused' => true])->assertNoContent();
    $deadline = now()->addDays(7);

    $this->travel(2)->days();
    app(IgsnCsvImportService::class)->pruneFiles();
    $this->getJson($url)->assertJsonPath('status', 'paused')->assertJsonPath('pause_expires_at', $deadline->toISOString());
    Storage::disk('local')->assertExists(IgsnCsvImport::sole()->filePath());
});

it('paces only the successor of a slow write and reports batch cost without logging row data', function (): void {
    $this->freezeSecond();
    config(['queue.igsn_import_sql_budget_ms' => 1000]);
    $rows = array_map(fn (int $i): string => "SLOW.{$i}|Core {$i}", range(1, 21));
    $file = igsnCsvImportFile("igsn|name\n".implode("\n", $rows));
    $url = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->json('status_url');
    $metrics = [];
    Event::listen(MessageLogged::class, function (MessageLogged $event) use (&$metrics): void {
        if ($event->message === 'IGSN CSV batch processed') {
            $metrics[] = $event->context;
        }
    });
    nextIgsnCsvImportJob()->fire();
    Resource::created(fn () => DB::connection()->logQuery('simulated slow statement', [], 300));
    nextIgsnCsvImportJob()->fire();
    expect(Queue::connection('database')->pop(ProcessIgsnCsvImport::QUEUE))->toBeNull()
        ->and($metrics)->toHaveCount(2)
        ->and($metrics[0]['phase'])->toBe('validating')
        ->and($metrics[1]['phase'])->toBe('importing')
        ->and($metrics[1]['query_count'])->toBeGreaterThan(20)
        ->and($metrics[1]['sql_ms'])->toBeGreaterThanOrEqual(6000)
        ->and(json_encode($metrics))->not->toContain('SLOW.');
    $this->travel(5)->seconds();
    nextIgsnCsvImportJob()->fire();
    $this->getJson($url)->assertJsonPath('created', 21)->assertJsonPath('status', 'completed');
});

it('keeps already committed rows in the result after retries are exhausted', function (): void {
    $contents = "igsn|name\n".implode("\n", array_map(fn (int $number): string => "IMPORT.{$number}|Core {$number}", range(1, 21)));
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile($contents)])->assertAccepted();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fail(new RuntimeException('Retries exhausted'));

    $this->getJson($receipt->json('status_url'))->assertOk()->assertJsonPath('status', 'failed')
        ->assertJsonPath('created', 20)->assertJsonPath('processed', 20)->assertJsonPath('total', 21);
    Storage::disk('local')->assertMissing(IgsnCsvImport::sole()->filePath());
});

it('handles two independently validated runs with the same IGSN', function (): void {
    $first = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile()])->assertAccepted();
    $second = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile()])->assertAccepted();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();

    $this->getJson($first->json('status_url'))->assertOk()->assertJsonPath('created', 1);
    $this->getJson($second->json('status_url'))->assertOk()->assertJsonPath('created', 0)->assertJsonPath('failed', 1)
        ->assertJsonPath('errors.0.row', 2)->assertJsonPath('errors.0.message', "IGSN 'IMPORT.TEST' already exists in the database.");
    expect(Resource::where('doi', 'IMPORT.TEST')->count())->toBe(1);
});

it('paginates warnings for missing and unknown relation types while saving valid works', function (): void {
    $file = igsnCsvImportFile(
        "igsn|name|relatedIdentifier|relatedIdentifierType|relationType\n".
        implode("\n", array_map(fn (int $number): string => "IMPORT.{$number}|Core|10.9999/first; 10.9999/second; 10.9999/third|DOI; DOI; DOI|; Unknown; IsCitedBy", range(1, 51))),
    );
    $response = uploadIgsnCsvAndReadResult($this, ['file' => $file]);
    $response->assertJsonPath('created', 51)->assertJsonPath('last_page', 2)
        ->assertJsonPath('warnings.0.row', 2)->assertJsonPath('warnings.0.message', "Related identifier '10.9999/first' was omitted (missing relation type).")
        ->assertJsonPath('warnings.1.message', "Related identifier '10.9999/second' was omitted (unknown relation type 'Unknown').");
    $run = IgsnCsvImport::sole();
    $this->getJson(route('dashboard.igsn-csv-imports.show', $run).'?page=2')->assertOk()
        ->assertJsonPath('page', 2)->assertJsonCount(2, 'warnings')->assertJsonPath('warnings.0.row', 52);
    expect(Resource::where('doi', 'IMPORT.51')->sole()->relatedIdentifiers()->sole()->identifier)->toBe('10.9999/third');
});

it('rolls back samples and their progress when scheduling the next write batch fails', function (): void {
    $contents = "igsn|name\n".implode("\n", array_map(fn (int $number): string => "IMPORT.{$number}|Core {$number}", range(1, 21)));
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile($contents)])->assertAccepted();
    nextIgsnCsvImportJob()->fire();

    $dispatcher = Bus::getFacadeRoot();
    Bus::partialMock()->shouldReceive('dispatch')->andThrow(new RuntimeException('Successor could not be queued'));
    $batch = nextIgsnCsvImportJob();
    expect(fn () => app(IgsnCsvImportService::class)->process($receipt->json('id'), 1))
        ->toThrow(RuntimeException::class, 'Successor could not be queued');
    $this->getJson($receipt->json('status_url'))->assertOk()->assertJsonPath('created', 0)->assertJsonPath('processed', 0);
    expect(Resource::where('doi', 'like', 'IMPORT.%')->count())->toBe(0)
        ->and(IgsnCsvImport::findOrFail($receipt->json('id'))->last_written_row)->toBe(0);
    Bus::swap($dispatcher);

    $batch->release();
    nextIgsnCsvImportJob()->fire();
    nextIgsnCsvImportJob()->fire();
    $this->getJson($receipt->json('status_url'))->assertOk()->assertJsonPath('created', 21)->assertJsonPath('status', 'completed');
});

it('reports when the queued file is missing', function (): void {
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile()])->assertAccepted();
    Storage::disk('local')->delete(IgsnCsvImport::sole()->filePath());

    nextIgsnCsvImportJob()->fire();

    $this->getJson($receipt->json('status_url'))->assertOk()->assertJsonPath('status', 'failed')
        ->assertJsonPath('created', 0)->assertJsonPath('error.code', 'file_unreadable');
});

it('cleans up abandoned private files and keeps the file of an active run', function (): void {
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile()])->assertAccepted();
    $activeFile = IgsnCsvImport::findOrFail($receipt->json('id'))->filePath();
    $orphan = IgsnCsvImport::STORAGE_DIRECTORY.'/'.Str::uuid7().'.csv';
    Storage::disk('local')->put($orphan, 'orphaned upload');

    $this->travel(2)->days();
    app(IgsnCsvImportService::class)->pruneFiles();

    Storage::disk('local')->assertMissing($orphan)->assertExists($activeFile);
});

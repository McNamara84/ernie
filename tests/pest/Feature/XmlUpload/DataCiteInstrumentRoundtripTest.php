<?php

declare(strict_types=1);

use App\Http\Controllers\EditorController;
use App\Models\IdentifierType;
use App\Models\PidSetting;
use App\Models\RelationType;
use App\Models\Resource;
use App\Models\TitleType;
use App\Models\User;
use App\Services\DataCiteJsonExporter;
use App\Services\DataCiteXmlExporter;
use App\Services\Editor\EditorDataTransformer;
use App\Services\Pid4instVocabularyService;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;

describe('Registered DOI instruments', function (): void {
    beforeEach(function (): void {
        $this->actingAs(User::factory()->curator()->create());
        Storage::fake('local');
        Cache::flush();
        Http::preventStrayRequests();
        $this->seed(TitleTypeSeeder::class);
        PidSetting::updateOrCreate(['type' => 'pid4inst'], ['display_name' => 'PIDINST', 'is_active' => true]);
        app(Pid4instVocabularyService::class)->replace(json_encode(['total' => 1, 'data' => [[
            'id' => 'datacite:10.1234/sensor', 'pid' => '10.1234/sensor', 'pidType' => 'DOI', 'name' => 'DataCite sensor',
        ]]]));
    });

    it('saves selected DOI instruments and preserves their type through export and upload', function (string $format, bool $registry): void {
        $id = $this->postJson('/editor/resources/draft', [
            'titles' => [['title' => 'DOI sensor roundtrip', 'titleType' => 'MainTitle']],
            'year' => 2026,
            'instruments' => [['pid' => '10.1234/sensor', 'pidType' => 'DOI', 'name' => 'Curated sensor']],
        ])->assertCreated()->json('resource.id');
        $resource = Resource::findOrFail($id);
        expect($resource->instruments[0]->instrument_pid_type)->toBe('DOI')
            ->and($resource->instruments[0]->instrument_name)->toBe('Curated sensor');
        $export = $format === 'xml' ? app(DataCiteXmlExporter::class)->export($resource) : json_encode(app(DataCiteJsonExporter::class)->export($resource));
        if (! $registry) {
            Storage::delete(Pid4instVocabularyService::FILE);
            Cache::flush();
        }
        $metadata = $this->postJson('/editor/upload-'.$format.'/preview', [
            'file' => UploadedFile::fake()->createWithContent('roundtrip.'.$format, $export),
        ])->assertOk()->json('metadata');
        expect($metadata['instruments'])->toHaveCount(1)
            ->and($metadata['instruments'][0])->toMatchArray(['pid' => '10.1234/sensor', 'pidType' => 'DOI', 'name' => $registry ? 'DataCite sensor' : '10.1234/sensor'])
            ->and($metadata['relatedWorks'])->toBe([]);
        Http::assertNothingSent();
    })->with(['xml', 'json'])->with([true, false]);

    it('keeps explicitly typed DOI references in related work despite a local instrument match', function (string $format, string $resourceType, bool $alias): void {
        if ($alias) {
            app(Pid4instVocabularyService::class)->replace(json_encode(['data' => [[
                'id' => 'b2inst-sensor', 'pid' => '21.1234/sensor', 'pidType' => 'Handle', 'name' => 'B2INST sensor',
                'lookupIdentifiers' => [['value' => '10.1234/sensor', 'type' => 'DOI', 'source' => 'metadata']],
            ]]]));
        }
        $source = Resource::factory()->create(['doi' => null]);
        $source->titles()->create(['value' => 'Explicit resource type regression', 'title_type_id' => TitleType::where('slug', 'MainTitle')->value('id')]);
        $source->relatedIdentifiers()->create([
            'identifier' => '10.1234/sensor',
            'identifier_type_id' => IdentifierType::firstOrCreate(['slug' => 'DOI'], ['name' => 'DOI'])->id,
            'relation_type_id' => RelationType::firstOrCreate(['slug' => 'IsCollectedBy'], ['name' => 'Is Collected By'])->id,
            'resource_type_general' => $resourceType, 'position' => 0,
        ]);
        $export = $format === 'xml' ? app(DataCiteXmlExporter::class)->export($source) : json_encode(app(DataCiteJsonExporter::class)->export($source));
        Http::fake(['*' => Http::response([], 404)]);

        $metadata = $this->postJson('/editor/upload-'.$format.'/preview', [
            'file' => UploadedFile::fake()->createWithContent('explicit-type.'.$format, $export),
        ])->assertOk()->json('metadata');
        expect($metadata['instruments'])->toBe([])
            ->and($metadata['relatedWorks'])->toHaveCount(1)
            ->and($metadata['relatedWorks'][0])->toMatchArray([
                'identifier' => '10.1234/sensor', 'identifier_type' => 'DOI', 'relation_type' => 'IsCollectedBy',
            ]);

        $id = $this->postJson('/dashboard/upload-'.$format, [
            'file' => UploadedFile::fake()->createWithContent('explicit-type.'.$format, $export),
        ])->assertOk()->json('resourceId');
        $imported = Resource::findOrFail($id);
        expect($imported->instruments)->toHaveCount(0)->and($imported->relatedIdentifiers)->toHaveCount(1);
        $reexported = app(DataCiteJsonExporter::class)->export($imported)['data']['attributes']['relatedIdentifiers'];
        expect($reexported)->toHaveCount(1)
            ->and($reexported[0]['relatedIdentifier'])->toBe('10.1234/sensor')
            ->and($reexported[0]['relationType'])->toBe('IsCollectedBy')
            ->and($reexported[0]['resourceTypeGeneral'] ?? null)->not->toBe('Instrument');
        expect(app(DataCiteXmlExporter::class)->export($imported))->not->toContain('resourceTypeGeneral="Instrument"');
    })->with(['xml', 'json'])->with(['Dataset', 'Software'])->with([false, true]);

    it('recognizes unmarked legacy DOI references only when found locally', function (string $format, bool $known): void {
        $doi = $known ? '10.1234/sensor' : '10.1234/unrelated';
        $resource = Resource::factory()->create();
        $resource->titles()->create(['value' => 'Legacy instrument test', 'title_type_id' => TitleType::where('slug', 'MainTitle')->value('id')]);
        $resource->instruments()->create(['instrument_pid' => $doi, 'instrument_pid_type' => 'DOI', 'instrument_name' => 'Sensor']);
        if ($format === 'xml') {
            $export = str_replace(' resourceTypeGeneral="Instrument"', '', app(DataCiteXmlExporter::class)->export($resource));
        } else {
            $payload = app(DataCiteJsonExporter::class)->export($resource);
            unset($payload['data']['attributes']['relatedIdentifiers'][0]['resourceTypeGeneral']);
            $export = json_encode($payload);
        }
        // Existing citation resolution is permitted for ordinary related works only.
        Http::fake(['*' => Http::response([], 404)]);
        $metadata = $this->postJson('/editor/upload-'.$format.'/preview', [
            'file' => UploadedFile::fake()->createWithContent('legacy.'.$format, $export),
        ])->assertOk()->json('metadata');
        expect($metadata['instruments'])->toHaveCount($known ? 1 : 0)
            ->and($metadata['relatedWorks'])->toHaveCount($known ? 0 : 1);
        if ($known) {
            Http::assertNothingSent();
        }
    })->with(['xml', 'json'])->with([true, false]);
});

function pid4instUploadFile(string $format): UploadedFile
{
    $xml = file_get_contents(base_path('tests/pest/dataset-examples/issue-1498-used-instruments.xml'));
    if ($format === 'xml') {
        return UploadedFile::fake()->createWithContent('issue1498.xml', $xml);
    }
    $records = json_decode(file_get_contents(base_path('tests/pest/Fixtures/pid4inst/issue-1498.json')), true)['data'];

    return UploadedFile::fake()->createWithContent('issue1498.json', dataCiteJson(minimalAttributes([
        'relatedIdentifiers' => array_map(fn ($record) => [
            'relatedIdentifier' => $record['pid'], 'relatedIdentifierType' => 'Handle', 'relationType' => 'IsCollectedBy',
        ], $records),
    ])));
}

describe('PID4INST name resolution', function (): void {
    beforeEach(function () {
        $this->actingAs(User::factory()->create(['role' => 'curator']));
        Storage::fake('local');
        Cache::flush();
        Http::preventStrayRequests();
        PidSetting::updateOrCreate(['type' => 'pid4inst'], ['display_name' => 'PID4INST', 'is_active' => true]);
        $this->snapshot = file_get_contents(base_path('tests/pest/Fixtures/pid4inst/issue-1498.json'));
        Storage::put(Pid4instVocabularyService::FILE, $this->snapshot);
        $this->instruments = json_decode($this->snapshot, true)['data'];
    });

    it('resolves names in preview and preserves conflicts and identifiers through save, reload and export', function (string $format) {
        $metadata = $this->postJson('/editor/upload-'.$format.'/preview', ['file' => pid4instUploadFile($format)])->assertOk()->json('metadata');
        expect(Resource::count())->toBe(0)
            ->and(array_column($metadata['instruments'], 'name'))->toBe(array_column($this->instruments, 'name'))
            ->and(array_column($metadata['instruments'], 'pid'))->toBe(array_column($this->instruments, 'pid'))
            ->and(array_column(array_column($metadata['instruments'], 'resolution'), 'status'))->toBe(['matched', 'identifier_conflict', 'matched'])
            ->and($metadata['relatedWorks'])->toBe([]);
        Http::assertNothingSent();

        $id = $this->postJson('/dashboard/upload-'.$format, ['file' => pid4instUploadFile($format)])->assertOk()->json('resourceId');
        $resource = Resource::findOrFail($id);
        expect($resource->instruments->pluck('instrument_name')->all())->toBe(array_column($this->instruments, 'name'));
        $editor = app(EditorDataTransformer::class)->transformInstruments($resource);
        $this->postJson('/editor/resources/draft', [
            'resourceId' => $id, 'titles' => [['title' => 'Instrument import regression', 'titleType' => 'MainTitle']], 'instruments' => $editor,
        ])->assertOk();
        $resource = $resource->fresh();
        $reloaded = app(EditorDataTransformer::class)->transformInstruments($resource);
        expect($reloaded)->toBe($editor)->and($resource->relatedIdentifiers)->toHaveCount(0);
        $json = app(DataCiteJsonExporter::class)->export($resource)['data']['attributes'];
        expect(array_column($json['relatedIdentifiers'], 'relatedIdentifier'))->toBe(array_column($this->instruments, 'pid'));
        $xml = app(DataCiteXmlExporter::class)->export($resource);
        foreach ($this->instruments as $instrument) {
            expect($xml)->toContain($instrument['pid']);
        }
        expect($xml)->not->toContain('resolution', 'lookupIdentifiers');
    })->with(['xml', 'json']);

    it('resolves names in legacy XML and JSON upload sessions', function (string $format) {
        $sessionKey = $format.'_upload_issue1498';
        session()->put($sessionKey, ['instruments' => array_map(fn ($record) => [
            'pid' => $record['pid'], 'pidType' => $record['pidType'], 'name' => $record['pid'],
        ], $this->instruments)]);
        $this->get('/editor?'.$format.'Session='.$sessionKey)->assertOk()->assertInertia(fn ($page) => $page
            ->component('editor')
            ->where('instruments.0.name', 'Green Roof Measurements MDR')
            ->where('instruments.1.pid', '21.11157/epmy8-2k126')
            ->where('instruments.1.resolution.status', 'identifier_conflict')
        );
        expect(Resource::count())->toBe(0);
        Http::assertNothingSent();
    })->with(['xml', 'json']);

    it('enriches existing placeholders without writing until the curator saves', function () {
        Storage::delete(Pid4instVocabularyService::FILE);
        $id = $this->postJson('/dashboard/upload-xml', ['file' => pid4instUploadFile('xml')])->assertOk()->json('resourceId');
        $resource = Resource::findOrFail($id);
        $before = $resource->instruments->toArray();
        $updated = $resource->updated_at;
        app(Pid4instVocabularyService::class)->replace($this->snapshot);
        Log::spy();
        $token = $this->get('/editor?resourceId='.$id)->assertOk()->inertiaProps('editorLoad.token');
        $instruments = $this->withHeader(EditorController::RESOURCE_LOAD_TOKEN_HEADER, $token)
            ->get('/editor?resourceId='.$id)->assertOk()->inertiaProps('instruments');
        expect(array_column($instruments, 'name'))->toBe(array_column($this->instruments, 'name'))
            ->and($resource->fresh()->instruments->toArray())->toBe($before)
            ->and($resource->fresh()->updated_at->equalTo($updated))->toBeTrue();
        Log::shouldNotHaveReceived('info', [Mockery::any(), Mockery::on(fn (array $context): bool => isset($context['activity']))]);
        $this->postJson('/editor/resources/draft', [
            'resourceId' => $id, 'titles' => [['title' => 'Existing instruments', 'titleType' => 'MainTitle']], 'instruments' => $instruments,
        ])->assertOk();
        expect($resource->fresh()->instruments->pluck('instrument_name')->all())->toBe(array_column($this->instruments, 'name'));
    });

    it('resolves through the authenticated endpoint without accepting client diagnostics', function () {
        $result = $this->postJson('/editor/instruments/resolve', ['instruments' => [
            ['pid' => '21.11157/epmy8-2k126', 'pidType' => 'Handle', 'name' => 'Curated name', 'resolution' => ['status' => 'matched']],
        ]])->assertOk()->json('instruments');
        expect($result[0]['name'])->toBe('Curated name')->and($result[0]['resolution']['status'])->toBe('identifier_conflict')
            ->and(Resource::count())->toBe(0);
        Http::assertNothingSent();
    });

    it('requires authentication for name resolution', function () {
        auth()->logout();
        $this->postJson('/editor/instruments/resolve', ['instruments' => []])->assertUnauthorized();
    });

    it('validates the instrument resolution input', function (array $input) {
        $this->postJson('/editor/instruments/resolve', $input)->assertUnprocessable();
    })->with([
        [[]],
        [['instruments' => 'not an array']],
        [['instruments' => [['pid' => 'x', 'pidType' => 'Invalid', 'name' => 'Name']]]],
        [['instruments' => [['pid' => str_repeat('x', 513), 'pidType' => 'Handle', 'name' => 'Name']]]],
        [['instruments' => [['pid' => 'x', 'pidType' => 'Handle', 'name' => str_repeat('x', 1025)]]]],
    ]);
});

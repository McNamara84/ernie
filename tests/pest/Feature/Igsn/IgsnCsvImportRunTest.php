<?php

declare(strict_types=1);

use App\Jobs\ProcessIgsnCsvImport;
use App\Models\IgsnCsvImport;
use App\Models\Resource;
use App\Models\User;
use App\Services\DataCiteJsonExporter;
use App\Services\Igsn\IgsnCsvImportService;
use Database\Seeders\DateTypeSeeder;
use Database\Seeders\IdentifierTypeSeeder;
use Database\Seeders\RelationTypeSeeder;
use Database\Seeders\ResourceTypeSeeder;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Contracts\Queue\Job;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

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
        ->assertJsonPath('created', 1)->assertJsonPath('processed', 1)->assertJsonPath('errors', [])->assertJsonPath('warnings', []);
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

it('returns the same run for an idempotent retry and rejects conflicting contents', function (): void {
    $requestId = (string) Str::uuid();
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile(), 'request_id' => $requestId])->assertAccepted();
    $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile(), 'request_id' => $requestId])->assertAccepted()
        ->assertJsonPath('id', $receipt->json('id'));
    $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile("igsn|name\nIMPORT.OTHER|Other"), 'request_id' => $requestId])
        ->assertConflict()->assertJsonPath('error.code', 'request_conflict');
    $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile(), 'request_id' => 'invalid'])
        ->assertUnprocessable()->assertJsonPath('error.field', 'request_id');

    expect(IgsnCsvImport::count())->toBe(1)
        ->and(DB::table('jobs')->where('queue', ProcessIgsnCsvImport::QUEUE)->count())->toBe(1);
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

it('resumes interrupted jobs from their committed batch and ignores an old delivery', function (): void {
    $contents = "igsn|name\n".implode("\n", array_map(fn (int $number): string => "IMPORT.{$number}|Core {$number}", range(1, 25)));
    $receipt = $this->postJson('/dashboard/upload-igsn-csv', ['file' => igsnCsvImportFile($contents)])->assertAccepted();
    $url = $receipt->json('status_url');
    $id = $receipt->json('id');
    nextIgsnCsvImportJob()->fire(); // validation
    nextIgsnCsvImportJob()->fire(); // first 20 samples
    $this->getJson($url)->assertOk()->assertJsonPath('created', 20)->assertJsonPath('status', 'importing');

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
    $current->fire();

    $this->getJson($url)->assertOk()->assertJsonPath('status', 'completed')->assertJsonPath('created', 25);
    expect(Resource::where('doi', 'like', 'IMPORT.%')->count())->toBe(25);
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
    expect(Resource::where('doi', 'like', 'IMPORT.%')->count())->toBe(0);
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

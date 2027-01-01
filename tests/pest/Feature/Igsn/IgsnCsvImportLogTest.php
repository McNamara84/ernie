<?php

declare(strict_types=1);

use App\Jobs\ProcessIgsnCsvImport;
use App\Models\User;
use App\Services\LogService;
use Database\Seeders\DateTypeSeeder;
use Database\Seeders\ResourceTypeSeeder;
use Database\Seeders\TitleTypeSeeder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Tests\Support\WithTemporaryLogStorage;

uses(WithTemporaryLogStorage::class);

beforeEach(function (): void {
    Storage::fake('local');
    config([
        'queue.default' => 'sync',
        'queue.igsn_import_sql_budget_ms' => 0,
        'logging.channels.igsn_imports.path' => storage_path('logs/igsn-imports.log'),
    ]);
    $this->seed([ResourceTypeSeeder::class, TitleTypeSeeder::class, DateTypeSeeder::class]);
    $this->actingAs(User::factory()->create(['id' => 7, 'name' => 'Alice']));
    $rows = array_map(fn (int $i): string => "IMPORT.{$i}|Core {$i}", range(1, 21));
    $file = UploadedFile::fake()->createWithContent('samples.csv', "igsn|name\n".implode("\n", $rows));
    $this->importId = $this->postJson('/dashboard/upload-igsn-csv', ['file' => $file])->assertAccepted()->json('id');
    $this->nextJob = fn () => Queue::connection('database')->pop(ProcessIgsnCsvImport::QUEUE);
});

it('shows one summary on the logs page for a completed import and keeps the batches in a file of their own', function (): void {
    while (($job = ($this->nextJob)()) !== null) {
        $job->fire();
    }

    expect(array_column(app(LogService::class)->getLogs()['data'], 'message'))->toBe([
        "User Alice (ID 7) completed IGSN CSV import of \"samples.csv\": 21 created, 0 failed, 0 unprocessed (operation {$this->importId}).",
    ]);
    $technical = File::get(storage_path('logs/igsn-imports-'.now()->toDateString().'.log'));
    expect($technical)->toContain('IGSN CSV upload queued')->toContain('IGSN CSV import finished')
        ->and(substr_count($technical, 'IGSN CSV batch processed'))->toBe(3);
});

it('also shows the reason on the logs page when an import ends early', function (): void {
    ($this->nextJob)()->fire();
    ($this->nextJob)()->fire();
    ($this->nextJob)()->fail(new RuntimeException('Retries exhausted'));

    $messages = array_column(app(LogService::class)->getLogs()['data'], 'message');
    expect($messages)->toHaveCount(2)
        ->and($messages[0])->toContain('IGSN CSV import finished')->toContain('"filename":"samples.csv"')->toContain('"error_code":"unexpected_error"')
        ->and($messages[1])->toContain('20 created, 0 failed, 1 unprocessed');
});

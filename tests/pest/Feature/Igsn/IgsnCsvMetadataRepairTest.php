<?php

declare(strict_types=1);

use App\Models\DateType;
use App\Models\IgsnMetadata;
use App\Models\Person;
use App\Models\Resource;
use App\Models\ResourceType;
use App\Models\User;
use App\Services\Citations\LandingPageCslItemMapperService;
use App\Services\Igsn\IgsnCsvMetadataRepairService;
use App\Services\LandingPageResourceTransformer;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Http;

uses(RefreshDatabase::class);

function historicalCsvSample(string $filename): Resource
{
    $type = ResourceType::firstOrCreate(['slug' => 'physical-object'], ['name' => 'Physical Object']);
    $sample = Resource::factory()->create(['doi' => '10.60510/synthetic-repair', 'publication_year' => 2037, 'resource_type_id' => $type->id]);
    $sample->igsnMetadata()->create(['csv_filename' => $filename, 'csv_row_number' => 2, 'upload_status' => IgsnMetadata::STATUS_REGISTERED]);
    $sample->geoLocations()->create(['place' => 'Sample Bay, Artificial survey marker', 'point_latitude' => 12, 'point_longitude' => 34]);
    $person = Person::factory()->create(['family_name' => 'Example Board', 'given_name' => 'Unit Alpha']);
    $sample->creators()->create([
        'creatorable_type' => Person::class, 'creatorable_id' => $person->id, 'position' => 0,
        'name_snapshot' => 'Example Board, Unit Alpha', 'given_name_snapshot' => 'Unit Alpha', 'family_name_snapshot' => 'Example Board',
    ]);

    return $sample;
}

function syntheticRepairCsv(): string
{
    return <<<'CSV'
igsn|name|collection_end_date|primary_location_type|locality|location_description|latitude|longitude|collector
SYNTHETIC-REPAIR|Comparison sample|2032-04-15|Experimental terrain|Sample Bay|Artificial survey marker|12|34|Example Board, Unit Alpha
CSV;
}

it('previews, applies and repeats a checked correction without contacting DataCite', function (): void {
    $this->seed('DateTypeSeeder');
    Http::fake();
    $csv = tempnam(sys_get_temp_dir(), 'synthetic-igsn');
    $plan = tempnam(sys_get_temp_dir(), 'synthetic-plan');
    file_put_contents($csv, syntheticRepairCsv());

    try {
        $sample = historicalCsvSample(basename($csv));
        expect(Artisan::call('igsn:repair-csv-metadata', ['csv' => $csv]))->toBe(0);
        $preview = Artisan::output();
        $row = json_decode($preview, true, flags: JSON_THROW_ON_ERROR)['rows'][0];
        expect($row['status'])->toBe('ready')
            ->and(data_get($row, 'datacite_diff.dates.after.0.date'))->toBe('2032-04-15')
            ->and(data_get($row, 'datacite_diff.descriptions.after.0.description'))->toBe('location_description: Artificial survey marker')
            ->and($sample->dates()->exists())->toBeFalse()
            ->and($sample->igsnMetadata()->sole()->collector)->toBeNull();

        file_put_contents($plan, $preview);
        expect(Artisan::call('igsn:repair-csv-metadata', ['csv' => $csv, '--apply' => $plan]))->toBe(0)
            ->and(Artisan::output())->toContain('"status": "applied"');
        expect($sample->dates()->sole()->date_value)->toBe('2032-04-15')
            ->and($sample->geoLocations()->sole()->place)->toBe('Sample Bay')
            ->and($sample->geoLocations()->sole()->location_type)->toBe('Experimental terrain')
            ->and($sample->igsnMetadata()->sole()->unresolvedCollectorName())->toBe('Example Board, Unit Alpha')
            ->and($sample->fresh()->publication_year)->toBe(2037);
        expect(Artisan::call('igsn:repair-csv-metadata', ['csv' => $csv, '--apply' => $plan]))->toBe(0)
            ->and(Artisan::output())->toContain('"status": "unchanged"');

        $transformer = app(LandingPageResourceTransformer::class);
        $repaired = $sample->fresh($transformer->requiredRelations());
        $authors = $transformer->transform($repaired)['creators'];
        expect($authors)->toHaveCount(1)
            ->and(data_get($authors, '0.creatorable.type'))->toBe('Literal')
            ->and(data_get($authors, '0.creatorable.name'))->toBe('Example Board, Unit Alpha')
            ->and(app(LandingPageCslItemMapperService::class)->map($repaired)['author'])->toBe([['literal' => 'Example Board, Unit Alpha']]);

        $creator = $sample->creators()->sole();
        $this->actingAs(User::factory()->curator()->create())->patchJson("/igsns/{$sample->id}/collector", [
            'type' => 'Organizational', 'name' => 'Example Board, Unit Alpha',
        ])->assertOk();
        expect($sample->creators()->sole()->id)->toBe($creator->id)
            ->and($creator->fresh()->isInstitution())->toBeTrue();
        Http::assertNothingSent();
    } finally {
        unlink($csv);
        unlink($plan);
    }
});

it('protects changes after preview and rejects duplicated source rows and a different CSV', function (): void {
    $this->seed('DateTypeSeeder');
    $sample = historicalCsvSample('synthetic-original.csv');
    $repair = app(IgsnCsvMetadataRepairService::class);
    $csv = syntheticRepairCsv();
    $preview = $repair->run('synthetic-original.csv', $csv);
    $sample->geoLocations()->sole()->update(['place' => 'Curated field site']);
    $sample->dates()->create(['date_type_id' => DateType::where('slug', 'Collected')->sole()->id, 'date_value' => '2033']);

    $report = $repair->run('synthetic-original.csv', $csv, $preview);
    expect($report['rows'][0]['conflicts'])->toContain('collection_date', 'location', 'preview_changed')
        ->and($sample->geoLocations()->sole()->place)->toBe('Curated field site')
        ->and($sample->dates()->sole()->date_value)->toBe('2033')
        ->and($sample->igsnMetadata()->sole()->collector)->toBeNull();
    $duplicate = $repair->run('synthetic-original.csv', $csv."\nSYNTHETIC-REPAIR|Duplicate");
    expect($duplicate['rows'][0]['conflicts'])->toBe(['source']);
    expect(fn () => $repair->run('synthetic-original.csv', $csv."\n", $preview))
        ->toThrow(InvalidArgumentException::class, 'Use a preview generated for this exact CSV.');
});

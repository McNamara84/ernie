<?php

declare(strict_types=1);

use App\Console\Commands\RepairGemetConceptIds;
use App\Jobs\RefreshElmoCacheJob;
use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\Subject;
use App\Models\ThesaurusSetting;
use App\Services\BotProtection\LandingPageRenderDataCacheService;
use App\Services\Subjects\GemetConceptIdRepairService;
use App\Support\GemetVocabularyParser;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\Storage;

require_once __DIR__.'/../../../Helpers/ElmoCacheRefresh.php';

covers(RepairGemetConceptIds::class, GemetConceptIdRepairService::class);

const GEMET_BASE = 'http://www.eionet.europa.eu/gemet/';

beforeEach(function (): void {
    Storage::fake('local');
});

/** Write a vocabulary file like the one on Stage; the namespace applies to concepts only. */
function gemetRepairVocabulary(string $namespace = 'group'): string
{
    $node = static fn (string $id, string $text, array $children = []): array => [
        'id' => GEMET_BASE.$id,
        'text' => $text,
        'language' => 'en',
        'scheme' => GemetVocabularyParser::SCHEME_TITLE,
        'schemeURI' => GEMET_BASE.'concept/',
        'description' => '',
        'children' => $children,
    ];
    $json = json_encode([
        'lastUpdated' => '2026-05-13T08:00:00+00:00',
        'data' => [$node('supergroup/5499', 'HUMAN ACTIVITIES', [
            $node('group/1922', 'CHEMISTRY', [
                $node($namespace.'/4724', 'lead compound'),
                $node($namespace.'/2663', 'emission'),
            ]),
            $node('group/618', 'AIR', [$node($namespace.'/2663', 'emission')]),
            $node('group/750', 'BIOSPHERE', [$node($namespace.'/3084', 'extinct species  (IUCN)')]),
        ])],
    ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    Storage::put('gemet-thesaurus.json', $json);

    return $json;
}

function gemetRepairSubject(string $id = 'group/4724', string $value = 'lead compound', ?Resource $resource = null): Subject
{
    return Subject::query()->create([
        'resource_id' => ($resource ?? Resource::factory()->create())->id,
        'value' => $value,
        'language' => 'en',
        'subject_scheme' => GemetVocabularyParser::SCHEME_TITLE,
        'scheme_uri' => GEMET_BASE.'concept/',
        'value_uri' => GEMET_BASE.$id,
        'breadcrumb_path' => 'HUMAN ACTIVITIES > CHEMISTRY > '.$value,
    ]);
}

it('changes nothing without apply', function (): void {
    $file = gemetRepairVocabulary();
    $subject = gemetRepairSubject();

    $this->artisan('gemet:repair-concept-ids')
        ->expectsOutputToContain('Dry run only; no data was changed.')
        ->expectsOutputToContain('The vocabulary file contains wrong concept IDs.')
        ->expectsTable(['Scanned', 'Changed', 'Skipped', 'Errors'], [[1, 1, 0, 0]])
        ->assertExitCode(Command::SUCCESS);

    expect(Storage::get('gemet-thesaurus.json'))->toBe($file)
        ->and($subject->fresh()->value_uri)->toBe(GEMET_BASE.'group/4724');
});

it('corrects the vocabulary file and keeps everything except the concept IDs', function (): void {
    gemetRepairVocabulary();

    $this->artisan('gemet:repair-concept-ids', ['--apply' => true])
        ->expectsOutputToContain('The vocabulary file was corrected.')
        ->assertExitCode(Command::SUCCESS);

    $corrected = Storage::get('gemet-thesaurus.json');
    expect($corrected)->toBe(gemetRepairVocabulary('concept'))
        ->and(Storage::files())->toBe(['gemet-thesaurus.json']);
});

it('corrects stored keywords and has nothing left to do in a second run', function (): void {
    gemetRepairVocabulary();
    $resource = Resource::factory()->create();
    $subject = gemetRepairSubject(resource: $resource);
    $other = gemetRepairSubject('group/2663', 'Emission', $resource);
    $before = $subject->fresh()->getAttributes();

    $this->artisan('gemet:repair-concept-ids', ['--apply' => true])
        ->expectsTable(['Scanned', 'Changed', 'Skipped', 'Errors'], [[2, 2, 0, 0]])
        ->assertExitCode(Command::SUCCESS);

    expect($other->fresh()->value_uri)->toBe(GEMET_BASE.'concept/2663')
        ->and($subject->fresh()->value_uri)->toBe(GEMET_BASE.'concept/4724')
        ->and(array_diff_key($subject->fresh()->getAttributes(), ['value_uri' => 1, 'updated_at' => 1]))
        ->toBe(array_diff_key($before, ['value_uri' => 1, 'updated_at' => 1]));

    $this->artisan('gemet:repair-concept-ids', ['--apply' => true])
        ->expectsOutputToContain('The vocabulary file contains no wrong concept IDs.')
        ->expectsTable(['Scanned', 'Changed', 'Skipped', 'Errors'], [[0, 0, 0, 0]])
        ->assertExitCode(Command::SUCCESS);
});

it('ignores differences in case, spacing and path between keyword and concept', function (string $id, string $value): void {
    gemetRepairVocabulary();
    $subject = gemetRepairSubject('group/'.$id, $value);

    app(GemetConceptIdRepairService::class)->run(apply: true);

    expect($subject->fresh()->value_uri)->toBe(GEMET_BASE.'concept/'.$id);
})->with([
    'double space in GEMET' => ['3084', 'extinct species  (IUCN)'],
    'single space' => ['3084', 'extinct species (IUCN)'],
    'case' => ['4724', 'Lead Compound'],
    'path' => ['4724', 'HUMAN ACTIVITIES > CHEMISTRY > lead compound'],
]);

it('corrects stored keywords when the vocabulary file is already correct', function (): void {
    $file = gemetRepairVocabulary('concept');
    $subject = gemetRepairSubject();

    $this->artisan('gemet:repair-concept-ids', ['--apply' => true])->assertExitCode(Command::SUCCESS);

    expect($subject->fresh()->value_uri)->toBe(GEMET_BASE.'concept/4724')
        ->and(Storage::get('gemet-thesaurus.json'))->toBe($file);
});

it('skips IDs that the vocabulary does not confirm as this concept', function (string $id, string $value, string $message): void {
    gemetRepairVocabulary();
    $subject = gemetRepairSubject($id, $value);

    $result = app(GemetConceptIdRepairService::class)->run(apply: true);

    expect($result)->toMatchArray(['scanned' => 1, 'changed' => 0, 'skipped' => 1, 'errors' => 0])
        ->and($result['records'][0])->toMatchArray(['status' => 'skipped', 'message' => $message, 'new_uri' => ''])
        ->and($subject->fresh()->value_uri)->toBe(GEMET_BASE.$id);
})->with([
    'real group' => ['group/1922', 'CHEMISTRY', 'The ID belongs to a GEMET group.'],
    'unknown number' => ['group/999999', 'lead compound', 'The local vocabulary does not contain this concept.'],
    'other label' => ['group/4724', 'emission', 'The keyword differs from the concept "lead compound".'],
    'no number' => ['group/4724/', 'lead compound', 'The local vocabulary does not contain this concept.'],
]);

it('skips Resources with a pending embargo registration', function (): void {
    gemetRepairVocabulary();
    $resource = Resource::factory()->create(['embargo_registration_started_at' => now()]);
    $subject = gemetRepairSubject(resource: $resource);

    $result = app(GemetConceptIdRepairService::class)->run(apply: true);

    expect($result)->toMatchArray(['changed' => 0, 'skipped' => 1])
        ->and($result['records'][0]['message'])->toBe('An embargo registration is pending.')
        ->and($subject->fresh()->value_uri)->toBe(GEMET_BASE.'group/4724');
});

it('fails without changes when the vocabulary has no concepts', function (?string $content): void {
    if ($content !== null) {
        Storage::put('gemet-thesaurus.json', $content);
    }
    $subject = gemetRepairSubject();

    $this->artisan('gemet:repair-concept-ids', ['--apply' => true])
        ->expectsOutputToContain('The local GEMET vocabulary is missing or contains no concepts.')
        ->assertExitCode(Command::FAILURE);

    expect($subject->fresh()->value_uri)->toBe(GEMET_BASE.'group/4724');
})->with([
    'missing file' => [null],
    'invalid JSON' => ['{'],
    'empty vocabulary' => ['{"lastUpdated": "2026-09-02T12:52:37+00:00", "data": []}'],
]);

it('refreshes the caches and the OAI-PMH date of changed Resources only', function (): void {
    gemetRepairVocabulary();
    [$changed, $unchanged] = Resource::factory()->count(2)->create();
    $page = LandingPage::factory()->create(['resource_id' => $changed->id]);
    LandingPage::factory()->create(['resource_id' => $unchanged->id]);
    gemetRepairSubject(resource: $changed);
    gemetRepairSubject('group/1922', 'CHEMISTRY', $unchanged);
    Resource::query()->update(['updated_at' => '2026-01-01 00:00:00']);
    $this->mock(LandingPageRenderDataCacheService::class)
        ->shouldReceive('forgetById')->once()->with($page->id)->andReturnTrue();

    app(GemetConceptIdRepairService::class)->run(apply: true);

    expect($changed->fresh()->updated_at->isToday())->toBeTrue()
        ->and($unchanged->fresh()->updated_at->toDateString())->toBe('2026-01-01');
});

it('continues after an error and reports it', function (): void {
    gemetRepairVocabulary();
    $broken = gemetRepairSubject();
    $valid = gemetRepairSubject('group/2663', 'emission');
    Subject::updating(static function (Subject $subject) use ($broken): void {
        if ($subject->is($broken)) {
            throw new RuntimeException('Database is locked.');
        }
    });

    $this->artisan('gemet:repair-concept-ids', ['--apply' => true])
        ->expectsTable(['Scanned', 'Changed', 'Skipped', 'Errors'], [[2, 1, 0, 1]])
        ->assertExitCode(Command::FAILURE);

    expect($broken->fresh()->value_uri)->toBe(GEMET_BASE.'group/4724')
        ->and($valid->fresh()->value_uri)->toBe(GEMET_BASE.'concept/2663');
});

it('reports a cache error although the keyword is corrected', function (): void {
    gemetRepairVocabulary();
    $subject = gemetRepairSubject();
    LandingPage::factory()->create(['resource_id' => $subject->resource_id]);
    $this->mock(LandingPageRenderDataCacheService::class)
        ->shouldReceive('forgetById')->andThrow(new RuntimeException('Cache is unavailable.'));

    $result = app(GemetConceptIdRepairService::class)->run(apply: true);

    expect($result)->toMatchArray(['changed' => 1, 'errors' => 1])
        ->and(array_column($result['records'], 'status'))->toBe(['updated', 'cache_error'])
        ->and($subject->fresh()->value_uri)->toBe(GEMET_BASE.'concept/4724');
});

it('refreshes ELMO only when the vocabulary file was corrected', function (): void {
    Bus::fake([RefreshElmoCacheJob::class]);
    configureElmoCacheRefreshTests();
    ThesaurusSetting::query()->updateOrCreate(
        ['type' => ThesaurusSetting::TYPE_GEMET],
        ['display_name' => 'GEMET', 'is_active' => true, 'is_elmo_active' => true, 'is_elmo_msl_active' => false],
    );
    gemetRepairVocabulary();

    Artisan::call('gemet:repair-concept-ids');
    Bus::assertNotDispatched(RefreshElmoCacheJob::class);

    Artisan::call('gemet:repair-concept-ids', ['--apply' => true]);
    Artisan::call('gemet:repair-concept-ids', ['--apply' => true]);
    Bus::assertDispatchedTimes(RefreshElmoCacheJob::class, 1);
});

it('writes a CSV report with the old and new IDs', function (): void {
    gemetRepairVocabulary();
    $resource = Resource::factory()->create(['doi' => '10.5880/gemet.2026.001']);
    $subject = gemetRepairSubject(resource: $resource);
    $path = Storage::path('reports/gemet.csv');

    $this->artisan('gemet:repair-concept-ids', ['--report' => $path])
        ->expectsOutputToContain('Repair report written to '.$path)
        ->assertExitCode(Command::SUCCESS);

    $rows = array_map(static fn (string $line): array => str_getcsv($line, escape: ''), file($path, FILE_IGNORE_NEW_LINES));
    expect($rows)->toBe([
        ['subject_id', 'resource_id', 'doi', 'keyword', 'old_uri', 'new_uri', 'status', 'message'],
        [(string) $subject->id, (string) $resource->id, '10.5880/gemet.2026.001', 'lead compound',
            GEMET_BASE.'group/4724', GEMET_BASE.'concept/4724', 'would_update', ''],
    ]);
});

<?php

declare(strict_types=1);

use App\Exceptions\WfoPlantListUnavailable;
use App\Services\Igsn\WfoPlantListService;
use App\Services\Igsn\WfoTaxonLookupService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\Support\WfoPlantListFixture;

it('activates a verified ColDP release and does not download the same release twice', function () {
    WfoPlantListFixture::fakeRelease();

    $this->artisan('igsn:sync-plant-list')->expectsOutput('Activated WFO Plant List 2026-06.')->assertSuccessful();
    $this->artisan('igsn:sync-plant-list')->expectsOutput('WFO Plant List 2026-06 is current.')->assertSuccessful();

    $release = app(WfoPlantListService::class)->activeRelease();
    expect($release)->toMatchArray(['version' => '2026-06', 'record_id' => 1629001])
        ->and($release['checksum'])->toStartWith('md5:')
        ->and(DB::table('igsn_wfo_releases')->count())->toBe(1)
        ->and(DB::table('igsn_wfo_names')->count())->toBe(9)
        ->and(DB::table('igsn_wfo_usages')->count())->toBe(8);
    Http::assertSentCount(3);
});

it('resolves exact names, repeated synonyms, authored names and genus-only identifications', function () {
    WfoPlantListFixture::fakeRelease();
    $this->artisan('igsn:sync-plant-list')->assertSuccessful();
    Http::preventStrayRequests();

    $lookup = new WfoTaxonLookupService;
    $cases = [
        [' pIcEa   glauca ', 'pIcEa glauca', 'wfo-9000000001', 'wfo-9000000101', 'species'],
        ['Picea fixtureana', 'Picea fixtureana', 'wfo-9000000002', 'wfo-9000000101', 'species'],
        ['Picea sp.', 'Picea sp.', 'wfo-9000000003', 'wfo-9000000103', 'genus'],
        ['Rubus spectabilis Mercier', 'Rubus spectabilis Mercier', 'wfo-9000000005', 'wfo-9000000106', 'species'],
        ['Testflora borealis', 'Testflora borealis', 'wfo-9000000009', 'wfo-9000000109', 'species'],
    ];
    foreach ($cases as [$input, $value, $nameId, $taxonId, $rank]) {
        $result = $lookup->resolve($input);
        expect($result['value'])->toBe($value)
            ->and($result['taxon_reference'])->toMatchArray([
                'status' => 'matched',
                'submitted_name' => $input,
                'name_id' => $nameId,
                'taxon_id' => $taxonId,
                'rank' => $rank,
            ]);
    }

    $ambiguous = $lookup->resolve('Rubus spectablis');
    expect($ambiguous['value'])->toBe('Rubus spectabilis')
        ->and($ambiguous['taxon_reference'])->toMatchArray([
            'submitted_name' => 'Rubus spectablis',
            'status' => 'ambiguous',
            'name_id' => null,
            'taxon_id' => null,
        ])->and(array_column($ambiguous['taxon_reference']['candidates'], 'taxon_id'))
        ->toBe(['wfo-9000000104', 'wfo-9000000106']);

    expect($lookup->resolve('Testflora unplaced'))->toBeNull()
        ->and($lookup->resolve('Pícea glauca'))->toBeNull()
        ->and($lookup->resolve('Unknown sp.'))->toBeNull()
        ->and($lookup->resolve(str_repeat('a', 256)))->toBeNull();
    Http::assertSentCount(2);
});

it('pins an import to its original release when another release activates', function () {
    $first = WfoPlantListFixture::archive();
    $second = WfoPlantListFixture::archive([
        'taxon.tsv' => "ID\tnameID\nwfo-9000000201\twfo-9000000001",
        'synonym.tsv' => "nameID\ttaxonID\nwfo-9000000002\twfo-9000000201",
    ]);
    Http::preventStrayRequests()->fake([
        WfoPlantListFixture::LATEST_URL => Http::sequence()
            ->push(WfoPlantListFixture::record($first))
            ->push(WfoPlantListFixture::record($second, '2026-12', 1629002))
            ->push(WfoPlantListFixture::record($first)),
        WfoPlantListFixture::archiveUrl() => Http::response($first),
        WfoPlantListFixture::archiveUrl('2026-12', 1629002) => Http::response($second),
    ]);

    $this->artisan('igsn:sync-plant-list')->assertSuccessful();
    $lookup = new WfoTaxonLookupService;
    expect($lookup->resolve('Picea glauca')['taxon_reference']['version'])->toBe('2026-06');

    $this->artisan('igsn:sync-plant-list')->expectsOutput('Activated WFO Plant List 2026-12.')->assertSuccessful();
    expect($lookup->resolve('Picea fixtureana')['taxon_reference']['taxon_id'])->toBe('wfo-9000000101')
        ->and((new WfoTaxonLookupService)->resolve('Picea fixtureana')['taxon_reference']['taxon_id'])->toBe('wfo-9000000201');

    $this->artisan('igsn:sync-plant-list')->expectsOutput('WFO Plant List 2026-12 is current.')->assertSuccessful();
    expect(DB::table('igsn_wfo_releases')->count())->toBe(2);
    Http::assertSentCount(5);
});

it('keeps the previous release active when a replacement archive fails validation', function (
    array $entries,
    string $reason,
) {
    $good = WfoPlantListFixture::archive();
    $bad = WfoPlantListFixture::archive($entries);
    Http::preventStrayRequests()->fake([
        WfoPlantListFixture::LATEST_URL => Http::sequence()
            ->push(WfoPlantListFixture::record($good))
            ->push(WfoPlantListFixture::record($bad, '2026-12', 1629002)),
        WfoPlantListFixture::archiveUrl() => Http::response($good),
        WfoPlantListFixture::archiveUrl('2026-12', 1629002) => Http::response($bad),
    ]);

    $this->artisan('igsn:sync-plant-list')->assertSuccessful();
    $this->artisan('igsn:sync-plant-list')->expectsOutput($reason)->assertFailed();
    expect(app(WfoPlantListService::class)->activeRelease()['version'])->toBe('2026-06')
        ->and(DB::table('igsn_wfo_releases')->count())->toBe(1)
        ->and(DB::table('igsn_wfo_names')->count())->toBe(9)
        ->and(DB::table('igsn_wfo_usages')->count())->toBe(8);
})->with([
    'missing file' => [['synonym.tsv' => null], 'The WFO Plant List is missing synonym.tsv.'],
    'missing column' => [['name.tsv' => "ID\tscientificName\tauthorship"], 'The WFO Plant List is missing the rank column in name.tsv.'],
    'missing name' => [['name.tsv' => "ID\tscientificName\tauthorship\trank\nwfo-9000000001\t\tFixture\tspecies"], 'A WFO name is missing its scientific name.'],
    'invalid identifier' => [['taxon.tsv' => "ID\tnameID\ninvalid\twfo-9000000001"], 'The WFO Plant List contains an invalid WFO identifier.'],
    'no accepted taxa' => [['taxon.tsv' => "ID\tnameID"], 'The WFO Plant List is missing accepted taxa.'],
    'dangling synonym' => [['synonym.tsv' => "nameID\ttaxonID\nwfo-9000000002\twfo-9000000999"], 'A WFO synonym references an unknown accepted taxon.'],
]);

it('rejects invalid metadata and mismatched or unreadable archives before activation', function (
    array $recordChanges,
    string $body,
    string $reason,
) {
    $record = array_replace(WfoPlantListFixture::record('archive'), $recordChanges);
    Http::preventStrayRequests()->fake([
        WfoPlantListFixture::LATEST_URL => Http::response($record),
        WfoPlantListFixture::archiveUrl() => Http::response($body),
    ]);

    $this->artisan('igsn:sync-plant-list')->expectsOutput($reason)->assertFailed();
    expect(app(WfoPlantListService::class)->activeRelease())->toBeNull()
        ->and(DB::table('igsn_wfo_releases')->count())->toBe(0);
})->with([
    'wrong concept' => [['conceptrecid' => '1'], 'archive', 'The WFO Plant List release metadata is invalid.'],
    'invalid version' => [['metadata' => ['version' => '2026-13']], 'archive', 'The WFO Plant List release metadata is invalid.'],
    'missing attachment' => [['files' => []], 'archive', 'The WFO Plant List release is missing a verifiable ColDP archive.'],
    'wrong size' => [[], 'truncated', 'The downloaded WFO Plant List does not match the published size and checksum.'],
    'wrong checksum' => [[], 'artwork', 'The downloaded WFO Plant List does not match the published size and checksum.'],
    'invalid archive' => [[], 'archive', 'The WFO Plant List is not a readable ZIP archive.'],
]);

it('skips concurrent syncs and reports that plant name validation needs an active release', function () {
    Http::preventStrayRequests()->fake();
    $lock = Cache::lock('igsn:wfo-plant-list-sync', 60);
    expect($lock->get())->toBeTrue();
    try {
        $this->artisan('igsn:sync-plant-list')->expectsOutput('A WFO Plant List sync is already running.')->assertSuccessful();
        Http::assertNothingSent();
    } finally {
        $lock->release();
    }

    expect(fn () => (new WfoTaxonLookupService)->resolve('Picea glauca'))->toThrow(WfoPlantListUnavailable::class);
});

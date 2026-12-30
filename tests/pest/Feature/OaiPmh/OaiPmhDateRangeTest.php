<?php

declare(strict_types=1);

use App\Models\LandingPage;
use App\Models\OaiPmhDeletedRecord;
use App\Models\Resource;

// SQLite stores any date in any column. Only the MySQL slice "oai-services"
// detects a column type whose date range is too small.
uses()->group('database', 'mysql-sensitive');

it('harvests every page when the date range exceeds the MySQL TIMESTAMP limits', function (array $range) {
    config(['oaipmh.page_size' => 1]);
    $prefix = config('oaipmh.identifier_prefix').':';
    OaiPmhDeletedRecord::create([
        'doi' => '10.5880/range.deleted', 'oai_identifier' => $prefix.'10.5880/range.deleted',
        'datestamp' => now(), 'sets' => null,
    ]);
    foreach (['10.5880/range.first', '10.5880/range.second'] as $doi) {
        LandingPage::factory()->published()->create(['resource_id' => Resource::factory()->create(['doi' => $doi])->id]);
    }

    $pages = [];
    $arguments = ['metadataPrefix' => 'oai_dc', ...$range];
    do {
        $response = $this->get('/oai-pmh?'.http_build_query(['verb' => 'ListIdentifiers', ...$arguments]))->assertOk();
        $list = simplexml_load_string($response->getContent())->ListIdentifiers;
        $pages[] = array_map(strval(...), $list->xpath('*[local-name()="header"]/*[local-name()="identifier"]') ?: []);
        $token = (string) $list->resumptionToken;
        $arguments = ['resumptionToken' => $token];
    } while ($token !== '' && count($pages) < 4);

    expect($pages)->toBe([
        [$prefix.'10.5880/range.deleted'],
        [$prefix.'10.5880/range.first'],
        [$prefix.'10.5880/range.second'],
    ]);
})->with([
    'from 1900' => [['from' => '1900-01-01']],
    'from the Unix epoch' => [['from' => '1970-01-01']],
    'until 2100' => [['until' => '2100-01-01']],
    'first to last valid second' => [['from' => '0001-01-01T00:00:00Z', 'until' => '9999-12-31T23:59:59Z']],
]);

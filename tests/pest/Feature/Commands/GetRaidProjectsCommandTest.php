<?php

declare(strict_types=1);

use App\Console\Commands\GetRaidProjects;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

covers(GetRaidProjects::class);

beforeEach(function (): void {
    config([
        'raid.datacite_endpoint' => 'https://api.datacite.example.test',
        'raid.search_query' => 'client.client_type:raidRegistry OR identifiers.identifier:*raid.org.au*',
        'raid.page_size' => 1,
    ]);
});

it('fetches and stores normalized RAiD projects from DataCite', function (): void {
    Http::fakeSequence('https://api.datacite.example.test/dois*')
        ->push([
            'meta' => [
                'total' => 2,
                'totalPages' => 2,
                'page' => 1,
            ],
            'data' => [
                [
                    'id' => '10.71613/alpha',
                    'attributes' => [
                        'doi' => '10.71613/alpha',
                        'titles' => [
                            ['title' => 'Alpha RAiD Project', 'lang' => 'eng'],
                        ],
                        'descriptions' => [
                            ['description' => 'A public research activity', 'descriptionType' => 'Abstract', 'lang' => 'eng'],
                        ],
                        'url' => 'https://static.prod.raid.org.au/raids/10.71613/alpha',
                        'publicationYear' => 2026,
                        'publisher' => 'Australian Research Data Commons',
                        'dates' => [
                            ['date' => '2026-01-01/2026-12-31', 'dateType' => 'Other'],
                        ],
                        'creators' => [
                            [
                                'name' => 'Jane Example',
                                'nameType' => 'Personal',
                                'nameIdentifiers' => [
                                    ['nameIdentifier' => 'https://orcid.org/0000-0002-1825-0097', 'nameIdentifierScheme' => 'ORCID', 'schemeUri' => 'https://orcid.org/'],
                                ],
                            ],
                        ],
                        'contributors' => [
                            [
                                'name' => 'Example University',
                                'nameType' => 'Organizational',
                                'contributorType' => 'HostingInstitution',
                                'nameIdentifiers' => [
                                    ['nameIdentifier' => 'https://ror.org/04z8jg394', 'nameIdentifierScheme' => 'ROR', 'schemeUri' => 'https://ror.org/'],
                                ],
                            ],
                        ],
                        'relatedIdentifiers' => [
                            ['relatedIdentifier' => 'https://doi.org/10.1234/example', 'relatedIdentifierType' => 'DOI', 'relationType' => 'IsReferencedBy', 'resourceTypeGeneral' => 'Dataset'],
                        ],
                        'subjects' => [
                            ['subject' => 'Geoscience', 'subjectScheme' => null, 'schemeUri' => null, 'valueUri' => null],
                        ],
                        'registered' => '2026-06-01T00:00:00Z',
                        'updated' => '2026-06-25T00:00:00Z',
                    ],
                ],
            ],
        ], 200)
        ->push([
            'meta' => [
                'total' => 2,
                'totalPages' => 2,
                'page' => 2,
            ],
            'data' => [
                [
                    'id' => '10.71613/beta',
                    'attributes' => [
                        'doi' => '10.71613/beta',
                        'titles' => [['title' => 'Beta RAiD Project']],
                        'descriptions' => [],
                        'creators' => [],
                        'contributors' => [],
                    ],
                ],
            ],
        ], 200);

    $outputPath = storage_path('app/testing/'.Str::random(8).'-raid-projects.json');
    File::ensureDirectoryExists(dirname($outputPath));

    $this->artisan('get-raid-projects', ['--output' => $outputPath])
        ->assertExitCode(0);

    $decoded = json_decode(File::get($outputPath), true, 512, JSON_THROW_ON_ERROR);

    expect($decoded)->toHaveKeys(['lastUpdated', 'total', 'data'])
        ->and($decoded['total'])->toBe(2)
        ->and($decoded['data'])->toHaveCount(2)
        ->and($decoded['data'][0])->toMatchArray([
            'id' => '10.71613/alpha',
            'doi' => '10.71613/alpha',
            'raidId' => 'https://raid.org/10.71613/alpha',
            'title' => 'Alpha RAiD Project',
            'description' => 'A public research activity',
            'url' => 'https://static.prod.raid.org.au/raids/10.71613/alpha',
            'downloadUrl' => 'https://static.prod.raid.org.au/raids/10.71613/alpha.download/',
            'publicationYear' => 2026,
            'publisher' => 'Australian Research Data Commons',
        ])
        ->and($decoded['data'][0]['contributors'][0]['name'])->toBe('Jane Example')
        ->and($decoded['data'][0]['organisations'][0]['name'])->toBe('Example University')
        ->and($decoded['data'][0]['relatedIdentifiers'][0]['relatedIdentifier'])->toBe('https://doi.org/10.1234/example')
        ->and($decoded['data'][0]['searchTerms'])->toContain('Alpha RAiD Project', 'A public research activity', 'Jane Example', 'Example University');

    Http::assertSentCount(2);
    Http::assertSent(function (Request $request): bool {
        parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);

        return ($query['query'] ?? null) === 'client.client_type:raidRegistry OR identifiers.identifier:*raid.org.au*'
            && (string) ($query['page']['size'] ?? '') === '1'
            && isset($query['page']['number']);
    });

    File::delete($outputPath);
});

it('fails when the DataCite request is unsuccessful', function (): void {
    Http::fake([
        'https://api.datacite.example.test/dois*' => Http::response([], 503),
    ]);

    $this->artisan('get-raid-projects')
        ->expectsOutputToContain('Failed to fetch RAiD projects page 1: HTTP 503')
        ->assertExitCode(1);
});

it('fails gracefully when DataCite reports records but returns null data', function (): void {
    Http::fake([
        'https://api.datacite.example.test/dois*' => Http::response([
            'meta' => [
                'total' => 3,
                'totalPages' => 1,
            ],
            'data' => null,
        ], 200),
    ]);

    $this->artisan('get-raid-projects')
        ->expectsOutputToContain('DataCite reported RAiD records, but no records could be transformed.')
        ->assertExitCode(1);
});

it('normalizes sparse and malformed DataCite records defensively', function (): void {
    Http::fake([
        'https://api.datacite.example.test/dois*' => Http::response([
            'meta' => [
                'total' => 1,
                'totalPages' => 1,
            ],
            'data' => [
                'ignored record entry',
                [
                    'id' => 'sparse-record',
                    'attributes' => [
                        'doi' => '',
                        'titles' => [
                            'ignored title entry',
                            ['title' => null],
                            ['title' => 'Sparse RAiD Project'],
                        ],
                        'descriptions' => 'not a list',
                        'dates' => [
                            'ignored date entry',
                            ['date' => '2026-06-26', 'dateType' => 'Created'],
                        ],
                        'creators' => 'not a list',
                        'contributors' => [
                            'ignored contributor entry',
                            [
                                'name' => 'ROR Matched Institute',
                                'nameType' => 'Personal',
                                'nameIdentifiers' => [
                                    'ignored identifier entry',
                                    ['nameIdentifier' => 'https://ror.org/04z8jg394', 'nameIdentifierScheme' => 'ROR'],
                                ],
                            ],
                            [
                                'name' => 'Non Organization',
                                'nameType' => 'Personal',
                                'nameIdentifiers' => 'not a list',
                            ],
                        ],
                        'relatedIdentifiers' => 'not a list',
                        'subjects' => 'not a list',
                    ],
                ],
            ],
        ], 200),
    ]);

    $outputPath = storage_path('app/testing/'.Str::random(8).'-sparse-raid-projects.json');

    $this->artisan('get-raid-projects', ['--output' => $outputPath])
        ->assertExitCode(0);

    $decoded = json_decode(File::get($outputPath), true, 512, JSON_THROW_ON_ERROR);
    $project = $decoded['data'][0];

    expect($project)->toMatchArray([
        'id' => 'sparse-record',
        'doi' => '',
        'raidId' => null,
        'title' => 'Sparse RAiD Project',
        'description' => '',
        'descriptions' => [],
        'url' => null,
        'downloadUrl' => null,
        'contributors' => [],
        'relatedIdentifiers' => [],
        'subjects' => [],
    ])
        ->and($project['dates'])->toBe([
            ['date' => '2026-06-26', 'dateType' => 'Created'],
        ])
        ->and($project['organisations'])->toHaveCount(1)
        ->and($project['organisations'][0]['name'])->toBe('ROR Matched Institute')
        ->and($project['searchTerms'])->toBe(['Sparse RAiD Project', 'ROR Matched Institute']);

    File::delete($outputPath);
});

/**
 * @param  array<string, mixed>  $attributes
 * @return array<string, mixed>
 */
function raidCommandRecord(string $id, array $attributes = []): array
{
    return [
        'id' => $id,
        'attributes' => array_merge([
            'doi' => $id,
            'titles' => [['title' => "Project {$id}"]],
        ], $attributes),
    ];
}

/**
 * @param  list<array<string, mixed>>  $records
 * @return list<array<string, mixed>>
 */
function runRaidCommandWith(array $records): array
{
    Http::fake([
        'https://api.datacite.example.test/dois*' => Http::response([
            'meta' => ['total' => count($records), 'totalPages' => 1],
            'data' => $records,
        ], 200),
    ]);

    $outputPath = storage_path('app/testing/'.Str::random(8).'-raid-projects.json');

    test()->artisan('get-raid-projects', ['--output' => $outputPath])
        ->assertExitCode(0);

    $decoded = json_decode(File::get($outputPath), true, 512, JSON_THROW_ON_ERROR);
    File::delete($outputPath);

    return $decoded['data'];
}

it('uses the query for all RAiD registration agencies by default', function (): void {
    $defaults = require config_path('raid.php');

    expect($defaults['search_query'])
        ->toBe('client.client_type:raidRegistry OR identifiers.identifier:*raid.org.au*');
});

it('stores RAiDs of other registration agencies without an ARDC download link', function (): void {
    $projects = runRaidCommandWith([
        raidCommandRecord('10.82481/surf-example', [
            'url' => 'https://raid.surf.nl/raids/10.82481/surf-example',
            'publisher' => 'SURF',
            'identifiers' => [],
        ]),
    ]);

    expect($projects)->toHaveCount(1)
        ->and($projects[0])->toMatchArray([
            'id' => '10.82481/surf-example',
            'doi' => '10.82481/surf-example',
            'raidId' => 'https://raid.org/10.82481/surf-example',
            'url' => 'https://raid.surf.nl/raids/10.82481/surf-example',
            'downloadUrl' => null,
            'publisher' => 'SURF',
        ]);
});

it('sets the ARDC download link only for records of the Australian Research Data Commons', function (array $attributes, bool $isArdc): void {
    $projects = runRaidCommandWith([raidCommandRecord('10.71613/case', $attributes)]);

    expect($projects[0]['downloadUrl'])->toBe(
        $isArdc ? 'https://static.prod.raid.org.au/raids/10.71613/case.download/' : null
    );
})->with([
    'ARDC landing page' => [['url' => 'https://static.prod.raid.org.au/raids/10.71613/case'], true],
    'ARDC landing page in upper case' => [['url' => 'HTTPS://Static.Prod.RAID.org.au/raids/10.71613/case'], true],
    'raid.org.au identifier without URL' => [['identifiers' => [['identifier' => 'https://raid.org.au/10.71613/case', 'identifierType' => 'URL']]], true],
    'raid.org.au subdomain identifier' => [['url' => 'https://raid.surf.nl/x', 'identifiers' => [['identifier' => 'https://app.prod.raid.org.au/raids/10.71613/case']]], true],
    'other registration agency' => [['url' => 'https://raid.surf.nl/raids/10.71613/case'], false],
    'ARDC host only in the query string' => [['url' => 'https://example.org/?next=static.prod.raid.org.au'], false],
    'look-alike ARDC host' => [['url' => 'https://static.prod.raid.org.au.example.org/raids/10.71613/case'], false],
    'look-alike identifier domain' => [['identifiers' => [['identifier' => 'https://notraid.org.au/10.71613/case']]], false],
    'identifier that is not a URL' => [['identifiers' => [['identifier' => 'raid.org.au/10.71613/case']]], false],
    'malformed identifier entries' => [['identifiers' => ['ignored', ['identifier' => null], ['identifierType' => 'URL']]], false],
    'identifiers that are not a list' => [['identifiers' => 'https://raid.org.au/10.71613/case'], false],
    'no URL and no identifiers' => [[], false],
]);

it('stores every RAiD only once when DataCite returns it again on a later page', function (): void {
    config(['raid.page_size' => 2]);

    Http::fakeSequence('https://api.datacite.example.test/dois*')
        ->push([
            'meta' => ['total' => 4, 'totalPages' => 2],
            'data' => [
                raidCommandRecord('10.71613/alpha', ['url' => 'https://static.prod.raid.org.au/raids/10.71613/alpha']),
                raidCommandRecord('10.82481/beta'),
            ],
        ], 200)
        ->push([
            'meta' => ['total' => 4, 'totalPages' => 2],
            'data' => [
                raidCommandRecord('10.71613/ALPHA', ['titles' => [['title' => 'Repeated with other case']]]),
                raidCommandRecord('10.82481/beta'),
            ],
        ], 200);

    $outputPath = storage_path('app/testing/'.Str::random(8).'-raid-projects.json');

    $this->artisan('get-raid-projects', ['--output' => $outputPath])
        ->expectsOutputToContain('Skipped 2 duplicate RAiD records.')
        ->expectsOutputToContain('Successfully stored 2 RAiD projects.')
        ->assertExitCode(0);

    $decoded = json_decode(File::get($outputPath), true, 512, JSON_THROW_ON_ERROR);
    File::delete($outputPath);

    expect($decoded['total'])->toBe(2)
        ->and(array_column($decoded['data'], 'doi'))->toBe(['10.71613/alpha', '10.82481/beta'])
        ->and($decoded['data'][0]['title'])->toBe('Project 10.71613/alpha')
        ->and($decoded['data'][0]['downloadUrl'])->toBe('https://static.prod.raid.org.au/raids/10.71613/alpha.download/');
});

it('deduplicates records without a DOI by their record ID and keeps records without both', function (): void {
    $projects = runRaidCommandWith([
        raidCommandRecord('record-without-doi', ['doi' => '']),
        raidCommandRecord('record-without-doi', ['doi' => '']),
        ['attributes' => ['doi' => '', 'titles' => [['title' => 'Anonymous one']]]],
        ['attributes' => ['doi' => '', 'titles' => [['title' => 'Anonymous two']]]],
    ]);

    expect(array_column($projects, 'title'))
        ->toBe(['Project record-without-doi', 'Anonymous one', 'Anonymous two']);
});

it('does not report skipped duplicates when every record is unique', function (): void {
    Http::fake([
        'https://api.datacite.example.test/dois*' => Http::response([
            'meta' => ['total' => 1, 'totalPages' => 1],
            'data' => [raidCommandRecord('10.71613/unique')],
        ], 200),
    ]);

    $outputPath = storage_path('app/testing/'.Str::random(8).'-raid-projects.json');

    $this->artisan('get-raid-projects', ['--output' => $outputPath])
        ->doesntExpectOutputToContain('duplicate')
        ->assertExitCode(0);

    File::delete($outputPath);
});

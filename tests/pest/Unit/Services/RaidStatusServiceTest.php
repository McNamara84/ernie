<?php

declare(strict_types=1);

use App\Models\PidSetting;
use App\Services\RaidStatusService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;

uses(RefreshDatabase::class);

beforeEach(function () {
    config([
        'raid.datacite_endpoint' => 'https://api.datacite.example.test',
        'raid.search_query' => 'client.client_type:raidRegistry OR identifiers.identifier:*raid.org.au*',
    ]);
    Storage::fake();
});

function createRaidPidSettingForStatus(): PidSetting
{
    return PidSetting::firstOrCreate(
        ['type' => PidSetting::TYPE_RAID],
        [
            'display_name' => 'RAiD (Research Activity Identifier)',
            'is_active' => true,
            'is_elmo_active' => true,
        ]
    );
}

describe('getLocalStatus', function () {
    test('returns not exists when RAiD file is missing', function () {
        $setting = createRaidPidSettingForStatus();

        $status = (new RaidStatusService)->getLocalStatus($setting);

        expect($status)->toBe([
            'exists' => false,
            'itemCount' => 0,
            'lastUpdated' => null,
        ]);
    });

    test('reads wrapped RAiD file with total field', function () {
        Storage::put('raid/raid-projects.json', json_encode([
            'lastUpdated' => '2026-06-26T10:00:00Z',
            'total' => 2,
            'data' => [
                ['raidId' => 'https://raid.org/10.1234/alpha'],
            ],
        ], JSON_THROW_ON_ERROR));

        $setting = createRaidPidSettingForStatus();

        $status = (new RaidStatusService)->getLocalStatus($setting);

        expect($status)->toBe([
            'exists' => true,
            'itemCount' => 2,
            'lastUpdated' => '2026-06-26T10:00:00Z',
        ]);
    });

    test('falls back to data array count when total is missing', function () {
        Storage::put('raid/raid-projects.json', json_encode([
            'data' => [
                ['raidId' => 'https://raid.org/10.1234/alpha'],
                ['raidId' => 'https://raid.org/10.1234/beta'],
            ],
        ], JSON_THROW_ON_ERROR));

        $setting = createRaidPidSettingForStatus();

        $status = (new RaidStatusService)->getLocalStatus($setting);

        expect($status['itemCount'])->toBe(2);
    });
});

describe('getRemoteCount', function () {
    test('returns RAiD count from DataCite search metadata', function () {
        Http::fake([
            'api.datacite.example.test/dois*' => Http::response([
                'meta' => [
                    'total' => 570,
                    'totalPages' => 570,
                    'page' => 1,
                ],
                'data' => [],
            ], 200),
        ]);

        $count = (new RaidStatusService)->getRemoteCount();

        expect($count)->toBe(570);

        Http::assertSent(function (Request $request): bool {
            parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);

            return $request->method() === 'GET'
                && str_starts_with($request->url(), 'https://api.datacite.example.test/dois?')
                && ($query['query'] ?? null) === 'client.client_type:raidRegistry OR identifiers.identifier:*raid.org.au*'
                && (string) ($query['page']['size'] ?? '') === '1';
        });
    });

    test('throws exception on DataCite failure', function () {
        Http::fake([
            'api.datacite.example.test/dois*' => Http::response('Service unavailable', 503),
        ]);

        expect(fn () => (new RaidStatusService)->getRemoteCount())
            ->toThrow(RuntimeException::class, 'Failed to fetch from DataCite RAiD search: HTTP 503');
    });
});

describe('compareWithRemote', function () {
    test('identifies update availability when remote count differs', function () {
        Storage::put('raid/raid-projects.json', json_encode([
            'lastUpdated' => '2026-06-25T00:00:00Z',
            'total' => 10,
            'data' => [],
        ], JSON_THROW_ON_ERROR));

        Http::fake([
            'api.datacite.example.test/dois*' => Http::response([
                'meta' => ['total' => 12],
                'data' => [],
            ], 200),
        ]);

        $result = (new RaidStatusService)->compareWithRemote(createRaidPidSettingForStatus());

        expect($result)->toBe([
            'localCount' => 10,
            'remoteCount' => 12,
            'updateAvailable' => true,
            'lastUpdated' => '2026-06-25T00:00:00Z',
        ]);
    });
});

describe('getLocalStatus edge cases', function () {
    test('returns not exists when RAiD file is empty', function () {
        Storage::put('raid/raid-projects.json', '');

        $status = (new RaidStatusService)->getLocalStatus(createRaidPidSettingForStatus());

        expect($status)->toBe([
            'exists' => false,
            'itemCount' => 0,
            'lastUpdated' => null,
        ]);
    });

    test('returns not exists when RAiD file contains invalid JSON', function () {
        Storage::put('raid/raid-projects.json', '{invalid json');

        $status = (new RaidStatusService)->getLocalStatus(createRaidPidSettingForStatus());

        expect($status)->toBe([
            'exists' => false,
            'itemCount' => 0,
            'lastUpdated' => null,
        ]);
    });

    test('returns not exists when RAiD file contains valid JSON with the wrong shape', function (mixed $payload) {
        Storage::put('raid/raid-projects.json', json_encode($payload, JSON_THROW_ON_ERROR));

        $status = (new RaidStatusService)->getLocalStatus(createRaidPidSettingForStatus());

        expect($status)->toBe([
            'exists' => false,
            'itemCount' => 0,
            'lastUpdated' => null,
        ]);
    })->with([
        'scalar' => ['oops'],
        'null data' => [['total' => 3, 'data' => null]],
        'string data' => [['total' => 3, 'data' => 'oops']],
    ]);
});

describe('getRemoteCount edge cases', function () {
    test('defaults remote count to zero when DataCite omits total metadata', function () {
        config(['raid.datacite_endpoint' => 'https://api.datacite.example.test/']);

        Http::fake([
            'api.datacite.example.test/dois*' => Http::response([
                'meta' => [],
                'data' => [],
            ], 200),
        ]);

        $count = (new RaidStatusService)->getRemoteCount();

        expect($count)->toBe(0);

        Http::assertSent(fn (Request $request): bool => str_starts_with($request->url(), 'https://api.datacite.example.test/dois?'));
    });
});

describe('compareWithRemote edge cases', function () {
    test('reports no update when local and remote counts match', function () {
        Storage::put('raid/raid-projects.json', json_encode([
            'lastUpdated' => '2026-06-26T00:00:00Z',
            'total' => 7,
            'data' => [],
        ], JSON_THROW_ON_ERROR));

        Http::fake([
            'api.datacite.example.test/dois*' => Http::response([
                'meta' => ['total' => 7],
                'data' => [],
            ], 200),
        ]);

        $result = (new RaidStatusService)->compareWithRemote(createRaidPidSettingForStatus());

        expect($result)->toBe([
            'localCount' => 7,
            'remoteCount' => 7,
            'updateAvailable' => false,
            'lastUpdated' => '2026-06-26T00:00:00Z',
        ]);
    });
});

describe('consistency with get-raid-projects', function () {
    test('uses the same DataCite query as get-raid-projects', function (?string $override) {
        if ($override !== null) {
            config(['raid.search_query' => $override]);
        }

        $expectedQuery = (string) config('raid.search_query');

        Http::fake([
            'api.datacite.example.test/dois*' => Http::response([
                'meta' => ['total' => 1, 'totalPages' => 1],
                'data' => [['id' => '10.71613/alpha', 'attributes' => ['doi' => '10.71613/alpha']]],
            ], 200),
        ]);

        $this->artisan('get-raid-projects')->assertExitCode(0);
        (new RaidStatusService)->getRemoteCount();

        $queries = Http::recorded()
            ->map(function (array $pair): ?string {
                parse_str((string) parse_url($pair[0]->url(), PHP_URL_QUERY), $query);

                return $query['query'] ?? null;
            })
            ->unique()
            ->values()
            ->all();

        expect(Http::recorded())->toHaveCount(2)
            ->and($queries)->toBe([$expectedQuery]);
    })->with([
        'default query' => [null],
        'custom RAID_DATACITE_QUERY' => ['client.client_type:raidRegistry'],
    ]);

    test('reports no update after get-raid-projects stored the deduplicated list', function () {
        Http::fake([
            'api.datacite.example.test/dois*' => Http::response([
                'meta' => ['total' => 2, 'totalPages' => 1],
                'data' => [
                    ['id' => '10.71613/alpha', 'attributes' => ['doi' => '10.71613/alpha']],
                    ['id' => '10.82481/beta', 'attributes' => ['doi' => '10.82481/beta']],
                    ['id' => '10.71613/alpha', 'attributes' => ['doi' => '10.71613/alpha']],
                ],
            ], 200),
        ]);

        $this->artisan('get-raid-projects')->assertExitCode(0);

        $result = (new RaidStatusService)->compareWithRemote(createRaidPidSettingForStatus());

        expect($result['localCount'])->toBe(2)
            ->and($result['remoteCount'])->toBe(2)
            ->and($result['updateAvailable'])->toBeFalse();
    });
});

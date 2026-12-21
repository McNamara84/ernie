<?php

declare(strict_types=1);

use App\Jobs\UpdatePidJob;
use App\Models\PidSetting;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\Fixtures\DataCiteInstrumentFixture;

use function Pest\Laravel\actingAs;

uses(RefreshDatabase::class);

beforeEach(function () {
    Storage::fake();
});

function createAdmin(): User
{
    return User::factory()->admin()->create();
}

test('PIDINST count checks do not claim metadata freshness and still allow refresh', function (): void {
    config(['b2inst.host' => 'https://b2inst.example.test']);
    PidSetting::firstOrCreate(['type' => 'pid4inst'], ['display_name' => 'PIDINST']);
    Storage::put('pid4inst-instruments.json', json_encode(['total' => 1, 'data' => [], 'lastUpdated' => '2026-10-29T10:00:00Z']));
    Http::preventStrayRequests();
    DataCiteInstrumentFixture::fakeEmpty();
    Http::fake(['https://b2inst.example.test/*' => Http::response(['hits' => ['total' => 1, 'hits' => []]])]);
    actingAs(createAdmin())->postJson('/pid-settings/pid4inst/check')->assertOk()
        ->assertJsonPath('comparisonBasis', 'count')->assertJsonPath('updateAvailable', true)
        ->assertJsonPath('sources.datacite.remoteCount', 0)->assertJsonPath('sources.datacite.syncedCount', null);
    Queue::fake();
    $this->postJson('/pid-settings/pid4inst/update')->assertOk();
    Queue::assertPushed(UpdatePidJob::class);
});

describe('checkStatus for ROR', function () {
    test('returns comparison data for ROR type', function () {
        Storage::put('ror/ror-affiliations.json', json_encode([
            'lastUpdated' => '2025-06-01T10:00:00Z',
            'data' => [],
            'total' => 100000,
        ]));

        Http::fake([
            'api.ror.org/v2/organizations*' => Http::response([
                'number_of_results' => 107542,
                'items' => [],
            ], 200),
        ]);

        PidSetting::firstOrCreate(
            ['type' => PidSetting::TYPE_ROR],
            [
                'display_name' => 'ROR (Research Organization Registry)',
                'is_active' => true,
                'is_elmo_active' => true,
            ]
        );

        actingAs(createAdmin())
            ->postJson('/pid-settings/ror/check')
            ->assertOk()
            ->assertJson([
                'type' => 'ror',
                'displayName' => 'ROR (Research Organization Registry)',
                'localCount' => 100000,
                'remoteCount' => 107542,
                'updateAvailable' => true,
                'lastUpdated' => '2025-06-01T10:00:00Z',
            ]);
    });

    test('returns 404 for unknown PID type', function () {
        actingAs(createAdmin())
            ->postJson('/pid-settings/unknown/check')
            ->assertStatus(404)
            ->assertJsonPath('error', "PID type 'unknown' not found");
    });

    test('returns 503 when remote API fails', function () {
        Storage::put('ror/ror-affiliations.json', json_encode([
            'lastUpdated' => '2025-06-01T10:00:00Z',
            'data' => [],
            'total' => 100000,
        ]));

        Http::fake([
            'api.ror.org/v2/organizations*' => Http::response('Service Unavailable', 503),
        ]);

        PidSetting::firstOrCreate(
            ['type' => PidSetting::TYPE_ROR],
            [
                'display_name' => 'ROR (Research Organization Registry)',
                'is_active' => true,
                'is_elmo_active' => true,
            ]
        );

        actingAs(createAdmin())
            ->postJson('/pid-settings/ror/check')
            ->assertStatus(503)
            ->assertJsonPath('error', 'Failed to check remote status: Failed to fetch from ROR API: HTTP 503');
    });
});

describe('triggerUpdate for ROR', function () {
    test('dispatches update job for ROR type', function () {
        Queue::fake();

        PidSetting::firstOrCreate(
            ['type' => PidSetting::TYPE_ROR],
            [
                'display_name' => 'ROR (Research Organization Registry)',
                'is_active' => true,
                'is_elmo_active' => true,
            ]
        );

        $response = actingAs(createAdmin())
            ->postJson('/pid-settings/ror/update')
            ->assertOk()
            ->assertJsonStructure(['jobId', 'type', 'displayName', 'message']);

        expect($response->json('type'))->toBe('ror');
        expect($response->json('displayName'))->toBe('ROR (Research Organization Registry)');

        Queue::assertPushed(UpdatePidJob::class, function ($job) {
            return true;
        });
    });

    test('denies non-admin users', function () {
        PidSetting::firstOrCreate(
            ['type' => PidSetting::TYPE_ROR],
            [
                'display_name' => 'ROR (Research Organization Registry)',
                'is_active' => true,
                'is_elmo_active' => true,
            ]
        );

        actingAs(User::factory()->beginner()->create())
            ->postJson('/pid-settings/ror/update')
            ->assertStatus(403);
    });

    test('returns 404 for non-existing PID type', function () {
        actingAs(createAdmin())
            ->postJson('/pid-settings/nonexistent/update')
            ->assertStatus(404)
            ->assertJsonPath('error', "PID type 'nonexistent' not found");
    });
});

describe('updateStatus', function () {
    test('completes older cached job results with published registry metadata', function (string $type) {
        $setting = new PidSetting(['type' => $type]);
        Storage::put($setting->getFilePath(), json_encode(['total' => 2, 'data' => [[], []], 'lastUpdated' => '2026-11-29T10:00:00Z']));
        $jobId = (string) Str::uuid();
        $cached = ['status' => 'completed', 'pidType' => $type, 'progress' => 'Done', 'completedAt' => '2026-12-01T10:00:00Z'];
        Cache::put(UpdatePidJob::getCacheKey($jobId), $cached);

        actingAs(createAdmin())->getJson("/pid-settings/update-status/{$jobId}")
            ->assertOk()->assertJson($cached + ['exists' => true, 'itemCount' => 2, 'lastUpdated' => '2026-11-29T10:00:00Z'])
            ->assertJsonMissingPath('serverCount')->assertJsonMissingPath('sourceCounts');
    })->with(['pid4inst', 'ror', 'raid']);

    test('returns the result captured by the PIDINST job including exclusions and a nullable content timestamp', function () {
        $jobId = (string) Str::uuid();
        $result = [
            'status' => 'completed', 'pidType' => 'pid4inst', 'progress' => 'Done',
            'exists' => true, 'itemCount' => 7, 'lastUpdated' => null, 'excludedCount' => 1,
            'exclusions' => [['id' => 'sensor', 'reasonCode' => 'invalid_record']], 'refreshPending' => true,
        ];
        Cache::put(UpdatePidJob::getCacheKey($jobId), $result);
        actingAs(createAdmin())->getJson("/pid-settings/update-status/{$jobId}")->assertOk()->assertExactJson($result);
    });

    test('returns job status from cache', function () {
        $jobId = Str::uuid()->toString();
        $cacheKey = UpdatePidJob::getCacheKey($jobId);

        Cache::put($cacheKey, [
            'status' => 'running',
            'pidType' => 'ror',
            'progress' => 'Downloading ROR data dump from Zenodo...',
            'startedAt' => now()->toIso8601String(),
        ], now()->addHour());

        actingAs(createAdmin())
            ->getJson("/pid-settings/update-status/{$jobId}")
            ->assertOk()
            ->assertJson([
                'status' => 'running',
                'pidType' => 'ror',
            ])->assertJsonMissingPath('itemCount');
    });

    test('returns 400 for invalid job ID format', function () {
        actingAs(createAdmin())
            ->getJson('/pid-settings/update-status/not-a-uuid')
            ->assertStatus(400)
            ->assertJsonPath('error', 'Invalid job ID format');
    });

    test('returns 404 for expired or missing job', function () {
        $jobId = Str::uuid()->toString();

        actingAs(createAdmin())
            ->getJson("/pid-settings/update-status/{$jobId}")
            ->assertStatus(404)
            ->assertJsonPath('error', 'Job not found or expired');
    });
});

describe('checkStatus for RAiD', function () {
    test('returns comparison data for RAiD type', function () {
        config([
            'raid.datacite_endpoint' => 'https://api.datacite.example.test',
            'raid.search_query' => 'client.client_type:raidRegistry OR identifiers.identifier:*raid.org.au*',
        ]);

        Storage::put('raid/raid-projects.json', json_encode([
            'lastUpdated' => '2026-06-25T10:00:00Z',
            'data' => [],
            'total' => 500,
        ]));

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

        PidSetting::firstOrCreate(
            ['type' => PidSetting::TYPE_RAID],
            [
                'display_name' => 'RAiD (Research Activity Identifier)',
                'is_active' => true,
                'is_elmo_active' => true,
            ]
        );

        actingAs(createAdmin())
            ->postJson('/pid-settings/raid/check')
            ->assertOk()
            ->assertJson([
                'type' => 'raid',
                'displayName' => 'RAiD (Research Activity Identifier)',
                'localCount' => 500,
                'remoteCount' => 570,
                'updateAvailable' => true,
                'lastUpdated' => '2026-06-25T10:00:00Z',
            ]);
    });
});

describe('triggerUpdate for RAiD', function () {
    test('dispatches update job for RAiD type', function () {
        Queue::fake();

        PidSetting::firstOrCreate(
            ['type' => PidSetting::TYPE_RAID],
            [
                'display_name' => 'RAiD (Research Activity Identifier)',
                'is_active' => true,
                'is_elmo_active' => true,
            ]
        );

        $response = actingAs(createAdmin())
            ->postJson('/pid-settings/raid/update')
            ->assertOk()
            ->assertJsonStructure(['jobId', 'type', 'displayName', 'message']);

        expect($response->json('type'))->toBe('raid');
        expect($response->json('displayName'))->toBe('RAiD (Research Activity Identifier)');

        Queue::assertPushed(UpdatePidJob::class);
    });
});

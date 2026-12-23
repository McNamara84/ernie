<?php

declare(strict_types=1);

use App\Models\LandingPage;
use App\Models\Resource;
use App\Models\User;
use App\Providers\TestingServiceProvider;
use App\Services\Assistance\AssistantRegistrar;
use App\Services\DataCiteMemberApiClient;
use App\Services\DataCiteRegistrationService;
use App\Services\DataCiteRequestLimiter;
use App\Services\DataCiteServiceInterface;
use App\Services\FakeDataCiteRegistrationService;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Queue;

covers(TestingServiceProvider::class, DataCiteRegistrationService::class, DataCiteMemberApiClient::class);

beforeEach(function (): void {
    Http::preventStrayRequests();
    config([
        'datacite.test.username' => '', 'datacite.test.password' => '',
        'datacite.test.endpoint' => 'https://api.test.datacite.org',
        'datacite.test.prefixes' => ['10.83279'],
        'datacite.production.username' => '', 'datacite.production.password' => '',
        'datacite.production.endpoint' => 'https://api.datacite.org',
        'datacite.production.prefixes' => ['10.5880'],
        'datacite.production.igsn_prefix' => '10.60510',
        'datacite.production.igsn_username' => '', 'datacite.production.igsn_password' => '',
    ]);
});

function dataCiteRegistrationWithoutCredentials(bool $testMode): DataCiteRegistrationService
{
    return new DataCiteRegistrationService(new DataCiteMemberApiClient(app(DataCiteRequestLimiter::class), $testMode));
}

it('binds the fake DataCite service for missing credentials only in local and testing environments', function (string $environment, bool $testMode, string $expected): void {
    config(['datacite.test_mode' => $testMode]);
    app()['env'] = $environment;

    expect(app(DataCiteRegistrationService::class))->toBeInstanceOf($expected)
        ->and(app(DataCiteServiceInterface::class))->toBeInstanceOf($expected);
})->with([
    'testing' => ['testing', true, FakeDataCiteRegistrationService::class],
    'local' => ['local', true, FakeDataCiteRegistrationService::class],
    'local in production mode' => ['local', false, FakeDataCiteRegistrationService::class],
    'production in test mode' => ['production', true, DataCiteRegistrationService::class],
    'production in production mode' => ['production', false, DataCiteRegistrationService::class],
    'staging' => ['staging', true, DataCiteRegistrationService::class],
]);

it('boots every assistant without credentials and without reporting an error', function (bool $testMode): void {
    // Each Artisan process of the scheduler does this, although it never calls DataCite.
    config(['datacite.test_mode' => $testMode]);
    app()['env'] = 'production';
    Log::spy();

    $registrar = new AssistantRegistrar;
    $registrar->discoverModules(base_path('modules/assistants'));

    expect(app(DataCiteServiceInterface::class))->toBeInstanceOf(DataCiteRegistrationService::class)
        ->and($registrar->getAll())->toHaveCount(count(glob(base_path('modules/assistants/*/manifest.json')) ?: []));
    Log::shouldNotHaveReceived('warning');
    Log::shouldNotHaveReceived('error');
})->with(['test mode' => true, 'production mode' => false]);

it('refuses DOI registration without credentials before publishing the landing page or sending a request', function (bool $testMode, string $prefix, string $message): void {
    $resource = Resource::factory()->create(['doi' => null]);
    LandingPage::factory()->for($resource)->create(['is_published' => false]);

    expect(fn () => dataCiteRegistrationWithoutCredentials($testMode)->registerDoi($resource, $prefix))
        ->toThrow(RuntimeException::class, $message);

    expect($resource->fresh()->doi)->toBeNull()
        ->and($resource->landingPage()->sole()->is_published)->toBeFalse();
    Http::assertNothingSent();
})->with([
    'test mode' => [true, '10.83279', 'DataCite test credentials are not configured.'],
    'production mode' => [false, '10.5880', 'DataCite production credentials are not configured.'],
]);

it('refuses IGSN registration without the credentials of the account that registers it', function (bool $testMode, string $message): void {
    // The regular production account alone must not satisfy an IGSN registration.
    config(['datacite.production.username' => 'PROD.USER', 'datacite.production.password' => 'prod-password']);
    $resource = Resource::factory()->create(['doi' => '10.60510/ERNIE-CREDENTIALS']);
    LandingPage::factory()->for($resource)->create(['is_published' => false]);

    expect(fn () => dataCiteRegistrationWithoutCredentials($testMode)->registerIgsn($resource))
        ->toThrow(RuntimeException::class, $message);

    expect($resource->landingPage()->sole()->is_published)->toBeFalse();
    Http::assertNothingSent();
})->with([
    'test mode' => [true, 'DataCite test credentials are not configured.'],
    'production IGSN account' => [false, 'DataCite production IGSN credentials are not configured.'],
]);

it('refuses metadata and landing page URL updates without credentials before sending a request', function (string $operation): void {
    $resource = Resource::factory()->create(['doi' => '10.5880/ernie-credentials']);
    LandingPage::factory()->for($resource)->create(['is_published' => true]);
    $service = dataCiteRegistrationWithoutCredentials(false);

    $update = match ($operation) {
        'metadata' => fn () => $service->updateMetadata($resource),
        'landing page URL' => fn () => $service->updateLandingPageUrl(
            '10.5880/ernie-credentials',
            'https://ernie.example/datasets/'.$resource->id,
        ),
    };

    expect($update)->toThrow(RuntimeException::class, 'DataCite production credentials are not configured.');
    Http::assertNothingSent();
})->with(['metadata', 'landing page URL']);

it('refuses every direct client write without credentials before any verification read or write callback', function (bool $testMode, string $write, string $message): void {
    $client = new DataCiteMemberApiClient(app(DataCiteRequestLimiter::class), $testMode);
    $callbacks = 0;
    $beforeWrite = function () use (&$callbacks): void {
        $callbacks++;
    };

    $send = match ($write) {
        'create' => fn () => $client->createDoi(['data' => ['type' => 'dois', 'attributes' => ['doi' => '10.83279/ernie-direct']]], beforeWrite: $beforeWrite),
        'update' => fn () => $client->updateDoi('10.83279/ernie-direct', ['data' => ['type' => 'dois', 'id' => '10.83279/ernie-direct', 'attributes' => []]], beforeWrite: $beforeWrite),
        'landing page URL' => fn () => $client->updateLandingPageUrl('10.60510/ernie-sample', 'https://ernie.example/igsns/1'),
    };

    expect($send)->toThrow(RuntimeException::class, $message);
    expect($callbacks)->toBe(0);
    Http::assertNothingSent();
})->with([
    'test DOI creation' => [true, 'create', 'DataCite test credentials are not configured.'],
    'test DOI update' => [true, 'update', 'DataCite test credentials are not configured.'],
    'production DOI update' => [false, 'update', 'DataCite production credentials are not configured.'],
    'production IGSN landing page URL' => [false, 'landing page URL', 'DataCite production IGSN credentials are not configured.'],
]);

it('answers a production DOI registration without credentials with a clear error and leaves the landing page unpublished', function (): void {
    Queue::fake();
    config(['datacite.test_mode' => false]);
    $curator = User::factory()->curator()->create();
    $resource = Resource::factory()->create(['doi' => null]);
    LandingPage::factory()->for($resource)->create(['is_published' => false]);

    // Laravel skips its forgery check only while APP_ENV is "testing".
    $this->withoutMiddleware(PreventRequestForgery::class);
    app()['env'] = 'production';

    try {
        $this->actingAs($curator)
            ->postJson(route('resources.publish-doi', $resource), ['prefix' => '10.5880', 'confirm_publication' => true])
            ->assertStatus(422)
            ->assertJsonPath('error', 'Registration failed')
            ->assertJsonPath('message', 'DataCite production credentials are not configured. Please set DATACITE_USERNAME and DATACITE_PASSWORD.');
    } finally {
        // The production request installs a process-wide Symfony host list.
        Request::setTrustedHosts([]);
    }

    expect($resource->fresh()->doi)->toBeNull()
        ->and($resource->landingPage()->sole()->is_published)->toBeFalse()
        ->and($resource->registrationEvidence()->count())->toBe(0);
    Http::assertNothingSent();
});

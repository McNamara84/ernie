<?php

declare(strict_types=1);

namespace App\Providers;

use App\Services\DataCiteMemberApiClient;
use App\Services\DataCiteRegistrationService;
use App\Services\DataCiteServiceInterface;
use App\Services\FakeDataCiteRegistrationService;
use Illuminate\Foundation\Application;
use Illuminate\Support\ServiceProvider;

/**
 * Binds the fake DataCite service for browser tests without HTTP mocking.
 *
 * The provider is registered in every environment, but the fake is only
 * allowed where Playwright runs: APP_ENV=testing (CI and the artisan-served
 * stack) and APP_ENV=local (the development stack and its Playwright
 * overlay), each with empty DataCite credentials. Production and staging
 * always get the real service, which refuses to register without
 * credentials instead of minting fake DOIs and publishing landing pages.
 */
class TestingServiceProvider extends ServiceProvider
{
    /**
     * Environments in which missing DataCite credentials select the fake.
     *
     * @var list<string>
     */
    public const FAKE_DATACITE_ENVIRONMENTS = ['local', 'testing'];

    /**
     * Register services.
     */
    public function register(): void
    {
        // Bind fake DataCite service with deferred resolution
        // This allows the config to be fully loaded before checking credentials
        $this->app->bind(DataCiteRegistrationService::class, function ($app) {
            // Only use fake service if credentials are missing (E2E test scenario)
            // Pest tests set credentials explicitly and use Http::fake() instead
            $shouldUseFake = $this->shouldUseFakeDataCiteService($app);

            if ($shouldUseFake) {
                return new FakeDataCiteRegistrationService;
            }

            return new DataCiteRegistrationService($app->make(DataCiteMemberApiClient::class));
        });

        // Also bind the interface to the same resolution logic
        $this->app->bind(DataCiteServiceInterface::class, function ($app) {
            return $app->make(DataCiteRegistrationService::class);
        });
    }

    /**
     * Determine if fake DataCite service should be used based on missing credentials
     *
     * @param  Application  $app
     */
    private function shouldUseFakeDataCiteService($app): bool
    {
        // A misconfigured production must fail loudly, never fake a registration.
        if (! $app->environment(self::FAKE_DATACITE_ENVIRONMENTS)) {
            return false;
        }

        // Use fake service if credentials are missing (E2E test scenario)
        $testMode = (bool) $app['config']->get('datacite.test_mode', true);

        if ($testMode) {
            $username = $app['config']->get('datacite.test.username');
            $password = $app['config']->get('datacite.test.password');
        } else {
            $username = $app['config']->get('datacite.production.username');
            $password = $app['config']->get('datacite.production.password');
        }

        return empty($username) || empty($password);
    }

    /**
     * Bootstrap services.
     */
    public function boot(): void
    {
        //
    }
}

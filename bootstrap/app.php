<?php

use App\Console\Kernel as ConsoleKernel;
use App\Http\Middleware\EnsureTestEnvironment;
use App\Http\Middleware\EnsureValidErnieApiKey;
use App\Http\Middleware\HandleAppearance;
use App\Http\Middleware\HandleInertiaRequests;
use App\Http\Middleware\LogUserActivity;
use App\Http\Middleware\RecordCounterUsage;
use App\Http\Middleware\TrackLastSeenMiddleware;
use App\Http\Middleware\ValidateAccountSession;
use App\Http\Requests\IndexIgsnsRequest;
use App\Services\PortalFilterService;
use Illuminate\Auth\Middleware\Authorize;
use Illuminate\Contracts\Auth\Middleware\AuthenticatesRequests;
use Illuminate\Contracts\Console\Kernel as ConsoleKernelContract;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Middleware\AddLinkHeadersForPreloadedAssets;
use Illuminate\Http\Request;

return Application::configure(basePath: dirname(__DIR__))
    ->withSingletons([
        ConsoleKernelContract::class => ConsoleKernel::class,
    ])
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware) {
        // The direct Playwright server receives per-test client addresses over loopback.
        if (PHP_SAPI === 'cli-server' && getenv('APP_ENV') === 'testing') {
            $middleware->trustProxies(at: ['127.0.0.1', '::1'], headers: Request::HEADER_X_FORWARDED_FOR);
        }

        $middleware->trustHosts(at: static fn (): array => [
            '^'.preg_quote((string) parse_url((string) config('app.url'), PHP_URL_HOST), '/').'$',
        ], subdomains: false);
        $middleware->encryptCookies(except: [
            'appearance',
            'sidebar_state',
            PortalFilterService::PAGE_SIZE_COOKIE,
            IndexIgsnsRequest::PAGE_SIZE_COOKIE,
        ]);
        $middleware->trimStrings(except: ['body_markdown']);

        $middleware->alias([
            'ernie.api-key' => EnsureValidErnieApiKey::class,
            'ensure.test-environment' => EnsureTestEnvironment::class,
            // Note: 'can.manage.users' middleware has been replaced by Gate-based authorization
            // Use Route::middleware(['can:access-administration']) or ['can:manage-users'] instead
        ]);

        // CSRF token validation - using standard Laravel middleware
        $middleware->preventRequestForgery(except: [
            'oai-pmh', // OAI-PMH harvesting endpoint (harvesters send POST without CSRF tokens)
        ]);

        $middleware->web(prepend: [RecordCounterUsage::class], append: [
            ValidateAccountSession::class,
            HandleAppearance::class,
            HandleInertiaRequests::class,
            AddLinkHeadersForPreloadedAssets::class,
            TrackLastSeenMiddleware::class,
            LogUserActivity::class,
        ]);
        $middleware->prependToPriorityList(before: AuthenticatesRequests::class, prepend: ValidateAccountSession::class);
        $middleware->appendToPriorityList(after: Authorize::class, append: LogUserActivity::class);
    })
    ->withExceptions(function (Exceptions $exceptions) {
        //
    })->create();

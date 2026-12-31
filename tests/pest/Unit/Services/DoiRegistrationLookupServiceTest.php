<?php

declare(strict_types=1);

use App\Enums\DoiRegistrationStatus;
use App\Services\DoiRegistrationLookupService;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

covers(DoiRegistrationLookupService::class);

beforeEach(fn () => Http::preventStrayRequests());

it('reads the registration status from the response of doi.org', function (mixed $body, int $httpStatus, DoiRegistrationStatus $expected): void {
    Http::fake(['doi.org/api/handles/*' => Http::response($body, $httpStatus)]);

    expect(app(DoiRegistrationLookupService::class)->status('10.5880/gfz.1.4.2016.001'))->toBe($expected);
})->with([
    'registered with a URL' => [['responseCode' => 1, 'values' => [['type' => 'URL']]], 200, DoiRegistrationStatus::REGISTERED],
    'registered without a URL' => [['responseCode' => 200, 'values' => []], 200, DoiRegistrationStatus::REGISTERED],
    'not registered' => [['responseCode' => 100], 404, DoiRegistrationStatus::NOT_REGISTERED],
    '404 that does not come from the Handle API' => ['<html>Not found</html>', 404, DoiRegistrationStatus::UNKNOWN],
    'server error' => [['responseCode' => 2], 500, DoiRegistrationStatus::UNKNOWN],
    'rate limit' => ['Too many requests', 429, DoiRegistrationStatus::UNKNOWN],
    'unreadable success' => ['<html>Maintenance</html>', 200, DoiRegistrationStatus::UNKNOWN],
]);

it('reports an unknown status if doi.org cannot be reached', function (): void {
    Http::fake(fn () => throw new ConnectionException('Connection timed out'));

    expect(app(DoiRegistrationLookupService::class)->status('10.5880/gfz.1.4.2016.001'))->toBe(DoiRegistrationStatus::UNKNOWN);
});

it('asks for the bare, encoded DOI', function (): void {
    Http::fake(['doi.org/api/handles/*' => Http::response(['responseCode' => 100], 404)]);

    app(DoiRegistrationLookupService::class)->status(' https://doi.org/10.5880/CL(s);2:3 ');

    Http::assertSent(fn (Request $request): bool => $request->url() === 'https://doi.org/api/handles/10.5880%2Fcl%28s%29%3B2%3A3?type=URL');
});

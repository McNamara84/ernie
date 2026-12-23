<?php

declare(strict_types=1);

use App\Http\Controllers\RobotsTxtController;

beforeEach(function (): void {
    config(['app.url' => 'https://dataservices.example.org', 'sitemap.enabled' => true]);
});

it('serves the crawler rules unchanged and ends with the Sitemap line', function (): void {
    $rules = rtrim(str_replace("\r\n", "\n", (string) file_get_contents(resource_path(RobotsTxtController::RULES_FILE))));

    $response = $this->get('/robots.txt');

    $response->assertOk()
        ->assertHeader('Content-Type', 'text/plain; charset=UTF-8')
        ->assertHeader('X-Content-Type-Options', 'nosniff');

    expect($response->getContent())->toBe($rules."\n\nSitemap: https://dataservices.example.org/sitemap.xml\n")
        // The existing rules are kept until the crawler policy of #1420 is decided.
        ->and($response->getContent())->toContain("User-agent: GPTBot\nDisallow: /portal\nDisallow: /10.")
        ->toContain("User-agent: *\nAllow: /oai-pmh\nDisallow:");
});

it('takes the host of the Sitemap line from APP_URL, not from the request', function (): void {
    // The request goes to localhost; only APP_URL names dataservices.gfz.de.
    config(['app.url' => 'https://dataservices.gfz.de/']);

    $content = (string) $this->get('/robots.txt')->assertOk()->getContent();

    expect($content)->toEndWith("Sitemap: https://dataservices.gfz.de/sitemap.xml\n")
        ->not->toContain('localhost');
});

it('omits the Sitemap line when the sitemap is disabled', function (): void {
    config(['sitemap.enabled' => false]);

    $content = (string) $this->get('/robots.txt')->getContent();

    expect($content)->not->toContain('Sitemap:')
        ->and($content)->toContain('User-agent: *');
});

it('is public, cacheable and sets no cookies', function (): void {
    $response = $this->get('/robots.txt');

    expect((string) $response->headers->get('Cache-Control'))->toContain('public')->toContain('max-age=3600')
        ->and($response->headers->getCookies())->toBe([]);

    $this->get('/robots.txt', ['If-None-Match' => (string) $response->headers->get('ETag')])->assertStatus(304);
});

it('is no longer shipped as a static file that would bypass the route', function (): void {
    expect(file_exists(public_path('robots.txt')))->toBeFalse()
        ->and(file_exists(resource_path(RobotsTxtController::RULES_FILE)))->toBeTrue();
});

<?php

declare(strict_types=1);

use App\Enums\CacheKey;
use App\Enums\SitemapCategory;
use Symfony\Component\Yaml\Yaml;

it('distinguishes static pages from landing page categories', function (): void {
    expect(SitemapCategory::STATIC->isLandingPageCategory())->toBeFalse()
        ->and(SitemapCategory::DOI->isLandingPageCategory())->toBeTrue()
        ->and(SitemapCategory::IGSN->isLandingPageCategory())->toBeTrue()
        ->and(array_map(static fn (SitemapCategory $category): string => $category->value, SitemapCategory::cases()))
        ->toBe(['static', 'doi', 'igsn']);
});

it('caches sitemaps for the configured period under their own tag', function (): void {
    config(['sitemap.cache_ttl' => 900]);
    expect(CacheKey::SITEMAP->ttl())->toBe(900)
        ->and(CacheKey::SITEMAP->tags())->toBe(['sitemaps'])
        ->and(CacheKey::SITEMAP->key('doi-1'))->toBe('sitemap:v1:doi-1');

    config(['sitemap.cache_ttl' => -5]);
    expect(CacheKey::SITEMAP->ttl())->toBe(0);
});

it('documents the defaults in the example environment', function (string $exampleFile): void {
    $example = str_replace("\r\n", "\n", (string) file_get_contents(base_path($exampleFile)));

    expect($example)->toContain("SITEMAP_ENABLED=true\n")
        ->toContain("SITEMAP_CACHE_TTL=3600\n")
        ->toContain("SITEMAP_URLS_PER_FILE=50000\n")
        ->and((require base_path('config/sitemap.php'))['max_bytes'])->toBe(50 * 1024 * 1024);
})->with(['.env.example', '.env.docker.example']);

it('documents the sitemap rate limit for the Docker environment', function (): void {
    expect((string) file_get_contents(base_path('.env.docker.example')))
        ->toContain('BOT_PROTECTION_PUBLIC_SITEMAP_PER_MINUTE=30');
});

it('forwards the sitemap settings to the web application', function (string $composeFile): void {
    $compose = Yaml::parseFile(base_path($composeFile));

    expect($compose['services']['app']['environment'])
        ->toContain('SITEMAP_ENABLED=${SITEMAP_ENABLED:-true}')
        ->toContain('SITEMAP_CACHE_TTL=${SITEMAP_CACHE_TTL:-3600}')
        ->toContain('SITEMAP_URLS_PER_FILE=${SITEMAP_URLS_PER_FILE:-50000}')
        ->toContain('BOT_PROTECTION_PUBLIC_SITEMAP_PER_MINUTE=${BOT_PROTECTION_PUBLIC_SITEMAP_PER_MINUTE:-30}');
})->with(['docker-compose.dev.yml', 'docker-compose.stage.yml', 'docker-compose.prod.yml']);

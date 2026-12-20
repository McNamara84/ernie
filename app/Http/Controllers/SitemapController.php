<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\SitemapCategory;
use App\Services\Sitemap\SitemapService;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Serves the sitemap index (/sitemap.xml) and its files (/sitemaps/{category}-{page}.xml).
 */
final class SitemapController extends Controller
{
    public function __construct(
        private readonly SitemapService $sitemaps,
    ) {}

    public function index(Request $request): Response
    {
        abort_unless($this->sitemaps->isEnabled(), Response::HTTP_NOT_FOUND);

        return $this->respond($request, $this->sitemaps->index());
    }

    public function show(Request $request, string $category, string $page): Response
    {
        abort_unless($this->sitemaps->isEnabled(), Response::HTTP_NOT_FOUND);

        $sitemapCategory = SitemapCategory::tryFrom($category);
        abort_if($sitemapCategory === null, Response::HTTP_NOT_FOUND);

        $xml = $this->sitemaps->document($sitemapCategory, (int) $page);
        abort_if($xml === null, Response::HTTP_NOT_FOUND);

        return $this->respond($request, $xml);
    }

    private function respond(Request $request, string $xml): Response
    {
        $response = response($xml, Response::HTTP_OK, [
            'Content-Type' => 'application/xml; charset=UTF-8',
            'X-Content-Type-Options' => 'nosniff',
            // The sitemap is for crawlers; it should not appear in search results itself.
            'X-Robots-Tag' => 'noindex',
        ]);
        // Never longer than the server keeps this generation, so clients see changes within the cache period.
        $response->setPublic()->setMaxAge($this->sitemaps->freshnessSeconds());
        $response->setEtag(hash('sha256', $xml));
        $response->isNotModified($request);

        return $response;
    }
}

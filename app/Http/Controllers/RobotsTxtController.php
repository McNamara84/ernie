<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\Sitemap\SitemapService;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Serves /robots.txt: the crawler rules from resources/robots/robots.txt plus
 * the Sitemap line, whose host comes from APP_URL.
 */
final class RobotsTxtController extends Controller
{
    public const string RULES_FILE = 'robots/robots.txt';

    private const int MAX_AGE_SECONDS = 3600;

    public function __invoke(Request $request, SitemapService $sitemaps): Response
    {
        $path = resource_path(self::RULES_FILE);
        $rules = is_readable($path) ? (string) file_get_contents($path) : '';
        $content = rtrim(str_replace("\r\n", "\n", $rules))."\n";

        if ($sitemaps->isEnabled()) {
            $content .= "\nSitemap: {$sitemaps->indexUrl()}\n";
        }

        $response = response($content, Response::HTTP_OK, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'X-Content-Type-Options' => 'nosniff',
        ]);
        $response->setPublic()->setMaxAge(self::MAX_AGE_SECONDS);
        $response->setEtag(hash('sha256', $content));
        $response->isNotModified($request);

        return $response;
    }
}

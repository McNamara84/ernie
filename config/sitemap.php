<?php

declare(strict_types=1);

return [
    /*
    |--------------------------------------------------------------------------
    | Sitemap for public landing pages
    |--------------------------------------------------------------------------
    |
    | /sitemap.xml lists every published Resource and IGSN landing page and the
    | public static pages, so that search engines find them without following
    | links. When disabled, the sitemap routes return HTTP 404 and robots.txt
    | omits its Sitemap line (useful for test and stage instances).
    |
    */

    'enabled' => (bool) env('SITEMAP_ENABLED', true),

    // Seconds until a publication, change or depublication is reflected.
    'cache_ttl' => (int) env('SITEMAP_CACHE_TTL', 3600),

    // The sitemaps protocol allows at most 50,000 URLs per file.
    'urls_per_file' => (int) env('SITEMAP_URLS_PER_FILE', 50000),

    // The sitemaps protocol allows at most 50 MB (uncompressed) per file.
    // Files are split before they would exceed this size.
    'max_bytes' => 50 * 1024 * 1024,
];

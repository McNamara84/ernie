<?php

declare(strict_types=1);

namespace App\Enums;

/**
 * The groups of URLs that get their own sitemap files.
 */
enum SitemapCategory: string
{
    case STATIC = 'static';
    case DOI = 'doi';
    case IGSN = 'igsn';

    public function isLandingPageCategory(): bool
    {
        return $this !== self::STATIC;
    }
}

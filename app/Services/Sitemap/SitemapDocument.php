<?php

declare(strict_types=1);

namespace App\Services\Sitemap;

use Stringable;

/**
 * A rendered sitemap document and the seconds that HTTP caches may keep it:
 * the remaining lifetime of the generation it was rendered from.
 */
final readonly class SitemapDocument implements Stringable
{
    public function __construct(
        public string $xml,
        public int $maxAge,
    ) {}

    public function __toString(): string
    {
        return $this->xml;
    }
}

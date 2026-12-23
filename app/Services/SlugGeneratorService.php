<?php

declare(strict_types=1);

namespace App\Services;

use Illuminate\Support\Str;

/**
 * Generates the URL slug of a landing page from the main title of its resource.
 */
class SlugGeneratorService
{
    /**
     * Default minimum length before truncation at a word boundary.
     */
    private const DEFAULT_MIN_LENGTH = 40;

    /**
     * Generate an ASCII slug that ends at the first word boundary after $minLength.
     */
    public function generateFromTitle(string $title, int $minLength = self::DEFAULT_MIN_LENGTH): string
    {
        // "de" writes umlauts as ae, oe and ue. The empty dictionary drops "@" instead of writing "at".
        $slug = Str::slug($title, '-', 'de', []);

        if ($slug === '') {
            return 'dataset';
        }

        $boundary = strlen($slug) > $minLength ? strpos($slug, '-', $minLength) : false;

        return $boundary === false ? $slug : substr($slug, 0, $boundary);
    }
}

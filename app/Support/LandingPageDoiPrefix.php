<?php

declare(strict_types=1);

namespace App\Support;

/**
 * The DOI part of a public landing page URL (/{doi}/{slug}) that the landing
 * page controller accepts. Shared so that the sitemap lists only URLs that
 * the controller serves.
 */
final class LandingPageDoiPrefix
{
    /**
     * Each segment after the prefix starts with a letter, digit, underscore or
     * hyphen, so empty segments and segments starting with a dot are rejected.
     */
    public const string PATTERN = '/^10\.[0-9]+\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*(\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*)*$/';

    /** Consecutive slashes or a dot next to a slash. */
    public static function hasMalformedBoundary(string $doiPrefix): bool
    {
        return str_contains($doiPrefix, '//')
            || str_contains($doiPrefix, '/.')
            || str_contains($doiPrefix, './');
    }

    public static function isValid(string $doiPrefix): bool
    {
        return ! self::hasMalformedBoundary($doiPrefix) && preg_match(self::PATTERN, $doiPrefix) === 1;
    }
}

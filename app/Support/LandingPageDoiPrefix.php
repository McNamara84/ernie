<?php

declare(strict_types=1);

namespace App\Support;

/**
 * The DOI part of a public landing page URL (/{doi}/{slug}) that ERNIE serves.
 * Shared by the routes, the landing page controller, the sitemap and the DOI
 * validation, so that ERNIE accepts and lists only DOIs that it can serve.
 */
final class LandingPageDoiPrefix
{
    /**
     * Characters that a URL path may contain unencoded (RFC 3986) and square
     * brackets, for use in a character class. This includes everything that
     * DataCite registers. The parentheses are escaped because the Symfony
     * route compiler rewrites unescaped ones, even in a character class.
     */
    private const string CHARACTERS = '-A-Za-z0-9_~!$&\'\(\)*+,;=:@\[\]';

    private const string PREFIX = '10\.[0-9]+(?:\.[0-9]+)*';

    /** Route constraint. Malformed slash and dot boundaries are left to isValid(). */
    public const string ROUTE_PATTERN = self::PREFIX.'/['.self::CHARACTERS.'./]+';

    /**
     * Each segment after the prefix starts with a character other than a dot,
     * so empty segments and segments starting with a dot are rejected.
     */
    public const string PATTERN = '#^'.self::PREFIX.'(?:/['.self::CHARACTERS.']['.self::CHARACTERS.'.]*)+$#D';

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

    /** The DOI as it appears in a URL path. Only characters that a path cannot contain are percent-encoded. */
    public static function toPath(string $doiPrefix): string
    {
        return preg_replace_callback(
            '#[^-A-Za-z0-9._~!$&\'()*+,;=:@/]#',
            static fn (array $match): string => rawurlencode($match[0]),
            $doiPrefix,
        ) ?? $doiPrefix;
    }
}

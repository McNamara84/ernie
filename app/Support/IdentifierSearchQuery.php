<?php

declare(strict_types=1);

namespace App\Support;

/** Reduces an identifier that was entered as a link or with a label to the stored form. */
final class IdentifierSearchQuery
{
    private const string PREFIX_PATTERN = '~^(?:(?:https?://)?(?:(?:www\.|dx\.)?doi\.org|(?:www\.)?igsn\.org|hdl\.handle\.net)/|(?:doi|igsn):)\s*~i';

    /** A query that consists only of a prefix stays as it is, because an empty query would match everything. */
    public static function withoutPrefix(string $query): string
    {
        $query = trim($query);
        $identifier = $query;
        $isLink = false;

        // Labels can precede a link, and IGSN links can contain a complete DOI.
        while (preg_match(self::PREFIX_PATTERN, $identifier, $matches) === 1) {
            $identifier = substr($identifier, strlen($matches[0]));
            $isLink = $isLink || str_ends_with(rtrim($matches[0]), '/');
        }

        if ($isLink) {
            $decoded = rawurldecode($identifier);
            $identifier = mb_check_encoding($decoded, 'UTF-8') ? $decoded : $identifier;
        }

        return $identifier === '' ? $query : $identifier;
    }

    /**
     * Produce identity aliases for common IGSN representations.
     *
     * @param  string  $identifier  Query without link or label prefix.
     * @return list<string> Lower-case variants suitable for exact or wildcard comparisons.
     */
    public static function identityVariants(string $identifier, bool $allowWildcard = false): array
    {
        $variants = [$identifier];

        // Whitespace cannot occur in an IGSN alias, but it is valid in an
        // exact alternate identifier such as a local sample name.
        if (preg_match('/\s/', $identifier) === 1) {
            return array_map(strtolower(...), $variants);
        }

        $suffixPattern = $allowWildcard
            ? '[A-Za-z0-9*][A-Za-z0-9._*-]*'
            : '[A-Za-z0-9][A-Za-z0-9._-]*';

        if (preg_match('#^10273/('.$suffixPattern.')$#i', $identifier, $matches) === 1) {
            if (str_replace('*', '', $matches[1]) !== '') {
                $variants[] = $matches[1];
            }
            $variants[] = '10.60510/'.$matches[1];
        } elseif (preg_match('#^10\.60510/('.$suffixPattern.')$#i', $identifier, $matches) === 1) {
            if (str_replace('*', '', $matches[1]) !== '') {
                $variants[] = $matches[1];
            }
            $variants[] = '10273/'.$matches[1];
        } elseif (preg_match('/^(?=[A-Za-z0-9._-]*\d)[A-Za-z0-9][A-Za-z0-9._-]{4,}$/', $identifier) === 1) {
            $variants[] = '10273/'.$identifier;
            $variants[] = '10.60510/'.$identifier;
        }

        return array_values(array_unique(array_map(strtolower(...), $variants)));
    }
}

<?php

declare(strict_types=1);

namespace App\Support;

use App\Support\Identifiers\IdentifierChecksum;

/**
 * Shared ORCID normalization and offline validation.
 *
 * Centralizes ORCID URL stripping, format validation, and ISO 7064 MOD 11-2
 * checksum verification (delegated to {@see IdentifierChecksum}) so every
 * consumer uses the same logic.
 */
final class OrcidNormalizer
{
    /**
     * Known ORCID URL prefixes (checked case-insensitively).
     *
     * @var list<string>
     */
    private const PREFIXES = [
        'https://orcid.org/',
        'http://orcid.org/',
        'https://www.orcid.org/',
        'http://www.orcid.org/',
        'orcid.org/',
        'www.orcid.org/',
    ];

    /**
     * Bare ORCID pattern: XXXX-XXXX-XXXX-XXXY where Y is 0-9 or X.
     */
    private const PATTERN = '/^\d{4}-\d{4}-\d{4}-\d{3}[\dxX]$/i';

    /**
     * Strip any known ORCID URL prefix, returning the bare ID.
     *
     * Examples:
     *  - "https://orcid.org/0000-0002-1825-0097"  → "0000-0002-1825-0097"
     *  - "https://www.orcid.org/0000-0002-1825-0097" → "0000-0002-1825-0097"
     *  - "orcid.org/0000-0002-1825-0097" → "0000-0002-1825-0097"
     *  - "0000-0002-1825-0097" → "0000-0002-1825-0097"
     */
    public static function extractBareId(string $orcid): string
    {
        $normalized = trim($orcid);

        foreach (self::PREFIXES as $prefix) {
            if (stripos($normalized, $prefix) === 0) {
                return substr($normalized, strlen($prefix));
            }
        }

        return $normalized;
    }

    /**
     * Normalize an ORCID value to a canonical full URL (https://orcid.org/...).
     */
    public static function toUrl(string $orcid): string
    {
        return 'https://orcid.org/'.self::extractBareId($orcid);
    }

    /**
     * Validate the bare ORCID format (XXXX-XXXX-XXXX-XXXY).
     */
    public static function isValidFormat(string $orcid): bool
    {
        return (bool) preg_match(self::PATTERN, self::extractBareId($orcid));
    }

    /**
     * Validate the ISO 7064 MOD 11-2 checksum.
     *
     * Accepts both bare IDs and full URLs. The checksum itself is computed by
     * the shared identifier adapter, so ORCID and ISNI use the same algorithm.
     *
     * @see https://support.orcid.org/hc/en-us/articles/360006897674-Structure-of-the-ORCID-Identifier
     */
    public static function isValidChecksum(string $orcid): bool
    {
        return IdentifierChecksum::check('ORCID', $orcid)->isValid();
    }

    /**
     * Full offline validation: format + checksum.
     *
     * Accepts both bare IDs and full URLs.
     */
    public static function isValid(string $orcid): bool
    {
        return self::isValidFormat($orcid) && self::isValidChecksum($orcid);
    }
}

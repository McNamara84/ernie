<?php

declare(strict_types=1);

namespace App\Support\Identifiers;

use App\Support\OrcidNormalizer;

/**
 * Reduces the identifier forms ERNIE accepts (URLs, URNs, labelled prefixes,
 * grouped digits) to the bare core that a check-digit algorithm expects.
 *
 * Returns null for an input form it does not recognise. Callers must treat
 * null as "unchecked", never as invalid, so that values ERNIE accepts today
 * are never rejected only because of their notation.
 *
 * The recognised forms mirror resources/js/lib/identifier-type-detection.ts.
 */
final class IdentifierCore
{
    /** @var list<string> */
    private const ISBN_PREFIXES = [
        '~^urn:isbn:~i',
        '~^https?://isbn\.openedition\.org/~i',
        '~^https?://books\.openedition\.org/isbn/~i',
        '~^https?://(?:search\.|www\.)?worldcat\.org/isbn/~i',
        '~^isbn(?:-?1[03])?(?::\s*|\s+)~i',
    ];

    /** @var list<string> */
    private const ISSN_PREFIXES = [
        '~^urn:issn:~i',
        '~^https?://portal\.issn\.org/resource/issn(?:-l)?/~i',
        '~^https?://identifiers\.org/issn:~i',
        '~^https?://(?:search\.|www\.)?worldcat\.org/issn/~i',
        '~^(?:e-?issn|p-?issn|issn-l|lissn|issn)(?::\s*|\s+)~i',
    ];

    /** @var list<string> */
    private const EAN13_PREFIXES = [
        '~^urn:(?:ean13|gtin(?:-13)?):~i',
        '~^https?://identifiers\.org/ean13:~i',
        '~^(?:ean-?13|ean|gtin-?13)(?::\s*|\s+)~i',
    ];

    /** @var list<string> */
    private const UPC_PREFIXES = [
        '~^(?:upc-?a?|gtin-?12):?\s*~i',
    ];

    /** @var list<string> */
    private const ISNI_PREFIXES = [
        '~^(?:https?://)?(?:www\.)?isni\.org/(?:isni/)?~i',
        '~^isni(?::\s*|\s+)~i',
    ];

    /** Digits and X, optionally grouped by hyphens or spaces. */
    private const GROUPED_DIGITS_WITH_X = '~^[0-9X](?:[0-9X\- ]*[0-9X])?$~iD';

    /** Digits only, optionally grouped by hyphens or spaces. */
    private const GROUPED_DIGITS = '~^[0-9](?:[0-9\- ]*[0-9])?$~D';

    /** GS1 Digital Link carrying a GTIN-14 in the "01" application identifier. */
    private const GS1_DIGITAL_LINK = '~^https?://(?:[a-z0-9-]+\.)*gs1\.[a-z.]+/01/([0-9]{14})(?:[/?#].*)?$~iD';

    /**
     * Extract the bare core for a canonical type from {@see IdentifierChecksum::SUPPORTED_TYPES}.
     */
    public static function extract(string $type, string $value): ?string
    {
        $value = trim($value);

        if ($value === '') {
            return null;
        }

        return match ($type) {
            'ISBN' => self::grouped(self::stripPrefix($value, self::ISBN_PREFIXES), self::GROUPED_DIGITS_WITH_X),
            'ISSN', 'EISSN', 'LISSN' => self::issn($value),
            'EAN13' => self::ean13($value),
            'UPC' => self::upc($value),
            'ROR' => self::ror($value),
            'ISNI' => self::grouped(self::stripPrefix($value, self::ISNI_PREFIXES), self::GROUPED_DIGITS_WITH_X),
            'ORCID' => self::orcid($value),
            default => null,
        };
    }

    private static function issn(string $value): ?string
    {
        $value = (string) preg_replace('~\s*\((?:online|print)\)$~i', '', $value);

        return self::grouped(self::stripPrefix($value, self::ISSN_PREFIXES), self::GROUPED_DIGITS_WITH_X);
    }

    private static function ean13(string $value): ?string
    {
        if (preg_match(self::GS1_DIGITAL_LINK, $value, $match) === 1) {
            // A GTIN-13 is carried as a GTIN-14 with a leading zero; anything else is no EAN-13.
            return str_starts_with($match[1], '0') ? substr($match[1], 1) : null;
        }

        return self::grouped(self::stripPrefix($value, self::EAN13_PREFIXES), self::GROUPED_DIGITS);
    }

    private static function upc(string $value): ?string
    {
        $core = self::grouped(self::stripPrefix($value, self::UPC_PREFIXES), self::GROUPED_DIGITS);

        // Eight digits are a zero-suppressed UPC-E, which has no GTIN-12 check of its own.
        return $core !== null && strlen($core) === 8 ? null : $core;
    }

    private static function ror(string $value): ?string
    {
        $core = (string) preg_replace('~^(?:https?://)?(?:www\.)?ror\.org/~i', '', $value);
        $core = strtolower(rtrim($core, '/'));

        return preg_match('~^[0-9a-z]+$~D', $core) === 1 ? $core : null;
    }

    private static function orcid(string $value): ?string
    {
        $bare = OrcidNormalizer::extractBareId($value);

        // Hyphens only: OrcidNormalizer has never accepted space-grouped ORCID iDs.
        if (preg_match('~^[0-9X](?:[0-9X\-]*[0-9X])?$~iD', $bare) !== 1) {
            return null;
        }

        return strtoupper(str_replace('-', '', $bare));
    }

    /**
     * @param  list<string>  $patterns
     */
    private static function stripPrefix(string $value, array $patterns): string
    {
        foreach ($patterns as $pattern) {
            $stripped = (string) preg_replace($pattern, '', $value, 1, $count);

            if ($count > 0) {
                return trim($stripped);
            }
        }

        return $value;
    }

    private static function grouped(string $value, string $pattern): ?string
    {
        if (preg_match($pattern, $value) !== 1) {
            return null;
        }

        return strtoupper(str_replace(['-', ' '], '', $value));
    }
}

<?php

declare(strict_types=1);

namespace App\Support\Identifiers;

use Stdnum\Contract\InvalidReason;
use Stdnum\GenericInvalidReason;
use Stdnum\Global\Gtin12;
use Stdnum\Global\Gtin13;
use Stdnum\Global\Isbn10;
use Stdnum\Global\Isbn13;
use Stdnum\Global\Isni;
use Stdnum\Global\Issn;
use Stdnum\Global\Orcid;
use Stdnum\Global\Ror;

/**
 * Offline check-digit validation for standard identifiers.
 *
 * This is the only class in ERNIE that may use php-stdnum (enforced by the
 * architecture tests). Callers depend on {@see IdentifierCheckResult} and on
 * ERNIE's own messages, so the library can be replaced here without touching
 * any caller.
 *
 * @see docs/identifier-checksums.md
 */
final class IdentifierChecksum
{
    /**
     * Canonical type names, matching DataCite relatedIdentifierType and
     * nameIdentifierScheme / funderIdentifierType spellings.
     *
     * Keep in sync with resources/data/identifier-checksum-types.json.
     *
     * @var list<string>
     */
    public const SUPPORTED_TYPES = ['ISBN', 'ISSN', 'EISSN', 'LISSN', 'EAN13', 'UPC', 'ROR', 'ISNI', 'ORCID'];

    /** @var array<string, string> */
    private const LABELS = [
        'ISBN' => 'ISBN',
        'ISSN' => 'ISSN',
        'EISSN' => 'EISSN',
        'LISSN' => 'ISSN-L',
        'EAN13' => 'EAN-13',
        'UPC' => 'UPC',
        'ROR' => 'ROR ID',
        'ISNI' => 'ISNI',
        'ORCID' => 'ORCID iD',
    ];

    /** @var array<string, string> */
    private const LENGTH_MESSAGES = [
        'ISBN' => 'The ISBN must have 10 or 13 digits.',
        'ISSN' => 'The ISSN must have 8 characters, for example 0378-5955.',
        'EISSN' => 'The EISSN must have 8 characters, for example 0378-5955.',
        'LISSN' => 'The ISSN-L must have 8 characters, for example 0378-5955.',
        'EAN13' => 'The EAN-13 must have 13 digits.',
        'UPC' => 'The UPC must have 12 digits.',
        'ROR' => 'The ROR ID must have 9 characters, for example 04z8jg394.',
        'ISNI' => 'The ISNI must have 16 characters, for example 0000 0001 2103 2683.',
        'ORCID' => 'The ORCID iD must have 16 characters, for example 0000-0002-1825-0097.',
    ];

    /** @var array<string, string> */
    private const FORMAT_MESSAGES = [
        'ISBN' => 'The ISBN may only contain digits and, for an ISBN-10, a final X.',
        'ISSN' => 'The ISSN may only contain digits and a final X.',
        'EISSN' => 'The EISSN may only contain digits and a final X.',
        'LISSN' => 'The ISSN-L may only contain digits and a final X.',
        'EAN13' => 'The EAN-13 may only contain digits.',
        'UPC' => 'The UPC may only contain digits.',
        'ROR' => 'The ROR ID must start with 0, end with two digits and use only the letters and digits ROR assigns.',
        'ISNI' => 'The ISNI may only contain digits and a final X.',
        'ORCID' => 'The ORCID iD may only contain digits and a final X.',
    ];

    private const ISBN13_PREFIX_MESSAGE = 'An ISBN-13 must start with 978 or 979; numbers starting with 9790 are ISMNs.';

    public static function supports(?string $type): bool
    {
        return self::canonicalType($type) !== null;
    }

    /**
     * Map a type or scheme name case-insensitively to its canonical spelling.
     */
    public static function canonicalType(?string $type): ?string
    {
        $type = strtoupper(trim((string) $type));

        return in_array($type, self::SUPPORTED_TYPES, true) ? $type : null;
    }

    public static function check(?string $type, ?string $value): IdentifierCheckResult
    {
        $canonical = self::canonicalType($type);

        if ($canonical === null) {
            return IdentifierCheckResult::unchecked(trim((string) $type));
        }

        $core = IdentifierCore::extract($canonical, (string) $value);

        if ($core === null) {
            return IdentifierCheckResult::unchecked($canonical);
        }

        $class = self::stdnumClass($canonical, $core);
        $reason = $class::check($core);

        if ($reason === null) {
            return IdentifierCheckResult::valid($canonical, $class::parse($core)->compact());
        }

        return IdentifierCheckResult::invalid($canonical, $core, self::message($canonical, $reason));
    }

    /**
     * ERNIE's own English message for a rejection reason. Library messages are
     * never shown: they changed between 0.x releases.
     */
    public static function message(string $type, InvalidReason $reason): string
    {
        $label = self::LABELS[$type] ?? $type;

        return match ($reason) {
            GenericInvalidReason::InvalidChecksum => $type === 'ROR'
                ? 'The ROR ID check digits are wrong. Please verify the ROR ID.'
                : "The {$label} check digit is wrong. Please verify the {$label}.",
            GenericInvalidReason::InvalidLength => self::LENGTH_MESSAGES[$type] ?? "The {$label} has the wrong length.",
            GenericInvalidReason::InvalidFormat => self::FORMAT_MESSAGES[$type] ?? "The {$label} contains characters it may not contain.",
            GenericInvalidReason::InvalidComponent => $type === 'ISBN' ? self::ISBN13_PREFIX_MESSAGE : "The {$label} is not valid.",
            default => "The {$label} is not valid.",
        };
    }

    /**
     * @return class-string<Isbn10|Isbn13|Issn|Gtin12|Gtin13|Ror|Isni|Orcid>
     */
    private static function stdnumClass(string $type, string $core): string
    {
        return match ($type) {
            'ISBN' => strlen($core) === 10 ? Isbn10::class : Isbn13::class,
            'ISSN', 'EISSN', 'LISSN' => Issn::class,
            'EAN13' => Gtin13::class,
            'UPC' => Gtin12::class,
            'ROR' => Ror::class,
            'ISNI' => Isni::class,
            default => Orcid::class,
        };
    }
}

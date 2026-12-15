<?php

declare(strict_types=1);

namespace App\Support;

/** @phpstan-type CsvSubject array{subject: string, lang: 'en', valueUri?: string} */
final class IgsnCsvDataCiteMapping
{
    public const int SUBJECTS = 1;

    public const int CORE_SECTION_DESCRIPTIONS = 2;

    public const int VERSION = self::CORE_SECTION_DESCRIPTIONS;

    public static function isCoreSection(?string $sampleType): bool
    {
        return in_array(strtolower(trim($sampleType ?? '')), ['core section', 'core sections'], true);
    }

    public static function isMissing(string $value): bool
    {
        return in_array(strtolower(trim($value)), ['', 'n/a', 'not applicable', 'notapplicable'], true);
    }
}

<?php

declare(strict_types=1);

namespace App\Support;

/** @phpstan-type CsvSubject array{subject: string, lang: 'en', valueUri?: string} */
final class IgsnCsvDataCiteMapping
{
    public const int VERSION = 1;

    public static function isMissing(string $value): bool
    {
        return in_array(strtolower(trim($value)), ['', 'n/a', 'not applicable', 'notapplicable'], true);
    }
}

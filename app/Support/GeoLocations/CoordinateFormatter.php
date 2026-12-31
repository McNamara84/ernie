<?php

declare(strict_types=1);

namespace App\Support\GeoLocations;

/** Writes a coordinate as a decimal number that does not claim more precision than it has. */
final class CoordinateFormatter
{
    /** Same scale as the coordinate columns of geo_locations. */
    private const DECIMALS = 8;

    public static function format(float $value): string
    {
        return rtrim(rtrim(number_format($value, self::DECIMALS, '.', ''), '0'), '.');
    }
}

<?php

declare(strict_types=1);

use App\Support\GeoLocations\CoordinateFormatter;

covers(CoordinateFormatter::class);

it('formats a coordinate without added zeros and keeps its digits', function (float $value, string $expected): void {
    expect(CoordinateFormatter::format($value))->toBe($expected);
})->with([
    'one decimal place' => [-19.7, '-19.7'],
    'all eight stored decimal places' => [52.38123456, '52.38123456'],
    'longest longitude' => [-179.12345678, '-179.12345678'],
    'zeros between digits' => [13.00500001, '13.00500001'],
    'zeros of a whole number' => [-180.0, '-180'],
    'zero' => [0.0, '0'],
    'negative zero' => [-0.0, '0'],
    'no exponent for small values' => [0.00000001, '0.00000001'],
    'more digits than the database stores' => [52.381234567, '52.38123457'],
]);

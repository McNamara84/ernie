<?php

declare(strict_types=1);

use App\Support\DataCiteDateNormalizer;

it('recognizes a period that ends before it starts', function (string $start, string $end, bool $reversed): void {
    expect(DataCiteDateNormalizer::isPeriodReversed($start, $end))->toBe($reversed);
})->with([
    'dates in order' => ['2024-05-01', '2024-05-02', false],
    'reversed dates' => ['2024-05-02', '2024-05-01', true],
    'reduced precision that overlaps' => ['2024-05-17', '2024-05', false],
    'reduced precision that does not overlap' => ['2024-05-17', '2024-04', true],
    'date and time on the same day' => ['2024-05-17T18:00:00Z', '2024-05-17', false],
    'date and time on an earlier day' => ['2024-05-17T18:00:00Z', '2024-05-16', true],
    'times compared across time zones' => ['2024-05-17T10:00:00+02:00', '2024-05-17T09:00:00+00:00', false],
    'reversed times across time zones' => ['2024-05-17T10:00:00+00:00', '2024-05-17T11:00:00+02:00', true],
    'invalid date' => ['2024-13-01', '2024-05-01', false],
    'invalid time' => ['2024-05-17T99:00', '2024-05-17T10:00', false],
]);

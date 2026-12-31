<?php

declare(strict_types=1);

use App\Support\SearchQueryTerms;

covers(SearchQueryTerms::class);

it('splits a query into words and quoted phrases', function (string $query, array $expected): void {
    expect(SearchQueryTerms::parse($query))->toBe($expected);
})->with([
    'one word' => ['Ornavasso', ['Ornavasso']],
    'several words' => ["  Ornavasso \t Rock ", ['Ornavasso', 'Rock']],
    'non-breaking space' => ["Ornavasso\u{00A0}Rock", ['Ornavasso', 'Rock']],
    'repeated word' => ['Rock rock ROCK', ['Rock']],
    'phrase' => ['"Rock from Ornavasso"', ['Rock from Ornavasso']],
    'phrase between words' => ['Italy "Rock from" Ornavasso', ['Italy', 'Rock from', 'Ornavasso']],
    'typographic quotation marks' => ['“Rock from” „Val d’Ossola“', ['Rock from', 'Val d’Ossola']],
    'quotation mark that is not closed yet' => ['"Rock from', ['Rock', 'from']],
    'inch marks' => ['5" core and 6" core', ['5', 'core', 'and', '6']],
    'empty phrase' => ['"" Rock " "', ['Rock']],
    'separate punctuation' => ['Rock - Soil & * Water', ['Rock', 'Soil', 'Water']],
    'punctuation inside a word' => ['Hans-Peter 10.5880/a_b.c', ['Hans-Peter', '10.5880/a_b.c']],
]);

it('removes link and label prefixes of the query and of each word', function (string $query, array $expected): void {
    expect(SearchQueryTerms::parse($query))->toBe($expected);
})->with([
    'label with space' => ['IGSN: GFABC0001', ['GFABC0001']],
    'link after a word' => ['Rock https://doi.org/10.60510/GFABC0001', ['Rock', '10.60510/GFABC0001']],
    'quoted link' => ['"https://doi.org/10.60510/GFABC0001"', ['10.60510/GFABC0001']],
]);

it('keeps a query without letters and numbers as one term', function (string $query): void {
    expect(SearchQueryTerms::parse($query))->toBe([$query]);
})->with(['%_', '*', '"', '- -']);

it('returns no term for a blank query', function (): void {
    expect(SearchQueryTerms::parse('  '))->toBe([]);
});

it('keeps a query that is not valid UTF-8 as one term', function (): void {
    expect(SearchQueryTerms::parse("Rock \xFF"))->toBe(["Rock \xFF"]);
});

it('limits the number of terms', function (): void {
    $words = array_map(static fn (int $number): string => "word{$number}", range(1, SearchQueryTerms::MAX_TERMS + 5));

    expect(SearchQueryTerms::parse(implode(' ', $words)))
        ->toBe(array_slice($words, 0, SearchQueryTerms::MAX_TERMS));
});

it('returns the terms that none of the texts contains', function (): void {
    $texts = ['Rock from Ornavasso', '10.60510/GFABC0001'];

    expect(SearchQueryTerms::missingIn(['ROCK', 'gfabc', 'Marble', 'Orna*so'], $texts))->toBe(['Marble', 'Orna*so'])
        ->and(SearchQueryTerms::missingIn(['ROCK', 'Marble', 'Orna*so'], $texts, allowWildcard: true))->toBe(['Marble']);
});

it('returns the whole query as one text', function (string $query, string $expected): void {
    expect(SearchQueryTerms::phrase($query))->toBe($expected);
})->with([
    'words' => ['Rock from Ornavasso', 'Rock from Ornavasso'],
    'repeated spaces' => ["  Rock \t from  Ornavasso ", 'Rock from Ornavasso'],
    'quotation marks' => ['"Rock from" „Ornavasso“', 'Rock from Ornavasso'],
    'quoted link' => ['"https://doi.org/10.60510/GFABC0001"', '10.60510/GFABC0001'],
    'only a quotation mark' => ['"', '"'],
    'inch marks' => ['Core 5" and 6"', 'Core 5" and 6"'],
    'not valid UTF-8' => ["Rock \xFF", "Rock \xFF"],
]);

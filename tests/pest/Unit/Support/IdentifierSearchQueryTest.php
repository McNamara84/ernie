<?php

declare(strict_types=1);

use App\Support\IdentifierSearchQuery;

covers(IdentifierSearchQuery::class);

it('removes known link and label prefixes', function (string $query, string $expected): void {
    expect(IdentifierSearchQuery::withoutPrefix($query))->toBe($expected);
})->with([
    'DOI link' => ['https://doi.org/10.83279/Example.2026', '10.83279/Example.2026'],
    'old DOI link' => ['http://dx.doi.org/10.83279/example', '10.83279/example'],
    'DOI link with www' => ['https://www.doi.org/10.83279/example', '10.83279/example'],
    'DOI link without scheme' => ['doi.org/10.83279/example', '10.83279/example'],
    'upper-case DOI link' => ['HTTPS://DOI.ORG/10.83279/example', '10.83279/example'],
    'DOI label' => ['doi:10.83279/example', '10.83279/example'],
    'DOI label with space' => ['  DOI: 10.83279/example ', '10.83279/example'],
    'DOI label before a link' => ['doi: https://doi.org/10.83279/example', '10.83279/example'],
    'IGSN label' => ['igsn:GFABC0001', 'GFABC0001'],
    'IGSN label before a DOI' => ['IGSN: 10.60510/GFABC0001', '10.60510/GFABC0001'],
    'IGSN link' => ['https://igsn.org/GFABC0001', 'GFABC0001'],
    'IGSN link with www' => ['http://www.igsn.org/GFABC0001', 'GFABC0001'],
    'IGSN link with a DOI' => ['https://igsn.org/10.60510/GFABC0001', '10.60510/GFABC0001'],
    'Handle link' => ['https://hdl.handle.net/10273/GFABC0001', '10273/GFABC0001'],
]);

it('decodes percent-encoded characters of links only', function (string $query, string $expected): void {
    expect(IdentifierSearchQuery::withoutPrefix($query))->toBe($expected);
})->with([
    'encoded characters' => ['https://doi.org/10.83279/a%5B1%5D%3Cb%3E', '10.83279/a[1]<b>'],
    'encoded slash' => ['https://doi.org/10.83279%2Fexample', '10.83279/example'],
    'invalid UTF-8' => ['https://doi.org/10.83279/a%FF', '10.83279/a%FF'],
    'label' => ['doi:10.83279/a%5B1%5D', '10.83279/a%5B1%5D'],
]);

it('keeps queries without a known prefix', function (string $query, string $expected): void {
    expect(IdentifierSearchQuery::withoutPrefix($query))->toBe($expected);
})->with([
    'DOI' => ['10.83279/example', '10.83279/example'],
    'IGSN' => ['GFABC0001', 'GFABC0001'],
    'text' => [' Seismic data ', 'Seismic data'],
    'prefix within the text' => ['see doi:10.83279/example', 'see doi:10.83279/example'],
    'other link' => ['https://example.org/10.83279/example', 'https://example.org/10.83279/example'],
    'DOI link without a DOI' => ['https://doi.org/', 'https://doi.org/'],
    'label without a DOI' => ['doi:', 'doi:'],
    'nothing' => ['  ', ''],
]);

it('lists the forms under which the same IGSN can be stored', function (string $identifier, bool $allowWildcard, array $expected): void {
    expect(IdentifierSearchQuery::identityVariants($identifier, $allowWildcard))->toBe($expected);
})->with([
    'IGSN' => ['GFABC0001', false, ['gfabc0001', '10273/gfabc0001', '10.60510/gfabc0001']],
    'IGSN DOI' => ['10.60510/GFABC0001', false, ['10.60510/gfabc0001', 'gfabc0001', '10273/gfabc0001']],
    'legacy Handle' => ['10273/GFABC0001', false, ['10273/gfabc0001', 'gfabc0001', '10.60510/gfabc0001']],
    'IGSN DOI with wildcard' => ['10.60510/GF*1', true, ['10.60510/gf*1', 'gf*1', '10273/gf*1']],
    'only a wildcard after the prefix' => ['10.60510/*', true, ['10.60510/*', '10273/*']],
    'wildcard that is not allowed' => ['10.60510/GF*1', false, ['10.60510/gf*1']],
    'other DOI' => ['10.83279/Example', false, ['10.83279/example']],
    'word' => ['Ocean', false, ['ocean']],
    'local sample name' => ['Local Sample 7002', false, ['local sample 7002']],
]);

<?php

declare(strict_types=1);

use App\Support\Identifiers\IdentifierCore;

covers(IdentifierCore::class);

it('extracts the core from every accepted notation', function (string $type, string $value, string $core): void {
    expect(IdentifierCore::extract($type, $value))->toBe($core);
})->with([
    'ISBN-13 hyphenated' => ['ISBN', '978-0-306-40615-7', '9780306406157'],
    'ISBN-13 spaced' => ['ISBN', '978 0 306 40615 7', '9780306406157'],
    'ISBN-13 surrounding whitespace' => ['ISBN', "  9780306406157\t", '9780306406157'],
    'ISBN-10 lowercase x' => ['ISBN', '0-8044-2957-x', '080442957X'],
    'ISBN URN' => ['ISBN', 'urn:isbn:978-0-306-40615-7', '9780306406157'],
    'ISBN label with colon' => ['ISBN', 'ISBN: 978-0-306-40615-7', '9780306406157'],
    'ISBN-13 label' => ['ISBN', 'ISBN-13: 978-0-306-40615-7', '9780306406157'],
    'ISBN10 label with space' => ['ISBN', 'isbn10 0306406152', '0306406152'],
    'ISBN OpenEdition' => ['ISBN', 'https://isbn.openedition.org/9782821895515', '9782821895515'],
    'ISBN OpenEdition books' => ['ISBN', 'http://books.openedition.org/isbn/9782821895515', '9782821895515'],
    'ISBN WorldCat' => ['ISBN', 'https://search.worldcat.org/isbn/9780306406157', '9780306406157'],
    'ISSN hyphenated' => ['ISSN', '0378-5955', '03785955'],
    'ISSN compact lowercase x' => ['ISSN', '2434561x', '2434561X'],
    'ISSN URN' => ['ISSN', 'urn:issn:0378-5955', '03785955'],
    'ISSN portal' => ['ISSN', 'https://portal.issn.org/resource/ISSN/0378-5955', '03785955'],
    'ISSN identifiers.org' => ['EISSN', 'https://identifiers.org/issn:0378-5955', '03785955'],
    'ISSN WorldCat' => ['ISSN', 'http://www.worldcat.org/issn/0378-5955', '03785955'],
    'EISSN label' => ['EISSN', 'e-ISSN: 0378-5955', '03785955'],
    'pISSN label' => ['ISSN', 'pISSN 0378-5955', '03785955'],
    'ISSN parenthetical medium' => ['EISSN', 'ISSN 0378-5955 (online)', '03785955'],
    'ISSN-L portal' => ['LISSN', 'https://portal.issn.org/resource/ISSN-L/0378-5955', '03785955'],
    'ISSN-L label' => ['LISSN', 'ISSN-L: 0378-5955', '03785955'],
    'LISSN label' => ['LISSN', 'lissn 0378-5955', '03785955'],
    'EAN-13 bare' => ['EAN13', '4006381333931', '4006381333931'],
    'EAN-13 grouped' => ['EAN13', '4 006381 333931', '4006381333931'],
    'EAN-13 URN' => ['EAN13', 'urn:ean13:4006381333931', '4006381333931'],
    'GTIN-13 URN' => ['EAN13', 'urn:gtin-13:4006381333931', '4006381333931'],
    'EAN-13 identifiers.org' => ['EAN13', 'https://identifiers.org/ean13:4006381333931', '4006381333931'],
    'EAN label' => ['EAN13', 'EAN: 4006381333931', '4006381333931'],
    'GS1 Digital Link' => ['EAN13', 'https://id.gs1.org/01/04006381333931', '4006381333931'],
    'GS1 Digital Link with further keys' => ['EAN13', 'https://id.gs1.org/01/04006381333931/21/ABC?x=1', '4006381333931'],
    'UPC bare' => ['UPC', '036000291452', '036000291452'],
    'UPC-A label' => ['UPC', 'UPC-A: 036000291452', '036000291452'],
    'UPC label without separator' => ['UPC', 'upc036000291452', '036000291452'],
    'GTIN-12 label' => ['UPC', 'GTIN-12 0 36000 29145 2', '036000291452'],
    'ROR bare' => ['ROR', '04z8jg394', '04z8jg394'],
    'ROR uppercase' => ['ROR', '04Z8JG394', '04z8jg394'],
    'ROR https' => ['ROR', 'https://ror.org/04z8jg394', '04z8jg394'],
    'ROR http www trailing slash' => ['ROR', 'http://www.ror.org/04z8jg394/', '04z8jg394'],
    'ROR without scheme' => ['ROR', 'ror.org/04z8jg394', '04z8jg394'],
    'ISNI grouped' => ['ISNI', '0000 0001 2103 2683', '0000000121032683'],
    'ISNI hyphenated' => ['ISNI', '0000-0001-2103-2683', '0000000121032683'],
    'ISNI URL' => ['ISNI', 'https://isni.org/isni/0000000121032683', '0000000121032683'],
    'ISNI URL without path segment' => ['ISNI', 'http://www.isni.org/0000000121032683', '0000000121032683'],
    'ISNI label' => ['ISNI', 'ISNI 0000 0001 2103 2683', '0000000121032683'],
    'ORCID bare' => ['ORCID', '0000-0002-1825-0097', '0000000218250097'],
    'ORCID URL' => ['ORCID', 'https://orcid.org/0000-0002-1825-0097', '0000000218250097'],
    'ORCID www URL lowercase x' => ['ORCID', 'http://www.orcid.org/0000-0002-1694-233x', '000000021694233X'],
    'ORCID compact' => ['ORCID', '0000000218250097', '0000000218250097'],
]);

it('keeps cores of the wrong length so they are reported instead of skipped', function (string $type, string $value, string $core): void {
    expect(IdentifierCore::extract($type, $value))->toBe($core);
})->with([
    'short ISBN' => ['ISBN', '978-0-306-40615', '978030640615'],
    'short ROR' => ['ROR', '04z8jg39', '04z8jg39'],
    'ROR with letters ROR never assigns' => ['ROR', '04z8jg3il', '04z8jg3il'],
    'ISSN with X in the middle' => ['ISSN', '03X8-5955', '03X85955'],
]);

it('returns null for notations it cannot reduce', function (string $type, string $value): void {
    expect(IdentifierCore::extract($type, $value))->toBeNull();
})->with([
    'empty' => ['ISBN', ''],
    'whitespace only' => ['ISSN', "  \t "],
    'ISBN with binding note' => ['ISBN', '9780306406157 (pbk.)'],
    'ISBN with letters' => ['ISBN', 'ISBN pending'],
    'ISBN unknown resolver' => ['ISBN', 'https://example.org/isbn/9780306406157'],
    'ISSN with title' => ['ISSN', 'Journal of Tests 0378-5955'],
    'EAN-13 with letters' => ['EAN13', '400638133393A'],
    'GS1 Digital Link carrying a real GTIN-14' => ['EAN13', 'https://id.gs1.org/01/14006381333938'],
    'UPC-E' => ['UPC', 'UPC-E: 01234565'],
    'UPC with eight digits' => ['UPC', '01234565'],
    'ROR with path' => ['ROR', 'https://ror.org/04z8jg394/details'],
    'ROR with spaces' => ['ROR', '04z8 jg394'],
    'ISNI with letters' => ['ISNI', 'ISNI unknown'],
    'ORCID with spaces' => ['ORCID', '0000 0002 1825 0097'],
    'ORCID with letters' => ['ORCID', 'not-an-orcid'],
    'unsupported type' => ['DOI', '10.5880/GFZ.1.2.2024.001'],
]);

<?php

declare(strict_types=1);

use App\Enums\IdentifierCheckStatus;
use App\Support\Identifiers\IdentifierCheckResult;
use App\Support\Identifiers\IdentifierChecksum;
use Stdnum\Contract\InvalidReason;
use Stdnum\GenericInvalidReason;
use Stdnum\InputRejection;

covers(IdentifierChecksum::class, IdentifierCheckResult::class, IdentifierCheckStatus::class);

it('accepts identifiers with a correct check digit and returns the compact core', function (string $type, string $value, string $core): void {
    $result = IdentifierChecksum::check($type, $value);

    expect($result->status)->toBe(IdentifierCheckStatus::VALID)
        ->and($result->isValid())->toBeTrue()
        ->and($result->isInvalid())->toBeFalse()
        ->and($result->core)->toBe($core)
        ->and($result->message)->toBeNull();
})->with([
    'ISBN-13' => ['ISBN', '978-0-306-40615-7', '9780306406157'],
    'ISBN-13 with 979 prefix' => ['ISBN', '979-10-90636-07-1', '9791090636071'],
    'ISBN-10' => ['ISBN', '0-306-40615-2', '0306406152'],
    'ISBN-10 with X' => ['ISBN', '0-8044-2957-X', '080442957X'],
    'ISBN URN' => ['ISBN', 'urn:isbn:9780306406157', '9780306406157'],
    'ISSN' => ['ISSN', '0378-5955', '03785955'],
    'EISSN' => ['EISSN', 'eISSN 0378-5955', '03785955'],
    'LISSN' => ['LISSN', 'https://portal.issn.org/resource/ISSN-L/0378-5955', '03785955'],
    'EAN-13' => ['EAN13', '4006381333931', '4006381333931'],
    'UPC' => ['UPC', '036000291452', '036000291452'],
    'ROR' => ['ROR', 'https://ror.org/04z8jg394', '04z8jg394'],
    'ROR in another notation' => ['ROR', 'http://www.ror.org/04Z8JG394/', '04z8jg394'],
    'ISNI' => ['ISNI', '0000 0001 2103 2683', '0000000121032683'],
    'ORCID' => ['ORCID', 'https://orcid.org/0000-0002-1825-0097', '0000000218250097'],
    'ORCID with X' => ['ORCID', '0000-0002-1694-233x', '000000021694233X'],
]);

it('rejects wrong check digits, lengths, characters and ISBN prefixes with ERNIE messages', function (string $type, string $value, string $message): void {
    $result = IdentifierChecksum::check($type, $value);

    expect($result->status)->toBe(IdentifierCheckStatus::INVALID)
        ->and($result->isInvalid())->toBeTrue()
        ->and($result->isValid())->toBeFalse()
        ->and($result->core)->not->toBeNull()
        ->and($result->message)->toBe($message);
})->with([
    'ISBN-13 check digit' => ['ISBN', '978-0-306-40615-8', 'The ISBN check digit is wrong. Please verify the ISBN.'],
    'ISBN-10 check digit' => ['ISBN', '0-306-40615-3', 'The ISBN check digit is wrong. Please verify the ISBN.'],
    'ISBN length' => ['ISBN', '978-0-306-40615', 'The ISBN must have 10 or 13 digits.'],
    'ISBN-10 with X in the middle' => ['ISBN', '03064X6152', 'The ISBN may only contain digits and, for an ISBN-10, a final X.'],
    'ISBN-13 without book prefix' => ['ISBN', '4006381333931', 'An ISBN-13 must start with 978 or 979; numbers starting with 9790 are ISMNs.'],
    'ISMN entered as ISBN' => ['ISBN', '979-0-2600-0043-8', 'An ISBN-13 must start with 978 or 979; numbers starting with 9790 are ISMNs.'],
    'ISSN check digit' => ['ISSN', '0378-5954', 'The ISSN check digit is wrong. Please verify the ISSN.'],
    'EISSN check digit' => ['EISSN', '0378-5954', 'The EISSN check digit is wrong. Please verify the EISSN.'],
    'LISSN check digit' => ['LISSN', '0378-5954', 'The ISSN-L check digit is wrong. Please verify the ISSN-L.'],
    'ISSN length' => ['ISSN', '0378-595', 'The ISSN must have 8 characters, for example 0378-5955.'],
    'EISSN length' => ['EISSN', '0378-595', 'The EISSN must have 8 characters, for example 0378-5955.'],
    'LISSN length' => ['LISSN', '0378-595', 'The ISSN-L must have 8 characters, for example 0378-5955.'],
    'ISSN with X in the middle' => ['ISSN', '03X8-5955', 'The ISSN may only contain digits and a final X.'],
    'EISSN with X in the middle' => ['EISSN', '03X8-5955', 'The EISSN may only contain digits and a final X.'],
    'LISSN with X in the middle' => ['LISSN', '03X8-5955', 'The ISSN-L may only contain digits and a final X.'],
    'EAN-13 check digit' => ['EAN13', '4006381333932', 'The EAN-13 check digit is wrong. Please verify the EAN-13.'],
    'EAN-13 length' => ['EAN13', '400638133393', 'The EAN-13 must have 13 digits.'],
    'UPC check digit' => ['UPC', '036000291453', 'The UPC check digit is wrong. Please verify the UPC.'],
    'UPC length' => ['UPC', '0360002914521', 'The UPC must have 12 digits.'],
    'ROR check digits' => ['ROR', 'https://ror.org/03j7hsg31', 'The ROR ID check digits are wrong. Please verify the ROR ID.'],
    'ROR length' => ['ROR', '04z8jg39', 'The ROR ID must have 9 characters, for example 04z8jg394.'],
    'ROR letters ROR never assigns' => ['ROR', '04z8jgi94', 'The ROR ID must start with 0, end with two digits and use only the letters and digits ROR assigns.'],
    'ISNI check digit' => ['ISNI', '0000 0001 2103 2684', 'The ISNI check digit is wrong. Please verify the ISNI.'],
    'ISNI length' => ['ISNI', '0000 0001 2103 268', 'The ISNI must have 16 characters, for example 0000 0001 2103 2683.'],
    'ISNI with X in the middle' => ['ISNI', '0000 000X 2103 2683', 'The ISNI may only contain digits and a final X.'],
    'ORCID check digit' => ['ORCID', '0000-0002-1825-0098', 'The ORCID iD check digit is wrong. Please verify the ORCID iD.'],
    'ORCID length' => ['ORCID', '0000-0002-1825-009', 'The ORCID iD must have 16 characters, for example 0000-0002-1825-0097.'],
    'ORCID with X in the middle' => ['ORCID', '0000-000X-1825-0097', 'The ORCID iD may only contain digits and a final X.'],
]);

it('leaves unsupported types, empty values and unknown notations unchecked', function (?string $type, ?string $value, string $reportedType): void {
    $result = IdentifierChecksum::check($type, $value);

    expect($result->status)->toBe(IdentifierCheckStatus::UNCHECKED)
        ->and($result->isValid())->toBeFalse()
        ->and($result->isInvalid())->toBeFalse()
        ->and($result->type)->toBe($reportedType)
        ->and($result->core)->toBeNull()
        ->and($result->message)->toBeNull();
})->with([
    'DOI' => ['DOI', '10.5880/GFZ.1.2.2024.001', 'DOI'],
    'GRID is not the music GRid' => ['GRID', 'grid.23731.34', 'GRID'],
    'Crossref Funder ID' => ['Crossref Funder ID', 'https://doi.org/10.13039/501100001659', 'Crossref Funder ID'],
    'null type' => [null, '9780306406157', ''],
    'empty value' => ['ISBN', '', 'ISBN'],
    'null value' => ['ROR', null, 'ROR'],
    'ISBN with binding note' => ['ISBN', '9780306406157 (pbk.)', 'ISBN'],
    'UPC-E' => ['UPC', 'UPC-E: 01234565', 'UPC'],
]);

it('matches type and scheme names case-insensitively', function (): void {
    expect(IdentifierChecksum::canonicalType(' ror '))->toBe('ROR')
        ->and(IdentifierChecksum::canonicalType('Orcid'))->toBe('ORCID')
        ->and(IdentifierChecksum::canonicalType('eissn'))->toBe('EISSN')
        ->and(IdentifierChecksum::canonicalType('GND'))->toBeNull()
        ->and(IdentifierChecksum::canonicalType(null))->toBeNull()
        ->and(IdentifierChecksum::supports('isni'))->toBeTrue()
        ->and(IdentifierChecksum::supports('Handle'))->toBeFalse()
        ->and(IdentifierChecksum::check('ror', '04z8jg394')->type)->toBe('ROR');
});

it('maps every rejection reason to an ERNIE message, including reasons the supported types do not raise today', function (InvalidReason $reason, string $type, string $message): void {
    expect(IdentifierChecksum::message($type, $reason))->toBe($message);
})->with([
    'date reason' => [GenericInvalidReason::InvalidDate, 'ISBN', 'The ISBN is not valid.'],
    'unsupported class' => [GenericInvalidReason::UnsupportedIdentifierClass, 'ROR', 'The ROR ID is not valid.'],
    'component outside ISBN' => [GenericInvalidReason::InvalidComponent, 'ISSN', 'The ISSN is not valid.'],
    'input too large' => [InputRejection::TooLarge, 'ORCID', 'The ORCID iD is not valid.'],
    'length of a type without its own message' => [GenericInvalidReason::InvalidLength, 'GTIN', 'The GTIN has the wrong length.'],
    'format of a type without its own message' => [GenericInvalidReason::InvalidFormat, 'GTIN', 'The GTIN contains characters it may not contain.'],
    'check digit of a type without a label' => [GenericInvalidReason::InvalidChecksum, 'GTIN', 'The GTIN check digit is wrong. Please verify the GTIN.'],
]);

it('has a length and a format message for every supported type', function (string $type): void {
    expect(IdentifierChecksum::message($type, GenericInvalidReason::InvalidLength))->not->toContain('wrong length')
        ->and(IdentifierChecksum::message($type, GenericInvalidReason::InvalidFormat))->not->toContain('may not contain');
})->with(IdentifierChecksum::SUPPORTED_TYPES);

it('serializes results for the editor endpoint', function (): void {
    expect(IdentifierChecksum::check('ISBN', '978-0-306-40615-8')->toArray())->toBe([
        'type' => 'ISBN',
        'status' => 'invalid',
        'core' => '9780306406158',
        'message' => 'The ISBN check digit is wrong. Please verify the ISBN.',
    ])->and(IdentifierCheckResult::valid('ROR', '04z8jg394')->toArray())->toBe([
        'type' => 'ROR', 'status' => 'valid', 'core' => '04z8jg394', 'message' => null,
    ])->and(IdentifierCheckResult::unchecked('DOI')->toArray())->toBe([
        'type' => 'DOI', 'status' => 'unchecked', 'core' => null, 'message' => null,
    ]);
});

it('keeps the frontend type list in sync with the supported types', function (): void {
    $types = json_decode(
        (string) file_get_contents(__DIR__.'/../../../../../resources/data/identifier-checksum-types.json'),
        true,
        flags: JSON_THROW_ON_ERROR,
    );

    expect($types)->toBe(IdentifierChecksum::SUPPORTED_TYPES);
});

<?php

declare(strict_types=1);

use App\Support\OrcidNormalizer;

covers(OrcidNormalizer::class);

describe('extractBareId', function (): void {
    it('returns bare ORCID unchanged', function (): void {
        expect(OrcidNormalizer::extractBareId('0000-0002-1825-0097'))->toBe('0000-0002-1825-0097');
    });

    it('strips https://orcid.org/ prefix', function (): void {
        expect(OrcidNormalizer::extractBareId('https://orcid.org/0000-0002-1825-0097'))->toBe('0000-0002-1825-0097');
    });

    it('strips http://orcid.org/ prefix', function (): void {
        expect(OrcidNormalizer::extractBareId('http://orcid.org/0000-0002-1825-0097'))->toBe('0000-0002-1825-0097');
    });

    it('strips https://www.orcid.org/ prefix', function (): void {
        expect(OrcidNormalizer::extractBareId('https://www.orcid.org/0000-0002-1825-0097'))->toBe('0000-0002-1825-0097');
    });

    it('strips http://www.orcid.org/ prefix', function (): void {
        expect(OrcidNormalizer::extractBareId('http://www.orcid.org/0000-0002-1825-0097'))->toBe('0000-0002-1825-0097');
    });

    it('strips protocol-less orcid.org prefix', function (): void {
        expect(OrcidNormalizer::extractBareId('orcid.org/0000-0002-1825-0097'))->toBe('0000-0002-1825-0097');
    });

    it('strips protocol-less www.orcid.org prefix', function (): void {
        expect(OrcidNormalizer::extractBareId('www.orcid.org/0000-0002-1825-0097'))->toBe('0000-0002-1825-0097');
    });

    it('handles case-insensitive prefixes', function (): void {
        expect(OrcidNormalizer::extractBareId('HTTPS://ORCID.ORG/0000-0002-1825-0097'))->toBe('0000-0002-1825-0097');
    });

    it('trims whitespace', function (): void {
        expect(OrcidNormalizer::extractBareId('  0000-0002-1825-0097  '))->toBe('0000-0002-1825-0097');
    });
});

describe('toUrl', function (): void {
    it('converts bare ORCID to canonical URL', function (): void {
        expect(OrcidNormalizer::toUrl('0000-0002-1825-0097'))->toBe('https://orcid.org/0000-0002-1825-0097');
    });

    it('normalizes www variant to canonical URL', function (): void {
        expect(OrcidNormalizer::toUrl('https://www.orcid.org/0000-0002-1825-0097'))->toBe('https://orcid.org/0000-0002-1825-0097');
    });

    it('normalizes http variant to canonical https URL', function (): void {
        expect(OrcidNormalizer::toUrl('http://orcid.org/0000-0002-1825-0097'))->toBe('https://orcid.org/0000-0002-1825-0097');
    });

    it('normalizes protocol-less variants to canonical URL', function (): void {
        expect(OrcidNormalizer::toUrl('orcid.org/0000-0002-1825-0097'))->toBe('https://orcid.org/0000-0002-1825-0097');
        expect(OrcidNormalizer::toUrl('www.orcid.org/0000-0002-1825-0097'))->toBe('https://orcid.org/0000-0002-1825-0097');
    });
});

describe('isValidFormat', function (): void {
    it('accepts valid bare ORCID', function (): void {
        expect(OrcidNormalizer::isValidFormat('0000-0002-1825-0097'))->toBeTrue();
    });

    it('accepts ORCID with X check digit', function (): void {
        expect(OrcidNormalizer::isValidFormat('0000-0001-2345-678X'))->toBeTrue();
    });

    it('accepts ORCID with lowercase x check digit', function (): void {
        expect(OrcidNormalizer::isValidFormat('0000-0001-2345-678x'))->toBeTrue();
    });

    it('accepts ORCID as URL', function (): void {
        expect(OrcidNormalizer::isValidFormat('https://orcid.org/0000-0002-1825-0097'))->toBeTrue();
    });

    it('accepts ORCID as www URL', function (): void {
        expect(OrcidNormalizer::isValidFormat('https://www.orcid.org/0000-0002-1825-0097'))->toBeTrue();
    });

    it('accepts protocol-less ORCID URLs', function (): void {
        expect(OrcidNormalizer::isValidFormat('orcid.org/0000-0002-1825-0097'))->toBeTrue();
        expect(OrcidNormalizer::isValidFormat('www.orcid.org/0000-0002-1825-0097'))->toBeTrue();
    });

    it('rejects malformed strings', function (): void {
        expect(OrcidNormalizer::isValidFormat('not-an-orcid'))->toBeFalse();
        expect(OrcidNormalizer::isValidFormat('1234'))->toBeFalse();
        expect(OrcidNormalizer::isValidFormat(''))->toBeFalse();
    });
});

describe('isValidChecksum', function (): void {
    it('accepts valid checksum', function (): void {
        expect(OrcidNormalizer::isValidChecksum('0000-0002-1825-0097'))->toBeTrue();
    });

    it('rejects invalid checksum', function (): void {
        expect(OrcidNormalizer::isValidChecksum('0000-0002-1825-0000'))->toBeFalse();
    });

    it('validates checksum from URL format', function (): void {
        expect(OrcidNormalizer::isValidChecksum('https://www.orcid.org/0000-0002-1825-0097'))->toBeTrue();
    });

    it('validates checksum from protocol-less URL format', function (): void {
        expect(OrcidNormalizer::isValidChecksum('orcid.org/0000-0002-1825-0097'))->toBeTrue();
        expect(OrcidNormalizer::isValidChecksum('www.orcid.org/0000-0002-1825-0097'))->toBeTrue();
    });

    it('rejects non-ORCID strings', function (): void {
        expect(OrcidNormalizer::isValidChecksum('not-valid'))->toBeFalse();
    });
});

describe('isValid', function (): void {
    it('accepts valid ORCID', function (): void {
        expect(OrcidNormalizer::isValid('0000-0002-1825-0097'))->toBeTrue();
    });

    it('accepts valid ORCID URL', function (): void {
        expect(OrcidNormalizer::isValid('https://orcid.org/0000-0002-1825-0097'))->toBeTrue();
    });

    it('accepts valid www ORCID URL', function (): void {
        expect(OrcidNormalizer::isValid('https://www.orcid.org/0000-0002-1825-0097'))->toBeTrue();
    });

    it('accepts valid protocol-less ORCID URLs', function (): void {
        expect(OrcidNormalizer::isValid('orcid.org/0000-0002-1825-0097'))->toBeTrue();
        expect(OrcidNormalizer::isValid('www.orcid.org/0000-0002-1825-0097'))->toBeTrue();
    });

    it('rejects valid format with bad checksum', function (): void {
        expect(OrcidNormalizer::isValid('0000-0002-1825-0000'))->toBeFalse();
    });

    it('rejects malformed string', function (): void {
        expect(OrcidNormalizer::isValid('not-an-orcid'))->toBeFalse();
    });
});

describe('isValidChecksum delegated to the identifier adapter', function (): void {
    /**
     * The MOD 11-2 implementation OrcidNormalizer used before the checksum
     * moved to App\Support\Identifiers\IdentifierChecksum. Kept as the
     * reference the delegated check must reproduce exactly.
     */
    $previousChecksum = static function (string $orcid): bool {
        $digits = str_replace('-', '', OrcidNormalizer::extractBareId($orcid));

        if (strlen($digits) !== 16) {
            return false;
        }

        $total = 0;
        for ($i = 0; $i < 15; $i++) {
            if (! ctype_digit($digits[$i])) {
                return false;
            }
            $total = ($total + (int) $digits[$i]) * 2;
        }

        $expected = (12 - $total % 11) % 11;

        return strtoupper($digits[15]) === ($expected === 10 ? 'X' : (string) $expected);
    };

    it('reproduces the previous result for edge cases', function (string $orcid) use ($previousChecksum): void {
        expect(OrcidNormalizer::isValidChecksum($orcid))->toBe($previousChecksum($orcid));
    })->with([
        'valid' => '0000-0002-1825-0097',
        'valid with X' => '0000-0002-1694-233X',
        'valid with lowercase x' => '0000-0002-1694-233x',
        'valid URL' => 'https://orcid.org/0000-0002-1825-0097',
        'valid www URL' => 'http://www.orcid.org/0000-0002-1825-0097',
        'valid compact' => '0000000218250097',
        'valid with irregular hyphens' => '0000-00021825-0097',
        'wrong check digit' => '0000-0002-1825-0098',
        'too short' => '0000-0002-1825-009',
        'too long' => '0000-0002-1825-00970',
        'X in the body' => '0000-000X-1825-0097',
        'spaces' => '0000 0002 1825 0097',
        'letters' => 'not-an-orcid',
        'empty' => '',
        'whitespace' => '   ',
    ]);

    it('reproduces the previous result for 10,000 generated ORCID iDs', function () use ($previousChecksum): void {
        mt_srand(20261220);
        $checkCharacters = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'X', 'x'];
        $mismatches = [];
        $valid = 0;

        for ($n = 0; $n < 10_000; $n++) {
            $body = '';
            for ($i = 0; $i < 15; $i++) {
                $body .= (string) mt_rand(0, 9);
            }
            $id = $body.$checkCharacters[mt_rand(0, 11)];
            $orcid = match ($n % 3) {
                0 => implode('-', str_split($id, 4)),
                1 => 'https://orcid.org/'.implode('-', str_split($id, 4)),
                default => $id,
            };

            $expected = $previousChecksum($orcid);
            $valid += $expected ? 1 : 0;

            if (OrcidNormalizer::isValidChecksum($orcid) !== $expected) {
                $mismatches[] = $orcid;
            }
        }

        expect($mismatches)->toBe([])
            ->and($valid)->toBeGreaterThan(500);
    });
});

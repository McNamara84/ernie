import { describe, expect, it } from 'vitest';

import { detectFunderIdentifierType, effectiveFunderIdentifierType } from '@/components/curation/fields/funding-reference/funder-identifier-type';

// Mirrors tests/pest/Unit/Support/FunderIdentifierTypeDetectorTest.php, so both sides infer the same type for real IDs.
describe('detectFunderIdentifierType', () => {
    it.each([null, undefined, '', '   '])('returns null for %j', (identifier) => {
        expect(detectFunderIdentifierType(identifier)).toBeNull();
    });

    it.each([
        ['https://ror.org/02t274463', 'ROR'],
        ['ror.org/02t274463', 'ROR'],
        ['https://www.ror.org/02t274463', 'ROR'],
        ['http://ror.org/018mejw64', 'ROR'],
        ['HTTPS://ROR.ORG/02t274463', 'ROR'],
        ['https://doi.org/10.13039/501100000780', 'Crossref Funder ID'],
        ['doi.org/10.13039/100000001', 'Crossref Funder ID'],
        ['https://www.doi.org/10.13039/501100000780', 'Crossref Funder ID'],
        ['https://doi.org/10.5880/GFZ.1.2.2024.001', 'Other'],
        ['https://isni.org/isni/0000000121032683', 'ISNI'],
        ['isni.org/isni/0000000121032683', 'ISNI'],
        ['0000 0001 2162 673X', 'ISNI'],
        ['000000012162673X', 'ISNI'],
        ['0000 0001 2162 673x', 'ISNI'],
        ['0000-0001-2162-673X', 'ISNI'],
        ['  0000000121626730  ', 'ISNI'],
        ['https://www.grid.ac/institutes/grid.123456.7', 'GRID'],
        ['grid.ac/institutes/grid.12345.a', 'GRID'],
        ['funder-42', 'Other'],
        ['00000001216267301', 'Other'],
        // The registry host must start the identifier.
        ['https://example.org/ror.org/02t274463', 'Other'],
        ['https://ror.org.example.com/02t274463', 'Other'],
        ['https://example.org/?u=https://isni.org/isni/0000000121032683', 'Other'],
        ['https://isni.org.example.com/isni/x', 'Other'],
        ['https://isni.org', 'ISNI'],
        ['https://example.org/doi.org/10.13039/501100000780', 'Other'],
        ['https://grid.ac.example.com/grid.4991.5', 'Other'],
    ])('detects %s as %s', (identifier, type) => {
        expect(detectFunderIdentifierType(identifier)).toBe(type);
    });
});

describe('effectiveFunderIdentifierType', () => {
    it('keeps a stored type', () => {
        expect(effectiveFunderIdentifierType('Crossref Funder ID', 'https://ror.org/02t274463')).toBe('Crossref Funder ID');
    });

    it.each([null, undefined, '', '  '])('detects the type when the stored type is %j', (type) => {
        expect(effectiveFunderIdentifierType(type, 'https://ror.org/02t274463')).toBe('ROR');
    });

    it('returns null without type and identifier', () => {
        expect(effectiveFunderIdentifierType('', '')).toBeNull();
    });
});

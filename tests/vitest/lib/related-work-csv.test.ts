import { describe, expect, it } from 'vitest';

import { readRelatedWorkCsv } from '@/lib/related-work-csv';

describe('related work CSV fields', () => {
    it.each([
        ['identifier,relation_type,label\r\nurl,Cites,"Müller, A.; B. ""North"""', 'Müller, A.; B. "North"'],
        ['\uFEFFidentifier;relation_type;label\r\nurl;Cites;Müller, A.; B. "North"', 'Müller, A.; B. "North"'],
        ['identifier,relation_type,label\nurl,Cites,A,  B,"C",,', 'A,  B,"C",,'],
        ['identifier,relation_type,label\nurl,Cites,"Title",  A. Smith; 2026', '"Title",  A. Smith; 2026'],
        ['identifier;relation_type;label\r\nurl;Cites;"Two\r\nlines; ""one"""', 'Two\r\nlines; "one"'],
        ['identifier,relation_type,label\nurl,Cites,', ''],
        ['identifier;relation_type;label\nurl;Cites;"a;b"\nurl2;References;raw;tail', 'a;b'],
    ])('reads the final field in %s', (input, expected) => {
        const result = readRelatedWorkCsv(input);
        expect(result.errors).toEqual([]);
        expect(result.data[1][2]).toBe(expected);
    });

    it('preserves quoted delimiters before the label and reads subsequent records', () => {
        const result = readRelatedWorkCsv(
            '\n"identifier";"relation_type";"label"\r\n"swh:1:rev:abc;origin=/a,b";Cites;A;  B, "C"\r\nurl;References;\r\n',
        );
        expect(result.data.slice(1)).toEqual([
            ['swh:1:rev:abc;origin=/a,b', 'Cites', 'A;  B, "C"'],
            ['url', 'References', ''],
        ]);
    });

    it('accepts a legacy file with optional identifier type in any position', () => {
        expect(readRelatedWorkCsv('relation_type,identifier_type,identifier\nCites,DOI,10.1234/abc').data[1]).toEqual([
            'Cites',
            'DOI',
            '10.1234/abc',
        ]);
    });

    it('recognises a blank Excel file after stripping its byte order mark and empty lines', () => {
        expect(readRelatedWorkCsv('\uFEFF\r\n\r\n').data).toEqual([]);
    });

    it('reports a misplaced label or an unterminated quoted field', () => {
        expect(() => readRelatedWorkCsv('identifier,label,relation_type\nurl,new,Cites')).toThrow('last column');
        expect(readRelatedWorkCsv('identifier,relation_type,label\nurl,Cites,"Unclosed').errors[0].code).toBe('MissingQuotes');
    });
});

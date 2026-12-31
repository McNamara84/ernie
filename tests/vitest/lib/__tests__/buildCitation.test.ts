import { describe, expect, it } from 'vitest';

import { buildCitation, buildCitationPresentation } from '@/pages/LandingPages/lib/buildCitation';

// Type for buildCitation parameter - extracted from the first parameter
type CitationResource = Parameters<typeof buildCitation>[0];

describe('buildCitation', () => {
    it('builds citation with Person creator (new structure)', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Holger',
                        family_name: 'Ehrmann',
                    },
                },
            ],
            titles: [
                {
                    title: 'TESTTITLE',
                    title_type: 'MainTitle',
                },
            ],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ1243',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Ehrmann, H. (2024): TESTTITLE. GFZ Data Services. https://doi.org/10.5880/GFZ1243');
    });

    it('builds citation with Institution creator (new structure)', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Institution',
                        name: 'GFZ German Research Centre for Geosciences',
                    },
                },
            ],
            titles: [
                {
                    title: 'Test Dataset',
                    title_type: 'MainTitle',
                },
            ],
            year: 2023,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST.2023',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe(
            'GFZ German Research Centre for Geosciences (2023): Test Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST.2023',
        );
    });

    it('builds citation with multiple creators', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'John',
                        family_name: 'Doe',
                    },
                },
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Jane',
                        family_name: 'Smith',
                    },
                },
            ],
            titles: [
                {
                    title: 'Collaborative Research',
                    title_type: 'MainTitle',
                },
            ],
            year: 2025,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST.2025',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Doe, J.; Smith, J. (2025): Collaborative Research. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST.2025');
    });

    it('keeps a Chinese given name complete', () => {
        const names = { given_name: '小龙', family_name: '李' };
        const resource: CitationResource = {
            creators: [{ creatorable: { type: 'Person', ...names } }, names],
            titles: [{ title: 'Test Software', title_type: 'MainTitle' }],
            year: 2025,
            version: '2.10',
            doi: '10.5880/GFZ.TEST.2025',
        };

        expect(buildCitation(resource)).toBe(
            '李, 小龙; 李, 小龙 (2025): Test Software. V. 2.10. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST.2025',
        );
    });

    it('handles missing year with n.d.', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Test',
                        family_name: 'Author',
                    },
                },
            ],
            titles: [
                {
                    title: 'Undated Dataset',
                    title_type: 'MainTitle',
                },
            ],
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Author, T. (n.d.): Undated Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('handles missing creators with Unknown Creator', () => {
        const resource: CitationResource = {
            creators: [],
            titles: [
                {
                    title: 'Anonymous Dataset',
                    title_type: 'MainTitle',
                },
            ],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Unknown Creator (2024): Anonymous Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('handles Person with only family name', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        family_name: 'SingleName',
                    },
                },
            ],
            titles: [
                {
                    title: 'Test',
                    title_type: 'MainTitle',
                },
            ],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('SingleName (2024): Test. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('falls back to old structure for backward compatibility', () => {
        const resource: CitationResource = {
            creators: [
                {
                    given_name: 'Legacy',
                    family_name: 'User',
                },
            ],
            titles: [
                {
                    title: 'Legacy Dataset',
                    title_type: 'MainTitle',
                },
            ],
            year: 2020,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.LEGACY',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('User, L. (2020): Legacy Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.LEGACY');
    });

    it('uses publication_year if year is not present', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Test',
                        family_name: 'Author',
                    },
                },
            ],
            titles: [
                {
                    title: 'Test Dataset',
                    title_type: 'MainTitle',
                },
            ],
            publication_year: 2022,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Author, T. (2022): Test Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('handles missing DOI with fallback message', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Test',
                        family_name: 'Author',
                    },
                },
            ],
            titles: [{ title: 'Test Dataset', title_type: 'MainTitle' }],
            year: 2024,
            publisher: 'GFZ Data Services',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Author, T. (2024): Test Dataset. GFZ Data Services. DOI not available');
    });

    it('handles missing titles with Untitled', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Test',
                        family_name: 'Author',
                    },
                },
            ],
            titles: [],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Author, T. (2024): Untitled. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('handles missing publisher with default GFZ Data Services', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Test',
                        family_name: 'Author',
                    },
                },
            ],
            titles: [{ title: 'Test Dataset', title_type: 'MainTitle' }],
            year: 2024,
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Author, T. (2024): Test Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('uses title field over deprecated value field', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Test',
                        family_name: 'Author',
                    },
                },
            ],
            titles: [{ title: 'New Title', title_type: 'MainTitle' }],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Author, T. (2024): New Title. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('falls back to title without title_type when no MainTitle', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Test',
                        family_name: 'Author',
                    },
                },
            ],
            titles: [{ title: 'Alternative Title', title_type: null }],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Author, T. (2024): Alternative Title. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('handles institution_name in old structure', () => {
        const resource: CitationResource = {
            creators: [
                {
                    institution_name: 'Legacy Institution',
                },
            ],
            titles: [{ title: 'Test Dataset', title_type: 'MainTitle' }],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Legacy Institution (2024): Test Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('handles old structure with only family_name', () => {
        const resource: CitationResource = {
            creators: [
                {
                    family_name: 'OnlyFamily',
                },
            ],
            titles: [{ title: 'Test Dataset', title_type: 'MainTitle' }],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('OnlyFamily (2024): Test Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('filters out null creator entries', () => {
        const resource: CitationResource = {
            creators: [
                {
                    // No valid name data - should be filtered out
                },
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Valid',
                        family_name: 'Author',
                    },
                },
            ],
            titles: [{ title: 'Test Dataset', title_type: 'MainTitle' }],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Author, V. (2024): Test Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('handles undefined creators property', () => {
        const resource: CitationResource = {
            titles: [{ title: 'Test Dataset', title_type: 'MainTitle' }],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Unknown Creator (2024): Test Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });

    it('handles undefined titles property', () => {
        const resource: CitationResource = {
            creators: [
                {
                    creatorable: {
                        type: 'Person',
                        given_name: 'Test',
                        family_name: 'Author',
                    },
                },
            ],
            year: 2024,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST',
        };

        const citation = buildCitation(resource);

        expect(citation).toBe('Author, T. (2024): Untitled. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST');
    });
    it('limits citation creators and appends et al. when more creators exist than the configured limit', () => {
        const resource: CitationResource = {
            creators: [
                { creatorable: { type: 'Person', given_name: 'John', family_name: 'Doe' } },
                { creatorable: { type: 'Person', given_name: 'Jane', family_name: 'Smith' } },
                { creatorable: { type: 'Person', given_name: 'Alice', family_name: 'Miller' } },
            ],
            titles: [{ title: 'Long Author Dataset', title_type: 'MainTitle' }],
            year: 2026,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.LONG.2026',
        };

        const citation = buildCitation(resource, { creatorLimit: 2 });

        expect(citation).toBe('Doe, J.; Smith, J.; et al. (2026): Long Author Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.LONG.2026');
    });

    it('does not append et al. when creator count is equal to the configured limit', () => {
        const resource: CitationResource = {
            creators: [
                { creatorable: { type: 'Person', given_name: 'John', family_name: 'Doe' } },
                { creatorable: { type: 'Person', given_name: 'Jane', family_name: 'Smith' } },
            ],
            titles: [{ title: 'Exact Limit Dataset', title_type: 'MainTitle' }],
            year: 2026,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.EXACT.2026',
        };

        const citation = buildCitation(resource, { creatorLimit: 2 });

        expect(citation).toBe('Doe, J.; Smith, J. (2026): Exact Limit Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.EXACT.2026');
    });

    it('applies citation creator limits after filtering invalid creator entries', () => {
        const resource: CitationResource = {
            creators: [
                {},
                { creatorable: { type: 'Person', given_name: 'John', family_name: 'Doe' } },
                { creatorable: { type: 'Person', given_name: 'Jane', family_name: 'Smith' } },
            ],
            titles: [{ title: 'Filtered Creator Dataset', title_type: 'MainTitle' }],
            year: 2026,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.FILTERED.2026',
        };

        const citation = buildCitation(resource, { creatorLimit: 2 });

        expect(citation).toBe('Doe, J.; Smith, J. (2026): Filtered Creator Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.FILTERED.2026');
    });

    it('can omit the DOI segment for the new citation module while preserving terminal punctuation', () => {
        const resource: CitationResource = {
            creators: [{ creatorable: { type: 'Person', given_name: 'Test', family_name: 'Author' } }],
            titles: [{ title: 'Draft Dataset', title_type: 'MainTitle' }],
            year: 2026,
            publisher: 'GFZ Data Services',
            doi: null,
        };

        expect(buildCitation(resource, { omitDoiWhenMissing: true })).toBe('Author, T. (2026): Draft Dataset. GFZ Data Services.');
    });

    it('keeps the DOI output unchanged when the omission option is enabled and a DOI exists', () => {
        const resource: CitationResource = {
            creators: [{ creatorable: { type: 'Institution', name: 'GFZ' } }],
            titles: [{ title: 'Published Dataset', title_type: 'MainTitle' }],
            year: 2026,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.TEST.2026',
        };

        expect(buildCitation(resource, { omitDoiWhenMissing: true })).toBe(
            'GFZ (2026): Published Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.TEST.2026',
        );
    });

    it('renders a trimmed version in the DataCite-recommended position', () => {
        const resource: CitationResource = {
            creators: [{ creatorable: { type: 'Person', given_name: 'Karina', family_name: 'Loviknes' } }],
            titles: [{ title: 'Processed Ground Motions', title_type: 'MainTitle' }],
            year: 2026,
            version: '  0003  ',
            publisher: 'GFZ Data Services',
            doi: '10.5880/gfz.lkut.2026.003',
        };

        expect(buildCitation(resource)).toBe(
            'Loviknes, K. (2026): Processed Ground Motions. V. 0003. GFZ Data Services. https://doi.org/10.5880/gfz.lkut.2026.003',
        );
    });

    it.each([undefined, null, '', '   \n  '])('omits an absent version value without changing punctuation (%s)', (version) => {
        const resource: CitationResource = {
            creators: [{ creatorable: { type: 'Person', given_name: 'Test', family_name: 'Author' } }],
            titles: [{ title: 'Unversioned Dataset', title_type: 'MainTitle' }],
            year: 2026,
            version,
            publisher: 'GFZ Data Services',
            doi: '10.5880/GFZ.UNVERSIONED.2026',
        };

        expect(buildCitation(resource)).toBe(
            'Author, T. (2026): Unversioned Dataset. GFZ Data Services. https://doi.org/10.5880/GFZ.UNVERSIONED.2026',
        );
    });

    it('keeps a version when the unavailable DOI segment is omitted', () => {
        const resource: CitationResource = {
            creators: [{ creatorable: { type: 'Institution', name: 'GFZ' } }],
            titles: [{ title: 'Versioned Draft', title_type: 'MainTitle' }],
            year: 2026,
            version: '1.0',
            publisher: 'GFZ Data Services',
            doi: null,
        };

        expect(buildCitation(resource, { omitDoiWhenMissing: true })).toBe('GFZ (2026): Versioned Draft. V. 1.0. GFZ Data Services.');
    });

    it('provides compact and expanded citation variants around a structured et al. marker', () => {
        const resource: CitationResource = {
            creators: [
                { creatorable: { type: 'Person', given_name: 'John', family_name: 'Doe' } },
                { creatorable: { type: 'Person', given_name: 'Jane', family_name: 'Smith' } },
                { creatorable: { type: 'Institution', name: 'GFZ' } },
            ],
            titles: [{ title: 'Long Author Dataset', title_type: 'MainTitle' }],
            year: 2026,
            version: '3.2',
            doi: '10.5880/GFZ.LONG.2026',
        };

        expect(buildCitationPresentation(resource, { creatorLimit: 2 })).toEqual({
            compact: 'Doe, J.; Smith, J.; et al. (2026): Long Author Dataset. V. 3.2. GFZ Data Services. https://doi.org/10.5880/GFZ.LONG.2026',
            expanded: 'Doe, J.; Smith, J.; GFZ (2026): Long Author Dataset. V. 3.2. GFZ Data Services. https://doi.org/10.5880/GFZ.LONG.2026',
            isTruncated: true,
            compactPrefix: 'Doe, J.; Smith, J.; ',
            compactSuffix: ' (2026): Long Author Dataset. V. 3.2. GFZ Data Services. https://doi.org/10.5880/GFZ.LONG.2026',
        });
    });

    it('returns identical non-interactive variants when no creators are hidden', () => {
        const resource: CitationResource = {
            creators: [{ creatorable: { type: 'Person', given_name: 'John', family_name: 'Doe' } }],
            titles: [{ title: 'Short Citation', title_type: 'MainTitle' }],
            year: 2026,
            doi: null,
        };
        const citation = 'Doe, J. (2026): Short Citation. GFZ Data Services. DOI not available';

        expect(buildCitationPresentation(resource, { creatorLimit: 2 })).toEqual({
            compact: citation,
            expanded: citation,
            isTruncated: false,
            compactPrefix: citation,
            compactSuffix: '',
        });
    });
});

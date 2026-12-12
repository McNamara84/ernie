import { describe, expect, it } from 'vitest';

import { parseResourceFiltersFromUrl } from '@/utils/filter-parser';

describe('parseResourceFiltersFromUrl', () => {
    it('returns empty object for empty search string', () => {
        const result = parseResourceFiltersFromUrl('');
        expect(result).toEqual({});
    });

    it('parses single resource_type with array notation', () => {
        const result = parseResourceFiltersFromUrl('?resource_type[]=dataset');
        expect(result).toEqual({
            resource_type: ['dataset'],
        });
    });

    it('parses multiple resource_type values', () => {
        const result = parseResourceFiltersFromUrl('?resource_type[]=dataset&resource_type[]=collection');
        expect(result).toEqual({
            resource_type: ['dataset', 'collection'],
        });
    });

    it('parses single resource_type without array notation', () => {
        const result = parseResourceFiltersFromUrl('?resource_type=dataset');
        expect(result).toEqual({
            resource_type: ['dataset'],
        });
    });

    it('parses status filter', () => {
        const result = parseResourceFiltersFromUrl('?status[]=published');
        expect(result).toEqual({
            status: ['published'],
        });
    });

    it('parses multiple status values', () => {
        const result = parseResourceFiltersFromUrl('?status[]=published&status[]=review');
        expect(result).toEqual({
            status: ['published', 'review'],
        });
    });

    it('parses curator filter', () => {
        const result = parseResourceFiltersFromUrl('?curator[]=John+Doe');
        expect(result).toEqual({
            curator: ['John Doe'],
        });
    });

    it('parses a community id', () => {
        const result = parseResourceFiltersFromUrl('?community_id=12');
        expect(result).toEqual({
            community_id: 12,
        });
    });

    it('parses the without community option', () => {
        const result = parseResourceFiltersFromUrl('?without_community=1');
        expect(result).toEqual({
            without_community: true,
        });
    });

    it('prefers the without community option over a community id', () => {
        const result = parseResourceFiltersFromUrl('?community_id=12&without_community=1');
        expect(result).toEqual({
            without_community: true,
        });
    });

    it('parses the without SPDX license option', () => {
        const result = parseResourceFiltersFromUrl('?without_spdx_license=1');
        expect(result).toEqual({
            without_spdx_license: true,
        });
    });

    it.each(['0', 'true', 'invalid', ''])('ignores an inactive or invalid without SPDX license value %s', (value) => {
        const result = parseResourceFiltersFromUrl(`?without_spdx_license=${value}`);
        expect(result).toEqual({});
    });

    it('parses year_from as number', () => {
        const result = parseResourceFiltersFromUrl('?year_from=2020');
        expect(result).toEqual({
            year_from: 2020,
        });
    });

    it('parses year_to as number', () => {
        const result = parseResourceFiltersFromUrl('?year_to=2023');
        expect(result).toEqual({
            year_to: 2023,
        });
    });

    it('ignores invalid year_from values', () => {
        const result = parseResourceFiltersFromUrl('?year_from=abc');
        expect(result).toEqual({});
    });

    it('ignores negative year values', () => {
        const result = parseResourceFiltersFromUrl('?year_from=-2020');
        expect(result).toEqual({});
    });

    it('ignores zero year values', () => {
        const result = parseResourceFiltersFromUrl('?year_from=0');
        expect(result).toEqual({});
    });

    it('parses search query', () => {
        const result = parseResourceFiltersFromUrl('?search=test+query');
        expect(result).toEqual({
            search: 'test query',
        });
    });

    it('trims search query', () => {
        const result = parseResourceFiltersFromUrl('?search=++test++');
        expect(result).toEqual({
            search: 'test',
        });
    });

    it('ignores empty search query', () => {
        const result = parseResourceFiltersFromUrl('?search=');
        expect(result).toEqual({});
    });

    it('ignores whitespace-only search query', () => {
        const result = parseResourceFiltersFromUrl('?search=+++');
        expect(result).toEqual({});
    });

    it('parses created_from date', () => {
        const result = parseResourceFiltersFromUrl('?created_from=2023-01-01');
        expect(result).toEqual({
            created_from: '2023-01-01',
        });
    });

    it('parses created_to date', () => {
        const result = parseResourceFiltersFromUrl('?created_to=2023-12-31');
        expect(result).toEqual({
            created_to: '2023-12-31',
        });
    });

    it('parses updated_from date', () => {
        const result = parseResourceFiltersFromUrl('?updated_from=2023-06-01');
        expect(result).toEqual({
            updated_from: '2023-06-01',
        });
    });

    it('parses updated_to date', () => {
        const result = parseResourceFiltersFromUrl('?updated_to=2023-06-30');
        expect(result).toEqual({
            updated_to: '2023-06-30',
        });
    });

    it('trims date values', () => {
        const result = parseResourceFiltersFromUrl('?created_from=++2023-01-01++');
        expect(result).toEqual({
            created_from: '2023-01-01',
        });
    });

    it('ignores empty date values', () => {
        const result = parseResourceFiltersFromUrl('?created_from=');
        expect(result).toEqual({});
    });

    it('parses multiple filters together', () => {
        const result = parseResourceFiltersFromUrl(
            '?resource_type[]=dataset&status[]=published&year_from=2020&year_to=2023&search=climate&created_from=2023-01-01'
        );
        expect(result).toEqual({
            resource_type: ['dataset'],
            status: ['published'],
            year_from: 2020,
            year_to: 2023,
            search: 'climate',
            created_from: '2023-01-01',
        });
    });

    it('handles URL-encoded values', () => {
        const result = parseResourceFiltersFromUrl('?search=climate%20change&curator[]=John%20Doe');
        expect(result).toEqual({
            search: 'climate change',
            curator: ['John Doe'],
        });
    });

    it('handles question mark at start of search string', () => {
        const result = parseResourceFiltersFromUrl('?resource_type[]=dataset');
        expect(result).toEqual({
            resource_type: ['dataset'],
        });
    });

    it('handles search string without question mark', () => {
        const result = parseResourceFiltersFromUrl('resource_type[]=dataset');
        expect(result).toEqual({
            resource_type: ['dataset'],
        });
    });
});

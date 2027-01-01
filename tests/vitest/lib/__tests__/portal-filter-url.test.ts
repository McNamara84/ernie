import { describe, expect, it } from 'vitest';

import {
    buildCommunitySearchUrl,
    buildPortalCountUrl,
    buildPortalFilterUrl,
    buildPortalMapClusterMembersUrl,
    buildPortalMapUrl,
    buildPortalResourcePreviewUrl,
    mergePortalFilters,
} from '@/lib/portal-filter-url';
import type { PortalFilters } from '@/types/portal';

const filters: PortalFilters = {
    query: '  seismic data  ',
    type: ['dataset', 'physical-object'],
    keywords: [],
    freeKeywords: ['gravity'],
    thesaurusKeywords: ['https://example.test/tectonics'],
    sampleTypes: ['Core', 'Core Sample'],
    materials: ['Liquid'],
    classifications: ['Igneous', 'Metamorphic'],
    geologicalAges: ['Jurassic'],
    geologicalUnits: ['Upper Rhine Graben'],
    community: ['GFZ Data Services'],
    bounds: { north: 54, south: 50, east: 15, west: 11 },
    temporal: { dateType: 'Created', yearFrom: 2020, yearTo: 2025 },
};

describe('portal filter URL builders', () => {
    it.each(['/doi-search', '/igsn-search'] as const)('canonicalizes bookmarked community filters for counts in %s', (path) => {
        const legacy = new URL(buildPortalCountUrl('?datacenter[0]=FID+GEO&datacenter[1]=ICDP&q=rock', path, 20), 'https://ernie.test');
        expect([...legacy.searchParams.entries()]).toEqual([
            ['community[0]', 'FID GEO'],
            ['community[1]', 'ICDP'],
            ['q', 'rock'],
            ['per_page', '20'],
        ]);
        const mixed = new URL(buildPortalCountUrl('?datacenter[]=old&community[]=new', path, 20), 'https://ernie.test');
        expect(mixed.searchParams.getAll('community[]')).toEqual(['new']);
        expect(mixed.searchParams.has('datacenter[]')).toBe(false);
    });

    it.each(['/doi-search', '/igsn-search'] as const)('preserves the map mode across list and data requests on %s', (path) => {
        const world = { north: 90, south: -90, east: 180, west: -180 };
        const selected = { ...filters, mapFilterEnabled: false };
        const viewport = { ...world, width: 800, height: 600, zoom: 2 };
        const list = new URL(buildPortalFilterUrl(selected, path, 2, 50), 'https://ernie.test');
        const count = new URL(buildPortalCountUrl(list.search, path, 50), 'https://ernie.test');
        const map = new URL(buildPortalMapUrl(selected, viewport, false, path, 18), 'https://ernie.test');
        const cluster = new URL(buildPortalMapClusterMembersUrl(selected, viewport, 'cluster', 1, path), 'https://ernie.test');

        for (const { searchParams } of [list, count, map, cluster]) {
            expect(searchParams.get('map_filter')).toBe('0');
            expect(searchParams.has('north')).toBe(false);
        }
        expect(list.searchParams.get('page')).toBe('2');
        expect(list.searchParams.get('per_page')).toBe('50');
        expect(count.searchParams.get('per_page')).toBe('50');
        expect(map.searchParams.has('per_page')).toBe(false);
        expect(cluster.searchParams.has('per_page')).toBe(false);
        expect(buildPortalFilterUrl({ ...filters, bounds: world }, path)).toBe(buildPortalFilterUrl({ ...filters, bounds: null }, path));
    });
    it.each(['FID GEO', 'GFZ German Research Centre for Geosciences', 'A+B & <rocks> / 地球', 'Centre?query=#1'])(
        'starts a clean DOI search for the exact community %s',
        (name) => {
            const url = new URL(buildCommunitySearchUrl(name), 'https://ernie.test');
            expect(url.pathname).toBe('/doi-search');
            expect([...url.searchParams.entries()]).toEqual([['community[]', name]]);
            expect(url.hash).toBe('');
        },
    );
    it('retains the science topic for pagination, counts, maps and cluster members', () => {
        const selected = { ...filters, topic: { slug: 'scientific-drilling', label: 'Scientific Drilling' } };
        const viewport = { north: 54, south: 50, east: 15, west: 11, width: 800, height: 600, zoom: 18 };
        for (const href of [
            buildPortalFilterUrl(selected, '/doi-search', 3),
            buildPortalMapUrl(selected, viewport, true, '/doi-search', 18),
            buildPortalMapClusterMembersUrl(selected, viewport, 'z18:1:1', 2, '/doi-search'),
            buildPortalCountUrl('?topic=scientific-drilling&page=3', '/doi-search', 20),
        ]) {
            expect(new URL(href, 'https://ernie.test').searchParams.get('topic')).toBe('scientific-drilling');
        }
        expect(mergePortalFilters(selected, { query: 'cores' }).topic).toEqual(selected.topic);
        expect(buildPortalFilterUrl(mergePortalFilters(selected, { topic: null }))).not.toContain('topic=');
        expect(buildPortalFilterUrl(selected, '/igsn-search')).not.toContain('topic=');
        expect(buildPortalCountUrl('?topic=scientific-drilling&topic[]=other', '/igsn-search', 20)).not.toContain('topic');
    });

    it.each(['/doi-search', '/igsn-search'] as const)('keeps publication years and sort order in the link of %s', (path) => {
        const selected = { ...filters, publicationYears: { from: 2019, to: 2024 }, sort: 'title-asc' as const };
        const viewport = { north: 54, south: 50, east: 15, west: 11, width: 800, height: 600, zoom: 8 };
        const list = new URL(buildPortalFilterUrl(selected, path, 2), 'https://ernie.test');
        const count = new URL(buildPortalCountUrl(list.search, path, 20), 'https://ernie.test');
        const map = new URL(buildPortalMapUrl(selected, viewport, true, path, 18), 'https://ernie.test');
        const cluster = new URL(buildPortalMapClusterMembersUrl(selected, viewport, 'z8:1:1', 1, path), 'https://ernie.test');

        for (const { searchParams } of [list, count, map, cluster]) {
            expect(searchParams.get('publication_year_from')).toBe('2019');
            expect(searchParams.get('publication_year_to')).toBe('2024');
            // The time filter keeps its own parameters.
            expect(searchParams.get('year_from')).toBe('2020');
        }
        expect(list.searchParams.get('sort')).toBe('title-asc');
        // The map shows the same locations in every order and must not load them again.
        expect(map.searchParams.has('sort')).toBe(false);
        expect(cluster.searchParams.has('sort')).toBe(false);
    });

    it('omits publication years and sort order that were not chosen', () => {
        const none = new URL(buildPortalFilterUrl({ ...filters, publicationYears: null, sort: null }), 'https://ernie.test').searchParams;
        expect([none.has('publication_year_from'), none.has('publication_year_to'), none.has('sort')]).toEqual([false, false, false]);
        const open = new URL(buildPortalFilterUrl({ ...filters, publicationYears: { from: 2020, to: null } }), 'https://ernie.test').searchParams;
        expect([open.get('publication_year_from'), open.has('publication_year_to')]).toEqual(['2020', false]);
    });

    it('serializes all list filters without empty defaults', () => {
        const url = new URL(buildPortalFilterUrl(filters), 'https://ernie.test');

        expect(url.pathname).toBe('/doi-search');
        expect(url.searchParams.get('q')).toBe('seismic data');
        expect(url.searchParams.getAll('type[]')).toEqual(['dataset', 'physical-object']);
        expect(url.searchParams.getAll('free_keywords[]')).toEqual(['gravity']);
        expect(url.searchParams.has('sample_types[]')).toBe(false);
        expect(url.searchParams.has('materials[]')).toBe(false);
        expect(url.searchParams.has('classifications[]')).toBe(false);
        expect(url.searchParams.has('geological_ages[]')).toBe(false);
        expect(url.searchParams.has('geological_units[]')).toBe(false);
        expect(url.searchParams.get('north')).toBe('54.000000');
        expect(url.searchParams.get('date_type')).toBe('Created');
    });

    it('adds the technical viewport and zoom to the same filter contract', () => {
        const url = new URL(
            buildPortalMapUrl(
                filters,
                {
                    north: 53.1234567,
                    south: 51.2,
                    east: 14.8,
                    west: 12.1,
                    width: 999.7,
                    height: 699.2,
                    zoom: 11.6,
                },
                true,
                '/doi-search',
                18,
            ),
            'https://ernie.test',
        );

        expect(url.pathname).toBe('/doi-search/map');
        expect(url.searchParams.get('q')).toBe('seismic data');
        expect(url.searchParams.get('north')).toBe('54.000000');
        expect(url.searchParams.get('viewport[north]')).toBe('53.123457');
        expect(url.searchParams.get('viewport[width]')).toBe('1000');
        expect(url.searchParams.get('viewport[height]')).toBe('699');
        expect(url.searchParams.get('zoom')).toBe('12');
        expect(url.searchParams.get('include_extent')).toBe('1');
    });

    it('builds a paginated member URL for an encoded server-issued cluster ID', () => {
        const url = new URL(
            buildPortalMapClusterMembersUrl(
                filters,
                { north: 54, south: 50, east: 15, west: 11, width: 800, height: 600, zoom: 18 },
                'z18-t2:140812:-37114',
                3,
                '/igsn-search',
            ),
            'https://ernie.test',
        );

        expect(url.pathname).toBe('/igsn-search/map/clusters/z18-t2%3A140812%3A-37114');
        expect(url.searchParams.get('viewport[north]')).toBe('54.000000');
        expect(url.searchParams.has('zoom')).toBe(false);
        expect(url.searchParams.get('page')).toBe('3');
        expect(url.searchParams.getAll('sample_types[]')).toEqual(['Core', 'Core Sample']);
        expect(url.searchParams.has('include_extent')).toBe(false);
    });

    it('builds scoped resource preview URLs and rejects invalid IDs', () => {
        expect(buildPortalResourcePreviewUrl(42, '/doi-search')).toBe('/doi-search/resources/42/preview');
        expect(buildPortalResourcePreviewUrl(42, '/igsn-search')).toBe('/igsn-search/resources/42/preview');
        expect(() => buildPortalResourcePreviewUrl(0, '/doi-search')).toThrow(RangeError);
        expect(() => buildPortalResourcePreviewUrl(Number.MAX_SAFE_INTEGER + 1, '/doi-search')).toThrow(RangeError);
    });

    it('preserves exact direct-URL filters for counts and uses the resolved size without the page number', () => {
        const url = new URL(
            buildPortalCountUrl('?q=%20climate%20&north=53.123456789&type%5B%5D=dataset&page=4&per_page=20&per_page[]=50', '/doi-search', 100),
            'https://ernie.test',
        );

        expect(url.pathname).toBe('/doi-search/count');
        expect(url.searchParams.get('q')).toBe(' climate ');
        expect(url.searchParams.get('north')).toBe('53.123456789');
        expect(url.searchParams.getAll('type[]')).toEqual(['dataset']);
        expect(url.searchParams.has('page')).toBe(false);
        expect(url.searchParams.getAll('per_page')).toEqual(['100']);
        expect(Array.from(url.searchParams).at(-1)).toEqual(['per_page', '100']);
    });

    it('uses the IGSN route family without serializing a resource type filter', () => {
        const listUrl = new URL(buildPortalFilterUrl(filters, '/igsn-search'), 'https://ernie.test');
        const countUrl = new URL(
            buildPortalCountUrl('?q=sample&type%5B%5D=dataset&thesaurus_keywords%5B%5D=legacy&sample_types%5B%5D=Core&page=2', '/igsn-search', 50),
            'https://ernie.test',
        );
        const mapUrl = new URL(
            buildPortalMapUrl(filters, { north: 54, south: 50, east: 15, west: 11, width: 800, height: 600, zoom: 8 }, false, '/igsn-search', 18),
            'https://ernie.test',
        );

        expect(listUrl.pathname).toBe('/igsn-search');
        expect(listUrl.searchParams.has('type[]')).toBe(false);
        expect(listUrl.searchParams.has('thesaurus_keywords[]')).toBe(false);
        expect(listUrl.searchParams.getAll('sample_types[]')).toEqual(['Core', 'Core Sample']);
        expect(listUrl.searchParams.getAll('materials[]')).toEqual(['Liquid']);
        expect(listUrl.searchParams.getAll('classifications[]')).toEqual(['Igneous', 'Metamorphic']);
        expect(listUrl.searchParams.getAll('geological_ages[]')).toEqual(['Jurassic']);
        expect(listUrl.searchParams.getAll('geological_units[]')).toEqual(['Upper Rhine Graben']);
        expect(countUrl.pathname).toBe('/igsn-search/count');
        expect(countUrl.searchParams.has('type[]')).toBe(false);
        expect(countUrl.searchParams.has('thesaurus_keywords[]')).toBe(false);
        expect(countUrl.searchParams.getAll('sample_types[]')).toEqual(['Core']);
        expect(mapUrl.pathname).toBe('/igsn-search/map');
        expect(mapUrl.searchParams.has('type[]')).toBe(false);
        expect(mapUrl.searchParams.getAll('sample_types[]')).toEqual(['Core', 'Core Sample']);
        expect(mapUrl.searchParams.getAll('materials[]')).toEqual(['Liquid']);
        expect(mapUrl.searchParams.getAll('classifications[]')).toEqual(['Igneous', 'Metamorphic']);
        expect(mapUrl.searchParams.getAll('geological_ages[]')).toEqual(['Jurassic']);
        expect(mapUrl.searchParams.getAll('geological_units[]')).toEqual(['Upper Rhine Graben']);
    });

    it('preserves the legacy DOI exclusion filter for map requests', () => {
        const legacyFilters = { ...filters, type: [], exclude_type: 'physical-object' };
        const url = new URL(
            buildPortalMapUrl(
                legacyFilters,
                {
                    north: 90,
                    south: -90,
                    east: 180,
                    west: -180,
                    width: 800,
                    height: 600,
                    zoom: 2,
                },
                false,
                '/doi-search',
                18,
            ),
            'https://ernie.test',
        );

        expect(url.searchParams.get('type')).toBe('doi');
        expect(url.searchParams.has('include_extent')).toBe(false);
    });

    it('clamps map requests while member requests rely on the cluster ID zoom', () => {
        const viewport = { north: 54, south: 50, east: 15, west: 11, width: 800, height: 600, zoom: 18 };
        const mapUrl = new URL(buildPortalMapUrl(filters, viewport, false, '/doi-search', 7), 'https://ernie.test');
        const minimumMapUrl = new URL(buildPortalMapUrl(filters, { ...viewport, zoom: 0 }, false, '/doi-search', 0), 'https://ernie.test');
        const membersUrl = new URL(buildPortalMapClusterMembersUrl(filters, viewport, 'z7:1:2', 1, '/doi-search'), 'https://ernie.test');

        expect(mapUrl.searchParams.get('zoom')).toBe('7');
        expect(minimumMapUrl.searchParams.get('zoom')).toBe('1');
        expect(membersUrl.searchParams.has('zoom')).toBe(false);
    });

    it('clears the legacy exclusion when a new explicit type selection is merged', () => {
        expect(mergePortalFilters({ ...filters, type: [], exclude_type: 'physical-object' }, { type: ['dataset'] }).exclude_type).toBeNull();

        expect(mergePortalFilters({ ...filters, type: ['dataset'], exclude_type: 'physical-object' }, { type: [] }).exclude_type).toBeNull();
    });
});

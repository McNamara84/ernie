import '@testing-library/jest-dom/vitest';

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PortalFilters } from '@/types/portal';

const routerMock = vi.hoisted(() => ({
    get: vi.fn(),
}));

vi.mock('@inertiajs/react', () => ({
    router: routerMock,
}));

import { usePortalFilters } from '@/hooks/use-portal-filters';
import { usePortalNavigation } from '@/hooks/use-portal-navigation';

describe('usePortalFilters', () => {
    const defaultFilters: PortalFilters = {
        query: null,
        type: [],
        keywords: [],
        freeKeywords: [],
        thesaurusKeywords: [],
        sampleTypes: [],
        materials: [],
        classifications: [],
        geologicalAges: [],
        geologicalUnits: [],
        community: [],
        bounds: null,
        temporal: null,
    };

    beforeEach(() => {
        window.history.replaceState({}, '', '/');
    });

    it('retries the same submitted search with its intent header, filters and page size', () => {
        const { result } = renderHook(() => {
            const { navigate, retry } = usePortalNavigation('/igsn-search');
            const { setSearch } = usePortalFilters({
                filters: { ...defaultFilters, materials: ['Rock'] },
                currentPage: 3,
                basePath: '/igsn-search',
                perPage: 50,
                navigate,
            });
            return { setSearch, retry };
        });
        act(() => result.current.setSearch('granite'));
        const [url, data, options] = routerMock.get.mock.lastCall!;
        expect(url).toContain('q=granite');
        expect(url).toContain('materials%5B%5D=Rock');
        expect(url).toContain('per_page=50');
        expect(options.headers).toEqual({ 'X-Ernie-Search-Intent': 'submit' });
        act(() => options.onHttpException({ status: 429, headers: {} }));
        act(() => result.current.retry!());
        expect(routerMock.get).toHaveBeenLastCalledWith(url, data, expect.objectContaining({ headers: options.headers }));
        expect(result.current.retry).toBeUndefined();
    });

    it('keeps a topic through search changes and can remove it without dropping the search', () => {
        const selected = { ...defaultFilters, query: 'cores', topic: { slug: 'scientific-drilling', label: 'Scientific Drilling' } };
        const { result } = renderHook(() => usePortalFilters({ filters: selected, currentPage: 4 }));
        expect(result.current.hasActiveFilters).toBe(true);
        act(() => result.current.setSearch('sediments'));
        expect(routerMock.get.mock.calls[0][0]).toContain('topic=scientific-drilling');
        expect(routerMock.get.mock.calls[0][0]).not.toContain('page=');
        window.history.replaceState({}, '', '/doi-search?q=cores&topic=scientific-drilling&page=4');
        act(() => result.current.clearTopic());
        expect(routerMock.get.mock.calls[1][0]).toBe('/doi-search?q=cores');
        act(() => result.current.clearFilters());
        expect(routerMock.get.mock.calls[2][0]).toBe('/doi-search');
    });

    it('recognizes a topic as the only active DOI filter', () => {
        const filters = { ...defaultFilters, topic: { slug: 'atmosphere', label: 'Atmosphere' } };
        const { result } = renderHook(() => usePortalFilters({ filters, currentPage: 1 }));
        expect(result.current.hasActiveFilters).toBe(true);
        const igsn = renderHook(() => usePortalFilters({ filters, currentPage: 1, basePath: '/igsn-search' }));
        expect(igsn.result.current.hasActiveFilters).toBe(false);
    });

    it('preserves the current URL filters when an Inertia navigation has not yet committed new props', () => {
        const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1, perPage: 50 }));
        window.history.replaceState({}, '', '/doi-search?q=core&topic=scientific-drilling&community%5B%5D=GFZ&page=2&per_page=100');
        act(() => result.current.clearTopic());
        expect(routerMock.get.mock.calls[0][0]).toBe('/doi-search?q=core&community%5B%5D=GFZ&per_page=100');
    });

    it('keeps the active page size when searching, toggling the map filter and clearing filters', () => {
        const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 3, basePath: '/igsn-search', perPage: 50 }));
        expect(result.current.hasActiveFilters).toBe(false);

        act(() => result.current.setSearch('core'));
        expect(routerMock.get).toHaveBeenLastCalledWith('/igsn-search?q=core&per_page=50', {}, expect.any(Object));

        act(() => result.current.setMapFilterEnabled(false));
        expect(routerMock.get).toHaveBeenLastCalledWith('/igsn-search?map_filter=0&page=3&per_page=50', {}, expect.any(Object));

        act(() => result.current.clearFilters());
        expect(routerMock.get).toHaveBeenLastCalledWith('/igsn-search', { per_page: 50 }, expect.any(Object));
    });

    it('opens the first page of the current search in the chosen order', () => {
        const filters = { ...defaultFilters, query: 'granite', sort: 'title-asc' as const };
        const { result } = renderHook(() => usePortalFilters({ filters, currentPage: 3, perPage: 50 }));
        // An order alone does not limit the results.
        expect(renderHook(() => usePortalFilters({ filters: { ...filters, query: null }, currentPage: 1 })).result.current.hasActiveFilters).toBe(
            false,
        );

        act(() => result.current.setSort('year-desc'));
        expect(routerMock.get).toHaveBeenLastCalledWith(
            '/doi-search?q=granite&sort=year-desc&per_page=50',
            {},
            expect.objectContaining({ preserveState: true, preserveScroll: false }),
        );

        act(() => result.current.setSearch('basalt'));
        expect(routerMock.get.mock.lastCall![0]).toBe('/doi-search?q=basalt&sort=title-asc&per_page=50');
    });

    it('keeps the chosen order when clearing the filters', () => {
        const filters = { ...defaultFilters, query: 'granite', publicationYears: { from: 2020, to: null }, sort: 'year-desc' as const };
        const { result } = renderHook(() => usePortalFilters({ filters, currentPage: 2, basePath: '/igsn-search', perPage: 50 }));

        act(() => result.current.clearFilters());
        expect(routerMock.get).toHaveBeenLastCalledWith('/igsn-search?sort=year-desc', { per_page: 50 }, expect.any(Object));
    });

    it('applies and removes publication years on the first page', () => {
        const active = { ...defaultFilters, publicationYears: { from: 2019, to: 2021 } };
        const { result } = renderHook(() => usePortalFilters({ filters: active, currentPage: 3 }));
        expect(result.current.hasActiveFilters).toBe(true);

        act(() => result.current.setPublicationYears({ from: null, to: 2015 }));
        expect(routerMock.get.mock.lastCall![0]).toBe('/doi-search?publication_year_to=2015');

        act(() => result.current.setPublicationYears(null));
        expect(routerMock.get.mock.lastCall![0]).toBe('/doi-search');
    });

    it('carries the effective cookie size into the URL when removing a topic', () => {
        const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 2, perPage: 50 }));
        window.history.replaceState({}, '', '/doi-search?q=core&topic=scientific-drilling&page=2');

        act(() => result.current.clearTopic());

        expect(routerMock.get).toHaveBeenLastCalledWith('/doi-search?q=core&per_page=50', {}, expect.any(Object));
    });

    describe('initial state', () => {
        it('returns the provided filters', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));
            expect(result.current.filters).toEqual(defaultFilters);
        });

        it('reports no active filters when defaults are used', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));
            expect(result.current.hasActiveFilters).toBe(false);
        });

        it('reports active filters when query is set', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: 'test', type: [], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );
            expect(result.current.hasActiveFilters).toBe(true);
        });

        it('reports active filters when type is not "all"', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: ['doi'], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );
            expect(result.current.hasActiveFilters).toBe(true);
        });

        it('does not report active filters for empty/whitespace query', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: '   ', type: [], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );
            expect(result.current.hasActiveFilters).toBe(false);
        });
    });

    describe('setSearch', () => {
        it('navigates to portal with query param', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.setSearch('earthquake');
            });

            expect(routerMock.get).toHaveBeenCalledWith(
                '/doi-search?q=earthquake',
                {},
                { preserveState: true, preserveScroll: true, headers: { 'X-Ernie-Search-Intent': 'submit' } },
            );
        });

        it('trims whitespace from query', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.setSearch('  test  ');
            });

            expect(routerMock.get).toHaveBeenCalledWith('/doi-search?q=test', {}, expect.objectContaining({ preserveState: true }));
        });

        it('navigates without query param when search is empty', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.setSearch('');
            });

            expect(routerMock.get).toHaveBeenCalledWith('/doi-search', {}, expect.objectContaining({ preserveState: true }));
        });

        it('resets page to 1 when searching', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 3 }));

            act(() => {
                result.current.setSearch('search term');
            });

            // Should NOT include page param (reset to 1)
            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).not.toContain('page=');
        });
    });

    describe('setType', () => {
        it('navigates with type[] params', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.setType(['doi']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('type%5B%5D=doi');
        });

        it('navigates without type param when set to empty array', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: ['doi'], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setType([]);
            });

            expect(routerMock.get).toHaveBeenCalledWith('/doi-search', {}, expect.objectContaining({ preserveState: true }));
        });

        it('navigates with multiple type[] params', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setType(['dataset', 'software']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('type%5B%5D=dataset');
            expect(calledUrl).toContain('type%5B%5D=software');
        });

        it('preserves existing query when changing type', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: 'existing', type: [], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setType(['physical-object']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('q=existing');
            expect(calledUrl).toContain('type%5B%5D=physical-object');
        });
    });

    describe('setCommunity', () => {
        it('resets the page and scroll position when applying a community filter', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 3 }));

            act(() => {
                result.current.setCommunity(['INTERMAGNET']);
            });

            expect(routerMock.get).toHaveBeenCalledWith(
                '/doi-search?community%5B%5D=INTERMAGNET',
                {},
                { preserveState: true, preserveScroll: false },
            );
            expect(routerMock.get.mock.calls[0][0]).not.toContain('page=');
        });
    });

    describe('IGSN metadata setters', () => {
        it.each([
            ['sample type', (hook: ReturnType<typeof usePortalFilters>) => hook.setSampleTypes(['Core']), 'sample_types%5B%5D=Core'],
            ['material', (hook: ReturnType<typeof usePortalFilters>) => hook.setMaterials(['Liquid']), 'materials%5B%5D=Liquid'],
            ['classification', (hook: ReturnType<typeof usePortalFilters>) => hook.setClassifications(['Igneous']), 'classifications%5B%5D=Igneous'],
            ['geological age', (hook: ReturnType<typeof usePortalFilters>) => hook.setGeologicalAges(['Jurassic']), 'geological_ages%5B%5D=Jurassic'],
            ['geological unit', (hook: ReturnType<typeof usePortalFilters>) => hook.setGeologicalUnits(['Unit A']), 'geological_units%5B%5D=Unit+A'],
        ])('serializes the %s filter and resets pagination', (_label, invoke, expectedParameter) => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 4, basePath: '/igsn-search' }));

            act(() => invoke(result.current));

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain(expectedParameter);
            expect(calledUrl).not.toContain('page=');
        });

        it.each([
            ['sampleTypes', ['Core']],
            ['materials', ['Rock']],
            ['classifications', ['Igneous']],
            ['geologicalAges', ['Jurassic']],
            ['geologicalUnits', ['Unit A']],
        ] as const)('treats %s as an active filter', (key, values) => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, [key]: [...values] },
                    currentPage: 1,
                    basePath: '/igsn-search',
                }),
            );

            expect(result.current.hasActiveFilters).toBe(true);
        });
    });

    describe('clearFilters', () => {
        it('navigates to /doi-search without any params', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: 'test', type: ['doi'], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 2,
                }),
            );

            act(() => {
                result.current.clearFilters();
            });

            expect(routerMock.get).toHaveBeenCalledWith('/doi-search', {}, { preserveState: true, preserveScroll: true });
        });

        it('clears every IGSN metadata filter by returning to the IGSN base path', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        sampleTypes: ['Core'],
                        materials: ['Rock'],
                        classifications: ['Igneous'],
                        geologicalAges: ['Jurassic'],
                        geologicalUnits: ['Unit A'],
                    },
                    currentPage: 2,
                    basePath: '/igsn-search',
                }),
            );

            act(() => result.current.clearFilters());

            expect(routerMock.get).toHaveBeenCalledWith('/igsn-search', {}, { preserveState: true, preserveScroll: true });
        });
    });

    describe('setKeywords', () => {
        it('navigates with keywords[] URL params', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.setKeywords(['Seismology', 'Geology']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('keywords%5B%5D=Seismology');
            expect(calledUrl).toContain('keywords%5B%5D=Geology');
        });

        it('navigates without keywords param when empty array is passed', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: ['Seismology'], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setKeywords([]);
            });

            expect(routerMock.get).toHaveBeenCalledWith('/doi-search', {}, expect.objectContaining({ preserveState: true }));
        });

        it('preserves existing query and type when setting keywords', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: 'test', type: ['doi'], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setKeywords(['Seismology']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('q=test');
            expect(calledUrl).toContain('type%5B%5D=doi');
            expect(calledUrl).toContain('keywords%5B%5D=Seismology');
        });

        it('resets page to 1 when setting keywords', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 3 }));

            act(() => {
                result.current.setKeywords(['Seismology']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).not.toContain('page=');
        });
    });

    describe('addKeyword', () => {
        it('adds a keyword to the existing list', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: ['Seismology'], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.addKeyword('Geology');
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('keywords%5B%5D=Seismology');
            expect(calledUrl).toContain('keywords%5B%5D=Geology');
        });

        it('does not add duplicate keywords', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: ['Seismology'], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.addKeyword('Seismology');
            });

            expect(routerMock.get).not.toHaveBeenCalled();
        });

        it('adds a keyword when list is initially empty', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.addKeyword('Geology');
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('keywords%5B%5D=Geology');
        });
    });

    describe('removeKeyword', () => {
        it('removes a specific keyword from the list', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        keywords: ['Seismology', 'Geology'],
                        community: [],
                        bounds: null,
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.removeKeyword('Seismology');
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('keywords%5B%5D=Geology');
            expect(calledUrl).not.toContain('Seismology');
        });

        it('navigates without keywords param when removing the last keyword', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: ['Seismology'], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.removeKeyword('Seismology');
            });

            expect(routerMock.get).toHaveBeenCalledWith('/doi-search', {}, expect.objectContaining({ preserveState: true }));
        });
    });

    describe('hasActiveFilters with keywords', () => {
        it('reports active filters when keywords are non-empty', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: ['Seismology'], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(true);
        });

        it('does not report active filters when keywords are empty', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(false);
        });
    });

    describe('hasActiveFilters with exclude_type', () => {
        it('reports active filters when exclude_type is set', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        exclude_type: 'physical-object',
                        keywords: [],
                        community: [],
                        bounds: null,
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(true);
        });

        it('does not report active filters when exclude_type is null', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        exclude_type: null,
                        keywords: [],
                        community: [],
                        bounds: null,
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(false);
        });

        it('does not report active filters when exclude_type is undefined', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(false);
        });
    });

    describe('legacy doi URL persistence', () => {
        it('preserves type=doi when exclude_type is set and type is empty', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        exclude_type: 'physical-object',
                        keywords: [],
                        community: [],
                        bounds: null,
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setKeywords(['Seismology']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('type=doi');
            expect(calledUrl).toContain('keywords%5B%5D=Seismology');
        });

        it('does not emit type=doi when exclude_type is absent', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setKeywords(['Seismology']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).not.toContain('type=doi');
        });

        it('does not emit type=doi when type slugs are explicitly set', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: ['dataset'],
                        exclude_type: 'physical-object',
                        keywords: [],
                        community: [],
                        bounds: null,
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setKeywords(['Seismology']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).not.toContain('type=doi');
            expect(calledUrl).toContain('type%5B%5D=dataset');
        });

        it('drops exclude_type when setType is called with empty array', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        exclude_type: 'physical-object',
                        keywords: [],
                        community: [],
                        bounds: null,
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setType([]);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).not.toContain('type=doi');
            expect(calledUrl).not.toContain('type');
        });
    });

    describe('setBounds', () => {
        it('navigates with bounds URL params', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.setBounds({ north: 53, south: 51, east: 14, west: 12 });
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('north=53.000000');
            expect(calledUrl).toContain('south=51.000000');
            expect(calledUrl).toContain('east=14.000000');
            expect(calledUrl).toContain('west=12.000000');
        });

        it('navigates without bounds params when null is passed', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        keywords: [],
                        community: [],
                        bounds: { north: 53, south: 51, east: 14, west: 12 },
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setBounds(null);
            });

            expect(routerMock.get).toHaveBeenCalledWith('/doi-search', {}, expect.objectContaining({ preserveState: true }));
        });

        it('preserves existing query and type when setting bounds', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: 'test', type: ['doi'], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setBounds({ north: 53, south: 51, east: 14, west: 12 });
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('q=test');
            expect(calledUrl).toContain('type%5B%5D=doi');
            expect(calledUrl).toContain('north=53.000000');
        });

        it('resets page to 1 when setting bounds', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 3 }));

            act(() => {
                result.current.setBounds({ north: 53, south: 51, east: 14, west: 12 });
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).not.toContain('page=');
        });
    });

    describe('setMapFilterEnabled', () => {
        it('removes regional bounds and records an explicit opt-out', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        keywords: [],
                        community: [],
                        bounds: { north: 53, south: 51, east: 14, west: 12 },
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setMapFilterEnabled(false);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toBe('/doi-search?map_filter=0');
        });

        it('returns to worldwide search and keeps other filters and the page when the result set is unchanged', () => {
            const filters = { ...defaultFilters, query: 'core', mapFilterEnabled: false };
            const { result } = renderHook(() => usePortalFilters({ filters, currentPage: 2, basePath: '/igsn-search' }));
            act(() => result.current.setMapFilterEnabled(true));
            expect(routerMock.get.mock.calls[0][0]).toBe('/igsn-search?q=core&page=2');
        });
    });

    describe('hasActiveFilters with bounds', () => {
        it('reports active filters when bounds are set', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        keywords: [],
                        community: [],
                        bounds: { north: 53, south: 51, east: 14, west: 12 },
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(true);
        });

        it('does not report active filters when bounds are null', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(false);
        });
    });

    describe('setTemporal', () => {
        it('navigates with temporal URL params', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.setTemporal({ dateType: 'Created', yearFrom: 2010, yearTo: 2020 });
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('date_type=Created');
            expect(calledUrl).toContain('year_from=2010');
            expect(calledUrl).toContain('year_to=2020');
        });

        it('navigates without temporal params when null is passed', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        keywords: [],
                        community: [],
                        bounds: null,
                        temporal: { dateType: 'Created', yearFrom: 2010, yearTo: 2020 },
                    },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setTemporal(null);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).not.toContain('date_type');
            expect(calledUrl).not.toContain('year_from');
            expect(calledUrl).not.toContain('year_to');
        });

        it('preserves existing query and bounds when setting temporal', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: 'test',
                        type: ['doi'],
                        keywords: [],
                        community: [],
                        bounds: { north: 53, south: 51, east: 14, west: 12 },
                        temporal: null,
                    },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setTemporal({ dateType: 'Collected', yearFrom: 2000, yearTo: 2024 });
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('q=test');
            expect(calledUrl).toContain('type%5B%5D=doi');
            expect(calledUrl).toContain('north=53.000000');
            expect(calledUrl).toContain('date_type=Collected');
            expect(calledUrl).toContain('year_from=2000');
            expect(calledUrl).toContain('year_to=2024');
        });

        it('resets page to 1 when setting temporal', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 3 }));

            act(() => {
                result.current.setTemporal({ dateType: 'Created', yearFrom: 2010, yearTo: 2020 });
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).not.toContain('page=');
        });
    });

    describe('hasActiveFilters with temporal', () => {
        it('reports active filters when temporal is set', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: {
                        ...defaultFilters,
                        query: null,
                        type: [],
                        keywords: [],
                        community: [],
                        bounds: null,
                        temporal: { dateType: 'Created', yearFrom: 2010, yearTo: 2020 },
                    },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(true);
        });

        it('does not report active filters when temporal is null', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, query: null, type: [], keywords: [], community: [], bounds: null, temporal: null },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(false);
        });
    });

    describe('setFreeKeywords', () => {
        it('navigates with free_keywords[] URL params', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.setFreeKeywords(['Seismology', 'Geology']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('free_keywords%5B%5D=Seismology');
            expect(calledUrl).toContain('free_keywords%5B%5D=Geology');
        });

        it('drops legacy keywords when free keywords are applied', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, keywords: ['Legacy Keyword'] },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setFreeKeywords(['Seismology']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('free_keywords%5B%5D=Seismology');
            expect(calledUrl).not.toContain('keywords%5B%5D=Legacy+Keyword');
        });

        it('reports active filters when free keywords are set', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, freeKeywords: ['Seismology'] },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(true);
        });
    });

    describe('setSearchAndKeywords', () => {
        it('atomically clears text and applies an exact free keyword', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: { ...defaultFilters, query: 'seis' }, currentPage: 2 }));

            act(() => result.current.setSearchAndKeywords('', ['Seismology']));

            expect(routerMock.get).toHaveBeenCalledOnce();
            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('free_keywords%5B%5D=Seismology');
            expect(calledUrl).not.toContain('q=');
            expect(calledUrl).not.toContain('page=');
        });

        it('preserves legacy keyword URLs when explicitly requested', () => {
            const { result } = renderHook(() =>
                usePortalFilters({ filters: { ...defaultFilters, query: 'seis', keywords: ['Existing'] }, currentPage: 1 }),
            );

            act(() => result.current.setSearchAndKeywords('', ['Existing', 'Seismology'], true));

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('keywords%5B%5D=Existing');
            expect(calledUrl).toContain('keywords%5B%5D=Seismology');
            expect(calledUrl).not.toContain('free_keywords');
        });
    });

    describe('setThesaurusKeywords', () => {
        it('navigates with thesaurus_keywords[] URL params', () => {
            const { result } = renderHook(() => usePortalFilters({ filters: defaultFilters, currentPage: 1 }));

            act(() => {
                result.current.setThesaurusKeywords(['earth-science', 'solid-earth']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('thesaurus_keywords%5B%5D=earth-science');
            expect(calledUrl).toContain('thesaurus_keywords%5B%5D=solid-earth');
        });

        it('drops legacy keywords when thesaurus keywords are applied', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, keywords: ['Legacy Keyword'] },
                    currentPage: 1,
                }),
            );

            act(() => {
                result.current.setThesaurusKeywords(['earth-science']);
            });

            const calledUrl = routerMock.get.mock.calls[0][0] as string;
            expect(calledUrl).toContain('thesaurus_keywords%5B%5D=earth-science');
            expect(calledUrl).not.toContain('keywords%5B%5D=Legacy+Keyword');
        });

        it('reports active filters when thesaurus keywords are set', () => {
            const { result } = renderHook(() =>
                usePortalFilters({
                    filters: { ...defaultFilters, thesaurusKeywords: ['earth-science'] },
                    currentPage: 1,
                }),
            );

            expect(result.current.hasActiveFilters).toBe(true);
        });
    });
});

import { router } from '@inertiajs/react';
import { useCallback, useMemo } from 'react';

import type { PortalVisit } from '@/hooks/use-portal-navigation';
import { buildPortalFilterUrl, mergePortalFilters } from '@/lib/portal-filter-url';
import type { GeoBounds, PortalBasePath, PortalFilters, PortalSort, PublicationYearRange, TemporalFilterValue } from '@/types/portal';

interface UsePortalFiltersOptions {
    filters: PortalFilters;
    currentPage: number;
    basePath?: PortalBasePath;
    perPage?: number | null;
    navigate?: PortalVisit;
}

const defaultVisit: PortalVisit = (url, data, options) => router.get(url, data, options);

interface UsePortalFiltersReturn {
    filters: PortalFilters;
    setSearch: (query: string) => void;
    setType: (type: string[]) => void;
    setCommunity: (community: string[]) => void;
    setKeywords: (keywords: string[]) => void;
    addKeyword: (keyword: string) => void;
    removeKeyword: (keyword: string) => void;
    setFreeKeywords: (keywords: string[]) => void;
    setSearchAndKeywords: (query: string, keywords: string[], useLegacyKeywords?: boolean) => void;
    setThesaurusKeywords: (nodeIds: string[]) => void;
    setSampleTypes: (values: string[]) => void;
    setMaterials: (values: string[]) => void;
    setClassifications: (values: string[]) => void;
    setGeologicalAges: (values: string[]) => void;
    setGeologicalUnits: (values: string[]) => void;
    setBounds: (bounds: GeoBounds | null) => void;
    setMapFilterEnabled: (enabled: boolean) => void;
    setTemporal: (temporal: TemporalFilterValue | null) => void;
    setPublicationYears: (years: PublicationYearRange | null) => void;
    setSort: (sort: PortalSort) => void;
    clearFilters: () => void;
    clearTopic: () => void;
    hasActiveFilters: boolean;
}

/**
 * Hook for managing portal filter state via URL parameters.
 *
 * All filter changes are persisted to the URL for bookmarking/sharing
 * and trigger an Inertia page reload to fetch filtered results.
 */
export function usePortalFilters({
    filters,
    currentPage,
    basePath = '/doi-search',
    perPage = null,
    navigate = defaultVisit,
}: UsePortalFiltersOptions): UsePortalFiltersReturn {
    const updateFilters = useCallback(
        (newFilters: Partial<PortalFilters>, resetPage = true, preserveScroll = true, searchSubmit = false) => {
            const resolvedFilters = mergePortalFilters(filters, newFilters);
            const url = buildPortalFilterUrl(resolvedFilters, basePath, !resetPage && currentPage > 1 ? currentPage : null, perPage);

            navigate(url, {}, { preserveState: true, preserveScroll, ...(searchSubmit ? { headers: { 'X-Ernie-Search-Intent': 'submit' } } : {}) });
        },
        [basePath, filters, currentPage, perPage, navigate],
    );

    const setSearch = useCallback(
        (query: string) => {
            updateFilters({ query }, true, true, true);
        },
        [updateFilters],
    );

    const setType = useCallback(
        (type: string[]) => {
            updateFilters({ type }, true);
        },
        [updateFilters],
    );

    const setCommunity = useCallback(
        (community: string[]) => {
            updateFilters({ community }, true, false);
        },
        [updateFilters],
    );

    const setKeywords = useCallback(
        (keywords: string[]) => {
            updateFilters({ keywords }, true);
        },
        [updateFilters],
    );

    const addKeyword = useCallback(
        (keyword: string) => {
            const current = filters.keywords ?? [];
            if (!current.includes(keyword)) {
                updateFilters({ keywords: [...current, keyword] }, true);
            }
        },
        [updateFilters, filters.keywords],
    );

    const removeKeyword = useCallback(
        (keyword: string) => {
            const current = filters.keywords ?? [];
            updateFilters({ keywords: current.filter((k) => k !== keyword) }, true);
        },
        [updateFilters, filters.keywords],
    );

    const setFreeKeywords = useCallback(
        (freeKeywords: string[]) => {
            updateFilters({ freeKeywords }, true);
        },
        [updateFilters],
    );

    const setSearchAndKeywords = useCallback(
        (query: string, keywords: string[], useLegacyKeywords = false) => {
            updateFilters(useLegacyKeywords ? { query, keywords } : { query, freeKeywords: keywords }, true);
        },
        [updateFilters],
    );

    const setThesaurusKeywords = useCallback(
        (thesaurusKeywords: string[]) => {
            updateFilters({ thesaurusKeywords }, true);
        },
        [updateFilters],
    );

    const setSampleTypes = useCallback((sampleTypes: string[]) => updateFilters({ sampleTypes }, true), [updateFilters]);

    const setMaterials = useCallback((materials: string[]) => updateFilters({ materials }, true), [updateFilters]);

    const setClassifications = useCallback((classifications: string[]) => updateFilters({ classifications }, true), [updateFilters]);

    const setGeologicalAges = useCallback((geologicalAges: string[]) => updateFilters({ geologicalAges }, true), [updateFilters]);

    const setGeologicalUnits = useCallback((geologicalUnits: string[]) => updateFilters({ geologicalUnits }, true), [updateFilters]);

    const setBounds = useCallback(
        (bounds: GeoBounds | null) => {
            updateFilters({ mapFilterEnabled: true, bounds }, true);
        },
        [updateFilters],
    );

    const setMapFilterEnabled = useCallback(
        (enabled: boolean) => updateFilters({ mapFilterEnabled: enabled, bounds: null }, filters.bounds !== null),
        [filters.bounds, updateFilters],
    );

    const setTemporal = useCallback(
        (temporal: TemporalFilterValue | null) => {
            updateFilters({ temporal }, true);
        },
        [updateFilters],
    );

    const setPublicationYears = useCallback(
        (publicationYears: PublicationYearRange | null) => updateFilters({ publicationYears }, true),
        [updateFilters],
    );

    const setSort = useCallback((sort: PortalSort) => updateFilters({ sort }, true, false), [updateFilters]);

    const clearFilters = useCallback(() => {
        // The order and the page size are settings of the list, not filters.
        const url = filters.sort ? `${basePath}?sort=${filters.sort}` : basePath;
        navigate(url, perPage === null ? {} : { per_page: perPage }, { preserveState: true, preserveScroll: true });
    }, [basePath, filters.sort, perPage, navigate]);

    const clearTopic = useCallback(() => {
        // Inertia updates the URL before React commits new props. Read that URL
        // so removing a topic immediately after a search preserves its filters.
        const params = new URLSearchParams(window.location.search);
        params.delete('topic');
        params.delete('page');
        if (perPage !== null && !params.has('per_page')) {
            params.set('per_page', String(perPage));
        }
        const query = params.toString();
        navigate(`${basePath}${query ? `?${query}` : ''}`, {}, { preserveState: true, preserveScroll: true });
    }, [basePath, perPage, navigate]);

    const hasActiveFilters = useMemo(() => {
        return (
            (basePath === '/doi-search' && filters.topic != null) ||
            (filters.query !== null && filters.query.trim() !== '') ||
            (filters.type !== undefined && filters.type.length > 0) ||
            filters.exclude_type != null ||
            (filters.community !== undefined && filters.community.length > 0) ||
            (filters.keywords !== undefined && filters.keywords.length > 0) ||
            (filters.freeKeywords !== undefined && filters.freeKeywords.length > 0) ||
            (filters.thesaurusKeywords !== undefined && filters.thesaurusKeywords.length > 0) ||
            (filters.sampleTypes?.length ?? 0) > 0 ||
            (filters.materials?.length ?? 0) > 0 ||
            (filters.classifications?.length ?? 0) > 0 ||
            (filters.geologicalAges?.length ?? 0) > 0 ||
            (filters.geologicalUnits?.length ?? 0) > 0 ||
            filters.bounds !== null ||
            filters.temporal !== null ||
            filters.publicationYears != null
        );
    }, [basePath, filters]);

    return {
        filters,
        setSearch,
        setType,
        setCommunity,
        setKeywords,
        addKeyword,
        removeKeyword,
        setFreeKeywords,
        setSearchAndKeywords,
        setThesaurusKeywords,
        setSampleTypes,
        setMaterials,
        setClassifications,
        setGeologicalAges,
        setGeologicalUnits,
        setBounds,
        setMapFilterEnabled,
        setTemporal,
        setPublicationYears,
        setSort,
        clearFilters,
        clearTopic,
        hasActiveFilters,
    };
}

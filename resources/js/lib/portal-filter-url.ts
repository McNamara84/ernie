import type { PortalBasePath, PortalFilters, PortalMapViewport } from '@/types/portal';

import { isPortalWorld } from './portal-map-bounds';
import { clampPortalMapZoom } from './portal-map-zoom';

function appendArrayParams(params: URLSearchParams, key: string, values: string[]): void {
    values.forEach((value) => {
        params.append(`${key}[]`, value);
    });
}

/** Start a fresh DOI search with exactly this stored community name. */
export function buildCommunitySearchUrl(communityName: string): string {
    return buildPortalFilterUrl({
        query: null,
        type: [],
        keywords: [],
        sampleTypes: [],
        materials: [],
        classifications: [],
        geologicalAges: [],
        geologicalUnits: [],
        community: [communityName],
        bounds: null,
        temporal: null,
    });
}

function buildPortalMapParams(filters: PortalFilters, viewport: PortalMapViewport, basePath: PortalBasePath): URLSearchParams {
    const filterUrl = buildPortalFilterUrl(filters, basePath);
    const queryString = filterUrl.includes('?') ? filterUrl.slice(filterUrl.indexOf('?') + 1) : '';
    const params = new URLSearchParams(queryString);

    // The map shows the same locations in every order, so a new order must not load it again.
    params.delete('sort');
    params.set('viewport[north]', viewport.north.toFixed(6));
    params.set('viewport[south]', viewport.south.toFixed(6));
    params.set('viewport[east]', viewport.east.toFixed(6));
    params.set('viewport[west]', viewport.west.toFixed(6));
    params.set('viewport[width]', String(Math.max(1, Math.round(viewport.width))));
    params.set('viewport[height]', String(Math.max(1, Math.round(viewport.height))));

    return params;
}

export function mergePortalFilters(filters: PortalFilters, nextFilters: Partial<PortalFilters>): PortalFilters {
    const freeKeywords = nextFilters.freeKeywords !== undefined ? nextFilters.freeKeywords : (filters.freeKeywords ?? []);
    const thesaurusKeywords = nextFilters.thesaurusKeywords !== undefined ? nextFilters.thesaurusKeywords : (filters.thesaurusKeywords ?? []);
    const sampleTypes = nextFilters.sampleTypes !== undefined ? nextFilters.sampleTypes : (filters.sampleTypes ?? []);
    const materials = nextFilters.materials !== undefined ? nextFilters.materials : (filters.materials ?? []);
    const classifications = nextFilters.classifications !== undefined ? nextFilters.classifications : (filters.classifications ?? []);
    const geologicalAges = nextFilters.geologicalAges !== undefined ? nextFilters.geologicalAges : (filters.geologicalAges ?? []);
    const geologicalUnits = nextFilters.geologicalUnits !== undefined ? nextFilters.geologicalUnits : (filters.geologicalUnits ?? []);
    const keywords =
        nextFilters.keywords !== undefined ? nextFilters.keywords : freeKeywords.length > 0 || thesaurusKeywords.length > 0 ? [] : filters.keywords;

    return {
        ...filters,
        ...nextFilters,
        exclude_type: nextFilters.type !== undefined ? null : filters.exclude_type,
        keywords,
        freeKeywords,
        thesaurusKeywords,
        sampleTypes,
        materials,
        classifications,
        geologicalAges,
        geologicalUnits,
    };
}

export function buildPortalFilterUrl(
    filters: PortalFilters,
    basePath: PortalBasePath = '/doi-search',
    page: number | null = null,
    perPage: number | null = null,
): string {
    const params = new URLSearchParams();
    const hasSplitKeywordFilters = (filters.freeKeywords?.length ?? 0) > 0 || (filters.thesaurusKeywords?.length ?? 0) > 0;

    if (basePath === '/doi-search' && filters.topic) {
        params.set('topic', filters.topic.slug);
    }

    if (filters.query && filters.query.trim() !== '') {
        params.set('q', filters.query.trim());
    }

    if (basePath !== '/igsn-search' && filters.type.length > 0) {
        appendArrayParams(params, 'type', filters.type);
    } else if (basePath !== '/igsn-search' && filters.exclude_type) {
        params.set('type', 'doi');
    }

    if (filters.community.length > 0) {
        appendArrayParams(params, 'community', filters.community);
    }

    if (!hasSplitKeywordFilters && filters.keywords.length > 0) {
        appendArrayParams(params, 'keywords', filters.keywords);
    }

    if ((filters.freeKeywords?.length ?? 0) > 0) {
        appendArrayParams(params, 'free_keywords', filters.freeKeywords ?? []);
    }

    if (basePath !== '/igsn-search' && (filters.thesaurusKeywords?.length ?? 0) > 0) {
        appendArrayParams(params, 'thesaurus_keywords', filters.thesaurusKeywords ?? []);
    }

    if (basePath === '/igsn-search') {
        appendArrayParams(params, 'sample_types', filters.sampleTypes ?? []);
        appendArrayParams(params, 'materials', filters.materials ?? []);
        appendArrayParams(params, 'classifications', filters.classifications ?? []);
        appendArrayParams(params, 'geological_ages', filters.geologicalAges ?? []);
        appendArrayParams(params, 'geological_units', filters.geologicalUnits ?? []);
    }

    if (filters.mapFilterEnabled === false) {
        params.set('map_filter', '0');
    } else if (filters.bounds && !isPortalWorld(filters.bounds)) {
        params.set('north', filters.bounds.north.toFixed(6));
        params.set('south', filters.bounds.south.toFixed(6));
        params.set('east', filters.bounds.east.toFixed(6));
        params.set('west', filters.bounds.west.toFixed(6));
    }

    if (filters.temporal) {
        params.set('date_type', filters.temporal.dateType);
        params.set('year_from', String(filters.temporal.yearFrom));
        params.set('year_to', String(filters.temporal.yearTo));
    }

    if (filters.publicationYears?.from != null) {
        params.set('publication_year_from', String(filters.publicationYears.from));
    }

    if (filters.publicationYears?.to != null) {
        params.set('publication_year_to', String(filters.publicationYears.to));
    }

    if (filters.sort) {
        params.set('sort', filters.sort);
    }

    if (page !== null && page > 1) {
        params.set('page', String(page));
    }

    if (perPage !== null) {
        params.set('per_page', String(perPage));
    }

    const queryString = params.toString();

    return queryString ? `${basePath}?${queryString}` : basePath;
}

/** Preserve the server's exact filter inputs so its count fingerprint stays identical. */
export function buildPortalCountUrl(currentSearch: string, basePath: PortalBasePath, perPage: number): string {
    const original = new URLSearchParams(currentSearch);
    const params = new URLSearchParams();
    const hasCommunity = Array.from(original.keys()).some((key) => /^community(?:\[|$)/.test(key));
    for (const [key, value] of original) {
        if (/^datacenter(?:\[|$)/.test(key)) {
            if (!hasCommunity) params.append(key.replace('datacenter', 'community'), value);
        } else {
            params.append(key, value);
        }
    }
    params.delete('page');
    // Put the resolved scalar last so it also overrides array values in a copied URL.
    params.delete('per_page');
    params.set('per_page', String(perPage));

    if (basePath === '/igsn-search') {
        params.delete('type');
        params.delete('topic');
        params.delete('topic[]');
        params.delete('type[]');
        params.delete('thesaurus_keywords');
        params.delete('thesaurus_keywords[]');
    }

    const queryString = params.toString();

    return queryString ? `${basePath}/count?${queryString}` : `${basePath}/count`;
}

/** Build the lightweight map request while preserving the list's active filters. */
export function buildPortalMapUrl(
    filters: PortalFilters,
    viewport: PortalMapViewport,
    includeExtent: boolean,
    basePath: PortalBasePath,
    maxZoom: number,
): string {
    const params = buildPortalMapParams(filters, viewport, basePath);
    params.set('zoom', String(clampPortalMapZoom(viewport.zoom, maxZoom)));

    if (includeExtent) {
        params.set('include_extent', '1');
    }

    return `${basePath}/map?${params.toString()}`;
}

/** Build a bounded request for the individually hydrated members of a map cluster. */
export function buildPortalMapClusterMembersUrl(
    filters: PortalFilters,
    viewport: PortalMapViewport,
    clusterId: string,
    page: number,
    basePath: PortalBasePath,
): string {
    const params = buildPortalMapParams(filters, viewport, basePath);
    params.set('page', String(Math.max(1, Math.round(page))));

    return `${basePath}/map/clusters/${encodeURIComponent(clusterId)}?${params.toString()}`;
}

/** Build the on-demand citation and abstract endpoint for one portal result. */
export function buildPortalResourcePreviewUrl(resourceId: number, basePath: PortalBasePath): string {
    if (!Number.isSafeInteger(resourceId) || resourceId <= 0) {
        throw new RangeError('Portal resource IDs must be positive safe integers.');
    }

    return `${basePath}/resources/${resourceId}/preview`;
}

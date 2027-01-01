/**
 * Portal types for the public dataset discovery page.
 */

import type { BasemapConfig } from '@/types/basemap';
import type { PartySearchMatch } from '@/types/party-search';

export type PortalKind = 'doi' | 'igsn';
export type PortalBasePath = '/doi-search' | '/igsn-search';

export const PORTAL_PAGE_SIZES = [20, 50, 100] as const;

export interface PortalContext {
    kind: PortalKind;
    title: 'Data Portal' | 'IGSN Portal';
    basePath: PortalBasePath;
    showResourceTypeFilter: boolean;
}

export interface PortalMapConfig {
    maxZoom: number;
    basemap: BasemapConfig;
}

/**
 * Creator information in citation format.
 */
export interface PortalCreator {
    name: string;
    givenName?: string | null;
}

/**
 * Geographic point coordinates.
 */
export interface GeoPoint {
    lat: number;
    lng: number;
}

/**
 * Geographic bounding box.
 */
export interface GeoBounds {
    north: number;
    south: number;
    east: number;
    west: number;
}

/**
 * Geographic location data for map display.
 */
export interface PortalGeoLocation {
    id: number;
    type: 'point' | 'box' | 'polygon' | 'line' | 'unknown';
    point: GeoPoint | null;
    bounds: GeoBounds | null;
    polygon: GeoPoint[] | null;
}

/**
 * Resource data for portal display.
 */
export interface PortalResource {
    id: number;
    doi: string | null;
    title: string;
    creators: PortalCreator[];
    searchMatches: PartySearchMatch[];
    sampleNameMatches?: PortalSampleNameMatch[];
    year: number | null;
    resourceType: string;
    resourceTypeSlug: string | null;
    isIgsn: boolean;
    presentation?: PortalMapPresentation;
    igsn?: PortalMapIgsnSummary | null;
    geoLocations: PortalGeoLocation[];
    landingPageUrl: string | null;
}

export interface PortalSampleNameMatch {
    label: 'Local accession number' | 'Local sample name';
    display_value: string;
}

/** On-demand citation and abstract shown from a portal result row. */
export interface PortalResourcePreview {
    resourceId: number;
    citation: {
        styleId: 'apa-7';
        label: string;
        text: string;
    };
    abstract: string | null;
}

/**
 * Pagination information.
 */
export interface PortalPagination {
    current_page: number;
    last_page: number | null;
    per_page: number;
    total: number | null;
    from: number;
    to: number;
    has_more: boolean;
    count_status: 'pending' | 'ready' | 'failed';
    filter_fingerprint: string;
}

/**
 * Active filter state.
 */
export interface PortalFilters {
    topic?: { slug: string; label: string } | null;
    query: string | null;
    type: string[];
    exclude_type?: string | null;
    keywords: string[];
    freeKeywords?: string[];
    thesaurusKeywords?: string[];
    sampleTypes: string[];
    materials: string[];
    classifications: string[];
    geologicalAges: string[];
    geologicalUnits: string[];
    community: string[];
    /** Absent from page history created before the map toggle was persisted. */
    mapFilterEnabled?: boolean;
    bounds: GeoBounds | null;
    temporal: TemporalFilterValue | null;
    /** Absent from page history created before this filter existed. */
    publicationYears?: PublicationYearRange | null;
    /** The order chosen by the visitor, or null for the default order. */
    sort?: PortalSort | null;
}

/** Publication years to include. An open side has no limit. */
export interface PublicationYearRange {
    from: number | null;
    to: number | null;
}

export type PortalSort = 'relevance' | 'recent' | 'year-desc' | 'year-asc' | 'title-asc' | 'title-desc';

/** The order of the shown results and the orders that fit the current search. */
export interface PortalSorting {
    active: PortalSort;
    options: PortalSort[];
}

/**
 * Temporal date types available for filtering.
 */
export type TemporalDateType = 'Created' | 'Collected' | 'Coverage';

/**
 * Year range for a single date type.
 */
export interface TemporalYearRange {
    min: number;
    max: number;
}

/**
 * Available temporal ranges from backend (keyed by date type slug).
 */
export type TemporalRange = Partial<Record<TemporalDateType, TemporalYearRange>>;

/**
 * Active temporal filter value.
 */
export interface TemporalFilterValue {
    dateType: TemporalDateType;
    yearFrom: number;
    yearTo: number;
}

/**
 * Keyword suggestion for autocomplete.
 */
export interface KeywordSuggestion {
    value: string;
    scheme: string | null;
    count: number;
}

/**
 * Thesaurus tree data used by the portal filter sidebar.
 */
export interface PortalThesaurusFacet {
    scheme: string;
    roots: import('@/types/vocabulary').VocabularyKeyword[];
}

/**
 * Props for the portal page.
 */
export interface PortalPageProps {
    portal: PortalContext;
    mapConfig: PortalMapConfig;
    resources: PortalResource[];
    pagination: PortalPagination;
    filters: PortalFilters;
    /** Absent from page history created before results could be sorted. */
    sorting?: PortalSorting;
    thesaurusFacets?: PortalThesaurusFacet[];
    igsnFacets?: PortalIgsnFacets | null;
    temporalRange: TemporalRange;
    resourceTypeFacets: ResourceTypeFacet[];
    communityFacets: CommunityFacet[];
}

/** A counted exact-value option for an IGSN metadata facet. */
export interface PortalValueFacet {
    value: string;
    label: string;
    count: number;
}

/** A counted node in the controlled IGSN material hierarchy. */
export interface PortalTreeFacet extends PortalValueFacet {
    children: PortalTreeFacet[];
}

export type PortalClassificationFacetType = 'rock' | 'mineral' | 'biology' | 'unclassified';

export interface PortalClassificationFacetGroup {
    type: PortalClassificationFacetType;
    label: string;
    options: PortalValueFacet[];
}

export interface PortalIgsnFacets {
    sampleTypes: PortalValueFacet[];
    materials: PortalTreeFacet[];
    classifications: PortalClassificationFacetGroup[];
    geologicalAges: PortalValueFacet[];
    geologicalUnits: PortalValueFacet[];
}

/** Technical map viewport used by the asynchronous map endpoint. */
export interface PortalMapViewport extends GeoBounds {
    width: number;
    height: number;
    zoom: number;
}

export interface PortalMapResourceSummary {
    id: number;
    identifier: string | null;
    title: string;
    resourceType: { slug: string; name: string } | null;
    presentation?: PortalMapPresentation;
    igsn?: PortalMapIgsnSummary | null;
    creators: PortalCreator[];
    landingPageUrl: string | null;
}

export type PortalMapVisualizationDimension = 'resource-type' | 'material';

export type PortalMapCategoryStatus = 'value' | 'not-applicable' | 'missing' | 'unrecognized';

export interface PortalMapPresentation {
    dimension: PortalMapVisualizationDimension;
    key: string;
    label: string;
    status: PortalMapCategoryStatus;
}

export interface PortalMapIgsnSummary {
    sampleType: string | null;
    material: string | null;
    materialLabel: string | null;
}

export interface PortalMapComposition {
    dimension: PortalMapVisualizationDimension;
    counts: Record<string, number>;
}

export type PortalMapGeometry =
    | { type: 'point'; latitude: number; longitude: number }
    | { type: 'box'; south: number; west: number; north: number; east: number }
    | { type: 'polygon' | 'line'; points: Array<{ latitude: number; longitude: number }> };

export interface PortalMapClusterFeature {
    kind: 'cluster';
    id: string;
    position: GeoPoint;
    bounds: GeoBounds;
    /** Bounds of the viewport-adjusted clustering anchors used for navigation. */
    navigationBounds?: GeoBounds;
    count: number;
    /** @deprecated Version 1 compatibility; prefer composition. */
    resourceTypeCounts: Record<string, number>;
    composition?: PortalMapComposition;
}

export interface PortalMapResourceFeature {
    kind: 'resource';
    id: string;
    position: GeoPoint;
    bounds: GeoBounds;
    geometry: PortalMapGeometry;
    resource: PortalMapResourceSummary;
}

export type PortalMapFeature = PortalMapClusterFeature | PortalMapResourceFeature;

export interface PortalMapResponse {
    schemaVersion: 1 | 2 | 3 | 4;
    features: PortalMapFeature[];
    meta: {
        requestedZoom: number;
        effectiveZoom: number;
        visibleLocations: number;
        returnedFeatures: number;
        totalLocations: number | null;
        /** Absent from responses that were cached before version 4. */
        totalResources?: number;
        resourcesWithoutPosition?: number;
        extent: GeoBounds | null;
        coarsened: boolean;
        visualizationDimension?: PortalMapVisualizationDimension;
    };
}

export interface PortalMapClusterMembersResponse {
    schemaVersion: 1;
    clusterId: string;
    total: number;
    members: PortalMapResourceFeature[];
    pagination: {
        currentPage: number;
        lastPage: number;
        perPage: number;
    };
}

/**
 * Resource type facet for filtering.
 */
export interface ResourceTypeFacet {
    slug: string;
    name: string;
    count: number;
}

/**
 * Community facet for filtering.
 */
export interface CommunityFacet {
    name: string;
    count: number;
}

/**
 * Type filter: array of selected resource type slugs.
 * An empty array means no filter (all types shown).
 */
export type PortalTypeFilter = string[];

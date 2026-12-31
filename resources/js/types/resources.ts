import type { DoiPublicationSummary } from '@/lib/datacite-registration';
/**
 * Shared type definitions for the resources feature.
 * These types are used across components and tests to ensure consistency.
 */
import type { PartySearchMatch, PartySearchRole } from '@/types/party-search';

export type ResourcePublicStatus = 'draft' | 'curation' | 'review' | 'embargo' | 'published' | 'dead';

export type ResourceSortKey =
    | 'id'
    | 'doi'
    | 'title'
    | 'resourcetypegeneral'
    | 'first_author'
    | 'year'
    | 'curator'
    | 'publicstatus'
    | 'created_at'
    | 'updated_at';

export type ResourceSortDirection = 'asc' | 'desc';

export interface ResourceSortState {
    key: ResourceSortKey;
    direction: ResourceSortDirection;
}

/**
 * Filter state for resources
 */
export interface ResourceFilterState {
    contact?: string;
    search?: string;
    resource_type?: string[];
    year_from?: number;
    year_to?: number;
    curator?: string[];
    status?: string[];
    community_id?: number;
    without_community?: boolean;
    without_spdx_license?: boolean;
    created_from?: string;
    created_to?: string;
    updated_from?: string;
    updated_to?: string;
}

/**
 * Available filter options from the backend
 */
export interface ResourceFilterOptions {
    resource_types: Array<{ name: string; slug: string }>;
    communities: Array<{ id: number; name: string }>;
    curators: string[];
    year_range: {
        min: number;
        max: number;
    };
    statuses: string[];
}

export interface ResourceListAuthor {
    givenName?: string | null;
    familyName?: string | null;
    name?: string;
}

export interface ResourceListLandingPage {
    id: number;
    is_published: boolean;
    public_url: string;
    preview_url?: string | null;
}

export type ResourcePartySearchRole = PartySearchRole;

export type ResourcePartySearchMatch = PartySearchMatch;

export interface ResourceListItem {
    id: number;
    doi?: string | null;
    year: number;
    version?: string | null;
    /** When the record was first saved in ERNIE, not the Created date of the metadata. */
    created_at?: string;
    /** When the record was last updated in ERNIE, not the Updated date of the metadata. */
    updated_at?: string;
    curator?: string;
    publicstatus?: string;
    resourcetypegeneral?: string;
    title?: string;
    first_author?: ResourceListAuthor | null;
    landingPage?: ResourceListLandingPage | null;
    doiPublication?: DoiPublicationSummary | null;
    search_matches?: ResourcePartySearchMatch[];
    [key: string]: unknown;
}

export interface ResourceDoiActionItem extends Pick<ResourceListItem, 'id' | 'doi' | 'publicstatus' | 'title' | 'landingPage'> {
    [key: string]: unknown;
}

export function shouldUseUpdateMetadataLabel(resource: Pick<ResourceListItem, 'doi' | 'publicstatus' | 'landingPage'>): boolean {
    const hasExistingDoi = Boolean(resource.doi);

    return (
        hasExistingDoi && (resource.publicstatus === 'published' || resource.publicstatus === 'dead' || resource.landingPage?.is_published === true)
    );
}

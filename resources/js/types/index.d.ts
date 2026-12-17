import { InertiaLinkProps } from '@inertiajs/react';
import { LucideIcon } from 'lucide-react';

import type { CurationAccordionItemValue } from '@/lib/curation-accordion';

export type { CurationAccordionItemValue } from '@/lib/curation-accordion';

export type FontSize = 'regular' | 'large';

export type SidebarWorkspace = 'curation' | 'administration';

export type UserRole = 'beginner' | 'curator' | 'group_leader' | 'admin';

export interface Auth {
    user: User;
}

export interface BreadcrumbItem {
    title: string;
    href: string;
}

export interface NavGroup {
    title: string;
    items: NavItem[];
}

export interface NavItem {
    title: string;
    href: NonNullable<InertiaLinkProps['href']>;
    icon?: LucideIcon | null;
    isActive?: boolean;
    disabled?: boolean;
    openInNewTab?: boolean;
    rel?: string;
    separator?: boolean;
    badge?: number | string;
    showZeroBadge?: boolean;
    badgeTone?: 'default' | 'primary' | 'warning';
    tourId?: string;
    /**
     * Optional callback invoked on hover/focus of the navigation item.
     * Used to prefetch query data (e.g. vocabularies for the editor) before
     * the user actually clicks the link.
     */
    onPrefetch?: () => void;
}

export interface AssessmentAverageSummary {
    resources: number | null;
    igsns: number | null;
    formatted: string | null;
}

export interface SharedData {
    publicHomeEnabled: boolean;
    publicCommunitiesEnabled: boolean;
    pathPrefix?: string;
    serverToday?: string;
    canReleaseData?: boolean;
    name: string;
    quote: { message: string; author: string };
    auth: Auth;
    sidebarOpen: boolean;
    fontSizePreference: FontSize;
    curationAccordionOpenItems: CurationAccordionItemValue[] | null;
    curationAccordionRevision: number | null;
    dataResourceCount?: number;
    igsnCount?: number;
    dataInstitutionCount?: number;
    igsnInstitutionCount?: number;
    pendingAssistanceTotalCount?: number;
    assessmentAverageSummary?: AssessmentAverageSummary | null;
    [key: string]: unknown;
}

export interface User {
    id: number;
    name: string;
    email: string;
    font_size_preference: FontSize;
    curation_accordion_open_items?: CurationAccordionItemValue[] | null;
    curation_accordion_revision?: number | null;
    role?: UserRole;
    role_label?: string;
    is_active?: boolean;
    // Gate-based permissions
    can_manage_users?: boolean;
    can_register_doi?: boolean;
    can_register_production_doi?: boolean;
    can_send_review_links?: boolean;
    can_delete_logs?: boolean;
    can_delete_published_resources?: boolean;
    // Granular access permissions (Issue #379)
    can_access_logs?: boolean;
    can_access_statistics?: boolean;
    can_access_users?: boolean;
    can_access_editor_settings?: boolean;
    can_manage_news?: boolean;
    can_access_database_dumps?: boolean;
    // Landing page management permission (Issue #375)
    can_manage_landing_pages?: boolean;
    can_delete_landing_pages?: boolean;
    can_manage_landing_page_templates?: boolean;
    // Assistance page permission
    can_access_assistance?: boolean;
    can_access_assessment?: boolean;
    can_access_contact_persons?: boolean;
    deactivated_at?: string | null;
    deactivated_by?: {
        id: number;
        name: string;
    } | null;
    avatar?: string;
    email_verified_at: string | null;
    created_at: string;
    updated_at: string;
    [key: string]: unknown; // This allows for additional properties...
}

export interface ResourceType {
    id: number;
    name: string;
}

export interface TitleType {
    id: number;
    name: string;
    slug: string;
}

export interface DateType {
    id: number;
    name: string;
    slug: string;
    description: string | null;
}

export interface DescriptionType {
    id: number;
    name: string;
    slug: string;
}

export interface License {
    id: number;
    identifier: string;
    name: string;
    uri?: string | null;
    scheme_uri?: string | null;
}

/**
 * Right type (DataCite 4.6 - replaces License in database)
 * Frontend continues to use "License" terminology for user familiarity
 */
export interface Right {
    id: number;
    identifier: string;
    name: string;
    uri?: string | null;
    scheme_uri?: string | null;
}

export interface Language {
    id: number;
    code: string;
    name: string;
}

/**
 * ContributorType (DataCite 4.6 - replaces Role)
 * Standardized contributor types from DataCite schema
 */
export interface ContributorType {
    id: number;
    name: string;
    slug: string;
}

/**
 * @deprecated Use ContributorType instead
 */
export interface Role {
    id: number;
    name: string;
    slug: string;
}

export interface RelatedIdentifier {
    id?: number;
    identifier: string;
    identifier_type: string;
    /** Client-only editor state; deliberately omitted from save payloads. */
    identifier_type_manually_selected?: boolean;
    relation_type: string;
    relation_type_information?: string | null;
    citation_label?: string | null;
    citation_proof?: string;
    citation_label_hash?: string;
    source?: 'relation_suggestion_assistant' | 'legacy_igsn_dif' | null;
    is_repository_curation?: boolean;
    position?: number;
    related_title?: string | null;
    related_metadata?: Record<string, unknown> | null;
}

export interface RelatedIdentifierFormData {
    identifier: string;
    identifierType: string;
    relationType: string;
    relationTypeInformation?: string | null;
    citationLabel?: string | null;
    citationProof?: string;
    originalCitationLabelHash?: string;
}

export type IdentifierType =
    | 'DOI'
    | 'URL'
    | 'Handle'
    | 'IGSN'
    | 'URN'
    | 'ISBN'
    | 'ISSN'
    | 'PURL'
    | 'RAiD'
    | 'ARK'
    | 'arXiv'
    | 'bibcode'
    | 'CSTR'
    | 'EAN13'
    | 'EISSN'
    | 'ISTC'
    | 'LISSN'
    | 'LSID'
    | 'PMID'
    | 'RRID'
    | 'SWHID'
    | 'UPC'
    | 'w3id';

export type RelationType =
    // Citation
    | 'Cites'
    | 'IsCitedBy'
    | 'References'
    | 'IsReferencedBy'
    // Documentation
    | 'Documents'
    | 'IsDocumentedBy'
    | 'Describes'
    | 'IsDescribedBy'
    // Versions
    | 'IsNewVersionOf'
    | 'IsPreviousVersionOf'
    | 'HasVersion'
    | 'IsVersionOf'
    | 'Continues'
    | 'IsContinuedBy'
    | 'Obsoletes'
    | 'IsObsoletedBy'
    | 'IsVariantFormOf'
    | 'IsOriginalFormOf'
    | 'IsIdenticalTo'
    // Compilation
    | 'HasPart'
    | 'IsPartOf'
    | 'Compiles'
    | 'IsCompiledBy'
    // Derivation
    | 'IsSourceOf'
    | 'IsDerivedFrom'
    // Supplement
    | 'IsSupplementTo'
    | 'IsSupplementedBy'
    // Software
    | 'Requires'
    | 'IsRequiredBy'
    // Metadata
    | 'HasMetadata'
    | 'IsMetadataFor'
    // Reviews
    | 'Reviews'
    | 'IsReviewedBy'
    // Translation
    | 'HasTranslation'
    | 'IsTranslationOf'
    // Other
    | 'IsPublishedIn'
    | 'Collects'
    | 'IsCollectedBy'
    | 'Other';

export interface MSLLaboratory {
    identifier: string;
    name: string;
    affiliation_name: string;
    affiliation_ror: string | null;
}

export interface MSLLaboratoryVocabularyEntry extends MSLLaboratory {
    display_name: string;
    affiliation_name: string;
    scientific_domain: string;
    country: string;
}

export interface MSLLaboratoriesResponse {
    version: string;
    lastUpdated: string;
    total: number;
    data: MSLLaboratoryVocabularyEntry[];
}

/**
 * Instrument selection from the combined B2INST and DataCite PIDINST vocabulary.
 * Used in the "Used Instruments" editor section.
 */
export interface InstrumentSelection {
    pid: string;
    pidType: string;
    name: string;
    resolution?: {
        status: 'matched' | 'identifier_conflict' | 'not_found' | 'ambiguous' | 'unavailable';
        identifiers?: { value: string; type: string; source: string }[];
    };
}

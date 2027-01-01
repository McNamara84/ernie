import type igsnFieldCatalog from '@data/igsn-landing-page-fields.json';

import type { ResourcePublicStatus } from '@/types/resources';

/**
 * Right column section identifiers for landing page templates.
 */
export type RightColumnSection =
    | 'descriptions'
    | 'abstract'
    | 'methods'
    | 'technical_info'
    | 'series_information'
    | 'table_of_contents'
    | 'other'
    | 'creators'
    | 'contributors'
    | 'funders'
    | 'keywords'
    | 'metadata_download'
    | 'location'
    | 'usage';

/**
 * Left column section identifiers for landing page templates.
 */
export type LeftColumnSection =
    | 'files'
    | 'licenses'
    | 'general'
    | 'sample_family'
    | 'acquisition'
    | 'igsn_methods'
    | 'igsn_drilling'
    | 'repositories'
    | 'citation'
    | 'dates'
    | 'contact'
    | 'model_description'
    | 'related_work';

/** Every independently movable module supported by IGSN templates. */
export type IgsnSection =
    | 'general'
    | 'sample_family'
    | 'acquisition'
    | 'igsn_methods'
    | 'igsn_drilling'
    | 'repositories'
    | 'licenses'
    | 'citation'
    | 'dates'
    | 'contact'
    | 'model_description'
    | 'related_work'
    | 'abstract'
    | 'methods'
    | 'technical_info'
    | 'series_information'
    | 'table_of_contents'
    | 'other'
    | 'creators'
    | 'contributors'
    | 'funders'
    | 'keywords'
    | 'metadata_download'
    | 'sample_image'
    | 'location'
    | 'map'
    | 'version_notice'
    | 'usage';

/** Every module supported by regular resource landing-page templates. */
export type ResourceSection =
    | 'files'
    | 'licenses'
    | 'citation'
    | 'dates'
    | 'contact'
    | 'related_work'
    | 'abstract'
    | 'methods'
    | 'technical_info'
    | 'series_information'
    | 'table_of_contents'
    | 'other'
    | 'creators'
    | 'contributors'
    | 'funders'
    | 'keywords'
    | 'metadata_download'
    | 'location'
    | 'usage';

export type CardTitleKey = Exclude<ResourceSection | IgsnSection, 'version_notice'> | 'key_publication' | 'dataset_description' | 'data_request';
export type CardTitles = Partial<Record<CardTitleKey, string>>;
export type IgsnFieldCard = keyof typeof igsnFieldCatalog;
export type IgsnField = { [K in IgsnFieldCard]: keyof (typeof igsnFieldCatalog)[K] }[IgsnFieldCard];
export type IgsnFieldLayout = Record<IgsnFieldCard, IgsnField[]>;

export type TemplateSection = LeftColumnSection | RightColumnSection | IgsnSection | ResourceSection;

/**
 * Section order configuration for landing page templates.
 */
export interface SectionOrder {
    rightColumn: TemplateSection[];
    leftColumn: TemplateSection[];
    hiddenSections?: TemplateSection[];
}

/**
 * Custom Landing Page Template
 *
 * Represents a user-created template configuration (cloned from default).
 * Templates define section order and optional custom logo.
 */
export interface LandingPageTemplateConfig {
    /** Primary key */
    id: number;

    /** Template display name */
    name: string;

    /** URL-safe slug (unique) */
    slug: string;

    /** Whether this is the immutable default template */
    is_default: boolean;

    /**
     * Template variant: distinguishes resource (DOI) templates from IGSN templates.
     * Drives which Inertia page component renders the landing page and which
     * default template is used when cloning.
     */
    template_type: 'resource' | 'igsn';

    /** Storage path for custom logo */
    logo_path: string | null;

    /** Original filename of uploaded logo */
    logo_filename: string | null;

    /** Computed URL to logo image */
    logo_url: string | null;

    card_titles?: CardTitles | null;
    igsn_field_layout?: IgsnFieldLayout | null;

    /** IGSN only: show N/A for metadata fields without a value (default) or leave them out */
    show_missing_values?: boolean;

    /** Ordered right column sections */
    right_column_order: TemplateSection[];

    /** Ordered left column sections */
    left_column_order: TemplateSection[];

    /** Ordered sections hidden from an IGSN landing page */
    hidden_sections: TemplateSection[];

    /** Number of creators shown initially on public landing pages */
    creator_display_limit: number;

    /** Number of contributors shown initially on public landing pages */
    contributor_display_limit: number;

    /** Number of citation authors shown before et al. */
    citation_author_display_limit: number;

    /** Date types hidden from the Dates module */
    excluded_date_type_ids: number[];

    /** Relation types hidden from the Related Work module */
    excluded_relation_type_ids: number[];

    /** ID of user who created this template */
    created_by: number | null;

    /** Creator user object (when loaded) */
    creator?: { id: number; name: string } | null;

    /** Number of landing pages using this template */
    landing_pages_count?: number;

    /** Communities inheriting this template */
    communities?: Array<{ id: number; name: string }>;

    /** Number of communities inheriting this template */
    communities_count?: number;

    /** Timestamps */
    created_at: string;
    updated_at: string;
}

/**
 * One landing page that uses a template, returned by `/landing-pages/{id}/usage`.
 */
export interface LandingPageTemplateUsageEntry {
    landing_page_id: number;
    resource_id: number;

    /** IGSN or DOI; null for drafts without an identifier */
    identifier: string | null;

    /** Main title of the Resource or Sample */
    title: string | null;

    is_published: boolean;

    /** IGSN or Resource list filtered to this record; null if it cannot be found by search */
    list_url: string | null;
}

/**
 * Landing pages and communities that still use a template (delete dialog).
 */
export interface LandingPageTemplateUsage {
    template_type: 'resource' | 'igsn';

    /** Number of all landing pages that use the template */
    total: number;

    /** Maximum number of entries in `landing_pages` */
    limit: number;

    landing_pages: LandingPageTemplateUsageEntry[];
    communities: Array<{ id: number; name: string }>;
}

export interface LandingPageTypeOption {
    id: number;
    name: string;
    slug: string;
    is_active: boolean;
}

export interface LandingPageTemplateCommunity {
    id: number;
    name: string;
    landing_page_template_id: number | null;
    landing_page_template_name: string | null;
    igsn_landing_page_template_id: number | null;
    igsn_landing_page_template_name: string | null;
}

/**
 * Lightweight template summary returned by `/api/landing-page-templates`.
 *
 * Only the fields the API actually returns – used in the SetupLandingPageModal dropdown.
 */
export interface LandingPageTemplateSummary {
    id: number;
    name: string;
    slug: string;
    is_default: boolean;
    template_type: 'resource' | 'igsn';
    logo_path: string | null;
    logo_url: string | null;
    right_column_order: TemplateSection[];
    left_column_order: TemplateSection[];
    creator_display_limit?: number;
    contributor_display_limit?: number;
    citation_author_display_limit?: number;
}

/**
 * Initial display limits for long people lists on landing pages.
 */
export interface LandingPageDisplayLimits {
    creators: number;
    contributors: number;
    citationAuthors: number;
}

export interface LandingPageTypeVisibility {
    excludedDateTypes: string[];
    excludedRelationTypes: string[];
}

/**
 * Server-rendered CSL citation style identifiers available on landing pages.
 *
 * The GFZ legacy style is deliberately not part of this union because it is
 * generated in the browser from the existing landing-page resource payload.
 */
export type LandingPageCitationStyleId = 'apa-7' | 'harvard' | 'copernicus' | 'agu' | 'gsa';

/**
 * One pre-rendered, sanitized bibliography entry.
 *
 * `html` is intended for the visible citation while `text` is the exact
 * clipboard representation. Failed styles remain in the payload with
 * `available: false` and null output fields.
 */
export interface LandingPageCitationStyle {
    id: LandingPageCitationStyleId;
    label: string;
    available: boolean;
    html: string | null;
    text: string | null;
}

/**
 * Landing Page Domain
 *
 * Represents a domain entry for external landing page URLs.
 * Managed by admins/group leaders on the /settings page.
 */
export interface LandingPageDomain {
    /** Primary key */
    id: number;

    /** Full domain URL including protocol and trailing slash (e.g., "https://geofon.gfz.de/") */
    domain: string;
}

/**
 * Download URL suggestion item.
 *
 * Used by the Setup Landing Page modal to suggest frequently reused base
 * domains and full download URLs.
 */
export interface LandingPageDownloadUrlSuggestionItem {
    /** Suggested domain or full URL value */
    value: string;

    /** Number of existing landing pages/files using this value */
    usage_count: number;
}

/**
 * Grouped download URL suggestions returned by the landing page API.
 */
export interface LandingPageDownloadUrlSuggestions {
    /** Base domain suggestions such as https://datapub.gfz.de/ */
    domains: LandingPageDownloadUrlSuggestionItem[];

    /** Full previously used download URLs */
    urls: LandingPageDownloadUrlSuggestionItem[];
}

/**
 * Landing Page File
 *
 * Represents a download file entry from the landing_page_files table.
 * Includes files retained from the completed legacy migration.
 */
export interface LandingPageFile {
    /** Primary key */
    id: number;

    /** Download URL */
    url: string;
    /** Curator-editable display label; the imported URL itself remains read-only */
    label?: string | null;
    format_id?: number | null;
    size_id?: number | null;

    /** Public tracked redirect URL used only on published landing pages */
    tracked_url?: string | null;

    /** Display order */
    position: number;
}

/**
 * Landing Page Link
 *
 * Represents an additional download link added by curators.
 * Displayed below the primary download link on the public landing page.
 */
export interface LandingPageLink {
    tracked_url?: string | null;
    /** Primary key (undefined for new unsaved links) */
    id?: number;

    /** Stable client-side identifier for new unsaved links (not sent to server) */
    _clientId?: string;

    /** Message of the server that rejected the URL (not sent to server) */
    _urlError?: string;

    /** Link URL */
    url: string;

    /** Curator-defined display text */
    label: string;

    /** Machine-readable role; omitted only by legacy cached client data */
    kind?: 'related' | 'download' | 'repository';
    format_id?: number | null;
    size_id?: number | null;

    /** Display order (drag-and-drop) */
    position: number;
}

export interface LandingPageReviewStatus {
    manual: boolean;
    public_status: ResourcePublicStatus;
    disabled_reason: string | null;
}

/** Landing page configuration returned by authenticated setup. */
export interface LandingPageConfig {
    review_status?: LandingPageReviewStatus;
    is_tombstone?: boolean;
    tombstone_reason?: 'data_lost' | 'retracted' | 'legal_restriction' | 'other' | null;
    tombstone_statement?: string | null;
    tombstoned_at?: string | null;
    tombstone_revision?: number;
    /** Primary key */
    id: number;

    /** Foreign key to resources table */
    resource_id: number;

    /** Template identifier (e.g., 'default_gfz') */
    template: string;

    /** FK to landing_page_templates table (null = use built-in default) */
    landing_page_template_id?: number | null;

    /** Loaded custom template relation for hydrating dropdown state */
    landing_page_template?: LandingPageTemplateSummary | null;

    /** FTP URL for dataset downloads (optional) */
    ftp_url?: string | null;
    /** Optional display label for the primary download button */
    primary_download_label?: string | null;
    ftp_format_id?: number | null;
    ftp_size_id?: number | null;

    /** Whether automated downloads should be replaced by a data request form */
    downloads_unavailable?: boolean;

    /** Previously hidden stored URLs require an explicit activation before display. */
    download_activation_required?: boolean;

    /** Public tracked redirect URL used only on published landing pages */
    tracked_ftp_url?: string | null;

    /** FK to landing_page_domains (only for external template) */
    external_domain_id?: number | null;

    /** URL path appended to domain (only for external template) */
    external_path?: string | null;

    /** Computed: composed external URL (domain + path), null for internal pages */
    external_url?: string | null;

    /** The external domain object (loaded via relationship) */
    external_domain?: LandingPageDomain | null;

    /** Computed: contact form URL for data requests (internal route, not configurable) */
    contact_url?: string;

    /** Publication status: draft (preview-only) or published (public) */
    status: 'draft' | 'published';

    /** Preview token for draft mode (64 characters) */
    preview_token?: string | null;

    /** Timestamp when landing page was published */
    published_at?: string | null;

    /** View counter for analytics */
    view_count: number;

    /** Last time the landing page was viewed */
    last_viewed_at?: string | null;

    /** Creation timestamp */
    created_at: string;

    /** Last update timestamp */
    updated_at: string;

    /** Computed: public URL for landing page */
    public_url: string;

    /** Tokenized preview URL, omitted when the user cannot share an IGSN review link */
    preview_url?: string | null;

    /** Download file entries from landing_page_files table */
    files?: LandingPageFile[];

    /** Additional download links added by curators */
    links?: LandingPageLink[];
    available_formats?: Array<{ id: number; value: string }>;
    available_sizes?: Array<{ id: number; label: string; content_size: string }>;
}

/**
 * Affiliation data for creators/contributors on landing pages
 */
export interface LandingPageAffiliation {
    id: number;
    name: string;
    affiliation_identifier: string | null;
    affiliation_identifier_scheme: string | null;
}

/**
 * Creatorable entity or literal name awaiting collector review.
 */
export interface LandingPageCreatorable {
    type: string;
    /** Local entity id when available. */
    id: number | null;
    /** Person: given name */
    given_name: string | null;
    /** Person: family name */
    family_name: string | null;
    /** Person: ORCID or other identifier */
    name_identifier: string | null;
    name_identifier_scheme: string | null;
    /** Display name, including an untyped collector name. */
    name: string | null;
}

/**
 * Creator entry for landing pages
 */
export interface LandingPageCreator {
    id: number;
    position: number;
    /** Resource-scoped, display-only identity calculated by the landing-page transformer. */
    display_identity_key?: string | null;
    is_contact_person?: boolean;
    affiliations: LandingPageAffiliation[];
    creatorable: LandingPageCreatorable;
}

/**
 * Contributor entry for landing pages
 */
export interface LandingPageContributor {
    id: number;
    position: number;
    /** Resource-scoped, display-only identity calculated by the landing-page transformer. */
    display_identity_key?: string | null;
    contributor_types: string[];
    affiliations: LandingPageAffiliation[];
    contributorable: LandingPageCreatorable;
}

/**
 * Title entry for landing pages
 */
export interface LandingPageTitle {
    id: number;
    title: string;
    title_type: string | null;
    language?: string | null;
}

/**
 * Description entry for landing pages
 */
export interface LandingPageDescription {
    id: number;
    value: string;
    landing_page_html?: string | null;
    description_type: string | null;
    language?: string | null;
}

/**
 * License entry for landing pages
 */
export interface LandingPageLicense {
    /** Catalog right id; null while an imported statement is unresolved. */
    id: number | null;
    /** Stable id of the resource-specific rights statement. */
    resource_right_id?: number | null;
    /** Display name of the license */
    name: string;
    /** SPDX identifier (e.g., 'CC-BY-4.0'); null for custom licenses */
    spdx_id: string | null;
    /** URL to license text */
    reference: string | null;
    /** Rights scheme URI, e.g. SPDX scheme for SPDX licenses */
    scheme_uri?: string | null;
    /** Whether this entry is backed by the trusted catalog or raw imported metadata. */
    source?: 'catalog' | 'raw';
    /** Legacy: license name */
    rights?: string;
    /** Legacy: license URI */
    rights_uri?: string | null;
    /** Legacy: license identifier */
    rights_identifier?: string | null;
}

/**
 * Related identifier entry for landing pages
 */
export interface CitationLabelPart {
    text: string;
    italic: boolean;
}

export interface LandingPageRelatedIdentifier {
    id: number;
    /** The identifier value (e.g., DOI URL) */
    identifier: string;
    /** Identifier type (e.g., 'DOI', 'URL') */
    identifier_type: string;
    /** Relation type (e.g., 'IsSupplementTo', 'References') */
    relation_type: string;
    /** Persisted citation label for display without runtime DOI lookups */
    citation_label?: string | null;
    citation_label_parts?: CitationLabelPart[] | null;
    /** Internal ERNIE provenance assigned by a trusted server-side workflow */
    source?: 'relation_suggestion_assistant' | 'legacy_igsn_dif' | null;
    /** True when ERNIE added the identifier through repository curation */
    is_repository_curation?: boolean;
    /** General resource type (e.g., 'Dataset', 'Text') */
    resource_type_general?: string | null;
    /** Legacy: identifier value */
    value?: string;
    /** Legacy: related identifier type */
    related_identifier_type?: string;
    /** Related resource title (if available) */
    related_title?: string | null;
    /** Canonical IGSN handle when this DOI belongs to the configured IGSN namespace. */
    igsn?: string | null;
}

/**
 * Affiliation entry attached to a related-item creator or contributor.
 */
export interface LandingPageRelatedItemAffiliation {
    id: number;
    name: string;
    affiliation_identifier: string | null;
    scheme: string | null;
}

/**
 * Creator entry for an inline related-item (DataCite 4.7 relatedItem).
 */
export interface LandingPageRelatedItemCreator {
    id: number;
    name_type: 'Personal' | 'Organizational';
    name: string;
    given_name: string | null;
    family_name: string | null;
    name_identifier: string | null;
    name_identifier_scheme: string | null;
    scheme_uri: string | null;
    position: number;
    affiliations: LandingPageRelatedItemAffiliation[];
}

/**
 * Contributor entry for an inline related-item.
 */
export interface LandingPageRelatedItemContributor extends LandingPageRelatedItemCreator {
    contributor_type: string;
}

/**
 * Title entry for an inline related-item.
 */
export interface LandingPageRelatedItemTitle {
    id: number;
    title: string;
    title_type: string;
    language: string | null;
}

/**
 * Inline relatedItem entry (DataCite 4.7 Related Item Manager). Rendered on the
 * landing page alongside plain relatedIdentifiers with a visual distinction.
 */
export interface LandingPageRelatedItem {
    id: number;
    related_item_type: string;
    relation_type: string | null;
    relation_type_slug: string | null;
    publication_year: number | null;
    volume: string | null;
    issue: string | null;
    number: string | null;
    number_type: string | null;
    first_page: string | null;
    last_page: string | null;
    publisher: string | null;
    edition: string | null;
    identifier: string | null;
    identifier_type: string | null;
    related_metadata_scheme: string | null;
    scheme_uri: string | null;
    scheme_type: string | null;
    position: number;
    titles: LandingPageRelatedItemTitle[];
    creators: LandingPageRelatedItemCreator[];
    contributors: LandingPageRelatedItemContributor[];
    /** Canonical IGSN handle when this DOI belongs to the configured IGSN namespace. */
    igsn?: string | null;
}

/**
 * Funding reference entry for landing pages
 */
export interface LandingPageFundingReference {
    id: number;
    funder_name: string;
    funder_identifier: string | null;
    funder_identifier_type: string | null;
    award_number: string | null;
    award_uri: string | null;
    award_title: string | null;
    position: number;
}

/**
 * Subject/keyword entry for landing pages
 */
export interface LandingPageSubject {
    id: number;
    subject: string;
    subject_scheme: string | null;
    source_subject_scheme?: string | null;
    scheme_uri: string | null;
    value_uri: string | null;
    classification_code: string | null;
    breadcrumb_path?: string | null;
}

/**
 * Geo location point for landing pages
 */
export interface LandingPageGeoLocationPoint {
    point_latitude: number;
    point_longitude: number;
}

/**
 * Geo location box for landing pages
 */
export interface LandingPageGeoLocationBox {
    west_bound_longitude: number;
    east_bound_longitude: number;
    south_bound_latitude: number;
    north_bound_latitude: number;
}

/**
 * Geo location entry for landing pages
 */
export interface LandingPageGeoLocation {
    id: number;
    /** Place name description */
    place: string | null;
    /** Legacy: place name */
    geo_location_place?: string | null;
    /** Point: longitude coordinate */
    point_longitude: number | null;
    /** Point: latitude coordinate */
    point_latitude: number | null;
    /** Legacy: point as nested object */
    geo_location_point?: LandingPageGeoLocationPoint | null;
    /** Box: western boundary */
    west_bound_longitude: number | null;
    /** Box: eastern boundary */
    east_bound_longitude: number | null;
    /** Box: southern boundary */
    south_bound_latitude: number | null;
    /** Box: northern boundary */
    north_bound_latitude: number | null;
    /** Legacy: box as nested object */
    geo_location_box?: LandingPageGeoLocationBox | null;
    /** Polygon points for complex boundaries */
    polygon_points: Array<{ longitude: number; latitude: number }> | null;
    /** Explicit geo-location type: point, box, polygon, line */
    geo_type: string | null;
    elevation: number | null;
    elevation_unit: string | null;
    location_type: string | null;
    location_description: string | null;
    locality_description: string | null;
    country: string | null;
    province: string | null;
    county: string | null;
    city: string | null;
}

/**
 * Resource type for landing pages
 */
export interface LandingPageResourceType {
    id: number;
    name: string;
    type_general?: string;
}

/**
 * Contact person entry for landing pages.
 * Derived from creators with is_contact=true and contributors with ContributorType "ContactPerson".
 */
export interface LandingPageContactPerson {
    id: number;
    /** Full name */
    name: string;
    /** Given (first) name */
    given_name: string | null;
    /** Family (last) name */
    family_name: string | null;
    /** Person type (e.g., 'Person' or 'Institution') */
    type: string;
    /** Source: 'creator' or 'contributor' — indicates which model the contact person comes from */
    source: 'creator' | 'contributor';
    /** Affiliations */
    affiliations: Array<{
        name: string;
        identifier: string | null;
        scheme: string | null;
    }>;
    /** ORCID identifier as a bare ID or full ORCID URL */
    orcid: string | null;
    /** Personal/institutional website */
    website: string | null;
    /** Whether email is available (for contact form) */
    has_email: boolean;
    /** Email address (only when exposed by backend) */
    email?: string;
}

/** Safe public descriptor for a server-side IGSN repository contact. */
export interface LandingPageRepositoryContact {
    type: 'current' | 'original';
    /** Display label with all email addresses removed. */
    label: string;
    /** Whether the backend can route a protected contact request. */
    has_email: boolean;
}

/**
 * Resource date entry for landing pages.
 */
export interface LandingPageResourceDate {
    id: number;
    /** Human-readable date type name (e.g., 'Available', 'Collected') */
    date_type: string | null;
    /** Slug form (e.g., 'Available', 'Collected') */
    date_type_slug: string | null;
    /** Single date value */
    date_value: string | null;
    /** Range start */
    start_date: string | null;
    /** Range end */
    end_date: string | null;
    /** Free-text date information */
    date_information: string | null;
}

/**
 * IGSN-specific metadata for PhysicalObject resources on landing pages.
 */
export interface LandingPageIgsnMetadata {
    igsn: string | null;
    name: string | null;
    /** Legacy DIF project code. */
    user_code: string | null;
    sample_type: string | null;
    material: string | null;
    /** Cruise / field program (rendered as "Campaign") */
    cruise_field_program: string | null;
    /** Sample purpose (rendered as "Purpose") */
    sample_purpose: string | null;
    sample_requests?: string[];
    sampled_by?: string[];
    collection_method: string | null;
    collection_method_description: string | null;
    collection_date_precision: string | null;
    depth_min: string | null;
    depth_max: string | null;
    depth_scale: string | null;
    coordinate_system: string | null;
    sample_access: string | null;
    description_groups?: LandingPageIgsnDescriptionGroup[];
    /** Transitional flat representation for older cached payloads. */
    material_descriptions?: string[];
    comments: string[];
    current_archive: string | null;
    current_archive_contact: string | null;
    original_archive: string | null;
    original_archive_contact: string | null;
    repository_contacts?: LandingPageRepositoryContact[];
    sample_image?: {
        url: string;
        hosting: 'managed' | 'external';
    } | null;
    platform_type?: string | null;
    platform_name?: string | null;
    platform_description?: string | null;
    launch_platform_names?: string[];
    launch_type_names?: string[];
    navigation_types?: string[];
    field_names?: string[];
    classification_comments?: string[];
    operators?: string[];
    methods?: Array<{
        scheme: string | null;
        value: string | null;
    }>;
    total_lengths?: Array<{
        numeric_value: string | null;
        unit: string | null;
    }>;
    age_ranges?: Array<{
        start: string | null;
        end: string | null;
        unit: string | null;
        end_unit: string | null;
    }>;
    elevation_ranges?: Array<{
        start: string | null;
        end: string | null;
        unit: string | null;
        end_unit: string | null;
    }>;
    sizes: Array<{
        id: number;
        numeric_value: string | null;
        unit: string | null;
        type: string | null;
        label: string;
    }>;
    geological_units: LandingPageIgsnClassification[];
    geological_ages?: LandingPageIgsnClassification[];
    /** Parent IGSN reference (null when standalone) */
    parent: {
        igsn: string;
        doi: string | null;
        /** Parent's published landing page URL (null when not published) */
        landing_page: { public_url: string } | null;
    } | null;
}

export interface LandingPageIgsnDescriptionEntry {
    value: string;
    scheme: string | null;
}

export interface LandingPageIgsnDescriptionGroup {
    kind?: 'lithology';
    entries: LandingPageIgsnDescriptionEntry[];
}

/** One node in the complete locally known IGSN sample hierarchy. */
export interface LandingPageIgsnFamilyNode {
    resource_id: number;
    name: string | null;
    igsn: string | null;
    /** IGSN sample type used to identify the hierarchy level. */
    sample_type: string | null;
    /** Published landing page URL; null for unpublished or missing pages. */
    landing_page: { public_url: string } | null;
    children: LandingPageIgsnFamilyNode[];
}

/** Complete sample family rooted at the highest ancestor known to ERNIE. */
export interface LandingPageIgsnSampleFamily {
    root: LandingPageIgsnFamilyNode;
    member_count: number;
}

/**
 * Material-specific IGSN classification entry.
 */
export interface LandingPageIgsnClassification {
    id: number;
    value: string;
    classification_type?: 'rock' | 'mineral' | 'biology' | null;
}

/**
 * Complete resource data as passed to landing page templates
 *
 * Arrays are optional to support partial data from backend
 */
export interface LandingPageResource {
    id: number;
    identifier: string | null;
    /** DOI / IGSN identifier string (when registered) */
    doi?: string | null;
    publication_year?: number;
    version: string | null;
    language: string | null;
    resource_type?: LandingPageResourceType | null;
    community?: { id: number; name: string } | null;
    titles?: LandingPageTitle[];
    descriptions?: LandingPageDescription[];
    creators?: LandingPageCreator[];
    contributors?: LandingPageContributor[];
    licenses?: LandingPageLicense[];
    related_identifiers?: LandingPageRelatedIdentifier[];
    related_items?: LandingPageRelatedItem[];
    funding_references?: LandingPageFundingReference[];
    subjects?: LandingPageSubject[];
    geo_locations?: LandingPageGeoLocation[];
    dates?: LandingPageResourceDate[];
    contact_persons?: LandingPageContactPerson[];
    /** IGSN-specific metadata (only present for PhysicalObject resources) */
    igsn_metadata?: LandingPageIgsnMetadata | null;
    /** Material-specific IGSN classifications (ordered) */
    igsn_classifications?: LandingPageIgsnClassification[];
    /** Complete locally known IGSN hierarchy (null for standalone samples). */
    igsn_sample_family?: LandingPageIgsnSampleFamily | null;
}

/**
 * Canonical, anonymously retrievable metadata representation.
 */
export interface LandingPageMetadataLink {
    format: 'datacite-xml' | 'datacite-json' | 'datacite-jsonld' | 'iso19115-3' | 'iso19115-4' | 'igsn-core-2.0' | 'dcat-ap' | 'epos-dcat-ap';
    standard: 'DataCite' | 'ISO 19115-3' | 'ISO/TR 19115-4' | 'IGSN 2.0 Core' | 'DCAT-AP' | 'EPOS-DCAT-AP';
    label: string;
    url: string;
    mediaType: string;
    profile: string | null;
}

/**
 * Props passed to landing page templates via Inertia
 */
export interface LandingPageTemplateProps {
    /** The resource data to display */
    resource: LandingPageResource;
    /** Landing page configuration */
    landingPage: LandingPageConfig;
    /** Whether this is a preview (draft mode) */
    isPreview: boolean;
    /** Custom section order from template (null = use default) */
    sectionOrder?: SectionOrder | null;
    /** Custom logo URL from template (null = use default GFZ logo) */
    customLogoUrl?: string | null;
    /** Initial visible counts for creator/contributor sections */
    displayLimits?: LandingPageDisplayLimits;
    /** Type-level exclusions for the Dates and Related Work modules */
    typeVisibility?: LandingPageTypeVisibility;
    /** Five server-rendered official CSL citation styles */
    citationStyles?: LandingPageCitationStyle[];
    /** Public metadata downloads and discovery targets */
    metadataLinks?: LandingPageMetadataLink[];
}

/**
 * Template Metadata
 *
 * Describes available landing page templates
 */
export interface TemplateMetadata {
    /** Unique template identifier (matches LandingPageConfig.template) */
    key: string;

    /** Human-readable template name */
    name: string;

    /** Brief description of template design/features */
    description: string;

    /** URL to template preview image (optional) */
    previewImage?: string;

    /** Template category (for future organization) */
    category?: 'official' | 'custom' | 'experimental';

    /** Template version (for migration tracking) */
    version?: string;

    /** Restrict template to resource or IGSN setup flows */
    scopes?: Array<'resource' | 'igsn'>;

    /** Restrict template to specific resource types. null/undefined = all types allowed */
    resourceTypes?: string[] | null;
}

/**
 * Template Option for Select Dropdown
 */
export interface LandingPageTemplateOption {
    value: string;
    label: string;
    description: string;
}

/**
 * Available Landing Page Templates
 *
 * Template keys must match the 'template' enum in database migration
 */
export const LANDING_PAGE_TEMPLATES: Record<string, TemplateMetadata> = {
    default_gfz: {
        key: 'default_gfz',
        name: 'Templates Resources',
        description: 'Standard template with all features',
        category: 'official',
        version: '1.0',
        scopes: ['resource'],
        resourceTypes: null,
    },
    default_gfz_igsn: {
        key: 'default_gfz_igsn',
        name: 'Templates IGSN',
        description: 'Simplified template for physical samples (IGSN)',
        category: 'official',
        version: '1.0',
        scopes: ['igsn'],
        resourceTypes: ['PhysicalObject'], // Only for IGSNs
    },
    external: {
        key: 'external',
        name: 'External Landing Page',
        description: 'Redirect to an external URL instead of generating a landing page',
        category: 'official',
        version: '1.0',
        scopes: ['resource', 'igsn'],
        resourceTypes: null,
    },
} as const;

function normalizeLandingPageResourceType(resourceType?: string): string {
    return (resourceType ?? '').replace(/[\s_-]+/g, '').toLowerCase();
}

export function isIgsnLandingPageResourceType(resourceType?: string): boolean {
    return normalizeLandingPageResourceType(resourceType) === 'physicalobject';
}

function getTemplateScope(resourceType?: string): 'resource' | 'igsn' {
    return isIgsnLandingPageResourceType(resourceType) ? 'igsn' : 'resource';
}

/**
 * Template Options for Select Dropdown
 *
 * Formats template metadata for form selects.
 * Can optionally filter by resource type.
 *
 * @param resourceType - Optional resource type to filter templates for
 * @returns Array of template options with value, label, and description
 */
export function getTemplateOptions(resourceType?: string): LandingPageTemplateOption[] {
    const scope = getTemplateScope(resourceType);

    return Object.values(LANDING_PAGE_TEMPLATES)
        .filter((template) => {
            if (template.scopes && !template.scopes.includes(scope)) {
                return false;
            }

            // If no resourceTypes restriction, template is available for all
            if (!template.resourceTypes) return true;
            // If no resourceType is provided, we still keep the current scope filter
            // (defaulting to the regular resource flow) and only skip templates that
            // require an explicit resource type match.
            if (!resourceType) return !template.resourceTypes;
            // Check if resourceType is in the allowed list
            const normalizedResourceType = normalizeLandingPageResourceType(resourceType);

            return template.resourceTypes.some(
                (allowedResourceType) => normalizeLandingPageResourceType(allowedResourceType) === normalizedResourceType,
            );
        })
        .map((template) => ({
            value: template.key,
            label: template.name,
            description: template.description,
        }));
}

/**
 * Get IGSN-specific Template Options
 *
 * Returns only templates available for PhysicalObject resources (IGSNs)
 *
 * @returns Array of IGSN template options
 */
export function getIgsnTemplateOptions(): LandingPageTemplateOption[] {
    return getTemplateOptions('PhysicalObject');
}

/**
 * Get Default IGSN Template Key
 *
 * @returns Default template identifier for IGSNs ('default_gfz_igsn')
 */
export function getDefaultIgsnTemplate(): string {
    return 'default_gfz_igsn';
}

/**
 * Get Template Metadata by Key
 *
 * @param templateKey - Template identifier
 * @returns Template metadata or null if not found
 */
export function getTemplateMetadata(templateKey: string): TemplateMetadata | null {
    return LANDING_PAGE_TEMPLATES[templateKey] || null;
}

/**
 * Validate Template Key
 *
 * @param templateKey - Template identifier to validate
 * @returns True if template exists
 */
export function isValidTemplate(templateKey: string): boolean {
    return templateKey in LANDING_PAGE_TEMPLATES;
}

/**
 * Get Default Template Key
 *
 * @returns Default template identifier ('default_gfz')
 */
export function getDefaultTemplate(): string {
    return 'default_gfz';
}

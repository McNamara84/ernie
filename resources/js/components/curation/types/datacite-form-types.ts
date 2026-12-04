import type { ContentMetadata } from '@/lib/content-metadata';
import type { DoiPublicationSummary } from '@/lib/datacite-registration';
// organize-imports-ignore
/**
 * DataCite Form Types
 *
 * Shared type definitions for the DataCite metadata editor form.
 * Extracted from datacite-form.tsx for better maintainability.
 */
import type {
    DateType,
    DescriptionType,
    InstrumentSelection,
    Language,
    License,
    MSLLaboratory,
    RelatedIdentifier,
    ResourceType,
    Role,
    TitleType,
} from '@/types';
import type { ResourcePublicStatus } from '@/types/resources';

import type { FundingReferenceEntry } from '../fields/funding-reference';
import type { SpatialTemporalCoverageEntry } from '../fields/spatial-temporal-coverage/types';
import type { DateMode } from '../utils/date-rules';

// Re-export types that are used by consumers of this module
export type { AuthorEntry } from '../fields/author';
export type { ContributorEntry, ContributorRoleTag } from '../fields/contributor';
export type { DescriptionEntry } from '../fields/description-field';
export type { FundingReferenceEntry } from '../fields/funding-reference';
export type { SpatialTemporalCoverageEntry } from '../fields/spatial-temporal-coverage/types';
export type { AffiliationTag } from '@/types/affiliations';
export type { ResourcePublicStatus } from '@/types/resources';

// ============================================================================
// Form Data Types
// ============================================================================

export interface DataCiteFormData {
    doi: string;
    year: string;
    resourceType: string;
    version: string;
    language: string;
    accessLevel: AccessLevel;
}

export type AccessLevel = '' | 'open' | 'restricted' | 'embargoed' | 'metadata-only';

export interface TitleEntry {
    id: string;
    title: string;
    titleType: string;
    language?: string | null;
}

export interface RawRightsInput {
    rights?: string | null;
    rightsUri?: string | null;
    rightsIdentifier?: string | null;
    rightsIdentifierScheme?: string | null;
    schemeUri?: string | null;
    lang?: string | null;
    source?: string | null;
    sourceResourceRightId?: number | null;
}

export type CustomLicenseDraft = {
    name: string;
    uri: string;
    sourceResourceRightId?: number | null;
    rawRight?: RawRightsInput;
};

export type CatalogLicenseEntry = {
    id: string;
    mode: 'catalog';
    license: string;
    customDraft?: CustomLicenseDraft;
};

export type CustomLicenseEntry = CustomLicenseDraft & {
    id: string;
    mode: 'custom';
    catalogDraft?: string;
};

export type LicenseEntry = CatalogLicenseEntry | CustomLicenseEntry;

export interface DateEntry {
    id: string;
    startDate: string | null;
    endDate: string | null;
    dateType: string;
    dateMode: DateMode;
    startTime: string | null;
    endTime: string | null;
    startTimezone: string | null;
    endTimezone: string | null;
    dateInformation?: string | null;
}

// ============================================================================
// Serialization Types (for API payloads)
// ============================================================================

export interface SerializedAffiliation {
    value: string;
    rorId: string | null;
}

export type SerializedAuthor =
    | {
          type: 'person';
          resourceCreatorId?: number;
          keepSeparateInEditor?: boolean;
          orcid: string | null;
          firstName: string | null;
          lastName: string;
          nameSnapshot?: string;
          email: string | null;
          website: string | null;
          isContact: boolean;
          affiliations: SerializedAffiliation[];
          position: number;
      }
    | {
          type: 'institution';
          institutionName: string;
          keepSeparateInEditor?: boolean;
          identifier?: string;
          identifierType?: string;
          rorId: string | null;
          affiliations: SerializedAffiliation[];
          position: number;
      };

export type SerializedContributor =
    | {
          type: 'person';
          orcid: string | null;
          firstName: string | null;
          lastName: string;
          email: string | null;
          website: string | null;
          roles: string[];
          affiliations: SerializedAffiliation[];
          position: number;
      }
    | {
          type: 'institution';
          institutionName: string;
          identifier?: string;
          identifierType?: string;
          roles: string[];
          affiliations: SerializedAffiliation[];
          position: number;
      };

// ============================================================================
// Initial Data Types (from backend/XML)
// ============================================================================

export type InitialAffiliationInput = {
    value?: string | null;
    rorId?: string | null;
};

type BaseInitialAuthor = {
    affiliations?: (InitialAffiliationInput | null | undefined)[] | null;
    keepSeparateInEditor?: boolean;
};

type InitialInstitution = {
    type: 'institution';
    institutionName?: string | null;
    identifier?: string | null;
    identifierType?: string | null;
    rorId?: string | null;
};

export type InitialAuthor =
    | (BaseInitialAuthor & {
          type?: 'person';
          resourceCreatorId?: number | null;
          orcid?: string | null;
          firstName?: string | null;
          lastName?: string | null;
          nameSnapshot?: string | null;
          email?: string | null;
          website?: string | null;
          isContact?: boolean | string | null;
          orcidVerified?: boolean;
      })
    | (BaseInitialAuthor & InitialInstitution);

type BaseInitialContributor = {
    affiliations?: (InitialAffiliationInput | null | undefined)[] | null;
    roles?: (string | null | undefined)[] | Record<string, unknown> | string | null;
};

export type InitialContributor =
    | (BaseInitialContributor & {
          type?: 'person';
          orcid?: string | null;
          firstName?: string | null;
          lastName?: string | null;
          email?: string | null;
          website?: string | null;
          orcidVerified?: boolean;
      })
    | (BaseInitialContributor & InitialInstitution);

// ============================================================================
// Component Props
// ============================================================================

export interface EditorLandingPageSummary {
    id: number;
    is_published: boolean;
    is_tombstone?: boolean;
    status: 'draft' | 'published';
    public_url: string;
    preview_url?: string | null;
    external_url?: string | null;
}

export interface DataCiteFormProps {
    resourceTypes: ResourceType[];
    titleTypes: TitleType[];
    dateTypes: DateType[];
    descriptionTypes: DescriptionType[];
    licenses: License[];
    languages: Language[];
    contributorPersonRoles?: Role[];
    contributorInstitutionRoles?: Role[];
    authorRoles?: Role[];
    googleMapsApiKey: string;
    initialDoi?: string;
    initialYear?: string;
    initialVersion?: string;
    initialLanguage?: string;
    initialResourceType?: string;
    initialAccessLevel?: AccessLevel;
    initialDataEmbargoSyncPending?: boolean;
    initialTitles?: { title: string; titleType: string; language?: string | null }[];
    initialLicenses?: string[];
    initialRawRights?: RawRightsInput[];
    initialResourceId?: string;
    /** Imported or query-provided values that have not been saved as a resource. */
    hasUnpersistedPrefill?: boolean;
    initialPublicStatus?: ResourcePublicStatus;
    initialDoiPublication?: DoiPublicationSummary | null;
    initialLandingPage?: EditorLandingPageSummary | null;
    initialAuthors?: InitialAuthor[];
    initialContributors?: InitialContributor[];
    initialDescriptions?: { type: string; description: string; language?: string | null }[];
    initialDates?: { dateType: string; dateMode?: DateMode; startDate: string; endDate: string; dateInformation?: string | null }[];
    initialGcmdKeywords?: {
        id: string;
        path: string;
        text: string;
        scheme: string;
        schemeURI?: string;
        language?: string;
        classificationCode?: string;
        isLegacy?: string;
    }[];
    initialFreeKeywords?: string[];
    initialGemetKeywords?: {
        id: string;
        path: string;
        text: string;
        scheme: string;
        schemeURI?: string;
        language?: string;
        classificationCode?: string;
    }[];
    initialSpatialTemporalCoverages?: SpatialTemporalCoverageEntry[];
    initialRelatedWorks?: RelatedIdentifier[];
    /**
     * Inline relatedItem metadata (DataCite 4.7 Related Item Manager) pre-populated
     * from XML import. Items are persisted with the first save of the resource;
     * subsequent edits happen via the REST-based {@link CitationManagerModal}.
     */
    initialRelatedItems?: Array<Record<string, unknown>>;
    initialFundingReferences?: FundingReferenceEntry[];
    initialMslLaboratories?: MSLLaboratory[];
    initialInstruments?: InstrumentSelection[];
    initialContentMetadata?: ContentMetadata;
    formatUsage?: Readonly<Record<string, number>>;
    /** Initial datacenter assigned to this resource */
    initialDatacenterId?: number | null;
    /** Available datacenters for selection */
    availableDatacenters?: { id: number; name: string }[];
    /** Optional: Whether the current user is an admin (used for DOI editing permissions) */
    isUserAdmin?: boolean;
    /** Whether the current user may change the DOI of this persisted resource */
    canEditDoi?: boolean;
    /** Active relation type slugs from the backend (only these are shown in the editor) */
    activeRelationTypes?: string[];
    /** Active identifier type slugs from the backend (only these are shown in the editor) */
    activeIdentifierTypes?: string[];
}

export type EditorDraftSaveIntent = 'save-draft' | 'autosave' | 'landing-page-preview';

export interface PublishedRecordCounts {
    resources: number;
    igsns: number;
    total: number;
}

// ============================================================================
// Constants
// ============================================================================

export const MAIN_TITLE_SLUG = 'main-title';

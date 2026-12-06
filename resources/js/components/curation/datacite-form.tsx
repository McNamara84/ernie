import { router, usePage } from '@inertiajs/react';
import axios from 'axios';
import { AlertCircle, Calendar, CheckCircle, ChevronsDown, ChevronsUp, Circle, CloudUpload, Eye, Plus, Save } from 'lucide-react';
import { type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { ClickableValidationAlert } from '@/components/curation/clickable-validation-alert';
import { EditorMetadataUpload } from '@/components/curation/editor-metadata-upload';
import { DoiConflictModal } from '@/components/curation/modals/doi-conflict-modal';
import { DoiRegistrationSuccessDialog } from '@/components/curation/modals/doi-registration-success-dialog';
import {
    type EditorDataCiteAction,
    EditorDataCiteConfirmationDialog,
    type EditorDataCiteSubmission,
    type EditorDataCiteSubmittingAction,
} from '@/components/curation/modals/editor-datacite-confirmation-dialog';
import { MakeAuthorDialog } from '@/components/curation/modals/make-author-dialog';
import {
    RELATED_ITEMS_SECTION_DESCRIPTION,
    RELATED_ITEMS_SECTION_HELP,
    RELATED_ITEMS_SECTION_LABEL,
} from '@/components/curation/related-items-section-copy';
import { ReleaseDataEmbargoButton } from '@/components/curation/release-data-embargo-button';
import { AccordionSectionHeader, SectionHelpAction } from '@/components/curation/section-header';
import {
    draftAutosaveSignature,
    snapshotEditorContent,
    snapshotWithSavedCitationLabels,
    snapshotWithSavedDoi,
} from '@/components/curation/utils/editor-content-snapshot';
import { mapBackendErrors, type MappedError } from '@/components/curation/utils/error-field-mapper';
import { hasMslLaboratoryTrigger } from '@/components/curation/utils/msl-laboratories';
import { scheduleScrollToError } from '@/components/curation/utils/scroll-to-error';
import CurationPanel from '@/components/curation-workflow/CurationPanel';
import { LANDING_PAGE_POPUP_BLOCKED_MESSAGE, openLandingPagePreviewPlaceholder } from '@/components/landing-pages/landing-page-preview-window';
import SetupLandingPageModal, { hasStoredLandingPageDraft } from '@/components/landing-pages/modals/SetupLandingPageModal';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ValidationAlert } from '@/components/ui/validation-alert';
import { docsActionHref } from '@/data/docs-actions';
import { useContentMetadata } from '@/hooks/use-content-metadata';
import { useDoiValidation } from '@/hooks/use-doi-validation';
import { useEditorLeaveGuard } from '@/hooks/use-editor-leave-guard';
import { useFormValidation, type ValidationRule } from '@/hooks/use-form-validation';
import { validateAllFundingReferences } from '@/hooks/use-funding-reference-validation';
import { useInstrumentNameResolution } from '@/hooks/use-instrument-name-resolution';
import { type SavedWorkLabel, useRelatedWorkEditor } from '@/hooks/use-related-work-editor';
import { useResourceTypeLicenses } from '@/hooks/use-resource-type-licenses';
import { useRorAffiliations } from '@/hooks/use-ror-affiliations';
import { RorInputDraftContext, useRorInputDrafts } from '@/hooks/use-ror-input-drafts';
import { type ContentMetadata, contentMetadataSnapshot } from '@/lib/content-metadata';
import { isContactPersonRole } from '@/lib/contributors';
import { CURATION_ACCORDION_ITEM_VALUES, DEFAULT_OPEN_ACCORDION_ITEMS, isCurationAccordionItemValue } from '@/lib/curation-accordion';
import { publicationNeedsAttention } from '@/lib/datacite-registration';
import { type DoiRegistrationResponse, isOrcidPreflightPayload, type OrcidPreflightIssue } from '@/lib/datacite-registration';
import { buildDateTime, hasValidDateValue, parseDateTime } from '@/lib/date-utils';
import {
    type EditorDateLocale,
    isEditorDateRangeReversed,
    parseEditorDate,
    requireEditorDateIso,
    resolveEditorDateLocale,
    todayLocalIso,
    validateEditorDate,
} from '@/lib/editor-date';
import { feedback } from '@/lib/feedback';
import { applyGeoLocationChanges, type GeoLocationChanges, snapshotWithSavedGeoLocations } from '@/lib/geo-location-save-result';
import { identityPart, type ImportedMetadata, mergeImportedEntries } from '@/lib/imported-metadata';
import { toImportedFormParts } from '@/lib/imported-metadata-form';
import { EMPTY_FORMAT_USAGE } from '@/lib/mime-types';
import { indexRorSuggestions } from '@/lib/ror-input';
import { editor, resources } from '@/routes';
import { store, storeDraft } from '@/routes/editor/resources';
import type { CurationAccordionItemValue, InstrumentSelection, MSLLaboratory, SharedData } from '@/types';
import type { LandingPageConfig } from '@/types/landing-page';
import type { SelectedKeyword, VocabularyKeyword } from '@/types/vocabulary';
import { getVocabularyTypeFromScheme } from '@/types/vocabulary';
import {
    validateDOIFormat,
    validateRequired,
    validateTextLength,
    validateTitleUniqueness,
    validateVersion,
    validateYear,
} from '@/utils/validation-rules';

import { AccessLevelField } from './fields/access-level-field';
import AuthorField, { type AuthorEntry } from './fields/author';
import { CitationsField } from './fields/citations-field';
import ContributorField, { type ContributorEntry } from './fields/contributor';
import ControlledVocabulariesField from './fields/controlled-vocabularies-field';
import { DatacenterField } from './fields/datacenter-field';
import DateField from './fields/date-field';
import DescriptionField, { type DescriptionEntry } from './fields/description-field';
import { FormatSizeField } from './fields/format-size-field';
import FreeKeywordsField from './fields/free-keywords-field';
import { type FundingReferenceEntry, FundingReferenceField } from './fields/funding-reference';
import InputField from './fields/input-field';
import LicenseField from './fields/license-field';
import MSLLaboratoriesField from './fields/msl-laboratories-field';
import { RelatedWorkField } from './fields/related-work';
import { RorCatalogContext } from './fields/ror-input-feedback';
import { SelectField } from './fields/select-field';
import SpatialTemporalCoverageField from './fields/spatial-temporal-coverage';
import { type SpatialTemporalCoverageEntry } from './fields/spatial-temporal-coverage/types';
import { type TagInputItem } from './fields/tag-input-field';
import TitleField from './fields/title-field';
import UsedInstrumentsField from './fields/used-instruments-field';
import {
    type AccessLevel,
    type CustomLicenseEntry,
    type DataCiteFormData,
    type DataCiteFormProps,
    type DateEntry,
    type EditorLandingPageSummary,
    type LicenseEntry,
    MAIN_TITLE_SLUG,
    type PublishedRecordCounts,
    type RawRightsInput,
    type ResourcePublicStatus,
    type SerializedAuthor,
    type SerializedContributor,
    type TitleEntry,
} from './types/datacite-form-types';
import {
    allowsFutureEditorDate,
    type DateMode,
    isAvailableDateType,
    isDateRangeCapable,
    isEditableDateType,
    normalizeDateTypeSlug,
} from './utils/date-rules';
import { ABSTRACT_MAX_LENGTH } from './utils/description-rules';
import {
    canAddDate,
    canAddTitle,
    hasAnyLicenseEntryContent,
    hasCompleteLicenseEntry,
    isHttpUrl,
    mapInitialAuthorToEntry,
    mapInitialContributorToEntry,
    normalizeTitleTypeSlug,
    serializeAffiliations,
} from './utils/form-helpers';
import { resolveInitialLanguageCode } from './utils/language-resolver';
import { hasAuthorName, makeAuthorFromContributor } from './utils/make-author';

// Re-export types for backward compatibility with existing imports
export type { DataCiteFormProps, EditorLandingPageSummary, InitialAuthor, InitialContributor, RawRightsInput } from './types/datacite-form-types';

// Re-export helper functions for backward compatibility
export { canAddDate, canAddLicense, canAddTitle } from './utils/form-helpers';

const CURATION_ACCORDION_PREFERENCE_URL = '/settings/curation-accordion';
const CURATION_ACCORDION_REVISION_HEADER = 'x-curation-accordion-revision';
const CURATION_ACCORDION_REVISION_PRECISION = 1_000;
const SECTION_TRIGGER_CLASS_NAME = 'hover:no-underline';
const DRAFT_AUTOSAVE_INTERVAL_MS = 60_000;

type DraftAutosaveStatus = 'idle' | 'saving' | 'saved' | 'error';

function fetchVocabulary(slug: string): Promise<Response> {
    // Laravel records ordinary web GETs as the previous page in the session.
    return fetch(`/vocabularies/${slug}`, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
}

function createCurationAccordionRevision(): number {
    const epochMilliseconds =
        typeof performance === 'undefined' || !Number.isFinite(performance.timeOrigin) ? Date.now() : performance.timeOrigin + performance.now();

    return Math.trunc(epochMilliseconds * CURATION_ACCORDION_REVISION_PRECISION);
}

function parseCurationAccordionRevision(value: unknown): number | null {
    const revision = typeof value === 'number' ? value : Number(value);

    return Number.isSafeInteger(revision) && revision > 0 ? revision : null;
}

type EditorSaveResponse = {
    contentMetadata?: ContentMetadata;
    geoLocationChanges?: GeoLocationChanges;
    relatedWorkLabels?: SavedWorkLabel[];
    message?: string;
    resource?: { id: number; publicStatus?: ResourcePublicStatus; canEditDoi?: boolean };
};

type LandingPageSetupPurpose = 'preview' | 'datacite-registration';

type LandingPagePreviewTarget = {
    status?: LandingPageConfig['status'];
    public_url?: string | null;
    preview_url?: string | null;
    external_url?: string | null;
};

type LandingPagePreviewSetupResource = {
    id: number;
    doi?: string | null;
    title?: string;
    resourcetypegeneral?: string;
};

function normalizeLandingPagePreviewTarget(url?: string | null): string | null {
    const trimmedUrl = url?.trim();

    return trimmedUrl || null;
}

function getLandingPagePreviewTarget(landingPage: LandingPagePreviewTarget): string | null {
    if (landingPage.status === 'draft') {
        return normalizeLandingPagePreviewTarget(landingPage.preview_url);
    }

    return normalizeLandingPagePreviewTarget(landingPage.public_url) ?? normalizeLandingPagePreviewTarget(landingPage.external_url);
}

function getLandingPagePreviewMissingUrlMessage(landingPage: LandingPagePreviewTarget): string {
    if (landingPage.status === 'draft') {
        return 'Unable to open landing page preview. The preview URL is missing.';
    }

    return 'Unable to open landing page. The public or external URL is missing.';
}

function toEditorLandingPageSummary(landingPage: LandingPageConfig): EditorLandingPageSummary {
    return {
        id: landingPage.id,
        is_published: landingPage.status === 'published',
        is_tombstone: landingPage.is_tombstone,
        status: landingPage.status,
        public_url: landingPage.public_url,
        preview_url: landingPage.preview_url,
        external_url: landingPage.external_url,
    };
}

function normalizeAccordionItems(
    items: readonly string[],
    allowedItems: readonly CurationAccordionItemValue[] = CURATION_ACCORDION_ITEM_VALUES,
): CurationAccordionItemValue[] {
    const allowed = new Set<CurationAccordionItemValue>(allowedItems);
    const result: CurationAccordionItemValue[] = [];

    for (const item of items) {
        if (!allowed.has(item as CurationAccordionItemValue) || result.includes(item as CurationAccordionItemValue)) {
            continue;
        }

        result.push(item as CurationAccordionItemValue);
    }

    return result;
}

function appendValidationMessage(errors: Record<string, string[]>, backendKey: string, message: string): void {
    const existing = errors[backendKey];

    if (existing) {
        existing.push(message);
        return;
    }

    errors[backendKey] = [message];
}

function hasDescriptionPayloadValue(description: DescriptionEntry): boolean {
    return description.value.trim() !== '';
}

function isRawRightsPayloadEntry(entry: LicenseEntry): entry is CustomLicenseEntry {
    return (
        entry.mode === 'custom' &&
        entry.rawRight !== undefined &&
        entry.name.trim() !== '' &&
        (entry.uri.trim() === '' || Boolean(entry.rawRight.rightsIdentifier?.trim()))
    );
}

function isCustomLicensePayloadEntry(entry: LicenseEntry): entry is CustomLicenseEntry {
    return entry.mode === 'custom' && hasAnyLicenseEntryContent(entry) && !isRawRightsPayloadEntry(entry);
}

function isCatalogLicensePayloadEntry(entry: LicenseEntry): entry is Extract<LicenseEntry, { mode: 'catalog' }> {
    return entry.mode === 'catalog' && entry.license.trim() !== '';
}

function hasLicenseEntryEvidence(entry: LicenseEntry | undefined): boolean {
    return hasCompleteLicenseEntry(entry) || (entry !== undefined && isRawRightsPayloadEntry(entry));
}

function canAddLicenseEntry(licenseEntries: LicenseEntry[]): boolean {
    return licenseEntries.length > 0 && hasLicenseEntryEvidence(licenseEntries[licenseEntries.length - 1]);
}

function serializeRawRightsPayloadEntry(entry: CustomLicenseEntry): RawRightsInput {
    return {
        ...entry.rawRight,
        rights: entry.name.trim(),
        rightsUri: entry.uri.trim() || null,
        sourceResourceRightId: entry.sourceResourceRightId ?? entry.rawRight?.sourceResourceRightId ?? null,
    };
}

function isDatacenterErrorKey(backendKey: string): boolean {
    return backendKey === 'datacenter_id' || backendKey === 'datacenters' || backendKey.startsWith('datacenters.');
}

function isDatacenterElementErrorKey(backendKey: string): boolean {
    return backendKey === 'datacenter_id' || backendKey.startsWith('datacenters.');
}

export default function DataCiteForm({
    resourceTypes,
    titleTypes,
    dateTypes,
    descriptionTypes,
    licenses,
    languages,
    contributorPersonRoles = [],
    contributorInstitutionRoles = [],
    authorRoles = [],
    googleMapsApiKey,
    initialDoi = '',
    initialYear = '',
    initialVersion = '',
    initialLanguage = '',
    initialResourceType = '',
    initialAccessLevel = 'open',
    initialDataEmbargoSyncPending = false,
    initialTitles = [],
    initialLicenses = [],
    initialRawRights = [],
    initialResourceId,
    hasUnpersistedPrefill = false,
    initialPublicStatus = 'draft',
    initialDoiPublication = null,
    initialLandingPage = null,
    initialAuthors = [],
    initialContributors = [],
    initialDescriptions = [],
    initialDates = [],
    initialGcmdKeywords = [],
    initialFreeKeywords = [],
    initialGemetKeywords = [],
    initialSpatialTemporalCoverages = [],
    initialMslLaboratories = [],
    initialInstruments = [],
    initialContentMetadata,
    formatUsage = EMPTY_FORMAT_USAGE,
    initialRelatedWorks = [],
    initialRelatedItems = [],
    initialFundingReferences = [],
    initialDatacenterId = null,
    availableDatacenters = [],
    isUserAdmin,
    canEditDoi,
    activeRelationTypes,
    activeIdentifierTypes,
}: DataCiteFormProps) {
    const {
        url: currentPageUrl,
        props: { auth, curationAccordionOpenItems, curationAccordionRevision, serverToday },
    } = usePage<SharedData>();
    // Date types shown in the Dates section. Accepted/Issued/Updated are system-managed;
    // Coverage is edited exclusively in Spatial and Temporal Coverage.
    const dateTypeOptions = useMemo(
        () =>
            dateTypes
                .filter((dt) => isEditableDateType(dt.slug))
                .map((dt) => ({
                    value: normalizeDateTypeSlug(dt.slug),
                    label: dt.name,
                    description: dt.description ?? '',
                })),
        [dateTypes],
    );

    const errorRef = useRef<HTMLDivElement | null>(null);
    const editorFormRef = useRef<HTMLFormElement | null>(null);
    const controlledVocabulariesRef = useRef<HTMLDivElement | null>(null);

    // Tracking refs for MSL notification
    const hasNotifiedMslUnlock = useRef<boolean>(false);
    const hasInitialMslTriggers = useRef<boolean>(false);
    // Refs to track MSL scroll/animation timeouts for cleanup (separate refs to avoid overwriting)
    const mslScrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const mslAnimationTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const accordionPreferenceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [form, setForm] = useState<DataCiteFormData>({
        doi: initialDoi ?? '',
        year: initialYear ?? '',
        resourceType: initialResourceType ?? '',
        version: initialVersion ?? '',
        language: resolveInitialLanguageCode(languages, initialLanguage ?? ''),
        accessLevel: initialAccessLevel,
    });

    const [embargoSyncPending, setEmbargoSyncPending] = useState(initialDataEmbargoSyncPending);

    const [titles, setTitles] = useState<TitleEntry[]>(() => {
        if (!initialTitles.length) {
            return [{ id: crypto.randomUUID(), title: '', titleType: MAIN_TITLE_SLUG }];
        }

        // Ensure we never produce empty titleType strings.
        const defaultSecondaryType = titleTypes.find((t) => t.slug !== MAIN_TITLE_SLUG)?.slug ?? MAIN_TITLE_SLUG;
        let mainTitleAssigned = false;

        return initialTitles.map((t, index) => {
            const normalized = normalizeTitleTypeSlug(t.titleType);
            const wantsMainTitle = normalized === MAIN_TITLE_SLUG || (!normalized && index === 0);

            if (wantsMainTitle && !mainTitleAssigned) {
                mainTitleAssigned = true;
                return {
                    id: crypto.randomUUID(),
                    title: t.title,
                    titleType: MAIN_TITLE_SLUG,
                    language: t.language ?? null,
                };
            }

            return {
                id: crypto.randomUUID(),
                title: t.title,
                // If the first entry had an empty type but a main title is already assigned elsewhere,
                // fall back to a non-main type instead of keeping it empty.
                titleType: normalized || defaultSecondaryType,
                language: t.language ?? null,
            };
        });
    });

    const resourceTypeLicenses = useResourceTypeLicenses(licenses, form.resourceType);

    const [licenseEntries, setLicenseEntries] = useState<LicenseEntry[]>(() => {
        const entries: LicenseEntry[] = [];
        const licensesByIdentifier = new Map(licenses.map((license) => [license.identifier, license]));

        initialLicenses.forEach((identifier) => {
            const catalogLicense = licensesByIdentifier.get(identifier);

            if (catalogLicense && (catalogLicense.scheme_uri === null || catalogLicense.identifier.startsWith('CUSTOM-'))) {
                entries.push({
                    id: crypto.randomUUID(),
                    mode: 'custom',
                    name: catalogLicense.name,
                    uri: catalogLicense.uri ?? '',
                });
                return;
            }

            entries.push({
                id: crypto.randomUUID(),
                mode: 'catalog',
                license: identifier,
            });
        });

        initialRawRights.forEach((rawRight) => {
            const name = (rawRight.rights ?? rawRight.rightsIdentifier ?? '').trim();
            const uri = (rawRight.rightsUri ?? '').trim();

            if (!name && !uri) {
                return;
            }

            entries.push({
                id: crypto.randomUUID(),
                mode: 'custom',
                name,
                uri,
                sourceResourceRightId: rawRight.sourceResourceRightId ?? undefined,
                rawRight,
            });
        });

        return entries.length > 0 ? entries : [{ id: crypto.randomUUID(), mode: 'catalog', license: '' }];
    });

    const customLicensePayloadIndexesByEntryId = useMemo(() => {
        const indexes = new Map<string, number>();
        let customLicenseIndex = 0;

        licenseEntries.forEach((entry) => {
            if (!isCustomLicensePayloadEntry(entry)) {
                return;
            }

            indexes.set(entry.id, customLicenseIndex);
            customLicenseIndex += 1;
        });

        return indexes;
    }, [licenseEntries]);

    const [{ authors, contributors }, setParties] = useState(() => ({
        authors: initialAuthors.map(mapInitialAuthorToEntry).filter((author) => author !== null),
        contributors: initialContributors.map(mapInitialContributorToEntry).filter((contributor) => contributor !== null),
    }));
    const setAuthors = useCallback((update: SetStateAction<AuthorEntry[]>) => {
        setParties((current) => ({ ...current, authors: typeof update === 'function' ? update(current.authors) : update }));
    }, []);
    const setContributors = useCallback((update: SetStateAction<ContributorEntry[]>) => {
        setParties((current) => ({ ...current, contributors: typeof update === 'function' ? update(current.contributors) : update }));
    }, []);
    const [pendingContributorId, setPendingContributorId] = useState<string | null>(null);
    const pendingContributor = contributors.find(({ id }) => id === pendingContributorId);
    const makeAuthorFocusId = useRef<string | null>(null);
    const [descriptions, setDescriptions] = useState<DescriptionEntry[]>(() => {
        if (initialDescriptions && initialDescriptions.length > 0) {
            return initialDescriptions.map((desc) => ({
                id: crypto.randomUUID(),
                type: desc.type as DescriptionEntry['type'],
                value: desc.description,
                language: desc.language ?? null,
            }));
        }
        return [{ id: crypto.randomUUID(), type: 'Abstract', value: '', language: null }];
    });
    const [dates, setDates] = useState<DateEntry[]>(() => {
        if (initialDates && initialDates.length > 0) {
            return initialDates
                .filter((date) => isEditableDateType(date.dateType))
                .map((date) => {
                    // Parse ISO 8601 datetime values to separate date, time, and timezone
                    const parsedStart = parseDateTime(date.startDate);
                    const parsedEnd = parseDateTime(date.endDate);
                    const isRangeCapable = isDateRangeCapable(date.dateType);
                    const dateMode: DateMode =
                        (date.dateMode === 'range' && isRangeCapable) ||
                        (date.dateMode === undefined && isRangeCapable && parsedStart.date !== '' && parsedEnd.date !== '')
                            ? 'range'
                            : 'single';

                    return {
                        id: crypto.randomUUID(),
                        dateType: normalizeDateTypeSlug(date.dateType),
                        dateMode,
                        startDate: parsedStart.date || null,
                        endDate: dateMode === 'range' ? parsedEnd.date || null : null,
                        startTime: parsedStart.time,
                        endTime: dateMode === 'range' ? parsedEnd.time : null,
                        startTimezone: parsedStart.timezone,
                        endTimezone: dateMode === 'range' ? parsedEnd.timezone : null,
                        dateInformation: date.dateInformation ?? null,
                    };
                });
        }
        // Start with an empty Dates section when no editable imported dates exist.
        return [];
    });
    useEffect(() => {
        const today = serverToday ?? todayLocalIso();
        if (
            dates.some(
                (date) => isAvailableDateType(date.dateType) && /^\d{4}-\d{2}-\d{2}$/.test(date.startDate ?? '') && (date.startDate ?? '') > today,
            )
        ) {
            setForm((current) => (current.accessLevel === 'embargoed' ? current : { ...current, accessLevel: 'embargoed' }));
        }
    }, [dates, serverToday, form.accessLevel]);

    const [persistedSubmittedDateIds, setPersistedSubmittedDateIds] = useState(
        () => new Set(initialResourceId ? dates.filter((date) => date.dateType === 'submitted').map((date) => date.id) : []),
    );
    const hasSubmittedDate = dates.some((date) => date.dateType === 'submitted');
    const selectableDateTypeOptions = dateTypeOptions.filter((option) => option.value !== 'submitted' || !hasSubmittedDate);

    const [gcmdKeywords, setGcmdKeywords] = useState<SelectedKeyword[]>(() => {
        const combined = [...(initialGcmdKeywords ?? []), ...(initialGemetKeywords ?? [])];
        if (combined.length > 0) {
            return combined
                .filter((kw): kw is typeof kw & { scheme: string } => typeof kw.scheme === 'string' && kw.scheme.length > 0)
                .map((kw) => ({
                    id: kw.id,
                    text: kw.text,
                    path: kw.path,
                    language: 'language' in kw && typeof kw.language === 'string' ? kw.language : 'en',
                    scheme: kw.scheme,
                    schemeURI: 'schemeURI' in kw && typeof kw.schemeURI === 'string' ? kw.schemeURI : '',
                    classificationCode:
                        'classificationCode' in kw && typeof kw.classificationCode === 'string' && kw.classificationCode.trim() !== ''
                            ? kw.classificationCode.trim()
                            : undefined,
                    isLegacy: 'isLegacy' in kw && (kw.isLegacy === true || kw.isLegacy === 'true' || kw.isLegacy === '1'),
                }));
        }
        return [];
    });
    const [freeKeywords, setFreeKeywords] = useState<TagInputItem[]>(() => {
        if (initialFreeKeywords && initialFreeKeywords.length > 0) {
            return initialFreeKeywords.map((keyword) => ({
                value: keyword,
            }));
        }
        return [];
    });

    // Check if initial free keywords contain MSL/EPOS triggers (to prevent notification on data load)
    useEffect(() => {
        const hasInitialControlledMslKeywords = [...(initialGcmdKeywords ?? []), ...(initialGemetKeywords ?? [])].some(
            (keyword) => typeof keyword.scheme === 'string' && getVocabularyTypeFromScheme(keyword.scheme) === 'msl',
        );

        hasInitialMslTriggers.current = hasMslLaboratoryTrigger(initialFreeKeywords ?? [], hasInitialControlledMslKeywords);
        // oxlint-disable-next-line react/exhaustive-deps
    }, []); // Run only once on mount - initialFreeKeywords intentionally excluded
    const [spatialTemporalCoverages, setSpatialTemporalCoverages] = useState<SpatialTemporalCoverageEntry[]>(() => {
        if (initialSpatialTemporalCoverages && initialSpatialTemporalCoverages.length > 0) {
            return initialSpatialTemporalCoverages.map((coverage) => ({
                ...coverage,
                temporalMode: coverage.temporalMode ?? 'interval',
            }));
        }
        return [];
    });
    const applySavedGeoLocations = useCallback(
        (changes?: GeoLocationChanges) => {
            if (!changes) return;
            setSpatialTemporalCoverages((current) => applyGeoLocationChanges(current, spatialTemporalCoverages, changes, true));
            if (changes.removedCount > 0) {
                toast.info(`${changes.removedCount} identical location ${changes.removedCount === 1 ? 'entry was' : 'entries were'} merged.`);
            }
        },
        [spatialTemporalCoverages],
    );
    const {
        entries: relatedWorkEntries,
        displayEntries: displayedRelatedWorkEntries,
        relatedWorks,
        setEntries: setRelatedWorkEntries,
        mergeImported: mergeImportedRelatedWorks,
        acknowledgeSavedLabels,
        pendingLabelUpdates,
        acknowledgeLabelUpdates,
    } = useRelatedWorkEditor(initialRelatedWorks, Number.isSafeInteger(Number(initialResourceId)) && Number(initialResourceId) > 0);
    const [reviewUrlLabels, setReviewUrlLabels] = useState(false);
    const [relatedItems, setRelatedItems] = useState<Array<Record<string, unknown>>>(initialRelatedItems);
    const [fundingReferences, setFundingReferences] = useState<FundingReferenceEntry[]>(() => {
        if (initialFundingReferences && initialFundingReferences.length > 0) {
            return initialFundingReferences;
        }
        return [];
    });
    const [mslLaboratories, setMslLaboratories] = useState<MSLLaboratory[]>(() => {
        if (initialMslLaboratories && initialMslLaboratories.length > 0) {
            return initialMslLaboratories;
        }
        return [];
    });
    const [instruments, setInstruments] = useState<InstrumentSelection[]>(() => {
        if (initialInstruments && initialInstruments.length > 0) {
            return initialInstruments;
        }
        return [];
    });
    const importInFlightRef = useRef(false);
    const instrumentResolution = useInstrumentNameResolution(instruments, setInstruments);
    const contentMetadata = useContentMetadata(initialContentMetadata);
    const {
        setFormats,
        setSizes,
        applySaved: applySavedContentMetadata,
        lastSaved: lastSavedContentMetadata,
        errors: contentMetadataErrors,
        mapServerErrors: mapContentMetadataServerErrors,
    } = contentMetadata;
    const [isImportingMetadata, setIsImportingMetadata] = useState(false);
    const [hasPendingTagInput, setHasPendingTagInput] = useState(false);
    const updatePendingTagInput = useCallback(() => {
        // Run from bubbling form handlers so field changes are processed before
        // this microtask can trigger a render of controlled inputs.
        queueMicrotask(() => {
            const inputs = editorFormRef.current?.querySelectorAll<HTMLElement>('.tagify__input');
            setHasPendingTagInput(
                Array.from(inputs ?? []).some((input) => Boolean((input instanceof HTMLInputElement ? input.value : input.textContent)?.trim())),
            );
        });
    }, []);

    const handleImportedMetadata = useCallback(
        (metadata: ImportedMetadata) => {
            const imported = toImportedFormParts(metadata, languages, licenses);
            setFormats((current) =>
                mergeImportedEntries(
                    current,
                    imported.formats,
                    (row) => identityPart(row.value),
                    (row) => row.value.trim() === '',
                ),
            );
            setSizes((current) =>
                mergeImportedEntries(
                    current,
                    imported.sizes,
                    (row) => contentMetadataSnapshot([], [row]),
                    (row) => !(row.numeric_value ?? '').trim() && !row.unit,
                ),
            );
            setForm((current) => ({
                ...current,
                doi: current.doi.trim() || imported.scalar.doi?.trim() || '',
                year: current.year.trim() || imported.scalar.year?.trim() || '',
                resourceType: current.resourceType.trim() || imported.scalar.resourceType?.trim() || '',
                version: current.version.trim() || imported.scalar.version?.trim() || '',
                language: current.language.trim() || imported.scalar.language.trim(),
            }));
            setTitles((current) => {
                const merged = mergeImportedEntries(
                    current,
                    imported.titles,
                    (item) =>
                        item.titleType === MAIN_TITLE_SLUG
                            ? MAIN_TITLE_SLUG
                            : [identityPart(item.titleType), identityPart(item.title), identityPart(item.language)].join('|'),
                    (item) => item.title.trim() === '',
                );
                if (merged.some((item) => item.titleType === MAIN_TITLE_SLUG)) return merged;
                const placeholder = current.find((item) => item.titleType === MAIN_TITLE_SLUG && item.title.trim() === '');
                return [placeholder ?? { id: crypto.randomUUID(), title: '', titleType: MAIN_TITLE_SLUG }, ...merged];
            });
            setLicenseEntries((current) =>
                mergeImportedEntries(
                    current,
                    imported.licenses,
                    (item) => (item.mode === 'catalog' ? `catalog:${identityPart(item.license)}` : `custom:${identityPart(item.uri || item.name)}`),
                    (item) => (item.mode === 'catalog' ? item.license.trim() === '' : item.name.trim() === '' && item.uri.trim() === ''),
                ),
            );
            setAuthors((current) =>
                mergeImportedEntries(current, imported.authors, (item) =>
                    item.type === 'institution'
                        ? `institution:${identityPart(item.institutionName)}`
                        : `person:${identityPart(item.orcid || `${item.lastName}|${item.firstName}`)}`,
                ),
            );
            setContributors((current) =>
                mergeImportedEntries(current, imported.contributors, (item) =>
                    item.type === 'institution'
                        ? `institution:${identityPart(item.institutionName)}`
                        : `person:${identityPart(item.orcid || `${item.lastName}|${item.firstName}`)}`,
                ),
            );
            setDescriptions((current) =>
                mergeImportedEntries(
                    current,
                    imported.descriptions,
                    (item) => [identityPart(item.type), identityPart(item.value), identityPart(item.language)].join('|'),
                    (item) => item.value.trim() === '',
                ),
            );
            setDates((current) =>
                mergeImportedEntries(current, imported.dates, (item) =>
                    [identityPart(item.dateType), item.startDate, item.endDate, item.startTime, item.endTime].join('|'),
                ),
            );
            setGcmdKeywords((current) =>
                mergeImportedEntries(current, imported.keywords, (item) => `${identityPart(item.scheme)}|${identityPart(item.id || item.path)}`),
            );
            setFreeKeywords((current) => mergeImportedEntries(current, imported.freeKeywords, (item) => identityPart(item.value)));
            setSpatialTemporalCoverages((current) =>
                mergeImportedEntries(current, imported.coverages, (item) =>
                    JSON.stringify([
                        item.type,
                        item.latMin,
                        item.lonMin,
                        item.latMax,
                        item.lonMax,
                        item.polygonPoints,
                        item.startDate,
                        item.endDate,
                        item.temporalMode,
                        item.startTime,
                        item.endTime,
                        item.timezone,
                    ]),
                ),
            );
            mergeImportedRelatedWorks(imported.relatedWorks);
            setRelatedItems((current) => mergeImportedEntries(current, imported.relatedItems, (item) => JSON.stringify(item)));
            setFundingReferences((current) =>
                mergeImportedEntries(current, imported.fundingReferences, (item) =>
                    [identityPart(item.funderIdentifier || item.funderName), identityPart(item.awardNumber || item.awardUri || item.awardTitle)].join(
                        '|',
                    ),
                ),
            );
            setMslLaboratories((current) =>
                mergeImportedEntries(current, imported.mslLaboratories, (item) => identityPart(item.identifier || item.name)),
            );
            setInstruments((current) =>
                mergeImportedEntries(current, imported.instruments, (item) => item.pidType + ':' + identityPart(item.pid)).map(
                    ({ pid, pidType, name }) => ({ pid, pidType, name }),
                ),
            );
        },
        [languages, licenses, mergeImportedRelatedWorks, setAuthors, setContributors, setFormats, setSizes],
    );
    const [selectedDatacenterId, setSelectedDatacenterId] = useState<number | null>(initialDatacenterId);
    const [datacenterTouched, setDatacenterTouched] = useState(false);
    const [openAccordionItems, setOpenAccordionItems] = useState<CurationAccordionItemValue[]>(() =>
        normalizeAccordionItems(curationAccordionOpenItems ?? DEFAULT_OPEN_ACCORDION_ITEMS),
    );
    const openAccordionItemsRef = useRef(openAccordionItems);
    const accordionPreferenceRequestQueueRef = useRef<Promise<void>>(Promise.resolve());
    const lastAccordionPreferenceRevisionRef = useRef(parseCurationAccordionRevision(curationAccordionRevision) ?? 0);

    // State to trigger auto-switch to MSL tab when it becomes available
    const [shouldAutoSwitchToMsl, setAutoSwitchToMslState] = useState<boolean>(false);

    // Get current user's admin status to allow admins to edit DOI even after save
    // The prop is passed from the parent page component (editor.tsx) which has access to Inertia context
    const isAdmin = isUserAdmin ?? false;

    // Stable callback for setting auto-switch state
    const setShouldAutoSwitchToMsl = useCallback((value: boolean) => {
        setAutoSwitchToMslState(value);
    }, []);

    // Form validation hook
    const { validateField, markFieldTouched, getFieldState, getFieldMessages, setFieldErrors, clearBackendErrors } = useFormValidation();

    // DOI validation hook for duplicate checking
    const {
        isValidating: isDoiValidating,
        conflictData,
        showConflictModal,
        setShowConflictModal,
        validateDoi,
        resetValidation: resetDoiValidation,
        checkDoiBeforeSave,
    } = useDoiValidation({
        excludeResourceId: initialResourceId ? parseInt(initialResourceId, 10) : undefined,
        onSuccess: () => {
            toast.success('DOI is available', { duration: 2000 });
        },
    });

    // DOI validation rules (format only - duplicate check is done via useDoiValidation hook)
    // Memoized to prevent unnecessary callback recreations
    const doiValidationRules: ValidationRule[] = useMemo(
        () => [
            {
                validate: (value) => {
                    if (!value || String(value).trim() === '') {
                        return null; // DOI is optional at this stage
                    }
                    const result = validateDOIFormat(String(value));
                    if (!result.isValid) {
                        return { severity: 'error', message: result.error! };
                    }
                    return null;
                },
            },
        ],
        [],
    );

    // Handler to use the suggested DOI from the conflict modal
    // Note: The backend already verified this DOI is available, but we still need to
    // trigger format validation so the field shows the correct validation state
    const handleUseSuggestedDoi = useCallback(
        (suggestedDoi: string) => {
            setForm((prev) => ({ ...prev, doi: suggestedDoi }));
            // Trigger format validation to update the field's validation state
            markFieldTouched('doi');
            validateField({
                fieldId: 'doi',
                value: suggestedDoi,
                rules: doiValidationRules,
                // Use functional update pattern to get current form state
                formData: { doi: suggestedDoi },
            });
            // Clear any existing DOI conflict state since this is a verified available DOI
            resetDoiValidation();
            // Show success toast to confirm the DOI was accepted
            toast.success('Suggested DOI applied', { duration: 2000 });
            // Note: 'form' is intentionally excluded - we use functional update for setForm
            // and only need the new DOI value for validation
        },
        [markFieldTouched, validateField, doiValidationRules, resetDoiValidation],
    );

    // Helper to handle field blur: mark as touched AND trigger validation
    const handleFieldBlur = (fieldId: string, value: unknown, rules: ValidationRule[]) => {
        markFieldTouched(fieldId);
        validateField({
            fieldId,
            value,
            rules,
            formData: form,
        });
    };

    // Year validation rules
    const yearValidationRules: ValidationRule[] = [
        {
            validate: (value) => {
                const requiredResult = validateRequired(String(value || ''), 'Year');
                if (!requiredResult.isValid) {
                    return { severity: 'error', message: requiredResult.error! };
                }

                const yearResult = validateYear(String(value));
                if (!yearResult.isValid) {
                    return { severity: 'error', message: yearResult.error! };
                }

                return null;
            },
        },
    ];

    // Resource Type validation rules
    const resourceTypeValidationRules: ValidationRule[] = [
        {
            validate: (value) => {
                const result = validateRequired(String(value || ''), 'Resource Type');
                if (!result.isValid) {
                    return { severity: 'error', message: result.error! };
                }
                return null;
            },
        },
    ];

    // Version validation rules (optional, aligned with DataCite/backend limits)
    const versionValidationRules: ValidationRule[] = [
        {
            validate: (value) => {
                if (!value || String(value).trim() === '') {
                    return null; // Version is optional
                }
                const result = validateVersion(String(value));
                if (!result.isValid) {
                    return { severity: 'error', message: result.error! };
                }
                return null;
            },
        },
    ];

    // Title validation rules
    const createTitleValidationRules = (index: number, titleType: string, allTitles: TitleEntry[]): ValidationRule[] => [
        {
            validate: (value) => {
                const titleValue = String(value || '');

                // Main title is required
                if (titleType === 'main-title') {
                    const requiredResult = validateRequired(titleValue, 'Main title');
                    if (!requiredResult.isValid) {
                        return { severity: 'error', message: requiredResult.error! };
                    }
                }

                // If title is provided (for any type), validate length
                if (titleValue.trim() !== '') {
                    const lengthResult = validateTextLength(titleValue, {
                        min: 1,
                        max: 325,
                        fieldName: 'Title',
                    });
                    if (!lengthResult.isValid) {
                        return {
                            severity: lengthResult.warning ? 'warning' : 'error',
                            message: lengthResult.error || lengthResult.warning!,
                        };
                    }
                }

                // Check uniqueness across all titles
                const uniquenessResult = validateTitleUniqueness(allTitles.map((t) => ({ title: t.title, type: t.titleType })));
                if (!uniquenessResult.isValid && uniquenessResult.errors[index]) {
                    return {
                        severity: 'error',
                        message: uniquenessResult.errors[index],
                    };
                }

                return null;
            },
        },
    ];

    // License validation rules (at least one complete license row or imported raw rights statement is required)
    const primaryLicenseValidationRules: ValidationRule<LicenseEntry[]>[] = [
        {
            validate: (value) => {
                if (!value.some(hasLicenseEntryEvidence)) {
                    return { severity: 'error', message: 'At least one license is required.' };
                }

                return null;
            },
        },
    ];

    // Abstract (Description) validation rules
    // Debounce prevents performance issues: validateRequired and validateTextLength are fast,
    // but frequent re-renders during rapid typing can cause lag. 300ms balances responsiveness
    // with preventing excessive validation calls during continuous typing.
    const abstractValidationRules: ValidationRule<DescriptionEntry[]>[] = [
        {
            debounce: 300,
            validate: (value) => {
                const abstractEntries = value.filter((description) => description.type === 'Abstract');
                const abstracts = abstractEntries.filter((description) => description.value.trim() !== '');

                const requiredResult = validateRequired(abstracts[0]?.value ?? '', 'Abstract');
                if (!requiredResult.isValid) {
                    return { severity: 'error', message: requiredResult.error!, fieldId: abstractEntries[0]?.id };
                }

                for (const [index, abstract] of abstracts.entries()) {
                    const text = abstract.value.trim();
                    const lengthResult = validateTextLength(text, {
                        max: ABSTRACT_MAX_LENGTH,
                        fieldName: abstracts.length > 1 ? `Abstract ${index + 1}` : 'Abstract',
                    });
                    if (!lengthResult.isValid) {
                        return { severity: 'error', message: lengthResult.error!, fieldId: abstract.id };
                    }
                }

                const longAbstract = abstracts.find((abstract) => abstract.value.trim().length > ABSTRACT_MAX_LENGTH * 0.9);
                if (longAbstract) {
                    const length = longAbstract.value.trim().length;
                    return {
                        severity: 'warning',
                        message: `Abstract is very long (${length}/${ABSTRACT_MAX_LENGTH} characters). Consider condensing if possible.`,
                        fieldId: longAbstract.id,
                    };
                }

                return null;
            },
        },
    ];

    const [gcmdVocabularies, setGcmdVocabularies] = useState<{
        science: VocabularyKeyword[];
        platforms: VocabularyKeyword[];
        instruments: VocabularyKeyword[];
        msl: VocabularyKeyword[];
        chronostratigraphy: VocabularyKeyword[];
        gemet: VocabularyKeyword[];
        analytical_methods: VocabularyKeyword[];
        euroscivoc: VocabularyKeyword[];
        simple_lithology: VocabularyKeyword[];
    }>({
        science: [],
        platforms: [],
        instruments: [],
        msl: [],
        chronostratigraphy: [],
        gemet: [],
        analytical_methods: [],
        euroscivoc: [],
        simple_lithology: [],
    });
    const [isLoadingVocabularies, setIsLoadingVocabularies] = useState(true);

    // Track which thesauri are enabled in settings
    const [thesauriAvailability, setThesauriAvailability] = useState<{
        science_keywords: boolean;
        platforms: boolean;
        instruments: boolean;
        chronostratigraphy: boolean;
        gemet: boolean;
        analytical_methods: boolean;
        euroscivoc: boolean;
        msl_laboratories: boolean;
        msl_keywords: boolean;
        simple_lithology: boolean;
    }>({
        science_keywords: true,
        platforms: true,
        instruments: true,
        chronostratigraphy: true,
        gemet: true,
        analytical_methods: true,
        euroscivoc: true,
        msl_laboratories: true,
        msl_keywords: true,
        simple_lithology: false,
    });
    const [pid4instAvailability, setPid4instAvailability] = useState<'checking' | 'available' | 'unavailable'>('checking');

    useEffect(() => {
        let isCancelled = false;

        const loadPidAvailability = async () => {
            try {
                const response = await fetch('/api/v1/vocabularies/pid-availability');

                if (!response.ok) {
                    if (!isCancelled) {
                        setPid4instAvailability('available');
                    }
                    return;
                }

                const availabilityData = (await response.json()) as {
                    pid4inst?: {
                        available?: boolean;
                    };
                };

                if (!isCancelled) {
                    setPid4instAvailability(availabilityData.pid4inst?.available === false ? 'unavailable' : 'available');
                }
            } catch (error) {
                if (!isCancelled) {
                    setPid4instAvailability('available');
                    console.warn('Failed to check PID availability, keeping PID-dependent fields visible', error);
                }
            }
        };

        void loadPidAvailability();

        return () => {
            isCancelled = true;
        };
    }, []);

    const shouldShowUsedInstrumentsSection = pid4instAvailability === 'available' || instruments.length > 0;

    // Load thesauri availability and GCMD vocabularies from web routes on mount
    useEffect(() => {
        const loadVocabularies = async () => {
            try {
                // First, check which thesauri are available
                let availability = {
                    science_keywords: true,
                    platforms: true,
                    instruments: true,
                    chronostratigraphy: true,
                    gemet: true,
                    analytical_methods: true,
                    euroscivoc: true,
                    msl_laboratories: true,
                    msl_keywords: true,
                    simple_lithology: false,
                };
                try {
                    const availabilityRes = await fetch('/api/v1/vocabularies/thesauri-availability');
                    if (availabilityRes.ok) {
                        const availabilityData = await availabilityRes.json();
                        availability = {
                            science_keywords: availabilityData.science_keywords?.available ?? true,
                            platforms: availabilityData.platforms?.available ?? true,
                            instruments: availabilityData.instruments?.available ?? true,
                            chronostratigraphy: availabilityData.chronostratigraphy?.available ?? true,
                            gemet: availabilityData.gemet?.available ?? true,
                            analytical_methods: availabilityData.analytical_methods?.available ?? true,
                            euroscivoc: availabilityData.euroscivoc?.available ?? true,
                            msl_laboratories: availabilityData.msl_laboratories?.available ?? true,
                            msl_keywords: availabilityData.msl_keywords?.available ?? true,
                            simple_lithology: availabilityData.simple_lithology?.available ?? false,
                        };
                        setThesauriAvailability(availability);
                    }
                } catch {
                    // If availability check fails, assume all are available
                    console.warn('Failed to check thesauri availability, assuming all are enabled');
                }

                // Only fetch vocabularies that are enabled
                const fetchPromises: Promise<Response>[] = [];
                const fetchOrder: (
                    | 'science'
                    | 'platforms'
                    | 'instruments'
                    | 'chronostratigraphy'
                    | 'gemet'
                    | 'analytical_methods'
                    | 'euroscivoc'
                    | 'simple_lithology'
                )[] = [];

                if (availability.science_keywords) {
                    fetchPromises.push(fetchVocabulary('gcmd-science-keywords'));
                    fetchOrder.push('science');
                }
                if (availability.platforms) {
                    fetchPromises.push(fetchVocabulary('gcmd-platforms'));
                    fetchOrder.push('platforms');
                }
                if (availability.instruments) {
                    fetchPromises.push(fetchVocabulary('gcmd-instruments'));
                    fetchOrder.push('instruments');
                }
                if (availability.chronostratigraphy) {
                    fetchPromises.push(fetchVocabulary('chronostrat-timescale'));
                    fetchOrder.push('chronostratigraphy');
                }
                if (availability.gemet) {
                    fetchPromises.push(fetchVocabulary('gemet'));
                    fetchOrder.push('gemet');
                }
                if (availability.analytical_methods) {
                    fetchPromises.push(fetchVocabulary('analytical-methods'));
                    fetchOrder.push('analytical_methods');
                }
                if (availability.euroscivoc) {
                    fetchPromises.push(fetchVocabulary('euroscivoc'));
                    fetchOrder.push('euroscivoc');
                }
                if (availability.simple_lithology) {
                    fetchPromises.push(fetchVocabulary('cgi-simple-lithology'));
                    fetchOrder.push('simple_lithology');
                }

                if (fetchPromises.length === 0) {
                    // No thesauri enabled
                    setIsLoadingVocabularies(false);
                    return;
                }

                const responses = await Promise.all(fetchPromises);

                // Build vocabulary object based on successful responses
                const vocabularies: typeof gcmdVocabularies = {
                    science: [],
                    platforms: [],
                    instruments: [],
                    msl: [],
                    chronostratigraphy: [],
                    gemet: [],
                    analytical_methods: [],
                    euroscivoc: [],
                    simple_lithology: [],
                };

                // Process each response with its corresponding key
                const parsePromises = responses.map(async (response, index) => {
                    const key = fetchOrder[index];
                    if (response.ok) {
                        const data = await response.json();
                        return { key, data: data?.data || [] };
                    }
                    console.error(`Failed to load vocabulary: ${key}`);
                    return { key, data: [] };
                });

                const results = await Promise.all(parsePromises);
                for (const { key, data } of results) {
                    vocabularies[key] = data;
                }

                if (import.meta.env.DEV) {
                    console.debug('Loaded vocabularies:', {
                        science: vocabularies.science.length,
                        platforms: vocabularies.platforms.length,
                        instruments: vocabularies.instruments.length,
                        chronostratigraphy: vocabularies.chronostratigraphy.length,
                        gemet: vocabularies.gemet.length,
                        analytical_methods: vocabularies.analytical_methods.length,
                        euroscivoc: vocabularies.euroscivoc.length,
                        simple_lithology: vocabularies.simple_lithology.length,
                        availability,
                    });
                }

                setGcmdVocabularies(vocabularies);
            } catch (error) {
                console.error('Error loading vocabularies:', error);
            } finally {
                setIsLoadingVocabularies(false);
            }
        };

        void loadVocabularies();
    }, []);

    const hasMslControlledKeywords = useMemo(() => {
        return gcmdKeywords.some((kw) => getVocabularyTypeFromScheme(kw.scheme) === 'msl');
    }, [gcmdKeywords]);

    const hasMslTrigger = useMemo(() => {
        return hasMslLaboratoryTrigger(
            freeKeywords.map((keyword) => keyword.value),
            hasMslControlledKeywords,
        );
    }, [freeKeywords, hasMslControlledKeywords]);

    const shouldShowMslLaboratoriesSection = (thesauriAvailability.msl_laboratories && hasMslTrigger) || mslLaboratories.length > 0;

    const visibleAccordionItemValues = useMemo<CurationAccordionItemValue[]>(() => {
        return CURATION_ACCORDION_ITEM_VALUES.filter((value) => {
            if (value === 'msl-laboratories') {
                return shouldShowMslLaboratoriesSection;
            }

            if (value === 'used-instruments') {
                return shouldShowUsedInstrumentsSection;
            }

            return true;
        });
    }, [shouldShowMslLaboratoriesSection, shouldShowUsedInstrumentsSection]);

    const visibleOpenAccordionItems = useMemo(
        () => normalizeAccordionItems(openAccordionItems, visibleAccordionItemValues),
        [openAccordionItems, visibleAccordionItemValues],
    );
    const allVisibleAccordionItemsOpen =
        visibleAccordionItemValues.length > 0 && visibleAccordionItemValues.every((value) => visibleOpenAccordionItems.includes(value));
    const allVisibleAccordionItemsClosed = visibleOpenAccordionItems.length === 0;

    const persistAccordionPreference = useCallback((items: readonly CurationAccordionItemValue[], revision: number, immediate = false) => {
        const persist = () => {
            accordionPreferenceTimeoutRef.current = null;

            // Preference updates must not become Inertia visits: reloading an existing
            // resource replaces the form and discards unsaved editor state. The local
            // queue avoids overlapping requests in this form instance. The server uses
            // the action-time revision to reject stale writes from other tabs.
            accordionPreferenceRequestQueueRef.current = accordionPreferenceRequestQueueRef.current.then(async () => {
                try {
                    const response = await axios.put(CURATION_ACCORDION_PREFERENCE_URL, {
                        open_items: [...items],
                        revision,
                    });
                    const currentRevision = parseCurationAccordionRevision(response.headers[CURATION_ACCORDION_REVISION_HEADER]);

                    if (currentRevision !== null) {
                        lastAccordionPreferenceRevisionRef.current = Math.max(lastAccordionPreferenceRevisionRef.current, currentRevision);
                    }
                } catch {
                    feedback.error('Failed to save the form group display preference.');
                }
            });
        };

        if (accordionPreferenceTimeoutRef.current) {
            clearTimeout(accordionPreferenceTimeoutRef.current);
            accordionPreferenceTimeoutRef.current = null;
        }

        if (immediate) {
            persist();
            return;
        }

        accordionPreferenceTimeoutRef.current = setTimeout(persist, 400);
    }, []);

    const updateOpenAccordionItems = useCallback(
        (
            nextItemsOrUpdater:
                | readonly CurationAccordionItemValue[]
                | ((currentItems: CurationAccordionItemValue[]) => readonly CurationAccordionItemValue[]),
            options: { immediate?: boolean; persist?: boolean; persistHiddenItems?: boolean } = {},
        ) => {
            const nextItems = typeof nextItemsOrUpdater === 'function' ? nextItemsOrUpdater(openAccordionItemsRef.current) : nextItemsOrUpdater;
            const normalizedItems = normalizeAccordionItems(nextItems);
            const persistedItems = options.persistHiddenItems
                ? normalizedItems
                : normalizeAccordionItems(normalizedItems, visibleAccordionItemValues);

            openAccordionItemsRef.current = normalizedItems;
            setOpenAccordionItems(normalizedItems);

            if (options.persist ?? true) {
                const revision = Math.max(createCurationAccordionRevision(), lastAccordionPreferenceRevisionRef.current + 1);
                lastAccordionPreferenceRevisionRef.current = revision;
                persistAccordionPreference(persistedItems, revision, options.immediate);
            }
        },
        [persistAccordionPreference, visibleAccordionItemValues],
    );

    const openMakeAuthorDialog = (id: string) => {
        makeAuthorFocusId.current = `${id}-make-author`;
        setPendingContributorId(id);
    };

    const confirmMakeAuthor = () => {
        if (!pendingContributor || !hasAuthorName(pendingContributor)) return;

        const contributorId = pendingContributor.id;
        setParties((current) => {
            const contributor = current.contributors.find(({ id }) => id === contributorId);
            if (!contributor || !hasAuthorName(contributor)) return current;

            return {
                authors: [...current.authors, makeAuthorFromContributor(contributor)],
                contributors: current.contributors.filter(({ id }) => id !== contributorId),
            };
        });
        makeAuthorFocusId.current = `${contributorId}-heading`;
        updateOpenAccordionItems((items) => [...items, 'authors'], { persist: false });
        setPendingContributorId(null);
    };

    const restoreMakeAuthorFocus = (event: Event) => {
        event.preventDefault();
        const id = makeAuthorFocusId.current;
        makeAuthorFocusId.current = null;
        if (id) document.getElementById(id)?.focus();
    };

    const handleAccordionValueChange = useCallback(
        (values: string[]) => {
            const visibleItems = normalizeAccordionItems(values, visibleAccordionItemValues);
            const visibleItemSet = new Set(visibleAccordionItemValues);
            const hiddenOpenItems = openAccordionItemsRef.current.filter((item) => !visibleItemSet.has(item));

            updateOpenAccordionItems([...visibleItems, ...hiddenOpenItems], { persistHiddenItems: true });
        },
        [updateOpenAccordionItems, visibleAccordionItemValues],
    );

    const collapseAllAccordionItems = useCallback(() => {
        const visibleItemSet = new Set(visibleAccordionItemValues);
        const hiddenOpenItems = openAccordionItemsRef.current.filter((item) => !visibleItemSet.has(item));

        updateOpenAccordionItems(hiddenOpenItems, { immediate: true, persistHiddenItems: true });
    }, [updateOpenAccordionItems, visibleAccordionItemValues]);

    const expandAllAccordionItems = useCallback(() => {
        const visibleItemSet = new Set(visibleAccordionItemValues);
        const hiddenOpenItems = openAccordionItemsRef.current.filter((item) => !visibleItemSet.has(item));

        updateOpenAccordionItems([...visibleAccordionItemValues, ...hiddenOpenItems], { immediate: true, persistHiddenItems: true });
    }, [updateOpenAccordionItems, visibleAccordionItemValues]);

    useEffect(() => {
        openAccordionItemsRef.current = openAccordionItems;
    }, [openAccordionItems]);

    useEffect(() => {
        return () => {
            if (accordionPreferenceTimeoutRef.current) {
                clearTimeout(accordionPreferenceTimeoutRef.current);
                accordionPreferenceTimeoutRef.current = null;
            }
        };
    }, []);

    // Load the controlled MSL keyword vocabulary when an MSL trigger is present.
    useEffect(() => {
        if (hasMslTrigger && thesauriAvailability.msl_keywords && gcmdVocabularies.msl.length === 0) {
            const loadMslVocabulary = async () => {
                try {
                    const response = await fetchVocabulary('msl');

                    if (!response.ok) {
                        console.error('Failed to load MSL vocabulary', response.status);
                        return;
                    }

                    const data = await response.json();

                    if (import.meta.env.DEV) {
                        console.debug('Loaded MSL vocabulary:', data.length || 0, 'root nodes');
                    }

                    setGcmdVocabularies((prev) => ({
                        ...prev,
                        msl: data || [],
                    }));
                } catch (error) {
                    console.error('Error loading MSL vocabulary:', error);
                }
            };

            void loadMslVocabulary();
        }
    }, [hasMslTrigger, gcmdVocabularies.msl.length, thesauriAvailability.msl_keywords]);

    // Automatically open MSL section when it becomes visible
    // Also notify user with toast, scroll to section, and switch to MSL tab
    useEffect(() => {
        // Track if component is still mounted for async operations
        let isMounted = true;

        if (shouldShowMslLaboratoriesSection && !openAccordionItems.includes('msl-laboratories')) {
            updateOpenAccordionItems((prev) => [...prev, 'msl-laboratories'], { persist: false });

            // Only notify if this is NOT an initial data load and we haven't notified yet
            if (hasMslTrigger && !hasInitialMslTriggers.current && !hasNotifiedMslUnlock.current) {
                hasNotifiedMslUnlock.current = true;

                // Show toast notification
                toast.info('MSL Vocabulary Available', {
                    description: 'EPOS/MSL keywords detected. The MSL Vocabulary tab is now available in Controlled Vocabularies.',
                    duration: 5000,
                });

                // Trigger auto-switch to MSL tab
                setShouldAutoSwitchToMsl(true);

                // Handle scroll and tab-switch with timeouts that can be cancelled
                // First timeout: wait for accordion animation
                mslScrollTimeoutRef.current = setTimeout(() => {
                    if (!isMounted) return;

                    if (!openAccordionItems.includes('controlled-vocabularies')) {
                        // Open the controlled vocabularies accordion first
                        updateOpenAccordionItems((prev) => [...prev, 'controlled-vocabularies'], { persist: false });
                    }

                    // Scroll to the section
                    controlledVocabulariesRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start',
                    });

                    // Second timeout: wait for scroll animation to complete
                    // Uses separate ref to avoid overwriting the first timeout's ref
                    mslAnimationTimeoutRef.current = setTimeout(() => {
                        if (!isMounted) return;
                        // Reset auto-switch flag after animation completes
                        setShouldAutoSwitchToMsl(false);
                    }, 500);
                }, 300);
            }
        } else if (!shouldShowMslLaboratoriesSection && openAccordionItems.includes('msl-laboratories')) {
            updateOpenAccordionItems((prev) => prev.filter((item) => item !== 'msl-laboratories'), { persist: false });
            // Reset notification flag when MSL section is hidden
            hasNotifiedMslUnlock.current = false;
        }

        // Cleanup: cancel any pending timeouts when effect re-runs or component unmounts
        return () => {
            isMounted = false;
            if (mslScrollTimeoutRef.current) {
                clearTimeout(mslScrollTimeoutRef.current);
                mslScrollTimeoutRef.current = null;
            }
            if (mslAnimationTimeoutRef.current) {
                clearTimeout(mslAnimationTimeoutRef.current);
                mslAnimationTimeoutRef.current = null;
            }
        };
    }, [hasMslTrigger, shouldShowMslLaboratoriesSection, openAccordionItems, setShouldAutoSwitchToMsl, updateOpenAccordionItems]);

    // MSL validation info - show recommendation when section is visible but no laboratories selected
    const mslValidationInfo = useMemo(() => {
        if (!hasMslTrigger || !thesauriAvailability.msl_laboratories) {
            return null; // Section not visible, no validation needed
        }

        if (mslLaboratories.length === 0) {
            return {
                severity: 'info' as const,
                message:
                    'This dataset is tagged with EPOS/MSL keywords. Consider adding originating multi-scale laboratories to improve discoverability.',
            };
        }

        return null; // Laboratories are selected, all good
    }, [hasMslTrigger, mslLaboratories.length, thesauriAvailability.msl_laboratories]);

    const contributorPersonRoleNames = useMemo(() => contributorPersonRoles.map((role) => role.name), [contributorPersonRoles]);
    const contributorInstitutionRoleNames = useMemo(() => contributorInstitutionRoles.map((role) => role.name), [contributorInstitutionRoles]);
    const authorRoleNames = useMemo(
        () => authorRoles.map((role) => role.name.trim()).filter((name): name is string => name.length > 0),
        [authorRoles],
    );
    const authorRoleSummary = useMemo(() => {
        if (authorRoleNames.length === 0) {
            return '';
        }

        if (authorRoleNames.length === 1) {
            return authorRoleNames[0];
        }

        if (authorRoleNames.length === 2) {
            return `${authorRoleNames[0]} and ${authorRoleNames[1]}`;
        }

        const allButLast = authorRoleNames.slice(0, -1).join(', ');
        const last = authorRoleNames[authorRoleNames.length - 1];
        return `${allButLast}, and ${last}`;
    }, [authorRoleNames]);
    const authorRolesDescriptionId = authorRoleNames.length > 0 ? 'author-roles-description' : undefined;
    const rorCatalog = useRorAffiliations();
    const affiliationSuggestions = rorCatalog.suggestions;
    const rorCatalogValue = useMemo(
        () => ({ ...rorCatalog, index: indexRorSuggestions(affiliationSuggestions) }),
        [rorCatalog, affiliationSuggestions],
    );
    const rorDrafts = useRorInputDrafts();
    const { current: rorDraftsRef, retain: retainRorDrafts } = rorDrafts;
    useEffect(() => {
        retainRorDrafts(
            new Set([
                ...authors.map((author) => `${author.id}-affiliations`),
                ...contributors.map((contributor) => `${contributor.id}-affiliations`),
                ...fundingReferences.map((funding) => `${funding.id}-funder-name`),
            ]),
        );
    }, [authors, contributors, fundingReferences, retainRorDrafts]);
    const hasRorDrafts = Object.keys(rorDrafts.drafts).length > 0;

    const [isSaving, setIsSaving] = useState(false);
    const [isSavingDraft, setIsSavingDraft] = useState(false);
    const [draftAutosaveStatus, setDraftAutosaveStatus] = useState<DraftAutosaveStatus>('idle');
    const [lastDraftAutosaveAt, setLastDraftAutosaveAt] = useState<Date | null>(null);
    const draftAutosaveInFlightRef = useRef(false);
    const draftAutosaveCompletionRef = useRef<Promise<void> | null>(null);
    const dataReleaseInFlightRef = useRef(false);
    const [isReleasingData, setIsReleasingData] = useState(false);
    const manualDraftSaveInFlightRef = useRef(false);
    const [isDraftAutosaveInFlight, setIsDraftAutosaveInFlight] = useState(false);
    const lastDraftAutosaveSignatureRef = useRef<string | null>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [mappedValidationErrors, setMappedValidationErrors] = useState<MappedError[]>([]);
    const [validationAlertHeader, setValidationAlertHeader] = useState<string | undefined>(undefined);
    const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
    const [editorDateLocale, setEditorDateLocale] = useState<EditorDateLocale>('iso');
    const [activeDateInputId, setActiveDateInputId] = useState<string | null>(null);

    useEffect(() => {
        setEditorDateLocale(resolveEditorDateLocale(navigator.language));
    }, []);

    const handleDateInputEditingChange = useCallback((id: string, editing: boolean) => {
        setActiveDateInputId((current) => (editing ? id : current === id ? null : current));
    }, []);

    // Compute author validation issues
    const authorValidationIssues = useMemo(() => {
        const issues: string[] = [];

        if (authors.length === 0) {
            issues.push('At least one author is required');
        } else {
            authors.forEach((author, index) => {
                if (author.type === 'person') {
                    if (!author.lastName.trim() && !author.nameSnapshot?.trim()) {
                        issues.push(`Author ${index + 1}: Last name is required`);
                    }
                    if (author.isContact && !author.email.trim()) {
                        issues.push(`Author ${index + 1}: Email is required for contact person`);
                    }
                } else {
                    if (!author.institutionName.trim()) {
                        issues.push(`Author ${index + 1}: Institution name is required`);
                    }
                }
            });
        }

        return issues;
    }, [authors]);

    // Date validation issues (general validation for user-entered dates)
    const dateValidationIssues = useMemo(() => {
        const issues: string[] = [];

        // Validate each user-entered date
        dates.forEach((date, index) => {
            const dateIndex = index + 1;

            if (date.dateMode === 'range') {
                if (!isDateRangeCapable(date.dateType)) {
                    issues.push(`Date ${dateIndex}: ${date.dateType} does not support period entry`);
                }

                if (!date.startDate || date.startDate.trim() === '') {
                    issues.push(`Date ${dateIndex}: Start date is required for periods`);
                }

                if (!date.endDate || date.endDate.trim() === '') {
                    issues.push(`Date ${dateIndex}: End date is required for periods`);
                }
            }

            const startValidation = date.startDate?.trim()
                ? validateEditorDate(date.startDate, editorDateLocale, new Date(), allowsFutureEditorDate(date.dateType))
                : null;
            const endValidation = date.endDate?.trim()
                ? validateEditorDate(date.endDate, editorDateLocale, new Date(), allowsFutureEditorDate(date.dateType))
                : null;

            if (startValidation?.error) issues.push(`Date ${dateIndex} (Start): ${startValidation.error}`);
            if (endValidation?.error) issues.push(`Date ${dateIndex} (End): ${endValidation.error}`);

            if (
                date.startDate &&
                date.endDate &&
                !startValidation?.error &&
                !endValidation?.error &&
                isEditorDateRangeReversed(date.startDate, date.endDate, editorDateLocale, {
                    startTime: date.startTime,
                    endTime: date.endTime,
                    startTimezone: date.startTimezone,
                    endTimezone: date.endTimezone,
                })
            ) {
                issues.push(`Date ${dateIndex}: End date must be after start date`);
            }
        });

        return issues;
    }, [dates, editorDateLocale]);

    // Draft save only requires a Main Title (Issue #548)
    const isDraftSaveable = useMemo(() => {
        const mainTitleEntry = titles.find((entry) => entry.titleType === 'main-title');
        return Boolean(mainTitleEntry?.title.trim());
    }, [titles]);

    // Check if there are any legacy MSL keywords that need to be replaced
    const hasLegacyKeywords = useMemo(() => {
        return gcmdKeywords.some((kw) => kw.isLegacy === true);
    }, [gcmdKeywords]);

    const clientSubmitValidationErrors = useMemo(() => {
        const errors: Record<string, string[]> = {};
        const mainTitleEntry = titles.find((entry) => entry.titleType === 'main-title');

        if (!mainTitleEntry?.title.trim()) {
            appendValidationMessage(errors, 'titles.0.title', 'Main Title is required.');
        }

        if (!form.year?.trim()) {
            appendValidationMessage(errors, 'year', 'Publication Year is required.');
        }

        if (!form.resourceType) {
            appendValidationMessage(errors, 'resourceType', 'Resource Type is required.');
        }

        if (!form.accessLevel) {
            appendValidationMessage(errors, 'accessLevel', 'Access Level is required.');
        }

        const availableDates = dates.filter((date) => isAvailableDateType(date.dateType));
        if (
            form.accessLevel === 'embargoed' &&
            (availableDates.length !== 1 ||
                !/^\d{4}-\d{2}-\d{2}$/.test(availableDates[0].startDate?.trim() ?? '') ||
                Boolean(availableDates[0].endDate))
        ) {
            appendValidationMessage(errors, 'accessLevel', 'Embargoed access requires exactly one day-precision Available date.');
        }

        if (!licenseEntries.some(hasLicenseEntryEvidence)) {
            appendValidationMessage(errors, 'licenses', 'At least one License is required.');
        }

        let customLicenseIndex = 0;
        licenseEntries.forEach((entry) => {
            if (!isCustomLicensePayloadEntry(entry)) {
                return;
            }

            if (!entry.name.trim()) {
                appendValidationMessage(errors, `customLicenses.${customLicenseIndex}.name`, 'Custom license name is required.');
            }

            if (!entry.uri.trim()) {
                appendValidationMessage(errors, `customLicenses.${customLicenseIndex}.uri`, 'Custom license URL is required.');
            } else if (!isHttpUrl(entry.uri.trim())) {
                appendValidationMessage(errors, `customLicenses.${customLicenseIndex}.uri`, 'Custom license URL must use http or https.');
            }

            customLicenseIndex += 1;
        });

        if (authors.length === 0) {
            appendValidationMessage(errors, 'authors', 'At least one author is required.');
        } else {
            authors.forEach((author, index) => {
                if (author.type === 'person') {
                    if (!author.lastName.trim() && !author.nameSnapshot?.trim()) {
                        appendValidationMessage(errors, `authors.${index}.lastName`, `Author ${index + 1}: Last name is required.`);
                    }

                    if (author.isContact && !author.email.trim()) {
                        appendValidationMessage(errors, `authors.${index}.email`, `Author ${index + 1}: Email is required for contact person.`);
                    }

                    return;
                }

                if (!author.institutionName.trim()) {
                    appendValidationMessage(errors, `authors.${index}.institutionName`, `Author ${index + 1}: Institution name is required.`);
                }
            });
        }

        const firstAbstractIndex = descriptions.findIndex((description) => description.type === 'Abstract');
        const abstracts = descriptions
            .map((description, index) => ({ description, index }))
            .filter(({ description }) => description.type === 'Abstract' && description.value.trim() !== '');

        if (abstracts.length === 0) {
            const errorKey = firstAbstractIndex >= 0 ? `descriptions.${firstAbstractIndex}.description` : 'descriptions';
            appendValidationMessage(errors, errorKey, 'Abstract is required.');
        } else {
            abstracts.forEach(({ description, index }, abstractIndex) => {
                const abstractLengthResult = validateTextLength(description.value.trim(), {
                    max: ABSTRACT_MAX_LENGTH,
                    fieldName: abstracts.length > 1 ? `Abstract ${abstractIndex + 1}` : 'Abstract',
                });

                if (!abstractLengthResult.isValid) {
                    appendValidationMessage(errors, `descriptions.${index}.description`, abstractLengthResult.error!);
                }
            });
        }

        if (selectedDatacenterId === null) {
            appendValidationMessage(errors, 'datacenter_id', 'A datacenter is required.');
        }

        dateValidationIssues.forEach((issue) => appendValidationMessage(errors, 'dates', issue));

        return errors;
    }, [
        authors,
        dates,
        descriptions,
        form.accessLevel,
        form.resourceType,
        form.year,
        licenseEntries,
        selectedDatacenterId,
        titles,
        dateValidationIssues,
    ]);

    const descriptionEntryIds = useMemo(() => descriptions.map((description) => description.id), [descriptions]);
    const submittedDescriptions = useMemo(() => descriptions.filter(hasDescriptionPayloadValue), [descriptions]);
    const submittedDescriptionIds = useMemo(() => submittedDescriptions.map((description) => description.id), [submittedDescriptions]);
    const visibleDescriptionValidationMessages = useMemo(
        () => [...getFieldMessages('abstract'), ...descriptionEntryIds.flatMap((descriptionId) => getFieldMessages(descriptionId))],
        [descriptionEntryIds, getFieldMessages],
    );
    const isDescriptionValidationTouched =
        getFieldState('abstract').touched || descriptionEntryIds.some((descriptionId) => getFieldState(descriptionId).touched);

    // ===================================================================
    // Accordion Section Status Badges
    // ===================================================================
    // Calculate validation status for each accordion section to show badges:
    // - 'valid' (green check): All required fields complete and valid
    // - 'invalid' (yellow warning): Missing required fields or validation errors
    // - 'optional-empty' (gray circle): Optional section with no content

    const resourceInfoStatus = useMemo(() => {
        const mainTitleEntry = titles.find((entry) => entry.titleType === 'main-title');
        const hasMainTitle = Boolean(mainTitleEntry?.title.trim());
        const hasYear = Boolean(form.year?.trim());
        const hasResourceType = Boolean(form.resourceType);
        const hasAccessLevel = Boolean(form.accessLevel);
        const hasDatacenter = selectedDatacenterId !== null;

        // Check if DOI has validation errors (if present)
        const doiMessages = getFieldState('doi').messages;
        const hasDoiError = doiMessages.some((msg) => msg.severity === 'error');

        // Check if Year has validation errors (if present)
        const yearMessages = getFieldState('year').messages;
        const hasYearError = yearMessages.some((msg) => msg.severity === 'error');

        // Check if Version has validation errors (if present)
        const versionMessages = getFieldState('version').messages;
        const hasVersionError = versionMessages.some((msg) => msg.severity === 'error');

        const allRequiredPresent = hasMainTitle && hasYear && hasResourceType && hasAccessLevel && hasDatacenter;
        const hasErrors = hasDoiError || hasYearError || hasVersionError;

        if (!allRequiredPresent || hasErrors) {
            return 'invalid';
        }
        return 'valid';
    }, [titles, form.year, form.resourceType, form.accessLevel, selectedDatacenterId, getFieldState]);

    const licensesStatus = useMemo(() => {
        const hasCompleteLicense = licenseEntries.some(hasLicenseEntryEvidence);
        const hasInvalidCustomLicense = licenseEntries.some(
            (entry) => isCustomLicensePayloadEntry(entry) && (!entry.name.trim() || !entry.uri.trim() || !isHttpUrl(entry.uri.trim())),
        );

        if (!hasCompleteLicense || hasInvalidCustomLicense) {
            return 'invalid';
        }
        return 'valid';
    }, [licenseEntries]);

    const authorsStatus = useMemo(() => {
        if (authors.length === 0) {
            return 'invalid';
        }
        if (authorValidationIssues.length > 0) {
            return 'invalid';
        }
        return 'valid';
    }, [authors.length, authorValidationIssues.length]);

    const contributorsStatus = useMemo(() => {
        // Contributors are optional
        const hasAnyContributor = contributors.some((contributor) => {
            if (contributor.type === 'person') {
                return contributor.lastName.trim() !== '';
            }
            return contributor.institutionName.trim() !== '';
        });

        if (!hasAnyContributor) {
            return 'optional-empty';
        }

        // If present, check for validation issues
        // (Currently no specific contributor validation, but could be added)
        return 'valid';
    }, [contributors]);

    const descriptionsStatus = useMemo(() => {
        const abstracts = descriptions.filter((description) => description.type === 'Abstract' && description.value.trim() !== '');
        if (
            abstracts.length === 0 ||
            abstracts.some((abstract) => {
                const length = abstract.value.trim().length;
                return length > ABSTRACT_MAX_LENGTH;
            })
        ) {
            return 'invalid';
        }

        // Check for validation errors
        const hasDescriptionError = visibleDescriptionValidationMessages.some((msg) => msg.severity === 'error');
        if (hasDescriptionError) {
            return 'invalid';
        }

        return 'valid';
    }, [descriptions, visibleDescriptionValidationMessages]);

    const controlledVocabulariesStatus = useMemo(() => {
        // Controlled vocabularies are optional
        if (gcmdKeywords.length === 0) {
            return 'optional-empty';
        }
        return 'valid';
    }, [gcmdKeywords.length]);

    const freeKeywordsStatus = useMemo(() => {
        // Free keywords are optional
        const hasKeywords = freeKeywords.some((kw) => kw.value.trim() !== '');
        if (!hasKeywords) {
            return 'optional-empty';
        }
        return 'valid';
    }, [freeKeywords]);

    const mslLaboratoriesStatus = useMemo(() => {
        if (mslLaboratories.length === 0) {
            return 'optional-empty';
        }

        return 'valid';
    }, [mslLaboratories.length]);

    const spatialTemporalCoverageStatus = useMemo(() => {
        // Spatial/temporal coverage is optional
        const hasAnyCoverage = spatialTemporalCoverages.some(
            (coverage) =>
                coverage.latMin.trim() !== '' ||
                coverage.lonMin.trim() !== '' ||
                coverage.latMax.trim() !== '' ||
                coverage.lonMax.trim() !== '' ||
                (coverage.polygonPoints?.length ?? 0) > 0 ||
                coverage.startDate.trim() !== '' ||
                coverage.endDate.trim() !== '' ||
                coverage.startTime.trim() !== '' ||
                coverage.endTime.trim() !== '' ||
                coverage.timezone.trim() !== '' ||
                coverage.description.trim() !== '',
        );

        if (!hasAnyCoverage) {
            return 'optional-empty';
        }

        return 'valid';
    }, [spatialTemporalCoverages]);

    const datesStatus = useMemo(() => {
        // Dates are optional because DataCite does not require a user-entered editor date.
        const hasAnyDate = dates.some((date) => hasValidDateValue(date));

        if (!hasAnyDate) {
            return 'optional-empty';
        }

        if (dateValidationIssues.length > 0) {
            return 'invalid';
        }
        return 'valid';
    }, [dates, dateValidationIssues.length]);

    const relatedWorkStatus = useMemo(() => {
        // Related work is optional
        const hasAnyRelatedWork = relatedWorks.some((rw) => rw.identifier.trim() !== '');
        if (!hasAnyRelatedWork) {
            return 'optional-empty';
        }
        return 'valid';
    }, [relatedWorks]);

    const fundingReferencesStatus = useMemo(() => {
        // Funding references are optional
        const hasAnyFunding = fundingReferences.some((fr) => fr.funderName.trim() !== '');
        if (!hasAnyFunding) {
            return 'optional-empty';
        }

        // Check for validation errors
        const hasErrors = !validateAllFundingReferences(fundingReferences);
        if (hasErrors) {
            return 'invalid';
        }

        return 'valid';
    }, [fundingReferences]);

    const instrumentsStatus = useMemo(() => {
        // Instruments are optional
        if (instruments.length === 0) {
            return 'optional-empty';
        }
        return 'valid';
    }, [instruments]);

    const handleChange = (field: keyof DataCiteFormData, value: string) => {
        setForm((prev) => ({ ...prev, [field]: value }));

        // Trigger validation based on field
        switch (field) {
            case 'doi':
                validateField({
                    fieldId: 'doi',
                    value,
                    rules: doiValidationRules,
                    formData: form,
                });
                break;
            case 'year':
                validateField({
                    fieldId: 'year',
                    value,
                    rules: yearValidationRules,
                    formData: form,
                });
                break;
            case 'resourceType':
                validateField({
                    fieldId: 'resourceType',
                    value,
                    rules: resourceTypeValidationRules,
                    formData: form,
                });
                break;
            case 'version':
                validateField({
                    fieldId: 'version',
                    value,
                    rules: versionValidationRules,
                    formData: form,
                });
                break;
        }
    };

    const handleTitleChange = (index: number, field: keyof Omit<TitleEntry, 'id'>, value: string) => {
        setTitles((prev) => {
            const next = [...prev];
            next[index] = { ...next[index], [field]: value };

            // Validate title text when it changes
            if (field === 'title') {
                const titleType = next[index].titleType;
                validateField({
                    fieldId: `title-${index}`,
                    value,
                    rules: createTitleValidationRules(index, titleType, next),
                    formData: form,
                });

                // Revalidate all other titles for uniqueness
                next.forEach((t, idx) => {
                    if (idx !== index && t.title.trim() !== '') {
                        validateField({
                            fieldId: `title-${idx}`,
                            value: t.title,
                            rules: createTitleValidationRules(idx, t.titleType, next),
                            formData: form,
                        });
                    }
                });
            }

            // When title type changes, revalidate the title text
            if (field === 'titleType') {
                const titleText = next[index].title;
                validateField({
                    fieldId: `title-${index}`,
                    value: titleText,
                    rules: createTitleValidationRules(index, value, next),
                    formData: form,
                });
            }

            return next;
        });
    };

    const addTitle = () => {
        const defaultType = titleTypes.find((t) => t.slug !== 'main-title')?.slug ?? '';
        setTitles((prev) => [...prev, { id: crypto.randomUUID(), title: '', titleType: defaultType }]);
    };

    const removeTitle = (index: number) => {
        setTitles((prev) => prev.filter((_, i) => i !== index));
    };

    const mainTitleUsed = titles.some((t) => t.titleType === 'main-title');

    const handleDescriptionChange = (descriptions: DescriptionEntry[]) => {
        setDescriptions(descriptions);

        validateField({
            fieldId: 'abstract',
            value: descriptions,
            rules: abstractValidationRules,
            formData: form,
        });
    };

    const validatePrimaryLicenseEntries = (entries: LicenseEntry[]) => {
        validateField({
            fieldId: 'license-0',
            value: entries,
            rules: primaryLicenseValidationRules,
            formData: form,
        });
    };

    const handleLicenseModeChange = (index: number, mode: LicenseEntry['mode']) => {
        setLicenseEntries((prev) => {
            const current = prev[index];
            if (!current || current.mode === mode) return prev;

            const next = [...prev];
            const updated: LicenseEntry =
                current.mode === 'catalog'
                    ? {
                          id: current.id,
                          mode: 'custom',
                          name: current.customDraft?.name ?? '',
                          uri: current.customDraft?.uri ?? '',
                          sourceResourceRightId: current.customDraft?.sourceResourceRightId,
                          rawRight: current.customDraft?.rawRight,
                          catalogDraft: current.license,
                      }
                    : {
                          id: current.id,
                          mode: 'catalog',
                          license: current.catalogDraft ?? '',
                          customDraft: {
                              name: current.name,
                              uri: current.uri,
                              sourceResourceRightId: current.sourceResourceRightId,
                              rawRight: current.rawRight,
                          },
                      };

            next[index] = updated;

            validatePrimaryLicenseEntries(next);

            return next;
        });
    };

    const handleCatalogLicenseChange = (index: number, value: string) => {
        setLicenseEntries((prev) => {
            const current = prev[index];
            if (!current) return prev;

            const next = [...prev];
            const updated: LicenseEntry =
                current.mode === 'catalog'
                    ? { ...current, license: value }
                    : {
                          id: current.id,
                          mode: 'catalog',
                          license: value,
                          customDraft: {
                              name: current.name,
                              uri: current.uri,
                              sourceResourceRightId: current.sourceResourceRightId,
                              rawRight: current.rawRight,
                          },
                      };
            next[index] = updated;

            validatePrimaryLicenseEntries(next);

            return next;
        });
    };

    const handleCustomLicenseChange = (index: number, field: 'name' | 'uri', value: string) => {
        setLicenseEntries((prev) => {
            const current = prev[index];
            if (!current || current.mode !== 'custom') return prev;

            const next = [...prev];
            const updated: LicenseEntry = { ...current, [field]: value };
            next[index] = updated;

            validatePrimaryLicenseEntries(next);

            return next;
        });
    };

    const addLicense = () => {
        setLicenseEntries((prev) => {
            const next: LicenseEntry[] = [...prev, { id: crypto.randomUUID(), mode: 'catalog', license: '' }];
            validatePrimaryLicenseEntries(next);
            return next;
        });
    };

    const removeLicense = (index: number) => {
        setLicenseEntries((prev) => {
            const next = prev.filter((_, i) => i !== index);
            validatePrimaryLicenseEntries(next);
            return next;
        });
    };

    const handleDateChange = (index: number, field: keyof Omit<DateEntry, 'id'>, value: string, committed = false) => {
        setDates((prev) => {
            const current = prev[index];
            if (!current || persistedSubmittedDateIds.has(current.id)) return prev;
            if (field === 'dateType' && value === 'submitted' && prev.some((date, i) => i !== index && date.dateType === 'submitted')) {
                return prev;
            }

            const next = [...prev];
            let updated: DateEntry = { ...current };

            if (field === 'dateMode') {
                const dateMode: DateMode = value === 'range' && isDateRangeCapable(current.dateType) ? 'range' : 'single';
                updated = { ...updated, dateMode };

                if (dateMode === 'single') {
                    updated.endDate = null;
                    updated.endTime = null;
                    updated.endTimezone = null;
                }
            } else if (field === 'dateType') {
                updated = { ...updated, dateType: normalizeDateTypeSlug(value) };

                if (!isDateRangeCapable(value)) {
                    updated.dateMode = 'single';
                    updated.endDate = null;
                    updated.endTime = null;
                    updated.endTimezone = null;
                }
            } else if (field === 'startTimezone' || field === 'endTimezone') {
                updated = { ...updated, [field]: value === 'none' ? null : value };
            } else {
                updated = { ...updated, [field]: value };
                if (committed && (field === 'startDate' || field === 'endDate') && parseEditorDate(value, editorDateLocale)?.precision !== 'day') {
                    if (field === 'startDate') {
                        updated.startTime = null;
                        updated.startTimezone = null;
                    } else {
                        updated.endTime = null;
                        updated.endTimezone = null;
                    }
                }
            }

            next[index] = updated;
            return next;
        });
    };

    const addDate = () => {
        const availableType = selectableDateTypeOptions[0]?.value;
        if (!availableType) return;
        setDates((prev) => [
            ...prev,
            {
                id: crypto.randomUUID(),
                startDate: '',
                endDate: '',
                dateType: availableType,
                dateMode: 'single',
                startTime: null,
                endTime: null,
                startTimezone: null,
                endTimezone: null,
                dateInformation: null,
            },
        ]);
    };

    const removeDate = (index: number) => {
        setDates((prev) => prev.filter((date, i) => i !== index || persistedSubmittedDateIds.has(date.id)));
    };

    useEffect(() => {
        if (errorMessage && errorRef.current) {
            errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
            errorRef.current.focus();
        }
    }, [errorMessage]);

    const [resolvedResourceId, setResolvedResourceId] = useState<number | null>(() => {
        if (!initialResourceId) {
            return null;
        }

        const trimmed = initialResourceId.trim();

        if (!trimmed) {
            return null;
        }

        const parsed = Number(trimmed);

        return Number.isFinite(parsed) ? parsed : null;
    });
    const [doiPublication, setDoiPublication] = useState(initialDoiPublication);
    const [currentPublicStatus, setCurrentPublicStatus] = useState<ResourcePublicStatus>(initialPublicStatus);
    const [currentCanEditDoi, setCurrentCanEditDoi] = useState(canEditDoi ?? isAdmin);
    const [landingPageForPreview, setLandingPageForPreview] = useState<EditorLandingPageSummary | null>(initialLandingPage);
    const isPublishedResource = landingPageForPreview?.is_published ?? (currentPublicStatus === 'published' || currentPublicStatus === 'dead');
    const isDoiReadonly = Boolean(
        resolvedResourceId !== null && (currentPublicStatus === 'dead' || !currentCanEditDoi || (isPublishedResource && !isAdmin)),
    );

    const [isPreparingLandingPagePreview, setIsPreparingLandingPagePreview] = useState(false);
    const [pendingLandingPageSetupResource, setPendingLandingPageSetupResource] = useState<LandingPagePreviewSetupResource | null>(null);
    const [isLandingPageSetupOpen, setIsLandingPageSetupOpen] = useState(false);
    const [landingPageSetupPurpose, setLandingPageSetupPurpose] = useState<LandingPageSetupPurpose | null>(null);
    const [hasLandingPageDraft, setHasLandingPageDraft] = useState(() =>
        resolvedResourceId === null ? false : hasStoredLandingPageDraft(resolvedResourceId),
    );

    useEffect(() => {
        if (resolvedResourceId !== null && hasStoredLandingPageDraft(resolvedResourceId)) setHasLandingPageDraft(true);
    }, [resolvedResourceId]);

    const editorSnapshot = useMemo(
        () =>
            snapshotEditorContent({
                form,
                titles,
                licenseEntries,
                authors,
                contributors,
                descriptions,
                dates,
                gcmdKeywords,
                freeKeywords,
                spatialTemporalCoverages,
                relatedWorks,
                relatedItems,
                fundingReferences,
                mslLaboratories,
                instruments,
                selectedDatacenterId,
                contentMetadata: contentMetadata.snapshot,
            }),
        [
            form,
            titles,
            licenseEntries,
            authors,
            contributors,
            descriptions,
            dates,
            gcmdKeywords,
            freeKeywords,
            spatialTemporalCoverages,
            relatedWorks,
            relatedItems,
            fundingReferences,
            mslLaboratories,
            instruments,
            selectedDatacenterId,
            contentMetadata.snapshot,
        ],
    );
    const [savedEditorSnapshot, setSavedEditorSnapshot] = useState(editorSnapshot);
    const savedEditorSnapshotRef = useRef(editorSnapshot);
    const currentEditorSnapshotRef = useRef(editorSnapshot);
    currentEditorSnapshotRef.current = editorSnapshot;
    const [hasUnpersistedInitialData, setHasUnpersistedInitialData] = useState(hasUnpersistedPrefill);
    const markEditorSaved = useCallback(
        (snapshot: string) => {
            const saved = lastSavedContentMetadata.current;
            if (saved) {
                const parsed = JSON.parse(snapshot);
                parsed.contentMetadata = contentMetadataSnapshot(saved.formats, saved.sizes);
                snapshot = snapshotEditorContent(parsed);
            }
            savedEditorSnapshotRef.current = snapshot;
            setSavedEditorSnapshot(snapshot);
            setHasUnpersistedInitialData(false);
        },
        [lastSavedContentMetadata],
    );
    const saveUrl = useMemo(() => store.url(), []);
    const draftSaveUrl = useMemo(() => storeDraft.url(), []);
    const resourcesUrl = useMemo(() => resources.url(), []);
    const mainTitleForLandingPage = useMemo(() => {
        return titles.find((title) => title.titleType === MAIN_TITLE_SLUG)?.title.trim() || titles[0]?.title.trim() || undefined;
    }, [titles]);
    const selectedResourceTypeName = useMemo(() => {
        return resourceTypes.find((type) => String(type.id) === form.resourceType)?.name;
    }, [form.resourceType, resourceTypes]);
    const buildLandingPageSetupResource = useCallback(
        (resourceId: number): LandingPagePreviewSetupResource => ({
            id: resourceId,
            doi: form.doi?.trim() || null,
            title: mainTitleForLandingPage,
            resourcetypegeneral: selectedResourceTypeName,
        }),
        [form.doi, mainTitleForLandingPage, selectedResourceTypeName],
    );
    const openLandingPagePreview = useCallback((landingPage: LandingPagePreviewTarget, preopenedWindow?: Window | null) => {
        const previewTarget = getLandingPagePreviewTarget(landingPage);

        if (!previewTarget) {
            preopenedWindow?.close();
            toast.error(getLandingPagePreviewMissingUrlMessage(landingPage));
            return;
        }

        if (preopenedWindow) {
            preopenedWindow.location.href = previewTarget;
            return;
        }

        const openedWindow = window.open(previewTarget, '_blank', 'noopener,noreferrer');

        if (!openedWindow) {
            toast.error(LANDING_PAGE_POPUP_BLOCKED_MESSAGE);
        }
    }, []);
    const draftAutosaveMessage = useMemo(() => {
        if (hasRorDrafts) return 'Autosave paused: finish the institution or funder input.';
        if (draftAutosaveStatus === 'idle') {
            return null;
        }

        if (draftAutosaveStatus === 'saving') {
            return 'Autosaving draft...';
        }

        if (draftAutosaveStatus === 'error') {
            return 'Autosave failed';
        }

        const savedAt = lastDraftAutosaveAt?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        return savedAt ? 'Draft autosaved at ' + savedAt : 'Draft autosaved';
    }, [draftAutosaveStatus, lastDraftAutosaveAt, hasRorDrafts]);

    // Shared payload builder for both Save & Validate and Save Draft (Issue #548)
    const buildPayload = useCallback(() => {
        const serializedAuthors: SerializedAuthor[] = authors.map((author, index) => {
            const affiliations = serializeAffiliations(author);
            const separateEntry = author.keepSeparateInEditor ? { keepSeparateInEditor: true } : {};

            if (author.type === 'person') {
                const orcid = author.orcid.trim();
                const firstName = author.firstName.trim();
                const lastName = author.lastName.trim();
                const nameSnapshot = author.nameSnapshot?.trim();
                const email = author.email.trim();
                const website = author.website.trim();

                return {
                    type: 'person',
                    ...separateEntry,
                    ...(author.resourceCreatorId !== undefined ? { resourceCreatorId: author.resourceCreatorId } : {}),
                    orcid: orcid || null,
                    firstName: firstName || null,
                    lastName,
                    ...(nameSnapshot ? { nameSnapshot } : {}),
                    email: author.isContact && email ? email : null,
                    website: author.isContact && website ? website : null,
                    isContact: author.isContact,
                    affiliations,
                    position: index,
                } satisfies SerializedAuthor;
            }

            const institutionName = author.institutionName.trim();
            const rorId =
                author.identifier || author.keepSeparateInEditor ? null : author.affiliations.find((aff) => aff.rorId)?.rorId?.trim() || null;

            return {
                type: 'institution',
                ...separateEntry,
                institutionName,
                ...(author.identifier ? { identifier: author.identifier, identifierType: author.identifierType } : {}),
                rorId,
                affiliations,
                position: index,
            } satisfies SerializedAuthor;
        });

        const serializedContributors: SerializedContributor[] = contributors
            .filter((contributor) => {
                if (contributor.type === 'person') {
                    const hasName = contributor.lastName.trim() !== '';
                    const hasRoles = contributor.roles.length > 0;
                    return hasName || hasRoles;
                }
                const hasInstitution = contributor.institutionName.trim() !== '';
                const hasRoles = contributor.roles.length > 0;
                return hasInstitution || hasRoles;
            })
            .map((contributor, index) => {
                const affiliations = serializeAffiliations(contributor);
                const roles = contributor.roles.map((role) => role.value);

                if (contributor.type === 'person') {
                    const orcid = contributor.orcid.trim();
                    const firstName = contributor.firstName.trim();
                    const lastName = contributor.lastName.trim();

                    const hasContactPersonRole = contributor.roles.some(({ value }) => isContactPersonRole(value));

                    return {
                        type: 'person',
                        orcid: orcid || null,
                        firstName: firstName || null,
                        lastName,
                        email: hasContactPersonRole ? contributor.email.trim() || null : null,
                        website: hasContactPersonRole ? contributor.website.trim() || null : null,
                        roles,
                        affiliations,
                        position: index,
                    } satisfies SerializedContributor;
                }

                const institutionName = contributor.institutionName.trim();

                return {
                    type: 'institution',
                    institutionName,
                    ...(contributor.identifier ? { identifier: contributor.identifier, identifierType: contributor.identifierType } : {}),
                    roles,
                    affiliations,
                    position: index,
                } satisfies SerializedContributor;
            });

        const payload: {
            doi: string | null;
            year: number | null;
            resourceType: number | null;
            accessLevel?: Exclude<AccessLevel, ''>;
            version: string | null;
            language: string;
            titles: { title: string; titleType: string; language?: string | null }[];
            licenses: string[];
            customLicenses: { name: string; uri: string; sourceResourceRightId?: number | null }[];
            authors: SerializedAuthor[];
            contributors: SerializedContributor[];
            mslLaboratories: {
                identifier: string;
                name: string;
                affiliation_name: string;
                affiliation_ror: string | null;
            }[];
            descriptions: { descriptionType: string; description: string; language?: string | null }[];
            dates: { dateType: string; dateMode: DateMode; startDate: string | null; endDate: string | null }[];
            freeKeywords: string[];
            gcmdKeywords: {
                id: string;
                text: string;
                path: string;
                language: string;
                scheme: string;
                schemeURI: string;
                classificationCode?: string;
                vocabularyType: string;
            }[];
            spatialTemporalCoverages: SpatialTemporalCoverageEntry[];
            relatedIdentifiers: {
                id?: number;
                identifier: string;
                identifierType: string;
                relationType: string;
                relationTypeInformation?: string;
                citationLabel?: string;
                citationProof?: string;
                originalCitationLabelHash?: string;
                source?: 'relation_suggestion_assistant' | 'legacy_igsn_dif';
            }[];
            fundingReferences: {
                funderName: string;
                funderIdentifier: string;
                funderIdentifierType: string | null;
                awardNumber: string;
                awardUri: string;
                awardTitle: string;
            }[];
            instruments: {
                pid: string;
                pidType: string;
                name: string;
            }[];
            datacenter_id: number | null;
            resourceId?: number;
            relatedItems?: Array<Record<string, unknown>>;
            rawRights: DataCiteFormProps['initialRawRights'];
            formats: ContentMetadata['formats'];
            sizes: ContentMetadata['sizes'];
            contentMetadataFingerprint: string | null;
            contentMetadataChanged: boolean;
            contentMetadataClientIds: { formats: string[]; sizes: string[] };
        } = {
            ...contentMetadata.payload,
            doi: form.doi?.trim() || null,
            year: form.year ? Number(form.year) : null,
            resourceType: form.resourceType ? Number(form.resourceType) : null,
            ...(form.accessLevel !== '' ? { accessLevel: form.accessLevel } : {}),
            version: form.version?.trim() || null,
            language: form.language,
            titles: titles.map((entry) => ({
                title: entry.title,
                titleType: entry.titleType,
                language: entry.language ?? null,
            })),
            licenses: licenseEntries.filter(isCatalogLicensePayloadEntry).map((entry) => entry.license),
            customLicenses: licenseEntries.filter(isCustomLicensePayloadEntry).map((entry) => ({
                name: entry.name.trim(),
                uri: entry.uri.trim(),
                ...(entry.sourceResourceRightId != null ? { sourceResourceRightId: entry.sourceResourceRightId } : {}),
            })),
            rawRights: licenseEntries.filter(isRawRightsPayloadEntry).map(serializeRawRightsPayloadEntry),
            authors: serializedAuthors,
            contributors: serializedContributors,
            mslLaboratories: mslLaboratories.map((lab) => ({
                identifier: lab.identifier,
                name: lab.name,
                affiliation_name: lab.affiliation_name,
                affiliation_ror: lab.affiliation_ror || null,
            })),
            descriptions: submittedDescriptions.map((desc) => ({
                descriptionType: desc.type,
                description: desc.value.trim(),
                language: desc.language ?? null,
            })),
            dates: dates.filter(hasValidDateValue).map((date) => ({
                dateType: date.dateType,
                dateMode: date.dateMode,
                startDate:
                    buildDateTime(
                        requireEditorDateIso(date.startDate ?? '', editorDateLocale, allowsFutureEditorDate(date.dateType)),
                        date.startTime,
                        date.startTimezone,
                    ) || null,
                endDate:
                    date.dateMode === 'range'
                        ? buildDateTime(
                              requireEditorDateIso(date.endDate ?? '', editorDateLocale, allowsFutureEditorDate(date.dateType)),
                              date.endTime,
                              date.endTimezone,
                          ) || null
                        : null,
                ...(date.dateInformation ? { dateInformation: date.dateInformation } : {}),
            })),
            freeKeywords: freeKeywords.map((kw) => kw.value.trim()).filter((kw) => kw.length > 0),
            gcmdKeywords: gcmdKeywords.map((kw) => ({
                id: kw.id,
                text: kw.text,
                path: kw.path,
                language: kw.language,
                scheme: kw.scheme,
                schemeURI: kw.schemeURI,
                ...(kw.classificationCode != null && kw.classificationCode.trim() !== '' ? { classificationCode: kw.classificationCode.trim() } : {}),
                vocabularyType: getVocabularyTypeFromScheme(kw.scheme),
            })),
            spatialTemporalCoverages: spatialTemporalCoverages.map((coverage) => ({
                id: coverage.storageId ?? coverage.id,
                copyFromId: coverage.copyFromId,
                type: coverage.type,
                polygonPoints: coverage.polygonPoints?.map((p) => ({ lat: p.lat, lon: p.lon })),
                latMin: coverage.latMin,
                latMax: coverage.latMax,
                lonMin: coverage.lonMin,
                lonMax: coverage.lonMax,
                startDate: coverage.startDate,
                endDate: coverage.endDate,
                temporalMode: coverage.temporalMode,
                startTime: coverage.startTime,
                endTime: coverage.endTime,
                timezone: coverage.timezone,
                description: coverage.description,
            })),
            relatedIdentifiers: relatedWorks
                .filter((rw) => rw.identifier.trim() !== '')
                .map((rw) => {
                    const relationTypeInformation = rw.relation_type_information?.trim();
                    const citationLabel = rw.citation_label?.trim();

                    return {
                        ...(rw.id !== undefined ? { id: rw.id } : {}),
                        identifier: rw.identifier.trim(),
                        identifierType: rw.identifier_type,
                        relationType: rw.relation_type,
                        ...(relationTypeInformation ? { relationTypeInformation } : {}),
                        ...(citationLabel ? { citationLabel } : {}),
                        ...(rw.citation_proof ? { citationProof: rw.citation_proof } : {}),
                        ...(rw.citation_label_hash ? { originalCitationLabelHash: rw.citation_label_hash } : {}),
                        ...(rw.source ? { source: rw.source } : {}),
                    };
                }),
            // Pass-through for XML-imported inline citations; the backend
            // persists these on first save, after which the REST-based
            // CitationManagerModal owns the data.
            ...(resolvedResourceId === null && relatedItems.length > 0 ? { relatedItems } : {}),
            fundingReferences: fundingReferences.map((funding) => ({
                funderName: funding.funderName,
                funderIdentifier: funding.funderIdentifier,
                funderIdentifierType: funding.funderIdentifierType,
                awardNumber: funding.awardNumber,
                awardUri: funding.awardUri,
                awardTitle: funding.awardTitle,
            })),
            instruments: instruments.map((inst) => ({
                pid: inst.pid,
                pidType: inst.pidType,
                name: inst.name,
            })),
            datacenter_id: selectedDatacenterId,
        };

        if (resolvedResourceId !== null) {
            payload.resourceId = resolvedResourceId;
        }

        return payload;
    }, [
        contentMetadata.payload,
        authors,
        contributors,
        dates,
        editorDateLocale,
        submittedDescriptions,
        form.doi,
        form.accessLevel,
        form.language,
        form.resourceType,
        form.version,
        form.year,
        freeKeywords,
        fundingReferences,
        gcmdKeywords,
        relatedItems,
        instruments,
        licenseEntries,
        mslLaboratories,
        relatedWorks,
        resolvedResourceId,
        selectedDatacenterId,
        spatialTemporalCoverages,
        titles,
    ]);

    const [dataCiteAction, setDataCiteAction] = useState<EditorDataCiteAction>(() => (initialDoi?.trim() ? 'update' : 'register'));
    const [isDataCiteConfirmationOpen, setIsDataCiteConfirmationOpen] = useState(false);
    const [isSubmittingDataCite, setIsSubmittingDataCite] = useState(false);
    const [dataCiteSubmittingAction, setDataCiteSubmittingAction] = useState<EditorDataCiteSubmittingAction>(null);
    const [dataCiteError, setDataCiteError] = useState<string | null>(null);
    const [orcidBlockers, setOrcidBlockers] = useState<OrcidPreflightIssue[]>([]);
    const [orcidWarnings, setOrcidWarnings] = useState<OrcidPreflightIssue[]>([]);
    const [pendingDataCitePayload, setPendingDataCitePayload] = useState<ReturnType<typeof buildPayload> | null>(null);
    const [pendingDataCiteSnapshot, setPendingDataCiteSnapshot] = useState<string | null>(null);
    const [pendingDataCiteResourceId, setPendingDataCiteResourceId] = useState<number | null>(null);
    const [pendingDataCiteSubmission, setPendingDataCiteSubmission] = useState<EditorDataCiteSubmission>({
        prefix: '',
        force: false,
        submittingAction: 'submit',
    });
    const [registrationSuccess, setRegistrationSuccess] = useState<{ doi: string; counts: PublishedRecordCounts } | null>(null);
    const hasUnsavedChanges =
        pendingLabelUpdates.length > 0 ||
        editorSnapshot !== savedEditorSnapshot ||
        hasUnpersistedInitialData ||
        hasRorDrafts ||
        hasPendingTagInput ||
        hasLandingPageDraft ||
        isImportingMetadata ||
        isSaving ||
        isSavingDraft ||
        isDraftAutosaveInFlight ||
        isPreparingLandingPagePreview ||
        isSubmittingDataCite;
    const { allowNextInternalVisit } = useEditorLeaveGuard(hasUnsavedChanges);

    const recordEditorSave = useCallback(
        (payload: ReturnType<typeof buildPayload>, submittedSnapshot: string, data: EditorSaveResponse | null, resourceId = data?.resource?.id) => {
            const labels = data?.relatedWorkLabels;
            const changes = data?.geoLocationChanges;
            acknowledgeSavedLabels(labels);
            applySavedGeoLocations(changes);
            applySavedContentMetadata(data?.contentMetadata, payload);

            const saved = lastSavedContentMetadata.current;
            const metadata = saved
                ? {
                      formats: saved.formats.map(({ id, value }) => ({ id, value })),
                      sizes: saved.sizes.map(({ id, numeric_value, unit, type }) => ({ id, numeric_value, unit, type })),
                      contentMetadataFingerprint: saved.fingerprint,
                      contentMetadataChanged: false,
                  }
                : {};
            const savedPayload = {
                ...payload,
                ...metadata,
                ...(changes && {
                    spatialTemporalCoverages: applyGeoLocationChanges(payload.spatialTemporalCoverages, payload.spatialTemporalCoverages, changes),
                }),
                ...(resourceId ? { resourceId } : {}),
            };
            if (resourceId) delete savedPayload.relatedItems;

            try {
                lastDraftAutosaveSignatureRef.current = draftAutosaveSignature(savedPayload, labels);
            } catch (error) {
                console.error('Failed to serialize draft autosave signature', error);
                lastDraftAutosaveSignatureRef.current = null;
            }

            const geoSnapshot = snapshotWithSavedGeoLocations(submittedSnapshot, spatialTemporalCoverages, changes);
            markEditorSaved(snapshotWithSavedCitationLabels(geoSnapshot, labels));

            const savedSubmittedDate = dates.find((date) => date.dateType === 'submitted' && date.startDate?.trim());
            if (
                savedSubmittedDate &&
                payload.dates.some((date) => date.dateType === 'submitted') &&
                !persistedSubmittedDateIds.has(savedSubmittedDate.id)
            ) {
                setPersistedSubmittedDateIds((current) => new Set([...current, savedSubmittedDate.id]));
                setActiveDateInputId((current) => (current === `${savedSubmittedDate.id}-date` ? null : current));
                // Keep the saved value even if this row changed while the request was in flight.
                setDates((current) => {
                    const remaining = current.filter((date) => date.id === savedSubmittedDate.id || date.dateType !== 'submitted');
                    return remaining.some((date) => date.id === savedSubmittedDate.id)
                        ? remaining.map((date) => (date.id === savedSubmittedDate.id ? savedSubmittedDate : date))
                        : [...remaining, savedSubmittedDate];
                });
            }
        },
        [
            acknowledgeSavedLabels,
            applySavedContentMetadata,
            applySavedGeoLocations,
            dates,
            lastSavedContentMetadata,
            markEditorSaved,
            persistedSubmittedDateIds,
            spatialTemporalCoverages,
        ],
    );

    const replaceSavedDraftUrl = useCallback(
        (resourceId: number) => {
            if (!Number.isSafeInteger(resourceId)) return;
            const editorUrl = editor.url({ query: { resourceId } });
            router.replace({
                url: editorUrl,
                // History props predate the save. A restored editor must fetch its saved values.
                props: (props) => ({
                    ...props,
                    resourceId: String(resourceId),
                    refreshSavedDraftOnRestore: true,
                    ...(!new URLSearchParams(currentPageUrl.split('?')[1]).has('resourceId') && currentPageUrl !== editorUrl
                        ? { draftSaveTransition: { fromUrl: currentPageUrl, resourceId: String(resourceId) } }
                        : {}),
                }),
                preserveState: true,
                preserveScroll: true,
            });
        },
        [currentPageUrl],
    );

    useEffect(() => {
        if (resolvedResourceId === null || lastDraftAutosaveSignatureRef.current !== null || dateValidationIssues.length > 0) {
            return;
        }

        try {
            lastDraftAutosaveSignatureRef.current = draftAutosaveSignature(buildPayload());
        } catch (error) {
            console.error('Failed to initialize draft autosave signature', error);
            lastDraftAutosaveSignatureRef.current = null;
        }
    }, [buildPayload, dateValidationIssues.length, resolvedResourceId]);

    const saveDraftSilently = useCallback(async () => {
        if (Object.keys(rorDraftsRef.current).length > 0 || Object.keys(contentMetadataErrors).length > 0) return;
        if (
            !isDraftSaveable ||
            dateValidationIssues.length > 0 ||
            activeDateInputId !== null ||
            isSaving ||
            isSavingDraft ||
            isPreparingLandingPagePreview ||
            isDataCiteConfirmationOpen ||
            isLandingPageSetupOpen ||
            isSubmittingDataCite ||
            importInFlightRef.current ||
            registrationSuccess !== null ||
            manualDraftSaveInFlightRef.current ||
            dataReleaseInFlightRef.current ||
            draftAutosaveInFlightRef.current
        ) {
            return;
        }

        let payload: ReturnType<typeof buildPayload>;
        let signature: string;

        try {
            payload = buildPayload();
            signature = draftAutosaveSignature(payload);
        } catch (error) {
            console.error('Failed to prepare draft autosave payload', error);
            setDraftAutosaveStatus('error');
            return;
        }

        if (signature === lastDraftAutosaveSignatureRef.current) {
            return;
        }

        draftAutosaveInFlightRef.current = true;
        let completeAutosave: () => void = () => {};
        draftAutosaveCompletionRef.current = new Promise<void>((resolve) => {
            completeAutosave = resolve;
        });
        setIsDraftAutosaveInFlight(true);
        setDraftAutosaveStatus('saving');

        try {
            const response = await axios.post(
                draftSaveUrl,
                { ...payload, intent: 'autosave' },
                {
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                    },
                },
            );

            const data = response.data as EditorSaveResponse | null;
            const savedResourceId = data?.resource?.id;

            if (resolvedResourceId === null && !savedResourceId) {
                throw new Error('Autosave did not return a resource ID for the new draft.');
            }

            if (savedResourceId) {
                setResolvedResourceId(savedResourceId);
                if (resolvedResourceId === null) replaceSavedDraftUrl(savedResourceId);
            }
            if (data?.resource?.publicStatus) {
                setCurrentPublicStatus(data.resource.publicStatus);
            }
            if (typeof data?.resource?.canEditDoi === 'boolean') {
                setCurrentCanEditDoi(data.resource.canEditDoi);
            }

            recordEditorSave(payload, editorSnapshot, data);
            setLastDraftAutosaveAt(new Date());
            setDraftAutosaveStatus('saved');
        } catch (error) {
            console.error('Failed to autosave draft', error);
            setDraftAutosaveStatus('error');
        } finally {
            draftAutosaveInFlightRef.current = false;
            setIsDraftAutosaveInFlight(false);
            completeAutosave();
            draftAutosaveCompletionRef.current = null;
        }
    }, [
        activeDateInputId,
        contentMetadataErrors,
        buildPayload,
        dateValidationIssues.length,
        draftSaveUrl,
        editorSnapshot,
        isDraftSaveable,
        isDataCiteConfirmationOpen,
        isLandingPageSetupOpen,
        isPreparingLandingPagePreview,
        isSaving,
        isSavingDraft,
        isSubmittingDataCite,
        recordEditorSave,
        replaceSavedDraftUrl,
        registrationSuccess,
        resolvedResourceId,
        rorDraftsRef,
    ]);

    useEffect(() => {
        const autosaveTimerId = window.setInterval(() => {
            void saveDraftSilently();
        }, DRAFT_AUTOSAVE_INTERVAL_MS);

        return () => window.clearInterval(autosaveTimerId);
    }, [saveDraftSilently]);

    const revealValidationErrors = useCallback(
        (
            errors: Record<string, string[]>,
            headerMessage: string,
            descriptionIds = descriptionEntryIds,
            fieldSelectors: Record<string, string> = {},
        ) => {
            const mapped = mapBackendErrors(errors, {
                descriptionIds,
                dateEntries: dates.filter(hasValidDateValue).map((entry) => ({
                    id: entry.id,
                    isRange: isDateRangeCapable(entry.dateType) && entry.dateMode === 'range',
                })),
            });
            for (const error of mapped) {
                error.fieldSelector = fieldSelectors[error.backendKey] ?? error.fieldSelector;
            }
            setMappedValidationErrors(mapped);
            setValidationAlertHeader(headerMessage);

            if (Object.keys(errors).some(isDatacenterErrorKey)) {
                setDatacenterTouched(true);
            }

            // Inject errors into individual field states for inline display
            const fieldErrors = mapped.filter((e) => e.fieldId).map((e) => ({ fieldId: e.fieldId!, message: e.message }));
            if (fieldErrors.length > 0) {
                setFieldErrors(fieldErrors);
            }

            // Auto-open collapsible sections that have errors. Resource Information is always visible.
            const sectionsWithErrors = [...new Set(mapped.map((e) => e.sectionId))];
            const accordionSectionsWithErrors = sectionsWithErrors.filter(isCurationAccordionItemValue);
            updateOpenAccordionItems((prev) => [...new Set([...prev, ...accordionSectionsWithErrors])], { persist: false });

            // Scroll to first errored field/section after accordion opens
            if (sectionsWithErrors.length > 0) {
                const firstError = mapped[0];
                scheduleScrollToError(firstError.fieldSelector, firstError.sectionId);
            }

            setErrorMessage(headerMessage);
        },
        [dates, descriptionEntryIds, setFieldErrors, updateOpenAccordionItems],
    );

    const datacenterErrorMessage = useMemo(() => {
        if (!datacenterTouched) {
            return null;
        }

        const mappedDatacenterElementError = mappedValidationErrors.find((error) => isDatacenterElementErrorKey(error.backendKey));
        if (mappedDatacenterElementError) {
            return mappedDatacenterElementError.message;
        }

        if (selectedDatacenterId === null) {
            const mappedDatacenterCollectionError = mappedValidationErrors.find(
                (error) => error.backendKey === 'datacenter_id' || error.backendKey === 'datacenters',
            );
            if (mappedDatacenterCollectionError) {
                return mappedDatacenterCollectionError.message;
            }

            return 'A datacenter is required.';
        }

        return null;
    }, [datacenterTouched, mappedValidationErrors, selectedDatacenterId]);

    const clearDatacenterValidationErrors = useCallback(() => {
        const nextMappedValidationErrors = mappedValidationErrors.filter((error) => !isDatacenterErrorKey(error.backendKey));

        if (nextMappedValidationErrors.length === mappedValidationErrors.length) {
            return;
        }

        setMappedValidationErrors(nextMappedValidationErrors);

        if (nextMappedValidationErrors.length === 0) {
            setValidationAlertHeader(undefined);
            setErrorMessage(null);
        }
    }, [mappedValidationErrors]);

    /**
     * Shared handler for 422 backend validation errors.
     * Maps errors to sections, injects inline field errors, opens relevant accordion sections,
     * and scrolls/focuses the first errored field or section trigger.
     */
    const applyBackendValidationErrors = useCallback(
        (
            errors: Record<string, string[]>,
            serverMessage: string | undefined,
            defaultHeader: string,
            submitted: ReturnType<typeof buildPayload>['contentMetadataClientIds'],
        ) => {
            if (errors.relatedWorkLabelUpdates) setReviewUrlLabels(true);
            revealValidationErrors(mapContentMetadataServerErrors(errors, submitted), serverMessage ?? defaultHeader, submittedDescriptionIds);
        },
        [revealValidationErrors, submittedDescriptionIds, mapContentMetadataServerErrors],
    );

    const checkContentMetadataInputs = useCallback(() => {
        if (Object.keys(contentMetadataErrors).length === 0) return true;
        setHasAttemptedSubmit(true);
        revealValidationErrors(
            Object.fromEntries(Object.entries(contentMetadataErrors).map(([key, value]) => [key, [value]])),
            'Please review the Format & Size entries.',
        );
        return false;
    }, [contentMetadataErrors, revealValidationErrors]);

    const checkRorInputs = useCallback(() => {
        const drafts = Object.entries(rorDraftsRef.current);
        if (!drafts.length) return true;
        const errors: Record<string, string[]> = {};
        const fieldSelectors: Record<string, string> = {};
        for (const [id, draft] of drafts) {
            errors[draft.section] = ['Confirm the ROR suggestion, use a name without an ID, or discard the unfinished input.'];
            fieldSelectors[draft.section] ??= draft.section === 'fundingReferences' ? `[id="${id}"]` : `[data-testid="${id}-tagify"] .tagify__input`;
        }
        setHasAttemptedSubmit(true);
        revealValidationErrors(errors, 'Please finish the institution or funder input before saving.', undefined, fieldSelectors);
        return false;
    }, [revealValidationErrors, rorDraftsRef]);

    const prepareValidatedPayload = async (): Promise<ReturnType<typeof buildPayload> | null> => {
        if (importInFlightRef.current || dataReleaseInFlightRef.current) return null;
        if (!checkRorInputs()) return null;
        setHasAttemptedSubmit(true);
        setErrorMessage(null);
        setMappedValidationErrors([]);
        clearBackendErrors();

        if (Object.keys(contentMetadataErrors).length > 0) {
            revealValidationErrors(
                Object.fromEntries(Object.entries(contentMetadataErrors).map(([key, value]) => [key, [value]])),
                'Please review the Format & Size entries.',
            );
            return null;
        }
        if (Object.keys(clientSubmitValidationErrors).length > 0) {
            revealValidationErrors(clientSubmitValidationErrors, 'Please complete all required fields before saving.');
            return null;
        }

        if (!validateAllFundingReferences(fundingReferences)) {
            revealValidationErrors(
                {
                    fundingReferences: ['Please fix the validation errors in the Funding References section before submitting.'],
                },
                'Please review the highlighted funding reference issues before saving.',
            );
            return null;
        }

        const doiValue = form.doi?.trim();
        if (doiValue) {
            const conflict = await checkDoiBeforeSave(doiValue);
            if (conflict) {
                return null;
            }
        }

        if (importInFlightRef.current) return null;
        return buildPayload();
    };

    const persistValidatedResource = async (
        payload: ReturnType<typeof buildPayload>,
        submittedSnapshot: string,
        updates: typeof pendingLabelUpdates = [],
    ): Promise<EditorSaveResponse | null> => {
        if (importInFlightRef.current || dataReleaseInFlightRef.current) return null;
        try {
            const response = await axios.post(
                saveUrl,
                updates.length ? { ...payload, intent: 'validate', relatedWorkLabelUpdates: updates } : payload,
                {
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                    },
                },
            );
            const data = response.data as EditorSaveResponse | null;

            if (data?.resource?.id) {
                setResolvedResourceId(data.resource.id);
                if (resolvedResourceId === null) replaceSavedDraftUrl(data.resource.id);
            }
            if (data?.resource?.publicStatus) {
                setCurrentPublicStatus(data.resource.publicStatus);
            }
            if (typeof data?.resource?.canEditDoi === 'boolean') {
                setCurrentCanEditDoi(data.resource.canEditDoi);
            }

            setHasAttemptedSubmit(false);
            recordEditorSave(payload, submittedSnapshot, data);
            acknowledgeLabelUpdates(updates);

            return data;
        } catch (error) {
            if (axios.isAxiosError(error)) {
                const response = error.response;

                if (response?.status === 419) {
                    console.error('CSRF token mismatch detected');
                    setErrorMessage('Your session has expired. Please refresh the page and try again.');
                    return null;
                }

                if (response) {
                    const defaultError = 'Unable to save resource. Please review the highlighted issues.';
                    const parsed = response.data as { message?: string; errors?: Record<string, string[]> } | null;

                    // Fallback: If the backend returns a DOI validation error (e.g. race condition
                    // where another user saved the same DOI between our pre-submit check and the save),
                    // re-run the DOI duplicate check to show the conflict modal if applicable.
                    if (response.status === 422 && parsed?.errors?.doi && form.doi) {
                        const conflict = await checkDoiBeforeSave(form.doi);
                        if (conflict) {
                            return null;
                        }
                    }

                    if (parsed?.errors) {
                        applyBackendValidationErrors(parsed.errors, parsed.message, defaultError, payload.contentMetadataClientIds);
                    } else {
                        setErrorMessage(parsed?.message || defaultError);
                    }

                    return null;
                }
            }

            console.error('Failed to save resource', error);
            setErrorMessage('A network error prevented saving the resource. Please try again.');
            return null;
        }
    };

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (importInFlightRef.current || dataReleaseInFlightRef.current) return;
        const submittedSnapshot = editorSnapshot;
        setIsSaving(true);

        try {
            const payload = await prepareValidatedPayload();
            if (!payload) return;

            const data = await persistValidatedResource(payload, submittedSnapshot, pendingLabelUpdates);
            if (!data) return;

            toast.success(data.message || 'Resource is valid and has been saved.');
        } finally {
            setIsSaving(false);
        }
    };

    const resetDataCiteWorkflow = () => {
        setIsDataCiteConfirmationOpen(false);
        setIsSubmittingDataCite(false);
        setDataCiteSubmittingAction(null);
        setDataCiteError(null);
        setOrcidBlockers([]);
        setOrcidWarnings([]);
        setPendingDataCitePayload(null);
        setPendingDataCiteSnapshot(null);
        setPendingDataCiteResourceId(null);
        setPendingDataCiteSubmission({ prefix: '', force: false, submittingAction: 'submit' });
    };

    const handleRequestDataCiteAction = async () => {
        if (importInFlightRef.current) return;
        const submittedSnapshot = editorSnapshot;
        setIsSaving(true);

        try {
            const payload = await prepareValidatedPayload();
            if (!payload) return;

            setDataCiteAction(
                form.doi?.trim() && landingPageForPreview?.is_published && !publicationNeedsAttention(doiPublication) ? 'update' : 'register',
            );
            setPendingDataCitePayload(payload);
            setPendingDataCiteSnapshot(submittedSnapshot);
            setPendingDataCiteResourceId(null);
            setDataCiteError(null);
            setOrcidBlockers([]);
            setOrcidWarnings([]);
            setIsDataCiteConfirmationOpen(true);
        } finally {
            setIsSaving(false);
        }
    };

    const executeDataCiteWrite = async (
        resourceId: number,
        prefix: string,
        force: boolean,
        submittingAction: Exclude<EditorDataCiteSubmittingAction, null>,
    ) => {
        if (importInFlightRef.current) return;
        setIsSubmittingDataCite(true);
        setDataCiteSubmittingAction(submittingAction);
        setDataCiteError(null);

        try {
            const response = await axios.post<DoiRegistrationResponse>(
                `/resources/${resourceId}/${dataCiteAction === 'update' ? 'update-datacite-metadata' : 'publish-doi'}`,
                {
                    prefix,
                    force,
                    ...(dataCiteAction === 'register' ? { confirm_publication: true } : {}),
                },
            );
            setDoiPublication(response.data.publication ?? null);
            if (!response.data.success || !response.data.doi) {
                setDataCiteError(response.data.message);
                setIsDataCiteConfirmationOpen(true);
                return;
            }
            const { doi, mode, publishedRecordCounts, updated } = response.data;
            const modeLabel = mode === 'test' ? 'Test' : 'Production';

            const savedSnapshotWithDoi = snapshotWithSavedDoi(savedEditorSnapshotRef.current, doi);
            const currentSnapshotWithDoi = snapshotWithSavedDoi(currentEditorSnapshotRef.current, doi);
            markEditorSaved(savedSnapshotWithDoi);
            const canLeaveWithoutWarning =
                currentSnapshotWithDoi === savedSnapshotWithDoi &&
                pendingLabelUpdates.length === 0 &&
                !hasRorDrafts &&
                !hasPendingTagInput &&
                !hasLandingPageDraft;

            setForm((current) => ({ ...current, doi }));
            setOrcidBlockers([]);
            setOrcidWarnings([]);

            if (updated) {
                toast.success('DataCite metadata updated successfully', {
                    description: `${modeLabel} DOI: ${doi}`,
                });
                resetDataCiteWorkflow();
                if (canLeaveWithoutWarning) allowNextInternalVisit(resourcesUrl);
                router.visit(resourcesUrl);
                return;
            }

            resetDataCiteWorkflow();
            if (publishedRecordCounts) {
                setRegistrationSuccess({ doi, counts: publishedRecordCounts });
            } else {
                toast.success('DOI registered successfully', { description: `${modeLabel} DOI: ${doi}` });
                if (canLeaveWithoutWarning) allowNextInternalVisit(resourcesUrl);
                router.visit(resourcesUrl);
            }
        } catch (error) {
            if (axios.isAxiosError(error) && error.response && isOrcidPreflightPayload(error.response.data)) {
                const payload = error.response.data;
                setOrcidBlockers(Array.isArray(payload.invalid) ? payload.invalid : []);
                setOrcidWarnings(Array.isArray(payload.warnings) ? payload.warnings : []);
                setDataCiteError(null);
                setIsDataCiteConfirmationOpen(true);
                return;
            }

            console.error('Editor DataCite action failed', error);
            const responseData = axios.isAxiosError(error) ? (error.response?.data as { message?: string } | undefined) : undefined;
            setDataCiteError(responseData?.message || 'The DataCite action failed. Please try again.');
            setIsDataCiteConfirmationOpen(true);
        } finally {
            setIsSubmittingDataCite(false);
            setDataCiteSubmittingAction(null);
        }
    };

    const handleConfirmDataCiteAction = async (submission: EditorDataCiteSubmission) => {
        if (importInFlightRef.current) return;
        setPendingDataCiteSubmission(submission);

        let resourceId = pendingDataCiteResourceId;
        if (resourceId === null) {
            if (!pendingDataCitePayload) {
                setDataCiteError('The validated editor data is no longer available. Please cancel and try again.');
                return;
            }

            setIsSubmittingDataCite(true);
            setDataCiteSubmittingAction(submission.submittingAction);
            const saved = await persistValidatedResource(pendingDataCitePayload, pendingDataCiteSnapshot ?? editorSnapshot);
            setIsSubmittingDataCite(false);
            setDataCiteSubmittingAction(null);

            resourceId = saved ? (saved.resource?.id ?? resolvedResourceId) : null;
            if (!resourceId) {
                setIsDataCiteConfirmationOpen(false);
                return;
            }

            setPendingDataCiteResourceId(resourceId);
        }

        if (!landingPageForPreview) {
            setIsDataCiteConfirmationOpen(false);
            setLandingPageSetupPurpose('datacite-registration');
            setPendingLandingPageSetupResource(buildLandingPageSetupResource(resourceId));
            setIsLandingPageSetupOpen(true);
            return;
        }

        await executeDataCiteWrite(resourceId, submission.prefix, submission.force, submission.submittingAction);
    };

    // Save draft with relaxed validation - only requires Main Title (Issue #548)
    const handleSaveDraft = async () => {
        if (!checkRorInputs() || !checkContentMetadataInputs()) return;
        const submittedSnapshot = editorSnapshot;
        if (
            !isDraftSaveable ||
            importInFlightRef.current ||
            isDraftAutosaveInFlight ||
            draftAutosaveInFlightRef.current ||
            dataReleaseInFlightRef.current ||
            manualDraftSaveInFlightRef.current
        )
            return;

        setIsSavingDraft(true);
        setErrorMessage(null);
        setMappedValidationErrors([]);
        clearBackendErrors();

        if (dateValidationIssues.length > 0) {
            setHasAttemptedSubmit(true);
            revealValidationErrors({ dates: dateValidationIssues }, 'Please resolve the date validation issues before saving your draft.');
            setIsSavingDraft(false);
            return;
        }

        const payload = buildPayload();
        manualDraftSaveInFlightRef.current = true;

        try {
            const response = await axios.post(
                draftSaveUrl,
                { ...payload, intent: 'save-draft', ...(pendingLabelUpdates.length ? { relatedWorkLabelUpdates: pendingLabelUpdates } : {}) },
                {
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                    },
                },
            );

            const data = response.data as EditorSaveResponse | null;
            const successMsg = data?.message || 'Draft saved successfully.';

            // Persist the resource ID so subsequent saves update rather than duplicate (PR #639 review)
            const savedResourceId = data?.resource?.id;
            if (savedResourceId) {
                setResolvedResourceId(savedResourceId);
            }
            if (data?.resource?.publicStatus) {
                setCurrentPublicStatus(data.resource.publicStatus);
            }
            if (typeof data?.resource?.canEditDoi === 'boolean') {
                setCurrentCanEditDoi(data.resource.canEditDoi);
            }
            recordEditorSave(payload, submittedSnapshot, data, savedResourceId);
            acknowledgeLabelUpdates(pendingLabelUpdates);

            setHasAttemptedSubmit(false);
            toast.success(successMsg);

            // Keep the current form mounted while making a newly saved draft reloadable.
            const resourceIdForUrl = savedResourceId ?? resolvedResourceId;
            if (resourceIdForUrl) replaceSavedDraftUrl(resourceIdForUrl);
        } catch (error) {
            if (axios.isAxiosError(error)) {
                const response = error.response;

                if (response?.status === 419) {
                    setErrorMessage('Your session has expired. Please refresh the page and try again.');
                    return;
                }

                if (response) {
                    const defaultError = 'Unable to save draft. Please review the highlighted issues.';
                    const parsed = response.data as { message?: string; errors?: Record<string, string[]> } | null;

                    if (parsed?.errors) {
                        applyBackendValidationErrors(parsed.errors, parsed.message, defaultError, payload.contentMetadataClientIds);
                    } else {
                        setErrorMessage(parsed?.message || defaultError);
                    }

                    return;
                }
            }

            console.error('Failed to save draft', error);
            setErrorMessage('A network error prevented saving the draft. Please try again.');
        } finally {
            manualDraftSaveInFlightRef.current = false;
            setIsSavingDraft(false);
        }
    };

    const saveDraftForLandingPagePreview = useCallback(async (): Promise<{ resourceId: number } | null> => {
        if (!checkRorInputs() || !checkContentMetadataInputs()) return null;
        if (!isDraftSaveable || importInFlightRef.current || dataReleaseInFlightRef.current) return null;
        const submittedSnapshot = editorSnapshot;

        setIsPreparingLandingPagePreview(true);
        setErrorMessage(null);
        setMappedValidationErrors([]);
        clearBackendErrors();

        if (dateValidationIssues.length > 0) {
            setHasAttemptedSubmit(true);
            revealValidationErrors(
                { dates: dateValidationIssues },
                'Please resolve the date validation issues before opening the landing page preview.',
            );
            setIsPreparingLandingPagePreview(false);
            return null;
        }

        const payload = buildPayload();

        try {
            const response = await axios.post(
                draftSaveUrl,
                { ...payload, intent: 'landing-page-preview' },
                {
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                    },
                },
            );

            const data = response.data as EditorSaveResponse | null;
            const savedResourceId = data?.resource?.id ?? resolvedResourceId;

            if (!savedResourceId) {
                setErrorMessage('Unable to open landing page preview because the draft resource ID is missing.');
                return null;
            }

            setResolvedResourceId(savedResourceId);
            if (resolvedResourceId === null) replaceSavedDraftUrl(savedResourceId);
            if (data?.resource?.publicStatus) {
                setCurrentPublicStatus(data.resource.publicStatus);
            }
            if (typeof data?.resource?.canEditDoi === 'boolean') {
                setCurrentCanEditDoi(data.resource.canEditDoi);
            }
            recordEditorSave(payload, submittedSnapshot, data, savedResourceId);
            setHasAttemptedSubmit(false);

            return { resourceId: savedResourceId };
        } catch (error) {
            if (axios.isAxiosError(error)) {
                const response = error.response;

                if (response?.status === 419) {
                    setErrorMessage('Your session has expired. Please refresh the page and try again.');
                    return null;
                }

                if (response) {
                    const defaultError = 'Unable to save draft before opening the landing page preview.';
                    const parsed = response.data as { message?: string; errors?: Record<string, string[]> } | null;

                    if (parsed?.errors) {
                        applyBackendValidationErrors(parsed.errors, parsed.message, defaultError, payload.contentMetadataClientIds);
                    } else {
                        setErrorMessage(parsed?.message || defaultError);
                    }

                    return null;
                }
            }

            console.error('Failed to save draft before opening landing page preview', error);
            setErrorMessage('A network error prevented saving the draft before opening the landing page preview. Please try again.');
            return null;
        } finally {
            setIsPreparingLandingPagePreview(false);
        }
    }, [
        applyBackendValidationErrors,
        buildPayload,
        clearBackendErrors,
        dateValidationIssues,
        draftSaveUrl,
        editorSnapshot,
        checkRorInputs,
        checkContentMetadataInputs,
        isDraftSaveable,
        replaceSavedDraftUrl,
        resolvedResourceId,
        revealValidationErrors,
        recordEditorSave,
    ]);

    const handleShowLandingPagePreview = useCallback(async () => {
        let preopenedPreviewWindow: Window | null = null;

        if (landingPageForPreview) {
            preopenedPreviewWindow = openLandingPagePreviewPlaceholder();

            if (!preopenedPreviewWindow) {
                toast.error(LANDING_PAGE_POPUP_BLOCKED_MESSAGE);
                return;
            }
        }

        const result = await saveDraftForLandingPagePreview();

        if (!result) {
            preopenedPreviewWindow?.close();
            return;
        }

        if (landingPageForPreview) {
            openLandingPagePreview(landingPageForPreview, preopenedPreviewWindow);
            return;
        }

        setLandingPageSetupPurpose('preview');
        setPendingLandingPageSetupResource(buildLandingPageSetupResource(result.resourceId));
        setIsLandingPageSetupOpen(true);
    }, [buildLandingPageSetupResource, landingPageForPreview, openLandingPagePreview, saveDraftForLandingPagePreview]);

    const handleLandingPageAction = useCallback(() => {
        if (isPublishedResource) {
            if (!landingPageForPreview) {
                toast.error('Unable to open landing page. No published landing page is configured.');
                return;
            }

            openLandingPagePreview(landingPageForPreview);
            return;
        }

        void handleShowLandingPagePreview();
    }, [isPublishedResource, handleShowLandingPagePreview, landingPageForPreview, openLandingPagePreview]);

    const handleCloseLandingPageSetup = () => {
        if (landingPageSetupPurpose === 'datacite-registration') {
            toast.info('DataCite registration cancelled. Your validated resource has been saved.');
            resetDataCiteWorkflow();
        }

        setIsLandingPageSetupOpen(false);
        setPendingLandingPageSetupResource(null);
        setLandingPageSetupPurpose(null);
    };

    const handleLandingPageSetupSuccess = async (landingPage?: LandingPageConfig | null, preopenedPreviewWindow?: Window | null) => {
        const summary = landingPage ? toEditorLandingPageSummary(landingPage) : null;
        setLandingPageForPreview(summary);
        setHasLandingPageDraft(resolvedResourceId !== null && hasStoredLandingPageDraft(resolvedResourceId));
        if (summary?.is_published && form.doi?.trim()) {
            setCurrentPublicStatus(summary.is_tombstone ? 'dead' : 'published');
        }
        setIsLandingPageSetupOpen(false);
        setPendingLandingPageSetupResource(null);

        if (landingPageSetupPurpose === 'datacite-registration') {
            setLandingPageSetupPurpose(null);

            if (!summary || !pendingDataCiteResourceId) {
                setDataCiteError('The landing page setup did not return a usable configuration. Please try the DataCite action again.');
                setIsDataCiteConfirmationOpen(true);
                return;
            }

            setIsDataCiteConfirmationOpen(true);
            await executeDataCiteWrite(
                pendingDataCiteResourceId,
                pendingDataCiteSubmission.prefix,
                pendingDataCiteSubmission.force,
                pendingDataCiteSubmission.submittingAction,
            );
            return;
        }

        setLandingPageSetupPurpose(null);
        if (summary) {
            openLandingPagePreview(summary, preopenedPreviewWindow);
        } else {
            preopenedPreviewWindow?.close();
        }
    };

    // ===================================================================
    // Status Badge Rendering Helper
    // ===================================================================
    const renderStatusBadge = (status: 'valid' | 'invalid' | 'optional-empty') => {
        if (status === 'valid') {
            return <CheckCircle className="h-4 w-4 text-green-600" aria-label="Section complete" />;
        }
        if (status === 'invalid') {
            return <AlertCircle className="h-4 w-4 text-yellow-600" aria-label="Section incomplete or has errors" />;
        }
        return <Circle className="h-4 w-4 text-gray-400" aria-label="Optional section" />;
    };

    const renderAccordionActions = () => (
        <>
            {!allVisibleAccordionItemsClosed && (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Collapse all field groups"
                            data-testid="collapse-all-field-groups"
                            onClick={collapseAllAccordionItems}
                        >
                            <ChevronsUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                    </TooltipTrigger>
                    <TooltipContent>Collapse all field groups</TooltipContent>
                </Tooltip>
            )}
            {!allVisibleAccordionItemsOpen && (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Expand all field groups"
                            data-testid="expand-all-field-groups"
                            onClick={expandAllAccordionItems}
                        >
                            <ChevronsDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                    </TooltipTrigger>
                    <TooltipContent>Expand all field groups</TooltipContent>
                </Tooltip>
            )}
        </>
    );

    const renderSectionActions = (label: string, tooltip?: string) => (
        <>
            <SectionHelpAction label={label} tooltip={tooltip} />
            {renderAccordionActions()}
        </>
    );

    const editorActionButtonClassName = 'h-8 px-3 text-xs sm:h-9 sm:px-4 sm:text-sm';
    const isEditorActionInFlight =
        isSaving ||
        isSavingDraft ||
        isDraftAutosaveInFlight ||
        isPreparingLandingPagePreview ||
        isSubmittingDataCite ||
        isImportingMetadata ||
        isReleasingData;
    const hasExistingDoi = Boolean(form.doi?.trim());
    const shouldUpdateDataCite = hasExistingDoi && landingPageForPreview?.is_published && !publicationNeedsAttention(doiPublication);
    const canRegisterDoi = auth?.user?.can_register_doi ?? false;
    const showSaveDraftDisabledTooltip = !isDraftSaveable && !isEditorActionInFlight;
    const showLandingPagePreviewDisabledTooltip = !isPublishedResource && !isDraftSaveable && !isEditorActionInFlight;
    const showSaveValidateDisabledTooltip = hasLegacyKeywords && !isEditorActionInFlight;

    const renderEditorActions = () => (
        <>
            <CurationPanel resourceId={resolvedResourceId} refreshKey={isEditorActionInFlight} />
            {!isPublishedResource && (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <span tabIndex={showSaveDraftDisabledTooltip ? 0 : undefined}>
                            <Button
                                type="button"
                                variant="outline"
                                className={editorActionButtonClassName}
                                data-testid="save-draft-button"
                                disabled={!isDraftSaveable || isEditorActionInFlight}
                                aria-busy={isSavingDraft}
                                onClick={handleSaveDraft}
                            >
                                <Save className="mr-2 h-4 w-4" />
                                {isSavingDraft ? 'Saving...' : 'Save Draft'}
                            </Button>
                        </span>
                    </TooltipTrigger>
                    {showSaveDraftDisabledTooltip && (
                        <TooltipContent side="top" align="end" className="max-w-sm">
                            <p className="text-sm">Enter a Main Title to save as draft.</p>
                        </TooltipContent>
                    )}
                </Tooltip>
            )}
            {(!isPublishedResource || pendingLabelUpdates.length > 0) && (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <span tabIndex={showSaveValidateDisabledTooltip ? 0 : undefined}>
                            <Button
                                type="submit"
                                variant="secondary"
                                className={editorActionButtonClassName}
                                data-testid="save-resource-button"
                                disabled={isEditorActionInFlight || hasLegacyKeywords}
                                aria-busy={isSaving}
                                aria-disabled={isEditorActionInFlight || hasLegacyKeywords}
                            >
                                {isSaving ? 'Validating...' : 'Validate'}
                            </Button>
                        </span>
                    </TooltipTrigger>
                    {showSaveValidateDisabledTooltip && (
                        <TooltipContent side="top" align="end" className="max-w-sm">
                            <div className="space-y-2">
                                <p className="text-sm font-semibold">Cannot validate: Legacy keywords detected</p>
                                <p className="text-xs">Please replace all legacy MSL keywords with keywords from the current vocabulary.</p>
                            </div>
                        </TooltipContent>
                    )}
                </Tooltip>
            )}
            {canRegisterDoi && (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <span tabIndex={showSaveValidateDisabledTooltip ? 0 : undefined}>
                            <Button
                                type="button"
                                className={editorActionButtonClassName}
                                data-testid="datacite-action-button"
                                disabled={isEditorActionInFlight || hasLegacyKeywords}
                                onClick={() => void handleRequestDataCiteAction()}
                            >
                                <CloudUpload className="mr-2 h-4 w-4" />
                                {shouldUpdateDataCite ? 'Update DataCite metadata' : 'Publish DOI and landing page'}
                            </Button>
                        </span>
                    </TooltipTrigger>
                    {showSaveValidateDisabledTooltip && (
                        <TooltipContent side="top" align="end" className="max-w-sm">
                            <p className="text-xs">Replace all legacy MSL keywords before sending metadata to DataCite.</p>
                        </TooltipContent>
                    )}
                </Tooltip>
            )}
            <Tooltip>
                <TooltipTrigger asChild>
                    <span tabIndex={showLandingPagePreviewDisabledTooltip ? 0 : undefined}>
                        <Button
                            type="button"
                            variant="outline"
                            className={editorActionButtonClassName}
                            data-testid="show-lp-preview-button"
                            disabled={isEditorActionInFlight || (!isPublishedResource && !isDraftSaveable)}
                            aria-busy={isPreparingLandingPagePreview}
                            onClick={handleLandingPageAction}
                        >
                            <Eye className="mr-2 h-4 w-4" />
                            {isPreparingLandingPagePreview ? 'Preparing...' : isPublishedResource ? 'Show LP' : 'Preview LP'}
                        </Button>
                    </span>
                </TooltipTrigger>
                {showLandingPagePreviewDisabledTooltip && (
                    <TooltipContent side="top" align="end" className="max-w-sm">
                        <p className="text-sm">Enter a Main Title to preview the landing page.</p>
                    </TooltipContent>
                )}
            </Tooltip>
        </>
    );

    // Build global error messages array for ValidationAlert when no mapped navigation errors are present.
    const globalErrorMessages = useMemo(() => {
        if (errorMessage && mappedValidationErrors.length === 0) {
            return [errorMessage];
        }

        return [];
    }, [errorMessage, mappedValidationErrors]);

    // Handle click on an error in the ClickableValidationAlert (Issue #605)
    const handleErrorClick = useCallback(
        (error: MappedError) => {
            // 1. Open collapsible sections. Resource Information is a permanently visible section.
            const accordionSectionId = error.sectionId;
            if (isCurationAccordionItemValue(accordionSectionId)) {
                updateOpenAccordionItems((prev) => (prev.includes(accordionSectionId) ? prev : [...prev, accordionSectionId]), {
                    persist: false,
                });
            }

            // 2. Scroll to field or section after DOM update (wait for accordion animation)
            scheduleScrollToError(error.fieldSelector, error.sectionId);
        },
        [updateOpenAccordionItems],
    );

    const editorForm = (
        <form
            ref={editorFormRef}
            onSubmit={handleSubmit}
            onInput={updatePendingTagInput}
            onBlur={updatePendingTagInput}
            noValidate
            className="space-y-6 pb-36 sm:pb-28 lg:pb-24"
        >
            {mappedValidationErrors.length > 0 ? (
                <ClickableValidationAlert
                    ref={errorRef}
                    errors={mappedValidationErrors}
                    onErrorClick={handleErrorClick}
                    headerMessage={validationAlertHeader}
                    focusable
                    className="p-4"
                    data-testid="global-validation-alert"
                />
            ) : (
                <ValidationAlert
                    ref={errorRef}
                    severity="error"
                    messages={globalErrorMessages}
                    assertive
                    focusable
                    className="p-4"
                    data-testid="global-validation-alert"
                />
            )}
            {resolvedResourceId === null && (
                <EditorMetadataUpload
                    onImported={handleImportedMetadata}
                    disabled={isDraftAutosaveInFlight || isEditorActionInFlight}
                    canStartImport={() => !draftAutosaveInFlightRef.current && !importInFlightRef.current && !isEditorActionInFlight}
                    onImportingChange={(importing) => {
                        importInFlightRef.current = importing;
                        setIsImportingMetadata(importing);
                    }}
                />
            )}
            <section
                data-testid="resource-info-section"
                data-accordion-value="resource-info"
                aria-labelledby="resource-info-heading"
                tabIndex={-1}
                className="w-full border-b outline-none"
            >
                <div className="flex items-start gap-1">
                    <div data-slot="static-section-header" className="flex flex-1 items-start gap-4 rounded-md py-4 text-left text-sm font-medium">
                        <AccordionSectionHeader
                            id="resource-info-heading"
                            headingAs="h3"
                            label="Resource Information"
                            description="Basic metadata about your dataset including identifiers and type."
                            required
                            status={renderStatusBadge(resourceInfoStatus)}
                        />
                    </div>
                    <div data-slot="accordion-actions" className="flex shrink-0 items-center gap-1 py-4">
                        {renderSectionActions('Resource Information', 'Required fields: Year, Resource Type, Main Title, Datacenter')}
                    </div>
                </div>
                <div className="space-y-6 pb-4">
                    <div className="grid gap-4 md:grid-cols-12 2xl:grid-cols-14" data-testid="resource-information-fields-grid">
                        <InputField
                            id="doi"
                            label="DOI"
                            value={form.doi || ''}
                            onChange={(e) => handleChange('doi', e.target.value)}
                            onBlur={(e) => {
                                // Trigger format validation (shows errors immediately)
                                handleFieldBlur('doi', e.target.value, doiValidationRules);
                                // Trigger async DOI validation (duplicate check)
                                if (e.target.value.trim()) {
                                    validateDoi(e.target.value);
                                }
                            }}
                            validationMessages={getFieldState('doi').messages}
                            touched={getFieldState('doi').touched}
                            placeholder="10.xxxx/xxxxx"
                            labelTooltip={
                                isDoiReadonly
                                    ? currentPublicStatus === 'dead'
                                        ? 'Restore the tombstone before changing its DOI.'
                                        : currentPublicStatus === 'published'
                                          ? 'Published DOIs can only be changed by administrators.'
                                          : 'You do not have permission to change this saved DOI.'
                                    : initialResourceId && initialDoi
                                      ? currentPublicStatus === 'published'
                                          ? 'As an administrator, you can edit this published DOI. Changing it can break existing links.'
                                          : 'You can replace or remove this DOI until the resource is published.'
                                      : 'Enter DOI in format 10.xxxx/xxxxx or https://doi.org/10.xxxx/xxxxx'
                            }
                            className="md:col-span-4 2xl:col-span-3"
                            readOnly={isDoiReadonly}
                            disabled={isDoiValidating}
                        />
                        <InputField
                            id="year"
                            type="number"
                            label="Year"
                            value={form.year || ''}
                            onChange={(e) => handleChange('year', e.target.value)}
                            onValidationBlur={() => handleFieldBlur('year', form.year, yearValidationRules)}
                            validationMessages={getFieldState('year').messages}
                            touched={getFieldState('year').touched}
                            placeholder="2024"
                            className="md:col-span-2 2xl:col-span-1"
                            required
                        />
                        <SelectField
                            id="resourceType"
                            label="Resource Type"
                            value={form.resourceType || ''}
                            onValueChange={(val) => handleChange('resourceType', val)}
                            onValidationBlur={() => markFieldTouched('resourceType')}
                            validationMessages={getFieldState('resourceType').messages}
                            touched={getFieldState('resourceType').touched}
                            options={resourceTypes.map((type) => ({
                                value: String(type.id),
                                label: type.name,
                            }))}
                            className="min-w-0 md:col-span-3 2xl:col-span-2"
                            required
                            data-testid="resource-type-select"
                            contentPosition="popper"
                            contentClassName="max-h-[min(24rem,var(--radix-select-content-available-height))]"
                        />
                        <AccessLevelField
                            value={form.accessLevel}
                            onChange={(value) => handleChange('accessLevel', value)}
                            onBlur={() => markFieldTouched('accessLevel')}
                            validationMessages={getFieldState('accessLevel').messages}
                            touched={getFieldState('accessLevel').touched}
                        />
                        {initialResourceId &&
                            (embargoSyncPending ||
                                (form.accessLevel === 'embargoed' &&
                                    dates.some(
                                        (date) =>
                                            isAvailableDateType(date.dateType) &&
                                            (date.startDate ?? '') !== '' &&
                                            (date.startDate ?? '') <= (serverToday ?? todayLocalIso()),
                                    ))) && (
                                <ReleaseDataEmbargoButton
                                    resourceId={Number(initialResourceId)}
                                    disabled={
                                        isSaving || isSavingDraft || isPreparingLandingPagePreview || isSubmittingDataCite || isImportingMetadata
                                    }
                                    beforeRelease={async () => {
                                        // Pause synchronously before draining the old payload. Do
                                        // not cancel HTTP: cancellation cannot undo a server commit.
                                        dataReleaseInFlightRef.current = true;
                                        setIsReleasingData(true);
                                        await draftAutosaveCompletionRef.current;
                                    }}
                                    onSettled={() => {
                                        dataReleaseInFlightRef.current = false;
                                        setIsReleasingData(false);
                                    }}
                                    onReleased={(synchronized) => {
                                        setForm((current) => ({ ...current, accessLevel: 'open' }));
                                        setEmbargoSyncPending(!synchronized);
                                    }}
                                />
                            )}
                        <DatacenterField
                            id="datacenter"
                            label="Datacenter"
                            options={availableDatacenters}
                            selected={selectedDatacenterId}
                            onChange={(id) => {
                                setSelectedDatacenterId(id);
                                setDatacenterTouched(true);
                                clearDatacenterValidationErrors();
                            }}
                            className="min-w-0 md:col-span-6 2xl:col-span-3"
                            required
                            hasError={datacenterErrorMessage !== null}
                            errorMessage={datacenterErrorMessage ?? undefined}
                        />
                        <InputField
                            id="version"
                            label="Version"
                            value={form.version || ''}
                            onChange={(e) => handleChange('version', e.target.value)}
                            onValidationBlur={() => markFieldTouched('version')}
                            validationMessages={getFieldState('version').messages}
                            touched={getFieldState('version').touched}
                            placeholder="None"
                            labelTooltip="Optional version (e.g., 1.0, 2.1, 1.0.0)"
                            maxLength={50}
                            className="min-w-0 md:col-span-2 2xl:col-span-1"
                        />
                        <SelectField
                            id="language"
                            label="Language of Data"
                            value={form.language || ''}
                            onValueChange={(val) => handleChange('language', val)}
                            onValidationBlur={() => markFieldTouched('language')}
                            validationMessages={getFieldState('language').messages}
                            touched={getFieldState('language').touched}
                            options={languages.map((l) => ({
                                value: l.code,
                                label: l.name,
                            }))}
                            placeholder="Select language"
                            className="min-w-0 md:col-span-4 2xl:col-span-2"
                            clearable
                            clearLabel="Clear language selection"
                            data-testid="language-select"
                        />
                    </div>
                    <div className="mt-3 space-y-4">
                        {titles.map((entry, index) => (
                            <TitleField
                                key={entry.id}
                                id={entry.id}
                                title={entry.title}
                                titleType={entry.titleType}
                                options={titleTypes
                                    .filter((t) => t.slug !== 'main-title' || !mainTitleUsed || entry.titleType === 'main-title')
                                    .map((t) => ({ value: t.slug, label: t.name }))}
                                onTitleChange={(val) => handleTitleChange(index, 'title', val)}
                                onTypeChange={(val) => handleTitleChange(index, 'titleType', val)}
                                onAdd={addTitle}
                                onRemove={() => removeTitle(index)}
                                isFirst={index === 0}
                                canAdd={canAddTitle(titles)}
                                validationMessages={getFieldState(`title-${index}`).messages}
                                touched={getFieldState(`title-${index}`).touched}
                                onValidationBlur={() =>
                                    handleFieldBlur(`title-${index}`, entry.title, createTitleValidationRules(index, entry.titleType, titles))
                                }
                            />
                        ))}
                    </div>
                </div>
            </section>
            <Accordion type="multiple" value={visibleOpenAccordionItems} onValueChange={handleAccordionValueChange} className="w-full">
                <AccordionItem value="licenses-rights">
                    <AccordionTrigger
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions(
                            'Licenses and Rights',
                            'At least one license is required. Choose a license that matches your data sharing policy.',
                        )}
                    >
                        <AccordionSectionHeader
                            label="Licenses and Rights"
                            description="Specify usage rights and restrictions for your dataset."
                            required
                            counter={licenseEntries.length}
                            status={renderStatusBadge(licensesStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent>
                        <div className="space-y-4">
                            {resourceTypeLicenses.loading && (
                                <p role="status" className="text-sm text-muted-foreground">
                                    Loading license choices…
                                </p>
                            )}
                            {resourceTypeLicenses.error && (
                                <p role="alert" className="text-sm text-destructive">
                                    License choices could not be loaded. Select the resource type again to retry.
                                </p>
                            )}
                            {licenseEntries.map((entry, index) => {
                                const customLicensePayloadIndex =
                                    entry.mode === 'custom' ? customLicensePayloadIndexesByEntryId.get(entry.id) : undefined;

                                return (
                                    <LicenseField
                                        key={entry.id}
                                        id={entry.id}
                                        entry={entry}
                                        options={licenses
                                            .filter(
                                                (license) =>
                                                    resourceTypeLicenses.choices.some((choice) => choice.id === license.id) ||
                                                    (entry.mode === 'catalog' && entry.license === license.identifier),
                                            )
                                            .map((l) => ({
                                                value: l.identifier,
                                                label: l.name,
                                            }))}
                                        onModeChange={(mode) => handleLicenseModeChange(index, mode)}
                                        onCatalogLicenseChange={(val) => handleCatalogLicenseChange(index, val)}
                                        onCustomLicenseChange={(field, val) => handleCustomLicenseChange(index, field, val)}
                                        onAdd={addLicense}
                                        onRemove={() => removeLicense(index)}
                                        isFirst={index === 0}
                                        canAdd={canAddLicenseEntry(licenseEntries)}
                                        required={index === 0}
                                        customNameRequired={index === 0}
                                        customUriRequired={index === 0 && !isRawRightsPayloadEntry(entry)}
                                        validationMessages={index === 0 ? getFieldState('license-0').messages : undefined}
                                        touched={index === 0 ? getFieldState('license-0').touched : undefined}
                                        onValidationBlur={index === 0 ? () => markFieldTouched('license-0') : undefined}
                                        data-testid={`license-select-${index}`}
                                        customNameTestId={
                                            customLicensePayloadIndex !== undefined ? `custom-license-name-${customLicensePayloadIndex}` : undefined
                                        }
                                        customUriTestId={
                                            customLicensePayloadIndex !== undefined ? `custom-license-uri-${customLicensePayloadIndex}` : undefined
                                        }
                                    />
                                );
                            })}
                        </div>
                    </AccordionContent>
                </AccordionItem>
                <AccordionItem value="authors">
                    <AccordionTrigger
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions('Authors', 'At least one author is required. Drag to reorder authors.')}
                    >
                        <AccordionSectionHeader
                            label="Authors"
                            description="People or institutions who created this work."
                            required
                            counter={authors.length}
                            status={renderStatusBadge(authorsStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent>
                        {/* Validation issues notification (only after save attempt — Issue #625) */}
                        {hasAttemptedSubmit && <ValidationAlert severity="error" title="Required fields missing" messages={authorValidationIssues} />}
                        {authorRoleNames.length > 0 && (
                            <p id={authorRolesDescriptionId} className="mb-4 text-sm text-muted-foreground" data-testid="author-roles-availability">
                                {`The available author ${authorRoleNames.length === 1 ? 'role is' : 'roles are'} ${authorRoleSummary}.`}
                            </p>
                        )}
                        <AuthorField authors={authors} onChange={setAuthors} affiliationSuggestions={affiliationSuggestions} />
                    </AccordionContent>
                </AccordionItem>
                <AccordionItem value="contributors">
                    <AccordionTrigger
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions(
                            'Contributors',
                            'Optional. Contributors can have different roles like Editor, Data Curator, etc.',
                        )}
                    >
                        <AccordionSectionHeader
                            label="Contributors"
                            description="Additional people who contributed to this work."
                            counter={contributors.length}
                            status={renderStatusBadge(contributorsStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent>
                        <ContributorField
                            contributors={contributors}
                            onChange={setContributors}
                            onMakeAuthor={openMakeAuthorDialog}
                            affiliationSuggestions={affiliationSuggestions}
                            personRoleOptions={contributorPersonRoleNames}
                            institutionRoleOptions={contributorInstitutionRoleNames}
                        />
                    </AccordionContent>
                </AccordionItem>
                <AccordionItem value="descriptions">
                    <AccordionTrigger
                        className={SECTION_TRIGGER_CLASS_NAME}
                        data-testid="descriptions-accordion-trigger"
                        actions={renderSectionActions(
                            'Descriptions',
                            `Abstract is required (maximum ${ABSTRACT_MAX_LENGTH.toLocaleString('en-US')} characters). Other description types are optional.`,
                        )}
                    >
                        <AccordionSectionHeader
                            label="Descriptions"
                            description="Detailed information about your dataset."
                            required
                            counter={descriptions.length}
                            status={renderStatusBadge(descriptionsStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent>
                        <DescriptionField
                            descriptions={descriptions}
                            onChange={handleDescriptionChange}
                            availableTypes={descriptionTypes}
                            languages={languages}
                            validationMessages={visibleDescriptionValidationMessages}
                            validationTouched={isDescriptionValidationTouched}
                            onAbstractValidationBlur={() => markFieldTouched('abstract')}
                        />
                    </AccordionContent>
                </AccordionItem>
                <AccordionItem value="format-size" data-testid="format-size-section">
                    <AccordionTrigger className={SECTION_TRIGGER_CLASS_NAME}>
                        <AccordionSectionHeader
                            label="Format & Size"
                            description="Formats and sizes of this resource."
                            counter={contentMetadata.formats.length + contentMetadata.sizes.length}
                            status={renderStatusBadge(
                                Object.keys(contentMetadataErrors).length > 0
                                    ? 'invalid'
                                    : contentMetadata.formats.length + contentMetadata.sizes.length > 0
                                      ? 'valid'
                                      : 'optional-empty',
                            )}
                        />
                    </AccordionTrigger>
                    <AccordionContent>
                        <FormatSizeField
                            formats={contentMetadata.formats}
                            formatUsage={formatUsage}
                            sizes={contentMetadata.sizes}
                            onFormatsChange={setFormats}
                            onSizesChange={setSizes}
                            physicalObject={resourceTypes.find((type) => String(type.id) === form.resourceType)?.name === 'Physical Object'}
                            errors={{
                                ...(hasAttemptedSubmit ? contentMetadataErrors : {}),
                                ...Object.fromEntries(
                                    mappedValidationErrors
                                        .filter((error) => error.sectionId === 'format-size')
                                        .map((error) => [error.backendKey, error.message]),
                                ),
                            }}
                        />
                    </AccordionContent>
                </AccordionItem>
                <AccordionItem value="controlled-vocabularies" ref={controlledVocabulariesRef}>
                    <AccordionTrigger
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions('Controlled Vocabularies', 'Improves discoverability by using NASA GCMD and MSL keywords.')}
                    >
                        <AccordionSectionHeader
                            label="Controlled Vocabularies"
                            description="Select keywords from standardized vocabularies."
                            counter={gcmdKeywords.length}
                            status={renderStatusBadge(controlledVocabulariesStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent>
                        {isLoadingVocabularies ? (
                            <div className="py-8 text-center text-muted-foreground">Loading vocabularies...</div>
                        ) : (
                            <ControlledVocabulariesField
                                scienceKeywords={gcmdVocabularies.science}
                                platforms={gcmdVocabularies.platforms}
                                instruments={gcmdVocabularies.instruments}
                                mslVocabulary={gcmdVocabularies.msl}
                                chronostratVocabulary={gcmdVocabularies.chronostratigraphy}
                                gemetVocabulary={gcmdVocabularies.gemet}
                                analyticalMethodsVocabulary={gcmdVocabularies.analytical_methods}
                                euroscivocVocabulary={gcmdVocabularies.euroscivoc}
                                simpleLithologyVocabulary={gcmdVocabularies.simple_lithology}
                                selectedKeywords={gcmdKeywords}
                                onChange={setGcmdKeywords}
                                showMslTab={hasMslTrigger && thesauriAvailability.msl_keywords}
                                showChronostratTab={thesauriAvailability.chronostratigraphy}
                                showGemetTab={thesauriAvailability.gemet}
                                showAnalyticalMethodsTab={thesauriAvailability.analytical_methods}
                                showEuroSciVocTab={thesauriAvailability.euroscivoc}
                                showSimpleLithologyTab={thesauriAvailability.simple_lithology}
                                autoSwitchToMsl={shouldAutoSwitchToMsl}
                                enabledThesauri={thesauriAvailability}
                            />
                        )}
                    </AccordionContent>
                </AccordionItem>
                <AccordionItem value="free-keywords">
                    <AccordionTrigger
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions('Free Keywords', 'Separate keywords with commas or press Enter.')}
                    >
                        <AccordionSectionHeader
                            label="Free Keywords"
                            description="Custom keywords for your dataset."
                            counter={freeKeywords.length}
                            status={renderStatusBadge(freeKeywordsStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent>
                        <FreeKeywordsField keywords={freeKeywords} onChange={setFreeKeywords} />
                    </AccordionContent>
                </AccordionItem>
                {shouldShowMslLaboratoriesSection && (
                    <AccordionItem value="msl-laboratories">
                        <AccordionTrigger
                            className={SECTION_TRIGGER_CLASS_NAME}
                            actions={renderSectionActions(
                                'Originating Multi-Scale Laboratories',
                                'Appears when EPOS/MSL keywords are detected in your dataset.',
                            )}
                        >
                            <AccordionSectionHeader
                                label="Originating Multi-Scale Laboratories"
                                description="Select associated EPOS/MSL laboratories."
                                counter={mslLaboratories.length}
                                badge={<span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-medium">EPOS/MSL</span>}
                                status={renderStatusBadge(mslLaboratoriesStatus)}
                            />
                        </AccordionTrigger>
                        <AccordionContent>
                            {mslValidationInfo && <ValidationAlert severity="info" title="Recommendation" messages={[mslValidationInfo.message]} />}
                            <MSLLaboratoriesField
                                selectedLaboratories={mslLaboratories}
                                onChange={setMslLaboratories}
                                isVocabularyAvailable={thesauriAvailability.msl_laboratories}
                            />
                        </AccordionContent>
                    </AccordionItem>
                )}
                <AccordionItem value="spatial-temporal-coverage">
                    <AccordionTrigger
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions(
                            'Spatial and Temporal Coverage',
                            'Supports points, boxes, and polygons for geographic coverage.',
                        )}
                    >
                        <AccordionSectionHeader
                            label="Spatial and Temporal Coverage"
                            description="Geographic and time boundaries of your dataset."
                            counter={spatialTemporalCoverages.length}
                            status={renderStatusBadge(spatialTemporalCoverageStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent>
                        <SpatialTemporalCoverageField
                            coverages={spatialTemporalCoverages}
                            apiKey={googleMapsApiKey}
                            onChange={setSpatialTemporalCoverages}
                        />
                    </AccordionContent>
                </AccordionItem>
                <AccordionItem value="dates">
                    <AccordionTrigger
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions('Dates', 'Add dates like collection period, validity, or other relevant temporal information.')}
                    >
                        <AccordionSectionHeader
                            label="Dates"
                            description="Important dates for your dataset."
                            counter={dates.length}
                            status={renderStatusBadge(datesStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent>
                        {hasAttemptedSubmit && <ValidationAlert severity="error" title="Date validation issues" messages={dateValidationIssues} />}
                        <div className="space-y-4">
                            {dates.length === 0 ? (
                                <EmptyState
                                    icon={<Calendar className="h-8 w-8" />}
                                    title="No dates added"
                                    description="Add important dates like collection period, validity, or other relevant temporal information."
                                    action={{
                                        label: 'Add Date',
                                        onClick: addDate,
                                    }}
                                    data-testid="dates-empty-state"
                                />
                            ) : (
                                dates.map((entry, index) => {
                                    const selectedDateType = dateTypeOptions.find(
                                        (dt) => normalizeDateTypeSlug(dt.value) === normalizeDateTypeSlug(entry.dateType),
                                    );
                                    const entryDateTypeOptions = dateTypeOptions.filter(
                                        (option) => option.value !== 'submitted' || entry.dateType === 'submitted' || !hasSubmittedDate,
                                    );
                                    if (entry.dateType === 'submitted' && !entryDateTypeOptions.some((option) => option.value === 'submitted')) {
                                        entryDateTypeOptions.push({ value: 'submitted', label: 'Submitted', description: '' });
                                    }
                                    return (
                                        <DateField
                                            key={entry.id}
                                            id={entry.id}
                                            startDate={entry.startDate}
                                            endDate={entry.endDate}
                                            dateType={entry.dateType}
                                            dateMode={entry.dateMode}
                                            startTime={entry.startTime}
                                            endTime={entry.endTime}
                                            startTimezone={entry.startTimezone}
                                            endTimezone={entry.endTimezone}
                                            dateTypeDescription={selectedDateType?.description}
                                            options={entryDateTypeOptions}
                                            readOnly={persistedSubmittedDateIds.has(entry.id)}
                                            onStartDateChange={(val, committed) => handleDateChange(index, 'startDate', val, committed)}
                                            onEditingChange={handleDateInputEditingChange}
                                            locale={editorDateLocale}
                                            onEndDateChange={(val, committed) => handleDateChange(index, 'endDate', val, committed)}
                                            onStartTimeChange={(val) => handleDateChange(index, 'startTime', val)}
                                            onEndTimeChange={(val) => handleDateChange(index, 'endTime', val)}
                                            onStartTimezoneChange={(val) => handleDateChange(index, 'startTimezone', val)}
                                            onEndTimezoneChange={(val) => handleDateChange(index, 'endTimezone', val)}
                                            onTypeChange={(val) => handleDateChange(index, 'dateType', val)}
                                            onDateModeChange={(val) => handleDateChange(index, 'dateMode', val)}
                                            onRemove={() => removeDate(index)}
                                            rowNumber={index + 1}
                                        />
                                    );
                                })
                            )}
                            {dates.length > 0 && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="w-full"
                                    onClick={addDate}
                                    disabled={!canAddDate(dates) || selectableDateTypeOptions.length === 0}
                                >
                                    <Plus className="mr-2 h-4 w-4" />
                                    Add Date
                                </Button>
                            )}
                        </div>
                    </AccordionContent>
                </AccordionItem>
                <AccordionItem value="related-work" data-testid="related-work-section">
                    <AccordionTrigger
                        data-testid="related-work-accordion-trigger"
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions(
                            'Related Work',
                            'DOIs, URLs, Handles, and other DataCite identifier types are supported. Landing pages and relation graphs use the citation label. Leave it empty to look up a DOI or cached URL citation when you leave the identifier field. Saved entries appear alphabetically by citation label when the editor opens, with empty labels first. New entries stay in the order added until the editor is reopened.',
                        )}
                    >
                        <AccordionSectionHeader
                            label="Related Work"
                            description="Links to related publications and datasets."
                            counter={relatedWorks.filter((relatedWork) => relatedWork.identifier.trim() !== '').length}
                            status={renderStatusBadge(relatedWorkStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent data-testid="related-work-accordion-content">
                        <RelatedWorkField
                            resourceId={resolvedResourceId}
                            reviewRequested={reviewUrlLabels}
                            onReviewDismissed={() => setReviewUrlLabels(false)}
                            entries={relatedWorkEntries}
                            displayEntries={displayedRelatedWorkEntries}
                            onChange={setRelatedWorkEntries}
                            activeRelationTypes={activeRelationTypes}
                            activeIdentifierTypes={activeIdentifierTypes}
                        />
                    </AccordionContent>
                </AccordionItem>
                <AccordionItem value="citations" data-testid="citations-section">
                    <AccordionTrigger
                        data-testid="citations-accordion-trigger"
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions(RELATED_ITEMS_SECTION_LABEL, RELATED_ITEMS_SECTION_HELP)}
                    >
                        <AccordionSectionHeader label={RELATED_ITEMS_SECTION_LABEL} description={RELATED_ITEMS_SECTION_DESCRIPTION} />
                    </AccordionTrigger>
                    <AccordionContent data-testid="citations-accordion-content">
                        <CitationsField resourceId={resolvedResourceId} />
                    </AccordionContent>
                </AccordionItem>
                {shouldShowUsedInstrumentsSection && (
                    <AccordionItem value="used-instruments" data-testid="used-instruments-section">
                        <AccordionTrigger
                            data-testid="used-instruments-accordion-trigger"
                            className={SECTION_TRIGGER_CLASS_NAME}
                            actions={renderSectionActions(
                                'Used Instruments',
                                'Select instruments from the PID4INST / b2inst registry. Instruments will be linked via Handle PIDs as DataCite relatedIdentifiers.',
                            )}
                        >
                            <AccordionSectionHeader
                                label="Used Instruments"
                                description="Research instruments used for data collection."
                                counter={instruments.length}
                                status={renderStatusBadge(instrumentsStatus)}
                            />
                        </AccordionTrigger>
                        <AccordionContent data-testid="used-instruments-accordion-content">
                            <UsedInstrumentsField
                                selectedInstruments={instruments}
                                onChange={setInstruments}
                                selectionEnabled={pid4instAvailability === 'available'}
                                {...instrumentResolution}
                            />
                        </AccordionContent>
                    </AccordionItem>
                )}
                <AccordionItem value="funding-references">
                    <AccordionTrigger
                        className={SECTION_TRIGGER_CLASS_NAME}
                        actions={renderSectionActions(
                            'Funding References',
                            'ROR lookup available for funder identification. Include grant numbers when available.',
                        )}
                    >
                        <AccordionSectionHeader
                            label="Funding References"
                            description="Grant and funder information."
                            counter={fundingReferences.length}
                            status={renderStatusBadge(fundingReferencesStatus)}
                        />
                    </AccordionTrigger>
                    <AccordionContent id="funding-references-section">
                        <FundingReferenceField value={fundingReferences} onChange={setFundingReferences} />
                    </AccordionContent>
                </AccordionItem>
            </Accordion>
            {publicationNeedsAttention(doiPublication) && (
                <div role="status" className="rounded-md border border-amber-500 p-4">
                    <strong>DOI publication needs attention</strong>
                    <p>{doiPublication?.last_error ?? 'The DOI publication has not been confirmed.'}</p>
                    <p>The landing page may already be public. Use Publish DOI and landing page to resume the saved attempt.</p>
                </div>
            )}
            <ValidationAlert
                severity="warning"
                title="Legacy Keywords Detected"
                messages={
                    hasLegacyKeywords
                        ? [
                              'This dataset contains MSL keywords from the old database that don\'t exist in the current vocabulary. Please review the highlighted keywords in the "Controlled Vocabularies" section and replace them with keywords from the current MSL vocabulary before saving.',
                          ]
                        : []
                }
            />
            <div
                data-testid="editor-floating-actions"
                className="group fixed right-2 bottom-2 z-40 flex max-w-[calc(100vw-1rem)] flex-col items-end gap-2 p-2 sm:right-4 sm:bottom-4 sm:max-w-[calc(100vw-2rem)] lg:right-6 lg:bottom-6 lg:p-0"
            >
                <div className="max-w-md rounded-md border bg-background p-2 text-right text-xs text-foreground shadow-sm">
                    {!isPublishedResource && (
                        <p>
                            <strong>Validate</strong> saves in ERNIE only.{' '}
                            <a className="underline" href={docsActionHref('editor-validate')} target="_blank" rel="noopener noreferrer">
                                Details (opens in a new tab)
                            </a>
                        </p>
                    )}
                    {canRegisterDoi && (
                        <p>
                            <strong>{shouldUpdateDataCite ? 'Update DataCite metadata' : 'Publish DOI and landing page'}</strong>{' '}
                            {shouldUpdateDataCite
                                ? 'saves locally, then updates a verified, registered DOI without changing its visibility.'
                                : 'saves locally, then publishes a DOI at DataCite after confirmation.'}{' '}
                            <a
                                className="underline"
                                href={docsActionHref(shouldUpdateDataCite ? 'editor-update-metadata' : 'editor-register')}
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                What happens? (opens in a new tab)
                            </a>
                        </p>
                    )}
                </div>
                <div
                    data-testid="editor-floating-actions-panel"
                    className="flex max-w-full flex-wrap justify-end gap-2 opacity-20 transition-opacity duration-200 ease-out group-hover:opacity-100 focus-within:opacity-100 hover:opacity-100 sm:gap-3 lg:opacity-100 [@media(hover:none)]:opacity-100"
                >
                    {renderEditorActions()}
                </div>
                {draftAutosaveMessage && (
                    <p
                        className={`${draftAutosaveStatus === 'error' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} max-w-[calc(100vw-1rem)] text-right opacity-20 transition-opacity duration-200 ease-out group-focus-within:opacity-100 group-hover:opacity-100 lg:opacity-100 [@media(hover:none)]:opacity-100`}
                        data-testid="draft-autosave-status"
                        aria-live="polite"
                    >
                        {draftAutosaveMessage}
                    </p>
                )}
            </div>
            <MakeAuthorDialog
                contributor={pendingContributor}
                onClose={() => setPendingContributorId(null)}
                onConfirm={confirmMakeAuthor}
                onCloseAutoFocus={restoreMakeAuthorFocus}
            />
            {pendingLandingPageSetupResource && (
                <SetupLandingPageModal
                    context={landingPageSetupPurpose === 'preview' ? 'editor-preview' : 'editor-registration'}
                    resource={pendingLandingPageSetupResource}
                    isOpen={isLandingPageSetupOpen}
                    onClose={handleCloseLandingPageSetup}
                    onSuccess={handleLandingPageSetupSuccess}
                    onReviewStatusChanged={setCurrentPublicStatus}
                    onDirtyChange={setHasLandingPageDraft}
                    openPreviewOnSuccess={landingPageSetupPurpose === 'preview'}
                />
            )}
            <EditorDataCiteConfirmationDialog
                resourceId={resolvedResourceId}
                open={isDataCiteConfirmationOpen}
                action={dataCiteAction}
                title={mainTitleForLandingPage}
                doi={form.doi}
                hasLandingPage={landingPageForPreview !== null}
                initialPrefix={pendingDataCiteSubmission.prefix}
                isSubmitting={isSubmittingDataCite}
                submittingAction={dataCiteSubmittingAction}
                error={dataCiteError}
                orcidBlockers={orcidBlockers}
                orcidWarnings={orcidWarnings}
                onClose={resetDataCiteWorkflow}
                onConfirm={(submission) => void handleConfirmDataCiteAction(submission)}
            />
            {registrationSuccess && (
                <DoiRegistrationSuccessDialog
                    open
                    doi={registrationSuccess.doi}
                    counts={registrationSuccess.counts}
                    onContinue={() => {
                        setRegistrationSuccess(null);
                        router.visit(resourcesUrl);
                    }}
                />
            )}
            {/* DOI Conflict Modal */}
            {conflictData && (
                <DoiConflictModal
                    open={showConflictModal}
                    onOpenChange={setShowConflictModal}
                    existingDoi={conflictData.existingDoi}
                    existingResourceTitle={conflictData.existingResourceTitle}
                    existingResourceId={conflictData.existingResourceId}
                    resourceId={resolvedResourceId}
                    lastAssignedDoi={conflictData.lastAssignedDoi}
                    suggestedDoi={conflictData.suggestedDoi}
                    hasSuggestion={conflictData.hasSuggestion}
                    onUseSuggested={handleUseSuggestedDoi}
                />
            )}
        </form>
    );
    return (
        <RorInputDraftContext.Provider value={rorDrafts}>
            <RorCatalogContext.Provider value={rorCatalogValue}>{editorForm}</RorCatalogContext.Provider>
        </RorInputDraftContext.Provider>
    );
}

/**
 * Maps Laravel backend validation error keys to form sections and DOM field selectors.
 *
 * This enables the frontend to:
 * 1. Group errors by accordion section
 * 2. Open the correct accordion section
 * 3. Scroll to and focus the affected field
 * 4. Show inline error indicators on fields
 *
 * @see Issue #605 – Helpful error messages
 */

import { mapGetOrInsertComputed } from '@/lib/map-utils';

export interface MappedError {
    /** The original backend validation key, e.g. "authors.0.lastName" */
    backendKey: string;
    /** Human-readable error message from backend */
    message: string;
    /** Accordion section value, e.g. "authors" */
    sectionId: string;
    /** Display name of the section, e.g. "Authors" */
    sectionName: string;
    /** DOM CSS selector to scroll to / focus on click, or null if not directly focusable */
    fieldSelector: string | null;
    /** Form validation field ID matching useFormValidation state keys (e.g. 'year'), or null */
    fieldId: string | null;
}

interface SectionMapping {
    sectionId: string;
    sectionName: string;
}

export interface ErrorFieldMappingContext {
    /** Stable client-side IDs for inline-capable fields, in submitted description order. */
    descriptionIds?: readonly string[];
    /** Date rows in submitted order; empty editor rows are omitted from the payload. */
    dateEntries?: readonly { id: string; isRange: boolean }[];
    /** Displayed card position of each related work in submitted order; cards are sorted and empty ones are omitted from the payload. */
    relatedWorkPositions?: readonly number[];
}

/**
 * Maps backend validation key prefixes to accordion section IDs and display names.
 */
const SECTION_MAP: Record<string, SectionMapping> = {
    doi: { sectionId: 'resource-info', sectionName: 'Resource Information' },
    year: { sectionId: 'resource-info', sectionName: 'Resource Information' },
    resourceType: { sectionId: 'resource-info', sectionName: 'Resource Information' },
    accessLevel: { sectionId: 'resource-info', sectionName: 'Resource Information' },
    version: { sectionId: 'resource-info', sectionName: 'Resource Information' },
    language: { sectionId: 'resource-info', sectionName: 'Resource Information' },
    titles: { sectionId: 'resource-info', sectionName: 'Resource Information' },
    community_id: { sectionId: 'resource-info', sectionName: 'Resource Information' },
    communities: { sectionId: 'resource-info', sectionName: 'Resource Information' },
    licenses: { sectionId: 'licenses-rights', sectionName: 'Licenses & Rights' },
    customLicenses: { sectionId: 'licenses-rights', sectionName: 'Licenses & Rights' },
    authors: { sectionId: 'authors', sectionName: 'Authors' },
    contributors: { sectionId: 'contributors', sectionName: 'Contributors' },
    descriptions: { sectionId: 'descriptions', sectionName: 'Descriptions' },
    formats: { sectionId: 'format-size', sectionName: 'Format & Size' },
    sizes: { sectionId: 'format-size', sectionName: 'Format & Size' },
    contentMetadataFingerprint: { sectionId: 'format-size', sectionName: 'Format & Size' },
    gcmdKeywords: { sectionId: 'controlled-vocabularies', sectionName: 'Controlled Vocabularies' },
    freeKeywords: { sectionId: 'free-keywords', sectionName: 'Free Keywords' },
    mslLaboratories: { sectionId: 'msl-laboratories', sectionName: 'MSL Laboratories' },
    spatialTemporalCoverages: { sectionId: 'spatial-temporal-coverage', sectionName: 'Spatial & Temporal Coverage' },
    dates: { sectionId: 'dates', sectionName: 'Dates' },
    relatedIdentifiers: { sectionId: 'related-work', sectionName: 'Related Work' },
    relatedWorkLabelUpdates: { sectionId: 'related-work', sectionName: 'Related Work' },
    instruments: { sectionId: 'used-instruments', sectionName: 'Used Instruments' },
    fundingReferences: { sectionId: 'funding-references', sectionName: 'Funding References' },
};

/**
 * Maps simple top-level backend keys to their corresponding DOM field selectors.
 */
const SIMPLE_FIELD_MAP: Record<string, string> = {
    doi: '#doi',
    year: '#year',
    resourceType: '#resourceType',
    accessLevel: '#accessLevel',
    version: '#version',
    language: '#language',
    community_id: '#community',
    communities: '#community',
};

/** Element IDs of the coverage fields. They repeat in every expanded coverage entry. */
const COVERAGE_FIELD_IDS: Record<string, string> = {
    latMin: 'lat-min',
    latMax: 'lat-max',
    lonMin: 'lon-min',
    lonMax: 'lon-max',
    startDate: 'start-date',
    startTime: 'start-time',
    endDate: 'end-date',
    endTime: 'end-time',
    timezone: 'timezone',
};

/** Suffixes of the element IDs in a related work card. */
const RELATED_WORK_FIELD_IDS: Record<string, string> = {
    identifier: 'identifier',
    identifierType: 'identifier-type',
    relationType: 'relation-type',
};

/**
 * Maps simple top-level backend keys to useFormValidation field IDs.
 */
const FIELD_ID_MAP: Record<string, string> = {
    doi: 'doi',
    year: 'year',
    resourceType: 'resourceType',
    accessLevel: 'accessLevel',
    version: 'version',
    language: 'language',
};

/**
 * Extracts the top-level key prefix from a dot-notation backend key.
 *
 * @example
 * extractKeyPrefix('authors.0.lastName') → 'authors'
 * extractKeyPrefix('year') → 'year'
 * extractKeyPrefix('titles.0.title') → 'titles'
 */
function extractKeyPrefix(backendKey: string): string {
    const dotIndex = backendKey.indexOf('.');
    return dotIndex === -1 ? backendKey : backendKey.substring(0, dotIndex);
}

/**
 * Extracts the section name from a prefixed backend error message.
 *
 * Backend messages follow the format: "[Section Name] Error detail"
 * This function parses that prefix for grouping purposes.
 *
 * @returns The section name from the message prefix, or null if no prefix found.
 */
export function extractSectionFromMessage(message: string): string | null {
    const match = message.match(/^\[([^\]]+)\]\s*/);
    return match ? match[1] : null;
}

/**
 * Strips the section prefix from a backend error message.
 *
 * "[Resource Information] Publication Year is required." → "Publication Year is required."
 */
export function stripSectionPrefix(message: string): string {
    return message.replace(/^\[([^\]]+)\]\s*/, '');
}

/**
 * Resolves a DOM field selector for a given backend validation key.
 *
 * For simple keys (e.g., "year"), returns the mapped selector.
 * For array keys (e.g., "authors.0.lastName"), attempts to build a selector
 * based on the actual data-testid / id attributes rendered by the field components.
 */
function resolveFieldSelector(backendKey: string, context: ErrorFieldMappingContext): string | null {
    // Direct simple field mapping
    if (backendKey in SIMPLE_FIELD_MAP) {
        return SIMPLE_FIELD_MAP[backendKey];
    }

    // For "titles" without index, point to main title
    if (backendKey === 'titles') {
        return '[data-testid="main-title-input"]';
    }

    // For "descriptions" without index, point to abstract (only stable testid)
    if (backendKey === 'descriptions') {
        return '[data-testid="abstract-textarea"]';
    }

    // For "licenses" without index, point to the first license select via its stable data-testid
    if (backendKey === 'licenses') {
        return '[data-testid="license-select-0"]';
    }

    // For "authors" without index, return null to trigger accordion section fallback
    if (backendKey === 'authors') {
        return null;
    }

    // Parse array-indexed keys: "field.INDEX.subfield"
    const arrayMatch = backendKey.match(/^(\w+)\.(\d+)(?:\.(\w+))?$/);
    if (arrayMatch) {
        const [, prefix, index, subfield] = arrayMatch;

        switch (prefix) {
            case 'formats':
                return `[data-testid="format-select-${index}"]`;
            case 'sizes':
                return `[data-testid="${subfield === 'unit' ? 'size-unit' : 'size-value'}-${index}"]`;
            case 'titles':
                // Main title (index 0) has a stable data-testid; secondary titles use the section
                return subfield === 'title' && index === '0' ? '[data-testid="main-title-input"]' : null;
            case 'authors':
                return `[data-testid="author-${index}-fields-grid"]`;
            case 'contributors':
                if (subfield === 'roles') {
                    return `[data-testid="contributor-${index}-roles-field"]`;
                }
                return `[data-testid="contributor-${index}-type-field"]`;
            case 'descriptions':
                if (subfield !== 'description') {
                    return null;
                }

                if (context.descriptionIds !== undefined) {
                    const descriptionId = context.descriptionIds[Number(index)];
                    return descriptionId ? `#description-${descriptionId}-value` : null;
                }

                return index === '0' ? '[data-testid="abstract-textarea"]' : null;
            case 'community_id':
            case 'communities':
                return '#community';
            case 'licenses':
                return `[data-testid="license-select-${index}"]`;
            case 'customLicenses':
                if (subfield === 'name') {
                    return `[data-testid="custom-license-name-${index}"]`;
                }
                if (subfield === 'uri') {
                    return `[data-testid="custom-license-uri-${index}"]`;
                }
                return null;
            case 'dates': {
                const entry = context.dateEntries?.[Number(index)];
                if (!entry) return null;

                if (subfield === 'dateMode') {
                    return `[id="${entry.id}-dateMode"] [data-slot="toggle-group-item"]`;
                }

                let fieldName: string | null = null;
                if (subfield === 'startDate' || subfield === undefined) {
                    fieldName = entry.isRange ? 'startDate' : 'date';
                } else if (subfield === 'endDate' && entry.isRange) {
                    fieldName = 'endDate';
                } else if (subfield === 'dateType') {
                    fieldName = 'dateType';
                }

                return fieldName ? `[id="${entry.id}-${fieldName}"]` : null;
            }
            case 'spatialTemporalCoverages': {
                const fieldId = COVERAGE_FIELD_IDS[subfield];
                const entrySelector = `[data-testid="coverage-entry-${index}"]`;

                // A collapsed entry renders no fields, so only its expand button matches then.
                return fieldId ? `${entrySelector} #${fieldId}, ${entrySelector} [aria-label="Expand entry"]` : null;
            }
            case 'relatedIdentifiers': {
                const fieldId = RELATED_WORK_FIELD_IDS[subfield];
                const position = context.relatedWorkPositions?.[Number(index)];

                return fieldId && position !== undefined ? `#related-work-${position}-${fieldId}` : null;
            }
            // The following field components do not have stable data-testid attributes yet.
            // Return null to fall back to opening the correct accordion section.
            case 'fundingReferences':
            case 'instruments':
                return null;
            default:
                return null;
        }
    }

    return null;
}

/**
 * Resolves a form validation field ID for a given backend validation key.
 *
 * Returns the key that matches `useFormValidation` state (e.g. 'year', 'doi'),
 * or null for complex array fields where inline validation is not yet supported.
 */
function resolveFieldId(backendKey: string, context: ErrorFieldMappingContext): string | null {
    if (backendKey in FIELD_ID_MAP) {
        return FIELD_ID_MAP[backendKey];
    }

    if (backendKey === 'titles') {
        return 'title-0';
    }

    if (backendKey === 'licenses') {
        return 'license-0';
    }

    if (backendKey === 'descriptions') {
        return 'abstract';
    }

    const arrayMatch = backendKey.match(/^(\w+)\.(\d+)(?:\.(\w+))?$/);
    if (!arrayMatch) {
        return null;
    }

    const [, prefix, index, subfield] = arrayMatch;

    if (prefix === 'titles' && subfield === 'title' && index === '0') {
        return 'title-0';
    }

    if (prefix === 'licenses' && index === '0') {
        return 'license-0';
    }

    if (prefix === 'customLicenses' && index === '0' && (subfield === 'name' || subfield === 'uri')) {
        return 'license-0';
    }

    if (prefix === 'descriptions' && subfield === 'description') {
        if (context.descriptionIds !== undefined) {
            return context.descriptionIds[Number(index)] ?? null;
        }

        return index === '0' ? 'abstract' : null;
    }

    return null;
}

/**
 * Maps backend validation errors to structured MappedError objects.
 *
 * @param errors - The errors object from a Laravel 422 response: `{ "key": ["message", ...], ... }`
 * @returns Array of MappedError objects, sorted by section for grouped display.
 */
export function mapBackendErrors(errors: Record<string, string[]>, context: ErrorFieldMappingContext = {}): MappedError[] {
    const mappedErrors: MappedError[] = [];

    for (const [backendKey, messages] of Object.entries(errors)) {
        const prefix = extractKeyPrefix(backendKey);
        const section = SECTION_MAP[prefix];

        if (!section) {
            // Unknown key prefix — use a generic fallback section
            for (const message of messages) {
                mappedErrors.push({
                    backendKey,
                    message: stripSectionPrefix(message),
                    sectionId: 'unknown',
                    sectionName: 'Other',
                    fieldSelector: null,
                    fieldId: null,
                });
            }
            continue;
        }

        const fieldSelector = resolveFieldSelector(backendKey, context);
        const fieldId = resolveFieldId(backendKey, context);

        for (const message of messages) {
            // Use section name from message prefix if available (more accurate),
            // otherwise fall back to key-based mapping
            const messageSectionName = extractSectionFromMessage(message);

            mappedErrors.push({
                backendKey,
                message: stripSectionPrefix(message),
                sectionId: section.sectionId,
                sectionName: messageSectionName ?? section.sectionName,
                fieldSelector,
                fieldId,
            });
        }
    }

    // Sort by section order (use SECTION_MAP insertion order)
    const sectionOrder = Object.values(SECTION_MAP).map((s) => s.sectionId);
    mappedErrors.sort((a, b) => {
        const aIndex = sectionOrder.indexOf(a.sectionId);
        const bIndex = sectionOrder.indexOf(b.sectionId);
        return (aIndex === -1 ? 999 : aIndex) - (bIndex === -1 ? 999 : bIndex);
    });

    return mappedErrors;
}

/**
 * Groups mapped errors by section for display in the clickable validation alert.
 */
export function groupErrorsBySection(errors: MappedError[]): Map<string, { sectionName: string; sectionId: string; errors: MappedError[] }> {
    const groups = new Map<string, { sectionName: string; sectionId: string; errors: MappedError[] }>();

    for (const error of errors) {
        const group = mapGetOrInsertComputed(groups, error.sectionId, () => ({
            sectionName: error.sectionName,
            sectionId: error.sectionId,
            errors: [],
        }));

        group.errors.push(error);
    }

    return groups;
}

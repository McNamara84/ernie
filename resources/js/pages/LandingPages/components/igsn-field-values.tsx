import { Mail } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { IgsnField, LandingPageIgsnMetadata, LandingPageRepositoryContact, LandingPageResource } from '@/types/landing-page';

import { findDateByType, pickDateString } from '../lib/dateHelpers';
import { buildIgsnDrillingMetadata, normalizeIgsnDisplayValue, trimIgsnNumber, uniqueIgsnDisplayValues } from '../lib/igsn-drilling';
import { locationValues } from '../lib/igsn-location';
import { ContactModal } from './ContactModal';
import type { MetadataRow } from './MetadataList';

// Keep the address token and boundary rules aligned with IgsnRepositoryContactService.
const LEGACY_EMAIL_PATTERN = /(?:^|[^A-Z0-9._%+@-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}(?=$|[^A-Z0-9._%+@-])/i;

function legacyContactDescriptor(type: 'current' | 'original', value: string | null | undefined): LandingPageRepositoryContact | null {
    const contact = normalizeIgsnDisplayValue(value);
    if (!contact) return null;

    const containsAddressLikeValue = contact.includes('@');
    return {
        type,
        label: containsAddressLikeValue ? `${type === 'current' ? 'Current' : 'Original'} repository contact` : contact,
        has_email: LEGACY_EMAIL_PATTERN.test(contact),
    };
}

function RepositoryContact({ contact, datasetTitle }: { contact: LandingPageRepositoryContact; datasetTitle: string }) {
    const [open, setOpen] = useState(false);
    const actionLabel = `Contact ${contact.type} repository`;

    return (
        <>
            <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 wrap-anywhere">{contact.label}</span>
                {contact.has_email && (
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                data-igsn-repository-action
                                aria-label={actionLabel}
                                aria-haspopup="dialog"
                                onClick={() => setOpen(true)}
                            >
                                <Mail aria-hidden="true" />
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent>{actionLabel}</TooltipContent>
                    </Tooltip>
                )}
            </div>
            {open && (
                <ContactModal
                    isOpen
                    onClose={() => setOpen(false)}
                    selectedPerson={null}
                    contactPersons={[]}
                    datasetTitle={datasetTitle}
                    repositoryContact={contact}
                />
            )}
        </>
    );
}

function repositoryValues(igsn: LandingPageIgsnMetadata | null | undefined, datasetTitle: string) {
    const contacts = igsn?.repository_contacts ?? [];
    const currentContact =
        contacts.find((contact) => contact.type === 'current') ?? legacyContactDescriptor('current', igsn?.current_archive_contact);
    const originalContact =
        contacts.find((contact) => contact.type === 'original') ?? legacyContactDescriptor('original', igsn?.original_archive_contact);

    const contactValue = (contact: LandingPageRepositoryContact | null) =>
        contact && (contact.has_email || normalizeIgsnDisplayValue(contact.label)) ? (
            <RepositoryContact contact={contact} datasetTitle={datasetTitle} />
        ) : null;
    return {
        current_repository: igsn?.current_archive ?? null,
        current_repository_contact: contactValue(currentContact),
        original_repository: igsn?.original_archive ?? null,
        original_repository_contact: contactValue(originalContact),
        sample_access: igsn?.sample_access ?? null,
    };
}

function methodRows(igsn: LandingPageIgsnMetadata | null | undefined) {
    const rows: MetadataRow[] = [];
    const seen = new Set<string>();

    for (const method of igsn?.methods ?? []) {
        const value = normalizeIgsnDisplayValue(method.value);
        if (!value) continue;
        const label = method.scheme?.trim() || 'Method';
        const key = `${label.toLowerCase()}|${value.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({ key, label, value });
    }

    return rows;
}

function generalValues({ igsn_metadata: igsn, dates = [] }: Partial<LandingPageResource>) {
    const releaseDate = pickDateString(findDateByType(dates, 'Available'));

    let parentNode: ReactNode = null;
    const parentIgsn = normalizeIgsnDisplayValue(igsn?.parent?.igsn);
    if (parentIgsn) {
        parentNode = igsn?.parent?.landing_page ? (
            <a href={igsn.parent.landing_page.public_url} className="text-gfz-primary underline hover:no-underline dark:text-blue-400">
                {parentIgsn}
            </a>
        ) : (
            parentIgsn
        );
    }

    const trimmedPurpose = normalizeIgsnDisplayValue(igsn?.sample_purpose);
    const purpose = trimmedPurpose ? <span className="whitespace-pre-line">{trimmedPurpose}</span> : null;
    const requests = (igsn?.sample_requests ?? []).map(normalizeIgsnDisplayValue).filter(Boolean).join('; ');
    const requestedBy = (igsn?.sampled_by ?? []).map(normalizeIgsnDisplayValue).filter(Boolean).join('; ');

    return {
        project: igsn?.user_code ?? null,
        campaign: igsn?.cruise_field_program ?? null,
        sample_type: igsn?.sample_type ?? null,
        sample_name: igsn?.name ?? null,
        igsn: igsn?.igsn ?? null,
        parent_igsn: parentNode,
        request: requests,
        sampled_by: requestedBy,
        purpose: purpose,
        release_date: releaseDate,
    };
}

const dedup = <T,>(values: T[]): T[] => Array.from(new Set(values));

interface MeasurementRange {
    start: string | null;
    end: string | null;
    unit: string | null;
    end_unit: string | null;
}

const formatRange = (range: MeasurementRange): string | null => {
    const start = normalizeIgsnDisplayValue(range.start);
    const end = normalizeIgsnDisplayValue(range.end);
    if (!start && !end) return null;

    const startValue = start ? trimIgsnNumber(start) : null;
    const endValue = end ? trimIgsnNumber(end) : null;
    const startUnit = normalizeIgsnDisplayValue(range.unit);
    const endUnit = normalizeIgsnDisplayValue(range.end_unit) ?? startUnit;
    if (startValue && endValue && startUnit === endUnit) {
        return `${startValue} – ${endValue}${startUnit ? ` ${startUnit}` : ''}`;
    }

    const startLabel = startValue ? `${startValue}${startUnit ? ` ${startUnit}` : ''}` : null;
    const endLabel = endValue ? `${endValue}${endUnit ? ` ${endUnit}` : ''}` : null;
    return startLabel && endLabel ? `${startLabel} – ${endLabel}` : (startLabel ?? endLabel);
};

function acquisitionValues({
    igsn_metadata: igsn,
    igsn_classifications: classifications = [],
    contributors = [],
    funding_references: fundingReferences = [],
    dates = [],
}: Partial<LandingPageResource>) {
    const classification = dedup(
        classifications
            .map((classification) => classification.value)
            .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
            .map((value) => value.trim()),
    ).join(', ');

    const descriptionGroups = (igsn?.description_groups ?? [])
        .map((group) => ({ ...group, entries: group.entries.filter((entry) => normalizeIgsnDisplayValue(entry.value)) }))
        .filter((group) => group.entries.length > 0);
    if (!descriptionGroups.length) {
        const legacy = uniqueIgsnDisplayValues(igsn?.material_descriptions ?? []);
        if (legacy.length) descriptionGroups.push({ entries: legacy.map((value) => ({ value, scheme: null })) });
    }

    const geologicalUnits = dedup((igsn?.geological_units ?? []).map((unit) => unit.value.trim()).filter(Boolean)).join(', ');
    const geologicalAges = dedup((igsn?.geological_ages ?? []).map((age) => age.value.trim()).filter(Boolean)).join(', ');
    const rockTypes = dedup((igsn?.field_names ?? []).map((value) => value.trim()).filter(Boolean)).join(', ');
    const classificationComments = dedup((igsn?.classification_comments ?? []).map((value) => value.trim()).filter(Boolean)).join('; ');
    const ageRanges = (igsn?.age_ranges ?? [])
        .map(formatRange)
        .filter((value): value is string => value !== null)
        .join('; ');
    const launchPlatforms = uniqueIgsnDisplayValues(igsn?.launch_platform_names ?? []).join('; ');
    const launchTypes = uniqueIgsnDisplayValues(igsn?.launch_type_names ?? []).join('; ');
    const navigationTypes = uniqueIgsnDisplayValues(igsn?.navigation_types ?? []).join('; ');
    const sizes = (igsn?.sizes ?? [])
        .map((size) => {
            const value = normalizeIgsnDisplayValue(size.numeric_value);
            if (!value) return null;
            const type = size.type ? size.type.charAt(0).toUpperCase() + size.type.slice(1) : 'Size';
            const unit = normalizeIgsnDisplayValue(size.unit);
            return `${type}: ${trimIgsnNumber(value)}${unit ? ` ${unit}` : ''}`;
        })
        .filter(Boolean)
        .join('; ');

    const drilling = buildIgsnDrillingMetadata(igsn, contributors, fundingReferences, dates);
    const material = igsn?.material === 'NotApplicable' ? 'Not applicable' : normalizeIgsnDisplayValue(igsn?.material);
    const materialLabel = material ?? 'Material';

    return {
        classificationLabel: `${materialLabel} Classification`,
        description_groups: descriptionGroups,
        material,
        classification,
        rock_type: rockTypes,
        classification_comments: classificationComments,
        geological_age: geologicalAges,
        age_range: ageRanges,
        geological_unit: geologicalUnits,
        minimum_depth: igsn?.depth_min,
        maximum_depth: igsn?.depth_max,
        depth_scale: igsn?.depth_scale,
        sizes,
        launch_platform: launchPlatforms,
        launch_type: launchTypes,
        navigation_type: navigationTypes,
        collection_method: drilling.collectionMethod,
        collection_method_description: drilling.collectionMethodDescription ? (
            <span className="whitespace-pre-line">{drilling.collectionMethodDescription}</span>
        ) : null,
        total_length: drilling.totalLength,
        comments: drilling.comments ? <span className="whitespace-pre-line">{drilling.comments}</span> : null,
        platform_type: drilling.platformType,
        platform_name: drilling.platformName,
        platform_description: drilling.platformDescription,
        operator: drilling.operators,
        funding_agency: drilling.fundingAgencies,
        chief_scientist: drilling.chiefScientists,
        sampling_date: drilling.samplingDate,
        start_date: drilling.startDate,
        end_date: drilling.endDate,
    };
}

// Build once, independently of which source cards are visible.
export function buildIgsnFieldValues(resource: Partial<LandingPageResource>, datasetTitle: string) {
    const values = {
        hasMetadata: resource.igsn_metadata != null,
        ...generalValues(resource),
        ...acquisitionValues(resource),
        ...repositoryValues(resource.igsn_metadata, datasetTitle),
        ...locationValues(resource.geo_locations ?? [], resource.igsn_metadata),
        method_entries: methodRows(resource.igsn_metadata),
    } satisfies Record<IgsnField | 'classificationLabel' | 'hasMetadata', unknown>;
    return values;
}

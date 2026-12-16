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
    const contact = value?.trim();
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
        contact ? <RepositoryContact contact={contact} datasetTitle={datasetTitle} /> : null;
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
        const value = method.value?.trim();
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
    if (igsn?.parent?.igsn) {
        parentNode = igsn.parent.landing_page ? (
            <a href={igsn.parent.landing_page.public_url} className="text-gfz-primary underline hover:no-underline dark:text-blue-400">
                {igsn.parent.igsn}
            </a>
        ) : (
            igsn.parent.igsn
        );
    }

    const trimmedPurpose = igsn?.sample_purpose?.trim();
    const purpose = trimmedPurpose ? <span className="whitespace-pre-line">{trimmedPurpose}</span> : null;
    const requests =
        (igsn?.sample_requests ?? [])
            .map((value) => value.trim())
            .filter(Boolean)
            .join('; ') || null;
    const requestedBy =
        (igsn?.sampled_by ?? [])
            .map((value) => value.trim())
            .filter(Boolean)
            .join('; ') || null;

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

const mergeUniqueText = (values: Array<string | null | undefined>): string[] => {
    const unique = new Map<string, string>();

    values.forEach((value) => {
        const trimmed = value?.trim();
        if (trimmed) {
            const key = trimmed.toLowerCase();
            if (!unique.has(key)) {
                unique.set(key, trimmed);
            }
        }
    });

    return Array.from(unique.values());
};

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

    const descriptionGroups =
        igsn?.description_groups && igsn.description_groups.length > 0
            ? igsn.description_groups
            : igsn?.material_descriptions?.length
              ? [{ entries: mergeUniqueText(igsn.material_descriptions).map((value) => ({ value, scheme: null })) }]
              : [];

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
            const type = size.type ? size.type.charAt(0).toUpperCase() + size.type.slice(1) : 'Size';
            const numericValue = size.numeric_value?.includes('.') ? size.numeric_value.replace(/0+$/, '').replace(/\.$/, '') : size.numeric_value;
            return `${type}: ${numericValue ?? ''}${size.unit ? ` ${size.unit}` : ''}`.trim();
        })
        .join('; ');

    const drilling = buildIgsnDrillingMetadata(igsn, contributors, fundingReferences, dates);
    const material = igsn?.material === 'NotApplicable' ? 'Not applicable' : igsn?.material?.trim() || null;
    const materialLabel = material ?? 'Material';
    const missingValue = igsn ? 'N/A' : null;
    const valueOrMissing = (value: ReactNode): ReactNode => value ?? missingValue;

    return {
        classificationLabel: `${materialLabel} Classification`,
        description_groups: descriptionGroups,
        material: valueOrMissing(material),
        classification: valueOrMissing(classification || null),
        rock_type: valueOrMissing(rockTypes || null),
        classification_comments: valueOrMissing(classificationComments || null),
        geological_age: valueOrMissing(geologicalAges || null),
        age_range: valueOrMissing(ageRanges || null),
        geological_unit: valueOrMissing(geologicalUnits || null),
        minimum_depth: valueOrMissing(igsn?.depth_min ?? null),
        maximum_depth: valueOrMissing(igsn?.depth_max ?? null),
        depth_scale: valueOrMissing(igsn?.depth_scale ?? null),
        sizes: valueOrMissing(sizes || null),
        launch_platform: valueOrMissing(launchPlatforms || null),
        launch_type: valueOrMissing(launchTypes || null),
        navigation_type: valueOrMissing(navigationTypes || null),
        collection_method: valueOrMissing(drilling.collectionMethod),
        collection_method_description: valueOrMissing(drilling.collectionMethodDescription),
        total_length: valueOrMissing(drilling.totalLength),
        comments: valueOrMissing(drilling.comments ? <span className="whitespace-pre-line">{drilling.comments}</span> : null),
        platform_type: valueOrMissing(drilling.platformType),
        platform_name: valueOrMissing(drilling.platformName),
        platform_description: valueOrMissing(drilling.platformDescription),
        operator: valueOrMissing(drilling.operators),
        funding_agency: valueOrMissing(drilling.fundingAgencies),
        chief_scientist: valueOrMissing(drilling.chiefScientists),
        sampling_date: valueOrMissing(drilling.samplingDate),
        start_date: valueOrMissing(drilling.startDate),
        end_date: valueOrMissing(drilling.endDate),
    };
}

// Build once, independently of which source cards are visible.
export function buildIgsnFieldValues(resource: Partial<LandingPageResource>, datasetTitle: string) {
    const values = {
        ...generalValues(resource),
        ...acquisitionValues(resource),
        ...repositoryValues(resource.igsn_metadata, datasetTitle),
        ...locationValues(resource.geo_locations ?? [], resource.igsn_metadata),
        method_entries: methodRows(resource.igsn_metadata),
    } satisfies Record<IgsnField | 'classificationLabel', unknown>;
    return values;
}

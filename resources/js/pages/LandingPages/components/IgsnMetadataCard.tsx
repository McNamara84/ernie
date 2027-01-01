import type { IgsnField, IgsnFieldCard } from '@/types/landing-page';

import { normalizeIgsnDisplayValue } from '../lib/igsn-drilling';
import { FIELD_LABELS } from '../lib/igsn-fields';
import { IGSN_SECTION_LABELS } from '../lib/section-catalog';
import type { buildIgsnFieldValues } from './igsn-field-values';
import { IgsnDescriptionGroups } from './IgsnDescriptionGroups';
import { LandingPageCard } from './LandingPageCard';
import { hasVisibleMetadataRows, MetadataList, type MetadataRow } from './MetadataList';

interface IgsnMetadataCardProps {
    card: IgsnFieldCard;
    heading?: string;
    fields: IgsnField[];
    values: ReturnType<typeof buildIgsnFieldValues>;
    /** Show N/A for fields without a value instead of leaving them out. */
    showMissing?: boolean;
}

export function IgsnMetadataCard({ card, fields, values, heading, showMissing = true }: IgsnMetadataCardProps) {
    // Split around the only grouped block to keep its separators and shared columns.
    const before: MetadataRow[] = [];
    const after: MetadataRow[] = [];
    const groups = fields.includes('description_groups') ? values.description_groups : [];
    const missing = showMissing && values.hasMetadata ? 'N/A' : null;
    let rows = before;
    for (const id of fields) {
        if (id === 'description_groups' && groups.length) {
            rows = after;
        } else if (id === 'method_entries' && values.method_entries.length) {
            rows.push(...values.method_entries);
        } else {
            const label = id === 'classification' ? values.classificationLabel : FIELD_LABELS[id];
            const value = id === 'description_groups' || id === 'method_entries' ? null : values[id];
            const display = typeof value === 'string' ? normalizeIgsnDisplayValue(value) : value;
            rows.push({ key: id, label, value: display ?? missing });
        }
    }

    const hasGroups = groups.length > 0;
    if (!hasGroups && !hasVisibleMetadataRows(before) && !hasVisibleMetadataRows(after)) return null;

    const id = 'heading-' + card.replaceAll('_', '-');
    const title = heading ?? (card === 'igsn_methods' ? 'Methods' : IGSN_SECTION_LABELS[card]);
    return (
        <LandingPageCard aria-labelledby={id} data-testid={card === 'location' ? 'geolocation-section' : undefined}>
            <h2 id={id} className="mb-4 text-lg font-semibold text-gray-900 dark:text-gray-100">
                {title}
            </h2>
            {card === 'acquisition' || hasGroups ? (
                <div data-slot={card + '-metadata-grid'} className="grid grid-cols-[fit-content(12rem)_minmax(0,1fr)] gap-x-4 gap-y-3">
                    <MetadataList rows={before} subgrid />
                    <IgsnDescriptionGroups groups={groups} subgrid />
                    <MetadataList rows={after} subgrid />
                </div>
            ) : (
                <MetadataList rows={[...before, ...after]} />
            )}
        </LandingPageCard>
    );
}

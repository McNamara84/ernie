import type { IgsnField, IgsnFieldCard } from '@/types/landing-page';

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
}

export function IgsnMetadataCard({ card, fields, values, heading }: IgsnMetadataCardProps) {
    // Split around the only grouped block to keep its separators and shared columns.
    const before: MetadataRow[] = [];
    const after: MetadataRow[] = [];
    let rows = before;
    for (const id of fields) {
        if (id === 'description_groups') {
            rows = after;
        } else if (id === 'method_entries') {
            rows.push(...values.method_entries);
        } else {
            rows.push({ key: id, label: id === 'classification' ? values.classificationLabel : FIELD_LABELS[id], value: values[id] });
        }
    }

    const groups = rows === after ? values.description_groups : [];
    const hasGroups = groups.some((group) => group.entries.some((entry) => entry.value.trim() !== ''));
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

import catalog from '@data/igsn-landing-page-fields.json';

import type { IgsnField, IgsnFieldCard, IgsnFieldLayout } from '@/types/landing-page';

export const FIELD_CARDS = Object.keys(catalog) as IgsnFieldCard[];
export const FIELD_LABELS = Object.fromEntries(Object.values(catalog).flatMap(Object.entries)) as Record<IgsnField, string>;
export const DEFAULT_FIELD_LAYOUT = Object.fromEntries(FIELD_CARDS.map((card) => [card, Object.keys(catalog[card])])) as IgsnFieldLayout;

/** Position is zero-based in the destination after removing the dragged field. */
export function moveField(
    layout: IgsnFieldLayout,
    field: IgsnField,
    target: IgsnFieldCard,
    position: number,
    hidden: readonly string[],
): IgsnFieldLayout {
    const source = FIELD_CARDS.find((card) => layout[card].includes(field));
    if (!source || hidden.includes(target)) return layout;
    const destination = layout[target].filter((id) => id !== field);
    if (
        !Number.isInteger(position) ||
        position < 0 ||
        position > destination.length ||
        (source === target && layout[source].indexOf(field) === position)
    ) {
        return layout;
    }
    destination.splice(position, 0, field);
    return { ...layout, [source]: layout[source].filter((id) => id !== field), [target]: destination };
}

export function blockedDestination(saved: IgsnFieldLayout, draft: IgsnFieldLayout, hidden: readonly string[]) {
    return FIELD_CARDS.find((card) => {
        if (!hidden.includes(card)) return false;
        const remaining = saved[card].filter((field) => draft[card].includes(field));
        return remaining.length !== draft[card].length || remaining.some((field, i) => field !== draft[card][i]);
    });
}

export function sameLayout(left: IgsnFieldLayout, right: IgsnFieldLayout) {
    return FIELD_CARDS.every((card) => left[card].length === right[card].length && left[card].every((field, index) => field === right[card][index]));
}

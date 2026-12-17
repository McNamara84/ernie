import type { RelatedIdentifier, RelatedIdentifierFormData } from '@/types';

export interface UrlLabelOccurrence {
    id: number;
    resourceId: number;
    resourceTitle: string;
    identifier: string;
    relationType: string;
    label: string | null;
    token: string | null;
}

export interface ReviewedImportRow extends RelatedIdentifierFormData {
    review?: { clientId?: string; targets: UrlLabelOccurrence[] };
}

/** Editor identity is separate from both storage IDs and editable identifiers. */
export interface RelatedWorkEditorEntry {
    clientId: string;
    data: RelatedIdentifier;
    labelTargets?: { id: number; token: string }[];
}

export function matchesUrlRelation(
    card: RelatedIdentifier | undefined,
    row: Pick<UrlLabelOccurrence, 'identifier' | 'relationType'>,
): card is RelatedIdentifier {
    return card?.identifier_type === 'URL' && card.identifier.trim() === row.identifier.trim() && card.relation_type === row.relationType;
}

export function createRelatedWorkEditorEntry(data: RelatedIdentifier): RelatedWorkEditorEntry {
    return { clientId: crypto.randomUUID(), data };
}

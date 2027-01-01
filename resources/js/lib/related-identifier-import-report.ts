import { formatNumber } from '@/lib/format';
import type { NotImportedRelatedIdentifier, RelatedIdentifierImportReport } from '@/types/upload';

/** What a curator has to know about the related identifiers of an uploaded file. */
export interface RelatedIdentifierReport {
    withoutType: number;
    notImported: NotImportedRelatedIdentifier[];
}

/** Null when every related identifier was imported completely. */
export function relatedIdentifierReport(response: RelatedIdentifierImportReport): RelatedIdentifierReport | null {
    const withoutType = response.relatedIdentifiersWithoutType ?? 0;
    const notImported = response.relatedIdentifiersNotImported ?? [];

    return withoutType > 0 || notImported.length > 0 ? { withoutType, notImported } : null;
}

export function withoutTypeMessage(count: number): string {
    return count === 1
        ? '1 related identifier has no recognized type. It was imported as incomplete. Choose its type under Related Work.'
        : `${formatNumber(count)} related identifiers have no recognized type. They were imported as incomplete. Choose their types under Related Work.`;
}

export function notImportedTitle(count: number): string {
    return count === 1 ? '1 related identifier was not imported' : `${formatNumber(count)} related identifiers were not imported`;
}

export function notImportedEntryText({ entry, identifier, reason }: NotImportedRelatedIdentifier): string {
    return `Entry ${entry}${identifier === '' ? '' : ` (${identifier})`}: ${reason}`;
}

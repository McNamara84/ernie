import { FUNDER_IDENTIFIER_TYPES, type FunderIdentifierType } from './types';

/**
 * Detects the funderIdentifierType of an identifier, the same way as the backend
 * (`App\Support\FunderIdentifierTypeDetector`). Legacy funding references were
 * stored without a type; Validate infers it before checking the check digits.
 */
export function detectFunderIdentifierType(identifier: string | null | undefined): FunderIdentifierType | null {
    const trimmed = identifier?.trim() ?? '';

    if (trimmed === '') return null;

    const normalized = trimmed
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '');

    if (normalized.includes('ror.org/')) return FUNDER_IDENTIFIER_TYPES.ROR;
    if (/doi\.org\/10\.13039\//.test(normalized)) return FUNDER_IDENTIFIER_TYPES.CROSSREF;
    if (normalized.includes('isni.org') || /^[0-9]{15}[0-9X]$/i.test(trimmed.replace(/[\s-]/g, ''))) return FUNDER_IDENTIFIER_TYPES.ISNI;
    if (normalized.includes('grid.ac')) return FUNDER_IDENTIFIER_TYPES.GRID;

    return FUNDER_IDENTIFIER_TYPES.OTHER;
}

/** The stored type, or the detected one when the type is missing. */
export function effectiveFunderIdentifierType(type: string | null | undefined, identifier: string | null | undefined): string | null {
    const storedType = type?.trim() ?? '';

    return storedType !== '' ? storedType : detectFunderIdentifierType(identifier);
}

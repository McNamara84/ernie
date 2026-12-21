import { FUNDER_IDENTIFIER_TYPES, type FunderIdentifierType } from './types';

/**
 * Detects the funderIdentifierType of an identifier like the backend
 * (`App\Support\FunderIdentifierTypeDetector`). Legacy funding references were
 * stored without a type; Validate infers it before checking the check digits.
 *
 * Unlike the backend detector, the host must start the identifier (after an
 * optional scheme and "www."), so "example.org/?u=isni.org/…" is not an ISNI.
 * The backend may label such a value ROR or ISNI, but `IdentifierCore` only reads
 * check digits after a leading registry host and reports it as unchecked, so
 * Validate never rejects a value that gets no warning here. Every ID that these
 * registries issue starts with their host, so both sides agree on real IDs.
 */
export function detectFunderIdentifierType(identifier: string | null | undefined): FunderIdentifierType | null {
    const trimmed = identifier?.trim() ?? '';

    if (trimmed === '') return null;

    const normalized = trimmed
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '');

    if (/^ror\.org\//.test(normalized)) return FUNDER_IDENTIFIER_TYPES.ROR;
    if (/^doi\.org\/10\.13039\//.test(normalized)) return FUNDER_IDENTIFIER_TYPES.CROSSREF;
    if (/^isni\.org(?:\/|$)/.test(normalized) || /^[0-9]{15}[0-9X]$/i.test(trimmed.replace(/[\s-]/g, ''))) return FUNDER_IDENTIFIER_TYPES.ISNI;
    if (/^grid\.ac(?:\/|$)/.test(normalized)) return FUNDER_IDENTIFIER_TYPES.GRID;

    return FUNDER_IDENTIFIER_TYPES.OTHER;
}

/** The stored type, or the detected one when the type is missing. */
export function effectiveFunderIdentifierType(type: string | null | undefined, identifier: string | null | undefined): string | null {
    const storedType = type?.trim() ?? '';

    return storedType !== '' ? storedType : detectFunderIdentifierType(identifier);
}

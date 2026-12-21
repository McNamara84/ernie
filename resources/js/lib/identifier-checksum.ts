/**
 * Client for ERNIE's internal identifier check digit endpoint.
 *
 * The check digit math lives on the server only (php-stdnum behind the
 * `IdentifierChecksum` adapter). This module decides which values are sent,
 * batches them and maps the answers back to the caller's input order.
 */
import checksumTypeList from '@data/identifier-checksum-types.json';

import { getMetaCsrfToken, getXsrfTokenFromCookie } from '@/lib/csrf-token';

/** Identifier types and name identifier schemes whose check digits the server verifies. */
export const CHECKSUM_TYPES: readonly string[] = Object.freeze([...checksumTypeList]);

export const IDENTIFIER_CHECKSUM_ENDPOINT = '/api/identifiers/check';

/** Largest number of items the endpoint accepts in one request. */
export const IDENTIFIER_CHECKSUM_BATCH_SIZE = 500;

/** Longest value the endpoint accepts; longer values are never sent. */
export const IDENTIFIER_CHECKSUM_MAX_LENGTH = 2183;

export const CHECKSUM_REQUEST_FAILED_MESSAGE = 'Could not verify the check digit';

export const CHECKSUM_DRAFT_HINT = 'Save Draft keeps this value, but Validate rejects it.';

export type IdentifierChecksumStatus = 'valid' | 'invalid' | 'unchecked';

export interface IdentifierChecksumInput {
    type: string | null | undefined;
    value: string | null | undefined;
}

export interface IdentifierChecksumItem {
    type: string;
    value: string;
}

export interface IdentifierChecksumResult {
    type: string;
    status: IdentifierChecksumStatus;
    core: string | null;
    message: string | null;
}

export interface CheckIdentifiersOptions {
    signal?: AbortSignal;
}

/** Raised when the endpoint cannot be reached or answers with an error. Aborts are rethrown unchanged. */
export class IdentifierChecksumError extends Error {
    readonly status: number | null;

    constructor(message: string, status: number | null = null, options?: { cause?: unknown }) {
        super(message, options);
        this.name = 'IdentifierChecksumError';
        this.status = status;
    }
}

const canonicalTypes = new Map(CHECKSUM_TYPES.map((type) => [type.toUpperCase(), type]));

/** Return the canonical spelling of a supported type, matching case-insensitively, or null. */
export function canonicalChecksumType(type: string | null | undefined): string | null {
    if (typeof type !== 'string') return null;

    return canonicalTypes.get(type.trim().toUpperCase()) ?? null;
}

export function supportsChecksum(type: string | null | undefined): boolean {
    return canonicalChecksumType(type) !== null;
}

/** Reduce an input to the item the endpoint accepts, or null when it must not be sent. */
export function prepareChecksumItem(type: string | null | undefined, value: string | null | undefined): IdentifierChecksumItem | null {
    const canonicalType = canonicalChecksumType(type);
    const trimmed = typeof value === 'string' ? value.trim() : '';

    if (canonicalType === null || trimmed === '' || Array.from(trimmed).length > IDENTIFIER_CHECKSUM_MAX_LENGTH) {
        return null;
    }

    return { type: canonicalType, value: trimmed };
}

/** Stable key for memoising results by type and value. Null for values that are never checked. */
export function identifierChecksumKey(type: string | null | undefined, value: string | null | undefined): string | null {
    const item = prepareChecksumItem(type, value);

    return item === null ? null : itemKey(item);
}

function itemKey(item: IdentifierChecksumItem): string {
    return JSON.stringify([item.type, item.value]);
}

export function fallbackChecksumMessage(type: string): string {
    return `The ${type} check digit is wrong. Please verify the ${type}.`;
}

/** Warning shown in the editor, where drafts may keep the value but the final save rejects it. */
export function buildChecksumWarning(message: string): string {
    return `${message} ${CHECKSUM_DRAFT_HINT}`;
}

export function isAbortError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

const RESULT_CACHE_LIMIT = 1000;
const resultCache = new Map<string, IdentifierChecksumResult>();

/** Server results are deterministic per type and value, so every caller may reuse them. */
export function readCachedChecksum(key: string): IdentifierChecksumResult | undefined {
    return resultCache.get(key);
}

function cacheChecksumResult(key: string, result: IdentifierChecksumResult): void {
    if (!resultCache.has(key) && resultCache.size >= RESULT_CACHE_LIMIT) {
        const oldest = resultCache.keys().next().value;
        if (oldest !== undefined) resultCache.delete(oldest);
    }
    resultCache.set(key, result);
}

export function clearIdentifierChecksumCache(): void {
    resultCache.clear();
}

function uncheckedResult(type: string): IdentifierChecksumResult {
    return { type, status: 'unchecked', core: null, message: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A missing or malformed entry cannot prove anything, so it is treated like `unchecked`. */
function parseResult(item: IdentifierChecksumItem, raw: unknown): IdentifierChecksumResult {
    if (!isRecord(raw)) return uncheckedResult(item.type);

    const status: IdentifierChecksumStatus = raw.status === 'valid' || raw.status === 'invalid' ? raw.status : 'unchecked';
    const core = typeof raw.core === 'string' && raw.core !== '' ? raw.core : null;
    const serverMessage = typeof raw.message === 'string' ? raw.message.trim() : '';

    return {
        type: item.type,
        status,
        core,
        message: status === 'invalid' ? serverMessage || fallbackChecksumMessage(item.type) : null,
    };
}

function requestHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        'X-CSRF-TOKEN': getMetaCsrfToken() ?? '',
    };
    const cookieToken = getXsrfTokenFromCookie();
    if (cookieToken) headers['X-XSRF-TOKEN'] = cookieToken;

    return headers;
}

async function postChunk(items: IdentifierChecksumItem[], signal: AbortSignal | undefined): Promise<IdentifierChecksumResult[]> {
    let response: Response;
    try {
        response = await fetch(IDENTIFIER_CHECKSUM_ENDPOINT, {
            method: 'POST',
            headers: requestHeaders(),
            credentials: 'same-origin',
            body: JSON.stringify({ items }),
            signal,
        });
    } catch (error) {
        if (isAbortError(error)) throw error;
        throw new IdentifierChecksumError(CHECKSUM_REQUEST_FAILED_MESSAGE, null, { cause: error });
    }

    if (!response.ok) {
        throw new IdentifierChecksumError(`Identifier check failed with status ${response.status}`, response.status);
    }

    let payload: unknown;
    try {
        payload = await response.json();
    } catch (error) {
        if (isAbortError(error)) throw error;
        throw new IdentifierChecksumError('The identifier check returned an unreadable response', response.status, { cause: error });
    }

    if (!isRecord(payload) || !Array.isArray(payload.results)) {
        throw new IdentifierChecksumError('The identifier check returned an unexpected response', response.status);
    }

    const results = payload.results;

    return items.map((item, index) => parseResult(item, results[index]));
}

/**
 * Check identifiers on the server and return one result per input, in input order.
 *
 * Unsupported types, empty values and over-long values are answered locally as
 * `unchecked` and never sent. Values already in the shared result cache are
 * answered from it, so re-checking (e.g. importing the same CSV again) sends
 * only new values. Duplicates are sent once. Inputs beyond
 * {@link IDENTIFIER_CHECKSUM_BATCH_SIZE} unique items are sent in consecutive
 * requests. Network and HTTP failures throw {@link IdentifierChecksumError};
 * an abort rethrows the original `AbortError`.
 */
export async function checkIdentifiers(
    items: readonly IdentifierChecksumInput[],
    { signal }: CheckIdentifiersOptions = {},
): Promise<IdentifierChecksumResult[]> {
    const results = items.map((item) => uncheckedResult(canonicalChecksumType(item.type) ?? String(item.type ?? '')));
    const unique = new Map<string, { item: IdentifierChecksumItem; indexes: number[] }>();

    items.forEach((input, index) => {
        const item = prepareChecksumItem(input.type, input.value);
        if (item === null) return;

        const key = itemKey(item);
        const cached = resultCache.get(key);
        if (cached) {
            results[index] = cached;
            return;
        }

        const entry = unique.get(key);
        if (entry) entry.indexes.push(index);
        else unique.set(key, { item, indexes: [index] });
    });

    const entries = [...unique.entries()];

    for (let offset = 0; offset < entries.length; offset += IDENTIFIER_CHECKSUM_BATCH_SIZE) {
        const chunk = entries.slice(offset, offset + IDENTIFIER_CHECKSUM_BATCH_SIZE);
        const chunkResults = await postChunk(
            chunk.map(([, entry]) => entry.item),
            signal,
        );

        chunk.forEach(([key, entry], index) => {
            const result = chunkResults[index];
            cacheChecksumResult(key, result);
            entry.indexes.forEach((inputIndex) => {
                results[inputIndex] = result;
            });
        });
    }

    return results;
}

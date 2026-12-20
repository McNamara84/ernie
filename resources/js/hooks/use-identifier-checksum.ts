import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
    buildChecksumWarning,
    checkIdentifiers,
    CHECKSUM_REQUEST_FAILED_MESSAGE,
    type IdentifierChecksumInput,
    type IdentifierChecksumItem,
    identifierChecksumKey,
    type IdentifierChecksumResult,
    isAbortError,
    readCachedChecksum,
} from '@/lib/identifier-checksum';

export type IdentifierChecksumUiStatus = 'idle' | 'checking' | 'valid' | 'invalid' | 'unchecked' | 'error';

export interface IdentifierChecksumState {
    status: IdentifierChecksumUiStatus;
    message?: string;
}

export interface UseIdentifierChecksumOptions {
    /** Delay before a changed value is sent. Defaults to 500 ms. */
    debounceMs?: number;
    enabled?: boolean;
}

export const DEFAULT_CHECKSUM_DEBOUNCE_MS = 500;

const IDLE_STATE: IdentifierChecksumState = Object.freeze({ status: 'idle' });
const CHECKING_STATE: IdentifierChecksumState = Object.freeze({ status: 'checking' });
const VALID_STATE: IdentifierChecksumState = Object.freeze({ status: 'valid' });
const UNCHECKED_STATE: IdentifierChecksumState = Object.freeze({ status: 'unchecked' });
const ERROR_STATE: IdentifierChecksumState = Object.freeze({ status: 'error', message: CHECKSUM_REQUEST_FAILED_MESSAGE });
const EMPTY_STATES: ReadonlyMap<string, IdentifierChecksumState> = new Map();

export function checksumStateFromResult(result: IdentifierChecksumResult): IdentifierChecksumState {
    if (result.status === 'invalid') return { status: 'invalid', message: result.message ?? undefined };

    return result.status === 'valid' ? VALID_STATE : UNCHECKED_STATE;
}

/**
 * Text to show next to a field, or null when nothing needs attention.
 *
 * Editor sections pass `draftHint: true` because drafts keep the value and
 * only the final save rejects it. Forms that save straight to the server use
 * the plain server message.
 */
export function checksumWarningText(state: IdentifierChecksumState, { draftHint = false }: { draftHint?: boolean } = {}): string | null {
    if (state.status === 'error') return CHECKSUM_REQUEST_FAILED_MESSAGE;
    if (state.status !== 'invalid' || !state.message) return null;

    return draftHint ? buildChecksumWarning(state.message) : state.message;
}

function itemFromKey(key: string): IdentifierChecksumItem {
    const [type, value] = JSON.parse(key) as [string, string];

    return { type, value };
}

/** A cached server result wins over an older local request failure. */
function stateForKey(key: string | null, settled: IdentifierChecksumState | undefined): IdentifierChecksumState {
    if (key === null) return IDLE_STATE;

    const cached = readCachedChecksum(key);

    return cached ? checksumStateFromResult(cached) : (settled ?? CHECKING_STATE);
}

/**
 * Check one identifier while the user edits it.
 *
 * Unsupported types and empty values stay `idle` without a request. A changed
 * value is sent after the debounce delay, and the request for the previous
 * value is aborted. Results are shared through the module cache, so a value
 * that was already checked is answered without a request.
 */
export function useIdentifierChecksum(
    type: string | null | undefined,
    value: string | null | undefined,
    { debounceMs = DEFAULT_CHECKSUM_DEBOUNCE_MS, enabled = true }: UseIdentifierChecksumOptions = {},
): IdentifierChecksumState {
    const key = enabled ? identifierChecksumKey(type, value) : null;
    const [settled, setSettled] = useState<{ key: string; state: IdentifierChecksumState } | null>(null);

    useEffect(() => {
        if (key === null || readCachedChecksum(key)) return;

        const controller = new AbortController();
        const timer = setTimeout(() => {
            checkIdentifiers([itemFromKey(key)], { signal: controller.signal })
                .then(([result]) => setSettled({ key, state: checksumStateFromResult(result) }))
                .catch((error: unknown) => {
                    if (controller.signal.aborted || isAbortError(error)) return;
                    setSettled({ key, state: ERROR_STATE });
                });
        }, debounceMs);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [key, debounceMs]);

    return stateForKey(key, settled?.key === key ? settled.state : undefined);
}

export type IdentifierChecksumLookup = (type: string | null | undefined, value: string | null | undefined) => IdentifierChecksumState;

/**
 * Check many identifiers with one request per change of the checked set.
 *
 * Only type/value pairs without a cached result and without a request in
 * flight are sent, so unchanged entries are never requested again. Returns a
 * lookup that answers the current state for any type/value pair.
 */
export function useIdentifierChecksumBatch(
    items: readonly IdentifierChecksumInput[],
    { debounceMs = DEFAULT_CHECKSUM_DEBOUNCE_MS, enabled = true }: UseIdentifierChecksumOptions = {},
): IdentifierChecksumLookup {
    const signature = useMemo(() => {
        if (!enabled) return '';
        const keys = new Set<string>();
        for (const item of items) {
            const key = identifierChecksumKey(item.type, item.value);
            if (key !== null) keys.add(key);
        }

        return keys.size === 0 ? '' : JSON.stringify([...keys].sort());
    }, [items, enabled]);
    const [settled, setSettled] = useState<ReadonlyMap<string, IdentifierChecksumState>>(EMPTY_STATES);
    const pendingKeys = useRef(new Set<string>());
    const controllers = useRef(new Set<AbortController>());

    useEffect(() => {
        const active = controllers.current;

        return () => active.forEach((controller) => controller.abort());
    }, []);

    useEffect(() => {
        if (signature === '') return;

        const keys = JSON.parse(signature) as string[];
        const missing = keys.filter((key) => !readCachedChecksum(key) && !pendingKeys.current.has(key));
        if (missing.length === 0) return;

        const timer = setTimeout(() => {
            const controller = new AbortController();
            const settle = (states: (key: string, index: number) => IdentifierChecksumState) =>
                setSettled((current) => {
                    const next = new Map(current);
                    missing.forEach((key, index) => next.set(key, states(key, index)));
                    return next;
                });

            controllers.current.add(controller);
            missing.forEach((key) => pendingKeys.current.add(key));

            checkIdentifiers(missing.map(itemFromKey), { signal: controller.signal })
                .then((results) => settle((_key, index) => checksumStateFromResult(results[index])))
                .catch((error: unknown) => {
                    if (controller.signal.aborted || isAbortError(error)) return;
                    settle(() => ERROR_STATE);
                })
                .finally(() => {
                    missing.forEach((key) => pendingKeys.current.delete(key));
                    controllers.current.delete(controller);
                });
        }, debounceMs);

        return () => clearTimeout(timer);
    }, [signature, debounceMs]);

    return useCallback(
        (type: string | null | undefined, value: string | null | undefined) => {
            const key = enabled ? identifierChecksumKey(type, value) : null;

            return stateForKey(key, key === null ? undefined : settled.get(key));
        },
        [enabled, settled],
    );
}

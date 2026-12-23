import { useCallback, useEffect, useState } from 'react';

import { useIdentifierChecksum } from '@/hooks/use-identifier-checksum';
import { type DataCiteMetadata, resolveDOIMetadata, supportsMetadataResolution, validateIdentifierFormat } from '@/lib/doi-validation';
import { buildChecksumWarning, CHECKSUM_REQUEST_FAILED_MESSAGE, supportsChecksum } from '@/lib/identifier-checksum';

export interface ValidationState {
    status: 'idle' | 'validating' | 'valid' | 'invalid' | 'warning';
    message?: string;
    metadata?: DataCiteMetadata;
    /** Set when the state comes from the server's check digit verification. */
    checksum?: 'valid' | 'invalid' | 'error';
}

interface UseIdentifierValidationProps {
    identifier: string;
    identifierType: string;
    enabled?: boolean;
    debounceMs?: number;
}

/**
 * Hook for validating identifiers with format check and optional API resolution
 *
 * Features:
 * - Format validation (immediate)
 * - API metadata resolution for DOIs (debounced, non-blocking)
 * - Server check digit verification for ISBN, ISSN, EAN-13, UPC and the
 *   other types in `identifier-checksum-types.json` (debounced, non-blocking)
 * - Timeout handling
 * - Warning instead of error for API failures and wrong check digits
 */
export function useIdentifierValidation({ identifier, identifierType, enabled = true, debounceMs = 1000 }: UseIdentifierValidationProps) {
    const [validationState, setValidationState] = useState<ValidationState>({
        status: 'idle',
    });

    // Memoize the async validation function
    // This function performs format validation and API resolution for DOIs
    const performValidation = useCallback(async (identifierValue: string, identifierTypeValue: string) => {
        // Step 1: Format validation (instant)
        const formatResult = validateIdentifierFormat(identifierValue, identifierTypeValue);

        if (!formatResult.isValid) {
            setValidationState({
                status: 'invalid',
                message: formatResult.message,
            });
            return;
        }

        // Step 2: API resolution (only for DOI, non-blocking)
        if (supportsMetadataResolution(identifierTypeValue)) {
            setValidationState({ status: 'validating' });

            try {
                const result = await resolveDOIMetadata(identifierValue);

                if (result.success && result.metadata) {
                    setValidationState({
                        status: 'valid',
                        message: result.metadata.title ? `Verified: ${result.metadata.title}` : 'DOI verified',
                        metadata: result.metadata,
                    });
                } else {
                    // Show the specific error message from the backend
                    setValidationState({
                        status: 'warning',
                        message: result.error || 'Could not verify DOI, but format is valid',
                    });
                }
            } catch {
                // Network/API errors should not block submission
                setValidationState({
                    status: 'warning',
                    message: 'Could not verify DOI (network error), but format is valid',
                });
            }
        } else {
            // Format is valid, no API check available
            setValidationState({
                status: 'valid',
                message: 'Format validated',
            });
        }
    }, []); // No dependencies - function is stable

    // Immediate format validation when identifierType changes
    // This ensures users see correct validation status immediately after changing the type
    useEffect(() => {
        if (!enabled || !identifier.trim()) {
            setValidationState({ status: 'idle' });
            return;
        }

        // Immediate format check (no API call)
        const formatResult = validateIdentifierFormat(identifier, identifierType);

        if (!formatResult.isValid) {
            setValidationState({
                status: 'invalid',
                message: formatResult.message,
            });
        } else if (!supportsMetadataResolution(identifierType)) {
            // For non-DOI types, show valid immediately
            setValidationState({
                status: 'valid',
                message: 'Format validated',
            });
        } else {
            // For DOIs, show validating state until API check completes
            setValidationState({ status: 'validating' });
        }
    }, [identifierType, identifier, enabled]);

    // Debounced API validation (only for DOIs)
    useEffect(() => {
        if (!enabled || !identifier.trim()) {
            return;
        }

        // Only debounce API calls for DOIs
        if (!supportsMetadataResolution(identifierType)) {
            return;
        }

        const formatResult = validateIdentifierFormat(identifier, identifierType);
        if (!formatResult.isValid) {
            return; // Already handled by immediate validation
        }

        const timer = setTimeout(() => {
            void performValidation(identifier, identifierType);
        }, debounceMs);

        return () => clearTimeout(timer);
    }, [enabled, identifier, identifierType, performValidation, debounceMs]);

    // Check digit verification runs only after the local format check passed,
    // so the immediate "Format validated" state stays visible (and "Add" stays
    // enabled) until the server answers.
    const checksumEnabled = enabled && supportsChecksum(identifierType) && validationState.status === 'valid';
    const checksum = useIdentifierChecksum(identifierType, identifier, { debounceMs, enabled: checksumEnabled });

    if (!checksumEnabled) {
        return validationState;
    }

    switch (checksum.status) {
        case 'valid':
            return { status: 'valid', message: 'Check digit verified', checksum: 'valid' } satisfies ValidationState;
        case 'invalid':
            return {
                status: 'warning',
                message: buildChecksumWarning(checksum.message ?? 'The check digit is wrong.'),
                checksum: 'invalid',
            } satisfies ValidationState;
        case 'error':
            return { status: 'warning', message: CHECKSUM_REQUEST_FAILED_MESSAGE, checksum: 'error' } satisfies ValidationState;
        default:
            // idle, checking and unchecked keep today's result ("Format validated").
            return validationState;
    }
}

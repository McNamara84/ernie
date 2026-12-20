import { renderHook, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useIdentifierValidation } from '@/hooks/use-identifier-validation';
import { clearIdentifierChecksumCache, IDENTIFIER_CHECKSUM_ENDPOINT } from '@/lib/identifier-checksum';

import { http, HttpResponse, server } from '../../helpers/msw-server';

const mocks = vi.hoisted(() => ({
    validateIdentifierFormat: vi.fn(),
    supportsMetadataResolution: vi.fn(),
    resolveDOIMetadata: vi.fn(),
}));

vi.mock('@/lib/doi-validation', () => ({
    validateIdentifierFormat: mocks.validateIdentifierFormat,
    supportsMetadataResolution: mocks.supportsMetadataResolution,
    resolveDOIMetadata: mocks.resolveDOIMetadata,
}));

// Helper for tests without fake timers
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('useIdentifierValidation', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('initial state', () => {
        it('returns idle status when identifier is empty', () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(false);

            const { result } = renderHook(() =>
                useIdentifierValidation({
                    identifier: '',
                    identifierType: 'DOI',
                }),
            );

            expect(result.current.status).toBe('idle');
        });

        it('returns idle status when disabled', () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(false);

            const { result } = renderHook(() =>
                useIdentifierValidation({
                    identifier: '10.1234/test',
                    identifierType: 'DOI',
                    enabled: false,
                }),
            );

            expect(result.current.status).toBe('idle');
        });
    });

    describe('format validation', () => {
        it('shows invalid status when format is invalid', () => {
            mocks.validateIdentifierFormat.mockReturnValue({
                isValid: false,
                message: 'Invalid DOI format',
            });
            mocks.supportsMetadataResolution.mockReturnValue(true);

            const { result } = renderHook(() =>
                useIdentifierValidation({
                    identifier: 'invalid-doi',
                    identifierType: 'DOI',
                }),
            );

            expect(result.current.status).toBe('invalid');
            expect(result.current.message).toBe('Invalid DOI format');
        });

        it('shows valid status for valid non-DOI types without API check', () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(false);

            const { result } = renderHook(() =>
                useIdentifierValidation({
                    identifier: 'https://example.com',
                    identifierType: 'URL',
                }),
            );

            expect(result.current.status).toBe('valid');
            expect(result.current.message).toBe('Format validated');
        });

        it('shows validating status for valid DOI while API check is pending', () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(true);

            const { result } = renderHook(() =>
                useIdentifierValidation({
                    identifier: '10.1234/test',
                    identifierType: 'DOI',
                }),
            );

            expect(result.current.status).toBe('validating');
        });
    });

    describe('API validation for DOIs', () => {
        it('shows valid status with metadata after successful API resolution', async () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(true);
            mocks.resolveDOIMetadata.mockResolvedValue({
                success: true,
                metadata: {
                    title: 'Test Publication',
                    authors: ['Author 1'],
                },
            });

            const { result } = renderHook(() =>
                useIdentifierValidation({
                    identifier: '10.1234/test',
                    identifierType: 'DOI',
                    debounceMs: 10, // Short debounce for testing
                }),
            );

            // Initially validating
            expect(result.current.status).toBe('validating');

            // Wait for debounce and API call
            await waitFor(
                () => {
                    expect(result.current.status).toBe('valid');
                },
                { timeout: 500 },
            );

            expect(result.current.message).toContain('Test Publication');
            expect(result.current.metadata?.title).toBe('Test Publication');
        });

        it('shows warning status when API resolution fails', async () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(true);
            mocks.resolveDOIMetadata.mockResolvedValue({
                success: false,
                error: 'DOI not found',
            });

            const { result } = renderHook(() =>
                useIdentifierValidation({
                    identifier: '10.1234/notfound',
                    identifierType: 'DOI',
                    debounceMs: 10,
                }),
            );

            await waitFor(
                () => {
                    expect(result.current.status).toBe('warning');
                },
                { timeout: 500 },
            );

            expect(result.current.message).toBe('DOI not found');
        });

        it('shows warning status on network error', async () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(true);
            mocks.resolveDOIMetadata.mockRejectedValue(new Error('Network error'));

            const { result } = renderHook(() =>
                useIdentifierValidation({
                    identifier: '10.1234/test',
                    identifierType: 'DOI',
                    debounceMs: 10,
                }),
            );

            await waitFor(
                () => {
                    expect(result.current.status).toBe('warning');
                },
                { timeout: 500 },
            );

            expect(result.current.message).toContain('network error');
        });

        it('shows valid status with fallback message when title is empty', async () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(true);
            mocks.resolveDOIMetadata.mockResolvedValue({
                success: true,
                metadata: {
                    title: '',
                    authors: [],
                },
            });

            const { result } = renderHook(() =>
                useIdentifierValidation({
                    identifier: '10.1234/test',
                    identifierType: 'DOI',
                    debounceMs: 10,
                }),
            );

            await waitFor(
                () => {
                    expect(result.current.status).toBe('valid');
                },
                { timeout: 500 },
            );

            expect(result.current.message).toBe('DOI verified');
        });
    });

    describe('debouncing', () => {
        it('waits for debounce period before making API call', async () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(true);
            mocks.resolveDOIMetadata.mockResolvedValue({
                success: true,
                metadata: { title: 'Test' },
            });

            renderHook(() =>
                useIdentifierValidation({
                    identifier: '10.1234/test',
                    identifierType: 'DOI',
                    debounceMs: 100,
                }),
            );

            // Before debounce
            expect(mocks.resolveDOIMetadata).not.toHaveBeenCalled();

            // Wait for debounce
            await waitFor(
                () => {
                    expect(mocks.resolveDOIMetadata).toHaveBeenCalledTimes(1);
                },
                { timeout: 500 },
            );
        });

        it('makes API call with correct identifier', async () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(true);
            mocks.resolveDOIMetadata.mockResolvedValue({
                success: true,
                metadata: { title: 'Test' },
            });

            renderHook(() =>
                useIdentifierValidation({
                    identifier: '10.1234/specific-doi',
                    identifierType: 'DOI',
                    debounceMs: 10,
                }),
            );

            await waitFor(
                () => {
                    expect(mocks.resolveDOIMetadata).toHaveBeenCalledWith('10.1234/specific-doi');
                },
                { timeout: 500 },
            );
        });
    });

    describe('identifier type changes', () => {
        it('revalidates immediately when identifier type changes', () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(false);

            const { result, rerender } = renderHook(
                ({ identifier, identifierType }) =>
                    useIdentifierValidation({
                        identifier,
                        identifierType,
                    }),
                {
                    initialProps: {
                        identifier: 'https://example.com',
                        identifierType: 'URL',
                    },
                },
            );

            expect(result.current.status).toBe('valid');

            // Change to DOI type
            mocks.supportsMetadataResolution.mockReturnValue(true);
            rerender({
                identifier: 'https://example.com',
                identifierType: 'DOI',
            });

            // Should show validating for DOI
            expect(result.current.status).toBe('validating');
        });

        it('does not call API for non-DOI types', async () => {
            mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
            mocks.supportsMetadataResolution.mockReturnValue(false);

            renderHook(() =>
                useIdentifierValidation({
                    identifier: 'https://example.com',
                    identifierType: 'URL',
                }),
            );

            // Wait a bit to ensure no API call is made
            await wait(50);

            expect(mocks.resolveDOIMetadata).not.toHaveBeenCalled();
        });
    });
});

describe('useIdentifierValidation check digit verification', () => {
    const ISBN_MESSAGE = 'The ISBN check digit is wrong. Please verify the ISBN.';
    const DRAFT_NOTE = 'Save Draft keeps this value, but Validate rejects it.';

    let requests: { type: string; value: string }[][];

    function respondWith(status: 'valid' | 'invalid' | 'unchecked' | 500) {
        server.use(
            http.post(IDENTIFIER_CHECKSUM_ENDPOINT, async ({ request }) => {
                const { items } = (await request.json()) as { items: { type: string; value: string }[] };
                requests.push(items);
                if (status === 500) return HttpResponse.json({ message: 'Server Error' }, { status: 500 });
                return HttpResponse.json({
                    results: items.map((item) => ({ type: item.type, status, core: null, message: status === 'invalid' ? ISBN_MESSAGE : null })),
                });
            }),
        );
    }

    beforeEach(() => {
        requests = [];
        clearIdentifierChecksumCache();
        mocks.validateIdentifierFormat.mockReturnValue({ isValid: true });
        mocks.supportsMetadataResolution.mockReturnValue(false);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps "Format validated" until the server confirms the check digit', async () => {
        respondWith('valid');

        const { result } = renderHook(() => useIdentifierValidation({ identifier: '978-0-306-40615-7', identifierType: 'ISBN', debounceMs: 10 }));

        expect(result.current).toEqual({ status: 'valid', message: 'Format validated' });
        await waitFor(() => expect(result.current).toEqual({ status: 'valid', message: 'Check digit verified', checksum: 'valid' }));
        expect(requests).toEqual([[{ type: 'ISBN', value: '978-0-306-40615-7' }]]);
    });

    it('turns a wrong check digit into a non-blocking warning with the draft note', async () => {
        respondWith('invalid');

        const { result } = renderHook(() => useIdentifierValidation({ identifier: '978-0-306-40615-8', identifierType: 'ISBN', debounceMs: 10 }));

        await waitFor(() => expect(result.current.status).toBe('warning'));
        expect(result.current).toEqual({ status: 'warning', message: `${ISBN_MESSAGE} ${DRAFT_NOTE}`, checksum: 'invalid' });
    });

    it("keeps today's result when the server cannot check the value", async () => {
        respondWith('unchecked');

        const { result } = renderHook(() =>
            useIdentifierValidation({ identifier: 'https://example.org/isbn', identifierType: 'ISBN', debounceMs: 10 }),
        );

        await waitFor(() => expect(requests).toHaveLength(1));
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(result.current).toEqual({ status: 'valid', message: 'Format validated' });
    });

    it('warns when the check digit cannot be verified', async () => {
        respondWith(500);

        const { result } = renderHook(() => useIdentifierValidation({ identifier: '0378-5955', identifierType: 'ISSN', debounceMs: 10 }));

        await waitFor(() => expect(result.current).toEqual({ status: 'warning', message: 'Could not verify the check digit', checksum: 'error' }));
    });

    it('reuses debounceMs for the check digit request', async () => {
        respondWith('valid');

        renderHook(() => useIdentifierValidation({ identifier: '4006381333931', identifierType: 'EAN13', debounceMs: 150 }));

        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(requests).toHaveLength(0);
        await waitFor(() => expect(requests).toHaveLength(1));
    });

    it.each(['DOI', 'SWHID', 'URL', 'Handle'])('never sends %s identifiers to the check digit endpoint', async (identifierType) => {
        respondWith('invalid');
        mocks.supportsMetadataResolution.mockReturnValue(identifierType === 'DOI');
        mocks.resolveDOIMetadata.mockResolvedValue({ success: true, metadata: { title: 'Paper' } });

        const { result } = renderHook(() => useIdentifierValidation({ identifier: 'value', identifierType, debounceMs: 10 }));

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(requests).toHaveLength(0);
        expect(result.current.checksum).toBeUndefined();
        expect(result.current.status).toBe('valid');
    });

    it('does not check a value that failed the local format check', async () => {
        respondWith('invalid');
        mocks.validateIdentifierFormat.mockReturnValue({ isValid: false, message: 'Identifier cannot be empty' });

        const { result } = renderHook(() => useIdentifierValidation({ identifier: 'x', identifierType: 'ISBN', debounceMs: 10 }));

        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(requests).toHaveLength(0);
        expect(result.current).toEqual({ status: 'invalid', message: 'Identifier cannot be empty' });
    });

    it('does not check while disabled', async () => {
        respondWith('invalid');

        const { result } = renderHook(() =>
            useIdentifierValidation({ identifier: '978-0-306-40615-8', identifierType: 'ISBN', enabled: false, debounceMs: 10 }),
        );

        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(requests).toHaveLength(0);
        expect(result.current.status).toBe('idle');
    });

    it('drops the check digit result when the type changes to one without a check digit', async () => {
        respondWith('invalid');

        const { result, rerender } = renderHook(
            ({ identifierType }) => useIdentifierValidation({ identifier: '978-0-306-40615-8', identifierType, debounceMs: 10 }),
            {
                initialProps: { identifierType: 'ISBN' },
            },
        );
        await waitFor(() => expect(result.current.checksum).toBe('invalid'));

        rerender({ identifierType: 'URN' });

        expect(result.current).toEqual({ status: 'valid', message: 'Format validated' });
    });
});

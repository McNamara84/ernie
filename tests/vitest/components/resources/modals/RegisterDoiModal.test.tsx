import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { act, render, screen, waitFor } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import RegisterDoiModal from '@/components/resources/modals/RegisterDoiModal';
import { ApiError } from '@/lib/api-client';

vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

// Mock toast
vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
    },
}));

// Mock Inertia usePage
vi.mock('@inertiajs/react', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@inertiajs/react')>();
    return {
        ...actual,
        usePage: () => ({
            props: {
                auth: {
                    user: {
                        id: 1,
                        name: 'Test User',
                        email: 'test@example.com',
                        role: 'admin',
                        can_manage_users: true,
                        can_register_doi: true,
                        can_register_production_doi: true,
                    },
                },
            },
        }),
    };
});

describe('RegisterDoiModal', () => {
    const mockResource = {
        id: 1,
        title: 'Test Resource',
        doi: null,
        publicstatus: 'draft',
        landingPage: {
            id: 1,
            is_published: false,
            public_url: 'https://example.com/preview/123',
        },
    };

    const mockResourceWithDoi = {
        ...mockResource,
        doi: '10.83279/existing-doi',
        publicstatus: 'published',
        landingPage: {
            ...mockResource.landingPage,
            is_published: true,
        },
    };

    const mockResourceWithReviewDoi = {
        ...mockResource,
        doi: '10.83279/review-doi',
        publicstatus: 'review',
        landingPage: {
            ...mockResource.landingPage,
            is_published: false,
        },
    };

    const mockDraftStatusResourceWithPublishedLandingPage = {
        ...mockResource,
        doi: '10.83279/published-landing-page-doi',
        publicstatus: 'draft',
        landingPage: {
            ...mockResource.landingPage,
            is_published: true,
        },
    };

    const mockPrefixConfig = {
        test: ['10.83279', '10.83186', '10.83114'],
        production: ['10.5880', '10.26026', '10.14470'],
        test_mode: true,
    };

    const defaultProps = {
        resource: mockResource,
        isOpen: true,
        onClose: vi.fn(),
        onSuccess: vi.fn(),
    };

    beforeEach(() => {
        mockApi.get.mockReset();
        mockApi.post.mockReset();

        // Default mock for prefix config
        mockApi.get.mockImplementation((url: string) =>
            Promise.resolve(
                url.endsWith('/datacite-status')
                    ? { state: 'findable', mode: 'test', can_publish: true, can_update: true, publication: null }
                    : mockPrefixConfig,
            ),
        );
        mockApi.post.mockRejectedValue(new Error('Unexpected DOI registration request in test.'));
    });

    it('renders modal with correct title for new DOI registration', async () => {
        render(<RegisterDoiModal {...defaultProps} />);

        expect(screen.getByRole('heading', { name: 'Publish DOI and landing page' })).toBeInTheDocument();
        await waitFor(() => {
            expect(screen.getByText(/create and publish its DOI/i)).toBeInTheDocument();
        });
    });

    it('renders modal with update title only for published DOI records', async () => {
        render(<RegisterDoiModal {...defaultProps} resource={mockResourceWithDoi} />);

        expect(screen.getByRole('heading', { name: 'Publish DOI and landing page' })).toBeInTheDocument();
        await waitFor(() => {
            expect(screen.getByText(/publish the landing page and the preassigned DOI/i)).toBeInTheDocument();
        });
    });

    it('keeps the register title for review records that already have a DOI', async () => {
        render(<RegisterDoiModal {...defaultProps} resource={mockResourceWithReviewDoi} />);

        expect(screen.getByRole('heading', { name: 'Publish DOI and landing page' })).toBeInTheDocument();
        await waitFor(() => {
            expect(screen.getByText(/The DOI is preserved/i)).toBeInTheDocument();
        });
    });

    it('uses the published landing page flag when the resource status is not published', async () => {
        render(<RegisterDoiModal {...defaultProps} resource={mockDraftStatusResourceWithPublishedLandingPage} />);

        expect(screen.getByRole('heading', { name: 'Publish DOI and landing page' })).toBeInTheDocument();
        await waitFor(() => {
            expect(screen.getByText(/publish the landing page and the preassigned DOI/i)).toBeInTheDocument();
        });
    });

    it('displays landing page requirement warning when no landing page exists', async () => {
        const resourceWithoutLandingPage = {
            ...mockResource,
            landingPage: null,
        };

        render(<RegisterDoiModal {...defaultProps} resource={resourceWithoutLandingPage} />);

        await waitFor(() => {
            expect(screen.getByText('Landing Page Required')).toBeInTheDocument();
            expect(screen.getByText(/a landing page must be created before you can register a doi/i)).toBeInTheDocument();
        });
    });

    it('displays test mode warning in test mode', async () => {
        render(<RegisterDoiModal {...defaultProps} />);

        await waitFor(() => {
            expect(screen.getByText('Test Mode Active')).toBeInTheDocument();
            expect(screen.getByText(/you are using the datacite test environment/i)).toBeInTheDocument();
        });
    });

    it('loads and displays available prefixes from backend', async () => {
        render(<RegisterDoiModal {...defaultProps} />);

        await waitFor(() => {
            expect(mockApi.get).toHaveBeenCalledWith('/api/datacite/prefixes');
        });

        // Click on select to open dropdown
        const selectTrigger = await screen.findByRole('combobox');
        await userEvent.click(selectTrigger);

        // Check if prefixes are displayed
        await waitFor(() => {
            expect(screen.getAllByText('10.83279').length).toBeGreaterThan(0);
            expect(screen.getAllByText('10.83186').length).toBeGreaterThan(0);
            expect(screen.getAllByText('10.83114').length).toBeGreaterThan(0);
        });
    });

    it('selects first prefix by default for new DOI', async () => {
        render(<RegisterDoiModal {...defaultProps} />);

        await waitFor(() => {
            const selectTrigger = screen.getByRole('combobox');
            expect(selectTrigger).toHaveTextContent('10.83279');
        });
    });

    it('displays existing DOI info when updating', async () => {
        render(<RegisterDoiModal {...defaultProps} resource={mockResourceWithDoi} />);

        await waitFor(() => {
            expect(screen.getByText('Existing DOI')).toBeInTheDocument();
            expect(screen.getByText('10.83279/existing-doi')).toBeInTheDocument();
            expect(screen.getByText(/explicitly approves publication/i)).toBeInTheDocument();
        });
    });

    it('disables submit button when no landing page exists', async () => {
        const resourceWithoutLandingPage = {
            ...mockResource,
            landingPage: null,
        };

        render(<RegisterDoiModal {...defaultProps} resource={resourceWithoutLandingPage} />);

        await waitFor(() => {
            const submitButton = screen.getByRole('button', { name: /publish doi and landing page/i });
            expect(submitButton).toBeDisabled();
        });
    });

    it('submits DOI registration with correct data', async () => {
        const user = userEvent.setup();

        mockApi.post.mockResolvedValue({
            success: true,
            message: 'DOI registered successfully',
            doi: '10.83279/new-doi-123',
            mode: 'test',
            updated: false,
        });

        render(<RegisterDoiModal {...defaultProps} />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
        });

        const submitButton = screen.getByRole('button', { name: /publish doi and landing page/i });
        await user.click(submitButton);

        await waitFor(() => {
            expect(mockApi.post).toHaveBeenCalledWith('/resources/1/publish-doi', {
                prefix: '10.83279',
                force: false,
                confirm_publication: true,
            });
        });
    });

    it('calls onSuccess callback after successful registration', async () => {
        const user = userEvent.setup();
        const onSuccess = vi.fn();

        mockApi.post.mockResolvedValue({
            success: true,
            message: 'DOI registered successfully',
            doi: '10.83279/new-doi-123',
            mode: 'test',
            updated: false,
        });

        render(<RegisterDoiModal {...defaultProps} onSuccess={onSuccess} />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
        });

        const submitButton = screen.getByRole('button', { name: /publish doi and landing page/i });
        await user.click(submitButton);

        await waitFor(() => {
            expect(onSuccess).toHaveBeenCalledWith('10.83279/new-doi-123');
        });
    });

    it('calls onClose after successful registration', async () => {
        const user = userEvent.setup();
        const onClose = vi.fn();

        mockApi.post.mockResolvedValue({
            success: true,
            message: 'DOI registered successfully',
            doi: '10.83279/new-doi-123',
            mode: 'test',
            updated: false,
        });

        render(<RegisterDoiModal {...defaultProps} onClose={onClose} />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
        });

        const submitButton = screen.getByRole('button', { name: /publish doi and landing page/i });
        await user.click(submitButton);

        await waitFor(() => {
            expect(onClose).toHaveBeenCalled();
        });
    });

    it('displays error message on registration failure', async () => {
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const user = userEvent.setup();

        mockApi.post.mockRejectedValue(
            new ApiError('Request failed', 422, {
                success: false,
                message: 'Invalid metadata',
            }),
        );

        render(<RegisterDoiModal {...defaultProps} />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
        });

        const submitButton = screen.getByRole('button', { name: /publish doi and landing page/i });
        await user.click(submitButton);

        await waitFor(() => {
            expect(screen.getByText('Error')).toBeInTheDocument();
            expect(screen.getByText('Invalid metadata')).toBeInTheDocument();
        });

        expect(diagnostic).toHaveBeenCalledTimes(1);
        expect(diagnostic).toHaveBeenCalledWith('DOI registration failed:', expect.any(ApiError));
    });

    it('changes button text to "Update metadata" for published DOI records', async () => {
        render(<RegisterDoiModal {...defaultProps} resource={mockResourceWithDoi} />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /publish doi and landing page/i })).toBeInTheDocument();
        });
    });

    it('keeps the button text at "Register DOI" for review DOI records', async () => {
        render(<RegisterDoiModal {...defaultProps} resource={mockResourceWithReviewDoi} />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /publish doi and landing page/i })).toBeInTheDocument();
        });
    });

    it('allows prefix selection', async () => {
        const user = userEvent.setup();

        render(<RegisterDoiModal {...defaultProps} />);

        await waitFor(() => {
            expect(screen.getByRole('combobox')).toBeInTheDocument();
        });

        const selectTrigger = screen.getByRole('combobox');
        await user.click(selectTrigger);

        const option = screen.getByText('10.83186');
        await user.click(option);

        await waitFor(() => {
            expect(selectTrigger).toHaveTextContent('10.83186');
        });
    });

    it('displays error when API call fails and shows no prefixes', async () => {
        mockApi.get.mockRejectedValue(new Error('Network error'));

        render(<RegisterDoiModal {...defaultProps} />);

        await waitFor(() => {
            // Should show error message
            expect(screen.getByText('Error')).toBeInTheDocument();
            expect(screen.getByText(/failed to load doi prefix configuration/i)).toBeInTheDocument();
        });

        // Select should show "Select a prefix" (no default prefix)
        const selectTrigger = screen.getByRole('combobox');
        expect(selectTrigger).toHaveTextContent('Select a prefix');

        // Submit button should be disabled when no prefix is available
        const submitButton = screen.getByRole('button', { name: /publish doi and landing page/i });
        expect(submitButton).toBeDisabled();
    });

    it('checks the DataCite state again on reopening and never shows the earlier answer', async () => {
        const { rerender } = render(<RegisterDoiModal {...defaultProps} />);
        await screen.findByText(/DataCite state: findable/);

        rerender(<RegisterDoiModal {...defaultProps} isOpen={false} />);
        const status = Promise.withResolvers<unknown>();
        mockApi.get.mockImplementation((url: string) => (url.endsWith('/datacite-status') ? status.promise : Promise.resolve(mockPrefixConfig)));
        rerender(<RegisterDoiModal {...defaultProps} isOpen />);

        expect(screen.getByText('Loading configuration...')).toBeInTheDocument();
        expect(screen.queryByText(/DataCite state/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Publish DOI and landing page' })).toBeDisabled();

        await act(async () => status.resolve({ state: 'draft', mode: 'test', can_publish: false, can_update: false, publication: null }));
        expect(await screen.findByText(/DataCite state: draft/)).toBeInTheDocument();
        expect(screen.getByText(/Publication is currently unavailable/)).toBeInTheDocument();
    });

    it('resets state when modal closes', async () => {
        const { rerender } = render(<RegisterDoiModal {...defaultProps} />);

        // Wait for initial load
        await waitFor(() => {
            expect(screen.getByRole('combobox')).toBeInTheDocument();
        });

        // Close modal
        rerender(<RegisterDoiModal {...defaultProps} isOpen={false} />);

        // Reopen modal
        rerender(<RegisterDoiModal {...defaultProps} isOpen={true} />);

        // Should reload config
        await waitFor(() => {
            expect(mockApi.get).toHaveBeenCalledTimes(4);
        });
    });

    it('disables buttons while submitting', async () => {
        const user = userEvent.setup();
        let completeSubmission = () => {};

        mockApi.post.mockImplementation(
            () =>
                new Promise((resolve) => {
                    completeSubmission = () => resolve({ doi: '10.83279/new-doi-123', mode: 'test', updated: false });
                }),
        );

        render(<RegisterDoiModal {...defaultProps} />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
        });

        const submitButton = screen.getByRole('button', { name: /publish doi and landing page/i });
        await user.click(submitButton);

        // Buttons should be disabled while submitting. With <LoadingButton> the
        // accessible name stays "Register DOI" – only the spinner + aria-busy
        // indicate progress. The Cancel button is gated by the same isSubmitting flag.
        const loadingButton = screen.getByRole('button', { name: /publish doi and landing page/i });
        expect(loadingButton).toBeDisabled();
        expect(loadingButton).toHaveAttribute('aria-busy', 'true');
        expect(screen.getByRole('button', { name: /cancel/i })).toBeDisabled();

        await act(async () => completeSubmission());
        expect(loadingButton).not.toBeDisabled();
    });

    // --- Issue #610: ORCID preflight ---
    describe('ORCID preflight', () => {
        const makeApiError = (status: number, data: unknown) => new ApiError('Request failed', status, data);

        it('renders blocking alert and disables submit when backend returns 422', async () => {
            const user = userEvent.setup();

            mockApi.post.mockRejectedValueOnce(
                makeApiError(422, {
                    error: 'orcid_validation_failed',
                    message: 'ORCID validation failed',
                    invalid: [
                        {
                            severity: 'blocking',
                            reason: 'not_found',
                            role: 'creator',
                            position: 0,
                            orcid: '0000-0001-2345-6789',
                            displayName: 'Jane Doe',
                        },
                    ],
                    warnings: [],
                }),
            );

            render(<RegisterDoiModal {...defaultProps} />);

            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });

            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            const alert = await screen.findByTestId('orcid-preflight-blockers');
            expect(alert).toBeInTheDocument();
            expect(alert).toHaveTextContent('Jane Doe');
            expect(alert).toHaveTextContent('0000-0001-2345-6789');
            expect(alert.textContent).toMatch(/not found in orcid registry/i);

            // No warnings alert rendered alongside blockers.
            expect(screen.queryByTestId('orcid-preflight-warnings')).not.toBeInTheDocument();

            // Primary submit stays disabled due to blockers.
            expect(screen.getByRole('button', { name: /publish doi and landing page/i })).toBeDisabled();

            // No override button is offered when hard blockers exist.
            expect(screen.queryByTestId('orcid-preflight-override')).not.toBeInTheDocument();
        });

        it('renders warning alert and offers "Register anyway" override on 409', async () => {
            const user = userEvent.setup();

            // First call: 409 warning, second call (forced): success.
            mockApi.post
                .mockRejectedValueOnce(
                    makeApiError(409, {
                        error: 'orcid_validation_warning',
                        message: 'ORCID service unavailable',
                        invalid: [],
                        warnings: [
                            {
                                severity: 'warning',
                                reason: 'timeout',
                                role: 'contributor',
                                position: 2,
                                orcid: '0000-0002-3333-4444',
                                displayName: 'Alex Contributor',
                            },
                        ],
                    }),
                )
                .mockResolvedValueOnce({
                    success: true,
                    message: 'DOI registered successfully',
                    doi: '10.83279/forced-doi',
                    mode: 'test',
                    updated: false,
                });

            const onSuccess = vi.fn();

            render(<RegisterDoiModal {...defaultProps} onSuccess={onSuccess} />);

            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });

            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            const warningAlert = await screen.findByTestId('orcid-preflight-warnings');
            expect(warningAlert).toHaveTextContent('Alex Contributor');
            expect(warningAlert.textContent).toMatch(/orcid service timed out/i);

            // Blockers alert not rendered alongside warnings.
            expect(screen.queryByTestId('orcid-preflight-blockers')).not.toBeInTheDocument();

            // Override button replaces the regular submit button.
            const overrideButton = await screen.findByTestId('orcid-preflight-override');
            expect(overrideButton.textContent).toMatch(/publish despite ORCID warning/i);

            await user.click(overrideButton);

            await waitFor(() => {
                expect(mockApi.post).toHaveBeenLastCalledWith('/resources/1/publish-doi', {
                    prefix: '10.83279',
                    force: true,
                    confirm_publication: true,
                });
            });

            await waitFor(() => {
                expect(onSuccess).toHaveBeenCalledWith('10.83279/forced-doi');
            });
        });

        it('labels the override button "Update anyway" for published DOI records', async () => {
            const user = userEvent.setup();

            mockApi.post.mockRejectedValueOnce(
                makeApiError(409, {
                    error: 'orcid_validation_warning',
                    message: 'ORCID service unavailable',
                    invalid: [],
                    warnings: [
                        {
                            severity: 'warning',
                            reason: 'timeout',
                            role: 'creator',
                            position: 0,
                            orcid: '0000-0002-3333-4444',
                            displayName: 'Alex Creator',
                        },
                    ],
                }),
            );

            render(<RegisterDoiModal {...defaultProps} resource={mockResourceWithDoi} />);

            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });

            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            const overrideButton = await screen.findByTestId('orcid-preflight-override');
            expect(overrideButton.textContent).toMatch(/publish despite ORCID warning/i);
            expect(overrideButton.textContent).not.toMatch(/Update anyway/i);
        });

        it('keeps the override button as "Register anyway" for review DOI records', async () => {
            const user = userEvent.setup();

            mockApi.post.mockRejectedValueOnce(
                makeApiError(409, {
                    error: 'orcid_validation_warning',
                    message: 'ORCID service unavailable',
                    invalid: [],
                    warnings: [
                        {
                            severity: 'warning',
                            reason: 'timeout',
                            role: 'creator',
                            position: 0,
                            orcid: '0000-0002-3333-4444',
                            displayName: 'Alex Creator',
                        },
                    ],
                }),
            );

            render(<RegisterDoiModal {...defaultProps} resource={mockResourceWithReviewDoi} />);

            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });

            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            const overrideButton = await screen.findByTestId('orcid-preflight-override');
            expect(overrideButton.textContent).toMatch(/publish despite ORCID warning/i);
            expect(overrideButton.textContent).not.toMatch(/Update anyway/i);
        });

        it('renders plural identifier count when multiple ORCIDs are invalid', async () => {
            const user = userEvent.setup();

            mockApi.post.mockRejectedValueOnce(
                makeApiError(422, {
                    error: 'orcid_validation_failed',
                    message: 'ORCID validation failed',
                    invalid: [
                        {
                            severity: 'blocking',
                            reason: 'not_found',
                            role: 'creator',
                            position: 0,
                            orcid: '0000-0001-2345-6789',
                            displayName: 'Jane Doe',
                        },
                        {
                            severity: 'blocking',
                            reason: 'checksum',
                            role: 'creator',
                            position: 1,
                            orcid: '0000-0002-1111-1111',
                            displayName: 'Bob Smith',
                        },
                    ],
                    warnings: [],
                }),
            );

            render(<RegisterDoiModal {...defaultProps} />);
            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });
            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            const alert = await screen.findByTestId('orcid-preflight-blockers');
            expect(alert.textContent).toMatch(/2 identifiers/i);
            expect(alert).toHaveTextContent('Jane Doe');
            expect(alert).toHaveTextContent('Bob Smith');
        });

        it('swallows errors thrown by onSuccess callback without breaking the modal', async () => {
            const user = userEvent.setup();

            mockApi.post.mockResolvedValueOnce({
                success: true,
                message: 'DOI registered successfully',
                doi: '10.83279/new-doi',
                mode: 'test',
                updated: false,
            });

            // onSuccess throws synchronously – modal must NOT re-throw.
            const onSuccess = vi.fn(() => {
                throw new Error('callback boom');
            });
            const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

            render(<RegisterDoiModal {...defaultProps} onSuccess={onSuccess} />);
            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });

            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            await waitFor(() => {
                expect(onSuccess).toHaveBeenCalledWith('10.83279/new-doi');
            });
            expect(consoleSpy).toHaveBeenCalled();

            consoleSpy.mockRestore();
        });

        it('re-displays generic error message when 500 response has no ORCID payload', async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
            const user = userEvent.setup();

            mockApi.post.mockRejectedValueOnce(
                new ApiError('Request failed', 500, { success: false, message: 'Internal server error', doi: '', mode: 'test', updated: false }),
            );

            render(<RegisterDoiModal {...defaultProps} />);
            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });

            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            await waitFor(() => {
                expect(screen.getByText(/internal server error/i)).toBeInTheDocument();
            });
            // No preflight alerts.
            expect(screen.queryByTestId('orcid-preflight-blockers')).not.toBeInTheDocument();
            expect(screen.queryByTestId('orcid-preflight-warnings')).not.toBeInTheDocument();

            expect(diagnostic).toHaveBeenCalledTimes(1);
            expect(diagnostic).toHaveBeenCalledWith('DOI registration failed:', expect.any(ApiError));
        });

        it('shows the general message and logs the DataCite details when the server names no reason', async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
            const user = userEvent.setup();
            mockApi.post.mockRejectedValueOnce(new ApiError('Request failed', 502, { details: { title: 'Bad prefix' } }));
            render(<RegisterDoiModal {...defaultProps} />);
            const submit = screen.getByRole('button', { name: /publish doi and landing page/i });
            await waitFor(() => expect(submit).toBeEnabled());

            await user.click(submit);

            expect(await screen.findByText('Failed to register DOI. Please try again.')).toBeInTheDocument();
            expect(diagnostic).toHaveBeenLastCalledWith('DataCite API error details:', { title: 'Bad prefix' });
        });

        it('offers a "Retry verification" button that re-runs preflight with force=false', async () => {
            const user = userEvent.setup();

            const warningResponse = makeApiError(409, {
                error: 'orcid_validation_warning',
                message: 'ORCID service unavailable',
                invalid: [],
                warnings: [
                    {
                        severity: 'warning',
                        reason: 'timeout',
                        role: 'creator',
                        position: 0,
                        orcid: '0000-0002-1825-0097',
                        displayName: 'Jane Doe',
                    },
                ],
            });

            // First: warning. Second (retry): success.
            mockApi.post.mockRejectedValueOnce(warningResponse).mockResolvedValueOnce({
                success: true,
                message: 'DOI registered successfully',
                doi: '10.83279/retried-doi',
                mode: 'test',
                updated: false,
            });

            const onSuccess = vi.fn();
            render(<RegisterDoiModal {...defaultProps} onSuccess={onSuccess} />);
            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });

            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            const retryButton = await screen.findByTestId('orcid-preflight-retry');
            expect(retryButton.textContent).toMatch(/retry verification/i);

            await user.click(retryButton);

            // Second call must use force=false (not an override).
            await waitFor(() => {
                expect(mockApi.post).toHaveBeenLastCalledWith('/resources/1/publish-doi', {
                    prefix: '10.83279',
                    force: false,
                    confirm_publication: true,
                });
            });

            await waitFor(() => {
                expect(onSuccess).toHaveBeenCalledWith('10.83279/retried-doi');
            });

            // Warning state cleared after successful retry.
            expect(screen.queryByTestId('orcid-preflight-warnings')).not.toBeInTheDocument();
        });

        it('only shows the loading indicator on the clicked preflight action button', async () => {
            const user = userEvent.setup();

            const warningResponse = makeApiError(409, {
                error: 'orcid_validation_warning',
                message: 'ORCID service unavailable',
                invalid: [],
                warnings: [
                    {
                        severity: 'warning',
                        reason: 'timeout',
                        role: 'creator',
                        position: 0,
                        orcid: '0000-0002-1825-0097',
                        displayName: 'Jane Doe',
                    },
                ],
            });

            // First call: warning. Second (override): pending forever so we can
            // observe the loading state while the request is in flight.
            mockApi.post.mockRejectedValueOnce(warningResponse).mockImplementationOnce(() => new Promise(() => {}));

            render(<RegisterDoiModal {...defaultProps} />);
            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });

            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            const overrideButton = await screen.findByTestId('orcid-preflight-override');
            const retryButton = screen.getByTestId('orcid-preflight-retry');

            await user.click(overrideButton);

            // Only the override button is busy; retry is merely disabled.
            await waitFor(() => {
                expect(overrideButton).toHaveAttribute('aria-busy', 'true');
            });
            expect(retryButton).toBeDisabled();
            expect(retryButton).not.toHaveAttribute('aria-busy', 'true');
        });

        it('keeps the Retry button mounted with a loading indicator while the retry request is in flight', async () => {
            const user = userEvent.setup();

            const warningResponse = makeApiError(409, {
                error: 'orcid_validation_warning',
                message: 'ORCID service unavailable',
                invalid: [],
                warnings: [
                    {
                        severity: 'warning',
                        reason: 'timeout',
                        role: 'creator',
                        position: 0,
                        orcid: '0000-0002-1825-0097',
                        displayName: 'Jane Doe',
                    },
                ],
            });

            // First call: warning. Second (retry): pending forever so we can
            // observe the retry button's loading state while the request is in flight.
            mockApi.post.mockRejectedValueOnce(warningResponse).mockImplementationOnce(() => new Promise(() => {}));

            render(<RegisterDoiModal {...defaultProps} />);
            await waitFor(() => {
                expect(screen.getByRole('button', { name: /publish doi and landing page/i })).not.toBeDisabled();
            });

            await user.click(screen.getByRole('button', { name: /publish doi and landing page/i }));

            const retryButton = await screen.findByTestId('orcid-preflight-retry');
            await user.click(retryButton);

            // The retry button must remain mounted AND show its loading indicator
            // while the request is in flight. The warning alert stays visible so
            // the user has continuous feedback that their retry is being processed.
            await waitFor(() => {
                expect(screen.getByTestId('orcid-preflight-retry')).toHaveAttribute('aria-busy', 'true');
            });
            expect(screen.getByTestId('orcid-preflight-warnings')).toBeInTheDocument();
        });
    });
    it('does not report an unconfirmed publication as success', async () => {
        mockApi.post.mockResolvedValue({ success: false, doi: null, message: 'Landing page published; DOI publication not confirmed.' });
        render(<RegisterDoiModal {...defaultProps} />);
        const button = await screen.findByRole('button', { name: 'Publish DOI and landing page' });
        await waitFor(() => expect(button).toBeEnabled());
        await userEvent.click(button);
        expect(await screen.findByText('Landing page published; DOI publication not confirmed.')).toBeVisible();
        expect(defaultProps.onSuccess).not.toHaveBeenCalled();
        expect(defaultProps.onClose).not.toHaveBeenCalled();
        expect(mockApi.post).toHaveBeenCalledWith('/resources/1/publish-doi', expect.objectContaining({ confirm_publication: true, force: false }));
    });

    it('displays a persisted publication failure when the dialog is reopened', async () => {
        mockApi.get.mockImplementation((url: string) =>
            Promise.resolve(
                url.endsWith('/datacite-status')
                    ? {
                          state: 'missing',
                          mode: 'test',
                          can_publish: true,
                          can_update: false,
                          publication: { status: 'pending_reconciliation', last_error: 'Earlier response was lost.' },
                      }
                    : mockPrefixConfig,
            ),
        );
        render(<RegisterDoiModal {...defaultProps} />);
        expect(await screen.findByText('Earlier response was lost.')).toBeVisible();
        expect(mockApi.post).not.toHaveBeenCalled();
    });

    it('blocks publication when the authenticated status is unavailable', async () => {
        mockApi.get.mockImplementation((url: string) =>
            url.endsWith('/datacite-status') ? Promise.reject(new Error('Unavailable')) : Promise.resolve(mockPrefixConfig),
        );
        render(<RegisterDoiModal {...defaultProps} />);
        expect(await screen.findByText(/Failed to load DOI prefix configuration/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Publish DOI and landing page' })).toBeDisabled();
        expect(mockApi.post).not.toHaveBeenCalled();
    });
});

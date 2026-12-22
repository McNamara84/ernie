import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@tests/vitest/utils/render';
import axios from 'axios';
import { toast } from 'sonner';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SetupIgsnLandingPageModal from '@/components/landing-pages/modals/SetupIgsnLandingPageModal';
import type { LandingPageConfig } from '@/types/landing-page';

const mockUsePage = vi.hoisted(() =>
    vi.fn(() => ({
        props: { auth: { user: { can_delete_landing_pages: true } } },
    })),
);

// Mock dependencies
vi.mock('axios', () => {
    const get = vi.fn();
    const post = vi.fn();
    const put = vi.fn();
    const deleteMethod = vi.fn();
    const isAxiosError = vi.fn((value: unknown): value is { isAxiosError: true } => {
        return typeof value === 'object' && value !== null && (value as { isAxiosError?: boolean }).isAxiosError === true;
    });
    return {
        default: { get, post, put, delete: deleteMethod, isAxiosError },
        get,
        post,
        put,
        delete: deleteMethod,
        isAxiosError,
    };
});

// Type-safe access to mocked axios methods
const mockedAxiosGet = axios.get as Mock;
const mockedAxiosPost = axios.post as Mock;
const mockedAxiosPut = axios.put as Mock;
const mockedAxiosDelete = axios.delete as Mock;
const mockedToastError = toast.error as Mock;

vi.mock('@inertiajs/react', () => ({
    router: {
        reload: vi.fn(),
    },
    usePage: mockUsePage,
}));

vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
    },
}));

describe('SetupIgsnLandingPageModal', () => {
    const mockDomains = [
        { id: 1, domain: 'https://example.org/' },
        { id: 2, domain: 'https://samples.example.org/' },
    ];

    const mockResource = {
        id: 456,
        doi: 'IEFGZ0001',
        title: 'Rock Sample Core XYZ',
    };

    const mockRedactedConfig: LandingPageConfig = {
        id: 1,
        resource_id: 456,
        template: 'default_gfz_igsn',
        ftp_url: null, // No FTP URL for IGSN
        status: 'draft',
        view_count: 5,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-02T00:00:00Z',
        public_url: 'http://localhost/draft-456/rock-sample-core-xyz',
        contact_url: 'http://localhost/draft-456/rock-sample-core-xyz/contact',
    };

    const mockExistingConfig: LandingPageConfig = {
        ...mockRedactedConfig,
        preview_token: 'test-preview-token-for-vitest-unit-tests-only-not-a-real-secret',
        preview_url: 'http://localhost/draft-456/rock-sample-core-xyz?preview=token',
    };

    const mockOnClose = vi.fn();

    const mockNewLandingPageRequests = ({ templatesError, inheritanceError }: { templatesError?: unknown; inheritanceError?: unknown } = {}) => {
        mockedAxiosGet.mockImplementation((url: string) => {
            if (url === '/api/landing-page-templates') {
                return templatesError ? Promise.reject(templatesError) : Promise.resolve({ data: { templates: [] } });
            }
            if (url === '/api/landing-page-domains/list') return Promise.resolve({ data: { domains: [] } });
            if (url.endsWith('/landing-page/template-options')) {
                return inheritanceError
                    ? Promise.reject(inheritanceError)
                    : Promise.resolve({
                          data: {
                              templates: [],
                              community: null,
                              community_template: null,
                              system_default: { id: 2, name: 'Templates IGSN', slug: 'default_gfz_igsn' },
                              automatic_template: { id: 2, name: 'Templates IGSN', slug: 'default_gfz_igsn' },
                              automatic_source: 'system_default',
                              supports_community_inheritance: true,
                          },
                      });
            }
            return Promise.reject({ isAxiosError: true, response: { status: 404 } });
        });
    };

    it('reports template inheritance failure and retains the system fallback', async () => {
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const failure = new Error('Inheritance offline');
        mockNewLandingPageRequests({ inheritanceError: failure });
        render(<SetupIgsnLandingPageModal resource={mockResource} isOpen onClose={mockOnClose} />);
        await waitFor(() => expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to load landing page template options:', failure));
        expect(screen.getByText('Templates IGSN', { exact: true })).toBeInTheDocument();
    });

    it('reports custom template failure without closing the modal', async () => {
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const failure = new Error('Template catalogue offline');
        mockNewLandingPageRequests({ templatesError: failure });
        render(<SetupIgsnLandingPageModal resource={mockResource} isOpen onClose={mockOnClose} />);
        await waitFor(() => expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to load custom templates:', failure));
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockUsePage.mockReturnValue({
            props: { auth: { user: { can_delete_landing_pages: true } } },
        });
    });

    describe('Rendering', () => {
        it('renders modal when open', async () => {
            mockNewLandingPageRequests();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
                expect(screen.getByText(/Setup IGSN Landing Page/i)).toBeInTheDocument();
            });
        });

        it('does not render when closed', () => {
            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={false} onClose={mockOnClose} />);

            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        it('displays IGSN title in description', async () => {
            mockNewLandingPageRequests();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                // Scope the title match to the testid: Radix Tooltip adds a
                // VisuallyHidden accessibility node that would otherwise
                // cause `getByText` to match more than one element.
                expect(screen.getByTestId('setup-igsn-lp-modal-resource-title')).toHaveTextContent('Rock Sample Core XYZ');
                expect(screen.getByText(/physical sample/i)).toBeInTheDocument();
            });
        });

        it('uses FlaskConical icon in title', async () => {
            mockNewLandingPageRequests();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                // FlaskConical icon should be present (checking for SVG element)
                const title = screen.getByText(/Setup IGSN Landing Page/i);
                expect(title.closest('div')?.querySelector('svg')).toBeInTheDocument();
            });
        });
    });

    describe('IGSN-specific Form Fields', () => {
        it('renders template selection', async () => {
            mockNewLandingPageRequests();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByLabelText(/Landing Page Template/i)).toBeInTheDocument();
            });
        });

        it('shows the automatic IGSN template inherited from the community', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) {
                    return Promise.resolve({
                        data: {
                            templates: [],
                            community: { id: 9, name: 'ICDP' },
                            community_template: { id: 12, name: 'ICDP Samples', slug: 'icdp-samples' },
                            system_default: { id: 2, name: 'Templates IGSN', slug: 'default_gfz_igsn' },
                            automatic_template: { id: 12, name: 'ICDP Samples', slug: 'icdp-samples' },
                            automatic_source: 'community',
                            supports_community_inheritance: true,
                        },
                    });
                }

                if (url === '/api/landing-page-templates') {
                    return Promise.resolve({ data: { templates: [] } });
                }

                if (url === '/api/landing-page-domains/list') {
                    return Promise.resolve({ data: { domains: [] } });
                }

                return Promise.reject({
                    isAxiosError: true,
                    response: { status: 404 },
                });
            });

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            expect(await screen.findByText(/Automatic layout: Community template: ICDP Samples/i)).toBeInTheDocument();
            expect(mockedAxiosGet).toHaveBeenCalledWith('/resources/456/landing-page/template-options');
        });

        it('does NOT render FTP URL field', async () => {
            mockNewLandingPageRequests();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // FTP URL field should not exist in IGSN modal
            expect(screen.queryByLabelText(/Download URL \(FTP\)/i)).not.toBeInTheDocument();
        });

        it('renders publish toggle', async () => {
            mockNewLandingPageRequests();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByLabelText(/Publish Landing Page/i)).toBeInTheDocument();
            });
        });

        it('shows default IGSN template value', async () => {
            mockNewLandingPageRequests();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('combobox')).toHaveTextContent('Templates IGSN');
            });
        });

        it('does not offer the resource-only default_gfz template', async () => {
            mockNewLandingPageRequests();

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByRole('combobox'));

            const optionsList = screen.getByRole('listbox');

            expect(screen.queryByText('Templates Resources')).not.toBeInTheDocument();
            expect(optionsList).toHaveTextContent('Templates IGSN');
            expect(optionsList).toHaveTextContent('External Landing Page');
        });
    });

    describe('External Landing Pages', () => {
        it('renders external configuration fields when the external template is selected', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url === '/api/landing-page-templates') return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ data: { domains: mockDomains } });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));
            await user.click(screen.getByText('External Landing Page'));

            await waitFor(() => {
                expect(screen.getByLabelText(/Domain/i)).toBeInTheDocument();
                expect(screen.getByLabelText(/Path/i)).toBeInTheDocument();
            });
        });

        it('saves an external landing page with domain and path', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url === '/api/landing-page-templates') return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ data: { domains: mockDomains } });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });
            mockedAxiosPost.mockResolvedValue({
                data: {
                    message: 'Landing page created',
                    landing_page: {
                        ...mockExistingConfig,
                        template: 'external',
                        external_domain_id: 1,
                        external_path: '/sample/123',
                        external_url: 'https://example.org/sample/123',
                    },
                },
            });
            mockedAxiosDelete.mockResolvedValue({ data: {} });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));
            await user.click(screen.getByText('External Landing Page'));

            await user.click(screen.getByLabelText(/Domain/i));
            await user.click(screen.getByText('https://example.org/'));
            await user.type(screen.getByLabelText(/Path/i), '/sample/123');

            await user.click(screen.getByRole('button', { name: /Create Preview/i }));

            await waitFor(() => {
                expect(mockedAxiosPost).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'external',
                        external_domain_id: 1,
                        external_path: '/sample/123',
                        landing_page_template_id: null,
                    }),
                );
            });
        });

        it('opens the computed external URL directly for preview', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url === '/api/landing-page-templates') return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ data: { domains: mockDomains } });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });

            const mockWindowOpen = vi.fn();
            vi.stubGlobal('open', mockWindowOpen);

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));
            await user.click(screen.getByText('External Landing Page'));

            await user.click(screen.getByLabelText(/Domain/i));
            await user.click(screen.getByText('https://example.org/'));
            await user.type(screen.getByLabelText(/Path/i), '/sample/preview');

            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(mockWindowOpen).toHaveBeenCalledWith('https://example.org/sample/preview', '_blank', 'noopener,noreferrer');
            expect(mockedAxiosPost).not.toHaveBeenCalled();

            vi.unstubAllGlobals();
        });

        it('shows the resulting external URL using the normalized previewable path', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url === '/api/landing-page-templates') return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ data: { domains: mockDomains } });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));
            await user.click(screen.getByText('External Landing Page'));
            await user.click(screen.getByLabelText(/Domain/i));
            await user.click(screen.getByText('https://example.org/'));
            await user.type(screen.getByLabelText(/Path/i), '  /sample/preview  ');

            expect(screen.getByText('Resulting URL')).toBeInTheDocument();
            expect(screen.getByText('https://example.org/sample/preview')).toBeInTheDocument();

            await user.clear(screen.getByLabelText(/Path/i));
            await user.type(screen.getByLabelText(/Path/i), '   ');

            expect(screen.queryByText('Resulting URL')).not.toBeInTheDocument();
            expect(screen.queryByText('https://example.org/sample/preview')).not.toBeInTheDocument();
        });

        it('does not preview the bare external domain when the path is empty', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url === '/api/landing-page-templates') return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ data: { domains: mockDomains } });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });

            const mockWindowOpen = vi.fn();
            vi.stubGlobal('open', mockWindowOpen);

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));
            await user.click(screen.getByText('External Landing Page'));

            await user.click(screen.getByLabelText(/Domain/i));
            await user.click(screen.getByText('https://example.org/'));
            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(mockWindowOpen).not.toHaveBeenCalled();
            expect(mockedToastError).toHaveBeenCalledWith('Please select a domain and enter a path to preview the external URL.');
            expect(mockedAxiosPost).not.toHaveBeenCalled();

            vi.unstubAllGlobals();
        });

        it('does not fall back to the saved external URL when unsaved edits make the current external preview invalid', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url === '/api/landing-page-templates') return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ data: { domains: [] } });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });

            const mockWindowOpen = vi.fn();
            vi.stubGlobal('open', mockWindowOpen);

            const user = userEvent.setup();
            const existingExternalConfig: LandingPageConfig = {
                ...mockExistingConfig,
                template: 'external',
                external_domain_id: 99,
                external_path: '/saved-sample',
                external_url: 'https://saved.example.org/saved-sample',
            };

            render(<SetupIgsnLandingPageModal resource={mockResource} existingConfig={existingExternalConfig} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByLabelText(/Path/i)).toHaveValue('/saved-sample');
            });

            await user.clear(screen.getByLabelText(/Path/i));
            await user.type(screen.getByLabelText(/Path/i), '/changed-sample');
            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(mockWindowOpen).not.toHaveBeenCalled();
            expect(mockedToastError).toHaveBeenCalledWith('Please select a domain and enter a path to preview the external URL.');

            vi.unstubAllGlobals();
        });
    });

    describe('API Integration', () => {
        it('fetches existing config on mount', async () => {
            mockedAxiosGet.mockResolvedValue({ data: { landing_page: mockExistingConfig } });

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(axios.get).toHaveBeenCalledWith(expect.stringContaining(`/resources/${mockResource.id}/landing-page`));
            });
        });

        it('creates new landing page without ftp_url', async () => {
            mockNewLandingPageRequests();
            mockedAxiosPost.mockResolvedValue({
                data: {
                    landing_page: mockExistingConfig,
                },
            });
            mockedAxiosDelete.mockResolvedValue({ data: {} });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Click create button
            const createButton = screen.getByRole('button', { name: /Create Preview/i });
            await user.click(createButton);

            await waitFor(() => {
                expect(axios.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        status: 'draft',
                    }),
                );
            });

            // Verify ftp_url is NOT in the payload
            const postCall = mockedAxiosPost.mock.calls[0];
            expect(postCall[1]).not.toHaveProperty('ftp_url');
        });

        it('updates existing landing page', async () => {
            mockedAxiosGet.mockResolvedValue({ data: { landing_page: mockExistingConfig } });
            mockedAxiosPut.mockResolvedValue({
                data: {
                    landing_page: mockExistingConfig,
                },
            });
            mockedAxiosDelete.mockResolvedValue({ data: {} });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Click update button
            const updateButton = screen.getByRole('button', { name: /Update/i });
            await user.click(updateButton);

            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                    }),
                );
            });
        });

        it('normalizes a legacy default_gfz config to the IGSN template before updating', async () => {
            const legacyConfig: LandingPageConfig = {
                ...mockExistingConfig,
                template: 'default_gfz',
            };

            mockedAxiosGet.mockResolvedValue({ data: { landing_page: legacyConfig } });
            mockedAxiosPut.mockResolvedValue({
                data: {
                    landing_page: {
                        ...legacyConfig,
                        template: 'default_gfz_igsn',
                    },
                },
            });
            mockedAxiosDelete.mockResolvedValue({ data: {} });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('combobox')).toHaveTextContent('Templates IGSN');
            });

            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                    }),
                );
            });
        });

        it('preserves a matching igsn custom template when a legacy default_gfz config is normalized', async () => {
            const legacyConfig: LandingPageConfig = {
                ...mockExistingConfig,
                template: 'default_gfz',
                landing_page_template_id: 7,
                landing_page_template: {
                    id: 7,
                    name: 'Legacy Sample Layout',
                    slug: 'legacy-sample-layout',
                    is_default: false,
                    template_type: 'igsn',
                    logo_path: null,
                    logo_url: null,
                    right_column_order: [],
                    left_column_order: [],
                },
            };

            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-templates')) {
                    return Promise.resolve({
                        data: {
                            templates: [legacyConfig.landing_page_template],
                        },
                    });
                }

                if (url.includes(`/resources/${mockResource.id}/landing-page`)) {
                    return Promise.resolve({ data: { landing_page: legacyConfig } });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });
            mockedAxiosPut.mockResolvedValue({
                data: {
                    landing_page: {
                        ...legacyConfig,
                        template: 'default_gfz_igsn',
                    },
                },
            });
            mockedAxiosDelete.mockResolvedValue({ data: {} });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByLabelText(/Landing Page Template/i)).toHaveTextContent('Legacy Sample Layout');
            });

            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        landing_page_template_id: 7,
                    }),
                );
            });
        });

        it('does not treat a legacy default_gfz config as unsaved for preview generation', async () => {
            const legacyConfig: LandingPageConfig = {
                ...mockExistingConfig,
                template: 'default_gfz',
                preview_url: 'http://localhost/legacy-preview',
            };

            mockedAxiosGet.mockResolvedValue({ data: { landing_page: legacyConfig } });

            const mockWindowOpen = vi.fn();
            vi.stubGlobal('open', mockWindowOpen);

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('combobox')).toHaveTextContent('Templates IGSN');
            });

            expect(screen.queryByText(/You have unsaved changes/i)).not.toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(mockedAxiosPost).not.toHaveBeenCalled();
            expect(mockWindowOpen).toHaveBeenCalledWith('http://localhost/legacy-preview', '_blank', 'noopener,noreferrer');

            vi.unstubAllGlobals();
        });
    });

    describe('Preview Functionality', () => {
        it('opens a session preview for a Beginner viewing an unchanged internal draft', async () => {
            mockNewLandingPageRequests();
            mockUsePage.mockReturnValue({ props: { auth: { user: { can_delete_landing_pages: false } } } });
            const sessionUrl = 'http://localhost/resources/456/landing-page/preview';
            mockedAxiosPost.mockResolvedValue({ data: { preview_url: sessionUrl } });
            using open = vi.spyOn(window, 'open').mockImplementation(() => null);
            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen onClose={mockOnClose} existingConfig={mockRedactedConfig} />);
            expect(screen.queryByTitle('Copy preview URL')).not.toBeInTheDocument();
            expect(screen.queryByText(/You have unsaved changes/i)).not.toBeInTheDocument();
            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(mockedAxiosPost).toHaveBeenCalledExactlyOnceWith(
                '/resources/456/landing-page/preview',
                expect.objectContaining({ template: 'default_gfz_igsn' }),
            );
            expect(open).toHaveBeenCalledExactlyOnceWith(sessionUrl, '_blank', 'noopener,noreferrer');
        });

        it('opens the public URL of a published sample when the review link is redacted', async () => {
            mockNewLandingPageRequests();
            using open = vi.spyOn(window, 'open').mockImplementation(() => null);
            const user = userEvent.setup();
            const config: LandingPageConfig = { ...mockRedactedConfig, status: 'published' };

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen onClose={mockOnClose} existingConfig={config} />);
            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(open).toHaveBeenCalledExactlyOnceWith(config.public_url, '_blank', 'noopener,noreferrer');
            expect(mockedAxiosPost).not.toHaveBeenCalled();
        });

        it('opens preview without ftp_url in payload', async () => {
            mockNewLandingPageRequests();
            mockedAxiosPost.mockResolvedValue({
                data: { preview_url: '/resources/456/landing-page/preview' },
            });

            // Mock window.open
            const mockWindowOpen = vi.fn();
            vi.stubGlobal('open', mockWindowOpen);

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Click preview button (exact match to avoid "Create Preview")
            const previewButton = screen.getByRole('button', { name: /^Preview$/i });
            await user.click(previewButton);

            await waitFor(() => {
                expect(axios.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page/preview`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                    }),
                );
            });

            // Verify ftp_url is NOT in the payload
            const postCall = mockedAxiosPost.mock.calls[0];
            expect(postCall[1]).not.toHaveProperty('ftp_url');

            vi.unstubAllGlobals();
        });
    });

    describe('Custom Templates', () => {
        const mockIgsnCustomTemplate = {
            id: 7,
            name: 'Custom Sample Layout',
            slug: 'custom-sample-layout',
            is_default: false,
            template_type: 'igsn' as const,
            logo_path: null,
            logo_url: null,
            right_column_order: [],
            left_column_order: [],
        };

        const mockResourceCustomTemplate = {
            id: 8,
            name: 'Regular Resource Layout',
            slug: 'regular-resource-layout',
            is_default: false,
            template_type: 'resource' as const,
            logo_path: null,
            logo_url: null,
            right_column_order: [],
            left_column_order: [],
        };

        it('shows only igsn custom templates in the dropdown', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-templates')) {
                    return Promise.resolve({
                        data: {
                            templates: [mockIgsnCustomTemplate, mockResourceCustomTemplate],
                        },
                    });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));

            await waitFor(() => {
                expect(screen.getByText('Custom Templates')).toBeInTheDocument();
            });

            expect(screen.getByText('Custom Sample Layout')).toBeInTheDocument();
            expect(screen.queryByText('Regular Resource Layout')).not.toBeInTheDocument();
        });

        it('keeps an igsn custom template id in the save payload', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-templates')) {
                    return Promise.resolve({
                        data: {
                            templates: [mockIgsnCustomTemplate],
                        },
                    });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });
            mockedAxiosPost.mockResolvedValue({
                data: {
                    message: 'Landing page created',
                    landing_page: {
                        ...mockExistingConfig,
                        template: 'default_gfz_igsn',
                        landing_page_template_id: mockIgsnCustomTemplate.id,
                        landing_page_template: mockIgsnCustomTemplate,
                    },
                },
            });
            mockedAxiosDelete.mockResolvedValue({ data: {} });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));

            await waitFor(() => {
                expect(screen.getByText('Custom Sample Layout')).toBeInTheDocument();
            });

            await user.click(screen.getByText('Custom Sample Layout'));
            await user.click(screen.getByRole('button', { name: /Create Preview/i }));

            await waitFor(() => {
                expect(mockedAxiosPost).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        landing_page_template_id: mockIgsnCustomTemplate.id,
                    }),
                );
            });
        });

        it('restores a saved igsn custom template selection when loading config from the server', async () => {
            const configWithCustomTemplate: LandingPageConfig = {
                ...mockExistingConfig,
                landing_page_template_id: mockIgsnCustomTemplate.id,
                landing_page_template: mockIgsnCustomTemplate,
            };

            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-templates')) {
                    return Promise.resolve({
                        data: {
                            templates: [mockIgsnCustomTemplate],
                        },
                    });
                }

                if (url.includes(`/resources/${mockResource.id}/landing-page`)) {
                    return Promise.resolve({ data: { landing_page: configWithCustomTemplate } });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByLabelText(/Landing Page Template/i)).toHaveTextContent('Custom Sample Layout');
            });
        });

        it('drops a persisted built-in igsn default template id when the loaded relation is the default template', async () => {
            const configWithBuiltInDefault: LandingPageConfig = {
                ...mockExistingConfig,
                landing_page_template_id: 1,
                landing_page_template: {
                    id: 1,
                    name: 'Templates IGSN',
                    slug: 'default_gfz_igsn',
                    is_default: true,
                    template_type: 'igsn',
                    logo_path: null,
                    logo_url: null,
                    right_column_order: [],
                    left_column_order: [],
                },
            };

            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-templates')) {
                    return Promise.resolve({
                        data: {
                            templates: [configWithBuiltInDefault.landing_page_template, mockIgsnCustomTemplate],
                        },
                    });
                }

                if (url.includes(`/resources/${mockResource.id}/landing-page`)) {
                    return Promise.resolve({ data: { landing_page: configWithBuiltInDefault } });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });
            mockedAxiosPut.mockResolvedValue({
                data: {
                    landing_page: {
                        ...configWithBuiltInDefault,
                        landing_page_template_id: null,
                    },
                },
            });
            mockedAxiosDelete.mockResolvedValue({ data: {} });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByLabelText(/Landing Page Template/i)).toHaveTextContent('Templates IGSN');
            });

            expect(screen.queryByText(/You have unsaved changes/i)).not.toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        landing_page_template_id: null,
                    }),
                );
            });
        });

        it('keeps an igsn custom template id in the preview payload', async () => {
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url.includes('/api/landing-page-templates')) {
                    return Promise.resolve({
                        data: {
                            templates: [mockIgsnCustomTemplate],
                        },
                    });
                }

                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });
            mockedAxiosPost.mockResolvedValue({
                data: { preview_url: '/resources/456/landing-page/preview?session=igsn-custom' },
            });

            const mockWindowOpen = vi.fn();
            vi.stubGlobal('open', mockWindowOpen);

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));

            await waitFor(() => {
                expect(screen.getByText('Custom Sample Layout')).toBeInTheDocument();
            });

            await user.click(screen.getByText('Custom Sample Layout'));
            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            await waitFor(() => {
                expect(mockedAxiosPost).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page/preview`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        landing_page_template_id: mockIgsnCustomTemplate.id,
                    }),
                );
            });

            vi.unstubAllGlobals();
        });
    });

    describe('Draft Removal', () => {
        it('shows remove preview button for draft landing pages', async () => {
            mockedAxiosGet.mockResolvedValue({
                data: {
                    landing_page: {
                        ...mockExistingConfig,
                        status: 'draft',
                    },
                },
            });

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('button', { name: /Remove Preview/i })).toBeInTheDocument();
            });
        });

        it('hides remove preview button for published landing pages', async () => {
            mockedAxiosGet.mockResolvedValue({
                data: {
                    landing_page: {
                        ...mockExistingConfig,
                        status: 'published',
                    },
                },
            });

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            expect(screen.queryByRole('button', { name: /Remove Preview/i })).not.toBeInTheDocument();
        });
        it('hides remove preview button without landing page delete permission', async () => {
            mockUsePage.mockReturnValue({
                props: { auth: { user: { can_delete_landing_pages: false } } },
            });
            mockedAxiosGet.mockResolvedValue({
                data: {
                    landing_page: {
                        ...mockExistingConfig,
                        status: 'draft',
                    },
                },
            });

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            expect(screen.queryByRole('button', { name: /Remove Preview/i })).not.toBeInTheDocument();
        });
    });

    describe('Published State', () => {
        it('disables publish toggle when already published', async () => {
            mockedAxiosGet.mockResolvedValue({
                data: {
                    landing_page: {
                        ...mockExistingConfig,
                        status: 'published',
                    },
                },
            });

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                const publishSwitch = screen.getByRole('switch', { name: /Publish Landing Page/i });
                expect(publishSwitch).toBeDisabled();
            });
        });

        it('shows public URL for published landing pages', async () => {
            mockedAxiosGet.mockResolvedValue({
                data: {
                    landing_page: {
                        ...mockExistingConfig,
                        status: 'published',
                        public_url: 'http://localhost/10.5880/IGSN.001/rock-sample',
                    },
                },
            });

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByText(/Public URL/i)).toBeInTheDocument();
            });
        });
    });

    describe('Unsaved Changes Warning', () => {
        it('shows unsaved changes warning when template is changed', async () => {
            mockedAxiosGet.mockResolvedValue({ data: { landing_page: mockExistingConfig } });

            const user = userEvent.setup();

            render(<SetupIgsnLandingPageModal resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Open template dropdown and select different template
            const templateSelect = screen.getByRole('combobox');
            await user.click(templateSelect);

            const externalOption = screen.getByText('External Landing Page');
            await user.click(externalOption);

            await waitFor(() => {
                expect(screen.getByText(/You have unsaved changes/i)).toBeInTheDocument();
            });
        });
    });

    describe('Long Title Layout', () => {
        // Regression tests for issue #670 applied to the IGSN modal variant.
        // Physical sample descriptions can also be long; the modal must not
        // overflow horizontally, footer buttons must stay visible, only the
        // middle zone should scroll, and the full title must be exposed
        // through an accessible shadcn Tooltip (keyboard + screen reader
        // friendly) rather than the native `title` attribute.

        const longTitle = 'Rock sample core collected from borehole '.repeat(20).trim();
        const longTitleResource = { id: 888, doi: 'IEFGZ0999', title: longTitle };

        beforeEach(() => {
            // URL-based mock: only the primary landing-page GET returns 404.
            // The IGSN modal currently issues no other GETs, but this pattern
            // future-proofs the test and avoids any stray console.error noise.
            mockedAxiosGet.mockImplementation((url: string) => {
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ data: { templates: [] } });
                if (url === '/api/landing-page-templates') return Promise.resolve({ data: { templates: [] } });
                if (url.includes(`/resources/${longTitleResource.id}/landing-page`)) {
                    return Promise.reject({ isAxiosError: true, response: { status: 404 } });
                }
                return Promise.reject({ isAxiosError: true, response: { status: 404 } });
            });
        });

        it('renders the full long title inside the element text content (accessible to screen readers)', async () => {
            render(<SetupIgsnLandingPageModal resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-igsn-lp-modal-resource-title');
            expect(titleEl).toHaveTextContent(longTitle);
        });

        it('exposes the title via an accessible, focusable shadcn Tooltip trigger (not the native title attribute)', async () => {
            render(<SetupIgsnLandingPageModal resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-igsn-lp-modal-resource-title');

            // Keyboard accessibility: focusable so keyboard users can trigger
            // the tooltip (the native `title` attribute is not keyboard-
            // accessible, which is the reason for this change).
            expect(titleEl).toHaveAttribute('tabindex', '0');
            expect(titleEl).toHaveAttribute('data-slot', 'tooltip-trigger');
            expect(titleEl).not.toHaveAttribute('title');
        });

        it('shows the full long title in the shadcn tooltip content on hover', async () => {
            const user = userEvent.setup();
            render(<SetupIgsnLandingPageModal resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-igsn-lp-modal-resource-title');
            await user.hover(titleEl);

            const tooltip = await screen.findByTestId('setup-igsn-lp-modal-resource-title-tooltip');
            expect(tooltip).toHaveTextContent(longTitle);
        });

        it('applies line-clamp and word-wrap classes to the long title', async () => {
            render(<SetupIgsnLandingPageModal resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-igsn-lp-modal-resource-title');
            // Tailwind v4 emits `.wrap-break-word { overflow-wrap: break-word }`
            // (the v4 replacement for v3's `break-words`). Assert the exact
            // utility so a broken/missing class cannot hide an overflow regression.
            expect(titleEl.className).toContain('line-clamp-2');
            expect(titleEl.className).toContain('wrap-break-word');
        });

        it('falls back to "IGSN #<id>" when title is missing and still exposes it via the accessible tooltip', async () => {
            render(<SetupIgsnLandingPageModal resource={{ id: 555 }} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-igsn-lp-modal-resource-title');
            expect(titleEl).toHaveTextContent('IGSN #555');
            expect(titleEl).toHaveAttribute('data-slot', 'tooltip-trigger');
            expect(titleEl).toHaveAttribute('tabindex', '0');
        });

        it('moves overflow-y-auto from the dialog content onto the scroll body', async () => {
            render(<SetupIgsnLandingPageModal resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const content = await screen.findByTestId('setup-igsn-lp-modal-content');
            const scrollArea = await screen.findByTestId('setup-igsn-lp-modal-scroll-area');

            expect(content.className).not.toContain('overflow-y-auto');
            expect(content.className).toContain('overflow-hidden');
            expect(content.className).toContain('flex');
            expect(content.className).toContain('flex-col');

            expect(scrollArea.className).toContain('overflow-y-auto');
            expect(scrollArea.className).toContain('flex-1');
            expect(scrollArea.className).toContain('min-h-0');
        });

        it('renders a sticky footer with wrap + border that never shrinks', async () => {
            render(<SetupIgsnLandingPageModal resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const footer = await screen.findByTestId('setup-igsn-lp-modal-footer');
            expect(footer.className).toContain('shrink-0');
            expect(footer.className).toContain('flex-wrap');
            expect(footer.className).toContain('border-t');
        });

        it('keeps all primary footer buttons visible even with an extremely long title', async () => {
            render(<SetupIgsnLandingPageModal resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            const footer = screen.getByTestId('setup-igsn-lp-modal-footer');
            expect(footer).toContainElement(screen.getByRole('button', { name: /^Preview$/i }));
            expect(footer).toContainElement(screen.getByRole('button', { name: /^Cancel$/i }));
            expect(footer).toContainElement(screen.getByRole('button', { name: /^(Create Preview|Create & Publish|Update|Publish)$/i }));
        });

        it('shows the Loading state inside the scrollable zone (footer still rendered)', () => {
            mockedAxiosGet.mockImplementation(() => new Promise(() => {}));

            render(<SetupIgsnLandingPageModal resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const scrollArea = screen.getByTestId('setup-igsn-lp-modal-scroll-area');
            expect(scrollArea.textContent).toMatch(/Loading configuration/i);

            expect(screen.getByTestId('setup-igsn-lp-modal-footer')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /^Cancel$/i })).toBeInTheDocument();
        });

        it('applies the same accessible tooltip and layout classes for short titles', async () => {
            render(<SetupIgsnLandingPageModal resource={{ id: 1, title: 'Short sample' }} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-igsn-lp-modal-resource-title');
            expect(titleEl).toHaveTextContent('Short sample');
            expect(titleEl).toHaveAttribute('data-slot', 'tooltip-trigger');
            expect(titleEl).toHaveAttribute('tabindex', '0');
            expect(titleEl).not.toHaveAttribute('title');
            expect(titleEl.className).toContain('line-clamp-2');
            expect(titleEl.className).toContain('wrap-break-word');
        });
    });
});

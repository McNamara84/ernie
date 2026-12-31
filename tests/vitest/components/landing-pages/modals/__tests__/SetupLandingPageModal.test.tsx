import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { mockApi } from '@tests/vitest/helpers/mock-api';
import { settleRender } from '@tests/vitest/helpers/settled-render';
import { act, render as rawRender, screen, waitFor } from '@tests/vitest/utils/render';
import { toast } from 'sonner';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SetupLandingPageModal from '@/components/landing-pages/modals/SetupLandingPageModal';
import { ApiError } from '@/lib/api-client';
import type { LandingPageConfig, LandingPageDownloadUrlSuggestions, LandingPageReviewStatus } from '@/types/landing-page';

const render = settleRender(rawRender);

const mockUsePage = vi.hoisted(() =>
    vi.fn(() => ({
        props: { auth: { user: { can_delete_landing_pages: true, role: undefined as string | undefined } } },
    })),
);

// Mock dependencies
vi.mock('@/lib/api-client', async (importOriginal) => (await import('@tests/vitest/helpers/mock-api')).apiClientMock(importOriginal));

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

describe('SetupLandingPageModal', () => {
    const mockDomains = [
        { id: 1, domain: 'https://example.org/' },
        { id: 2, domain: 'https://resources.example.org/' },
    ];

    const mockDownloadUrlSuggestions: LandingPageDownloadUrlSuggestions = {
        domains: [
            { value: 'https://datapub.gfz.de/', usage_count: 4 },
            { value: 'https://archive.gfz.de/', usage_count: 1 },
        ],
        urls: [
            { value: 'https://datapub.gfz.de/download/10.5880.DIGIS.E.2025.002-aYVBW', usage_count: 2 },
            { value: 'https://archive.gfz.de/files/supplement.pdf', usage_count: 1 },
        ],
    };

    const mockResource = {
        id: 123,
        doi: '10.5880/GFZ.TEST.2025.001',
        title: 'Test Resource Title',
    };

    const mockExistingConfig: LandingPageConfig = {
        id: 1,
        resource_id: 123,
        template: 'default_gfz',
        ftp_url: 'https://datapub.gfz-potsdam.de/download/test-data',
        status: 'published',
        // Preview tokens are 64-character hex strings (32 bytes from random_bytes)
        preview_token: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2', // ggignore
        view_count: 42,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-02T00:00:00Z',
        public_url: 'http://localhost/10.5880/GFZ.TEST.2025.001/test-resource-title',
        preview_url:
            'http://localhost/10.5880/GFZ.TEST.2025.001/test-resource-title?preview=a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
        contact_url: 'http://localhost/10.5880/GFZ.TEST.2025.001/test-resource-title/contact',
    };

    const mockOnClose = vi.fn();

    const createPreopenedPreviewWindow = () => {
        const close = vi.fn();
        const documentClose = vi.fn();
        const documentOpen = vi.fn();
        const documentWrite = vi.fn();
        const previewWindow = {
            location: { href: 'about:blank' },
            close,
            document: {
                close: documentClose,
                open: documentOpen,
                write: documentWrite,
            },
            opener: { source: 'test-opener' },
        } as unknown as Window;

        return { close, documentClose, documentOpen, documentWrite, previewWindow };
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockUsePage.mockReturnValue({
            props: { auth: { user: { can_delete_landing_pages: true, role: undefined as string | undefined } } },
        });
        window.sessionStorage.clear();
    });

    const mockModalGetRequests = ({
        landingPage = null,
        downloadSuggestions = mockDownloadUrlSuggestions,
        downloadSuggestionsError,
        domains = mockDomains,
        domainsError,
        templatesError,
        landingPageError,
    }: {
        landingPage?: LandingPageConfig | null;
        downloadSuggestions?: LandingPageDownloadUrlSuggestions;
        downloadSuggestionsError?: unknown;
        domains?: typeof mockDomains;
        domainsError?: unknown;
        templatesError?: unknown;
        landingPageError?: unknown;
    } = {}) => {
        mockApi.get.mockImplementation((url: string) => {
            if (url === `/resources/${mockResource.id}/landing-page`) {
                if (landingPageError) return Promise.reject(landingPageError);
                if (landingPage === null) {
                    return Promise.reject(new ApiError('Request failed', 404));
                }

                return Promise.resolve({ landing_page: landingPage });
            }

            if (url === '/api/landing-page-domains/list') {
                return domainsError ? Promise.reject(domainsError) : Promise.resolve({ domains });
            }

            if (url === '/api/landing-page-templates') {
                return Promise.resolve({ templates: [] });
            }

            if (url.includes('/landing-page/template-options')) {
                return templatesError ? Promise.reject(templatesError) : Promise.resolve({ templates: [] });
            }

            if (url === '/api/landing-page-download-url-suggestions') {
                if (downloadSuggestionsError) {
                    return Promise.reject(downloadSuggestionsError);
                }

                return Promise.resolve({ suggestions: downloadSuggestions });
            }

            return Promise.reject(new Error(`Unexpected GET request: ${url}`));
        });
    };

    const openDownloadInput = async () => {
        await waitFor(() =>
            expect(screen.queryByLabelText(/^Download URL$/i) ?? screen.queryByRole('button', { name: 'Add Download URL' })).not.toBeNull(),
        );
        const addButton = screen.queryByRole('button', { name: 'Add Download URL' });
        if (addButton) await userEvent.click(addButton);
        return screen.findByLabelText(/^Download URL$/i);
    };

    it('reports an unavailable custom template catalogue while retaining the modal', async () => {
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const failure = new Error('Template catalogue offline');
        mockModalGetRequests({ templatesError: failure });
        await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
        expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to load landing page template options:', failure);
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('reports an unavailable domain catalogue while retaining the modal', async () => {
        using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
        const failure = new Error('Domain catalogue offline');
        mockModalGetRequests({ domainsError: failure });
        await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
        expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to load landing page domains:', failure);
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    describe('editor leave protection', () => {
        it('reports edits to a new landing page and clears the signal after reverting them', async () => {
            const onDirtyChange = vi.fn();
            mockModalGetRequests();
            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} onDirtyChange={onDirtyChange} />,
            );

            const input = await openDownloadInput();
            await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
            await userEvent.type(input, 'https://example.org/file.zip');
            await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
            await userEvent.clear(input);
            await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
        });

        it('keeps an edited existing configuration dirty until the save succeeds', async () => {
            const onDirtyChange = vi.fn();
            mockModalGetRequests({ landingPage: mockExistingConfig });
            mockApi.put.mockResolvedValue({ message: 'Saved', landing_page: mockExistingConfig });
            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} onDirtyChange={onDirtyChange} />,
            );

            const input = (await screen.findByLabelText(/^Download URL$/i)) as HTMLInputElement;
            await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
            await userEvent.clear(input);
            await userEvent.type(input, 'https://example.org/changed.zip');
            await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
            await userEvent.click(screen.getByRole('button', { name: 'Update' }));
            await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
        });

        it('blocks edits while saving and unlocks the saved configuration afterward', async () => {
            const onDirtyChange = vi.fn();
            const savedUrl = 'https://example.org/changed.zip';
            let resolveSave!: (response: { message: string; landing_page: LandingPageConfig }) => void;
            mockApi.put.mockReturnValue(
                new Promise((resolve) => {
                    resolveSave = resolve;
                }),
            );
            mockModalGetRequests({ landingPage: mockExistingConfig });
            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} onDirtyChange={onDirtyChange} />,
            );

            const input = (await screen.findByLabelText(/^Download URL$/i)) as HTMLInputElement;
            await userEvent.clear(input);
            await userEvent.type(input, savedUrl);
            await userEvent.click(screen.getByRole('button', { name: 'Update' }));
            await waitFor(() => expect(mockApi.put).toHaveBeenCalledTimes(1));

            const fields = screen.getByTestId('setup-lp-modal-editable-fields');
            expect(fields).toBeDisabled();
            expect(fields).toHaveAttribute('inert');
            expect(fields).toHaveAttribute('aria-busy', 'true');
            expect(input).toBeDisabled();
            await userEvent.type(input, '/later');
            expect(input).toHaveValue(savedUrl);
            expect(onDirtyChange).toHaveBeenLastCalledWith(true);

            await act(async () => {
                resolveSave({ message: 'Saved', landing_page: { ...mockExistingConfig, ftp_url: savedUrl } });
            });
            await waitFor(() => expect(fields).not.toBeDisabled());
            expect(fields).not.toHaveAttribute('inert');
            expect(fields).toHaveAttribute('aria-busy', 'false');
            expect(input).toHaveValue(savedUrl);
            await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
        });

        it('restores editing and keeps unsaved changes after a failed save', async () => {
            const onDirtyChange = vi.fn();
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
            let rejectSave!: (error: Error) => void;
            mockApi.put.mockReturnValue(
                new Promise((_resolve, reject) => {
                    rejectSave = reject;
                }),
            );
            mockModalGetRequests({ landingPage: mockExistingConfig });
            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} onDirtyChange={onDirtyChange} />,
            );

            const input = (await screen.findByLabelText(/^Download URL$/i)) as HTMLInputElement;
            const editedUrl = 'https://example.org/changed.zip';
            await userEvent.clear(input);
            await userEvent.type(input, editedUrl);
            await userEvent.click(screen.getByRole('button', { name: 'Update' }));
            await waitFor(() => expect(mockApi.put).toHaveBeenCalledTimes(1));
            expect(input).toBeDisabled();

            await act(async () => {
                rejectSave(new Error('Save failed'));
            });
            await waitFor(() => expect(mockedToastError).toHaveBeenCalledWith('Failed to save landing page configuration'));
            expect(input).not.toBeDisabled();
            expect(input).toHaveValue(editedUrl);
            expect(onDirtyChange).toHaveBeenLastCalledWith(true);
            consoleError.mockRestore();
        });
    });

    describe('Automatic download workflow', () => {
        it('starts empty and opening the input alone does not create an unsaved configuration', async () => {
            mockModalGetRequests();
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            expect(await screen.findByRole('button', { name: 'Add Download URL' })).toBeInTheDocument();
            expect(screen.queryByRole('checkbox', { name: /no data available/i })).not.toBeInTheDocument();
            const input = await openDownloadInput();
            await waitFor(() => expect(input).toHaveFocus());
            expect(screen.queryByText(/You have unsaved changes/)).not.toBeInTheDocument();
            expect(window.sessionStorage.getItem('setup-landing-page-modal:draft:123')).toBeNull();
        });

        it('removes the primary URL and descriptors and restores the empty state and focus', async () => {
            const user = userEvent.setup();
            const config = { ...mockExistingConfig, primary_download_label: 'Archive', ftp_format_id: 5, ftp_size_id: 6 };
            mockModalGetRequests({ landingPage: config });
            mockApi.put.mockResolvedValue({ landing_page: { ...config, ftp_url: null } });
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            await user.click(await screen.findByRole('button', { name: 'Remove download URL' }));
            await waitFor(() => expect(screen.getByRole('button', { name: 'Add Download URL' })).toHaveFocus());
            await user.click(screen.getByRole('button', { name: /Update/i }));
            await waitFor(() =>
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.any(String),
                    expect.objectContaining({
                        ftp_url: null,
                        primary_download_label: null,
                        activate_downloads: false,
                    }),
                ),
            );
        });

        it('does not activate protected downloads when a legacy draft contains an unchecked flag', async () => {
            const user = userEvent.setup();
            const config = { ...mockExistingConfig, download_activation_required: true, downloads_unavailable: true };
            mockModalGetRequests({ landingPage: config });
            mockApi.put.mockResolvedValue({ landing_page: config });
            window.sessionStorage.setItem(
                'setup-landing-page-modal:draft:123',
                JSON.stringify({
                    template: 'default_gfz',
                    ftpUrl: 'https://example.org/edited.zip',
                    downloadsUnavailable: false,
                    activateDownloads: true,
                }),
            );
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            expect(await screen.findByRole('button', { name: 'Activate downloads' })).toBeInTheDocument();
            await user.click(screen.getByRole('button', { name: /Update/i }));
            await waitFor(() => expect(mockApi.put).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ activate_downloads: false })));
            expect(mockApi.put.mock.calls[0][1]).not.toHaveProperty('downloads_unavailable');
        });

        it('reloads suggestion ordering after the modal is reopened', async () => {
            mockModalGetRequests();
            const { rerender } = await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            await openDownloadInput();
            await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith('/api/landing-page-download-url-suggestions'));
            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={false} onClose={mockOnClose} />);
            mockModalGetRequests({ downloadSuggestions: { domains: [{ value: 'https://datapub.gfz.de/download', usage_count: 0 }], urls: [] } });
            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            await openDownloadInput();
            await waitFor(() =>
                expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['https://datapub.gfz.de/download0x']),
            );
        });
    });

    describe('Rendering', () => {
        it('renders modal when open', async () => {
            // Mock 404 response (no landing page exists yet)
            mockModalGetRequests({ domains: [] });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
                expect(screen.getByText(/Setup Landing Page/i)).toBeInTheDocument();
            });
        });

        it('does not render when closed', async () => {
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={false} onClose={mockOnClose} />);

            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        it('displays resource information in description', async () => {
            // Mock 404 response (no landing page exists yet)
            mockModalGetRequests({ domains: [] });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                // Component shows title if available, otherwise "Resource #${id}".
                // Scope to the title testid: Radix Tooltip adds a VisuallyHidden
                // accessibility node that also contains the title text, so a
                // plain `getByText` would match more than one element.
                expect(screen.getByTestId('setup-lp-modal-resource-title')).toHaveTextContent('Test Resource Title');
            });
        });
    });

    describe('Form Fields', () => {
        it('renders all form fields', async () => {
            // Mock 404 response (no landing page exists yet)
            mockModalGetRequests({ domains: [] });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByLabelText(/Landing Page Template/i)).toBeInTheDocument();
                expect(screen.getByRole('button', { name: 'Add Download URL' })).toBeInTheDocument();
                expect(screen.getByLabelText(/Publish Landing Page/i)).toBeInTheDocument();
            });
        });

        it('shows default template value', async () => {
            // Mock 404 response (no landing page exists yet)
            mockModalGetRequests({ domains: [] });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByText(/Templates Resources/i)).toBeInTheDocument();
            });
        });

        it('treats the human-readable Physical Object name as an IGSN resource', async () => {
            mockModalGetRequests({ domains: [] });

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={{ ...mockResource, resourcetypegeneral: 'Physical Object' }}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            await waitFor(() => {
                expect(screen.getByRole('combobox', { name: /landing page template/i })).toHaveTextContent('Templates IGSN');
            });

            await user.click(screen.getByRole('combobox', { name: /landing page template/i }));

            const optionsList = screen.getByRole('listbox');
            expect(optionsList).toHaveTextContent('Templates IGSN');
            expect(optionsList).toHaveTextContent('External Landing Page');
            expect(optionsList).not.toHaveTextContent('Templates Resources');
            expect(screen.queryByLabelText(/^Download URL$/i)).not.toBeInTheDocument();
        });

        it('loads existing configuration', async () => {
            mockApi.get.mockResolvedValue({ landing_page: mockExistingConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                const ftpInput = screen.getByLabelText(/^Download URL$/i) as HTMLInputElement;
                expect(ftpInput.value).toBe(mockExistingConfig.ftp_url);
            });
        });

        it('does not render resource format or size selectors in the landing-page modal', async () => {
            const descriptorConfig: LandingPageConfig = {
                ...mockExistingConfig,
                ftp_format_id: 7,
                ftp_size_id: 8,
                available_formats: [{ id: 7, value: 'application/zip' }],
                available_sizes: [{ id: 8, label: '2 MiB', content_size: '2097152' }],
            };
            mockApi.get.mockResolvedValue({ landing_page: descriptorConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            expect(await openDownloadInput()).toBeInTheDocument();
            expect(screen.queryByTestId('primary-download-format')).not.toBeInTheDocument();
            expect(screen.queryByTestId('primary-download-size')).not.toBeInTheDocument();
        });

        it('offers explicit activation for protected existing downloads', async () => {
            mockApi.get.mockResolvedValue({
                landing_page: {
                    ...mockExistingConfig,
                    downloads_unavailable: true,
                    download_activation_required: true,
                },
            });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            expect(await screen.findByRole('button', { name: 'Activate downloads' })).toBeInTheDocument();
        });

        it('keeps the download URL value when protected downloads are activated', async () => {
            mockApi.get.mockResolvedValue({ landing_page: { ...mockExistingConfig, download_activation_required: true } });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = await openDownloadInput();
            await user.click(screen.getByRole('button', { name: 'Activate downloads' }));

            expect(ftpInput).toHaveValue(mockExistingConfig.ftp_url);
        });

        it('shows grouped download url suggestions when the field receives focus', async () => {
            mockModalGetRequests();

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = await openDownloadInput();
            await user.click(ftpInput);

            await waitFor(() => {
                expect(mockApi.get).toHaveBeenCalledWith('/api/landing-page-download-url-suggestions');
            });

            expect(screen.getByText('Suggested domains')).toBeInTheDocument();
            expect(screen.getByText('Previously used full URLs')).toBeInTheDocument();
            expect(screen.getByText('https://datapub.gfz.de/')).toBeInTheDocument();
            expect(screen.getByText('https://datapub.gfz.de/download/10.5880.DIGIS.E.2025.002-aYVBW')).toBeInTheDocument();
        });

        it('exposes the download url input as a combobox for assistive technology', async () => {
            mockModalGetRequests();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = await openDownloadInput();

            expect(ftpInput).toHaveAttribute('role', 'combobox');
            expect(ftpInput).toHaveAttribute('aria-autocomplete', 'list');
        });

        it('filters suggestions and lets the user keep editing after choosing a domain', async () => {
            mockModalGetRequests();

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = await openDownloadInput();

            await user.click(ftpInput);
            await user.type(ftpInput, 'archive');

            expect(screen.queryByText('https://datapub.gfz.de/')).not.toBeInTheDocument();
            expect(screen.getByText('https://archive.gfz.de/')).toBeInTheDocument();

            await user.clear(ftpInput);
            await user.click(screen.getByText('https://datapub.gfz.de/'));

            expect(ftpInput).toHaveValue('https://datapub.gfz.de/');

            await user.type(ftpInput, 'download/custom-file');

            expect(ftpInput).toHaveValue('https://datapub.gfz.de/download/custom-file');
        });

        it('inserts the full url when a full-url suggestion is selected', async () => {
            mockModalGetRequests();

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = await openDownloadInput();

            await user.click(ftpInput);
            await user.click(screen.getByText('https://datapub.gfz.de/download/10.5880.DIGIS.E.2025.002-aYVBW'));

            expect(ftpInput).toHaveValue('https://datapub.gfz.de/download/10.5880.DIGIS.E.2025.002-aYVBW');
        });

        it('supports keyboard navigation and selection for download url suggestions', async () => {
            mockModalGetRequests();

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = await openDownloadInput();

            await user.click(ftpInput);

            await waitFor(() => {
                expect(screen.getByRole('listbox')).toBeInTheDocument();
            });

            await user.keyboard('{ArrowDown}');

            expect(ftpInput).toHaveAttribute('aria-activedescendant', 'ftp-url-domain-suggestion-0');

            await user.keyboard('{Enter}');

            expect(ftpInput).toHaveValue('https://datapub.gfz.de/');
            expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
        });

        it('allows adding a primary URL when imported files contain only historical placeholders', async () => {
            const config = { ...mockExistingConfig, ftp_url: null, files: [{ id: 1, url: '#', position: 0 }] };
            mockModalGetRequests({ landingPage: config });
            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} existingConfig={config} isOpen={true} onClose={mockOnClose} />,
            );
            expect(await screen.findByText('Imported Download Files')).toBeInTheDocument();
            await openDownloadInput();
            expect(screen.getByRole('combobox', { name: /^Download URL$/ })).toBeEnabled();
        });

        it('does not fetch suggestions when imported files replace the primary URL editor', async () => {
            mockModalGetRequests({
                landingPage: {
                    ...mockExistingConfig,
                    files: [
                        {
                            id: 1,
                            url: 'https://legacy.gfz.de/download/file-one.zip',
                            position: 0,
                        },
                    ],
                },
            });

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={mockResource}
                    existingConfig={{
                        ...mockExistingConfig,
                        files: [
                            {
                                id: 1,
                                url: 'https://legacy.gfz.de/download/file-one.zip',
                                position: 0,
                            },
                        ],
                    }}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            expect(await screen.findByText('Imported Download Files')).toBeInTheDocument();
            expect(screen.queryByLabelText(/^Download URL$/i)).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'Add Download URL' })).not.toBeInTheDocument();

            expect(mockApi.get).not.toHaveBeenCalledWith('/api/landing-page-download-url-suggestions');
        });

        it('explains protected imported files before explicit activation', async () => {
            mockModalGetRequests({
                landingPage: {
                    ...mockExistingConfig,
                    download_activation_required: true,
                    files: [
                        {
                            id: 1,
                            url: 'https://legacy.gfz.de/download/file-one.zip',
                            position: 0,
                        },
                    ],
                },
            });

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={mockResource}
                    existingConfig={{
                        ...mockExistingConfig,
                        download_activation_required: true,
                        files: [
                            {
                                id: 1,
                                url: 'https://legacy.gfz.de/download/file-one.zip',
                                position: 0,
                            },
                        ],
                    }}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            expect(await screen.findByText('Existing downloads are currently hidden')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Activate downloads' })).toBeInTheDocument();
        });

        it('keeps the modal usable when loading download url suggestions fails', async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
            const failure = new Error('Network error');
            mockModalGetRequests({
                downloadSuggestionsError: failure,
            });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = await openDownloadInput();
            await user.click(ftpInput);

            await waitFor(() => {
                expect(mockApi.get).toHaveBeenCalledWith('/api/landing-page-download-url-suggestions');
            });

            expect(mockedToastError).not.toHaveBeenCalled();
            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to load landing page download URL suggestions:', failure);
            expect(screen.getByText('No matching suggestions.')).toBeInTheDocument();

            await user.type(ftpInput, 'https://manual.example.org/file.zip');
            expect(ftpInput).toHaveValue('https://manual.example.org/file.zip');
        });

        it('edits and persists the primary download button label', async () => {
            const config = {
                ...mockExistingConfig,
                primary_download_label: 'Download data',
            };
            mockModalGetRequests({ landingPage: config });
            mockApi.put.mockResolvedValue({ message: 'Updated', landing_page: config });
            mockApi.delete.mockResolvedValue({});
            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} existingConfig={config} isOpen={true} onClose={mockOnClose} />,
            );

            const labelInput = await screen.findByLabelText(/^Button label$/i);
            expect(labelInput).toHaveValue('Download data');
            await user.clear(labelInput);
            await user.type(labelInput, 'Download data via IGETS Database');
            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        primary_download_label: 'Download data via IGETS Database',
                    }),
                );
            });
        });

        it('allows editing an imported file label without submitting its read-only URL', async () => {
            const config = {
                ...mockExistingConfig,
                files: [
                    {
                        id: 7,
                        url: 'https://legacy.gfz.de/download/model.zip',
                        label: 'Old label',
                        position: 0,
                    },
                    {
                        id: 8,
                        url: 'https://legacy.gfz.de/download/documentation.pdf',
                        label: 'Documentation',
                        position: 1,
                    },
                ],
            };
            mockModalGetRequests({ landingPage: config });
            mockApi.put.mockResolvedValue({ message: 'Updated', landing_page: config });
            mockApi.delete.mockResolvedValue({});
            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} existingConfig={config} isOpen={true} onClose={mockOnClose} />,
            );

            const labelInput = await screen.findByLabelText(/model\.zip/i);
            expect(screen.getByLabelText(/documentation\.pdf/i)).toHaveValue('Documentation');
            expect(labelInput).toHaveValue('Old label');
            await user.clear(labelInput);
            await user.type(labelInput, 'Download model data');
            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => expect(mockApi.put).toHaveBeenCalled());
            const payload = mockApi.put.mock.calls.at(-1)?.[1] as { files?: Array<Record<string, unknown>> };
            expect(payload.files).toEqual([
                {
                    id: 7,
                    label: 'Download model data',
                },
                {
                    id: 8,
                    label: 'Documentation',
                },
            ]);
            expect(payload.files?.[0]).not.toHaveProperty('url');
        });

        it('normalizes a legacy Physical Object config passed via props to the IGSN template', async () => {
            mockModalGetRequests({ domains: [] });
            mockApi.put.mockResolvedValue({
                landing_page: {
                    ...mockExistingConfig,
                    template: 'default_gfz_igsn',
                    ftp_url: null,
                    landing_page_template_id: null,
                },
            });

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={{ ...mockResource, resourcetypegeneral: 'Physical Object' }}
                    existingConfig={{ ...mockExistingConfig, template: 'default_gfz', landing_page_template_id: null }}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            await waitFor(() => {
                expect(screen.getByRole('combobox', { name: /landing page template/i })).toHaveTextContent('Templates IGSN');
            });

            expect(screen.queryByLabelText(/^Download URL$/i)).not.toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        landing_page_template_id: null,
                    }),
                );
            });

            expect(mockApi.put.mock.calls.at(-1)?.[1]).not.toHaveProperty('ftp_url');
        });
    });

    describe('API Integration', () => {
        it('fetches existing config on mount', async () => {
            mockApi.get.mockResolvedValue({ landing_page: mockExistingConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(mockApi.get).toHaveBeenCalledWith(expect.stringContaining(`/resources/${mockResource.id}/landing-page`));
            });
        });

        it('normalizes a legacy Physical Object config loaded from the server before update', async () => {
            const legacyConfig = {
                ...mockExistingConfig,
                template: 'default_gfz',
                landing_page_template_id: null,
                status: 'draft' as const,
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-domains/list') return Promise.resolve({ domains: [] });
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ templates: [] });
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes(`/resources/${mockResource.id}/landing-page`)) {
                    return Promise.resolve({ landing_page: legacyConfig });
                }

                return Promise.reject(new ApiError('Request failed', 404));
            });
            mockApi.put.mockResolvedValue({
                landing_page: {
                    ...legacyConfig,
                    template: 'default_gfz_igsn',
                    ftp_url: null,
                    landing_page_template_id: null,
                },
            });

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={{ ...mockResource, resourcetypegeneral: 'Physical Object' }}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            await waitFor(() => {
                expect(screen.getByRole('combobox', { name: /landing page template/i })).toHaveTextContent('Templates IGSN');
            });

            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        landing_page_template_id: null,
                    }),
                );
            });

            expect(mockApi.put.mock.calls.at(-1)?.[1]).not.toHaveProperty('ftp_url');
        });

        it('preserves a matching igsn custom template when a legacy Physical Object config is normalized', async () => {
            const legacyConfig = {
                ...mockExistingConfig,
                template: 'default_gfz',
                landing_page_template_id: 9,
                landing_page_template: {
                    id: 9,
                    name: 'Legacy Sample Layout',
                    slug: 'legacy-sample-layout',
                    is_default: false,
                    template_type: 'igsn' as const,
                    logo_path: null,
                    logo_url: null,
                    right_column_order: [],
                    left_column_order: [],
                },
                status: 'draft' as const,
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-domains/list') return Promise.resolve({ domains: [] });
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({
                        templates: [legacyConfig.landing_page_template],
                    });
                }

                if (url.includes(`/resources/${mockResource.id}/landing-page`)) {
                    return Promise.resolve({ landing_page: legacyConfig });
                }

                return Promise.reject(new ApiError('Request failed', 404));
            });
            mockApi.put.mockResolvedValue({
                landing_page: {
                    ...legacyConfig,
                    template: 'default_gfz_igsn',
                    ftp_url: null,
                },
            });

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={{ ...mockResource, resourcetypegeneral: 'Physical Object' }}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            await waitFor(() => {
                expect(screen.getByLabelText(/Landing Page Template/i)).toHaveTextContent('Legacy Sample Layout');
            });

            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        landing_page_template_id: 9,
                    }),
                );
            });
        });

        it('creates new landing page config', async () => {
            // Mock 404 response (no landing page exists yet)
            mockModalGetRequests({ domains: [] });
            mockApi.post.mockResolvedValue({
                landing_page: {
                    ...mockExistingConfig,
                    status: 'draft',
                },
            });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Fill FTP URL (use full label text)
            const ftpInput = await openDownloadInput();
            await user.clear(ftpInput);
            await user.type(ftpInput, 'https://datapub.gfz-potsdam.de/download/new-data');

            // Submit (creates preview in draft mode by default)
            const saveButton = screen.getByRole('button', { name: /Create Preview/i });
            await user.click(saveButton);

            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz',
                        ftp_url: 'https://datapub.gfz-potsdam.de/download/new-data',
                        status: 'draft',
                    }),
                );
            });
        });

        it('selects and submits a machine-readable role for an additional link', async () => {
            mockModalGetRequests({ domains: [] });
            mockApi.post.mockResolvedValue({
                landing_page: {
                    ...mockExistingConfig,
                    status: 'draft',
                },
            });
            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await user.click(await screen.findByRole('button', { name: /Add Link/i }));
            await user.type(screen.getByPlaceholderText('Display text'), 'Download package');
            await user.type(screen.getByPlaceholderText('https://...'), 'https://example.org/package.zip');
            await user.click(screen.getByRole('combobox', { name: 'Link role' }));
            await user.click(await screen.findByRole('option', { name: 'Direct download' }));
            await user.click(screen.getByRole('button', { name: /Create Preview/i }));

            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        links: [
                            {
                                url: 'https://example.org/package.zip',
                                label: 'Download package',
                                kind: 'download',
                                position: 0,
                            },
                        ],
                    }),
                );
            });
        });

        it('passes a preopened preview tab to onSuccess when auto-opening after save is requested', async () => {
            mockModalGetRequests({ domains: [] });
            const landingPage = {
                ...mockExistingConfig,
                status: 'draft' as const,
            };
            mockApi.post.mockResolvedValue({
                message: 'Landing page created',
                landing_page: landingPage,
            });
            const onSuccess = vi.fn();
            const { documentWrite, previewWindow } = createPreopenedPreviewWindow();
            const mockOpen = vi.fn().mockReturnValue(previewWindow);
            vi.stubGlobal('open', mockOpen);

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={mockResource}
                    isOpen={true}
                    onClose={mockOnClose}
                    onSuccess={onSuccess}
                    openPreviewOnSuccess={true}
                />,
            );

            await user.click(await screen.findByRole('button', { name: /Create Preview/i }));

            expect(mockOpen).toHaveBeenCalledWith('about:blank', '_blank');
            expect(documentWrite).toHaveBeenCalledWith(expect.stringContaining('name="referrer"'));
            expect(documentWrite).toHaveBeenCalledWith(expect.stringContaining('content="no-referrer"'));
            expect(previewWindow.opener).toBeNull();
            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({ template: 'default_gfz', status: 'draft' }),
                );
            });
            expect(onSuccess).toHaveBeenCalledWith(landingPage, previewWindow);
            expect(previewWindow.location.href).toBe('about:blank');

            vi.unstubAllGlobals();
        });

        it('does not save when the auto-open preview tab is blocked', async () => {
            mockModalGetRequests({ domains: [] });
            const mockOpen = vi.fn().mockReturnValue(null);
            vi.stubGlobal('open', mockOpen);

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={mockResource}
                    isOpen={true}
                    onClose={mockOnClose}
                    openPreviewOnSuccess={true}
                />,
            );

            await user.click(await screen.findByRole('button', { name: /Create Preview/i }));

            expect(mockOpen).toHaveBeenCalledWith('about:blank', '_blank');
            expect(mockApi.post).not.toHaveBeenCalled();
            expect(mockedToastError).toHaveBeenCalledWith('Your browser blocked the landing page tab. Please allow pop-ups for ERNIE and try again.');

            vi.unstubAllGlobals();
        });

        it('closes the preopened preview tab when auto-open save fails', async () => {
            mockModalGetRequests({ domains: [] });
            mockApi.post.mockRejectedValue(new ApiError('Request failed', 500, { message: 'Preview save failed.' }));
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            const { close, previewWindow } = createPreopenedPreviewWindow();
            const mockOpen = vi.fn().mockReturnValue(previewWindow);
            vi.stubGlobal('open', mockOpen);

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={mockResource}
                    isOpen={true}
                    onClose={mockOnClose}
                    openPreviewOnSuccess={true}
                />,
            );

            await user.click(await screen.findByRole('button', { name: /Create Preview/i }));

            expect(mockOpen).toHaveBeenCalledWith('about:blank', '_blank');
            await waitFor(() => {
                expect(mockedToastError).toHaveBeenCalledWith('Preview save failed.');
            });
            expect(close).toHaveBeenCalledTimes(1);
            expect(previewWindow.location.href).toBe('about:blank');
            expect(consoleSpy).toHaveBeenCalledWith('Failed to save landing page:', expect.any(Object));

            consoleSpy.mockRestore();
            vi.unstubAllGlobals();
        });

        it('creates automatic downloads without an explicit activation', async () => {
            mockModalGetRequests({ domains: [] });
            mockApi.post.mockResolvedValue({
                landing_page: {
                    ...mockExistingConfig,
                    activate_downloads: false,
                    status: 'draft',
                },
            });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = await openDownloadInput();
            await user.type(ftpInput, 'https://datapub.gfz-potsdam.de/download/no-data-record.zip');
            await user.click(screen.getByRole('button', { name: /Create Preview/i }));

            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz',
                        ftp_url: 'https://datapub.gfz-potsdam.de/download/no-data-record.zip',
                        activate_downloads: false,
                    }),
                );
            });
        });

        it('clears ftp_url when a Physical Object is saved through the shared modal', async () => {
            mockModalGetRequests({ domains: [] });
            mockApi.post.mockResolvedValue({
                landing_page: {
                    ...mockExistingConfig,
                    template: 'default_gfz_igsn',
                    ftp_url: null,
                    status: 'draft',
                },
            });

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={{ ...mockResource, resourcetypegeneral: 'Physical Object' }}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByRole('button', { name: /Create Preview/i }));

            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                    }),
                );
            });

            expect(mockApi.post.mock.calls.at(-1)?.[1]).not.toHaveProperty('ftp_url');
        });

        it('updates existing landing page config', async () => {
            mockApi.get.mockResolvedValue({ landing_page: mockExistingConfig });
            mockApi.put.mockResolvedValue({ landing_page: mockExistingConfig });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Change FTP URL (use full label text)
            const ftpInput = screen.getByLabelText(/^Download URL$/i);
            await user.clear(ftpInput);
            await user.type(ftpInput, 'https://datapub.gfz-potsdam.de/download/updated-data');

            // Submit
            const updateButton = screen.getByRole('button', { name: /Update/i });
            await user.click(updateButton);

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        ftp_url: 'https://datapub.gfz-potsdam.de/download/updated-data',
                    }),
                );
            });
        });

        it('explicitly activates downloads while preserving the saved download URL', async () => {
            const draftConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft',
                downloads_unavailable: true,
                download_activation_required: true,
            };
            mockApi.get.mockResolvedValue({ landing_page: draftConfig });
            mockApi.put.mockResolvedValue({
                landing_page: {
                    ...draftConfig,
                    downloads_unavailable: true,
                },
            });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await user.click(await screen.findByRole('button', { name: 'Activate downloads' }));
            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz',
                        ftp_url: draftConfig.ftp_url,
                        activate_downloads: true,
                        status: 'draft',
                    }),
                );
            });
        });

        it('removes draft landing page preview', async () => {
            const onSuccess = vi.fn();
            // Use a draft config (not published)
            const draftConfig = { ...mockExistingConfig, status: 'draft' as const };
            mockApi.get.mockResolvedValue({ landing_page: draftConfig });
            mockApi.delete.mockResolvedValue({ message: 'Landing page deleted successfully' });

            // Mock window.confirm to return true
            vi.stubGlobal(
                'confirm',
                vi.fn(() => true),
            );

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} onSuccess={onSuccess} />,
            );

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Click remove preview button (only available for draft configs)
            const removePreviewButton = screen.getByRole('button', { name: /Remove Preview/i });

            await user.click(removePreviewButton);

            await waitFor(() => {
                expect(mockApi.delete).toHaveBeenCalledWith(expect.stringContaining(`/resources/${mockResource.id}/landing-page`));
            });
            expect(onSuccess).toHaveBeenCalledWith(null);

            // Cleanup
            vi.unstubAllGlobals();
        });

        it('does not show remove button for published landing pages', async () => {
            // Published landing pages cannot be depublished because DOIs are persistent
            mockApi.get.mockResolvedValue({ landing_page: mockExistingConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Verify no Depublish or Remove Preview button is shown for published config
            expect(screen.queryByRole('button', { name: /Depublish/i })).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /Remove Preview/i })).not.toBeInTheDocument();
        });
        it('does not show remove button without landing page delete permission', async () => {
            mockUsePage.mockReturnValue({
                props: { auth: { user: { can_delete_landing_pages: false, role: undefined } } },
            });
            mockApi.get.mockResolvedValue({ landing_page: { ...mockExistingConfig, status: 'draft' } });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            expect(screen.queryByRole('button', { name: /Remove Preview/i })).not.toBeInTheDocument();
        });

        it('disables publish toggle for already published landing pages', async () => {
            // Published landing pages cannot be unpublished because DOIs are persistent
            mockApi.get.mockResolvedValue({ landing_page: mockExistingConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // The publish switch should be disabled for published configs
            const publishSwitch = screen.getByRole('switch');
            expect(publishSwitch).toBeDisabled();

            // Check for DOI persistence message
            expect(screen.getByText(/DOIs are persistent/i)).toBeInTheDocument();
        });
    });

    describe('Preview URLs', () => {
        it('displays preview URL for draft configs', async () => {
            const draftConfig = { ...mockExistingConfig, status: 'draft' as const };
            mockApi.get.mockResolvedValue({ landing_page: draftConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                // Check for the label
                expect(screen.getByText(/Preview URL/i)).toBeInTheDocument();
                // Check that the URL input field exists and contains the preview URL
                // Preview tokens are 64-character hex strings, validate format not specific value
                const urlInputs = screen.getAllByDisplayValue(new RegExp(`\\?preview=[a-f0-9]{64}`));
                expect(urlInputs.length).toBeGreaterThan(0);
            });
        });

        it('displays public URL for published configs', async () => {
            mockApi.get.mockResolvedValue({ landing_page: mockExistingConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                // Check for the label
                expect(screen.getByText(/Public URL/i)).toBeInTheDocument();
                // Check that the URL input field exists with semantic URL (DOI-based)
                const urlInput = screen.getByDisplayValue(new RegExp(`10\\.5880/GFZ\\.TEST\\.2025\\.001/test-resource-title`));
                expect(urlInput).toBeInTheDocument();
            });
        });

        it('copies preview URL to clipboard', async () => {
            const draftConfig = { ...mockExistingConfig, status: 'draft' as const };
            mockApi.get.mockResolvedValue({ landing_page: draftConfig });

            // Spy on navigator.clipboard.writeText
            const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            // Wait for modal and config to load
            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Wait for the preview URL section to appear
            await waitFor(() => {
                expect(screen.getByText(/Preview URL \(Draft Mode\)/i)).toBeInTheDocument();
            });

            // Find and click the copy button
            const copyButton = screen.getByTitle('Copy preview URL');

            await user.click(copyButton);

            // Small delay to allow async operations
            await new Promise((resolve) => setTimeout(resolve, 100));

            // Verify clipboard was called with the preview URL containing a valid token format
            expect(writeTextSpy).toHaveBeenCalledTimes(1);
            expect(writeTextSpy).toHaveBeenCalledWith(expect.stringMatching(/preview=[a-f0-9]{64}/));

            writeTextSpy.mockRestore();
        });
    });

    describe('Manual review', () => {
        const available: LandingPageReviewStatus = { manual: false, public_status: 'curation', disabled_reason: null };
        const inReview: LandingPageReviewStatus = { manual: true, public_status: 'review', disabled_reason: null };
        const draft = { ...mockExistingConfig, status: 'draft' as const, review_status: available };

        it('saves from the keyboard without submitting other edits or advancing the editor workflow', async () => {
            const user = userEvent.setup();
            const onSuccess = vi.fn();
            const onReviewStatusChanged = vi.fn();
            mockModalGetRequests({ landingPage: draft });
            const pending = Promise.withResolvers<{ review_status: LandingPageReviewStatus }>();
            mockApi.put.mockReturnValueOnce(pending.promise);
            await render(
                <SetupLandingPageModal
                    context="editor-registration"
                    resource={mockResource}
                    isOpen
                    onClose={mockOnClose}
                    onSuccess={onSuccess}
                    onReviewStatusChanged={onReviewStatusChanged}
                />,
            );
            const download = await screen.findByLabelText('Download URL');
            await user.clear(download);
            await user.type(download, 'https://example.org/unsaved');
            await user.click(screen.getByTitle('Copy preview URL'));
            expect(mockApi.put).not.toHaveBeenCalled();

            const toggle = screen.getByRole('switch', { name: 'Resource in review' });
            toggle.focus();
            await user.keyboard(' ');
            expect(toggle).toBeDisabled();
            expect(mockApi.put).toHaveBeenCalledExactlyOnceWith('/resources/123/landing-page/review-status', {
                landing_page_id: 1,
                enabled: true,
            });
            await act(async () => pending.resolve({ review_status: inReview }));
            expect(toggle).toBeChecked();
            expect(download).toHaveValue('https://example.org/unsaved');
            expect(onReviewStatusChanged).toHaveBeenCalledExactlyOnceWith('review');

            mockApi.put.mockResolvedValueOnce({ review_status: available });
            await user.click(toggle);
            expect(mockApi.put).toHaveBeenLastCalledWith('/resources/123/landing-page/review-status', { landing_page_id: 1, enabled: false });
            expect(toggle).not.toBeChecked();
            expect(onSuccess).not.toHaveBeenCalled();
            expect(mockOnClose).not.toHaveBeenCalled();
            expect(mockApi.post).not.toHaveBeenCalled();
            expect(mockApi.delete).not.toHaveBeenCalled();
        });

        it.each([
            { status: { ...available, public_status: 'draft' as const, disabled_reason: 'Complete and save the required fields.' }, checked: false },
            { status: { ...available, public_status: 'review' as const, disabled_reason: 'Already in Review.' }, checked: true },
        ])('displays the server reason for a read-only $status.public_status status', async ({ status, checked }) => {
            mockModalGetRequests({ landingPage: { ...draft, review_status: status } });
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            const toggle = await screen.findByRole('switch', { name: 'Resource in review' });
            expect(toggle).toBeDisabled();
            expect(toggle).toHaveAttribute('aria-checked', String(checked));
            expect(toggle).toHaveAccessibleDescription(status.disabled_reason);
        });

        it('sets a review without a manual choice to draft', async () => {
            const user = userEvent.setup();
            const onReviewStatusChanged = vi.fn();
            mockModalGetRequests({ landingPage: { ...draft, review_status: { ...inReview, manual: false } } });
            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={mockResource}
                    isOpen
                    onClose={mockOnClose}
                    onReviewStatusChanged={onReviewStatusChanged}
                />,
            );
            const toggle = await screen.findByRole('switch', { name: 'Resource in review' });
            expect(toggle).toBeChecked();
            expect(toggle).toBeEnabled();
            expect(toggle).toHaveAccessibleDescription(/turn this off to set the resource to draft/i);

            mockApi.put.mockResolvedValueOnce({ review_status: { ...available, public_status: 'draft' } });
            await user.click(toggle);
            expect(mockApi.put).toHaveBeenCalledExactlyOnceWith('/resources/123/landing-page/review-status', { landing_page_id: 1, enabled: false });
            expect(toggle).not.toBeChecked();
            expect(toggle).toHaveAccessibleDescription('Saves immediately without sending email.');
            expect(onReviewStatusChanged).toHaveBeenCalledExactlyOnceWith('draft');
        });

        it('permits removing a suspended manual choice', async () => {
            mockModalGetRequests({ landingPage: { ...draft, review_status: { ...inReview, public_status: 'draft' } } });
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            const toggle = await screen.findByRole('switch', { name: 'Resource in review' });
            expect(toggle).toBeChecked();
            expect(toggle).toBeEnabled();
            expect(toggle).toHaveAccessibleDescription(/review resumes/i);
        });

        it('keeps the copy action available when the server omits the review control', async () => {
            mockModalGetRequests({ landingPage: { ...draft, review_status: undefined } });
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            expect(await screen.findByTitle('Copy preview URL')).toBeEnabled();
            expect(screen.queryByRole('switch', { name: 'Resource in review' })).not.toBeInTheDocument();
        });

        it('recovers the confirmed status after a lost response without overwriting the form', async () => {
            const user = userEvent.setup();
            mockModalGetRequests({ landingPage: draft });
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            const input = await screen.findByLabelText('Download URL');
            await user.clear(input);
            mockApi.put.mockRejectedValueOnce(new Error('Connection reset'));
            mockModalGetRequests({ landingPage: { ...draft, review_status: inReview } });
            await user.click(screen.getByRole('switch', { name: 'Resource in review' }));
            expect(mockedToastError).toHaveBeenCalledWith('Failed to update the review status.');
            expect(screen.getByRole('switch', { name: 'Resource in review' })).toBeChecked();
            expect(input).toHaveValue('');
        });

        it.each(['deleted', 'replaced'])('removes an obsolete link after the preview is %s', async (change) => {
            const user = userEvent.setup();
            mockModalGetRequests({ landingPage: draft });
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            const toggle = await screen.findByRole('switch', { name: 'Resource in review' });
            mockApi.put.mockRejectedValueOnce(new ApiError('Request failed', 409, { message: 'Reopen setup.' }));
            mockModalGetRequests({ landingPage: change === 'deleted' ? null : { ...draft, id: 2 } });
            await user.click(toggle);
            expect(mockedToastError).toHaveBeenCalledWith('Reopen setup.');
            expect(screen.queryByTitle('Copy preview URL')).not.toBeInTheDocument();
        });
    });

    describe('Publish Toggle', () => {
        it('toggles between draft and published status', async () => {
            const draftConfig = { ...mockExistingConfig, status: 'draft' as const };
            mockApi.get.mockResolvedValue({ landing_page: draftConfig });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Should show as draft initially - switch should NOT be checked
            const publishSwitch = screen.getByRole('switch', { name: /Publish Landing Page/i });
            expect(publishSwitch).not.toBeChecked();

            // Toggle to published
            await user.click(publishSwitch);
            expect(publishSwitch).toBeChecked();
        });
    });

    describe('Preview Button', () => {
        it('opens preview in new tab', async () => {
            mockApi.get.mockResolvedValue({ landing_page: mockExistingConfig });

            // Mock window.open
            const mockOpen = vi.fn();
            vi.stubGlobal('open', mockOpen);

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Get the Preview button with Eye icon (not the "Remove Preview" destructive button)
            const previewButtons = screen.getAllByRole('button', { name: /Preview/i });
            const previewButton = previewButtons.find((btn) => btn.className.includes('outline') || btn.textContent?.trim() === 'Preview');
            expect(previewButton).toBeDefined();
            await user.click(previewButton!);

            // Should open the preview_url from the config (semantic URL with preview token)
            expect(mockOpen).toHaveBeenCalledWith(
                expect.stringContaining('10.5880/GFZ.TEST.2025.001/test-resource-title'),
                '_blank',
                'noopener,noreferrer',
            );

            vi.unstubAllGlobals();
        });

        it('sends explicit activation in the session preview payload for unsaved changes', async () => {
            const draftConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft',
                downloads_unavailable: true,
                download_activation_required: true,
            };
            mockApi.get.mockResolvedValue({ landing_page: draftConfig });
            mockApi.post.mockResolvedValue({ preview_url: '/resources/123/landing-page/preview' });

            const { previewWindow } = createPreopenedPreviewWindow();
            const mockOpen = vi.fn().mockReturnValue(previewWindow);
            vi.stubGlobal('open', mockOpen);

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await user.click(await screen.findByRole('button', { name: 'Activate downloads' }));
            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(mockOpen).toHaveBeenCalledWith('about:blank', '_blank');
            expect(previewWindow.opener).toBeNull();
            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page/preview`),
                    expect.objectContaining({
                        template: 'default_gfz',
                        ftp_url: draftConfig.ftp_url,
                        activate_downloads: true,
                    }),
                );
            });

            await waitFor(() => {
                expect(previewWindow.location.href).toBe('/resources/123/landing-page/preview');
            });
            expect(mockOpen).toHaveBeenCalledTimes(1);

            vi.unstubAllGlobals();
        });

        it('shows a toast without generating a session preview when the placeholder tab is blocked', async () => {
            const draftConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft',
                downloads_unavailable: true,
                download_activation_required: true,
            };
            mockApi.get.mockResolvedValue({ landing_page: draftConfig });

            const mockOpen = vi.fn().mockReturnValue(null);
            vi.stubGlobal('open', mockOpen);

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await user.click(await screen.findByRole('button', { name: 'Activate downloads' }));
            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(mockOpen).toHaveBeenCalledWith('about:blank', '_blank');
            expect(mockApi.post).not.toHaveBeenCalled();
            expect(mockedToastError).toHaveBeenCalledWith('Your browser blocked the landing page tab. Please allow pop-ups for ERNIE and try again.');

            vi.unstubAllGlobals();
        });

        it('closes the preopened session preview tab when preview generation fails', async () => {
            const draftConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft',
                downloads_unavailable: true,
                download_activation_required: true,
            };
            mockApi.get.mockResolvedValue({ landing_page: draftConfig });
            mockApi.post.mockRejectedValue(new ApiError('Request failed', 500, { message: 'Preview generation failed.' }));
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

            const { close, previewWindow } = createPreopenedPreviewWindow();
            const mockOpen = vi.fn().mockReturnValue(previewWindow);
            vi.stubGlobal('open', mockOpen);

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await user.click(await screen.findByRole('button', { name: 'Activate downloads' }));
            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(mockOpen).toHaveBeenCalledWith('about:blank', '_blank');
            await waitFor(() => {
                expect(mockedToastError).toHaveBeenCalledWith('Preview generation failed.');
            });
            expect(close).toHaveBeenCalledTimes(1);
            expect(previewWindow.location.href).toBe('about:blank');
            expect(consoleSpy).toHaveBeenCalledWith('Failed to create preview:', expect.any(Object));

            consoleSpy.mockRestore();
            vi.unstubAllGlobals();
        });

        it('does not treat a normalized legacy Physical Object config as unsaved for preview generation', async () => {
            const legacyConfig: LandingPageConfig = {
                ...mockExistingConfig,
                template: 'default_gfz',
                status: 'draft',
                preview_url: 'http://localhost/legacy-preview',
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }

                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }

                return Promise.reject(new ApiError('Request failed', 404));
            });

            const mockWindowOpen = vi.fn();
            vi.stubGlobal('open', mockWindowOpen);

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={{ ...mockResource, resourcetypegeneral: 'Physical Object' }}
                    existingConfig={legacyConfig}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            await waitFor(() => {
                expect(screen.getByRole('combobox', { name: /landing page template/i })).toHaveTextContent('Templates IGSN');
            });

            expect(screen.queryByText(/You have unsaved changes/i)).not.toBeInTheDocument();

            const previewButtons = screen.getAllByRole('button', { name: /Preview/i });
            const previewButton = previewButtons.find((button) => button.className.includes('outline') || button.textContent?.trim() === 'Preview');

            expect(previewButton).toBeDefined();
            await user.click(previewButton!);

            expect(mockApi.post).not.toHaveBeenCalled();
            expect(mockedToastError).not.toHaveBeenCalled();

            vi.unstubAllGlobals();
        });

        it('shows the resulting external URL using the normalized previewable path', async () => {
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: mockDomains });
                }

                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }

                return Promise.reject(new ApiError('Request failed', 404));
            });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));
            await user.click(screen.getByText('External Landing Page'));
            await user.click(screen.getByLabelText(/Domain/i));
            await user.click(screen.getByText('https://example.org/'));
            await user.type(screen.getByLabelText(/Path/i), '  /dataset/preview  ');

            expect(screen.getByText('Resulting URL')).toBeInTheDocument();
            expect(screen.getByText('https://example.org/dataset/preview')).toBeInTheDocument();

            await user.clear(screen.getByLabelText(/Path/i));
            await user.type(screen.getByLabelText(/Path/i), '   ');

            expect(screen.queryByText('Resulting URL')).not.toBeInTheDocument();
            expect(screen.queryByText('https://example.org/dataset/preview')).not.toBeInTheDocument();
        });

        it('does not fall back to the saved external URL when unsaved edits clear the external path', async () => {
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: mockDomains });
                }

                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }

                return Promise.reject(new ApiError('Request failed', 404));
            });

            const mockWindowOpen = vi.fn();
            vi.stubGlobal('open', mockWindowOpen);

            const user = userEvent.setup();
            const existingExternalConfig: LandingPageConfig = {
                ...mockExistingConfig,
                template: 'external',
                ftp_url: null,
                external_domain_id: 1,
                external_path: '/saved-resource',
                external_url: 'https://example.org/saved-resource',
            };

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={mockResource}
                    existingConfig={existingExternalConfig}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            await waitFor(() => {
                expect(screen.getByLabelText(/Path/i)).toHaveValue('/saved-resource');
            });

            await user.clear(screen.getByLabelText(/Path/i));
            await user.click(screen.getByRole('button', { name: /^Preview$/i }));

            expect(mockWindowOpen).not.toHaveBeenCalled();
            expect(mockedToastError).toHaveBeenCalledWith('Please select a domain and enter a path to preview the external URL.');

            vi.unstubAllGlobals();
        });
    });

    describe('Error Handling', () => {
        it('shows error message when fetch fails', async () => {
            mockModalGetRequests({ domains: [] });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            // Should still render but in create mode
            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
                expect(screen.getByRole('button', { name: /Create Preview/i })).toBeInTheDocument();
            });
        });

        it('shows error message when save fails', async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
            // Mock 404 response (no landing page exists yet)
            mockModalGetRequests({ domains: [] });
            mockApi.post.mockRejectedValue(new ApiError('Request failed', 422, { message: 'Validation failed' }));

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            const saveButton = screen.getByRole('button', { name: /Create Preview/i });
            await user.click(saveButton);

            // Error should be handled (toast notification in actual app)
            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalled();
            });
            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to save landing page:', expect.any(ApiError));
        });

        describe('rejected URLs', () => {
            const ftpUrlMessage = 'The Download URL must use http or https protocol.';
            const rejection = (errors: Record<string, string[]>) =>
                new ApiError('Request failed', 422, { message: Object.values(errors)[0][0], errors });
            const linkUrlInputs = () => screen.getAllByPlaceholderText('https://...');

            beforeEach(() => {
                const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

                return () => consoleError.mockRestore();
            });

            it('keeps the message at the download URL field until the URL is corrected', async () => {
                const user = userEvent.setup();
                mockModalGetRequests();
                mockApi.post.mockRejectedValue(rejection({ ftp_url: [ftpUrlMessage] }));
                await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);

                const input = await openDownloadInput();
                expect(input).not.toHaveAttribute('aria-invalid');
                await user.type(input, 'ftp://example.org/data.zip');
                await user.click(screen.getByRole('button', { name: 'Create Preview' }));

                expect(await screen.findByText(ftpUrlMessage)).toBeInTheDocument();
                expect(input).toBeInvalid();
                expect(input).toHaveAccessibleDescription(ftpUrlMessage);

                await user.type(input, '.gz');
                expect(input).toHaveAccessibleDescription(ftpUrlMessage);

                await user.clear(input);
                await user.type(input, 'https://example.org/data.zip');
                expect(screen.queryByText(ftpUrlMessage)).not.toBeInTheDocument();
                expect(input).not.toHaveAttribute('aria-invalid');
            });

            it('keeps the message when a later save fails without a validation result', async () => {
                const user = userEvent.setup();
                mockModalGetRequests();
                mockApi.post.mockRejectedValueOnce(rejection({ ftp_url: [ftpUrlMessage] })).mockRejectedValueOnce(new Error('Network error'));
                await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);

                const input = await openDownloadInput();
                await user.type(input, 'ftp://example.org/data.zip');
                await user.click(screen.getByRole('button', { name: 'Create Preview' }));
                expect(await screen.findByText(ftpUrlMessage)).toBeInTheDocument();
                await user.click(screen.getByRole('button', { name: 'Create Preview' }));

                await waitFor(() => expect(mockedToastError).toHaveBeenLastCalledWith('Failed to save landing page configuration'));
                expect(input).toHaveAccessibleDescription(ftpUrlMessage);
            });

            it('removes the message when a suggested URL replaces the rejected one', async () => {
                const user = userEvent.setup();
                mockModalGetRequests();
                mockApi.post.mockRejectedValue(rejection({ ftp_url: [ftpUrlMessage] }));
                await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);

                const input = await openDownloadInput();
                await user.type(input, 'ftp://');
                await user.click(screen.getByRole('button', { name: 'Create Preview' }));
                expect(await screen.findByText(ftpUrlMessage)).toBeInTheDocument();

                // Reopening the field lists all suggestions, because leaving it reset the filter.
                await user.click(input);
                await user.click(await screen.findByRole('option', { name: /datapub\.gfz\.de\/download/ }));
                expect(screen.queryByText(ftpUrlMessage)).not.toBeInTheDocument();
                expect(input).not.toHaveAttribute('aria-invalid');
            });

            it('does not show the message again after the download URL is removed and added anew', async () => {
                const user = userEvent.setup();
                mockModalGetRequests();
                mockApi.post.mockRejectedValue(rejection({ ftp_url: [ftpUrlMessage] }));
                await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);

                await user.type(await openDownloadInput(), 'ftp://example.org/data.zip');
                await user.click(screen.getByRole('button', { name: 'Create Preview' }));
                expect(await screen.findByText(ftpUrlMessage)).toBeInTheDocument();

                await user.click(screen.getByRole('button', { name: 'Remove download URL' }));
                expect(await openDownloadInput()).not.toHaveAttribute('aria-invalid');
                expect(screen.queryByText(ftpUrlMessage)).not.toBeInTheDocument();
            });

            it('shows the message at the field when the preview is rejected', async () => {
                const user = userEvent.setup();
                const { close, previewWindow } = createPreopenedPreviewWindow();
                vi.stubGlobal('open', vi.fn().mockReturnValue(previewWindow));
                mockModalGetRequests();
                mockApi.post.mockRejectedValue(rejection({ ftp_url: [ftpUrlMessage] }));
                await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);

                const input = await openDownloadInput();
                await user.type(input, 'ftp://example.org/data.zip');
                await user.click(screen.getByRole('button', { name: /^Preview$/i }));

                expect(await screen.findByText(ftpUrlMessage)).toBeInTheDocument();
                expect(input).toHaveAccessibleDescription(ftpUrlMessage);
                expect(close).toHaveBeenCalledTimes(1);
                vi.unstubAllGlobals();
            });

            it('marks the additional link that the server rejected, although incomplete links are not sent', async () => {
                const linkMessage = 'The Additional Link URL must use http or https protocol.';
                const user = userEvent.setup();
                mockModalGetRequests({
                    landingPage: {
                        ...mockExistingConfig,
                        links: [
                            { id: 1, url: 'https://example.org/a', label: 'A', kind: 'download', position: 0 },
                            { id: 2, url: 'https://example.org/unnamed', label: '', kind: 'download', position: 1 },
                            { id: 3, url: 'ftp://example.org/b', label: 'B', kind: 'download', position: 2 },
                        ],
                    },
                });
                mockApi.put.mockRejectedValue(rejection({ 'links.1.url': [linkMessage] }));
                await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);

                await user.click(await screen.findByRole('button', { name: 'Update' }));
                expect(await screen.findByText(linkMessage)).toBeInTheDocument();
                const [first, unnamed, rejected] = linkUrlInputs();
                expect(first).not.toHaveAttribute('aria-invalid');
                expect(unnamed).not.toHaveAttribute('aria-invalid');
                expect(rejected).toBeInvalid();
                expect(rejected).toHaveAccessibleDescription(linkMessage);

                // The message belongs to the link, not to its place in the list.
                await user.click(screen.getAllByRole('button', { name: 'Remove link' })[0]);
                expect(linkUrlInputs()[1]).toHaveAccessibleDescription(linkMessage);
                expect(linkUrlInputs()[0]).not.toHaveAttribute('aria-invalid');

                await user.type(linkUrlInputs()[1], '/c');
                expect(linkUrlInputs()[1]).toHaveAccessibleDescription(linkMessage);
                await user.clear(linkUrlInputs()[1]);
                await user.type(linkUrlInputs()[1], 'https://example.org/b');
                expect(screen.queryByText(linkMessage)).not.toBeInTheDocument();
                expect(linkUrlInputs()[1]).not.toHaveAttribute('aria-invalid');
            });
        });
    });

    describe('Close Behavior', () => {
        it('calls onClose when close button clicked', async () => {
            // Mock 404 response (no landing page exists yet)
            mockModalGetRequests({ domains: [] });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            const closeButton = screen.getByRole('button', { name: /close/i });
            await user.click(closeButton);

            expect(mockOnClose).toHaveBeenCalled();
        });

        it('calls onClose when cancel button clicked', async () => {
            // Mock 404 response (no landing page exists yet)
            mockModalGetRequests({ domains: [] });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            const cancelButton = screen.getByRole('button', { name: /Cancel/i });
            await user.click(cancelButton);

            expect(mockOnClose).toHaveBeenCalled();
        });

        it('retains unsaved download url and additional links after closing and reopening', async () => {
            mockModalGetRequests({ landingPage: null });

            const user = userEvent.setup();
            const { rerender } = await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />,
            );

            const ftpInput = await openDownloadInput();
            await user.clear(ftpInput);
            await user.type(ftpInput, 'https://downloads.example.org/draft-file.zip');

            await user.click(screen.getByRole('button', { name: /add link/i }));
            await user.type(screen.getByPlaceholderText(/display text/i), 'Project Website');
            await user.type(screen.getByPlaceholderText('https://...'), 'https://example.org/project');
            await user.click(screen.getByRole('combobox', { name: 'Link role' }));
            await user.click(await screen.findByRole('option', { name: 'Source repository' }));

            await waitFor(() => {
                const persistedDraft = JSON.parse(window.sessionStorage.getItem('setup-landing-page-modal:draft:123') ?? '{}');

                expect(persistedDraft.activateDownloads).toBe(false);
                expect(persistedDraft.links).toEqual([expect.objectContaining({ kind: 'repository' })]);
            });

            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={false} onClose={mockOnClose} />);

            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const reopenedFtpInput = (await openDownloadInput()) as HTMLInputElement;

            expect(reopenedFtpInput.value).toBe('https://downloads.example.org/draft-file.zip');
            expect(screen.queryByRole('button', { name: 'Activate downloads' })).not.toBeInTheDocument();
            expect(screen.getByDisplayValue('Project Website')).toBeInTheDocument();
            expect(screen.getByDisplayValue('https://example.org/project')).toBeInTheDocument();
            expect(screen.getByRole('combobox', { name: 'Link role' })).toHaveTextContent('Source repository');
        });

        it('does not restore imported-file descriptor controls after reopening', async () => {
            const descriptorConfig: LandingPageConfig = {
                ...mockExistingConfig,
                files: [
                    {
                        id: 17,
                        url: 'https://downloads.example.org/imported-file.zip',
                        position: 0,
                    },
                ],
                available_formats: [{ id: 7, value: 'application/zip' }],
                available_sizes: [{ id: 8, label: '2 MiB', content_size: '2097152' }],
            };
            mockModalGetRequests({ landingPage: descriptorConfig });

            const { rerender } = await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />,
            );

            expect(await screen.findByText('Imported Download Files')).toBeInTheDocument();
            expect(screen.queryByTestId('imported-file-17-format')).not.toBeInTheDocument();
            expect(screen.queryByTestId('imported-file-17-size')).not.toBeInTheDocument();
            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={false} onClose={mockOnClose} />);
            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);
            expect(await screen.findByText('Imported Download Files')).toBeInTheDocument();
            expect(screen.queryByTestId('imported-file-17-format')).not.toBeInTheDocument();
        });

        it('keeps server imported files when restoring a legacy persisted draft without files', async () => {
            const descriptorConfig: LandingPageConfig = {
                ...mockExistingConfig,
                files: [
                    {
                        id: 17,
                        url: 'https://downloads.example.org/imported-file.zip',
                        format_id: 7,
                        size_id: 8,
                        position: 0,
                    },
                ],
                available_formats: [{ id: 7, value: 'application/zip' }],
                available_sizes: [{ id: 8, label: '2 MiB', content_size: '2097152' }],
            };
            window.sessionStorage.setItem(
                'setup-landing-page-modal:draft:123',
                JSON.stringify({
                    template: descriptorConfig.template,
                    ftpUrl: descriptorConfig.ftp_url,
                    ftpFormatId: null,
                    ftpSizeId: null,
                    downloadsUnavailable: false,
                    isPublished: true,
                    externalDomainId: '',
                    externalPath: '',
                    landingPageTemplateId: null,
                    links: [],
                }),
            );
            mockModalGetRequests({ landingPage: descriptorConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            expect(await screen.findByText('Imported Download Files')).toBeInTheDocument();
            expect(screen.queryByTestId('imported-file-17-format')).not.toBeInTheDocument();
            expect(screen.queryByTestId('imported-file-17-size')).not.toBeInTheDocument();
        });

        it('clears persisted unsaved values after a successful save', async () => {
            const draftStorageKey = 'setup-landing-page-modal:draft:123';
            mockModalGetRequests({ landingPage: null });

            const savedConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft',
                ftp_url: 'https://saved.example.org/final-file.zip',
                links: [],
            };

            mockApi.post.mockResolvedValue({
                message: 'Landing page saved',
                landing_page: savedConfig,
                preview_url: savedConfig.preview_url,
            });
            mockApi.delete.mockResolvedValue({});

            const user = userEvent.setup();
            const { rerender } = await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />,
            );

            const ftpInput = await openDownloadInput();
            await user.clear(ftpInput);
            await user.type(ftpInput, 'https://downloads.example.org/unsaved-file.zip');

            await user.click(screen.getByRole('button', { name: /add link/i }));
            await user.type(screen.getByPlaceholderText(/display text/i), 'Temporary Link');
            await user.type(screen.getByPlaceholderText('https://...'), 'https://example.org/temp');

            await user.click(screen.getByRole('button', { name: /create preview/i }));

            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalled();
            });

            await waitFor(() => {
                expect(window.sessionStorage.getItem(draftStorageKey)).toBeNull();
            });

            mockModalGetRequests({ landingPage: savedConfig });

            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={false} onClose={mockOnClose} />);

            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const reopenedFtpInput = (await openDownloadInput()) as HTMLInputElement;

            expect(reopenedFtpInput.value).toBe('https://saved.example.org/final-file.zip');
            expect(screen.queryByDisplayValue('Temporary Link')).not.toBeInTheDocument();
            expect(screen.queryByDisplayValue('https://example.org/temp')).not.toBeInTheDocument();
        });

        it('does not persist a draft when the hydrated state matches the server config', async () => {
            mockModalGetRequests({ landingPage: mockExistingConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = (await openDownloadInput()) as HTMLInputElement;

            expect(ftpInput.value).toBe(mockExistingConfig.ftp_url);

            await waitFor(() => {
                expect(window.sessionStorage.getItem('setup-landing-page-modal:draft:123')).toBeNull();
            });
        });

        it('ignores sessionStorage read errors and falls back to the server state', async () => {
            const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
                throw new DOMException('sessionStorage is unavailable', 'QuotaExceededError');
            });

            try {
                mockModalGetRequests({ landingPage: mockExistingConfig });

                await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

                const ftpInput = (await openDownloadInput()) as HTMLInputElement;

                expect(ftpInput.value).toBe(mockExistingConfig.ftp_url);
            } finally {
                getItemSpy.mockRestore();
            }
        });

        it('ignores sessionStorage write errors while the user edits the modal', async () => {
            const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
                throw new DOMException('sessionStorage is unavailable', 'QuotaExceededError');
            });

            try {
                mockModalGetRequests({ landingPage: null });

                const user = userEvent.setup();
                await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

                const ftpInput = await openDownloadInput();
                await user.clear(ftpInput);
                await user.type(ftpInput, 'https://downloads.example.org/storage-safe.zip');

                expect((ftpInput as HTMLInputElement).value).toBe('https://downloads.example.org/storage-safe.zip');
            } finally {
                setItemSpy.mockRestore();
            }
        });

        it('ignores sessionStorage removal errors after a successful save', async () => {
            const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
                throw new DOMException('sessionStorage is unavailable', 'QuotaExceededError');
            });

            try {
                mockModalGetRequests({ landingPage: null });

                const savedConfig: LandingPageConfig = {
                    ...mockExistingConfig,
                    status: 'draft',
                    ftp_url: 'https://saved.example.org/final-file.zip',
                    links: [],
                };

                mockApi.post.mockResolvedValue({
                    message: 'Landing page saved',
                    landing_page: savedConfig,
                    preview_url: savedConfig.preview_url,
                });

                const user = userEvent.setup();
                await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

                const ftpInput = await openDownloadInput();
                await user.clear(ftpInput);
                await user.type(ftpInput, savedConfig.ftp_url ?? '');
                await user.click(screen.getByRole('button', { name: /create preview/i }));

                await waitFor(() => {
                    expect(mockApi.post).toHaveBeenCalled();
                });

                expect(screen.getByRole('dialog')).toBeInTheDocument();
            } finally {
                removeItemSpy.mockRestore();
            }
        });

        it('ignores malformed persisted draft data and falls back to the server state', async () => {
            window.sessionStorage.setItem('setup-landing-page-modal:draft:123', '{not-valid-json');
            mockModalGetRequests({ landingPage: mockExistingConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = (await openDownloadInput()) as HTMLInputElement;

            expect(ftpInput.value).toBe(mockExistingConfig.ftp_url);
        });

        it('ignores persisted draft entries without a template and falls back to the server state', async () => {
            window.sessionStorage.setItem(
                'setup-landing-page-modal:draft:123',
                JSON.stringify({
                    ftpUrl: 'https://downloads.example.org/invalid.zip',
                    links: [{ label: 'Invalid persisted link', url: 'https://example.org/invalid', position: 0 }],
                }),
            );
            mockModalGetRequests({ landingPage: mockExistingConfig });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = (await openDownloadInput()) as HTMLInputElement;

            expect(ftpInput.value).toBe(mockExistingConfig.ftp_url);
            expect(screen.queryByDisplayValue('Invalid persisted link')).not.toBeInTheDocument();
        });

        it('defaults invalid persisted link roles to related', async () => {
            window.sessionStorage.setItem(
                'setup-landing-page-modal:draft:123',
                JSON.stringify({
                    template: 'default_gfz',
                    ftpUrl: '',
                    downloadsUnavailable: false,
                    isPublished: false,
                    externalDomainId: '',
                    externalPath: '',
                    landingPageTemplateId: null,
                    links: [
                        {
                            label: 'Manipulated role',
                            url: 'https://example.org/manipulated',
                            kind: 'unsupported',
                            position: 0,
                        },
                    ],
                }),
            );
            mockModalGetRequests({ landingPage: null });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            expect(await screen.findByDisplayValue('Manipulated role')).toBeInTheDocument();
            expect(screen.getByRole('combobox', { name: 'Link role' })).toHaveTextContent('Related page');
        });

        it('clears a persisted draft after removing a preview and reopens with empty defaults', async () => {
            const draftStorageKey = 'setup-landing-page-modal:draft:123';
            const draftConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft',
                ftp_url: 'https://saved.example.org/current.zip',
            };

            window.sessionStorage.setItem(
                'setup-landing-page-modal:draft:123',
                JSON.stringify({
                    template: 'default_gfz',
                    ftpUrl: 'https://downloads.example.org/stale.zip',
                    isPublished: false,
                    externalDomainId: '',
                    externalPath: '',
                    landingPageTemplateId: null,
                    links: [
                        {
                            label: 'Stale link',
                            url: 'https://example.org/stale',
                            position: 0,
                        },
                    ],
                }),
            );

            mockModalGetRequests({ landingPage: draftConfig });
            mockApi.delete.mockResolvedValue({ message: 'Landing page deleted successfully' });
            vi.stubGlobal(
                'confirm',
                vi.fn(() => true),
            );

            const user = userEvent.setup();
            const { rerender } = await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />,
            );

            await screen.findByRole('dialog');
            await user.click(screen.getByRole('button', { name: /remove preview/i }));

            await waitFor(() => {
                expect(mockApi.delete).toHaveBeenCalledWith(`/resources/${mockResource.id}/landing-page`);
            });

            await waitFor(() => {
                expect(window.sessionStorage.getItem(draftStorageKey)).toBeNull();
            });

            mockModalGetRequests({ landingPage: null });

            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={false} onClose={mockOnClose} />);

            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const reopenedFtpInput = (await openDownloadInput()) as HTMLInputElement;

            expect(reopenedFtpInput.value).toBe('');
            expect(screen.queryByDisplayValue('Stale link')).not.toBeInTheDocument();
            expect(screen.queryByDisplayValue('https://example.org/stale')).not.toBeInTheDocument();

            vi.unstubAllGlobals();
        });
    });

    describe('Custom Templates', () => {
        it('loads custom templates from API on open', async () => {
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({
                        templates: [
                            {
                                id: 1,
                                name: 'Templates Resources',
                                slug: 'default_gfz',
                                is_default: true,
                                logo_url: null,
                                right_column_order: [],
                                left_column_order: [],
                            },
                            {
                                id: 2,
                                name: 'Custom Geophysics',
                                slug: 'custom-geophysics',
                                is_default: false,
                                logo_url: 'http://localhost/storage/logos/geo.png',
                                right_column_order: [],
                                left_column_order: [],
                            },
                        ],
                    });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(mockApi.get).toHaveBeenCalledWith(expect.stringContaining('/landing-page/template-options'));
            });
        });

        it('keeps the setup dialog open if custom templates cannot be loaded', async () => {
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.reject(new Error('API error'));
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            // Should still render without crashing
            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            consoleSpy.mockRestore();
        });

        it('passes landing_page_template_id when saving with existing config prop', async () => {
            const configWithTemplate: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft' as const,
                landing_page_template_id: 5,
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.resolve({ landing_page: configWithTemplate });
            });
            mockApi.put.mockResolvedValue({ landing_page: configWithTemplate });

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={mockResource}
                    isOpen={true}
                    onClose={mockOnClose}
                    existingConfig={configWithTemplate}
                />,
            );

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            const updateButton = screen.getByRole('button', { name: /Update/i });
            await user.click(updateButton);

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        landing_page_template_id: 5,
                    }),
                );
            });
        });

        it('renders custom templates in dropdown when loaded', async () => {
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({
                        templates: [
                            {
                                id: 1,
                                name: 'Templates Resources',
                                slug: 'default_gfz',
                                is_default: true,
                                logo_url: null,
                                right_column_order: [],
                                left_column_order: [],
                            },
                            {
                                id: 2,
                                name: 'Custom Geophysics',
                                slug: 'custom-geophysics',
                                is_default: false,
                                logo_url: 'http://localhost/storage/logos/geo.png',
                                right_column_order: [],
                                left_column_order: [],
                            },
                        ],
                    });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Open the template select dropdown
            const templateSelect = screen.getByLabelText(/Landing Page Template/i);
            await user.click(templateSelect);

            // Custom templates section should be visible
            await waitFor(() => {
                expect(screen.getByText('Explicit Templates')).toBeInTheDocument();
                expect(screen.getByText('Custom Geophysics')).toBeInTheDocument();
            });
        });

        it('selects a custom template and sets landing_page_template_id', async () => {
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({
                        templates: [
                            {
                                id: 1,
                                name: 'Templates Resources',
                                slug: 'default_gfz',
                                is_default: true,
                                logo_url: null,
                                right_column_order: [],
                                left_column_order: [],
                            },
                            {
                                id: 3,
                                name: 'Custom Hydrology',
                                slug: 'custom-hydrology',
                                is_default: false,
                                logo_url: null,
                                right_column_order: [],
                                left_column_order: [],
                            },
                        ],
                    });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });
            mockApi.post.mockResolvedValue({
                message: 'Landing page created',
                landing_page: { ...mockExistingConfig, status: 'draft', landing_page_template_id: 3 },
                preview_url: '/preview',
            });
            mockApi.delete.mockResolvedValue({});

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Open dropdown and select a custom template
            const templateSelect = screen.getByLabelText(/Landing Page Template/i);
            await user.click(templateSelect);

            await waitFor(() => {
                expect(screen.getByText('Custom Hydrology')).toBeInTheDocument();
            });

            await user.click(screen.getByText('Custom Hydrology'));

            // Save - should include the custom template ID
            const saveButton = screen.getByRole('button', { name: /Create Preview/i });
            await user.click(saveButton);

            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        landing_page_template_id: 3,
                    }),
                );
            });
        });

        it('keeps an igsn custom template id in the save payload for Physical Object resources', async () => {
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({
                        templates: [
                            {
                                id: 7,
                                name: 'Custom Sample Layout',
                                slug: 'custom-sample-layout',
                                is_default: false,
                                template_type: 'igsn',
                                logo_url: null,
                                right_column_order: [],
                                left_column_order: [],
                            },
                        ],
                    });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });
            mockApi.post.mockResolvedValue({
                message: 'Landing page created',
                landing_page: {
                    ...mockExistingConfig,
                    template: 'default_gfz_igsn',
                    landing_page_template_id: 7,
                    landing_page_template: {
                        id: 7,
                        name: 'Custom Sample Layout',
                        slug: 'custom-sample-layout',
                        is_default: false,
                        template_type: 'igsn',
                        logo_path: null,
                        logo_url: null,
                        right_column_order: [],
                        left_column_order: [],
                    },
                    ftp_url: null,
                    status: 'draft',
                },
                preview_url: '/preview',
            });
            mockApi.delete.mockResolvedValue({});

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={{ ...mockResource, resourcetypegeneral: 'Physical Object' }}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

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
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        landing_page_template_id: 7,
                    }),
                );
            });

            expect(mockApi.post.mock.calls.at(-1)?.[1]).not.toHaveProperty('ftp_url');
        });

        it('keeps an igsn custom template id in the preview payload for Physical Object resources', async () => {
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({
                        templates: [
                            {
                                id: 8,
                                name: 'Preview Sample Layout',
                                slug: 'preview-sample-layout',
                                is_default: false,
                                template_type: 'igsn',
                                logo_url: null,
                                right_column_order: [],
                                left_column_order: [],
                            },
                        ],
                    });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });
            mockApi.post.mockImplementation((url: string) => {
                if (url.includes('/landing-page/preview')) {
                    return Promise.resolve({ preview_url: '/resources/123/landing-page/preview' });
                }

                return Promise.resolve({
                    message: 'Landing page created',
                    landing_page: { ...mockExistingConfig, status: 'draft' },
                    preview_url: '/preview',
                });
            });

            const { previewWindow } = createPreopenedPreviewWindow();
            const mockOpen = vi.fn().mockReturnValue(previewWindow);
            vi.stubGlobal('open', mockOpen);

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={{ ...mockResource, resourcetypegeneral: 'Physical Object' }}
                    isOpen={true}
                    onClose={mockOnClose}
                />,
            );

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByLabelText(/Landing Page Template/i));

            await waitFor(() => {
                expect(screen.getByText('Preview Sample Layout')).toBeInTheDocument();
            });

            await user.click(screen.getByText('Preview Sample Layout'));

            const previewButtons = screen.getAllByRole('button', { name: /Preview/i });
            const previewButton = previewButtons.find((btn) => btn.className.includes('outline') || btn.textContent?.trim() === 'Preview');

            expect(previewButton).toBeDefined();
            await user.click(previewButton!);

            expect(mockOpen).toHaveBeenCalledWith('about:blank', '_blank');
            expect(previewWindow.opener).toBeNull();
            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page/preview`),
                    expect.objectContaining({
                        template: 'default_gfz_igsn',
                        landing_page_template_id: 8,
                    }),
                );
            });
            await waitFor(() => {
                expect(previewWindow.location.href).toBe('/resources/123/landing-page/preview');
            });

            vi.unstubAllGlobals();
        });

        it('resets landing_page_template_id when switching to built-in template', async () => {
            const configWithCustomTemplate: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft' as const,
                landing_page_template_id: 2,
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({
                        templates: [
                            {
                                id: 1,
                                name: 'Templates Resources',
                                slug: 'default_gfz',
                                is_default: true,
                                logo_url: null,
                                right_column_order: [],
                                left_column_order: [],
                            },
                            {
                                id: 2,
                                name: 'Custom Geophysics',
                                slug: 'custom-geophysics',
                                is_default: false,
                                logo_url: null,
                                right_column_order: [],
                                left_column_order: [],
                            },
                        ],
                    });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.resolve({ landing_page: configWithCustomTemplate });
            });
            mockApi.put.mockResolvedValue({ landing_page: configWithCustomTemplate });

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal
                    context="resource-list"
                    resource={mockResource}
                    isOpen={true}
                    onClose={mockOnClose}
                    existingConfig={configWithCustomTemplate}
                />,
            );

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Open the template select and choose "External Landing Page" (a built-in template)
            const templateSelect = screen.getByLabelText(/Landing Page Template/i);
            await user.click(templateSelect);

            await waitFor(() => {
                const externalOption = screen.getByText('External Landing Page');
                expect(externalOption).toBeInTheDocument();
                return externalOption;
            });

            await user.click(screen.getByText('External Landing Page'));

            // Save and verify landing_page_template_id is null (not custom)
            const updateButton = screen.getByRole('button', { name: /Update/i });
            await user.click(updateButton);

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        landing_page_template_id: null,
                    }),
                );
            });
        });

        it('calls onSuccess callback after successful save', async () => {
            const onSuccess = vi.fn();

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });
            mockApi.post.mockResolvedValue({
                message: 'Landing page created',
                landing_page: { ...mockExistingConfig, status: 'draft' },
                preview_url: '/preview',
            });
            mockApi.delete.mockResolvedValue({});

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} onSuccess={onSuccess} />,
            );

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            const saveButton = screen.getByRole('button', { name: /Create Preview/i });
            await user.click(saveButton);

            await waitFor(() => {
                expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: mockExistingConfig.id, status: 'draft' }));
            });
        });

        it('calls onSuccess with null when the save response contains no landing page', async () => {
            const onSuccess = vi.fn();

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });
            mockApi.post.mockResolvedValue({
                message: 'Landing page request accepted',
                preview_url: '/preview',
            });
            mockApi.delete.mockResolvedValue({});

            const user = userEvent.setup();

            await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} onSuccess={onSuccess} />,
            );

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            await user.click(screen.getByRole('button', { name: /Create Preview/i }));

            await waitFor(() => {
                expect(onSuccess).toHaveBeenCalledWith(null);
            });
        });

        it('shows validation errors from server on save failure', async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
            const { toast } = await import('sonner');

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });
            mockApi.post.mockRejectedValue(
                new ApiError('Request failed', 422, {
                    errors: {
                        template: ['Invalid template'],
                        ftp_url: ['Invalid URL format'],
                    },
                }),
            );

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            const saveButton = screen.getByRole('button', { name: /Create Preview/i });
            await user.click(saveButton);

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Invalid template, Invalid URL format');
            });
            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to save landing page:', expect.any(ApiError));
        });

        it('handles non-404 fetch error with toast', async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
            const { toast } = await import('sonner');

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                // Non-404 error - should show toast
                return Promise.reject(new ApiError('Request failed', 500, { message: 'Server error' }));
            });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Failed to load landing page configuration');
            });

            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to load landing page config:', expect.anything());
        });

        it('restores a persisted draft when loading the server config fails with a non-404 error', async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
            const { toast } = await import('sonner');

            window.sessionStorage.setItem(
                'setup-landing-page-modal:draft:123',
                JSON.stringify({
                    template: 'default_gfz',
                    ftpUrl: 'https://downloads.example.org/persisted.zip',
                    downloadsUnavailable: true,
                    isPublished: false,
                    externalDomainId: '',
                    externalPath: '',
                    landingPageTemplateId: null,
                    links: [
                        {
                            label: 'Persisted link',
                            url: 'https://example.org/persisted',
                            position: 0,
                        },
                    ],
                }),
            );

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }

                return Promise.reject(new ApiError('Request failed', 500, { message: 'Server error' }));
            });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            const ftpInput = (await openDownloadInput()) as HTMLInputElement;

            expect(ftpInput.value).toBe('https://downloads.example.org/persisted.zip');
            expect(screen.queryByRole('button', { name: 'Activate downloads' })).not.toBeInTheDocument();
            expect(screen.getByDisplayValue('Persisted link')).toBeInTheDocument();
            expect(screen.getByDisplayValue('https://example.org/persisted')).toBeInTheDocument();
            expect(toast.error).toHaveBeenCalledWith('Failed to load landing page configuration');

            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to load landing page config:', expect.anything());
        });

        it('resets to clean defaults when a new resource fails to load and no persisted draft exists', async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
            const firstResource = mockResource;
            const secondResource = {
                ...mockResource,
                id: 456,
                doi: '10.5880/GFZ.TEST.2025.002',
                title: 'Second Resource Title',
            };
            const firstConfig: LandingPageConfig = {
                ...mockExistingConfig,
                ftp_url: 'https://downloads.example.org/first-resource.zip',
                links: [
                    {
                        label: 'First resource link',
                        url: 'https://example.org/first-resource',
                        position: 0,
                    },
                ],
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                if (url.includes(`/resources/${firstResource.id}/landing-page`)) {
                    return Promise.resolve({ landing_page: firstConfig });
                }

                return Promise.reject(new ApiError('Request failed', 500, { message: 'Server error' }));
            });

            const { rerender } = await render(
                <SetupLandingPageModal context="resource-list" resource={firstResource} isOpen={true} onClose={mockOnClose} />,
            );

            await waitFor(() => {
                expect(screen.getByLabelText(/^Download URL$/i)).toHaveValue('https://downloads.example.org/first-resource.zip');
            });
            expect(screen.getByDisplayValue('First resource link')).toBeInTheDocument();

            rerender(<SetupLandingPageModal context="resource-list" resource={secondResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('button', { name: 'Add Download URL' })).toBeInTheDocument();
            });
            expect(screen.queryByDisplayValue('First resource link')).not.toBeInTheDocument();
            expect(mockedToastError).toHaveBeenCalledWith('Failed to load landing page configuration');

            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to load landing page config:', expect.anything());
        });

        it('prevents removal of published landing page with error toast', async () => {
            // Published config cannot be removed
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.resolve({ landing_page: mockExistingConfig });
            });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Published landing pages should not have a Remove Preview button
            expect(screen.queryByRole('button', { name: /Remove Preview/i })).not.toBeInTheDocument();
        });
    });

    describe('Template Selection Persistence', () => {
        // Regression tests for the bug where a custom landing page template was
        // not retained when the Setup Landing Page dialog was reopened: the
        // loadLandingPageConfig() path did not hydrate landing_page_template_id
        // into state, so the dropdown fell back to "default_gfz" and a subsequent
        // save overwrote the DB field with null.

        const customTemplatesResponse = {
            templates: [
                {
                    id: 1,
                    name: 'Templates Resources',
                    slug: 'default_gfz',
                    is_default: true,
                    logo_url: null,
                    right_column_order: [],
                    left_column_order: [],
                },
                {
                    id: 42,
                    name: 'My Custom Template',
                    slug: 'my-custom-template',
                    is_default: false,
                    logo_url: null,
                    right_column_order: [],
                    left_column_order: [],
                },
            ],
        };

        it('restores custom template selection when loading config from server (no existingConfig prop)', async () => {
            const serverConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft' as const,
                template: 'default_gfz',
                landing_page_template_id: 42,
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve(customTemplatesResponse);
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.resolve({ landing_page: serverConfig });
            });

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            // The select trigger should display the custom template name, not
            // the fallback "Templates Resources".
            await waitFor(() => {
                const trigger = screen.getByLabelText(/Landing Page Template/i);
                expect(trigger).toHaveTextContent('My Custom Template');
            });
        });

        it('retains custom template selection after closing and reopening the dialog', async () => {
            // Reproduces the exact user-reported scenario: open dialog, close
            // it, reopen it — the saved custom template must still be shown
            // in the dropdown (not "Templates Resources"). Before the
            // fix, reopening hydrated all fields except landing_page_template_id,
            // so the select fell back to the built-in default value.
            const serverConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft' as const,
                template: 'default_gfz',
                landing_page_template_id: 42,
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve(customTemplatesResponse);
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.resolve({ landing_page: serverConfig });
            });

            const { rerender } = await render(
                <SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />,
            );

            // First open: custom template is shown.
            await waitFor(() => {
                expect(screen.getByLabelText(/Landing Page Template/i)).toHaveTextContent('My Custom Template');
            });

            // Close the dialog (state is reset in the component's useEffect
            // cleanup branch when isOpen transitions to false).
            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={false} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            });

            // Reopen the dialog — this re-triggers loadLandingPageConfig().
            rerender(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            // After reopen, the custom template must still be selected.
            await waitFor(() => {
                expect(screen.getByLabelText(/Landing Page Template/i)).toHaveTextContent('My Custom Template');
            });
        });

        it('sends the previously saved landing_page_template_id when saving without re-selection', async () => {
            // This asserts the cascading symptom: if the custom template is NOT
            // hydrated into state, a plain Save (no re-selection) sends null
            // and silently resets the DB field. With the fix in place, the
            // original template id must round-trip back on save.
            const serverConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft' as const,
                template: 'default_gfz',
                landing_page_template_id: 42,
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve(customTemplatesResponse);
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.resolve({ landing_page: serverConfig });
            });
            mockApi.put.mockResolvedValue({ landing_page: serverConfig });
            mockApi.delete.mockResolvedValue({});

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            // Wait for the custom template to be reflected in the trigger.
            await waitFor(() => {
                const trigger = screen.getByLabelText(/Landing Page Template/i);
                expect(trigger).toHaveTextContent('My Custom Template');
            });

            const updateButton = screen.getByRole('button', { name: /Update/i });
            await user.click(updateButton);

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz',
                        landing_page_template_id: 42,
                    }),
                );
            });
        });

        it('resets landing_page_template_id to null when server returns null (default template)', async () => {
            // Regression guard: the defensive null-reset in the 404 branch and
            // the successful-load branch must keep the null path stable.
            const serverConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft' as const,
                template: 'default_gfz',
                landing_page_template_id: null,
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve(customTemplatesResponse);
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.resolve({ landing_page: serverConfig });
            });
            mockApi.put.mockResolvedValue({ landing_page: serverConfig });
            mockApi.delete.mockResolvedValue({});

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                const trigger = screen.getByLabelText(/Landing Page Template/i);
                expect(trigger).toHaveTextContent('Templates Resources');
            });

            const updateButton = screen.getByRole('button', { name: /Update/i });
            await user.click(updateButton);

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz',
                        landing_page_template_id: null,
                    }),
                );
            });
        });

        it('drops a persisted built-in default template id when the loaded relation is the default template', async () => {
            const serverConfig: LandingPageConfig = {
                ...mockExistingConfig,
                status: 'draft' as const,
                template: 'default_gfz',
                landing_page_template_id: 1,
                landing_page_template: {
                    id: 1,
                    name: 'Templates Resources',
                    slug: 'default_gfz',
                    is_default: true,
                    template_type: 'resource',
                    logo_path: null,
                    logo_url: null,
                    right_column_order: [],
                    left_column_order: [],
                },
            };

            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve(customTemplatesResponse);
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.resolve({ landing_page: serverConfig });
            });
            mockApi.put.mockResolvedValue({
                landing_page: {
                    ...serverConfig,
                    landing_page_template_id: null,
                },
            });
            mockApi.delete.mockResolvedValue({});

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByLabelText(/Landing Page Template/i)).toHaveTextContent('Templates Resources');
            });

            await user.click(screen.getByRole('button', { name: /Update/i }));

            await waitFor(() => {
                expect(mockApi.put).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        template: 'default_gfz',
                        landing_page_template_id: null,
                    }),
                );
            });
        });

        it('resets landing_page_template_id to null on 404 (no landing page exists)', async () => {
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve(customTemplatesResponse);
                }
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });
            mockApi.post.mockResolvedValue({
                message: 'Landing page created',
                landing_page: {
                    ...mockExistingConfig,
                    status: 'draft',
                    landing_page_template_id: null,
                },
                preview_url: '/preview',
            });
            mockApi.delete.mockResolvedValue({});

            const user = userEvent.setup();

            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            const saveButton = screen.getByRole('button', { name: /Create Preview/i });
            await user.click(saveButton);

            await waitFor(() => {
                expect(mockApi.post).toHaveBeenCalledWith(
                    expect.stringContaining(`/resources/${mockResource.id}/landing-page`),
                    expect.objectContaining({
                        landing_page_template_id: null,
                    }),
                );
            });
        });
    });

    describe('Long Title Layout', () => {
        // Regression tests for issue #670: a very long resource title used to
        // break the modal layout (horizontal overflow, footer buttons cut off).
        // The fix introduces a three-zone flex layout (sticky header/footer,
        // scrollable body) and truncates the title to two lines. An accessible
        // shadcn Tooltip (keyboard-focusable, visible on hover/focus) exposes
        // the full string to sighted users; the full text is also present in
        // the element's text content for screen readers.

        const longTitle = 'A'.repeat(500);
        const longTitleResource = { id: 999, doi: '10.5880/GFZ.TEST.LONG', title: longTitle };

        beforeEach(() => {
            // URL-based mock so only the primary landing-page GET returns 404.
            // Returning empty lists for domain / template endpoints prevents
            // noisy console.error output and mirrors real production behavior
            // when a resource has no landing page yet.
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                return Promise.reject(new ApiError('Request failed', 404));
            });
        });

        it('renders the full long title inside the element text content (accessible to screen readers)', async () => {
            await render(<SetupLandingPageModal context="resource-list" resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-lp-modal-resource-title');
            expect(titleEl).toHaveTextContent(longTitle);
        });

        it('exposes the title via an accessible, focusable shadcn Tooltip trigger (not the native title attribute)', async () => {
            await render(<SetupLandingPageModal context="resource-list" resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-lp-modal-resource-title');

            // Keyboard accessibility: the element must be focusable so keyboard
            // users can trigger the tooltip (the native `title` attribute is
            // not keyboard-accessible — that is the whole point of this fix).
            expect(titleEl).toHaveAttribute('tabindex', '0');

            // It must be wired up as a Radix/shadcn tooltip trigger …
            expect(titleEl).toHaveAttribute('data-slot', 'tooltip-trigger');

            // … and must NOT fall back to the inaccessible native tooltip.
            expect(titleEl).not.toHaveAttribute('title');
        });

        it('shows the full long title in the shadcn tooltip content on hover', async () => {
            const user = userEvent.setup();
            await render(<SetupLandingPageModal context="resource-list" resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-lp-modal-resource-title');
            await user.hover(titleEl);

            // Tooltip content is rendered in a portal. Wait for the tooltip
            // element to appear and verify it contains the full title.
            const tooltip = await screen.findByTestId('setup-lp-modal-resource-title-tooltip');
            expect(tooltip).toHaveTextContent(longTitle);
        });

        it('applies line-clamp and word-wrap classes to the long title', async () => {
            await render(<SetupLandingPageModal context="resource-list" resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-lp-modal-resource-title');
            // Tailwind v4 emits `.wrap-break-word { overflow-wrap: break-word }`
            // (the v4 replacement for v3's `break-words`). Assert the exact
            // utility so a broken/missing class cannot hide an overflow regression.
            expect(titleEl.className).toContain('line-clamp-2');
            expect(titleEl.className).toContain('wrap-break-word');
        });

        it('falls back to "Resource #<id>" when title is missing and still exposes it via the accessible tooltip', async () => {
            await render(<SetupLandingPageModal context="resource-list" resource={{ id: 777 }} isOpen={true} onClose={mockOnClose} />);

            const titleEl = await screen.findByTestId('setup-lp-modal-resource-title');
            expect(titleEl).toHaveTextContent('Resource #777');
            expect(titleEl).toHaveAttribute('data-slot', 'tooltip-trigger');
            expect(titleEl).toHaveAttribute('tabindex', '0');
        });

        it('moves overflow-y-auto from the dialog content onto the scroll body', async () => {
            await render(<SetupLandingPageModal context="resource-list" resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const content = await screen.findByTestId('setup-lp-modal-content');
            const scrollArea = await screen.findByTestId('setup-lp-modal-scroll-area');

            // Scrolling happens inside the middle zone, not on the dialog itself.
            expect(content.className).not.toContain('overflow-y-auto');
            expect(content.className).toContain('overflow-hidden');
            expect(content.className).toContain('flex');
            expect(content.className).toContain('flex-col');

            expect(scrollArea.className).toContain('overflow-y-auto');
            expect(scrollArea.className).toContain('flex-1');
            expect(scrollArea.className).toContain('min-h-0');
        });

        it('renders a sticky footer with wrap + border that never shrinks', async () => {
            await render(<SetupLandingPageModal context="resource-list" resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const footer = await screen.findByTestId('setup-lp-modal-footer');
            expect(footer.className).toContain('shrink-0');
            expect(footer.className).toContain('flex-wrap');
            expect(footer.className).toContain('border-t');
        });

        it('keeps all primary footer buttons visible even with an extremely long title', async () => {
            await render(<SetupLandingPageModal context="resource-list" resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            await waitFor(() => {
                expect(screen.getByRole('dialog')).toBeInTheDocument();
            });

            const footer = screen.getByTestId('setup-lp-modal-footer');
            // The footer must always contain at least Preview, Cancel and the
            // primary save/publish button. Issue #670 reported these being
            // pushed off-screen on narrow viewports.
            expect(footer).toContainElement(screen.getByRole('button', { name: /^Preview$/i }));
            expect(footer).toContainElement(screen.getByRole('button', { name: /^Cancel$/i }));
            expect(footer).toContainElement(screen.getByRole('button', { name: /^(Create Preview|Create & Publish|Update|Publish)$/i }));
        });

        it('shows the Loading state inside the scrollable zone (footer still rendered)', async () => {
            // Keep the initial GET pending so the modal stays in its loading state.
            mockApi.get.mockImplementation((url: string) => {
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.includes('/api/landing-page-domains')) {
                    return Promise.resolve({ domains: [] });
                }
                if (url.includes('/landing-page/template-options')) {
                    return Promise.resolve({ templates: [] });
                }
                return new Promise(() => {});
            });

            await render(<SetupLandingPageModal context="resource-list" resource={longTitleResource} isOpen={true} onClose={mockOnClose} />);

            const scrollArea = screen.getByTestId('setup-lp-modal-scroll-area');
            expect(scrollArea.textContent).toMatch(/Loading configuration/i);

            // Footer (and its Cancel button) must stay reachable during loading.
            expect(screen.getByTestId('setup-lp-modal-footer')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /^Cancel$/i })).toBeInTheDocument();
        });

        it('applies the same accessible tooltip and layout classes for short titles', async () => {
            await render(
                <SetupLandingPageModal context="resource-list" resource={{ id: 1, title: 'Short title' }} isOpen={true} onClose={mockOnClose} />,
            );

            const titleEl = await screen.findByTestId('setup-lp-modal-resource-title');
            // Short titles use the same accessible tooltip pattern for consistency.
            // They are not visually clamped (only two lines are ever clamped),
            // but the tooltip wiring and layout classes are applied uniformly.
            expect(titleEl).toHaveTextContent('Short title');
            expect(titleEl).toHaveAttribute('data-slot', 'tooltip-trigger');
            expect(titleEl).toHaveAttribute('tabindex', '0');
            expect(titleEl).not.toHaveAttribute('title');
            expect(titleEl.className).toContain('line-clamp-2');
            expect(titleEl.className).toContain('wrap-break-word');
        });
    });

    describe('tombstone availability in the actual setup dialog', () => {
        const tombstone = {
            can_manage: true,
            is_tombstone: false,
            revision: 0,
            reason: null,
            statement: null,
            reasons: [{ value: 'data_lost', label: 'Data lost' }],
            sync: null,
            restore: null,
        };

        beforeEach(() => {
            mockUsePage.mockReturnValue({ props: { auth: { user: { can_delete_landing_pages: true, role: 'curator' } } } });
            mockModalGetRequests();
            const base = mockApi.get.getMockImplementation()!;
            mockApi.get.mockImplementation((url: string, config: unknown) =>
                url.endsWith('/tombstone')
                    ? Promise.resolve({ tombstone, activation_eligibility: { status: 'eligible', reason: null } })
                    : base(url, config),
            );
        });

        it('places the collapsed verified option after all normal settings and before the footer', async () => {
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            const toggle = await screen.findByRole('button', { name: 'Tombstone page' });
            const section = toggle.closest('section')!;
            const fields = screen.getByTestId('setup-lp-modal-editable-fields');
            expect(toggle).toHaveAttribute('aria-expanded', 'false');
            expect(fields.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(section.compareDocumentPosition(screen.getByTestId('setup-lp-modal-footer')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(screen.getByTestId('setup-lp-modal-scroll-area').lastElementChild).toBe(section);
            expect(screen.getByRole('button', { name: 'Create Preview' })).toBeEnabled();
        });

        it.each(['editor-preview', 'editor-registration'] as const)('does not request tombstone state in %s context', async (context) => {
            await render(<SetupLandingPageModal context={context} resource={mockResource} isOpen onClose={mockOnClose} />);
            await screen.findByLabelText('Landing Page Template');
            expect(screen.queryByRole('button', { name: 'Tombstone page' })).not.toBeInTheDocument();
            expect(mockApi.get.mock.calls.some(([url]) => String(url).includes('/tombstone'))).toBe(false);
        });

        it.each([{ doi: null }, { resourcetypegeneral: 'Physical Object' }])(
            'skips tombstone checks for excluded resources %j',
            async (overrides) => {
                await render(
                    <SetupLandingPageModal context="resource-list" resource={{ ...mockResource, ...overrides }} isOpen onClose={mockOnClose} />,
                );
                await screen.findByLabelText('Landing Page Template');
                expect(mockApi.get.mock.calls.some(([url]) => String(url).includes('/tombstone'))).toBe(false);
            },
        );

        it('does not offer activation to a beginner', async () => {
            mockUsePage.mockReturnValue({ props: { auth: { user: { can_delete_landing_pages: true, role: 'beginner' } } } });
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            await screen.findByLabelText('Landing Page Template');
            expect(mockApi.get.mock.calls.some(([url]) => String(url).includes('/tombstone'))).toBe(false);
        });

        it('keeps active controls outside the disabled normal form and automatically opens them', async () => {
            const base = mockApi.get.getMockImplementation()!;
            const active = { ...tombstone, is_tombstone: true, revision: 1, statement: 'Lost data.' };
            mockApi.get.mockImplementation((url: string, config: unknown) => {
                if (url === '/api/landing-page-domains/list') return Promise.resolve({ domains: [] });
                if (url.endsWith('/landing-page/template-options')) return Promise.resolve({ templates: [] });
                if (url === '/api/landing-page-templates') return Promise.resolve({ templates: [] });
                if (url.endsWith('/tombstone')) return Promise.resolve({ tombstone: active });
                if (url === `/resources/${mockResource.id}/landing-page`)
                    return Promise.resolve({ landing_page: { ...mockExistingConfig, is_tombstone: true, tombstone_revision: 1 } });
                return base(url, config);
            });
            await render(<SetupLandingPageModal context="resource-list" resource={mockResource} isOpen onClose={mockOnClose} />);
            expect(await screen.findByRole('button', { name: 'Tombstone page' })).toHaveAttribute('aria-expanded', 'true');
            expect(screen.getByTestId('setup-lp-modal-editable-fields')).toBeDisabled();
            expect(screen.getByLabelText('Public explanation')).toBeEnabled();
            expect(screen.getByRole('button', { name: 'Restore landing page' })).toBeInTheDocument();
        });
    });
});

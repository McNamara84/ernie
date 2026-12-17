import { fireEvent, render, screen, within } from '@tests/vitest/utils/render';
import { Children, cloneElement, isValidElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock Inertia's usePage hook
vi.mock('@inertiajs/react', () => ({
    usePage: vi.fn(),
    Head: ({ title, children }: { title?: string; children?: ReactNode }) => {
        if (title !== undefined) document.title = title;

        const managedChildren = Children.map(children, (child) => {
            if (!isValidElement<Record<string, unknown>>(child)) return child;

            return cloneElement(child, {
                'data-inertia': child.props['head-key'] ?? '',
                'head-key': undefined,
            });
        });

        return createPortal(managedChildren, document.head);
    },
}));

vi.mock('@/pages/LandingPages/components/relation-browser/RelationBrowserGraph', () => ({
    RelationBrowserGraph: ({ relatedIdentifiers }: { relatedIdentifiers: unknown[] }) => (
        <div data-testid="relation-browser-graph">{relatedIdentifiers.length}</div>
    ),
}));

import { usePage } from '@inertiajs/react';

import DefaultGfzTemplate from '@/pages/LandingPages/default_gfz';

const mockUsePage = vi.mocked(usePage);

describe('DefaultGfzTemplate', () => {
    const mockResource = {
        id: 1,
        resource_type: { id: 1, name: 'Dataset' },
        titles: [
            { id: 1, title: 'Test Dataset Title', title_type: 'MainTitle' },
            { id: 2, title: 'Test Subtitle', title_type: 'Subtitle' },
        ],
        descriptions: [{ id: 1, value: 'Test abstract', description_type: 'Abstract', language: 'en' }],
        creators: [],
        funding_references: [],
        subjects: [],
        related_identifiers: [],
        contact_persons: [],
        geo_locations: [],
        licenses: [],
    };

    const mockLandingPage = {
        id: 1,
        status: 'published',
        ftp_url: 'https://ftp.example.com/dataset',
    };

    beforeEach(() => {
        vi.clearAllMocks();
        document.title = '';
    });

    it.each([true, false])('keeps individual custom headings and the data request explanation with recipient=%s', (recipient) => {
        mockUsePage.mockReturnValue({
            props: {
                resource: {
                    ...mockResource,
                    contributors: [
                        {
                            id: 1,
                            position: 1,
                            affiliations: [],
                            contributor_types: ['DataCollector'],
                            contributorable: { type: 'Person', id: 10, given_name: 'Eva', family_name: 'Sample' },
                        },
                    ],
                    related_identifiers: [
                        { id: 1, identifier: '10.5880/paper', identifier_type: 'DOI', relation_type: 'IsSupplementTo', citation_label: 'Paper' },
                        {
                            id: 2,
                            identifier: '10.5880/docs',
                            identifier_type: 'DOI',
                            relation_type: 'IsDocumentedBy',
                            citation_label: 'More details',
                        },
                    ],
                },
                cardTitles: {
                    abstract: '<b>Overview</b>',
                    contributors: 'Team',
                    key_publication: 'Read the paper',
                    dataset_description: 'Documentation',
                    data_request: 'Request access',
                    metadata_download: 'Exports',
                },
                landingPage: { ...mockLandingPage, downloads_unavailable: true },
                isPreview: false,
                hasDataPublicationTeamRecipient: recipient,
            },
        } as unknown as ReturnType<typeof usePage>);
        render(<DefaultGfzTemplate />);
        for (const name of ['<b>Overview</b>', 'Team', 'Read the paper', 'Documentation', 'Request access', 'Exports']) {
            expect(screen.getByRole('heading', { name })).toBeInTheDocument();
        }
        expect(screen.getByRole('heading', { name: 'Team' })).toHaveAttribute('id', 'heading-contributors');
        expect(screen.getByText(/The dataset is not available for automated download/)).toBeInTheDocument();
        expect(!!screen.queryByRole('button', { name: 'Request data via contact form' })).toBe(recipient);
        expect(screen.queryByRole('heading', { name: 'Files' })).not.toBeInTheDocument();
    });

    it('passes DCAT support through the metadata card to the preview download dialog', () => {
        mockUsePage.mockReturnValue({
            props: { resource: mockResource, landingPage: mockLandingPage, isPreview: true, supportsDcatAp: true },
        } as unknown as ReturnType<typeof usePage>);
        render(<DefaultGfzTemplate />);
        fireEvent.click(screen.getByRole('button', { name: 'Download DCAT-AP 3.0.1 metadata as RDF/XML' }));
        expect(screen.getByRole('dialog', { name: 'Metadata download unavailable' })).toBeInTheDocument();
    });

    it.each([undefined, 1])('offers feedback in previews only when the server supplies a resource ID (%s)', (feedbackResourceId) => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: true,
                feedbackResourceId,
                auth: { user: { id: 2, name: 'Jane Curator', email: 'jane@example.org' } },
            },
        } as unknown as ReturnType<typeof usePage>);
        render(<DefaultGfzTemplate />);

        if (feedbackResourceId === undefined) {
            expect(screen.queryByRole('button', { name: 'Give feedback' })).not.toBeInTheDocument();
            return;
        }

        fireEvent.click(screen.getByRole('button', { name: 'Give feedback' }));
        fireEvent.click(screen.getByRole('button', { name: /Technical details included/ }));
        expect(screen.getByText('Resource database ID').nextElementSibling).toHaveTextContent(String(mockResource.id));
    });

    it('renders a tombstone with metadata and no data access even when URLs are retained', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: { ...mockResource, doi: '10.5880/lost' },
                landingPage: {
                    ...mockLandingPage,
                    is_tombstone: true,
                    tombstone_reason: 'data_lost',
                    tombstone_statement: '<script>lost files</script>',
                    tombstoned_at: '2026-10-01T12:00:00Z',
                    downloads_unavailable: true,
                },
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);
        render(<DefaultGfzTemplate />);
        expect(screen.getByRole('heading', { name: 'This resource is no longer available' })).toBeInTheDocument();
        expect(screen.getByText('Dead')).toBeInTheDocument();
        expect(screen.getByText('<script>lost files</script>')).toBeInTheDocument();
        expect(document.querySelector('script')).toBeNull();
        expect(screen.getByText('Test Dataset Title')).toBeInTheDocument();
        expect(screen.queryByTestId('files-section')).not.toBeInTheDocument();
        expect(screen.queryByTestId('data-request-section')).not.toBeInTheDocument();
    });

    it('identifies a tombstone preview while keeping data access disabled', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: { ...mockLandingPage, is_tombstone: true, tombstone_reason: 'retracted', tombstone_statement: 'Retraction explained.' },
                isPreview: true,
            },
        } as unknown as ReturnType<typeof usePage>);
        render(<DefaultGfzTemplate />);
        expect(screen.getByText(/Tombstone preview/)).toBeInTheDocument();
        expect(screen.getByText('Dead')).toBeInTheDocument();
        expect(screen.queryByTestId('files-section')).not.toBeInTheDocument();
    });

    it.each([
        { embargoDue: false, notice: 'The data is under embargo until 01.01.2027.' },
        { embargoDue: true, notice: 'The data embargo expired on 01.01.2027; data is awaiting manual release.' },
    ])('shows a hidden embargo status without data actions when embargoDue=$embargoDue', ({ embargoDue, notice }) => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: { ...mockLandingPage, status: 'draft', downloads_unavailable: true },
                isPreview: true,
                embargoDate: '2027-01-01',
                embargoPending: true,
                embargoDue,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        const hero = screen.getByTestId('landing-page-resource-hero');

        expect(screen.getByText(notice)).toBeInTheDocument();
        expect(within(hero).getByText('Embargo')).toBeInTheDocument();
        expect(hero.querySelector('.lucide-eye-off')).toBeInTheDocument();
        expect(hero.querySelector('.lucide-eye')).not.toBeInTheDocument();
        expect(screen.queryByTestId('files-section')).not.toBeInTheDocument();
        expect(screen.queryByTestId('data-request-section')).not.toBeInTheDocument();
    });

    it.each([false, true])('announces a missing embargo date and blocks data actions when embargoDue=%s', (embargoDue) => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: { ...mockLandingPage, status: 'draft' },
                isPreview: true,
                embargoPending: true,
                embargoDate: null,
                embargoDue,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.getByText('The data remains under embargo; the Available date needs correction.')).toHaveAttribute('role', 'status');
        expect(screen.queryByText(/^The data is under embargo until|^The data embargo expired on/)).not.toBeInTheDocument();
        expect(screen.queryByTestId('files-section')).not.toBeInTheDocument();
        expect(screen.queryByTestId('data-request-section')).not.toBeInTheDocument();
    });

    it.each([false, undefined])('omits embargo notices when embargoPending=%s even if an embargo date is supplied', (embargoPending) => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
                embargoDate: '2027-01-01',
                embargoDue: true,
                embargoPending,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(
            screen.queryByText(/^The data is under embargo until|^The data embargo expired on|^The data remains under embargo/),
        ).not.toBeInTheDocument();
        expect(within(screen.getByTestId('landing-page-resource-hero')).getByText('Published')).toBeInTheDocument();
        expect(screen.getByTestId('files-section')).toBeInTheDocument();
    });

    it('renders the main layout structure', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        // Check for main structural elements
        expect(screen.getByText('Test Dataset Title')).toBeInTheDocument();
        expect(screen.getByText('Abstract')).toBeInTheDocument();
    });

    it('renders the version notice independently of Related Work visibility settings', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: {
                    ...mockResource,
                    related_identifiers: [
                        {
                            id: 40,
                            identifier: '10.5880/gfz.new-version',
                            identifier_type: 'DOI',
                            relation_type: 'IsPreviousVersionOf',
                            citation_label: 'New resource version',
                        },
                    ],
                },
                landingPage: mockLandingPage,
                isPreview: false,
                typeVisibility: { excludedDateTypes: [], excludedRelationTypes: ['IsPreviousVersionOf'] },
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        const notice = screen.getByTestId('version-notice');
        expect(notice).toBeInTheDocument();
        expect(screen.getByText('New resource version')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Related Work' })).not.toBeInTheDocument();
        expect(notice.compareDocumentPosition(screen.getByTestId('landing-page-right-column')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('renders the server-provided document title through Inertia Head', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                documentTitle: 'Test Dataset Title | GFZ Data Services',
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(document.title).toBe('Test Dataset Title | GFZ Data Services');
        expect(document.head.querySelector('meta[name="robots"]')).not.toBeInTheDocument();
    });

    it('shows preview banner when isPreview is true', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: true,
                supportsIso19115: true,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Preview Mode')).toBeInTheDocument();
        expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
        expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('data-inertia', 'landing-page-robots');

        const metadataAction = screen.getByTitle('Download as DataCite XML');
        expect(metadataAction).toHaveRole('button');
        expect(screen.getByRole('button', { name: 'Download ISO 19115-3:2023 metadata as XML' })).toBeInTheDocument();
        fireEvent.click(metadataAction);
        expect(screen.getByRole('dialog', { name: 'Metadata download unavailable' })).toHaveTextContent(
            'The feature you requested is only available after your dataset has been registered with DataCite.',
        );
    });

    it('does not show preview banner when isPreview is false', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.queryByText('Preview Mode')).not.toBeInTheDocument();
    });

    it('renders the GFZ Data Services logo', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        const logo = screen.getByAltText('GFZ Data Services');
        expect(logo).toBeInTheDocument();
        expect(logo).toHaveAttribute('src', '/images/gfz-resource-header-2026.webp');
        expect(logo).toHaveClass('h-full', 'w-full', 'object-contain', 'dark:grayscale', 'dark:invert', 'dark:mix-blend-screen');
        expect(logo).not.toHaveClass('h-24');
    });

    it('links to the legal notice and data protection policy', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        const legalNoticeLink = screen.getByText('Legal Notice');
        expect(legalNoticeLink).toBeInTheDocument();
        expect(legalNoticeLink).toHaveAttribute('href', '/legal-notice');
        expect(screen.getByRole('link', { name: 'Data Protection' })).toHaveAttribute(
            'href',
            'https://gfz-data-services.gfz.de/about-us/data-protection',
        );
    });

    it('renders footer with GFZ and Helmholtz logos', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        const gfzLogo = screen.getByAltText('GFZ');
        expect(gfzLogo).toBeInTheDocument();
        expect(gfzLogo.closest('a')).toHaveAttribute('href', 'https://www.gfz.de');
        expect(gfzLogo.closest('picture')?.querySelector('source')).toHaveAttribute('srcset', '/images/gfz-logo_en.svg');

        const helmholtzLogo = screen.getByAltText('Helmholtz');
        expect(helmholtzLogo).toBeInTheDocument();
        expect(helmholtzLogo.closest('a')).toHaveAttribute('href', 'https://www.helmholtz.de');
        expect(helmholtzLogo.closest('picture')?.querySelector('source')).toHaveAttribute('srcset', '/images/helmholtz-logo-white.svg');
    });

    it('renders the main title', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Test Dataset Title')).toBeInTheDocument();
    });

    it('renders subtitle when available', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Test Subtitle')).toBeInTheDocument();
    });

    it('defaults to "Untitled" when no main title exists', () => {
        const resourceWithoutTitle = {
            ...mockResource,
            titles: [],
        };

        mockUsePage.mockReturnValue({
            props: {
                resource: resourceWithoutTitle,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Untitled')).toBeInTheDocument();
    });

    it('renders resource type name', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Dataset')).toBeInTheDocument();
    });

    it('defaults to "Other" when resource type is missing', () => {
        const resourceWithoutType = {
            ...mockResource,
            resource_type: null,
        };

        mockUsePage.mockReturnValue({
            props: {
                resource: resourceWithoutType,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Other')).toBeInTheDocument();
    });

    it('shows the dataset title without a landing page configuration', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: null,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        // Should not throw
        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Test Dataset Title')).toBeInTheDocument();
    });

    it('handles empty arrays in resource properties', () => {
        const emptyResource = {
            id: 1,
            resource_type: null,
            titles: [],
            descriptions: [],
            creators: [],
            funding_references: [],
            subjects: [],
            related_identifiers: [],
            contact_persons: [],
            geo_locations: [],
            licenses: [],
        };

        mockUsePage.mockReturnValue({
            props: {
                resource: emptyResource,
                landingPage: null,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        // Should not throw
        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Untitled')).toBeInTheDocument();
    });

    it('finds main title when title_type is null (legacy format)', () => {
        const resourceWithNullTitleType = {
            ...mockResource,
            titles: [{ id: 1, title: 'Legacy Title', title_type: null }],
        };

        mockUsePage.mockReturnValue({
            props: {
                resource: resourceWithNullTitleType,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Legacy Title')).toBeInTheDocument();
    });

    it('renders Files section', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.getByText('Files')).toBeInTheDocument();
    });

    it.each([false, true])('shows the abstract without a language label (isPreview=%s)', (isPreview) => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        const article = within(screen.getByRole('region', { name: 'Abstract' })).getByRole('article');
        expect(article.textContent).toBe('Test abstract');
        expect(article).toHaveAttribute('lang', 'en');
    });

    it('renders download link when ftp_url is provided', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: mockResource,
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        const downloadLink = screen.getByText('Download data and description');
        expect(downloadLink).toBeInTheDocument();
        expect(downloadLink.closest('a')).toHaveAttribute('href', 'https://ftp.example.com/dataset');
    });

    it('replaces the Files section with a data request when automated downloads are unavailable', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: {
                    ...mockResource,
                    licenses: [
                        {
                            id: 1,
                            resource_right_id: 10,
                            name: 'Creative Commons Attribution Non Commercial 4.0 International',
                            spdx_id: 'CC-BY-NC-4.0',
                            reference: 'https://creativecommons.org/licenses/by-nc/4.0/',
                            source: 'catalog',
                        },
                    ],
                },
                landingPage: {
                    ...mockLandingPage,
                    downloads_unavailable: true,
                    files: [
                        {
                            id: 1,
                            url: 'https://ftp.example.com/dataset/supplement.csv',
                            position: 0,
                        },
                    ],
                    links: [
                        {
                            id: 1,
                            url: 'https://example.org/repository',
                            label: 'Repository',
                            position: 0,
                        },
                    ],
                },
                hasDataPublicationTeamRecipient: true,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.queryByText('Files')).not.toBeInTheDocument();
        expect(screen.queryByText('Download data and description')).not.toBeInTheDocument();
        expect(screen.queryByText('Repository')).not.toBeInTheDocument();
        expect(
            screen.getByRole('heading', {
                name: 'The dataset is not available for automated download. Please fill in the request form to receive download information.',
            }),
        ).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /request data via contact form/i })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'License & Rights' })).toBeInTheDocument();
        expect(screen.getByText(/Creative Commons Attribution Non Commercial 4\.0 International/)).toBeInTheDocument();
    });

    describe('accessibility', () => {
        beforeEach(() => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);
        });

        it('renders a skip navigation link', () => {
            render(<DefaultGfzTemplate />);

            const skipLink = screen.getByText('Skip to main content');
            expect(skipLink).toBeInTheDocument();
            expect(skipLink).toHaveAttribute('href', '#main-content');
        });

        it('renders a main landmark element', () => {
            render(<DefaultGfzTemplate />);

            const main = screen.getByRole('main');
            expect(main).toBeInTheDocument();
            expect(main).toHaveAttribute('id', 'main-content');
        });

        it('renders preview banner with role="status"', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: true,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            const statusElements = screen.getAllByRole('status');
            const banner = statusElements.find((el) => el.textContent === 'Preview Mode');
            expect(banner).toBeTruthy();
        });

        it('renders order classes for mobile-first reading order', () => {
            render(<DefaultGfzTemplate />);

            // The abstract column (order-1 on mobile) comes before files column (order-2)
            const main = screen.getByRole('main');
            const grid = main.querySelector('.grid');
            expect(grid).toBeTruthy();

            const columns = grid!.querySelectorAll(':scope > div');
            expect(columns.length).toBe(2);

            // First column in DOM has order-1 (abstract - first on mobile)
            expect(columns[0]).toHaveClass('order-1');
            // Second column in DOM has order-2 (files - second on mobile)
            expect(columns[1]).toHaveClass('order-2');
        });

        it('renders default and footer logos with the expected dark mode strategy', () => {
            render(<DefaultGfzTemplate />);

            const dsLogo = screen.getByAltText('GFZ Data Services');
            expect(dsLogo).toHaveClass('dark:grayscale', 'dark:invert', 'dark:mix-blend-screen');

            // GFZ footer logo uses DarkModeImage (<picture>) instead of CSS filter
            const gfzLogo = screen.getByAltText('GFZ');
            const picture = gfzLogo.closest('picture');
            expect(picture).toBeInTheDocument();
            expect(picture).toHaveAttribute('data-slot', 'dark-mode-image');
            const source = picture!.querySelector('source');
            expect(source).toHaveAttribute('media', '(prefers-color-scheme: dark)');
        });
    });

    describe('server-owned machine metadata', () => {
        it('does not duplicate JSON-LD client-side when a legacy prop is provided', () => {
            const schemaOrgJsonLd = { '@context': 'https://schema.org', '@type': 'Dataset', name: 'Test' };

            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    schemaOrgJsonLd,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            expect(document.querySelector('script[type="application/ld+json"]')).not.toBeInTheDocument();
        });

        it('does not duplicate canonical metadata discovery links in the React head', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    metadataLinks: [
                        {
                            format: 'datacite-xml',
                            standard: 'DataCite',
                            label: 'DataCite XML',
                            url: 'https://example.com/metadata/datacite.xml',
                            mediaType: 'application/xml',
                            profile: null,
                        },
                        {
                            format: 'iso19115-3',
                            standard: 'ISO 19115-3',
                            label: 'ISO 19115-3:2023 XML',
                            url: 'https://example.com/metadata/iso-19115-3.xml',
                            mediaType: 'application/xml',
                            profile: 'https://schemas.isotc211.org/19115/-1/mdb/1.3',
                        },
                    ],
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            expect(document.querySelector('link[rel="alternate"]')).not.toBeInTheDocument();
            expect(document.querySelector('link[rel="describedby"]')).not.toBeInTheDocument();
            expect(screen.getByText('Download Metadata')).toBeInTheDocument();
        });

        it('does not render JSON-LD script tag when schemaOrgJsonLd is not provided', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            expect(document.body.innerHTML).not.toContain('application/ld+json');
        });
    });

    describe('fallback values', () => {
        it('uses landingPage status when not in preview mode', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: { ...mockLandingPage, status: 'draft' },
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            // Should not throw - status is used internally by ResourceHero
            render(<DefaultGfzTemplate />);
            expect(screen.getByText('Test Dataset Title')).toBeInTheDocument();
        });

        it('handles undefined resource arrays with fallback empty arrays', () => {
            const resourceWithUndefined = {
                id: 1,
                resource_type: { id: 1, name: 'Dataset' },
                titles: [{ id: 1, title: 'Test', title_type: 'MainTitle' }],
                // Intentionally omit all optional arrays
            };

            mockUsePage.mockReturnValue({
                props: {
                    resource: resourceWithUndefined,
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            // Should not throw
            expect(() => render(<DefaultGfzTemplate />)).not.toThrow();
        });

        it('passes correct jsonLdExportUrl when landingPage has public_url', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: { ...mockLandingPage, public_url: '/10.5880/test' },
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            // Render should succeed with jsonLdExportUrl derived from public_url
            render(<DefaultGfzTemplate />);
            expect(screen.getByText('Test Dataset Title')).toBeInTheDocument();
        });

        it('uses customLogoUrl when provided', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    customLogoUrl: 'https://cdn.example/custom-logo.png',
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            const logo = screen.getByAltText('GFZ Data Services');

            expect(logo).toHaveAttribute('src', 'https://cdn.example/custom-logo.png');
            expect(logo).toHaveClass('h-full', 'w-full', 'object-contain');
            expect(logo).not.toHaveClass('h-24');
            expect(logo).not.toHaveClass('dark:grayscale');
            expect(logo).not.toHaveClass('dark:invert');
            expect(logo).not.toHaveClass('dark:mix-blend-screen');
        });

        it('renders standalone Resource modules in their configured target columns', async () => {
            mockUsePage.mockReturnValue({
                props: {
                    mapConfig: { basemap: { provider: 'openfreemap', language: 'en', styleUrl: '', darkStyleUrl: '' } },
                    resource: {
                        ...mockResource,
                        geo_locations: [
                            {
                                id: 1,
                                place: 'Potsdam',
                                point_longitude: 13.0645,
                                point_latitude: 52.3906,
                                west_bound_longitude: null,
                                east_bound_longitude: null,
                                south_bound_latitude: null,
                                north_bound_latitude: null,
                                polygon_points: null,
                                geo_type: null,
                                elevation: null,
                                elevation_unit: null,
                                location_type: null,
                                location_description: null,
                                locality_description: null,
                                country: 'Germany',
                                province: null,
                                county: null,
                                city: 'Potsdam',
                            },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: {
                        leftColumn: ['location', 'licenses', 'citation', 'dates', 'contact', 'model_description', 'related_work'],
                        rightColumn: [
                            'files',
                            'abstract',
                            'methods',
                            'technical_info',
                            'series_information',
                            'table_of_contents',
                            'other',
                            'creators',
                            'contributors',
                            'funders',
                            'keywords',
                            'metadata_download',
                        ],
                    },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            const leftColumn = screen.getByTestId('landing-page-left-column');
            const rightColumn = screen.getByTestId('landing-page-right-column');
            const location = await within(leftColumn).findByTestId('geolocation-section');
            expect(await within(location).findByRole('link', { name: 'OpenFreeMap' })).toBeVisible();
            expect(within(location).getByRole('alert')).toHaveTextContent('The map background is temporarily unavailable.');
            expect(within(leftColumn).queryByTestId('files-section')).not.toBeInTheDocument();
            expect(within(rightColumn).getByTestId('files-section')).toBeInTheDocument();
            expect(within(rightColumn).queryByTestId('geolocation-section')).not.toBeInTheDocument();
        });

        it('retains one shared metadata card per occupied column', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        descriptions: [
                            { id: 1, value: 'Left abstract', description_type: 'Abstract' },
                            { id: 2, value: 'Left methods', description_type: 'Methods' },
                            { id: 3, value: 'Right technical details', description_type: 'TechnicalInfo' },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: {
                        leftColumn: ['abstract', 'methods', 'files', 'licenses', 'citation', 'dates', 'contact', 'model_description', 'related_work'],
                        rightColumn: [
                            'technical_info',
                            'series_information',
                            'table_of_contents',
                            'other',
                            'creators',
                            'contributors',
                            'funders',
                            'keywords',
                            'metadata_download',
                            'location',
                        ],
                    },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            const leftColumn = screen.getByTestId('landing-page-left-column');
            const rightColumn = screen.getByTestId('landing-page-right-column');
            expect(screen.getAllByTestId('metadata-section')).toHaveLength(2);
            expect(within(leftColumn).getAllByTestId('metadata-section')).toHaveLength(1);
            expect(within(leftColumn).getByText('Left abstract')).toBeInTheDocument();
            expect(within(leftColumn).getByText('Left methods')).toBeInTheDocument();
            expect(within(leftColumn).queryByText('Right technical details')).not.toBeInTheDocument();
            expect(within(rightColumn).getAllByTestId('metadata-section')).toHaveLength(1);
            expect(within(rightColumn).getByText('Right technical details')).toBeInTheDocument();
        });

        it('keeps the canonical Resource layout in one metadata card on the right', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            expect(within(screen.getByTestId('landing-page-left-column')).queryByTestId('metadata-section')).not.toBeInTheDocument();
            expect(within(screen.getByTestId('landing-page-right-column')).getAllByTestId('metadata-section')).toHaveLength(1);
        });

        it('handles a right column order that only contains location', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        descriptions: [],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: {
                        rightColumn: ['location'],
                        leftColumn: ['files', 'contact', 'model_description', 'related_work'],
                    },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            expect(screen.getByText('Test Dataset Title')).toBeInTheDocument();
            expect(screen.queryByText('Abstract')).not.toBeInTheDocument();
        });

        it('renders separate description modules in the configured order', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        descriptions: [
                            { id: 1, value: 'Abstract block', description_type: 'Abstract' },
                            { id: 2, value: 'Methods block', description_type: 'Methods' },
                            { id: 3, value: 'Technical block', description_type: 'TechnicalInfo' },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: {
                        rightColumn: [
                            'methods',
                            'abstract',
                            'technical_info',
                            'creators',
                            'contributors',
                            'funders',
                            'keywords',
                            'metadata_download',
                            'location',
                        ],
                        leftColumn: ['files', 'contact', 'model_description', 'related_work'],
                    },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            const methodsHeading = screen.getByText('Methods');
            const abstractHeading = screen.getByText('Abstract');
            const technicalHeading = screen.getByText('Technical Information');

            expect(methodsHeading.compareDocumentPosition(abstractHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(abstractHeading.compareDocumentPosition(technicalHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(screen.getByText('Technical block')).toBeInTheDocument();
        });

        it('renders non-abstract descriptions when no abstract exists', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        descriptions: [{ id: 1, value: 'Only methods', description_type: 'Methods' }],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            expect(screen.getByText('Methods')).toBeInTheDocument();
            expect(screen.getByText('Only methods')).toBeInTheDocument();
        });
    });

    it('renders highlighted relations after License & Rights, removes them from Related Work, and retains them in the relation browser', async () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: {
                    ...mockResource,
                    licenses: [
                        {
                            id: 1,
                            resource_right_id: 1,
                            name: 'CC BY 4.0',
                            spdx_id: 'CC-BY-4.0',
                            reference: 'https://creativecommons.org/licenses/by/4.0/',
                            source: 'catalog',
                        },
                    ],
                    related_identifiers: [
                        {
                            id: 1,
                            identifier: '10.5880/key-publication',
                            identifier_type: 'DOI',
                            relation_type: 'IsSupplementTo',
                            citation_label: 'Featured key publication',
                        },
                        {
                            id: 2,
                            identifier: '10.5880/reference',
                            identifier_type: 'DOI',
                            relation_type: 'References',
                            citation_label: 'Ordinary related work',
                        },
                        {
                            id: 3,
                            identifier: '10.5880/dataset-documentation',
                            identifier_type: 'DOI',
                            relation_type: 'IsDocumentedBy',
                            citation_label: 'Featured dataset documentation identifier',
                        },
                    ],
                    related_items: [
                        {
                            id: 10,
                            related_item_type: 'JournalArticle',
                            relation_type: 'Is Documented By',
                            relation_type_slug: 'IsDocumentedBy',
                            publication_year: 2026,
                            volume: null,
                            issue: null,
                            number: null,
                            number_type: null,
                            first_page: null,
                            last_page: null,
                            publisher: null,
                            edition: null,
                            identifier: '10.5880/dataset-description',
                            identifier_type: 'DOI',
                            related_metadata_scheme: null,
                            scheme_uri: null,
                            scheme_type: null,
                            position: 1,
                            titles: [{ id: 10, title: 'Featured dataset description', title_type: 'MainTitle', language: 'en' }],
                            creators: [],
                            contributors: [],
                        },
                    ],
                },
                landingPage: mockLandingPage,
                isPreview: false,
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        const license = screen.getByTestId('license-and-rights-section');
        const keyPublication = screen.getByTestId('key-publication-section');
        const datasetDescription = screen.getByTestId('dataset-description-section');
        const relatedWork = screen.getByTestId('related-works-section');

        expect(license.compareDocumentPosition(keyPublication) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(keyPublication.compareDocumentPosition(datasetDescription) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(within(keyPublication).getByText('Featured key publication')).toBeInTheDocument();
        expect(within(datasetDescription).getByText('Featured dataset description')).toBeInTheDocument();
        expect(within(datasetDescription).getByText('Featured dataset documentation identifier')).toBeInTheDocument();
        expect(within(relatedWork).getByText('Ordinary related work')).toBeInTheDocument();
        expect(within(relatedWork).queryByText('Featured key publication')).not.toBeInTheDocument();
        expect(within(relatedWork).queryByText('Featured dataset description')).not.toBeInTheDocument();
        expect(within(relatedWork).queryByText('Featured dataset documentation identifier')).not.toBeInTheDocument();

        fireEvent.click(within(relatedWork).getByRole('button', { name: 'Open Relation Browser' }));
        expect(await screen.findByTestId('relation-browser-graph')).toHaveTextContent('3');
    });

    it('keeps highlighted relations attached when License & Rights moves to the right column', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: {
                    ...mockResource,
                    related_identifiers: [
                        {
                            id: 1,
                            identifier: '10.5880/key-publication',
                            identifier_type: 'DOI',
                            relation_type: 'IsSupplementTo',
                            citation_label: 'Moved key publication',
                        },
                    ],
                },
                landingPage: mockLandingPage,
                isPreview: false,
                sectionOrder: {
                    leftColumn: ['files', 'citation', 'dates', 'contact', 'related_work'],
                    rightColumn: ['licenses'],
                },
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(within(screen.getByTestId('landing-page-right-column')).getByTestId('key-publication-section')).toBeInTheDocument();
        expect(within(screen.getByTestId('landing-page-left-column')).queryByTestId('key-publication-section')).not.toBeInTheDocument();
    });

    it('applies type visibility only to Dates and Related Work while preserving highlighted relation cards', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: {
                    ...mockResource,
                    dates: [
                        {
                            id: 1,
                            date_type: 'Created',
                            date_type_slug: 'Created',
                            date_value: '2026-01-15',
                            start_date: null,
                            end_date: null,
                            date_information: null,
                        },
                    ],
                    related_identifiers: [
                        {
                            id: 1,
                            identifier: '10.5880/supplement',
                            identifier_type: 'DOI',
                            relation_type: 'IsSupplementTo',
                            citation_label: 'Visible model supplement',
                        },
                        {
                            id: 2,
                            identifier: '10.5880/reference',
                            identifier_type: 'DOI',
                            relation_type: 'References',
                            citation_label: 'Hidden related work',
                        },
                        {
                            id: 3,
                            identifier: '10.5880/documentation',
                            identifier_type: 'DOI',
                            relation_type: 'IsDocumentedBy',
                            citation_label: 'Visible dataset documentation',
                        },
                    ],
                },
                landingPage: mockLandingPage,
                isPreview: false,
                typeVisibility: {
                    excludedDateTypes: ['Created'],
                    excludedRelationTypes: ['References', 'IsSupplementTo', 'IsDocumentedBy'],
                },
            },
        } as unknown as ReturnType<typeof usePage>);

        render(<DefaultGfzTemplate />);

        expect(screen.queryByRole('heading', { name: 'Dates' })).not.toBeInTheDocument();
        expect(screen.queryByText('Hidden related work')).not.toBeInTheDocument();
        expect(screen.getByText('Visible model supplement')).toBeInTheDocument();
        expect(screen.getByText('Visible dataset documentation')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Key Publication' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Dataset Description' })).toBeInTheDocument();
    });

    describe('citation section order', () => {
        const resourceWithDate = {
            ...mockResource,
            dates: [
                {
                    id: 1,
                    date_type: 'Created',
                    date_type_slug: 'Created',
                    date_value: '2026-01-15',
                    start_date: null,
                    end_date: null,
                    date_information: null,
                },
            ],
        };

        const renderWithLeftOrder = (leftColumn?: string[]) => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: resourceWithDate,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: leftColumn ? { leftColumn, rightColumn: [] } : null,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);
        };

        it('renders the default order as Files, Cite this Resource, Dates', () => {
            renderWithLeftOrder();

            const files = screen.getByRole('heading', { name: 'Files' });
            const citation = screen.getByRole('heading', { name: 'Cite this Resource' });
            const dates = screen.getByRole('heading', { name: 'Dates' });

            expect(files.compareDocumentPosition(citation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(citation.compareDocumentPosition(dates) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });

        it('appends citation after an old custom order that does not contain it', () => {
            renderWithLeftOrder(['dates', 'files', 'contact', 'model_description', 'related_work']);

            const dates = screen.getByRole('heading', { name: 'Dates' });
            const files = screen.getByRole('heading', { name: 'Files' });
            const citation = screen.getByRole('heading', { name: 'Cite this Resource' });

            expect(dates.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(files.compareDocumentPosition(citation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });

        it('preserves a configured custom citation position', () => {
            renderWithLeftOrder(['citation', 'files', 'dates', 'contact', 'model_description', 'related_work']);

            const citation = screen.getByRole('heading', { name: 'Cite this Resource' });
            const files = screen.getByRole('heading', { name: 'Files' });
            const dates = screen.getByRole('heading', { name: 'Dates' });

            expect(citation.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(files.compareDocumentPosition(dates) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });

        it('passes server-rendered official citations into the module', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: resourceWithDate,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    citationStyles: [
                        {
                            id: 'apa-7',
                            label: 'APA 7',
                            available: true,
                            html: '<div class="csl-entry"><em>Server APA citation</em></div>',
                            text: 'Server APA citation',
                        },
                    ],
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzTemplate />);

            expect(screen.getByTestId('citation-content')).toHaveAttribute('data-citation-style', 'apa-7');
            expect(screen.getByText('Server APA citation').tagName).toBe('EM');
        });
    });
});
